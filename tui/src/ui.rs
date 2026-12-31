use crate::{
    ai::{standalone_edit_json, ChatMode, Reply, Turn},
    app::{clean, App, Confirm, Dialog, Focus, Hitboxes, Mode, NAV},
    complexity::ComplexitySource,
    design::Design,
    editor::{cells, filename, glyph_width, Language, Position, TAB_SIZE},
    jobs::Phase,
    logo,
    search,
    test_cases::{CaseAction, Detail, RunMode, Verdict},
    text_input::TextInput,
};
use ratatui::{
    layout::{Alignment, Constraint, Layout, Rect},
    style::{Color, Modifier, Style},
    text::{Line, Span},
    widgets::{Block, Borders, Clear, Paragraph, Wrap},
    Frame,
};
use unicode_segmentation::UnicodeSegmentation;
use unicode_width::UnicodeWidthStr;

pub fn render(f: &mut Frame, app: &mut App) {
    let all = f.area();
    let d = Design::with_dmon(app.ws.state.ascii, app.dmon_theme.as_ref());
    app.hits = Hitboxes::default();
    f.render_widget(Block::default().style(d.base()), all);
    if all.width < 60 || all.height < 18 {
        f.render_widget(
            Paragraph::new(vec![
                Line::from("QuantumIDE TUI"),
                Line::from("Resize to at least 60 columns × 18 rows."),
                Line::from("Ctrl+Q  Quit"),
            ])
            .alignment(Alignment::Center)
            .style(d.panel()),
            Rect::new(
                all.x,
                all.y + all.height.saturating_sub(3) / 2,
                all.width,
                all.height.min(3),
            ),
        );
        return;
    }
    let [header, body, status] = Layout::vertical([
        Constraint::Length(if app.logo_image { logo::ROWS + 1 } else { 2 }),
        Constraint::Min(1),
        Constraint::Length(1),
    ])
    .areas(all);
    header_bar(f, header, app, &d);
    status_bar(f, status, app, &d);
    let wide = all.width >= 120;
    let compact = all.width >= 90;
    let nav_labels = all.width >= 100;
    let rail = if nav_labels {
        20
    } else if compact || app.focus == Focus::Rail {
        4
    } else {
        0
    };
    let show_tree = app.tree_open && (compact || app.focus == Focus::Tree);
    let tree = if show_tree {
        if wide {
            32
        } else if compact {
            23
        } else {
            21
        }
    } else {
        0
    };
    let [rail_area, work] =
        Layout::horizontal([Constraint::Length(rail), Constraint::Min(1)]).areas(body);
    if rail > 0 {
        navigation(f, rail_area, app, &d, nav_labels);
    }
    let failed = app.console.failed();
    let show_console = app.console.open
        && (failed || compact || matches!(app.focus, Focus::Input | Focus::Output))
        && (failed || app.focus != Focus::Ai || all.height >= 25);
    let console_height = if app.cases.open {
        (all.height / 2).clamp(10, 23)
    } else if show_console && failed && app.console.errors {
        (all.height / 3).clamp(8, 14)
    } else if show_console {
        (all.height / 4).clamp(6, 12)
    } else {
        0
    };
    let [upper, console_area] =
        Layout::vertical([Constraint::Min(1), Constraint::Length(console_height)]).areas(work);
    let [tree_area, editor_area] =
        Layout::horizontal([Constraint::Length(tree), Constraint::Min(1)]).areas(upper);
    if tree > 0 {
        explorer(f, tree_area, app, &d);
    }
    let show_ai = app.ai.open && (app.focus == Focus::Ai || editor_area.width >= 88);
    if show_ai {
        if editor_area.width >= 88 {
            let ai_width = (editor_area.width / 2).min(86);
            let [code, chat] =
                Layout::horizontal([Constraint::Min(1), Constraint::Length(ai_width)])
                    .areas(editor_area);
            editor(f, code, app, &d);
            ai_panel(f, chat, app, &d);
        } else {
            ai_panel(f, editor_area, app, &d);
        }
    } else {
        editor(f, editor_area, app, &d);
    }
    if app.cases.open {
        test_cases(f, console_area, app, &d);
    } else if console_height > 0 {
        console(f, console_area, app, &d);
    }
    if matches!(
        app.overlay.as_ref().map(|p| &p.dialog),
        Some(Dialog::AiReview(_))
    ) {
        ai_review(f, all, app, &d);
    } else if matches!(
        app.overlay.as_ref().map(|p| &p.dialog),
        Some(Dialog::ReviewCaseImport(_))
    ) {
        case_import_review(f, all, app, &d);
    } else if matches!(
        app.overlay.as_ref().map(|p| &p.dialog),
        Some(Dialog::Search)
    ) {
        search_overlay(f, all, app, &d);
    } else if app.overlay.is_some() {
        overlay(f, all, app, &d);
    } else if app.cases.editor.is_some() {
        test_case_editor(f, all, app, &d);
    }
}
fn line_box<'a>(text: impl Into<String>, color: Color) -> Span<'a> {
    Span::styled(text.into(), Style::default().fg(color))
}
fn divider(d: &Design) -> Span<'static> {
    line_box(d.glyph("  │  ", "  |  "), d.border)
}
fn header_bar(f: &mut Frame, r: Rect, app: &App, d: &Design) {
    let spinner = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
    let ascii = ["|", "/", "-", "\\"];
    let spin = if d.ascii {
        ascii[app.frame % ascii.len()]
    } else {
        spinner[app.frame % spinner.len()]
    };
    let (glyph, phase, color) = match app.phase() {
        Phase::Ready => (d.glyph("●", "*"), "Ready", d.accent),
        Phase::Compiling => (spin, "Compiling", d.accent),
        Phase::Running => (spin, "Running", d.accent),
        Phase::Analyzing => (spin, "Analyzing", d.accent),
        Phase::Completed => (d.glyph("✓", "+"), "Completed", d.accent),
        Phase::Failed => ("!", "Failed", d.error),
        Phase::Stopped => (d.glyph("■", "-"), "Stopped", d.warning),
    };
    let home = std::env::var_os("HOME").map(std::path::PathBuf::from);
    let path = home
        .and_then(|h| {
            app.ws
                .root
                .strip_prefix(h)
                .ok()
                .map(|p| format!("~/{}", p.display()))
        })
        .unwrap_or_else(|| app.ws.root.display().to_string());
    let language = app.doc().map_or("Workspace", |doc| doc.language().label());
    let name = |text| {
        Span::styled(
            text,
            Style::default().fg(d.text).add_modifier(Modifier::BOLD),
        )
    };
    f.render_widget(d.block(Borders::BOTTOM, false), r);
    if app.logo_image {
        let inset = logo::COLUMNS + 3;
        let width = r.width.saturating_sub(inset + 1);
        let title = Line::from(vec![
            name("QuantumIDE"),
            line_box(" TUI", d.secondary),
            divider(d),
            line_box(format!("{glyph} "), color),
            line_box(phase, d.text),
        ]);
        let path_width = usize::from(width).saturating_sub(5 + UnicodeWidthStr::width(language));
        let workspace = Line::from(vec![
            line_box(clip(&path, path_width), d.secondary),
            divider(d),
            line_box(language, d.secondary),
        ]);
        f.render_widget(
            Paragraph::new(vec![title, workspace]).style(d.panel()),
            Rect::new(r.x + inset, r.y, width, logo::ROWS),
        );
        return;
    }
    let fixed = " Q   QuantumIDE TUI".len()
        + 3 * UnicodeWidthStr::width(d.glyph("  │  ", "  |  "))
        + UnicodeWidthStr::width(language)
        + UnicodeWidthStr::width(glyph)
        + 1
        + phase.len();
    let space = usize::from(r.width.saturating_sub(1))
        .saturating_sub(fixed)
        .min(38);
    let path = if space > 0 && UnicodeWidthStr::width(path.as_str()) > space {
        format!("{}{}", clip(&path, space - 1), d.glyph("…", "~"))
    } else {
        clip(&path, space)
    };
    let line = Line::from(vec![
        Span::styled(
            " Q ",
            Style::default()
                .fg(d.on_accent)
                .bg(d.accent)
                .add_modifier(Modifier::BOLD),
        ),
        name("  QuantumIDE"),
        line_box(" TUI", d.secondary),
        divider(d),
        line_box(path, d.secondary),
        divider(d),
        line_box(language, d.secondary),
        divider(d),
        line_box(format!("{glyph} "), color),
        line_box(phase, d.text),
    ]);
    f.render_widget(
        Paragraph::new(line).style(d.panel()),
        Rect::new(r.x + 1, r.y, r.width.saturating_sub(1), 1),
    );
}

fn navigation(f: &mut Frame, r: Rect, app: &mut App, d: &Design, labels: bool) {
    f.render_widget(d.block(Borders::RIGHT, false), r);
    let active_item = active_navigation(app);
    let pitch = if r.height >= 17 { 2 } else { 1 };
    let group_separator = r.height >= 10;
    let start = r.y + u16::from(r.height >= 9);
    let (left, width) = if labels {
        (r.x + 1, r.width.saturating_sub(3))
    } else {
        (r.x, r.width.saturating_sub(1))
    };

    for (index, (icon, label, fallback)) in NAV.iter().enumerate() {
        let y = start + index as u16 * pitch + u16::from(group_separator && index >= 4);
        if y >= r.bottom() || width == 0 {
            break;
        }
        if index == 4 && group_separator {
            let rule = d.glyph("─", "-").repeat(width.saturating_sub(2) as usize);
            f.render_widget(
                Paragraph::new(rule).style(d.panel().fg(d.border)),
                Rect::new(left + 1, y - 1, width.saturating_sub(2), 1),
            );
        }
        let rect = Rect::new(left, y, width, 1);
        app.hits.rail.push(rect);
        let active = active_item == Some(index);
        let style = if active {
            d.panel().bg(d.selection)
        } else {
            d.panel()
        };
        let icon_color = if active { d.accent } else { d.muted };
        let text_color = if active { d.text } else { d.secondary };
        let marker = if active { d.glyph("▎", "|") } else { " " };
        let line = if labels {
            Line::from(vec![
                line_box(marker, d.accent),
                line_box(format!(" {}  ", d.glyph(icon, fallback)), icon_color),
                line_box(*label, text_color),
            ])
        } else {
            Line::from(vec![
                line_box(marker, d.accent),
                line_box(d.glyph(icon, fallback), icon_color),
            ])
        };
        f.render_widget(Paragraph::new(line).style(style), rect);
    }
    if labels && r.height >= 18 {
        let hint = Line::from(vec![
            line_box(" F1 ", d.secondary),
            line_box("Commands", d.muted),
        ]);
        f.render_widget(
            Paragraph::new(hint).style(d.panel()),
            Rect::new(left, r.bottom() - 2, width, 1),
        );
    }
}

