use crate::{
    app::{App, Focus, Mode},
    editor::{Document, Language},
    jobs::{self, RunRequest, Update},
    test_cases::{CaseStore, Detail, TestCase, Verdict},
    ui,
    workspace::Workspace,
};
use crossterm::event::{KeyCode, KeyEvent, KeyModifiers};
use ratatui::{backend::TestBackend, Terminal};
use std::{
    fs,
    time::{Duration, Instant},
};

fn key(app: &mut App, code: KeyCode, mods: KeyModifiers) {
    app.key(KeyEvent::new(code, mods));
}

fn sample_case(id: u64, input: &str, expected: &str) -> TestCase {
    TestCase {
        id,
        name: format!("Sample {id}"),
        input: input.into(),
        expected: expected.into(),
        exact: false,
    }
}

#[test]
fn markdown_import_preserves_every_payload_line_in_both_formats() {
    let imported = |id, input, expected| TestCase {
        name: format!("Case {id}"),
        ..sample_case(id, input, expected)
    };
    let plain = "4\n1 2 0 -1\n\n3\n\n5\r\n1 2 3 4 -1  \r\n\r\n-1";
    let cases = crate::case_import::parse(plain).unwrap();
    assert_eq!(cases.len(), 2);
    assert_eq!(cases[0], imported(1, "4\n1 2 0 -1\n", "3\n"));
    assert_eq!(cases[1], imported(2, "5\r\n1 2 3 4 -1  \r\n", "-1"));

    let labeled = concat!(
        "# Problem samples\r\n",
        "## Test Case 1: Indented\r\n",
        "**Input:**\r\n",
        "```text\r\n",
        "  α\t \r\n\r\nOutput:\r\n",
        "```\r\n",
        "**Expected Output**:\r\n",
        "~~~\r\n",
        "yes\r\n\r\n",
        "~~~\r\n",
        "2nd testcase\r\n",
        "block two\r\n",
        "Output:  answer  "
    );
    let cases = crate::case_import::parse(labeled).unwrap();
    assert_eq!(cases.len(), 2);
    assert_eq!(cases[0].name, "Case 1 · Indented");
    assert_eq!(cases[0].input, "  α\t \r\n\r\nOutput:\r\n");
    assert_eq!(cases[0].expected, "yes\r\n\r\n");
    assert_eq!(cases[1], imported(2, "block two\r\n", " answer  "));

    let unlabelled_fences = "```\nInput:\n\nrow\n```\n\n~~~\nOutput:\n~~~";
    let cases = crate::case_import::parse(unlabelled_fences).unwrap();
    assert_eq!(cases, vec![imported(1, "Input:\n\nrow\n", "Output:\n")]);
}

#[test]
fn markdown_import_reports_incomplete_pairs_and_unclosed_fences() {
    for (document, error) in [
        ("some input\n\nsome output\n\nnext input", "Line 5"),
        (
            "Input:\n12\nOutput:\nresult\nInput:\n23\n",
            "missing its Output",
        ),
        (
            "Sample Input 1\n123\nSample Output 2\nxyz",
            "different case numbers",
        ),
        ("Input:\n```\n123\nOutput:\nabc", "Unclosed Markdown fence"),
        (
            "Input:\n```\nabc\n```\nadditional text\nOutput: 1",
            "Line 5",
        ),
    ] {
        assert!(
            crate::case_import::parse(document)
                .unwrap_err()
                .contains(error),
            "{document:?}"
        );
    }
}

#[test]
fn quantum_ai_markdown_tool_previews_then_saves_cases_to_the_active_program() {
    let temp = tempfile::tempdir().unwrap();
    let workspace_root = temp.path().join("workspace");
    fs::create_dir(&workspace_root).unwrap();
    let source = workspace_root.join("main.cpp");
    fs::write(&source, "").unwrap();
    let document = temp.path().join("sample cases.md");
    fs::write(&document, "one\nline 2\n\nyes\n\nlast case\n\nno").unwrap();
    let state = temp.path().join("cases.json");
    let mut workspace = Workspace::new(workspace_root).unwrap();
    workspace.cases = CaseStore::new(state.clone());
    let existing = sample_case(1, "saved", "existing");
    workspace
        .cases
        .save(&source, &[], vec![existing.clone()])
        .unwrap();

    let mut app = App::new(workspace);
    app.open(&source);
    let none = KeyModifiers::NONE;
    key(&mut app, KeyCode::F(8), none);
    let mut terminal = Terminal::new(TestBackend::new(60, 18)).unwrap();
    terminal.draw(|frame| ui::render(frame, &mut app)).unwrap();
    assert!(!app.hits.ai_import.is_empty());
    key(&mut app, KeyCode::Char('i'), KeyModifiers::ALT);
    app.paste(document.to_str().unwrap());
    key(&mut app, KeyCode::Enter, none);
    terminal.draw(|frame| ui::render(frame, &mut app)).unwrap();
    assert_eq!(app.ws.cases.load(&source).unwrap(), vec![existing.clone()]);
    key(&mut app, KeyCode::Down, none);
    key(&mut app, KeyCode::Char('2'), none);
    let review = app.overlay.as_ref().unwrap();
    assert_eq!(review.selected, 1);
    assert!(
        matches!(&review.dialog, crate::app::Dialog::ReviewCaseImport(batch) if batch.expected && batch.cases[1].expected == "no")
    );

    key(&mut app, KeyCode::Enter, none);
    assert!(app.cases.open && app.focus == Focus::Tests);
    assert_eq!(app.cases.path.as_ref(), Some(&source));
    let saved = CaseStore::new(state).load(&source).unwrap();
    assert_eq!(saved.len(), 3);
    assert_eq!(saved[0], existing);
    assert_eq!(saved[1].input, "one\nline 2\n");
    assert_eq!(saved[1].expected, "yes\n");
    assert_eq!(saved[2].input, "last case\n");
    assert_eq!(saved[2].expected, "no");
    assert_eq!(
        saved.iter().map(|case| case.id).collect::<Vec<_>>(),
        [1, 2, 3]
    );
}

#[test]
fn case_comparison_preserves_significant_whitespace_and_supports_exact_mode() {
    let mut case = sample_case(1, "", "1 2 \r\n  3\t\n");
    assert!(case.compare(b"1 2\n  3").is_none());
    let mismatch = case.compare(b"1 2\n 3").unwrap();
    assert_eq!(mismatch.line, 2);
    assert_eq!(mismatch.expected, "\"  3\"");
    assert_eq!(mismatch.actual, "\" 3\"");
    assert_eq!(case.compare(b"1 2\n  3\n\n").unwrap().line, 3);
    case.exact = true;
    assert_eq!(case.compare(b"1 2\n  3").unwrap().line, 1);
    assert!(case.compare(case.expected.as_bytes()).is_none());
    assert!(sample_case(2, "", "").compare(b"").is_none());
    assert!(sample_case(2, "", "\u{fffd}").compare(b"\xff").is_some());
}

#[test]
fn test_cases_persist_by_source_and_reject_a_stale_save() {
    let temp = tempfile::tempdir().unwrap();
    let store = CaseStore::new(temp.path().join("cases.json"));
    let old = temp.path().join("src");
    let new = temp.path().join("moved");
    let source = old.join("main.cpp");
    let original = vec![sample_case(1, "a\nb\n", "c\n")];
    store.save(&source, &[], original.clone()).unwrap();
    assert!(store
        .save(&source, &[], vec![sample_case(2, "", "different")])
        .is_err());
    store.rename(&old, &new).unwrap();
    assert_eq!(store.load(&new.join("main.cpp")).unwrap(), original);
    assert!(store.load(&source).unwrap().is_empty());
}

#[test]
fn workspace_restores_all_tabs_and_keeps_saved_versions_from_both_windows() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("project");
    let state = temp.path().join("state");
    fs::create_dir(&root).unwrap();
    let first = root.join("first.cpp");
    let second = root.join("second.cpp");
    fs::write(&first, "first old\n").unwrap();
    fs::write(&second, "second old\n").unwrap();
    let workspace = || Workspace::with_state_dir(root.clone(), &state).unwrap();
    let mut main = App::new(workspace());
    let mut other = App::new(workspace());
    main.open(&first);
    main.doc_mut().unwrap().replace_all("first new\n");
    key(&mut main, KeyCode::Char('s'), KeyModifiers::CONTROL);
    other.open(&second);
    other.doc_mut().unwrap().replace_all("second new\n");
    key(&mut other, KeyCode::Char('s'), KeyModifiers::CONTROL);
    let deadline = Instant::now() + Duration::from_secs(3);
    while main.saving_current() || other.saving_current() {
        assert!(Instant::now() < deadline);
        main.tick();
        other.tick();
        std::thread::sleep(Duration::from_millis(2));
    }
    main.open(&second);
    main.doc_mut().unwrap().point(0, 4, false);
    main.checkpoint_session().unwrap();
    drop(main);
    drop(other);

    let mut reopened = App::new(workspace());
    assert!(reopened.restore_session());
    assert_eq!(
        reopened
            .docs
            .iter()
            .map(|doc| &doc.path)
            .collect::<Vec<_>>(),
        [&first, &second]
    );
    assert_eq!(reopened.doc().unwrap().path, second);
    assert_eq!(reopened.doc().unwrap().column(), 4);
    key(&mut reopened, KeyCode::Char('3'), KeyModifiers::ALT);
    let recent = reopened.choices();
    assert_eq!(recent.len(), 2);
    assert!(recent.iter().any(|choice| choice.label == "first.cpp"));
    assert!(recent.iter().any(|choice| choice.label == "second.cpp"));
    key(&mut reopened, KeyCode::Esc, KeyModifiers::NONE);
    let history = reopened.ws.history.entries(&root).unwrap();
    for (path, before) in [(&first, "first old\n"), (&second, "second old\n")] {
        let saved = history
            .iter()
            .find(|entry| entry.kind == "Save" && &entry.path == path)
            .unwrap();
        assert_eq!(
            reopened.ws.history.load(saved.id).unwrap().1.as_deref(),
            Some(before)
        );
    }
    key(&mut reopened, KeyCode::Char('4'), KeyModifiers::ALT);
    reopened.paste("save first.cpp");
    assert_eq!(reopened.choices().len(), 1);
    key(&mut reopened, KeyCode::Enter, KeyModifiers::NONE);
    key(&mut reopened, KeyCode::Enter, KeyModifiers::NONE);
    assert_eq!(reopened.doc().unwrap().text(), "first old\n");
    assert_eq!(fs::read_to_string(&first).unwrap(), "first new\n");
}

