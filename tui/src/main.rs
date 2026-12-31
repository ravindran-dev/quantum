mod ai;
mod app;
mod boilerplate;
mod case_import;
mod completion;
mod complexity;
mod design;
mod diagnostics;
mod editor;
mod history;
mod jobs;
mod logo;
mod search;
mod test_cases;
mod text_input;
mod ui;
mod workspace;

use app::App;
use crossterm::{
    cursor::{SetCursorStyle, Show},
    event::{
        self, DisableBracketedPaste, DisableFocusChange, DisableMouseCapture, EnableBracketedPaste,
        EnableFocusChange, EnableMouseCapture, Event, KeyboardEnhancementFlags,
        PopKeyboardEnhancementFlags, PushKeyboardEnhancementFlags,
    },
    execute,
    terminal::{self, EnterAlternateScreen, LeaveAlternateScreen},
};
use ratatui::{backend::CrosstermBackend, Terminal};
use std::{
    env,
    io::{self, IsTerminal},
    path::PathBuf,
    process::Command,
    time::{Duration, Instant},
};

struct TerminalGuard;
impl Drop for TerminalGuard {
    fn drop(&mut self) {
        let _ = execute!(
            io::stdout(),
            Show,
            SetCursorStyle::DefaultUserShape,
            DisableMouseCapture,
            DisableBracketedPaste,
            LeaveAlternateScreen
        );
        let _ = terminal::disable_raw_mode();
    }
}

#[derive(Default)]
struct KittyKeys {
    enabled: bool,
    modifier_events: bool,
}
impl KittyKeys {
    fn enable(&mut self) -> io::Result<()> {
        if env::var_os("KITTY_WINDOW_ID").is_some()
            && env::var("TERM").is_ok_and(|term| term == "xterm-kitty")
        {
            execute!(
                io::stdout(),
                PushKeyboardEnhancementFlags(KeyboardEnhancementFlags::DISAMBIGUATE_ESCAPE_CODES),
                EnableFocusChange
            )?;
            self.enabled = true;
        }
        Ok(())
    }

    fn report_modifiers(&mut self, enabled: bool) -> io::Result<()> {
        if !self.enabled || self.modifier_events == enabled {
            return Ok(());
        }
        if enabled {
            use KeyboardEnhancementFlags as Flags;
            execute!(
                io::stdout(),
                PushKeyboardEnhancementFlags(
                    Flags::DISAMBIGUATE_ESCAPE_CODES
                        | Flags::REPORT_EVENT_TYPES
                        | Flags::REPORT_ALTERNATE_KEYS
                        | Flags::REPORT_ALL_KEYS_AS_ESCAPE_CODES,
                )
            )?;
        } else {
            execute!(io::stdout(), PopKeyboardEnhancementFlags)?;
        }
        self.modifier_events = enabled;
        Ok(())
    }