fn active_navigation(app: &App) -> Option<usize> {
    if let Some(overlay) = &app.overlay {
        match overlay.dialog {
            Dialog::QuickOpen | Dialog::Search => return Some(1),
            Dialog::Recent => return Some(2),
            Dialog::History | Dialog::RunHistory => return Some(3),
            Dialog::Settings => return Some(5),
            _ => {}
        }
    }
    if app.focus == Focus::Rail {
        return Some(app.nav);
    }
    if app.ai.open {
        return Some(4);
    }
    app.tree_open.then_some(0)
}
fn explorer(f: &mut Frame, r: Rect, app: &mut App, d: &Design) {
    let block = d.block(Borders::RIGHT, app.focus == Focus::Tree);
    let interior = block.inner(r);
    let inner = Rect::new(
        interior.x + 1,
        interior.y,
        interior.width.saturating_sub(2),
        interior.height,
    );
    f.render_widget(block, r);
    if inner.width < 5 || inner.height < 4 {
        return;
    }
    let [heading, search, tree] = Layout::vertical([
        Constraint::Length(1),
        Constraint::Length(if inner.height >= 12 { 3 } else { 1 }),
        Constraint::Min(1),
    ])
    .areas(inner);
    f.render_widget(
        Paragraph::new("  EXPLORER").style(d.panel().add_modifier(Modifier::BOLD)),
        heading,
    );
    let hint = Line::from(vec![
        line_box(format!(" {} ", d.glyph("\u{f002}", "/")), d.muted),
        line_box("Search files", d.secondary),
        line_box(if r.width >= 29 { "  Ctrl+P" } else { "" }, d.muted),
    ]);
    app.hits.tree_search = search;
    let search_widget = Paragraph::new(hint).style(d.panel());
    if search.height == 3 {
        f.render_widget(search_widget.block(d.block(Borders::ALL, false)), search);
    } else {
        f.render_widget(search_widget, search);
    }
    let root = Rect::new(tree.x, tree.y, tree.width, 1);
    f.render_widget(
        Paragraph::new(Line::from(vec![
            line_box(format!(" {} ", d.glyph("⌄", "v")), d.secondary),
            line_box(format!("{}/", filename(&app.ws.root)), d.text),
        ]))
        .style(d.panel()),
        root,
    );
    let rows = Rect::new(
        tree.x,
        tree.y + 1,
        tree.width,
        tree.height.saturating_sub(1),
    );
    app.hits.tree = rows;
    let height = rows.height as usize;
    let first = app.tree_index.saturating_add(1).saturating_sub(height);
    app.hits.tree_top = first;
    for (i, entry) in app.ws.entries.iter().enumerate().skip(first).take(height) {
        let depth = entry.depth.min(12);
        let selected = i == app.tree_index;
        let open = app.doc().is_some_and(|doc| doc.path == entry.path);
        let style = if selected || open {
            d.active()
        } else {
            d.panel()
        };
        let glyph = if entry.dir {
            if app.ws.expanded.contains(&entry.path) {
                d.glyph("⌄", "v")
            } else {
                d.glyph("›", ">")
            }
        } else {
            d.glyph("·", "-")
        };
        let icon = if entry.dir {
            d.glyph("\u{f07b}", "D")
        } else {
            Language::of(&entry.path).icon()
        };
        let name = filename(&entry.path) + if entry.dir { "/" } else { "" };
        let dirty = app
            .docs
            .iter()
            .any(|doc| doc.path == entry.path && doc.dirty);
        let line = Line::from(vec![
            line_box(format!(" {}", d.glyph("│ ", "| ").repeat(depth)), d.border),
            line_box(
                format!("{glyph} {icon:>2} "),
                if selected || open { d.accent } else { d.muted },
            ),
            line_box(
                name,
                if selected || entry.dir {
                    d.text
                } else {
                    d.secondary
                },
            ),
            line_box(if dirty { d.glyph(" ●", " *") } else { "" }, d.accent),
        ]);
        f.render_widget(
            Paragraph::new(line).style(style),
            Rect::new(rows.x, rows.y + (i - first) as u16, rows.width, 1),
        );
    }
}
fn editor_tabs(f: &mut Frame, r: Rect, app: &mut App, d: &Design) {
    const CHROME_WIDTH: usize = 6;
    let widths: Vec<_> = app
        .docs
        .iter()
        .map(|doc| {
            let name = doc.name();
            let icon = doc.language().icon();
            (UnicodeWidthStr::width(name.as_str())
                + UnicodeWidthStr::width(icon)
                + CHROME_WIDTH
                + 1)
            .clamp(11, 32)
        })
        .collect();
    let available = usize::from(r.width.saturating_sub(1));
    let total = widths.iter().sum::<usize>() + widths.len() - 1;
    let badge = if total > available {
        format!(" +{} ", widths.len() - 1).len()
    } else {
        0
    };
    let badge = if available >= badge + 8 { badge } else { 0 };
    let limit = available - badge;

    let current = app.current;
    let mut first = app.tab_start.min(current);
    let mut used = widths[first..=current].iter().sum::<usize>() + current - first;
    while used > limit && first < current {
        used -= widths[first] + 1;
        first += 1;
    }
    let mut end = current + 1;
    while end < widths.len() && used + widths[end] < limit {
        used += widths[end] + 1;
        end += 1;
    }
    while first > 0 && used + widths[first - 1] < limit {
        first -= 1;
        used += widths[first] + 1;
    }
    app.tab_start = first;

    let mut x = r.x + 1;
    for (offset, &width) in widths[first..end].iter().enumerate() {
        let i = first + offset;
        let doc = &app.docs[i];
        let width = width.min(limit) as u16;
        let tab = Rect::new(x, r.y, width, 1);
        app.hits.tabs.push((i, tab));
        let active = i == current;
        let style = d.panel().bg(if active { d.selection } else { d.panel });
        let icon = if width >= 12 {
            doc.language().icon()
        } else {
            ""
        };
        let icon = if d.ascii && icon == "··" {
            "TX"
        } else {
            icon
        };
        let icon = if icon.is_empty() {
            String::new()
        } else {
            format!("{icon} ")
        };
        let room =
            usize::from(width).saturating_sub(CHROME_WIDTH + UnicodeWidthStr::width(icon.as_str()));
        let name = tab_name(&doc.name(), room, d);
        let pad = room.saturating_sub(UnicodeWidthStr::width(name.as_str()));
        let title = Line::from(vec![
            Span::raw(" "),
            line_box(icon, if active { d.accent } else { d.muted }),
            line_box(name, if active { d.text } else { d.secondary }),
            Span::raw(" ".repeat(pad)),
            Span::raw(" "),
            line_box(if doc.dirty { d.glyph("•", "*") } else { " " }, d.accent),
            Span::raw(" "),
            line_box(
                d.glyph("× ", "x "),
                if active { d.text } else { d.secondary },
            ),
        ]);
        f.render_widget(Paragraph::new(title).style(style), tab);
        if active {
            f.render_widget(
                Paragraph::new(d.glyph("━", "=").repeat(usize::from(width)))
                    .style(d.panel().fg(d.accent)),
                Rect::new(tab.x, tab.y + 1, tab.width, 1),
            );
        }
        x += width;
        if i + 1 < end {
            f.render_widget(
                Paragraph::new(d.glyph("│", "|")).style(d.panel().fg(d.border)),
                Rect::new(x, r.y, 1, 1),
            );
            x += 1;
        }
    }

    if badge > 0 {
        let hidden = widths.len() - (end - first);
        let badge = badge as u16;
        let rect = Rect::new(r.right() - badge, r.y, badge, 1);
        app.hits.tab_overflow = rect;
        f.render_widget(
            Paragraph::new(format!(" +{hidden} "))
                .alignment(Alignment::Right)
                .style(d.panel().bg(d.raised).fg(d.secondary)),
            rect,
        );
    }
}

fn tab_name(name: &str, width: usize, d: &Design) -> String {
    if UnicodeWidthStr::width(name) <= width {
        return clip(name, width);
    }
    let marker = d.glyph("…", "~");
    let Some(room) = width.checked_sub(1) else {
        return String::new();
    };
    let suffix = name.rsplit_once('.').map(|(_, ext)| format!(".{ext}"));
    if let Some(suffix) = suffix.filter(|ext| UnicodeWidthStr::width(ext.as_str()) + 1 < room) {
        let left = clip(name, room - UnicodeWidthStr::width(suffix.as_str()));
        format!("{left}{marker}{suffix}")
    } else {
        format!("{}{marker}", clip(name, room))
    }
}