#[test]
fn old_workspace_history_migrates_once_and_follows_the_file_across_roots() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("work");
    let nested = root.join("folder");
    let state = temp.path().join("state");
    fs::create_dir_all(&nested).unwrap();
    let path = nested.join("main.cpp");
    fs::write(&path, "current\n").unwrap();
    let workspace = || Workspace::with_state_dir(root.clone(), &state).unwrap();
    workspace().persist().unwrap();
    let old_state = fs::read_dir(&state)
        .unwrap()
        .next()
        .unwrap()
        .unwrap()
        .path();
    let entry = serde_json::json!({"timestamp": 1, "path": path, "kind": "Save", "detail": "Previous version", "snapshot": "previous\n"});
    fs::write(
        old_state,
        serde_json::to_vec(&serde_json::json!({
            "recent": [&path], "history": [entry.clone(), entry], "ascii": true, "mouse": true
        }))
        .unwrap(),
    )
    .unwrap();
    let mut app = App::new(workspace());
    assert!(app.restore_session());
    assert_eq!(app.doc().unwrap().path, path);
    app.checkpoint_session().unwrap();
    assert!(app.ws.load_session().unwrap().is_some());
    assert_eq!(workspace().history.entries(&root).unwrap().len(), 2);
    let different = Workspace::with_state_dir(nested.clone(), &state).unwrap();
    let entries = different.history.entries(&nested).unwrap();
    assert_eq!(entries.len(), 2);
    assert_eq!(
        different.history.load(entries[0].id).unwrap().1.as_deref(),
        Some("previous\n")
    );
}

#[test]
fn test_panel_moves_cases_to_another_file_and_follows_open_tabs() {
    let temp = tempfile::tempdir().unwrap();
    let source = temp.path().join("bits.cpp");
    let destination = temp.path().join("tree_of_locking.cpp");
    fs::write(&source, "").unwrap();
    fs::write(&destination, "").unwrap();
    let state = temp.path().join("cases.json");
    let mut workspace = Workspace::new(temp.path().into()).unwrap();
    workspace.cases = CaseStore::new(state.clone());
    let existing = sample_case(1, "existing\n", "false\n");
    let misplaced = vec![
        sample_case(1, "first\n", "true\n"),
        sample_case(2, "second\n", "true\n"),
    ];
    workspace
        .cases
        .save(&source, &[], misplaced.clone())
        .unwrap();
    workspace
        .cases
        .save(&destination, &[], vec![existing.clone()])
        .unwrap();
    assert!(workspace
        .cases
        .move_cases(&source, &destination, &[])
        .is_err());

    let mut app = App::new(workspace);
    app.open(&source);
    let none = KeyModifiers::NONE;
    key(&mut app, KeyCode::F(10), none);
    let mut terminal = Terminal::new(TestBackend::new(60, 18)).unwrap();
    terminal.draw(|frame| ui::render(frame, &mut app)).unwrap();
    assert!(app
        .hits
        .case_actions
        .iter()
        .any(|(action, _)| matches!(action, crate::test_cases::CaseAction::Move)));
    key(&mut app, KeyCode::Char('m'), none);
    app.paste("tree_of_locking");
    key(&mut app, KeyCode::Enter, none);
    assert_eq!(app.ws.cases.load(&source).unwrap(), misplaced);
    key(&mut app, KeyCode::Enter, none);
    assert_eq!(app.doc().unwrap().path, destination);
    assert_eq!(app.cases.selected, 1);
    let saved = CaseStore::new(state);
    assert!(saved.load(&source).unwrap().is_empty());
    let moved = saved.load(&destination).unwrap();
    assert_eq!(&moved[0], &existing);
    assert_eq!(moved[1].id, 3);
    assert_eq!(moved[1].input, misplaced[0].input);
    assert_eq!(moved[1].expected, misplaced[0].expected);
    assert_eq!(&moved[2], &misplaced[1]);
    key(&mut app, KeyCode::F(3), none);
    app.tick();
    assert_eq!(app.cases.path.as_ref(), Some(&source));
    assert!(app.cases.cases.is_empty());
    key(&mut app, KeyCode::F(3), none);
    app.tick();
    assert_eq!(app.cases.path.as_ref(), Some(&destination));
    assert_eq!(app.cases.cases, moved);
}

fn suite_results(
    job: jobs::Job<jobs::SuiteUpdate>,
) -> (
    usize,
    String,
    Vec<crate::test_cases::CaseResult>,
    jobs::SuiteFinish,
) {
    let mut compiles = 0;
    let mut log = String::new();
    let mut results = vec![];
    loop {
        match job.rx.recv_timeout(Duration::from_secs(12)).unwrap() {
            jobs::SuiteUpdate::Compiling => compiles += 1,
            jobs::SuiteUpdate::BuildLog(text) => log.push_str(&text),
            jobs::SuiteUpdate::Running | jobs::SuiteUpdate::Diagnostics(_) => {}
            jobs::SuiteUpdate::Case(result) => results.push(result),
            jobs::SuiteUpdate::Finished(finish) => return (compiles, log, results, finish),
        }
    }
}

#[test]
fn cpp_suite_compiles_one_snapshot_and_does_not_start_cases_on_build_failure() {
    if !std::process::Command::new("g++")
        .arg("--version")
        .output()
        .is_ok_and(|r| r.status.success())
    {
        return;
    }
    let temp = tempfile::tempdir().unwrap();
    let source = temp.path().join("main.cpp");
    fs::write(&source, "#error old disk copy").unwrap();
    let request = RunRequest {
        workspace: temp.path().into(),
        path: source,
        language: Language::Cpp,
        input: String::new(),
        code: "#include <iostream>\nint main(){ int n; std::cin >> n; std::cout << n * 2; }".into(),
    };
    let cases = vec![sample_case(1, "2\n", "4\n"), sample_case(2, "3\n", "9\n")];
    let (compiles, _, mut results, finished) =
        suite_results(jobs::run_suite(request.clone(), cases.clone()));
    assert_eq!(compiles, 1);
    assert!(matches!(finished, jobs::SuiteFinish::Completed));
    results.sort_by_key(|result| result.id);
    assert_eq!(results.len(), 2);
    assert_eq!(results[0].verdict, Verdict::Passed);
    assert_eq!(results[1].verdict, Verdict::WrongAnswer);
    assert_eq!(results[1].stdout, "6");
    assert_eq!(results[1].mismatch.as_ref().unwrap().line, 1);

    let (compiles, log, results, finished) = suite_results(jobs::run_suite(
        RunRequest {
            code: "#error SUITE_COMPILER_DIAGNOSTIC\n".into(),
            ..request
        },
        cases,
    ));
    assert_eq!(compiles, 1);
    assert!(matches!(finished, jobs::SuiteFinish::BuildFailed(_)));
    assert!(results.is_empty());
    assert!(log.contains("SUITE_COMPILER_DIAGNOSTIC"));
}

#[test]
fn suite_runs_in_parallel_with_separate_directories_and_checks_timeouts() {
    if !std::process::Command::new("python3")
        .arg("--version")
        .output()
        .is_ok_and(|r| r.status.success())
    {
        return;
    }
    let temp = tempfile::tempdir().unwrap();
    let source = temp.path().join("main.py");
    let request = RunRequest {
        workspace: temp.path().into(),
        path: source,
        language: Language::Python,
        input: String::new(),
        code: r#"from pathlib import Path
import sys
import time
case = input()
if case == 'timeout':
    time.sleep(10)
if case == 'runtime':
    print('stop here', file=sys.stderr)
    sys.exit(3)
with open('case-local', 'x') as f:
    f.write(case)
common = Path(__file__).parent
(common / case).touch()
while not all((common / name).exists() for name in ['left', 'right']):
    time.sleep(.01)
print(Path('case-local').read_text())
"#
        .into(),
    };
    let cases = vec![
        sample_case(1, "left\n", "left\n"),
        sample_case(2, "right\n", "right\n"),
        sample_case(3, "timeout\n", ""),
        sample_case(4, "runtime\n", ""),
    ];
    let (compiles, _, mut results, finish) = suite_results(jobs::run_suite_with(
        request.clone(),
        cases,
        2,
        Duration::from_secs(2),
    ));
    assert!(matches!(finish, jobs::SuiteFinish::Completed));
    assert_eq!(compiles, 0);
    results.sort_by_key(|result| result.id);
    assert_eq!(
        results
            .iter()
            .map(|result| result.verdict)
            .collect::<Vec<_>>(),
        [
            Verdict::Passed,
            Verdict::Passed,
            Verdict::TimedOut,
            Verdict::RuntimeError
        ]
    );
    assert!(results[3].stderr.contains("stop here"));
    assert!(!temp.path().join("case-local").exists());

    let job = jobs::run_suite_with(
        request,
        vec![sample_case(1, "timeout\n", "")],
        1,
        Duration::from_secs(30),
    );
    assert!(matches!(
        job.rx.recv_timeout(Duration::from_secs(2)).unwrap(),
        jobs::SuiteUpdate::Running
    ));
    job.stop();
    assert!(matches!(suite_results(job).3, jobs::SuiteFinish::Stopped));
}

#[test]
fn test_panel_edits_multiline_cases_and_reruns_only_failures() {
    if !std::process::Command::new("python3")
        .arg("--version")
        .output()
        .is_ok_and(|r| r.status.success())
    {
        return;
    }
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("main.py");
    fs::write(&path, "print(sum(int(value) for value in open(0)))\n").unwrap();
    let mut workspace = Workspace::new(temp.path().into()).unwrap();
    workspace.cases = CaseStore::new(temp.path().join("local-cases.json"));
    let mut app = App::new(workspace);
    app.open(&path);
    let none = KeyModifiers::NONE;
    key(&mut app, KeyCode::F(10), none);
    let mut terminal = Terminal::new(TestBackend::new(60, 18)).unwrap();
    terminal.draw(|frame| ui::render(frame, &mut app)).unwrap();
    assert!(app.focus == Focus::Tests);
    assert!(!app.hits.case_panel.is_empty());
    for (input, expected) in [("1\r\n3\r\n", "4\r\n"), ("2\n3\n0\n0\n0\n0\n0\n0\n", "9\n")] {
        key(&mut app, KeyCode::Char('n'), none);
        terminal.draw(|frame| ui::render(frame, &mut app)).unwrap();
        assert!(!app.hits.case_fields[2].is_empty());
        key(&mut app, KeyCode::Tab, none);
        app.paste(input);
        key(&mut app, KeyCode::Tab, none);
        app.paste(expected);
        key(&mut app, KeyCode::Char('s'), KeyModifiers::CONTROL);
    }
    let saved = app.ws.cases.load(&path).unwrap();
    assert_eq!(saved.len(), 2);
    assert_eq!(saved[0].input, "1\r\n3\r\n");
    assert_eq!(saved[0].expected, "4\r\n");
    key(&mut app, KeyCode::Char('a'), none);
    assert!(app.cases.running());
    let wait = |app: &mut App| {
        let deadline = Instant::now() + Duration::from_secs(10);
        while app.cases.running() {
            assert!(Instant::now() < deadline, "test suite did not finish");
            app.tick();
            std::thread::sleep(Duration::from_millis(5));
        }
    };
    wait(&mut app);
    assert_eq!(app.cases.results[&1].verdict, Verdict::Passed);
    assert_eq!(app.cases.results[&2].verdict, Verdict::WrongAnswer);
    let tests = app.ws.history.entries(&app.ws.root).unwrap();
    assert_eq!(
        (&*tests[0].kind, &*tests[0].detail),
        ("Tests", "1/2 passed")
    );
    terminal.draw(|frame| ui::render(frame, &mut app)).unwrap();
    let buffer = terminal.backend().buffer();
    let input = app.hits.case_input;
    let (detail, result) = app.hits.case_details[0];
    assert!(detail == Detail::Result);
    assert_eq!(input.y, result.y);
    assert_eq!(input.right(), result.x);
    assert_eq!(buffer[(input.x + 1, input.y + 1)].symbol(), "2");
    let screen: String = buffer.content.iter().map(|cell| cell.symbol()).collect();
    assert!(screen.contains("First difference on line 1"));
    key(&mut app, KeyCode::Char('2'), none);
    key(&mut app, KeyCode::PageDown, none);
    terminal.draw(|frame| ui::render(frame, &mut app)).unwrap();
    assert!(app.cases.input_scroll > 0);
    assert_eq!(app.cases.scroll, 0);
    assert!(app.cases.detail == Detail::Result);
    key(&mut app, KeyCode::Char('4'), none);
    assert!(app.cases.detail == Detail::Actual);
    assert!(!app.cases.input_focused);
    key(&mut app, KeyCode::Esc, none);
    assert!(app.focus == Focus::Editor);
    app.doc_mut().unwrap().replace_all("print(9)\n");
    key(&mut app, KeyCode::F(10), none);
    key(&mut app, KeyCode::Char('f'), none);
    assert_eq!(
        app.cases.pending.iter().copied().collect::<Vec<_>>(),
        vec![2]
    );
    wait(&mut app);
    assert_eq!(app.cases.results[&1].stdout, "4\n");
    assert_eq!(app.cases.results[&2].verdict, Verdict::Passed);
}