    fn disable(&mut self) -> io::Result<()> {
        self.report_modifiers(false)?;
        if self.enabled {
            execute!(
                io::stdout(),
                DisableFocusChange,
                PopKeyboardEnhancementFlags
            )?;
            self.enabled = false;
        }
        Ok(())
    }
}
impl Drop for KittyKeys {
    fn drop(&mut self) {
        let _ = self.disable();
    }
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = env::args_os().skip(1);
    let mut target = None;
    let mut ascii_requested = false;
    for arg in &mut args {
        if arg == "--help" || arg == "-h" {
            println!("QuantumIDE TUI\nUsage: quantumide [--ascii] [directory-or-file]\nF1 opens the command palette. Ctrl+Q quits.");
            return Ok(());
        }
        if arg == "--ascii" {
            ascii_requested = true;
        } else if target.replace(PathBuf::from(arg)).is_some() {
            return Err("Specify one workspace directory or source file".into());
        }
    }
    let target = target.unwrap_or(env::current_dir()?).canonicalize()?;
    if !io::stdin().is_terminal() || !io::stdout().is_terminal() {
        return Err("QuantumIDE needs an interactive terminal".into());
    }
    let root = if target.is_dir() {
        target.clone()
    } else {
        target
            .parent()
            .ok_or("Missing workspace directory")?
            .to_owned()
    };
    let mut app = App::new(workspace::Workspace::new(root)?);
    let theme_path = design::DmonTheme::path();
    if let Some(path) = &theme_path {
        design::DmonTheme::refresh(path, &mut app.dmon_theme);
    }
    if ascii_requested {
        app.ws.state.ascii = true;
    }
    let restored = app.restore_session();
    if target.is_file() {
        app.open(&target);
    } else if !restored {
        let file = app
            .ws
            .state
            .recent
            .iter()
            .find(|p| p.is_file())
            .or_else(|| {
                app.ws
                    .entries
                    .iter()
                    .filter(|e| !e.dir)
                    .map(|e| &e.path)
                    .find(|p| {
                        matches!(
                            editor::Language::of(p),
                            editor::Language::Cpp
                                | editor::Language::Python
                                | editor::Language::Java
                                | editor::Language::JavaScript
                                | editor::Language::Rust
                        )
                    })
            })
            .cloned();
        if let Some(path) = file {
            app.open(&path);
        }
    }
    terminal::enable_raw_mode()?;
    let guard = TerminalGuard;
    let previous_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let _ = execute!(
            io::stdout(),
            Show,
            DisableMouseCapture,
            DisableBracketedPaste,
            LeaveAlternateScreen
        );
        let _ = terminal::disable_raw_mode();
        previous_hook(info);
    }));
    execute!(io::stdout(), EnterAlternateScreen, EnableBracketedPaste)?;
    let mut kitty_keys = KittyKeys::default();
    kitty_keys.enable()?;
    app.ctrl_tap_supported = kitty_keys.enabled;
    let mut logo = (kitty_keys.enabled
        && !ascii_requested
        && env::var_os("TMUX").is_none()
        && env::var_os("STY").is_none())
    .then(logo::Logo::new);
    app.logo_image = logo.is_some();
    let mut screen = Terminal::new(CrosstermBackend::new(io::stdout()))?;
    let mut mouse = false;
    let mut beam = false;
    let mut session_checked = Instant::now();
    while !app.exit {
        if let Some((path, position)) = app.neovim.take() {
            if let Some(logo) = &mut logo {
                logo.clear()?;
            }
            kitty_keys.disable()?;
            execute!(
                io::stdout(),
                Show,
                SetCursorStyle::DefaultUserShape,
                DisableMouseCapture,
                DisableBracketedPaste,
                LeaveAlternateScreen
            )?;
            terminal::disable_raw_mode()?;
            let status = Command::new("nvim")
                .current_dir(&app.ws.root)
                .arg("-c")
                .arg(format!(
                    "call cursor({}, {})",
                    position.row + 1,
                    position.byte + 1
                ))
                .arg("--")
                .arg(&path)
                .status();
            terminal::enable_raw_mode()?;
            execute!(io::stdout(), EnterAlternateScreen, EnableBracketedPaste)?;
            kitty_keys.enable()?;
            screen.clear()?;
            mouse = false;
            beam = false;
            app.return_from_neovim(&path, status);
        }
        if app.ws.state.mouse != mouse {
            mouse = app.ws.state.mouse;
            if mouse {
                execute!(io::stdout(), EnableMouseCapture)?;
            } else {
                execute!(io::stdout(), DisableMouseCapture)?;
            }
        }
        app.tick();
        if session_checked.elapsed() >= Duration::from_secs(1) {
            session_checked = Instant::now();
            if let Some(path) = &theme_path {
                design::DmonTheme::refresh(path, &mut app.dmon_theme);
            }
            if let Err(error) = app.checkpoint_session() {
                app.tell(
                    format!("Could not save the workspace session. {error}"),
                    true,
                );
            }
        }
        let insert_cursor = (app.cases.editor.is_some()
            || matches!(app.focus, app::Focus::Ai | app::Focus::Input)
            || app.focus == app::Focus::Editor && app.mode == app::Mode::Insert)
            && app.overlay.is_none();
        if insert_cursor != beam {
            beam = insert_cursor;
            execute!(
                io::stdout(),
                if beam {
                    SetCursorStyle::SteadyBar
                } else {
                    SetCursorStyle::DefaultUserShape
                }
            )?;
        }
        kitty_keys.report_modifiers(app.completion_preview().is_some())?;
        let frame = screen.draw(|frame| ui::render(frame, &mut app))?;
        if let Some(logo) = &mut logo {
            logo.render(frame.area)?;
        }
        if event::poll(Duration::from_millis(80))? {
            match event::read()? {
                Event::Key(k) => app.key(k),
                Event::FocusLost => app.cancel_ctrl_tap(),
                Event::Mouse(e) => app.mouse(e),
                Event::Paste(text) => app.paste(&text),
                _ => {}
            }
        }
    }
    let saved = app.checkpoint_session().and_then(|_| app.ws.persist());
    drop(logo);
    kitty_keys.disable()?;
    drop(guard);
    saved?;
    Ok(())
}

#[cfg(test)]
mod tests;