fn editor(f: &mut Frame, r: Rect, app: &mut App, d: &Design) {
    if r.height < 3 || r.width < 8 {
        return;
    }
    let [tabs, code] = Layout::vertical([Constraint::Length(2), Constraint::Min(1)]).areas(r);
    f.render_widget(d.block(Borders::BOTTOM, false), tabs);
    let count = app.docs.len();
    if count == 0 {
        let y = code.y + code.height.saturating_sub(5) / 2;
        let message = vec![
            Line::from(line_box("QuantumIDE", d.accent)),
            Line::from(""),
            Line::from("Open a workspace file to start editing"),
            Line::from(line_box("Ctrl+P  Quick Open     F1  Commands", d.secondary)),
        ];
        f.render_widget(
            Paragraph::new(message)
                .alignment(Alignment::Center)
                .style(d.base()),
            Rect::new(
                code.x,
                y,
                code.width,
                code.height.saturating_sub(y - code.y),
            ),
        );
        return;
    }
    editor_tabs(f, tabs, app, d);
    let focus = app.focus == Focus::Editor && app.overlay.is_none();
    let insert_cursor = focus && app.mode == Mode::Insert;
    let line_digits = app.docs[app.current].lines.len().to_string().len().max(3);
    // The leading sign cell is reserved even when the buffer has no diagnostics.
    let gutter = (line_digits + 4) as u16;
    app.hits.editor = code;
    app.hits.gutter = gutter;
    let doc = &mut app.docs[app.current];
    let width = code.width.saturating_sub(gutter) as usize;
    let height = code.height as usize;
    doc.ensure_visible(width, height);
    let selection = doc.selection();
    let preview = app
        .completion
        .as_ref()
        .filter(|_| insert_cursor)
        .and_then(|suggestion| suggestion.preview(doc));
    if insert_cursor && width > 0 {
        if let Some(y) = doc.cursor.row.checked_sub(doc.top).filter(|y| *y < height) {
            let x = doc.column().saturating_sub(doc.left).min(width - 1) as u16;
            f.set_cursor_position((code.x + gutter + x, code.y + y as u16));
        }
    }
    for (index, line) in doc.lines.iter().enumerate().skip(doc.top).take(height) {
        let is_line = index == doc.cursor.row;
        let has_error = doc.error_lines.contains(&index);
        let bg = if has_error {
            d.error_line
        } else if is_line {
            d.current_line
        } else {
            d.bg
        };
        let number = if has_error {
            d.error
        } else if is_line {
            d.accent
        } else {
            d.muted
        };
        let y = code.y + (index - doc.top) as u16;
        let mut spans = vec![Span::styled(
            format!(
                "{}{:>g$} {} ",
                if has_error { "!" } else { " " },
                index + 1,
                d.glyph("│", "|"),
                g = line_digits
            ),
            Style::default().fg(number).bg(bg),
        )];
        let styles = syntax(line, doc.language(), d);
        let leading = line
            .bytes()
            .take_while(|b| matches!(b, b' ' | b'\t'))
            .count();
        let mut col = 0;
        let mut shown = 0;
        for (byte, glyph) in line.grapheme_indices(true) {
            let w = glyph_width(glyph, col);
            let start = col;
            col += w;
            if col <= doc.left {
                continue;
            }
            if start >= doc.left + width || shown >= width {
                break;
            }
            let mark = Position { row: index, byte };
            let selected = selection.is_some_and(|(a, b)| a <= mark && mark < b);
            let cursor = focus && !insert_cursor && mark == doc.cursor;
            let style = Style::default()
                .fg(if cursor {
                    d.on_accent
                } else if selected {
                    d.text
                } else if has_error && bg == d.bg && !selected {
                    d.error
                } else {
                    styles[byte]
                })
                .bg(if cursor {
                    d.accent
                } else if selected {
                    d.selection
                } else {
                    bg
                });
            if glyph == "\t" || start < doc.left {
                let visible = (col - doc.left.max(start)).min(width - shown);
                spans.push(Span::styled(" ".repeat(visible), style));
                shown += visible;
            } else if w <= width - shown {
                let symbol = if glyph.chars().any(char::is_control) {
                    "�"
                } else if glyph == " " && byte < leading && start > 0 && start % TAB_SIZE == 0 {
                    d.glyph("│", "|")
                } else {
                    glyph
                };
                let st = if symbol != glyph && !cursor && !selected {
                    style.fg(d.border)
                } else {
                    style
                };
                spans.push(Span::styled(symbol.to_owned(), st));
                shown += w;
            }
        }
        if let Some((name, suffix)) = preview.filter(|_| is_line && cells(line) <= doc.left + width)
        {
            let hint = if doc.cursor.byte == line.len() {
                suffix.to_owned()
            } else {
                format!("  {} {name}", d.glyph("→", ">"))
            };
            spans.push(line_box(clip(&hint, width - shown), d.muted));
        }
        if focus && !insert_cursor && is_line && doc.cursor.byte == line.len() && shown < width {
            spans.push(Span::styled(" ", Style::default().bg(d.accent)));
        }
        f.render_widget(
            Paragraph::new(Line::from(spans)).style(Style::default().bg(bg).fg(d.text)),
            Rect::new(code.x, y, code.width, 1),
        );
    }
}