#[test]
fn preserves_each_tab_and_undoes_unicode_edits() {
    let temp = tempfile::tempdir().unwrap();
    let a = temp.path().join("a.cpp");
    let b = temp.path().join("b.py");
    fs::write(&a, "α\noriginal\n").unwrap();
    fs::write(&b, "print(1)\n").unwrap();
    let mut app = App::new(Workspace::new(temp.path().into()).unwrap());
    app.open(&a);
    let doc = app.doc_mut().unwrap();
    doc.point(1, 3, false);
    doc.insert("界");
    app.open(&b);
    app.doc_mut().unwrap().insert("# note\n");
    key(&mut app, KeyCode::F(3), KeyModifiers::NONE);
    assert_eq!(app.doc().unwrap().path, a);
    assert_eq!(app.doc().unwrap().text(), "α\nori界ginal\n");
    assert_eq!(app.doc().unwrap().column(), 5);
    app.doc_mut().unwrap().undo(false);
    assert!(!app.doc().unwrap().dirty);
    let doc = app.doc_mut().unwrap();
    doc.insert(" x");
    fs::write(&a, "external\n").unwrap();
    assert!(doc.save().is_err());
    assert_eq!(fs::read_to_string(a).unwrap(), "external\n");
}

#[test]
fn draws_responsive_layout_without_losing_editor_state() {
    let temp = tempfile::tempdir().unwrap();
    let a = temp.path().join("main.cpp");
    fs::write(&a, "int main() {}\n").unwrap();
    let mut app = App::new(Workspace::new(temp.path().into()).unwrap());
    app.open(&a);
    app.doc_mut().unwrap().insert("// local\n");
    for (cols, rows, label) in [
        (132, 36, "EXPLORER"),
        (100, 26, "EXPLORER"),
        (70, 20, "main.cpp"),
        (58, 17, "Resize"),
    ] {
        let mut terminal = Terminal::new(TestBackend::new(cols, rows)).unwrap();
        terminal.draw(|frame| ui::render(frame, &mut app)).unwrap();
        let screen = terminal
            .backend()
            .buffer()
            .content
            .iter()
            .map(|c| c.symbol())
            .collect::<String>();
        assert!(screen.contains(label), "{cols} cols should show {label}");
        assert!(app.doc().unwrap().dirty);
    }
    app.focus = Focus::Input;
    app.paste("4\n9");
    key(&mut app, KeyCode::Left, KeyModifiers::NONE);
    key(&mut app, KeyCode::Char('2'), KeyModifiers::NONE);
    assert_eq!(app.console.input.text(), "4\n29");
}

#[test]
fn runs_cpp_with_input_and_reports_compiler_errors() {
    if !std::process::Command::new("g++")
        .arg("--version")
        .output()
        .is_ok_and(|r| r.status.success())
    {
        return;
    }
    let temp = tempfile::tempdir().unwrap();
    let source = temp.path().join("main.cpp");
    let request = |code: &str| RunRequest {
        workspace: temp.path().into(),
        path: source.clone(),
        code: code.into(),
        input: "21\n".into(),
        language: Language::Cpp,
    };
    let valid = jobs::run(request(
        "#include <iostream>\nint main(){int n;std::cin>>n;std::cout<<n*2<<'\\n';}",
    ));
    let mut output = String::new();
    loop {
        match valid.rx.recv_timeout(Duration::from_secs(10)).unwrap() {
            Update::Output(false, s) => output.push_str(&s),
            Update::Finished(o) => {
                assert_eq!(o.code, Some(0));
                break;
            }
            _ => {}
        }
    }
    assert_eq!(output.trim(), "42");
    let bad = jobs::run(request("int main() { bogus }"));
    let mut errors = String::new();
    loop {
        match bad.rx.recv_timeout(Duration::from_secs(10)).unwrap() {
            Update::Output(true, s) => errors.push_str(&s),
            Update::Finished(o) => {
                assert_ne!(o.code, Some(0));
                break;
            }
            _ => {}
        }
    }
    assert!(errors.contains("error:"));
}

fn wait_for_run(app: &mut App) {
    let deadline = Instant::now() + Duration::from_secs(10);
    while app.console.outcome.is_none() {
        assert!(Instant::now() < deadline, "run did not finish");
        app.tick();
        std::thread::sleep(Duration::from_millis(5));
    }
}

#[test]
fn run_history_restores_the_submitted_input_and_result_in_a_new_session() {
    if std::process::Command::new("python3")
        .arg("--version")
        .output()
        .is_err()
    {
        return;
    }
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("workspace");
    let state = temp.path().join("state");
    fs::create_dir(&root).unwrap();
    let file = root.join("main.py");
    fs::write(
        &file,
        concat!(
            "import sys\n",
            "text = sys.stdin.read()\n",
            "sys.stdout.write(text)\n",
            "print('stderr for ' + text.splitlines()[0], file=sys.stderr)\n",
            "sys.exit(3 if text.startswith('second') else 0)\n",
        ),
    )
    .unwrap();
    let workspace = || Workspace::with_state_dir(root.clone(), &state).unwrap();
    let mut app = App::new(workspace());
    app.open(&file);
    let first = "first\n\n42\n";
    let second = "second\ninput\n";
    app.console.input.insert(first);
    key(&mut app, KeyCode::F(5), KeyModifiers::NONE);
    app.console.input.clear();
    app.console.input.insert(second);
    wait_for_run(&mut app);
    key(&mut app, KeyCode::F(5), KeyModifiers::NONE);
    wait_for_run(&mut app);
    drop(app);

    let mut reopened = App::new(workspace());
    key(&mut reopened, KeyCode::Char('4'), KeyModifiers::ALT);
    assert!(reopened
        .choices()
        .iter()
        .all(|choice| !choice.label.starts_with("Run")));
    key(&mut reopened, KeyCode::Esc, KeyModifiers::NONE);
    key(&mut reopened, KeyCode::F(11), KeyModifiers::NONE);
    assert_eq!(reopened.choices().len(), 2);
    key(&mut reopened, KeyCode::Enter, KeyModifiers::NONE);
    assert_eq!(reopened.doc().unwrap().path, file);
    assert_eq!(reopened.console.input.text(), second);
    assert_eq!(reopened.console.output, second);
    assert_eq!(reopened.console.outcome.as_ref().unwrap().code, Some(3));
    assert!(!reopened.console.errors);
    key(&mut reopened, KeyCode::F(7), KeyModifiers::NONE);
    assert!(reopened.console.errors);
    assert_eq!(reopened.console.diagnostics, "stderr for second\n");

    key(&mut reopened, KeyCode::F(11), KeyModifiers::NONE);
    reopened.paste("Completed");
    assert_eq!(reopened.choices().len(), 1);
    key(&mut reopened, KeyCode::Enter, KeyModifiers::NONE);
    assert_eq!(reopened.console.input.text(), first);
    assert_eq!(reopened.console.output, first);
    assert_eq!(reopened.console.diagnostics, "stderr for first\n");
    assert_eq!(reopened.console.outcome.as_ref().unwrap().code, Some(0));
}

#[test]
fn live_checks_mark_the_unsaved_buffer_without_running_it() {
    if std::process::Command::new("python3")
        .arg("--version")
        .output()
        .is_err()
    {
        return;
    }
    let temp = tempfile::tempdir().unwrap();
    let file = temp.path().join("main.py");
    let other = temp.path().join("other.py");
    let saved = "print('saved')\n";
    fs::write(&file, saved).unwrap();
    fs::write(&other, saved).unwrap();
    let mut app = App::new(Workspace::new(temp.path().into()).unwrap());
    app.open(&file);
    app.doc_mut()
        .unwrap()
        .replace_all("value = 1\nif :\n    pass\n");
    let wait_for_check = |app: &mut App| {
        let deadline = Instant::now() + Duration::from_secs(8);
        while !app.doc().unwrap().diagnostics_current {
            assert!(Instant::now() < deadline, "live check did not finish");
            app.tick();
            std::thread::sleep(Duration::from_millis(10));
        }
    };
    wait_for_check(&mut app);
    assert_eq!(app.doc().unwrap().error_lines, [1].into());
    assert_eq!(fs::read_to_string(&file).unwrap(), saved);
    assert!(app.console.outcome.is_none());

    app.open(&other);
    assert!(app.doc().unwrap().error_lines.is_empty());
    app.open(&file);
    assert_eq!(app.doc().unwrap().error_lines, [1].into());
    app.doc_mut()
        .unwrap()
        .replace_all("from pathlib import Path\nPath('executed').touch()\n");
    assert!(app.doc().unwrap().error_lines.is_empty());
    wait_for_check(&mut app);
    assert!(app.doc().unwrap().error_lines.is_empty());
    assert!(!temp.path().join("executed").exists());
}

#[test]
fn missing_cpp_branch_brace_replaces_follow_on_errors_with_the_header_line() {
    if !std::process::Command::new(std::env::var_os("CXX").unwrap_or_else(|| "g++".into()))
        .arg("--version")
        .output()
        .is_ok_and(|r| r.status.success())
    {
        return;
    }
    let temp = tempfile::tempdir().unwrap();
    let file = temp.path().join("ticket.cpp");
    let source = concat!(
        "int readRow() { return 1; }\n",
        "int main() {\n",
        "    int q = 1;\n",
        "    const char* op = \"UPDATE\";\n",
        "    while (q--) {\n",
        "        int res = 0;\n",
        "        if (op[0] == 'U')\n",
        "\n",
        "            auto newRow = readRow();\n",
        "\n",
        "            res += newRow;\n",
        "        }\n",
        "        if (res != 0) {}\n",
        "    }\n",
        "    return 0;\n",
        "}\n",
        "int still_broken = missing;\n",
    );
    fs::write(&file, source).unwrap();
    let ws = Workspace::with_state_dir(temp.path().into(), &temp.path().join("state")).unwrap();
    ws.cases
        .save(&file, &[], vec![sample_case(1, "", "")])
        .unwrap();
    let mut app = App::new(ws);
    app.open(&file);
    let deadline = Instant::now() + Duration::from_secs(8);
    while !app.doc().unwrap().diagnostics_current {
        assert!(Instant::now() < deadline, "live check did not finish");
        app.tick();
        std::thread::sleep(Duration::from_millis(10));
    }
    let expected = [6, 16].into();
    assert_eq!(app.doc().unwrap().error_lines, expected);

    key(&mut app, KeyCode::F(5), KeyModifiers::NONE);
    wait_for_run(&mut app);
    assert_eq!(app.doc().unwrap().error_lines, expected);
    assert!(app.console.diagnostics.contains("newRow"));

    app.doc_mut().unwrap().error_lines.clear();
    key(&mut app, KeyCode::F(10), KeyModifiers::NONE);
    key(&mut app, KeyCode::Char('a'), KeyModifiers::NONE);
    assert!(app.cases.running());
    let deadline = Instant::now() + Duration::from_secs(8);
    while app.cases.running() {
        assert!(Instant::now() < deadline, "test run did not finish");
        app.tick();
        std::thread::sleep(Duration::from_millis(10));
    }
    assert_eq!(app.doc().unwrap().error_lines, expected);
    assert_eq!(fs::read_to_string(&file).unwrap(), source);
}

#[test]
fn failed_compile_opens_the_first_diagnostic_in_a_narrow_terminal() {
    if !std::process::Command::new("g++")
        .arg("--version")
        .output()
        .is_ok_and(|r| r.status.success())
    {
        return;
    }
    let temp = tempfile::tempdir().unwrap();
    let file = temp.path().join("main.cpp");
    fs::write(
        &file,
        "#error FIRST_ERROR\n".to_owned() + &"#warning FOLLOW_UP\n".repeat(16),
    )
    .unwrap();
    let mut app = App::new(Workspace::new(temp.path().into()).unwrap());
    app.open(&file);
    app.console.open = false;
    let mut terminal = Terminal::new(TestBackend::new(60, 18)).unwrap();
    terminal.draw(|frame| ui::render(frame, &mut app)).unwrap();
    assert!(app.hits.output.is_empty());

    key(&mut app, KeyCode::F(5), KeyModifiers::NONE);
    wait_for_run(&mut app);
    assert!(app.console.failed());
    assert!(app.focus == Focus::Editor);
    assert_eq!(app.doc().unwrap().error_lines, [0].into());
    terminal.draw(|frame| ui::render(frame, &mut app)).unwrap();
    let palette = crate::design::Design::new(app.ws.state.ascii);
    let editor = app.hits.editor;
    let buffer = terminal.backend().buffer();
    assert_eq!(buffer[(editor.x, editor.y)].symbol(), "!");
    assert_eq!(buffer[(editor.x, editor.y)].fg, palette.error);
    assert_eq!(
        buffer[(editor.x + app.hits.gutter + 1, editor.y)].bg,
        palette.error_line
    );
    assert_ne!(buffer[(editor.x, editor.y + 1)].symbol(), "!");
    let visible_diagnostics = |terminal: &Terminal<TestBackend>, app: &App| {
        let buffer = terminal.backend().buffer();
        let output = app.hits.output;
        (output.y..output.bottom())
            .flat_map(|row| (output.x..output.right()).map(move |col| buffer[(col, row)].symbol()))
            .collect::<String>()
    };
    assert!(visible_diagnostics(&terminal, &app).contains("FIRST_ERROR"));

    app.focus = Focus::Output;
    key(&mut app, KeyCode::End, KeyModifiers::NONE);
    terminal.draw(|frame| ui::render(frame, &mut app)).unwrap();
    assert!(visible_diagnostics(&terminal, &app).contains("FOLLOW_UP"));
    assert!(!visible_diagnostics(&terminal, &app).contains("FIRST_ERROR"));
    key(&mut app, KeyCode::Home, KeyModifiers::NONE);
    terminal.draw(|frame| ui::render(frame, &mut app)).unwrap();
    assert!(visible_diagnostics(&terminal, &app).contains("FIRST_ERROR"));

    key(&mut app, KeyCode::F(4), KeyModifiers::NONE);
    terminal.draw(|frame| ui::render(frame, &mut app)).unwrap();
    assert!(app.hits.output.is_empty());
}

#[test]
fn test_case_runtime_error_highlights_its_source_line() {
    if std::process::Command::new("python3")
        .arg("--version")
        .output()
        .is_err()
    {
        return;
    }
    let temp = tempfile::tempdir().unwrap();
    let file = temp.path().join("main.py");
    fs::write(&file, "value = 0\nprint(21 / value)\n").unwrap();
    let mut ws = Workspace::new(temp.path().into()).unwrap();
    ws.cases = CaseStore::new(temp.path().join("cases.json"));
    ws.cases
        .save(&file, &[], vec![sample_case(1, "", "")])
        .unwrap();
    let mut app = App::new(ws);
    app.open(&file);
    key(&mut app, KeyCode::F(10), KeyModifiers::NONE);
    key(&mut app, KeyCode::Char('a'), KeyModifiers::NONE);
    assert!(app.cases.running());
    let deadline = Instant::now() + Duration::from_secs(10);
    while app.cases.running() {
        assert!(Instant::now() < deadline, "test run did not finish");
        app.tick();
        std::thread::sleep(Duration::from_millis(5));
    }
    assert_eq!(app.doc().unwrap().error_lines, [1].into());
    assert_eq!(app.cases.results[&1].verdict, Verdict::RuntimeError);
}

#[test]
fn failed_run_with_only_stdout_reports_its_exit_status() {
    if !std::process::Command::new("python3")
        .arg("--version")
        .output()
        .is_ok_and(|r| r.status.success())
    {
        return;
    }
    let temp = tempfile::tempdir().unwrap();
    let file = temp.path().join("main.py");
    fs::write(&file, "print('Program output')\nraise SystemExit(7)\n").unwrap();
    let mut app = App::new(Workspace::new(temp.path().into()).unwrap());
    app.open(&file);
    key(&mut app, KeyCode::F(5), KeyModifiers::NONE);
    wait_for_run(&mut app);
    assert!(app.console.failed());
    assert!(app.console.errors);
    assert!(app.console.diagnostics.contains("exited with status 7"));
    key(&mut app, KeyCode::F(7), KeyModifiers::NONE);
    assert!(!app.console.errors);
    assert_eq!(app.console.output.trim(), "Program output");
}

#[test]
fn streams_and_stops_a_running_job() {
    if std::process::Command::new("python3")
        .arg("--version")
        .output()
        .is_err()
    {
        return;
    }
    let temp = tempfile::tempdir().unwrap();
    let run = jobs::run(RunRequest {
        workspace: temp.path().into(),
        path: temp.path().join("wait.py"),
        code: "import time\nprint('started')\ntime.sleep(20)\n".into(),
        input: String::new(),
        language: Language::Python,
    });
    loop {
        match run.rx.recv_timeout(Duration::from_secs(4)).unwrap() {
            Update::Output(false, s) if s.contains("started") => break,
            Update::Finished(o) => panic!("ended early: {o:?}"),
            _ => {}
        }
    }
    let start = Instant::now();
    run.stop();
    loop {
        if let Update::Finished(o) = run.rx.recv_timeout(Duration::from_secs(2)).unwrap() {
            assert_eq!(o.message, "Stopped");
            break;
        }
    }
    assert!(start.elapsed() < Duration::from_secs(2));
}

#[test]
fn modal_escape_and_disk_save_are_real() {
    let temp = tempfile::tempdir().unwrap();
    let source = temp.path().join("sample.py");
    fs::write(&source, "print(42)\n").unwrap();
    let mut app = App::new(Workspace::new(temp.path().into()).unwrap());
    app.open(&source);
    key(&mut app, KeyCode::F(1), KeyModifiers::NONE);
    assert!(app.overlay.is_some());
    key(&mut app, KeyCode::Esc, KeyModifiers::NONE);
    assert!(app.overlay.is_none());
    key(&mut app, KeyCode::Char('i'), KeyModifiers::NONE);
    assert!(app.mode == Mode::Insert);
    app.paste("# local\n");
    key(&mut app, KeyCode::Char('s'), KeyModifiers::CONTROL);
    let deadline = Instant::now() + Duration::from_secs(2);
    while app.saving_current() && Instant::now() < deadline {
        app.tick();
        std::thread::sleep(Duration::from_millis(10));
    }
    assert!(!app.saving_current());
    assert_eq!(
        Document::open(source).unwrap().text(),
        "# local\nprint(42)\n"
    );
}