fn syntax(line: &str, lang: Language, d: &Design) -> Vec<Color> {
    let mut colors = vec![d.text; line.len()];
    if matches!(lang, Language::Text | Language::Markdown) {
        return colors;
    }
    let mut chars = line.char_indices().peekable();
    let mut first = true;
    while let Some((start, c)) = chars.next() {
        if c.is_whitespace() {
            continue;
        }
        let rem = &line[start..];
        if rem.starts_with("//") || rem.starts_with("/*") || c == '#' && lang == Language::Python {
            colors[start..].fill(d.muted);
            break;
        }
        if c == '#' && first && lang == Language::Cpp {
            colors[start..].fill(d.secondary);
            if let Some(a) = line.find('<') {
                colors[a..].fill(d.accent);
            }
            break;
        }
        first = false;
        if ['\'', '"', '`'].contains(&c) {
            let mut escaped = false;
            let mut end = start + c.len_utf8();
            for (i, ch) in chars.by_ref() {
                end = i + ch.len_utf8();
                if ch == c && !escaped {
                    break;
                }
                escaped = ch == '\\' && !escaped;
            }
            colors[start..end].fill(d.string);
            continue;
        }
        if c.is_alphabetic() || c == '_' || c.is_ascii_digit() {
            let mut end = start + c.len_utf8();
            while let Some(&(i, ch)) = chars.peek() {
                if !ch.is_alphanumeric() && ch != '_' {
                    break;
                }
                end = i + ch.len_utf8();
                chars.next();
            }
            let word = &line[start..end];
            if KEYWORDS.contains(&word) || word.chars().next().is_some_and(|c| c.is_ascii_digit()) {
                colors[start..end].fill(d.accent);
            }
        }
    }
    colors
}
const KEYWORDS: &[&str] = &[
    "alignas",
    "auto",
    "bool",
    "break",
    "byte",
    "case",
    "catch",
    "char",
    "class",
    "const",
    "constexpr",
    "continue",
    "def",
    "delete",
    "double",
    "elif",
    "else",
    "enum",
    "export",
    "extends",
    "false",
    "final",
    "float",
    "fn",
    "for",
    "from",
    "function",
    "if",
    "impl",
    "import",
    "in",
    "int",
    "interface",
    "let",
    "long",
    "match",
    "mod",
    "mut",
    "namespace",
    "new",
    "None",
    "null",
    "nullptr",
    "package",
    "pass",
    "private",
    "protected",
    "pub",
    "public",
    "raise",
    "return",
    "self",
    "short",
    "signed",
    "static",
    "struct",
    "switch",
    "template",
    "this",
    "throw",
    "trait",
    "true",
    "try",
    "type",
    "typename",
    "unsigned",
    "use",
    "using",
    "var",
    "void",
    "while",
    "yield",
    "String",
    "vector",
    "string",
];
fn console(f: &mut Frame, r: Rect, app: &mut App, d: &Design) {
    let [tabs, body] = Layout::vertical([Constraint::Length(1), Constraint::Min(1)]).areas(r);
    let count = app
        .console
        .diagnostics
        .lines()
        .filter(|s| s.contains("error:") || s.contains("Error"))
        .count();
    let count = count.max(usize::from(
        app.console.failed() && !app.console.diagnostics.trim().is_empty(),
    ));
    let outcome = app.console.outcome.as_ref().map_or(String::new(), |o| {
        format!(
            "{}  ·  {} ms{}",
            o.message,
            o.elapsed_ms,
            o.code.map(|v| format!("  ·  exit {v}")).unwrap_or_default()
        )
    });
    let tabs_line = Line::from(vec![
        Span::styled(
            " >_ CONSOLE ",
            if !app.console.errors {
                d.active()
            } else {
                d.panel()
            },
        ),
        divider(d),
        Span::styled(
            format!("{} ERRORS ({count}) ", d.glyph("△", "!")),
            if app.console.errors {
                d.active()
            } else {
                d.panel()
            },
        ),
        divider(d),
        line_box(outcome, d.secondary),
        line_box("  F11 Run History", d.muted),
    ]);
    f.render_widget(Paragraph::new(tabs_line).style(d.panel()), tabs);
    app.hits.console_tabs = tabs;
    let label = |s| Span::styled(s, Style::default().fg(d.accent).add_modifier(Modifier::BOLD));
    let output = if app.console.errors && app.focus != Focus::Input {
        body
    } else {
        let [input, output] =
            Layout::horizontal([Constraint::Percentage(48), Constraint::Percentage(52)])
                .areas(body);
        let block = d
            .block(Borders::ALL, app.focus == Focus::Input)
            .title(label(" STDIN "));
        let inner = block.inner(input);
        f.render_widget(block, input);
        app.hits.input = inner;
        text_input(
            f,
            inner,
            &mut app.console.input,
            d,
            app.focus == Focus::Input && app.overlay.is_none(),
            "Type or paste program input",
        );
        r_inset(output, 1)
    };
    let b = d
        .block(Borders::ALL, app.focus == Focus::Output)
        .title(label(if app.console.errors {
            " DIAGNOSTICS "
        } else {
            " STDOUT "
        }));
    let inner_b = b.inner(output);
    f.render_widget(b, output);
    app.hits.output = inner_b;
    let text = if app.console.errors {
        &app.console.diagnostics
    } else {
        &app.console.output
    };
    let output_lines = wrapped(text, inner_b.width);
    let max = output_lines.len().saturating_sub(inner_b.height as usize);
    app.console.scroll = app.console.scroll.min(max);
    let start = if app.console.errors {
        app.console.scroll
    } else {
        max - app.console.scroll
    };
    let color = if app.console.errors { d.error } else { d.text };
    if text.is_empty() {
        f.render_widget(
            Paragraph::new(if app.console.errors {
                "No diagnostics"
            } else {
                "F5  Run active file"
            })
            .style(Style::default().fg(d.muted).bg(d.panel)),
            inner_b,
        );
    } else {
        f.render_widget(
            Paragraph::new(
                output_lines
                    .iter()
                    .skip(start)
                    .map(|s| Line::from(s.as_str()))
                    .collect::<Vec<_>>(),
            )
            .style(Style::default().fg(color).bg(d.panel)),
            inner_b,
        );
    }
}
fn test_cases(f: &mut Frame, r: Rect, app: &mut App, d: &Design) {
    app.hits.case_panel = r;
    let frame = d
        .block(Borders::ALL, app.focus == Focus::Tests)
        .title(Span::styled(
            " Test Cases ",
            d.panel().add_modifier(Modifier::BOLD),
        ));
    let panel = frame.inner(r);
    f.render_widget(frame, r);
    let wide = panel.width >= 106;
    let case = &mut app.cases;
    let [heading, toolbar, body] = Layout::vertical([
        Constraint::Length(1),
        Constraint::Length(if wide || case.running() { 1 } else { 2 }),
        Constraint::Min(1),
    ])
    .areas(panel);
    let passed = case
        .results
        .values()
        .filter(|result| result.verdict == Verdict::Passed)
        .count();
    let summary = if case.cases.is_empty() {
        "No cases".to_owned()
    } else if case.results.is_empty() && case.status.is_empty() {
        format!("{} saved", case.cases.len())
    } else {
        format!("{passed}/{} passed", case.cases.len())
    };
    let status = if case.status.is_empty() || case.status == "Finished" {
        String::new()
    } else {
        format!("  {}", case.status)
    };
    let [source, counters] = Layout::horizontal([
        Constraint::Min(1),
        Constraint::Length((summary.len() + status.len() + 3) as u16),
    ])
    .areas(heading);
    let source_width = usize::from(source.width.saturating_sub(10));
    let path = case.path.as_deref().map_or_else(String::new, |path| {
        let label = app.ws.path_label(path);
        if UnicodeWidthStr::width(label.as_str()) <= source_width {
            label
        } else {
            clip(&filename(path), source_width)
        }
    });
    f.render_widget(
        Paragraph::new(Line::from(vec![
            line_box(" Source  ", d.secondary),
            Span::styled(path, Style::default().add_modifier(Modifier::BOLD)),
        ]))
        .style(d.panel().bg(d.raised)),
        source,
    );
    f.render_widget(
        Paragraph::new(Line::from(vec![
            line_box(summary, if passed > 0 { d.success } else { d.secondary }),
            line_box(
                status,
                if case.build_error {
                    d.error
                } else {
                    d.secondary
                },
            ),
            Span::raw("  "),
        ]))
        .alignment(Alignment::Right)
        .style(d.panel().bg(d.raised)),
        counters,
    );
    let edits = [
        ("n", "New", CaseAction::New),
        ("e", "Edit", CaseAction::Edit),
        ("d", "Duplicate", CaseAction::Duplicate),
        ("x", "Remove", CaseAction::Delete),
        ("m", "Move Cases", CaseAction::Move),
    ];
    let runs = [
        ("a", "Run All", CaseAction::Run(RunMode::All)),
        ("r", "Run Case", CaseAction::Run(RunMode::Selected)),
        ("f", "Rerun Failed", CaseAction::Run(RunMode::Failed)),
    ];
    if case.running() {
        case_buttons(
            f,
            toolbar,
            &[("F6", "Stop", CaseAction::Stop)],
            &mut app.hits,
            d,
        );
    } else {
        let [execution, editing] = if wide {
            Layout::horizontal([Constraint::Length(42), Constraint::Min(1)]).areas(toolbar)
        } else {
            Layout::vertical([Constraint::Length(1), Constraint::Length(1)]).areas(toolbar)
        };
        if case.cases.is_empty() {
            case_buttons(f, execution, &edits[..1], &mut app.hits, d);
        } else {
            case_buttons(f, execution, &runs, &mut app.hits, d);
            case_buttons(f, editing, &edits, &mut app.hits, d);
        }
    }
    let list_width = (body.width / 5).clamp(12, 36);
    let reading_width = body.width.saturating_sub(list_width);
    let input_width = (reading_width / 5 * 2).min(reading_width.saturating_sub(29));
    let [list, input, info] = Layout::horizontal([
        Constraint::Length(list_width),
        Constraint::Length(input_width),
        Constraint::Min(1),
    ])
    .areas(body);
    let list_block = d.block(Borders::RIGHT, false);
    let [list_header, list_inner] =
        Layout::vertical([Constraint::Length(1), Constraint::Min(1)]).areas(list_block.inner(list));
    f.render_widget(list_block, list);
    f.render_widget(
        Paragraph::new(" Cases").style(d.panel().bg(d.raised)),
        list_header,
    );
    let visible = usize::from(list_inner.height.max(1));
    case.list_top = case
        .list_top
        .min(case.selected)
        .max((case.selected + 1).saturating_sub(visible))
        .min(case.cases.len().saturating_sub(visible));
    if case.cases.is_empty() {
        f.render_widget(
            Paragraph::new(" No cases yet").style(d.panel().fg(d.secondary)),
            list_inner,
        );
    }
    for (index, row_case) in case
        .cases
        .iter()
        .enumerate()
        .skip(case.list_top)
        .take(usize::from(list_inner.height))
    {
        let row = Rect::new(
            list_inner.x,
            list_inner.y + (index - case.list_top) as u16,
            list_inner.width,
            1,
        );
        app.hits.case_rows.push((index, row));
        let result = case.results.get(&row_case.id);
        let (mark, color) = if case.pending.contains(&row_case.id) {
            ("~", d.warning)
        } else {
            match result.map(|result| result.verdict) {
                Some(Verdict::Passed) => (d.glyph("✓", "+"), d.success),
                Some(Verdict::Stopped) => ("-", d.warning),
                Some(_) => ("!", d.error),
                None => (d.glyph("·", "."), d.muted),
            }
        };
        let status = if row.width < 29 {
            ""
        } else if case.pending.contains(&row_case.id) {
            "Queued"
        } else {
            result.map_or("", |result| result.verdict.label())
        };
        let status_width = if status.is_empty() {
            0
        } else {
            status.len() + 1
        };
        let name_width = usize::from(row.width.saturating_sub(4)).saturating_sub(status_width);
        let name = clip(&row_case.name, name_width);
        let padding = name_width.saturating_sub(UnicodeWidthStr::width(name.as_str())) + 1;
        let suffix = if status.is_empty() {
            String::new()
        } else {
            format!("{}{}", " ".repeat(padding), status)
        };
        let style = if index == case.selected {
            d.panel().bg(d.selection).add_modifier(Modifier::BOLD)
        } else {
            d.panel()
        };
        f.render_widget(
            Paragraph::new(Line::from(vec![
                line_box(format!(" {mark} "), color),
                Span::raw(name),
                line_box(suffix, color),
            ]))
            .style(style),
            row,
        );
    }

    app.hits.case_input = input;
    let input_block = d.block(Borders::RIGHT, false);
    let [input_title, stdin] = Layout::vertical([Constraint::Length(1), Constraint::Min(1)])
        .areas(input_block.inner(input));
    f.render_widget(input_block, input);
    let input_style = if case.input_focused {
        d.active()
    } else {
        d.panel().bg(d.raised)
    };
    f.render_widget(Paragraph::new(" 2 Input").style(input_style), input_title);
    if let Some(current) = case.cases.get(case.selected) {
        case_text(
            f,
            r_inset(stdin, 1),
            &current.input,
            &mut case.input_scroll,
            d.panel(),
        );
    }

    let [tabs, details] = Layout::vertical([Constraint::Length(1), Constraint::Min(1)]).areas(info);
    f.render_widget(Block::default().style(d.panel().bg(d.raised)), tabs);
    let mut x = tabs.x;
    let expanded = tabs.width >= 42;
    for (detail, key, full, short) in Detail::TABS {
        let label = if expanded { full } else { short };
        let prefix = if expanded { " " } else { "" };
        let rect = Rect::new(x, tabs.y, (label.len() + prefix.len() + 3) as u16, 1);
        if rect.right() > tabs.right() {
            break;
        }
        app.hits.case_details.push((detail, rect));
        let style = if case.detail == detail {
            if case.input_focused {
                d.panel().bg(d.selection)
            } else {
                d.active()
            }
        } else {
            d.panel().bg(d.raised)
        };
        f.render_widget(
            Paragraph::new(Line::from(vec![
                line_box(format!("{prefix}{key} "), d.secondary),
                Span::raw(format!("{label} ")),
            ]))
            .style(style),
            rect,
        );
        x = rect.right();
    }
    let result = case
        .current()
        .and_then(|current| case.results.get(&current.id));
    let [verdict, output] =
        Layout::vertical([Constraint::Length(1), Constraint::Min(1)]).areas(details);
    let inner = r_inset(output, 2);
    if let Some(result) = result.filter(|_| !case.build_error) {
        let color = match result.verdict {
            Verdict::Passed => d.success,
            Verdict::Stopped => d.warning,
            _ => d.error,
        };
        let label = Line::from(vec![
            Span::styled(
                format!("  {}", result.verdict.label()),
                Style::default().fg(color).add_modifier(Modifier::BOLD),
            ),
            line_box(format!("  {} ms", result.elapsed_ms), d.secondary),
        ]);
        f.render_widget(Paragraph::new(label).style(d.panel()), verdict);
    } else if case.build_error {
        f.render_widget(
            Paragraph::new("  Build failed").style(d.panel().fg(d.error)),
            verdict,
        );
    }
    let text = match (case.detail, case.current(), result) {
        (Detail::Errors, _, _) if case.build_error => case.build_log.clone(),
        (Detail::Expected, Some(current), _) => current.expected.clone(),
        (Detail::Actual, _, Some(result)) => result.stdout.clone(),
        (Detail::Errors, _, Some(result)) => {
            if result.stderr.is_empty() {
                "No stderr".into()
            } else {
                result.stderr.clone()
            }
        }
        (Detail::Errors, _, _) if !case.build_log.is_empty() => case.build_log.clone(),
        (Detail::Result, _, Some(result)) => match &result.mismatch {
            Some(diff) => format!(
                "First difference on line {}\nExpected  {}\nActual    {}",
                diff.line, diff.expected, diff.actual
            ),
            None if result.verdict == Verdict::Passed => {
                format!("Output matches.\n{}", result.stdout)
            }
            None if result.detail.is_empty() => result.verdict.label().into(),
            None => result.detail.clone(),
        },
        (_, Some(current), _) if case.pending.contains(&current.id) => {
            "Waiting for this case to finish".into()
        }
        (_, Some(_), _) => "Press r to run this case. Press Enter to edit it.".into(),
        _ => "Press n to add input and expected output.".into(),
    };
    let style = if case.detail == Detail::Errors {
        d.panel().fg(d.error)
    } else {
        d.panel()
    };
    case_text(f, inner, &text, &mut case.scroll, style);
}