#[test]
fn javascript_snapshot_resolves_relative_imports() {
    let Ok(version) = std::process::Command::new("node")
        .args(["-p", "typeof require('node:module').registerHooks"])
        .output()
    else {
        return;
    };
    if version.stdout != b"function\n" {
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let main = dir.path().join("main.mjs");
    fs::write(&main, "throw new Error('disk copy')\n").unwrap();
    fs::write(dir.path().join("helper.mjs"), "export const count = 12;\n").unwrap();
    let job = jobs::run(RunRequest {
        workspace: dir.path().into(),
        path: main,
        code: "import {count} from './helper.mjs'; console.log(count + 1);".into(),
        input: String::new(),
        language: Language::JavaScript,
    });
    let mut out = String::new();
    let mut err = String::new();
    loop {
        match job.rx.recv_timeout(Duration::from_secs(5)).unwrap() {
            Update::Output(false, s) => out.push_str(&s),
            Update::Output(true, s) => err.push_str(&s),
            Update::Finished(o) => {
                assert_eq!(o.code, Some(0), "{err}");
                break;
            }
            _ => {}
        }
    }
    assert_eq!(out.trim(), "13");
}

#[test]
fn gutter_and_mouse_keep_the_same_cells_at_line_ten() {
    let temp = tempfile::tempdir().unwrap();
    let file = temp.path().join("bits.cpp");
    fs::write(&file, "abc\n".repeat(150)).unwrap();
    let mut app = App::new(Workspace::new(temp.path().into()).unwrap());
    app.open(&file);
    app.ws.state.mouse = true;
    let mut terminal = Terminal::new(TestBackend::new(100, 32)).unwrap();
    terminal.draw(|frame| ui::render(frame, &mut app)).unwrap();
    let editor = app.hits.editor;
    let column = editor.x + app.hits.gutter;
    let buffer = terminal.backend().buffer();
    for row in [editor.y, editor.y + 8, editor.y + 9] {
        assert_eq!(buffer[(column, row)].symbol(), "a");
        assert!(matches!(buffer[(column - 2, row)].symbol(), "│" | "|"));
    }
    app.mouse(crossterm::event::MouseEvent {
        kind: crossterm::event::MouseEventKind::Down(crossterm::event::MouseButton::Left),
        column: column + 1,
        row: editor.y + 9,
        modifiers: KeyModifiers::NONE,
    });
    assert_eq!(app.doc().unwrap().cursor.row, 9);
    assert_eq!(app.doc().unwrap().column(), 1);
}

#[test]
fn leader_shortcuts_open_configured_navigation_and_neovim() {
    let temp = tempfile::tempdir().unwrap();
    let file = temp.path().join("main.cpp");
    fs::write(&file, "int main() {}\n").unwrap();
    let mut app = App::new(Workspace::new(temp.path().into()).unwrap());
    app.open(&file);
    for letter in [' ', 'f', 'b'] {
        key(&mut app, KeyCode::Char(letter), KeyModifiers::NONE);
    }
    assert!(matches!(
        app.overlay.as_ref().unwrap().dialog,
        crate::app::Dialog::Buffers
    ));
    assert_eq!(app.choices()[0].label, "main.cpp");
    key(&mut app, KeyCode::Esc, KeyModifiers::NONE);
    for letter in [' ', 'n'] {
        key(&mut app, KeyCode::Char(letter), KeyModifiers::NONE);
    }
    assert_eq!(app.neovim.take().unwrap().0, file);
    app.doc_mut().unwrap().insert("// unsaved\n");
    for letter in [' ', 'n'] {
        key(&mut app, KeyCode::Char(letter), KeyModifiers::NONE);
    }
    assert!(app.neovim.is_none());
}

#[test]
fn navigation_labels_fit_and_dismissed_pickers_restore_explorer_highlight() {
    let temp = tempfile::tempdir().unwrap();
    let mut app = App::new(Workspace::new(temp.path().into()).unwrap());
    app.ws.state.mouse = true;
    let mut terminal = Terminal::new(TestBackend::new(100, 28)).unwrap();
    terminal.draw(|frame| ui::render(frame, &mut app)).unwrap();
    let history = app.hits.rail[3];
    let explorer = app.hits.rail[0];
    assert_ne!(history.y, explorer.y);
    let screen = terminal
        .backend()
        .buffer()
        .content
        .iter()
        .map(|cell| cell.symbol())
        .collect::<String>();
    assert!(screen.contains("Recent Files"));
    assert!(screen.contains("Quantum AI"));
    let selection = terminal.backend().buffer()[(explorer.x, explorer.y)].bg;
    app.mouse(crossterm::event::MouseEvent {
        kind: crossterm::event::MouseEventKind::Down(crossterm::event::MouseButton::Left),
        column: history.x + 1,
        row: history.y,
        modifiers: KeyModifiers::NONE,
    });
    terminal.draw(|frame| ui::render(frame, &mut app)).unwrap();
    assert_eq!(
        terminal.backend().buffer()[(history.x, history.y)].bg,
        selection
    );
    key(&mut app, KeyCode::Esc, KeyModifiers::NONE);
    terminal.draw(|frame| ui::render(frame, &mut app)).unwrap();
    assert_eq!(
        terminal.backend().buffer()[(explorer.x, explorer.y)].bg,
        selection
    );
    assert_ne!(
        terminal.backend().buffer()[(history.x, history.y)].bg,
        selection
    );
}

#[test]
fn ai_composer_remains_editable_across_layouts() {
    use crate::ai::ChatMode;

    let temp = tempfile::tempdir().unwrap();
    let file = temp.path().join("main.cpp");
    fs::write(&file, "int main() {}\n").unwrap();
    let mut app = App::new(Workspace::new(temp.path().into()).unwrap());
    app.open(&file);
    key(&mut app, KeyCode::F(8), KeyModifiers::NONE);
    assert_eq!(app.ai.mode, ChatMode::Auto);
    app.paste("Explain 界x");
    key(&mut app, KeyCode::Left, KeyModifiers::NONE);
    key(&mut app, KeyCode::Backspace, KeyModifiers::NONE);
    key(&mut app, KeyCode::End, KeyModifiers::NONE);
    key(&mut app, KeyCode::Enter, KeyModifiers::SHIFT);
    key(&mut app, KeyCode::Char('j'), KeyModifiers::NONE);
    assert_eq!(app.ai.draft.text(), "Explain x\nj");
    assert!(app.ai.turns.is_empty());

    for (cols, rows) in [(60, 18), (100, 18), (120, 25), (160, 33)] {
        let mut terminal = Terminal::new(TestBackend::new(cols, rows)).unwrap();
        terminal.draw(|frame| ui::render(frame, &mut app)).unwrap();
        let screen = terminal
            .backend()
            .buffer()
            .content
            .iter()
            .map(|cell| cell.symbol())
            .collect::<String>();
        for label in [
            "Auto",
            "Message",
            "main.cpp",
            "Enter Send",
            "Ctrl+T Prompts",
        ] {
            assert!(screen.contains(label), "{cols}x{rows} missing {label}");
        }
        assert!(app.hits.ai.width > 0);
        assert_eq!(app.hits.editor.width > 0, cols >= 160);
    }
    key(&mut app, KeyCode::Char('t'), KeyModifiers::CONTROL);
    app.paste("Fix");
    key(&mut app, KeyCode::Enter, KeyModifiers::NONE);
    assert_eq!(app.ai.mode, ChatMode::Edit);
    assert!(app.ai.draft.text().starts_with("Explain x\nj\nFix "));
    key(&mut app, KeyCode::Esc, KeyModifiers::NONE);
    key(&mut app, KeyCode::F(8), KeyModifiers::NONE);
    assert!(app.ai.draft.text().starts_with("Explain x\nj\nFix "));
}

#[test]
fn ai_edits_save_and_refuse_stale_source() {
    use crate::ai::{ChatMode, EditReply};
    let temp = tempfile::tempdir().unwrap();
    let file = temp.path().join("main.cpp");
    let original = "int a = 1;\nint b = 2;\n";
    fs::write(&file, original).unwrap();
    let mut app = App::new(Workspace::new(temp.path().into()).unwrap());
    app.open(&file);
    key(&mut app, KeyCode::F(8), KeyModifiers::NONE);
    let answer = r#"Changes below.
```quantum-edit
{"edits":[{"search":"a = 1","replace":"a = 3"},{"search":"b = 2","replace":"b = 4"}]}
```
"#;
    let proposal = EditReply::parse(file.clone(), original.into(), answer, ChatMode::Edit)
        .unwrap()
        .unwrap()
        .proposal
        .unwrap();

    let unmarked = "```cpp\nint changed;\n```";
    assert!(
        EditReply::parse(file.clone(), original.into(), unmarked, ChatMode::Edit)
            .unwrap()
            .is_none()
    );
    let lone_json = "```json\n{\"edits\":[{\"search\":\"a = 1\",\"replace\":\"a = 3\"}]}\n```";
    assert!(
        EditReply::parse(file.clone(), original.into(), lone_json, ChatMode::Edit)
            .unwrap()
            .is_some()
    );
    let example = format!("An example structure follows.\n{lone_json}");
    assert!(
        EditReply::parse(file.clone(), original.into(), &example, ChatMode::Edit)
            .unwrap()
            .is_none()
    );
    let incomplete = "```quantum-edit\n{}\n";
    assert!(EditReply::parse(file.clone(), original.into(), incomplete, ChatMode::Edit).is_err());
    assert!(EditReply::parse(file.clone(), original.repeat(2), answer, ChatMode::Edit).is_err());
    assert!(
        EditReply::parse(file.clone(), original.into(), lone_json, ChatMode::Auto)
            .unwrap()
            .is_none()
    );

    let question_reply = serde_json::json!({"message": answer, "edits": []});
    let reply = EditReply::parse(
        file.clone(),
        original.into(),
        &question_reply.to_string(),
        ChatMode::Auto,
    )
    .unwrap()
    .unwrap();
    assert_eq!(reply.message.as_deref(), Some(answer));
    assert!(
        reply.proposal.is_none(),
        "code examples in chat must not be applied"
    );

    let finish_save = |app: &mut App| {
        let deadline = Instant::now() + Duration::from_secs(3);
        while app.ai_busy() && Instant::now() < deadline {
            app.tick();
            std::thread::sleep(Duration::from_millis(1));
        }
        assert!(!app.ai_busy());
    };

    app.pending_ai_edit = Some(proposal.clone());
    finish_save(&mut app);
    let saved = "int a = 3;\nint b = 4;\n";
    assert_eq!(fs::read_to_string(&file).unwrap(), saved);
    assert_eq!(app.doc().unwrap().text(), saved);
    assert!(!app.doc().unwrap().dirty);
    assert!(app.focus == Focus::Ai);
    let entries = app.ws.history.entries(&app.ws.root).unwrap();
    let (_, snapshot) = app.ws.history.load(entries[0].id).unwrap();
    assert_eq!(snapshot.as_deref(), Some(original));

    key(&mut app, KeyCode::Char('r'), KeyModifiers::CONTROL);
    let mut terminal = Terminal::new(TestBackend::new(80, 22)).unwrap();
    terminal.draw(|frame| ui::render(frame, &mut app)).unwrap();
    let screen = terminal
        .backend()
        .buffer()
        .content
        .iter()
        .map(|cell| cell.symbol())
        .collect::<String>();
    assert!(screen.contains("Saved AI changes"));
    assert!(screen.contains("- a = 1"));
    assert!(screen.contains("+ b = 4"));
    key(&mut app, KeyCode::Enter, KeyModifiers::NONE);
    assert!(app.overlay.is_none());
    key(&mut app, KeyCode::Esc, KeyModifiers::NONE);
    key(&mut app, KeyCode::Char('u'), KeyModifiers::NONE);
    assert_eq!(app.doc().unwrap().text(), original);
    assert!(app.doc().unwrap().dirty);
    assert_eq!(fs::read_to_string(&file).unwrap(), saved);

    app.pending_ai_edit = Some(proposal.clone());
    app.doc_mut().unwrap().insert("// newer\n");
    finish_save(&mut app);
    assert!(app.doc().unwrap().text().starts_with("// newer"));
    assert!(app.notice.as_ref().unwrap().1);
    assert_eq!(fs::read_to_string(&file).unwrap(), saved);

    key(&mut app, KeyCode::Char('u'), KeyModifiers::NONE);
    fs::write(&file, "// external change\n").unwrap();
    app.pending_ai_edit = Some(proposal);
    finish_save(&mut app);
    assert_eq!(app.doc().unwrap().text(), original);
    assert_eq!(fs::read_to_string(&file).unwrap(), "// external change\n");
    assert!(app.notice.as_ref().unwrap().0.contains("changed on disk"));
}

#[test]
fn editor_tabs_share_a_baseline_and_keep_the_current_buffer_visible() {
    use crossterm::event::{MouseButton, MouseEvent, MouseEventKind};
    let temp = tempfile::tempdir().unwrap();
    let mut app = App::new(Workspace::new(temp.path().into()).unwrap());
    app.ws.state.ascii = true;
    app.ws.state.mouse = true;
    for name in [
        "bits.cpp",
        "numIsland.cpp",
        "a_very_long_workspace_filename_with_界_at_the_end.py",
        "parser.cpp",
        "tests.rs",
    ] {
        let path = temp.path().join(name);
        fs::write(&path, "input\n").unwrap();
        app.open(&path);
    }
    let mut compact = Terminal::new(TestBackend::new(60, 20)).unwrap();
    compact.draw(|f| ui::render(f, &mut app)).unwrap();
    let header: String = (0..60)
        .map(|col| compact.backend().buffer()[(col, 0)].symbol())
        .collect();
    assert!(header.contains("Ready"));
    assert!(app.hits.tab_overflow.width > 0);
    assert!(app.hits.tabs.iter().any(|(i, _)| *i == app.current));
    let overflow = app.hits.tab_overflow;
    let mouse = |app: &mut App, column, row| {
        app.mouse(MouseEvent {
            kind: MouseEventKind::Down(MouseButton::Left),
            column,
            row,
            modifiers: KeyModifiers::NONE,
        });
    };
    mouse(&mut app, overflow.x + 1, overflow.y);
    assert_eq!(app.choices().len(), 5);
    key(&mut app, KeyCode::Esc, KeyModifiers::NONE);
    key(&mut app, KeyCode::F(3), KeyModifiers::SHIFT);
    compact.draw(|f| ui::render(f, &mut app)).unwrap();
    assert!(app.hits.tabs.iter().any(|(i, _)| *i == app.current));

    let mut full = Terminal::new(TestBackend::new(172, 28)).unwrap();
    full.draw(|f| ui::render(f, &mut app)).unwrap();
    assert!(app.hits.tab_overflow.is_empty());
    assert_eq!(app.hits.tabs.len(), 5);
    let buffer = full.backend().buffer();
    assert_eq!(buffer[(2, 0)].symbol(), "Q");
    let row = app.hits.tabs[0].1.y;
    assert_eq!(app.hits.editor.y, row + 2);
    for &(i, tab) in &app.hits.tabs {
        assert_eq!(tab.y, row);
        assert_eq!(tab.height, 1);
        assert_eq!(buffer[(tab.right() - 3, row)].symbol(), " ");
        assert_eq!(buffer[(tab.right() - 2, row)].symbol(), "x");
        assert_eq!(
            buffer[(tab.x, row + 1)].symbol(),
            if i == app.current { "=" } else { "-" }
        );
    }
    let long_tab = app.hits.tabs[2].1;
    let long_label: String = (long_tab.x..long_tab.right())
        .map(|col| buffer[(col, row)].symbol())
        .collect();
    assert!(long_label.contains("~.py"), "{long_label:?}");

    let first = app.hits.tabs[0].1;
    app.docs[0].insert("// unsaved\n");
    full.draw(|f| ui::render(f, &mut app)).unwrap();
    let buffer = full.backend().buffer();
    assert_eq!(buffer[(first.right() - 4, row)].symbol(), "*");
    assert_eq!(buffer[(first.right() - 3, row)].symbol(), " ");
    assert_eq!(buffer[(first.right() - 2, row)].symbol(), "x");
    app.ws.state.ascii = false;
    full.draw(|f| ui::render(f, &mut app)).unwrap();
    let buffer = full.backend().buffer();
    let design = crate::design::Design::new(false);
    assert_eq!(
        buffer[(first.right() - 4, row)].symbol(),
        design.glyph("•", "*")
    );
    assert_eq!(buffer[(first.right() - 3, row)].symbol(), " ");
    assert_eq!(
        buffer[(first.right() - 2, row)].symbol(),
        design.glyph("×", "x")
    );
    mouse(&mut app, first.right() - 2, first.y);
    assert!(matches!(
        app.overlay.as_ref().unwrap().dialog,
        crate::app::Dialog::Confirm(crate::app::Confirm::Close(0))
    ));
    assert_eq!(app.doc().unwrap().name(), "parser.cpp");
    key(&mut app, KeyCode::Enter, KeyModifiers::NONE);
    assert_eq!(app.docs.len(), 4);
    assert_eq!(app.doc().unwrap().name(), "parser.cpp");
}

#[test]
fn multiline_inputs_use_mouse_and_keyboard_to_edit_the_same_text() {
    use crossterm::event::{MouseButton, MouseEvent, MouseEventKind};
    let temp = tempfile::tempdir().unwrap();
    let mut app = App::new(Workspace::new(temp.path().into()).unwrap());
    assert!(app.ws.state.mouse);
    key(&mut app, KeyCode::F(8), KeyModifiers::NONE);
    app.paste("abcd\nx\nwxyz");
    let mut terminal = Terminal::new(TestBackend::new(120, 32)).unwrap();
    terminal.draw(|frame| ui::render(frame, &mut app)).unwrap();
    let draft = app.hits.ai_draft;
    assert!(draft.height >= 3);
    let mouse = |app: &mut App, kind: MouseEventKind, col, row| {
        app.mouse(MouseEvent {
            kind,
            column: col,
            row,
            modifiers: KeyModifiers::NONE,
        })
    };
    let down = MouseEventKind::Down(MouseButton::Left);
    let drag = MouseEventKind::Drag(MouseButton::Left);
    let up = MouseEventKind::Up(MouseButton::Left);
    mouse(&mut app, down, draft.x + 3, draft.y);
    mouse(&mut app, up, draft.x + 3, draft.y);
    key(&mut app, KeyCode::Down, KeyModifiers::NONE);
    key(&mut app, KeyCode::Down, KeyModifiers::NONE);
    key(&mut app, KeyCode::Char('!'), KeyModifiers::NONE);
    assert_eq!(app.ai.draft.text(), "abcd\nx\nwxy!z");

    mouse(&mut app, down, draft.x + 1, draft.y);
    mouse(&mut app, drag, draft.x + 1, draft.y + 1);
    mouse(&mut app, up, draft.x + 1, draft.y + 1);
    assert_eq!(app.ai.draft.selected(), Some("bcd\nx"));
    terminal.draw(|frame| ui::render(frame, &mut app)).unwrap();
    let buffer = terminal.backend().buffer();
    assert_ne!(
        buffer[(draft.x, draft.y)].bg,
        buffer[(draft.x + 1, draft.y)].bg
    );
    app.paste("界");
    assert_eq!(app.ai.draft.text(), "a界\nwxy!z");

    key(&mut app, KeyCode::Char('a'), KeyModifiers::CONTROL);
    assert_eq!(app.ai.draft.selected(), Some("a界\nwxy!z"));
    key(&mut app, KeyCode::Char('A'), KeyModifiers::SHIFT);
    assert_eq!(app.ai.draft.text(), "A");
    assert!(app.ai.turns.is_empty());

    let stdin = app.hits.input;
    mouse(&mut app, down, stdin.x, stdin.y);
    mouse(&mut app, up, stdin.x, stdin.y);
    assert!(app.focus == Focus::Input);
    app.paste("123\nxyz");
    terminal.draw(|frame| ui::render(frame, &mut app)).unwrap();
    let stdin = app.hits.input;
    mouse(&mut app, down, stdin.x + 1, stdin.y + 1);
    mouse(&mut app, up, stdin.x + 1, stdin.y + 1);
    key(&mut app, KeyCode::Up, KeyModifiers::NONE);
    key(&mut app, KeyCode::Right, KeyModifiers::SHIFT);
    assert_eq!(app.console.input.selected(), Some("2"));
    app.paste("4\n5");
    assert_eq!(app.console.input.text(), "14\n53\nxyz");
    key(&mut app, KeyCode::Char('a'), KeyModifiers::CONTROL);
    assert_eq!(app.console.input.cut().as_deref(), Some("14\n53\nxyz"));
    assert!(app.console.input.text().is_empty());
}

#[test]
fn soft_wrapping_and_scrolled_input_keep_mouse_positions_in_sync() {
    use crate::text_input::TextInput;
    let mut input = TextInput::default();
    input.insert("abcdefgh\n界xyz\nlast");
    let view = input.view(4, 2);
    assert_eq!(view.rows, vec![(16, "last"), (20, "")]);
    input.scroll(-2);
    let view = input.view(4, 2);
    assert_eq!(view.rows[0].1, "界xy");
    input.point(4, 0, 1, false);
    input.key(KeyEvent::new(KeyCode::Up, KeyModifiers::NONE), 4);
    input.insert("!");
    assert_eq!(input.text(), "abcd!efgh\n界xyz\nlast");
}

#[test]
fn editor_keeps_columns_and_does_not_move_the_caret_when_scrolling() {
    use crossterm::event::{MouseEvent, MouseEventKind};
    let temp = tempfile::tempdir().unwrap();
    let file = temp.path().join("main.cpp");
    fs::write(
        &file,
        "abcdef\nx\nabcdef\n".to_owned() + &"more\n".repeat(80),
    )
    .unwrap();
    let mut app = App::new(Workspace::new(temp.path().into()).unwrap());
    app.open(&file);
    app.doc_mut().unwrap().point(0, 4, false);
    key(&mut app, KeyCode::Down, KeyModifiers::NONE);
    key(&mut app, KeyCode::Down, KeyModifiers::NONE);
    assert_eq!(app.doc().unwrap().column(), 4);
    key(&mut app, KeyCode::Char('d'), KeyModifiers::CONTROL);
    assert!(!app.doc().unwrap().dirty);
    key(&mut app, KeyCode::End, KeyModifiers::NONE);
    key(&mut app, KeyCode::Char('a'), KeyModifiers::NONE);
    key(&mut app, KeyCode::Char('!'), KeyModifiers::NONE);
    assert_eq!(app.doc().unwrap().lines[2], "abcdef!");
    let cursor = app.doc().unwrap().cursor;
    let mut terminal = Terminal::new(TestBackend::new(100, 26)).unwrap();
    terminal.draw(|f| ui::render(f, &mut app)).unwrap();
    for _ in 0..8 {
        app.mouse(MouseEvent {
            kind: MouseEventKind::ScrollDown,
            column: app.hits.editor.x,
            row: app.hits.editor.y,
            modifiers: KeyModifiers::NONE,
        });
    }
    terminal.draw(|f| ui::render(f, &mut app)).unwrap();
    assert_eq!(app.doc().unwrap().cursor, cursor);
    assert!(app.doc().unwrap().top > cursor.row);
    key(&mut app, KeyCode::Char('?'), KeyModifiers::NONE);
    terminal.draw(|f| ui::render(f, &mut app)).unwrap();
    assert_eq!(app.doc().unwrap().lines[2], "abcdef!?");
    assert!(app.doc().unwrap().top <= cursor.row);
}

#[test]
fn undo_restores_the_caret_before_a_unicode_deletion() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("sample.txt");
    fs::write(&path, "x界y\n👩💻").unwrap();
    let mut doc = Document::open(path).unwrap();
    doc.point(0, 3, false);
    let at = doc.cursor;
    doc.erase(true);
    assert_eq!(doc.lines[0], "xy");
    doc.undo(false);
    assert_eq!(doc.cursor, at);
    doc.point(1, 2, false);
    doc.insert("\u{200d}");
    assert_eq!(doc.lines[1], "👩‍💻");
    assert_eq!(doc.cursor.byte, doc.lines[1].len());
    doc.erase(true);
    assert_eq!(doc.lines[1], "");
}

#[test]
fn insert_mode_completes_pairs_and_keeps_paste_literal() {
    let temp = tempfile::tempdir().unwrap();
    let file = temp.path().join("main.cpp");
    fs::write(&file, "").unwrap();
    let mut app = App::new(Workspace::new(temp.path().into()).unwrap());
    app.open(&file);
    let mods = KeyModifiers::NONE;
    key(&mut app, KeyCode::Char('i'), mods);

    for (open, close) in [
        ('(', ')'),
        ('[', ']'),
        ('{', '}'),
        ('\'', '\''),
        ('"', '"'),
        ('`', '`'),
    ] {
        key(&mut app, KeyCode::Char(open), mods);
        let pair = format!("{open}{close}");
        assert_eq!(app.doc().unwrap().text(), pair);
        assert_eq!(app.doc().unwrap().cursor.byte, 1);
        key(&mut app, KeyCode::Backspace, mods);
        assert!(app.doc().unwrap().text().is_empty());
        key(&mut app, KeyCode::Char('z'), KeyModifiers::CONTROL);
        assert_eq!(app.doc().unwrap().cursor.byte, 1);
        key(&mut app, KeyCode::Char(close), mods);
        assert_eq!(app.doc().unwrap().text(), pair);
        assert_eq!(app.doc().unwrap().cursor.byte, 2);
        app.doc_mut().unwrap().replace_all("");
    }

    for ch in "([界])".chars() {
        key(&mut app, KeyCode::Char(ch), mods);
    }
    assert_eq!(app.doc().unwrap().text(), "([界])");
    app.paste("\n// unmatched (");
    key(&mut app, KeyCode::Char('{'), mods);
    assert_eq!(app.doc().unwrap().lines[1], "// unmatched ({");
    app.paste("\n1");
    key(&mut app, KeyCode::Char('\''), mods);
    key(&mut app, KeyCode::Char('0'), mods);
    assert_eq!(app.doc().unwrap().lines[2], "1'0");
    app.paste("\n\"\\");
    key(&mut app, KeyCode::Char('"'), mods);
    assert_eq!(app.doc().unwrap().lines[3], "\"\\\"");
}