fn case_text(f: &mut Frame, area: Rect, text: &str, scroll: &mut usize, style: Style) {
    let text = if text.is_empty() {
        "<empty>".into()
    } else {
        clean(text)
    };
    let lines = wrapped(&text, area.width);
    let height = usize::from(area.height);
    *scroll = (*scroll).min(lines.len().saturating_sub(height));
    let view: Vec<_> = lines
        .iter()
        .skip(*scroll)
        .take(height)
        .map(|line| Line::raw(line.as_str()))
        .collect();
    f.render_widget(Paragraph::new(view).style(style), area);
}

fn case_buttons(
    f: &mut Frame,
    row: Rect,
    buttons: &[(&str, &str, CaseAction)],
    hits: &mut Hitboxes,
    d: &Design,
) {
    let mut x = row.x;
    for &(key, label, action) in buttons {
        let width = (key.len() + label.len() + 3) as u16;
        if x + width > row.right() {
            break;
        }
        let rect = Rect::new(x, row.y, width, 1);
        hits.case_actions.push((action, rect));
        let style = match action {
            CaseAction::Run(RunMode::All) | CaseAction::New => d.active(),
            CaseAction::Stop => d.panel().fg(d.warning),
            _ => d.panel(),
        };
        f.render_widget(
            Paragraph::new(Line::from(vec![
                line_box(format!(" {key} "), d.secondary),
                Span::raw(label),
            ]))
            .style(style),
            rect,
        );
        x += width + 1;
    }
}

fn test_case_editor(f: &mut Frame, area: Rect, app: &mut App, d: &Design) {
    let width = area.width.saturating_sub(4).min(102);
    let height = area.height.saturating_sub(2).min(29);
    let rect = Rect::new(
        area.x + (area.width - width) / 2,
        area.y + (area.height - height) / 2,
        width,
        height,
    );
    f.render_widget(Clear, rect);
    let source = app.cases.path.as_deref().map(filename).unwrap_or_default();
    let source = clip(&source, usize::from(width.saturating_sub(20)));
    let block = d
        .block(Borders::ALL, true)
        .title(format!(" Edit Test Case · {source} "));
    let inside = block.inner(rect);
    f.render_widget(block, rect);
    let [name, input, expected, footer] = Layout::vertical([
        Constraint::Length(3),
        Constraint::Fill(1),
        Constraint::Fill(1),
        Constraint::Length(2),
    ])
    .areas(inside);
    let draft = app.cases.editor.as_mut().unwrap();
    for (i, (area, title)) in [
        (name, " Name "),
        (input, " Input (STDIN) "),
        (expected, " Expected Output "),
    ]
    .into_iter()
    .enumerate()
    {
        let field = d.block(Borders::ALL, draft.active == i).title(title);
        let inner = field.inner(area);
        f.render_widget(field, area);
        app.hits.case_fields[i] = inner;
        text_input(
            f,
            inner,
            &mut draft.fields[i],
            d,
            draft.active == i,
            if i == 0 {
                "Case name"
            } else {
                "Paste or type here"
            },
        );
    }
    f.render_widget(
        Paragraph::new(vec![
            Line::from(if draft.exact {
                "Match mode  Exact"
            } else {
                "Match mode  Ignore trailing space and final newline"
            }),
            Line::from("Ctrl+S Save  Tab Next  Alt+M Match  Esc Cancel"),
        ])
        .style(d.panel().fg(d.secondary)),
        footer,
    );
}

fn status_bar(f: &mut Frame, r: Rect, app: &App, d: &Design) {
    let mode = match app.mode {
        Mode::Normal => " NORMAL ",
        Mode::Insert => " INSERT ",
        Mode::Visual => " VISUAL ",
    };
    let mut text = vec![Span::styled(
        mode,
        Style::default()
            .bg(d.accent)
            .fg(d.on_accent)
            .add_modifier(Modifier::BOLD),
    )];
    if let Some(doc) = app.doc() {
        text.extend([
            divider(d),
            line_box(
                clip(&doc.name(), if r.width >= 100 { 25 } else { 17 }),
                d.text,
            ),
            divider(d),
            line_box(
                format!("Ln {} Col {}", doc.cursor.row + 1, doc.column() + 1),
                d.secondary,
            ),
        ]);
        if r.width >= 93 {
            text.extend([
                divider(d),
                line_box(format!("Spaces: {TAB_SIZE}"), d.secondary),
                divider(d),
                line_box(doc.language().label(), d.secondary),
            ]);
        }
        let save = if app.saving_current() {
            if app.frame % 4 < 2 {
                "Saving…"
            } else {
                "Saving"
            }
        } else if doc.dirty {
            "Modified"
        } else {
            d.glyph("✓ Saved", "Saved")
        };
        text.extend([
            divider(d),
            line_box(save, if doc.dirty { d.warning } else { d.accent }),
        ]);
        if r.width >= 105 {
            if let Some(comp) = app.complexity.as_ref().filter(|c| c.path == doc.path) {
                let stale = comp.revision != doc.revision;
                let suffix = if stale { "*" } else { "" };
                let color = if stale {
                    d.muted
                } else if comp.source == ComplexitySource::Gemini {
                    d.accent
                } else {
                    d.secondary
                };
                text.extend([
                    divider(d),
                    line_box(clip(&format!("{}{}", comp.badge(), suffix), 30), color),
                ]);
            }
        }
    } else {
        text.extend([divider(d), line_box("Ctrl+P  Quick Open", d.secondary)]);
    }
    if let Some(hint) = app.leader_hint() {
        f.render_widget(
            Paragraph::new(Line::from(vec![
                Span::styled(" LEADER ", d.active()),
                line_box(format!("  {hint}"), d.text),
            ]))
            .style(d.panel()),
            r,
        );
        return;
    }
    if let Some((notice, error, _)) = &app.notice {
        text.extend([
            divider(d),
            line_box(
                clip(notice, if r.width >= 120 { 55 } else { 22 }),
                if *error { d.error } else { d.secondary },
            ),
        ]);
    } else if app.completion_preview().is_some() {
        let hint = if app.ctrl_tap_supported {
            "Tap Ctrl to accept  Alt+/ next"
        } else {
            "Ctrl+Space accept  Alt+/ next"
        };
        text.extend([divider(d), line_box(hint, d.muted)]);
    } else if r.width >= 119 {
        text.extend([
            divider(d),
            line_box("F1 Commands  F5 Run  F6 Stop", d.muted),
        ]);
    }
    f.render_widget(Paragraph::new(Line::from(text)).style(d.panel()), r);
}
fn ai_panel(f: &mut Frame, r: Rect, app: &mut App, d: &Design) {
    let focused = app.focus == Focus::Ai;
    let block = d.block(Borders::ALL, focused).title(Span::styled(
        "  Quantum AI  ",
        Style::default().fg(d.text).add_modifier(Modifier::BOLD),
    ));
    let inner = block.inner(r);
    f.render_widget(block, r);
    app.hits.ai = r;
    let [context, tools, history, input, keys, status] = Layout::vertical([
        Constraint::Length(1),
        Constraint::Length(1),
        Constraint::Min(2),
        Constraint::Length(if inner.height >= 14 { 6 } else { 4 }),
        Constraint::Length(1),
        Constraint::Length(1),
    ])
    .areas(inner);

    let context_style = Style::default().fg(d.secondary).bg(d.raised);
    let mode = format!(" {} ", app.ai.mode.label());
    let filename = app.doc().map(|doc| app.ws.path_label(&doc.path));
    let context_label = filename.as_deref().unwrap_or("No file attached");
    f.render_widget(
        Paragraph::new(Line::from(vec![
            Span::styled(mode.as_str(), d.active()),
            line_box(
                format!(
                    "  {}",
                    clip(
                        context_label,
                        context.width.saturating_sub(mode.len() as u16 + 3) as usize
                    )
                ),
                d.secondary,
            ),
        ]))
        .style(context_style),
        context,
    );
    app.hits.ai_edit = Rect::new(context.x, context.y, mode.len() as u16, 1);
    let import = " Import Test Cases ";
    let import_key = " Alt+I ";
    let import_width = (import.len() + import_key.len()) as u16;
    app.hits.ai_import = Rect::new(tools.x, tools.y, tools.width.min(import_width), tools.height);
    let mut tool_spans = vec![
        Span::styled(import, d.active()),
        line_box(import_key, d.secondary),
    ];
    let bigo = " Big-O ";
    let bigo_key = " F12 ";
    let gap = 2u16;
    let bigo_width = (bigo.len() + bigo_key.len()) as u16;
    if tools.width >= import_width + gap + bigo_width {
        app.hits.ai_bigo = Rect::new(tools.x + import_width + gap, tools.y, bigo_width, tools.height);
        tool_spans.extend([
            line_box("  ", d.muted),
            Span::styled(bigo, d.active()),
            line_box(bigo_key, d.secondary),
        ]);
    } else {
        app.hits.ai_bigo = Rect::default();
    }
    f.render_widget(
        Paragraph::new(Line::from(tool_spans)).style(d.panel()),
        tools,
    );

    let mut lines = Vec::new();
    let width = history.width.saturating_sub(4);
    if app.ai.turns.is_empty() {
        lines.push(Line::default());
        lines.push(Line::from(Span::styled(
            "  Start a conversation",
            Style::default().fg(d.text).add_modifier(Modifier::BOLD),
        )));
        lines.push(Line::default());
        for row in wrapped(
            "Ask about your code or tell Quantum AI what to change in the active file.",
            width,
        ) {
            lines.push(Line::from(line_box(format!("  {row}"), d.secondary)));
        }
    } else {
        let target = usize::from(history.height).saturating_add(app.ai.scroll);
        for turn in app.ai.turns.iter().rev() {
            let mut turn_lines = vec![
                Line::default(),
                Line::from(vec![
                    line_box("  You", d.accent),
                    line_box(
                        turn.file
                            .as_ref()
                            .map(|name| format!("  {}  {name}", turn.mode.label()))
                            .unwrap_or_default(),
                        d.secondary,
                    ),
                ]),
            ];
            for row in wrapped(&turn.question, width) {
                turn_lines.push(Line::from(line_box(format!("  {row}"), d.text)));
            }
            turn_lines.push(Line::default());
            turn_lines.push(Line::from(Span::styled(
                "  Quantum AI",
                Style::default().fg(d.text).add_modifier(Modifier::BOLD),
            )));
            append_chat_reply(&mut turn_lines, turn, width, d, app.frame);
            lines.splice(0..0, turn_lines);
            if lines.len() >= target {
                break;
            }
        }
    }
    let last_page = lines.len().saturating_sub(history.height as usize);
    app.ai.scroll = app.ai.scroll.min(last_page);
    f.render_widget(
        Paragraph::new(
            lines
                .into_iter()
                .skip(last_page - app.ai.scroll)
                .take(history.height as usize)
                .collect::<Vec<_>>(),
        )
        .style(d.panel()),
        history,
    );

    let composer = d
        .block(Borders::ALL, focused)
        .title(line_box(" Message ", d.secondary))
        .style(Style::default().fg(d.text).bg(d.raised));
    let draft = r_padding(composer.inner(input));
    f.render_widget(composer, input);
    app.hits.ai_draft = draft;
    text_input(
        f,
        draft,
        &mut app.ai.draft,
        d,
        focused && app.overlay.is_none(),
        match app.ai.mode {
            ChatMode::Auto => "Ask a question or describe a change…",
            ChatMode::Edit => "Describe the change…",
            ChatMode::Ask => "Ask Quantum AI…",
        },
    );
    let hints = " Enter Send  Alt+E Mode  Ctrl+T Prompts";
    f.render_widget(Paragraph::new(hints).style(context_style), keys);
    let prompt_x = keys.x + 24;
    app.hits.ai_prompt = Rect::new(
        prompt_x,
        keys.y,
        keys.right().saturating_sub(prompt_x).min(14),
        1,
    );
    let (detail, color) = if app.pending_ai_edit.is_some() {
        (" Saving AI changes…".into(), d.accent)
    } else if app.ai_busy() {
        (" F6 Cancel response  ·  Esc Close".into(), d.accent)
    } else if let Some((message, true, _)) = app.notice.as_ref().filter(|_| focused) {
        (format!(" {message}"), d.error)
    } else if let Some(edit) = &app.ai.saved_edit {
        app.hits.ai_review = status;
        (
            format!(" Ctrl+R View saved changes  ({})", edit.edits.len()),
            d.accent,
        )
    } else if let Some((message, _, _)) = app.notice.as_ref().filter(|_| focused) {
        (format!(" {message}"), d.secondary)
    } else if status.width >= 47 {
        (
            " Shift+Enter Newline  PgUp/Dn Scroll  Esc Close".into(),
            d.secondary,
        )
    } else {
        (" Shift+Enter Newline  Esc Close".into(), d.secondary)
    };
    f.render_widget(
        Paragraph::new(line_box(detail, color)).style(d.panel()),
        status,
    );
}