#[test]
fn insert_mode_indents_pairs_and_aligns_closing_brackets() {
    let temp = tempfile::tempdir().unwrap();
    let file = temp.path().join("main.cpp");
    fs::write(&file, "    if (ready) ").unwrap();
    let mut app = App::new(Workspace::new(temp.path().into()).unwrap());
    app.open(&file);
    let mods = KeyModifiers::NONE;
    key(&mut app, KeyCode::Char('$'), mods);
    key(&mut app, KeyCode::Char('a'), mods);
    key(&mut app, KeyCode::Char('{'), mods);
    key(&mut app, KeyCode::Enter, mods);
    assert_eq!(
        app.doc().unwrap().text(),
        "    if (ready) {\n        \n    }"
    );
    assert_eq!(app.doc().unwrap().cursor.row, 1);
    assert_eq!(app.doc().unwrap().column(), 8);
    key(&mut app, KeyCode::Backspace, mods);
    assert_eq!(app.doc().unwrap().lines[1], "    ");
    key(&mut app, KeyCode::Char('z'), KeyModifiers::CONTROL);
    key(&mut app, KeyCode::Char('z'), KeyModifiers::CONTROL);
    assert_eq!(app.doc().unwrap().text(), "    if (ready) {}");
    assert_eq!(app.doc().unwrap().cursor.byte, "    if (ready) {".len());

    app.doc_mut().unwrap().replace_all("");
    app.paste("    if (ready) { // open a block");
    key(&mut app, KeyCode::Enter, mods);
    assert_eq!(app.doc().unwrap().column(), 8);
    app.paste("do_work(); // this } is a comment");
    key(&mut app, KeyCode::Enter, mods);
    key(&mut app, KeyCode::Char('}'), mods);
    assert_eq!(app.doc().unwrap().lines[2], "    }");

    let python = temp.path().join("main.py");
    fs::write(&python, "").unwrap();
    app.open(&python);
    key(&mut app, KeyCode::Char('i'), mods);
    app.paste("def main(): # entry point");
    key(&mut app, KeyCode::Enter, mods);
    assert_eq!(app.doc().unwrap().column(), 4);
    app.paste("print(\"a colon:\")");
    key(&mut app, KeyCode::Enter, mods);
    assert_eq!(app.doc().unwrap().column(), 4);
}

#[test]
fn inline_completion_is_optional_and_inserts_only_the_selected_suffix() {
    let temp = tempfile::tempdir().unwrap();
    let file = temp.path().join("main.cpp");
    let header = temp.path().join("other.hpp");
    fs::write(&file, "").unwrap();
    fs::write(&header, "int computeSize();\n").unwrap();
    let mut app = App::new(Workspace::new(temp.path().into()).unwrap());
    app.open(&header);
    app.open(&file);
    let mods = KeyModifiers::NONE;
    key(&mut app, KeyCode::Char('i'), mods);
    app.paste("int computeTotal() { return 1; }\n");
    for ch in "comp".chars() {
        key(&mut app, KeyCode::Char(ch), mods);
    }

    let preview = |app: &App| {
        let doc = app.doc().unwrap();
        app.completion
            .as_ref()
            .and_then(|c| c.preview(doc))
            .map(|(name, _)| name.to_owned())
    };
    let mut terminal = Terminal::new(TestBackend::new(80, 24)).unwrap();
    terminal.draw(|frame| ui::render(frame, &mut app)).unwrap();
    let editor = app.hits.editor;
    let row: String = (editor.x..editor.right())
        .map(|col| terminal.backend().buffer()[(col, editor.y + 1)].symbol())
        .collect();
    assert!(row.contains("computeTotal"));
    assert_eq!(preview(&app).as_deref(), Some("computeTotal"));
    assert_eq!(app.doc().unwrap().lines[1], "comp");

    key(&mut app, KeyCode::Char('/'), KeyModifiers::ALT);
    assert_eq!(preview(&app).as_deref(), Some("computeSize"));
    key(&mut app, KeyCode::Char(' '), KeyModifiers::CONTROL);
    assert_eq!(app.doc().unwrap().lines[1], "computeSize");
    key(&mut app, KeyCode::Char('z'), KeyModifiers::CONTROL);
    assert_eq!(app.doc().unwrap().lines[1], "comp");

    key(&mut app, KeyCode::Char('/'), KeyModifiers::ALT);
    key(&mut app, KeyCode::Tab, mods);
    assert_eq!(app.doc().unwrap().lines[1], "comp    ");
    assert!(app.completion.is_none());

    app.paste("\ncall");
    key(&mut app, KeyCode::Char('('), KeyModifiers::SHIFT);
    for ch in "comp".chars() {
        key(&mut app, KeyCode::Char(ch), mods);
    }
    terminal.draw(|frame| ui::render(frame, &mut app)).unwrap();
    let close = app.hits.editor.x + app.hits.gutter + app.doc().unwrap().column() as u16;
    assert_eq!(
        terminal.backend().buffer()[(close, editor.y + 2)].symbol(),
        ")"
    );
    key(&mut app, KeyCode::Char(' '), KeyModifiers::CONTROL);
    assert_eq!(app.doc().unwrap().lines[2], "call(computeTotal)");
    assert_eq!(app.doc().unwrap().cursor.byte, "call(computeTotal".len());
}

#[test]
fn kitty_accepts_a_control_tap_without_using_control_chords() {
    use crossterm::event::{KeyEventKind, ModifierKeyCode};
    let temp = tempfile::tempdir().unwrap();
    let file = temp.path().join("main.cpp");
    fs::write(&file, "").unwrap();
    let mut app = App::new(Workspace::new(temp.path().into()).unwrap());
    app.ctrl_tap_supported = true;
    app.open(&file);
    let ctrl = KeyCode::Modifier(ModifierKeyCode::LeftControl);
    let send_ctrl = |app: &mut App, kind| {
        app.key(KeyEvent::new_with_kind(ctrl, KeyModifiers::CONTROL, kind));
    };
    key(&mut app, KeyCode::Char('i'), KeyModifiers::NONE);
    app.paste("int computeTotal() { return 1; }\n");
    for ch in "comp".chars() {
        key(&mut app, KeyCode::Char(ch), KeyModifiers::NONE);
    }

    send_ctrl(&mut app, KeyEventKind::Release);
    assert_eq!(app.doc().unwrap().lines[1], "comp");
    send_ctrl(&mut app, KeyEventKind::Press);
    key(&mut app, KeyCode::Char('s'), KeyModifiers::CONTROL);
    send_ctrl(&mut app, KeyEventKind::Release);
    assert_eq!(app.doc().unwrap().lines[1], "comp");

    key(&mut app, KeyCode::Char('/'), KeyModifiers::ALT);
    send_ctrl(&mut app, KeyEventKind::Press);
    app.cancel_ctrl_tap();
    send_ctrl(&mut app, KeyEventKind::Release);
    assert_eq!(app.doc().unwrap().lines[1], "comp");

    send_ctrl(&mut app, KeyEventKind::Press);
    assert_eq!(app.doc().unwrap().lines[1], "comp");
    send_ctrl(&mut app, KeyEventKind::Release);
    assert_eq!(app.doc().unwrap().lines[1], "computeTotal");

    key(&mut app, KeyCode::Char('z'), KeyModifiers::CONTROL);
    assert_eq!(app.doc().unwrap().lines[1], "comp");
    key(&mut app, KeyCode::Char('Z'), KeyModifiers::CONTROL);
    assert_eq!(app.doc().unwrap().lines[1], "computeTotal");
}