fn append_chat_reply<'a>(
    lines: &mut Vec<Line<'a>>,
    turn: &Turn,
    width: u16,
    d: &Design,
    frame: usize,
) {
    let mut code = false;
    let mut edit_block = false;
    let answer = if (turn.saved || turn.mode != ChatMode::Ask && turn.reply == Reply::Waiting)
        && standalone_edit_json(&turn.answer).starts_with('{')
    {
        ""
    } else {
        turn.answer.as_str()
    };
    for line in answer.lines() {
        if let Some(tag) = line.trim_start().strip_prefix("```") {
            if edit_block {
                edit_block = false;
            } else if code {
                code = false;
            } else if tag.trim() == "quantum-edit" {
                edit_block = true;
            } else {
                code = true;
                let language = if tag.trim().is_empty() {
                    "code"
                } else {
                    tag.trim()
                };
                lines.push(Line::from(line_box(format!("  {language}"), d.secondary)));
            }
        } else if !edit_block {
            for row in wrapped(line, width) {
                let style = if code {
                    Style::default().fg(d.text).bg(d.raised)
                } else {
                    d.panel()
                };
                let pad = usize::from(width).saturating_sub(UnicodeWidthStr::width(row.as_str()));
                lines.push(Line::from(vec![
                    Span::raw("  "),
                    Span::styled(row, style),
                    Span::styled(if code { " ".repeat(pad) } else { String::new() }, style),
                ]));
            }
        }
    }
    if !turn.notice.is_empty() {
        for row in wrapped(turn.notice.trim(), width) {
            lines.push(Line::from(line_box(format!("  {row}"), d.error)));
        }
    }
    let message = match turn.reply {
        Reply::Complete if turn.saved => Some(("  Saved to disk.".into(), d.accent)),
        Reply::Waiting => Some((
            format!(
                "  {}{}",
                if turn.answer.is_empty() {
                    "Thinking"
                } else {
                    "Responding"
                },
                ".".repeat(frame % 4)
            ),
            d.accent,
        )),
        Reply::Stopped => Some(("  Response canceled.".into(), d.secondary)),
        Reply::Failed if turn.notice.is_empty() => Some(("  No reply received.".into(), d.error)),
        _ => None,
    };
    if let Some((message, color)) = message {
        lines.push(Line::from(line_box(message, color)));
    }
}

fn text_input(
    f: &mut Frame,
    r: Rect,
    field: &mut TextInput,
    d: &Design,
    show_cursor: bool,
    placeholder: &str,
) {
    if r.is_empty() {
        return;
    }
    let empty = field.text().is_empty();
    let view = field.view(r.width, r.height);
    let selected = Style::default().fg(d.text).bg(d.selection);
    if empty {
        f.render_widget(Paragraph::new(line_box(placeholder, d.secondary)), r);
    } else {
        let lines = view
            .rows
            .into_iter()
            .map(|(start, row)| {
                let mut column = 0;
                let mut spans = Vec::new();
                for (byte, glyph) in row.grapheme_indices(true) {
                    let width = glyph_width(glyph, column);
                    column += width;
                    let style = if view
                        .selection
                        .as_ref()
                        .is_some_and(|s| s.contains(&(start + byte)))
                    {
                        selected
                    } else {
                        Style::default()
                    };
                    if glyph == "\t" {
                        spans.push(Span::styled(" ".repeat(width), style));
                    } else {
                        spans.push(Span::styled(glyph, style));
                    }
                }
                if column < usize::from(r.width)
                    && view
                        .selection
                        .as_ref()
                        .is_some_and(|s| s.contains(&(start + row.len())))
                {
                    spans.push(Span::styled(" ", selected));
                }
                Line::from(spans)
            })
            .collect::<Vec<_>>();
        f.render_widget(Paragraph::new(lines), r);
    }
    if let Some((column, row)) = view.caret.filter(|_| show_cursor) {
        f.set_cursor_position((r.x + column, r.y + row));
    }
}
fn r_padding(r: Rect) -> Rect {
    Rect::new(r.x + 1, r.y, r.width.saturating_sub(2), r.height)
}

fn ai_review(f: &mut Frame, area: Rect, app: &mut App, d: &Design) {
    let p = app.overlay.as_mut().unwrap();
    let Dialog::AiReview(proposal) = &p.dialog else {
        return;
    };
    let width = (area.width - 6).min(110);
    let height = (area.height - 4).min(32);
    let rect = Rect::new(
        area.x + (area.width - width) / 2,
        area.y + (area.height - height) / 2,
        width,
        height,
    );
    f.render_widget(Clear, rect);
    let block = d
        .block(Borders::ALL, true)
        .title(Span::styled("  Saved AI changes  ", d.active()));
    let inner = block.inner(rect);
    f.render_widget(block, rect);
    let [title, body, footer] = Layout::vertical([
        Constraint::Length(2),
        Constraint::Min(1),
        Constraint::Length(1),
    ])
    .areas(inner);
    let title_text = format!(
        "  {}  {} {}",
        app.ws.path_label(&proposal.path),
        d.glyph("·", "|"),
        "Saved to disk"
    );
    f.render_widget(Paragraph::new(line_box(title_text, d.secondary)), title);
    let mut lines = Vec::new();
    for edit in &proposal.edits {
        lines.push(Line::from(line_box(
            format!("  @@ Line {} @@", edit.line),
            d.accent,
        )));
        for (text, mark, color) in [(&edit.search, '-', d.error), (&edit.replace, '+', d.accent)] {
            if text.is_empty() {
                continue;
            }
            for row in wrapped(
                text.strip_suffix('\n').unwrap_or(text),
                body.width.saturating_sub(5),
            ) {
                lines.push(Line::from(vec![
                    line_box(format!("  {mark} "), color),
                    line_box(row, d.text),
                ]));
            }
        }
        lines.push(Line::default());
    }
    if lines.last().is_some_and(|line| line.spans.is_empty()) {
        lines.pop();
    }
    p.selected = p
        .selected
        .min(lines.len().saturating_sub(body.height as usize));
    f.render_widget(
        Paragraph::new(
            lines
                .into_iter()
                .skip(p.selected)
                .take(body.height as usize)
                .collect::<Vec<_>>(),
        ),
        body,
    );
    f.render_widget(
        Paragraph::new(" PgUp/Dn Scroll  ·  Esc Close")
            .style(Style::default().fg(d.secondary).bg(d.raised)),
        footer,
    );
}
fn case_import_review(f: &mut Frame, area: Rect, app: &mut App, d: &Design) {
    let overlay = app.overlay.as_mut().unwrap();
    let Dialog::ReviewCaseImport(review) = &mut overlay.dialog else {
        return;
    };
    let width = area.width.saturating_sub(4).min(108);
    let height = area.height.saturating_sub(2).min(32);
    let rect = Rect::new(
        area.x + (area.width - width) / 2,
        area.y + (area.height - height) / 2,
        width,
        height,
    );
    f.render_widget(Clear, rect);
    let frame = d
        .block(Borders::ALL, true)
        .title(" Review Test Case Import ");
    let [heading, body, footer] = Layout::vertical([
        Constraint::Length(2),
        Constraint::Min(1),
        Constraint::Length(if review.error.is_some() { 3 } else { 1 }),
    ])
    .areas(frame.inner(rect));
    f.render_widget(frame, rect);
    let target = app.ws.path_label(&review.target);
    let document = filename(&review.document);
    f.render_widget(
        Paragraph::new(vec![
            Line::from(vec![
                line_box("  File  ", d.secondary),
                Span::raw(clip(
                    &document,
                    usize::from(heading.width.saturating_sub(8)),
                )),
            ]),
            Line::from(vec![
                line_box(format!("  {} cases for  ", review.cases.len()), d.secondary),
                Span::raw(target),
            ]),
        ])
        .style(d.panel().bg(d.raised)),
        heading,
    );
    let [list, detail] = Layout::horizontal([
        Constraint::Length((body.width / 4).clamp(13, 26)),
        Constraint::Min(1),
    ])
    .areas(body);
    let sidebar = d.block(Borders::RIGHT, false);
    let items = sidebar.inner(list);
    let top = (overlay.selected + 1).saturating_sub(usize::from(items.height));
    f.render_widget(sidebar, list);
    for (index, case) in review
        .cases
        .iter()
        .enumerate()
        .skip(top)
        .take(usize::from(items.height))
    {
        let style = if index == overlay.selected {
            d.active()
        } else {
            d.panel()
        };
        let name = clip(&case.name, usize::from(items.width.saturating_sub(2)));
        let row = Rect::new(items.x, items.y + (index - top) as u16, items.width, 1);
        f.render_widget(Paragraph::new(format!(" {name}")).style(style), row);
    }
    let [tabs, contents] =
        Layout::vertical([Constraint::Length(1), Constraint::Min(1)]).areas(detail);
    let case = &review.cases[overlay.selected];
    let text = if review.expected {
        &case.expected
    } else {
        &case.input
    };
    f.render_widget(
        Paragraph::new(Line::from(vec![
            Span::styled(
                " 1 Input ",
                if review.expected {
                    d.panel()
                } else {
                    d.active()
                },
            ),
            Span::styled(
                " 2 Expected ",
                if review.expected {
                    d.active()
                } else {
                    d.panel()
                },
            ),
            line_box(
                format!("  {} lines", text.split_inclusive('\n').count()),
                d.secondary,
            ),
        ]))
        .style(d.panel().bg(d.raised)),
        tabs,
    );
    let contents = r_padding(contents);
    let text = if text.is_empty() {
        "<empty>".into()
    } else {
        clean(text)
    };
    let rows = wrapped(&text, contents.width);
    review.scroll = review
        .scroll
        .min(rows.len().saturating_sub(usize::from(contents.height)));
    let visible: Vec<_> = rows
        .iter()
        .skip(review.scroll)
        .take(usize::from(contents.height))
        .map(|row| Line::raw(row.as_str()))
        .collect();
    f.render_widget(Paragraph::new(visible).style(d.panel()), contents);
    let [error, keys] = Layout::vertical([Constraint::Min(0), Constraint::Length(1)]).areas(footer);
    if let Some(message) = &review.error {
        f.render_widget(
            Paragraph::new(message.as_str())
                .wrap(Wrap { trim: true })
                .style(d.panel().fg(d.error)),
            error,
        );
    }
    f.render_widget(
        Paragraph::new(if keys.width >= 72 {
            " Enter Import All   ↑/↓ Case   1/2 Input/Expected   PgUp/Dn   Esc Cancel"
        } else {
            " Enter Import All   ↑/↓ Case   1/2 Tabs   Esc Cancel"
        })
        .style(d.panel().bg(d.raised)),
        keys,
    );
}

fn overlay(f: &mut Frame, area: Rect, app: &App, d: &Design) {
    let p = app.overlay.as_ref().unwrap();
    let choices = app.choices();
    let (title, prompt, details, search) = match &p.dialog {
        Dialog::Palette => ("Command Palette", "Type a command", String::new(), true),
        Dialog::QuickOpen => ("Find Files", "Find a workspace file", String::new(), true),
        Dialog::MoveCases => (
            "Move Test Cases",
            "Find the destination source file",
            String::new(),
            true,
        ),
        Dialog::Buffers => ("Buffers", "Filter open buffers", String::new(), true),
        Dialog::Search => (
            "Workspace Search",
            "Search file names and contents",
            String::new(),
            true,
        ),
        Dialog::Recent => (
            "Recent Files",
            "Filter recently opened files",
            String::new(),
            true,
        ),
        Dialog::History => (
            "Local History",
            "Filter file activity and saved versions",
            String::new(),
            true,
        ),
        Dialog::RunHistory => (
            "Run History",
            "Filter by file, date, or status",
            String::new(),
            true,
        ),
        Dialog::AiPrompts => ("Quantum AI Prompts", "Find a prompt", String::new(), true),
        Dialog::AiReview(_) => unreachable!("review uses its own renderer"),
        Dialog::ImportCases { .. } => (
            "Import Test Cases from Markdown",
            "Find a Markdown file or paste its path",
            String::new(),
            true,
        ),
        Dialog::ReviewCaseImport(_) => unreachable!("case import review uses its own renderer"),
        Dialog::Settings => ("Settings", "", String::new(), false),
        Dialog::FileActions(_) => ("File Actions", "", String::new(), false),
        Dialog::New(_, dir) => (
            if *dir { "New Folder" } else { "New File" },
            "Enter a relative name",
            String::new(),
            true,
        ),
        Dialog::Rename(path) => ("Rename", "Enter a new name", filename(path), true),
        Dialog::Message(text) => ("Details", "", text.clone(), false),
        Dialog::Confirm(action) => (
            "Confirm",
            "",
            match action {
                Confirm::Quit => "Quit and discard unsaved changes?".into(),
                Confirm::Close(index) => {
                    let name = app
                        .docs
                        .get(*index)
                        .map_or_else(|| "this tab".into(), |doc| doc.name());
                    format!("Close {name} and discard unsaved changes?")
                }
                Confirm::Delete(path) => format!("Permanently delete {}?", app.ws.path_label(path)),
                Confirm::DeleteCase(id) => {
                    let name = app
                        .cases
                        .cases
                        .iter()
                        .find(|case| case.id == *id)
                        .map_or("this test case", |case| case.name.as_str());
                    format!("Remove {name}?")
                }
                Confirm::MoveCases(path) => {
                    let count = app.cases.cases.len();
                    let source = app
                        .cases
                        .path
                        .as_deref()
                        .map(|p| app.ws.path_label(p))
                        .unwrap_or_default();
                    format!("Move {count} test cases from {source} to {}?\nExisting cases at the destination will be kept.", app.ws.path_label(path))
                }
                Confirm::Restore(path, _) => format!(
                    "Load the previous version of {} into the editor?",
                    app.ws.path_label(path)
                ),
            },
            false,
        ),
    };
    let height = (choices.len() as u16 + if search { 7 } else { 5 })
        .clamp(7, 19)
        .min(area.height - 3);
    let width = 72.min(area.width - 6);
    let rect = Rect::new(
        area.x + (area.width - width) / 2,
        area.y + (area.height - height) / 2,
        width,
        height,
    );
    f.render_widget(Clear, rect);
    let block = d
        .block(Borders::ALL, true)
        .title(Span::styled(format!(" {title} "), d.active()))
        .style(Style::default().fg(d.text).bg(d.raised));
    let inner = block.inner(rect);
    f.render_widget(block, rect);
    let [query, body, footer] = Layout::vertical([
        Constraint::Length(if search { 2 } else { 0 }),
        Constraint::Min(2),
        Constraint::Length(1),
    ])
    .areas(inner);
    if search {
        let visible = clip(&p.query, query.width.saturating_sub(4) as usize);
        f.render_widget(
            Paragraph::new(Line::from(vec![
                line_box(
                    if matches!(
                        p.dialog,
                        Dialog::QuickOpen | Dialog::Buffers | Dialog::Search
                    ) {
                        d.glyph(" \u{f002} ", " > ")
                    } else {
                        " > "
                    },
                    d.accent,
                ),
                if visible.is_empty() {
                    line_box(prompt, d.muted)
                } else {
                    line_box(visible.clone(), d.text)
                },
            ]))
            .block(d.block(Borders::BOTTOM, false)),
            query,
        );
        f.set_cursor_position((
            query.x + 3 + UnicodeWidthStr::width(visible.as_str()) as u16,
            query.y,
        ));
    }
    let height = body.height as usize;
    let start = p.selected.saturating_add(1).saturating_sub(height);
    if choices.is_empty() {
        let text = if details.is_empty()
            && matches!(
                p.dialog,
                Dialog::Palette
                    | Dialog::QuickOpen
                    | Dialog::Buffers
                    | Dialog::Search
                    | Dialog::MoveCases
                    | Dialog::Recent
                    | Dialog::History
                    | Dialog::RunHistory
                    | Dialog::AiPrompts
                    | Dialog::ImportCases { .. }
            ) {
            if matches!(p.dialog, Dialog::Search) && p.query.is_empty() {
                "Type to search"
            } else if app.searching() {
                "Searching…"
            } else {
                "No results"
            }
        } else {
            details.as_str()
        };
        f.render_widget(
            Paragraph::new(text)
                .wrap(Wrap { trim: true })
                .style(Style::default().fg(d.secondary).bg(d.raised)),
            body,
        );
    }
    for (i, c) in choices.iter().enumerate().skip(start).take(height) {
        let r = Rect::new(body.x, body.y + (i - start) as u16, body.width, 1);
        let right = clip(&c.right, (body.width / 3) as usize);
        let avail = body
            .width
            .saturating_sub(UnicodeWidthStr::width(right.as_str()) as u16 + 4)
            as usize;
        let left = clip(&c.label, avail);
        let pad = body.width as usize
            - (UnicodeWidthStr::width(left.as_str()) + UnicodeWidthStr::width(right.as_str()) + 3)
                .min(body.width as usize);
        let line = Line::from(vec![
            Span::raw(format!(
                "{}{left}",
                if i == p.selected {
                    d.glyph("› ", "> ")
                } else {
                    "  "
                }
            )),
            Span::raw(" ".repeat(pad)),
            line_box(right, d.secondary),
        ]);
        f.render_widget(
            Paragraph::new(line).style(if i == p.selected {
                d.active()
            } else {
                Style::default().fg(d.text).bg(d.raised)
            }),
            r,
        );
    }
    f.render_widget(
        Paragraph::new(if matches!(p.dialog, Dialog::Confirm(_)) {
            " Enter Confirm  ·  Esc Cancel"
        } else if matches!(p.dialog, Dialog::ImportCases { .. }) {
            " Paste a file path  ·  ↑/↓ Select  ·  Enter Review  ·  Esc Close"
        } else if matches!(p.dialog, Dialog::RunHistory) {
            " ↑/↓ Select  ·  Enter Restore  ·  Esc Close"
        } else {
            " Ctrl+J/K Navigate  ·  Enter Select  ·  Esc Close"
        })
        .style(Style::default().fg(d.secondary).bg(d.panel)),
        footer,
    );
}
fn r_inset(r: Rect, left: u16) -> Rect {
    Rect::new(r.x + left, r.y, r.width.saturating_sub(left), r.height)
}
fn clip(text: &str, width: usize) -> String {
    let mut result = String::new();
    let mut current = 0;
    for glyph in text.graphemes(true) {
        let symbol = if glyph.chars().any(char::is_control) {
            "�"
        } else {
            glyph
        };
        let cells = UnicodeWidthStr::width(symbol);
        if current + cells > width {
            break;
        }
        result.push_str(symbol);
        current += cells;
    }
    result
}