#[test]
fn completions_suggest_builtins_and_ignore_literals_and_comments() {
    use crate::completion;
    let temp = tempfile::tempdir().unwrap();
    for (filename, source, expected) in [
        ("main.cpp", "std::so", Some("sort")),
        ("main.py", "pri", Some("print")),
        ("Main.java", "System.out.pri", Some("print")),
        ("app.js", "console.lo", Some("log")),
        ("main.rs", "std::collect", Some("collections")),
        ("main.cpp", "/*\nstd::so", None),
        ("main.cpp", "// std::so", None),
        ("main.cpp", "\"hello\";\nstd::so", Some("sort")),
        ("main.py", "\"\"\"\npri", None),
        ("main.py", "value = 'pri", None),
        ("main.py", "# privateNote\npriva", None),
        ("main.txt", "privateNote\npriva", None),
    ] {
        let path = temp.path().join(filename);
        fs::write(&path, source).unwrap();
        let mut doc = Document::open(path).unwrap();
        doc.point(doc.lines.len() - 1, usize::MAX, false);
        let docs = [doc];
        let result = completion::suggest(&docs, 0);
        assert_eq!(
            result
                .as_ref()
                .and_then(|result| result.preview(&docs[0]))
                .map(|(name, _)| name),
            expected,
            "{source}"
        );
    }

    let path = temp.path().join("main.py");
    fs::write(&path, "printing").unwrap();
    let mut doc = Document::open(path).unwrap();
    doc.point(0, 3, false);
    assert!(completion::suggest(&[doc], 0).is_none());
}

#[test]
fn search_waits_for_results_and_opens_the_first_matching_line() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("file.txt");
    fs::write(&path, "Needle\nLater\n").unwrap();
    let mut app = App::new(Workspace::new(dir.path().into()).unwrap());
    app.open(&path);
    app.doc_mut().unwrap().point(1, 0, false);
    key(&mut app, KeyCode::Char('f'), KeyModifiers::CONTROL);
    app.paste("Needle");
    key(&mut app, KeyCode::Enter, KeyModifiers::NONE);
    assert!(app.overlay.is_some());
    let deadline = Instant::now() + Duration::from_secs(3);
    while app.searching() && Instant::now() < deadline {
        app.tick();
        std::thread::sleep(Duration::from_millis(5));
    }
    assert_eq!(app.choices()[0].right, "Line 1");
    key(&mut app, KeyCode::Enter, KeyModifiers::NONE);
    assert_eq!(app.doc().unwrap().cursor.row, 0);
}

#[test]
fn renaming_a_folder_preserves_open_files_and_deleting_another_tab_preserves_focus() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    fs::create_dir(root.join("old")).unwrap();
    let paths = [
        root.join("a.txt"),
        root.join("old/b.txt"),
        root.join("c.txt"),
    ];
    for path in &paths {
        fs::write(path, "buffer\n").unwrap();
    }
    let mut app = App::new(Workspace::new(root.to_owned()).unwrap());
    for path in &paths {
        app.open(path);
    }
    app.open(&paths[1]);
    app.ws
        .history
        .record(&paths[1], "Save", "Earlier", Some("old"))
        .unwrap();
    app.focus = Focus::Tree;
    app.tree_index = app
        .ws
        .entries
        .iter()
        .position(|entry| entry.path == root.join("old"))
        .unwrap();
    key(&mut app, KeyCode::F(2), KeyModifiers::NONE);
    for _ in 0..3 {
        key(&mut app, KeyCode::Down, KeyModifiers::NONE);
    }
    key(&mut app, KeyCode::Enter, KeyModifiers::NONE);
    app.paste("new");
    key(&mut app, KeyCode::Enter, KeyModifiers::NONE);
    let new_path = root.join("new/b.txt");
    assert_eq!(app.doc().unwrap().path, new_path);
    assert_eq!(app.ws.history.entries(root).unwrap()[0].path, new_path);
    assert!(app.ws.state.recent.contains(&new_path));
    assert!(app.ws.expanded.contains(&root.join("new")));
    app.tree_index = app
        .ws
        .entries
        .iter()
        .position(|entry| entry.path == paths[0])
        .unwrap();
    key(&mut app, KeyCode::F(2), KeyModifiers::NONE);
    for _ in 0..4 {
        key(&mut app, KeyCode::Down, KeyModifiers::NONE);
    }
    key(&mut app, KeyCode::Enter, KeyModifiers::NONE);
    key(&mut app, KeyCode::Enter, KeyModifiers::NONE);
    assert!(!paths[0].exists());
    assert_eq!(app.docs.len(), 2);
    assert_eq!(app.doc().unwrap().path, new_path);
}

#[test]
fn python_snapshot_is_a_real_main_module_and_uses_the_buffer_text() {
    if std::process::Command::new("python3")
        .arg("--version")
        .output()
        .is_err()
    {
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let parent = dir.path().join("scripts");
    fs::create_dir(&parent).unwrap();
    let file = parent.join("runner.py");
    fs::write(&file, "raise RuntimeError('old disk contents')\n").unwrap();
    fs::write(parent.join("neighbor.py"), "value = 42\n").unwrap();
    let job = jobs::run(RunRequest {
        workspace: dir.path().into(),
        path: file,
        code: "import pickle, __main__\nimport neighbor\nclass Point: pass\nassert __main__.Point is Point\nassert isinstance(pickle.loads(pickle.dumps(Point())), Point)\nprint(neighbor.value)\n".into(),
        input: String::new(),
        language: Language::Python,
    });
    let (output, _) = completed_run(job);
    assert_eq!(output.trim(), "42");
}

#[test]
fn java_resolves_sibling_classes_from_a_nested_source_root() {
    if std::process::Command::new("javac")
        .arg("-version")
        .output()
        .is_err()
    {
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let package = dir.path().join("src/main/java/example/nested");
    fs::create_dir_all(&package).unwrap();
    fs::write(
        package.join("Helper.java"),
        "package example.nested; class Helper { static int value = 42; }",
    )
    .unwrap();
    let job = jobs::run(RunRequest {
        workspace: dir.path().into(),
        path: package.join("Main.java"),
        code: "/* package ignored; */\npackage\n example /* separator */ . nested;\npublic class Main { public static void main(String[] args) { System.out.println(Helper.value); } }".into(),
        input: String::new(),
        language: Language::Java,
    });
    let (output, _) = completed_run(job);
    assert_eq!(output.trim(), "42");
}

fn completed_run(job: jobs::Job) -> (String, String) {
    let mut output = String::new();
    let mut errors = String::new();
    loop {
        match job.rx.recv_timeout(Duration::from_secs(10)).unwrap() {
            Update::Output(false, chunk) => output.push_str(&chunk),
            Update::Output(true, chunk) => errors.push_str(&chunk),
            Update::Finished(outcome) => {
                assert_eq!(outcome.code, Some(0), "{errors}");
                return (output, errors);
            }
            _ => {}
        }
    }
}

#[test]
fn runner_finishes_when_a_background_process_keeps_the_pipes_open() {
    if std::process::Command::new("python3")
        .arg("--version")
        .output()
        .is_err()
    {
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let job = jobs::run(RunRequest {
        workspace: dir.path().into(),
        path: dir.path().join("process.py"),
        code: "import subprocess, sys\nsubprocess.Popen([sys.executable, '-c', 'import time; time.sleep(2)'], start_new_session=True)\nprint('done')\n".into(),
        input: "large input ".repeat(10_000),
        language: Language::Python,
    });
    let started = Instant::now();
    let (output, _) = completed_run(job);
    assert_eq!(output.trim(), "done");
    assert!(started.elapsed() < Duration::from_secs(1));
}

#[test]
fn javascript_snapshot_preserves_the_commonjs_entry_point() {
    let Ok(version) = std::process::Command::new("node")
        .args(["-p", "typeof require('node:module').registerHooks"])
        .output()
    else {
        return;
    };
    if version.stdout != b"function\n" {
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    fs::write(dir.path().join("helper.cjs"), "module.exports = 42;").unwrap();
    for name in ["main.cjs", "plain.js"] {
        let file = dir.path().join(name);
        fs::write(&file, "throw new Error('old disk contents')").unwrap();
        let job = jobs::run(RunRequest {
            workspace: dir.path().into(),
            path: file,
            code: "if (require.main === module) console.log(require('./helper.cjs'));".into(),
            input: String::new(),
            language: Language::JavaScript,
        });
        let (output, _) = completed_run(job);
        assert_eq!(output.trim(), "42", "{name}");
    }
}

#[test]
fn new_source_files_open_with_runnable_boilerplate() {
    let temp = tempfile::tempdir().unwrap();
    let mut app = App::new(Workspace::new(temp.path().to_owned()).unwrap());
    let examples = [
        (
            "main.cpp",
            "#include <bits/stdc++.h>\nusing namespace std;\n",
            "g++",
            "--version",
        ),
        (
            "Greeter.java",
            "import java.util.*;\n\npublic class Greeter",
            "javac",
            "-version",
        ),
        (
            "main.py",
            "import sys\n\n\ndef main():",
            "python3",
            "--version",
        ),
    ];
    for (filename, expected, tool, version_flag) in examples {
        key(&mut app, KeyCode::Char('n'), KeyModifiers::CONTROL);
        app.paste(filename);
        key(&mut app, KeyCode::Enter, KeyModifiers::NONE);
        let doc = app.doc().unwrap();
        assert_eq!(doc.name(), filename);
        assert!(!doc.dirty);
        assert!(doc.text().starts_with(expected));
        assert_eq!(fs::read_to_string(&doc.path).unwrap(), doc.text());
        if std::process::Command::new(tool)
            .arg(version_flag)
            .output()
            .is_ok_and(|output| output.status.success())
        {
            let run = jobs::run(RunRequest {
                workspace: temp.path().to_owned(),
                path: doc.path.clone(),
                code: doc.text(),
                input: String::new(),
                language: doc.language(),
            });
            let (output, _) = completed_run(run);
            assert_eq!(output.trim(), "Hello, world!", "{filename}");
        }
    }

    let original = temp.path().join("main.cpp");
    let source = fs::read_to_string(&original).unwrap();
    key(&mut app, KeyCode::Char('n'), KeyModifiers::CONTROL);
    app.paste("main.cpp");
    key(&mut app, KeyCode::Enter, KeyModifiers::NONE);
    assert_eq!(fs::read_to_string(original).unwrap(), source);
    assert!(app.notice.as_ref().unwrap().1);

    // The file actions menu uses the same creation path. Headers stay empty.
    key(&mut app, KeyCode::F(2), KeyModifiers::NONE);
    key(&mut app, KeyCode::Down, KeyModifiers::NONE);
    key(&mut app, KeyCode::Enter, KeyModifiers::NONE);
    app.paste("helper.hpp");
    key(&mut app, KeyCode::Enter, KeyModifiers::NONE);
    assert_eq!(app.doc().unwrap().name(), "helper.hpp");
    assert!(app.doc().unwrap().text().is_empty());
    assert!(crate::boilerplate::for_file(std::path::Path::new("class.java")).is_none());
}