fn highlight_terms(
    text: &str,
    terms: &[String],
    case_sensitive: bool,
    base: Style,
    match_style: Style,
) -> Vec<Span<'static>> {
    if terms.is_empty() || text.is_empty() {
        return vec![Span::styled(text.to_owned(), base)];
    }
    let hay = if case_sensitive {
        text.to_owned()
    } else {
        text.to_lowercase()
    };
    let mut ranges: Vec<(usize, usize)> = Vec::new();
    for term in terms {
        if term.is_empty() {
            continue;
        }
        let mut from = 0usize;
        while let Some(pos) = hay[from..].find(term.as_str()) {
            let start = from + pos;
            let end = start + term.len();
            ranges.push((start, end));
            from = end;
        }
    }
    if ranges.is_empty() {
        return vec![Span::styled(text.to_owned(), base)];
    }
    ranges.sort_by_key(|&(s, e)| (s, e));
    let mut merged: Vec<(usize, usize)> = Vec::new();
    for (s, e) in ranges {
        if let Some(last) = merged.last_mut() {
            if s <= last.1 {
                last.1 = last.1.max(e);
                continue;
            }
        }
        merged.push((s, e));
    }
    let mut spans = Vec::new();
    let mut cursor = 0usize;
    let hay_len = hay.len();
    for (s, e) in merged {
        let s = s.min(hay_len);
        let e = e.min(hay_len);
        if s > cursor && s <= text.len() && text.is_char_boundary(cursor) && text.is_char_boundary(s) {
            spans.push(Span::styled(text[cursor..s].to_owned(), base));
        }
        if e > s && e <= text.len() && text.is_char_boundary(s) && text.is_char_boundary(e) {
            spans.push(Span::styled(text[s..e].to_owned(), match_style));
        }
        cursor = e;
    }
    if cursor < text.len() && text.is_char_boundary(cursor) {
        spans.push(Span::styled(text[cursor..].to_owned(), base));
    }
    if spans.is_empty() {
        vec![Span::styled(text.to_owned(), base)]
    } else {
        spans
    }
}

fn search_overlay(f: &mut Frame, area: Rect, app: &App, d: &Design) {
    let Some(p) = app.overlay.as_ref() else {
        return;
    };
    let hits = &p.search_hits;
    let case_sensitive = search::is_smart_case_sensitive(p.query.trim());
    let terms = search::split_terms(p.query.trim(), case_sensitive);
    let width = 108.min(area.width.saturating_sub(4)).max(50);
    let height = 26.min(area.height.saturating_sub(2)).max(14);
    let rect = Rect::new(
        area.x + (area.width.saturating_sub(width)) / 2,
        area.y + (area.height.saturating_sub(height)) / 2,
        width,
        height,
    );
    f.render_widget(Clear, rect);
    let count_label = if p.query.trim().is_empty() {
        String::new()
    } else if app.searching() {
        " Searching… ".to_owned()
    } else if hits.len() == search::MAX_HITS {
        format!(" {}+ matches ", hits.len())
    } else {
        format!(" {} match{} ", hits.len(), if hits.len() == 1 { "" } else { "es" })
    };
    let block = d
        .block(Borders::ALL, true)
        .title(Span::styled(" Find in All Files ", d.active()))
        .title_bottom(Line::from(Span::styled(count_label, Style::default().fg(d.secondary))))
        .style(Style::default().fg(d.text).bg(d.raised));
    let inner = block.inner(rect);
    f.render_widget(block, rect);

    let [query_area, list_area, preview_area, footer] = Layout::vertical([
        Constraint::Length(2),
        Constraint::Min(4),
        Constraint::Length(5),
        Constraint::Length(1),
    ])
    .areas(inner);

    // Query input bar with smart-case indicator
    let case_badge = if case_sensitive { " [Aa] " } else { " [aa] " };
    let query_max = query_area.width.saturating_sub(4 + case_badge.len() as u16) as usize;
    let visible = clip(&p.query, query_max);
    let pad = query_area
        .width
        .saturating_sub(3 + UnicodeWidthStr::width(visible.as_str()) as u16 + case_badge.len() as u16)
        as usize;
    f.render_widget(
        Paragraph::new(Line::from(vec![
            line_box(d.glyph(" \u{f002} ", " > "), d.accent),
            if visible.is_empty() {
                line_box(clip("Find any line across all files & open buffers", query_max), d.muted)
            } else {
                line_box(visible.clone(), d.text)
            },
            Span::raw(" ".repeat(pad)),
            Span::styled(
                case_badge,
                Style::default().fg(if case_sensitive { d.accent } else { d.muted }),
            ),
        ]))
        .block(d.block(Borders::BOTTOM, false)),
        query_area,
    );
    f.set_cursor_position((
        query_area.x + 3 + UnicodeWidthStr::width(visible.as_str()) as u16,
        query_area.y,
    ));

    // Results list
    let list_height = list_area.height as usize;
    let start = p.selected.saturating_add(1).saturating_sub(list_height);
    if hits.is_empty() {
        let msg = if p.query.trim().is_empty() {
            "  Type words to search every line in every file (space-separated for multi-term, unsaved buffers included)."
        } else if app.searching() {
            "  Searching all files…"
        } else {
            "  No matching lines or filenames."
        };
        f.render_widget(
            Paragraph::new(msg)
                .wrap(Wrap { trim: true })
                .style(Style::default().fg(d.secondary).bg(d.raised)),
            list_area,
        );
    } else {
        for (i, hit) in hits.iter().enumerate().skip(start).take(list_height) {
            let r = Rect::new(list_area.x, list_area.y + (i - start) as u16, list_area.width, 1);
            let selected = i == p.selected;
            let row_bg = if selected { d.selection } else { d.raised };
            let loc = match hit.row {
                Some(row) => format!("{}:{}", hit.label, row + 1),
                None => format!("{}  (file)", hit.label),
            };
            let loc_cap = (list_area.width as usize / 2).clamp(18, 42);
            let loc_clipped = clip(&loc, loc_cap);
            let loc_w = UnicodeWidthStr::width(loc_clipped.as_str());
            let mut spans = vec![
                Span::styled(
                    if selected { d.glyph("› ", "> ") } else { "  " },
                    Style::default().fg(d.accent).bg(row_bg),
                ),
                Span::styled(
                    loc_clipped,
                    Style::default()
                        .fg(if selected { d.text } else { d.accent })
                        .bg(row_bg)
                        .add_modifier(if selected { Modifier::BOLD } else { Modifier::empty() }),
                ),
            ];
            if hit.row.is_some() {
                let snippet_max = list_area.width.saturating_sub(loc_w as u16 + 5) as usize;
                let snippet = clip(hit.line_text.trim(), snippet_max);
                let base = Style::default()
                    .fg(if selected { d.text } else { d.secondary })
                    .bg(row_bg);
                let hi = Style::default()
                    .fg(d.on_accent)
                    .bg(d.accent)
                    .add_modifier(Modifier::BOLD);
                spans.push(Span::styled("  ", base));
                spans.extend(highlight_terms(&snippet, &terms, case_sensitive, base, hi));
            }
            f.render_widget(Paragraph::new(Line::from(spans)).style(Style::default().bg(row_bg)), r);
        }
    }

    // Surrounding line context preview for the selected hit
    let preview_block = d
        .block(Borders::TOP, false)
        .title(Span::styled(" Preview ", Style::default().fg(d.secondary)));
    let preview_inner = preview_block.inner(preview_area);
    f.render_widget(preview_block, preview_area);
    if let Some(hit) = hits.get(p.selected) {
        if let Some(row) = hit.row {
            let max_w = preview_inner.width.saturating_sub(8) as usize;
            let muted = Style::default().fg(d.muted).bg(d.raised);
            let active_base = Style::default().fg(d.text).bg(d.selection);
            let active_hi = Style::default()
                .fg(d.on_accent)
                .bg(d.accent)
                .add_modifier(Modifier::BOLD);
            let mut lines = Vec::new();
            if row > 0 {
                lines.push(Line::from(vec![
                    Span::styled(format!("{:>5} │ ", row), muted),
                    Span::styled(clip(&hit.context_before, max_w), muted),
                ]));
            }
            let mut match_line = vec![Span::styled(
                format!("{:>5} │ ", row + 1),
                Style::default().fg(d.accent).bg(d.selection).add_modifier(Modifier::BOLD),
            )];
            let clipped_main = clip(&hit.line_text, max_w);
            match_line.extend(highlight_terms(&clipped_main, &terms, case_sensitive, active_base, active_hi));
            lines.push(Line::from(match_line));
            if !hit.context_after.is_empty() {
                lines.push(Line::from(vec![
                    Span::styled(format!("{:>5} │ ", row + 2), muted),
                    Span::styled(clip(&hit.context_after, max_w), muted),
                ]));
            }
            f.render_widget(Paragraph::new(lines).style(Style::default().bg(d.raised)), preview_inner);
        } else {
            f.render_widget(
                Paragraph::new(format!("  {}  (filename match)", hit.label))
                    .style(Style::default().fg(d.secondary).bg(d.raised)),
                preview_inner,
            );
        }
    }

    f.render_widget(
        Paragraph::new(" ↑/↓ or Ctrl+J/K Move  ·  Enter Jump to line:col  ·  Esc Close")
            .style(Style::default().fg(d.secondary).bg(d.panel)),
        footer,
    );
}
fn wrapped(text: &str, width: u16) -> Vec<String> {
    let width = width.max(1) as usize;
    let mut rows = vec![];
    for line in text.split('\n') {
        let mut s = String::new();
        let mut col = 0;
        for glyph in line.graphemes(true) {
            let n = glyph_width(glyph, col);
            if col + n > width && !s.is_empty() {
                rows.push(std::mem::take(&mut s));
                col = 0;
            }
            if glyph == "\t" {
                let n = TAB_SIZE - col % TAB_SIZE;
                s.push_str(&" ".repeat(n));
                col += n;
            } else {
                s.push_str(glyph);
                col += n;
            }
        }
        rows.push(s);
    }
    rows
}
