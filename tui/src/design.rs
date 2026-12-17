use ratatui::style::{Color, Modifier, Style};
use ratatui::widgets::{Block, BorderType, Borders};
use serde::Deserialize;
use std::{
    env, fs, io,
    path::{Path, PathBuf},
};

const ASCII_BORDER: ratatui::symbols::border::Set = ratatui::symbols::border::Set {
    top_left: "+",
    top_right: "+",
    bottom_left: "+",
    bottom_right: "+",
    vertical_left: "|",
    vertical_right: "|",
    horizontal_top: "-",
    horizontal_bottom: "-",
};

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(try_from = "String")]
struct Rgb([u8; 3]);

impl TryFrom<String> for Rgb {
    type Error = &'static str;

    fn try_from(value: String) -> Result<Self, Self::Error> {
        let hex = value
            .strip_prefix('#')
            .filter(|s| s.len() == 6 && s.bytes().all(|b| b.is_ascii_hexdigit()))
            .ok_or("expected a six-digit hex color")?;
        let rgb = u32::from_str_radix(hex, 16).map_err(|_| "invalid hex color")?;
        Ok(Self([((rgb >> 16) as u8), ((rgb >> 8) as u8), rgb as u8]))
    }
}

impl Rgb {
    fn mix(self, other: Self, weight: u16) -> Self {
        Self(std::array::from_fn(|i| {
            let base = u16::from(self.0[i]);
            let tint = u16::from(other.0[i]);
            ((base * (100 - weight) + tint * weight + 50) / 100) as u8
        }))
    }

    fn terminal(self, truecolor: bool) -> Color {
        let [r, g, b] = self.0;
        if truecolor {
            return Color::Rgb(r, g, b);
        }
        // Use the fixed xterm cube and grays instead of the terminal's 16 configurable colors.
        let levels: [u8; 6] = [0, 95, 135, 175, 215, 255];
        let nearest = |value: u8| {
            levels
                .iter()
                .enumerate()
                .min_by_key(|(_, level)| level.abs_diff(value))
                .unwrap()
                .0 as u8
        };
        let cube = [nearest(r), nearest(g), nearest(b)];
        let average = (u16::from(r) + u16::from(g) + u16::from(b)) / 3;
        let gray = (0u16..24)
            .min_by_key(|i| (8 + i * 10).abs_diff(average))
            .unwrap();
        let distance = |candidate: [u8; 3]| {
            self.0
                .into_iter()
                .zip(candidate)
                .map(|(a, b)| i32::from(a.abs_diff(b)).pow(2))
                .sum::<i32>()
        };
        if distance([8 + gray as u8 * 10; 3]) < distance(cube.map(|i| levels[i as usize])) {
            Color::Indexed(232 + gray as u8)
        } else {
            Color::Indexed(16 + cube[0] * 36 + cube[1] * 6 + cube[2])
        }
    }
}

#[derive(Deserialize)]
pub struct DmonTheme {
    colors: DmonColors,
}

#[derive(Deserialize)]
struct DmonColors {
    bg0: Rgb,
    bg1: Rgb,
    elevated: Rgb,
    border: Rgb,
    fg: Rgb,
    fg2: Rgb,
    fg3: Rgb,
    accent: Rgb,
    on_accent: Rgb,
    info: Rgb,
    error: Rgb,
    success: Rgb,
    warning: Rgb,
}

impl DmonTheme {
    pub fn path() -> Option<PathBuf> {
        let config = env::var_os("XDG_CONFIG_HOME")
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
            .or_else(|| env::var_os("HOME").map(|home| PathBuf::from(home).join(".config")))?;
        Some(config.join("dmon/theme/tokens.json"))
    }

    pub fn refresh(path: &Path, current: &mut Option<Self>) {
        match fs::read(path) {
            Ok(data) => {
                if let Ok(theme) = serde_json::from_slice(&data) {
                    *current = Some(theme);
                }
            }
            Err(error) if error.kind() == io::ErrorKind::NotFound => *current = None,
            Err(_) => {}
        }
    }
}

pub struct Design {
    pub bg: Color,
    pub panel: Color,
    pub raised: Color,
    pub border: Color,
    pub text: Color,
    pub secondary: Color,
    pub muted: Color,
    pub accent: Color,
    pub on_accent: Color,
    pub string: Color,
    pub selection: Color,
    pub current_line: Color,
    pub error: Color,
    pub error_line: Color,
    pub success: Color,
    pub warning: Color,
    pub ascii: bool,
}
impl Design {
    #[cfg(test)]
    pub fn new(ascii: bool) -> Self {
        Self::with_dmon(ascii, None)
    }

    pub fn with_dmon(ascii: bool, theme: Option<&DmonTheme>) -> Self {
        let term = std::env::var("TERM").unwrap_or_default();
        let color = std::env::var("COLORTERM").unwrap_or_default();
        let rgb = color.contains("truecolor")
            || color.contains("24bit")
            || term.contains("kitty")
            || term.contains("direct")
            || term.contains("ghostty");
        let indexed = term.contains("256color");
        let ascii = ascii || term == "dumb";
        if let Some(theme) = theme.filter(|_| rgb || indexed) {
            return Self::dmon(&theme.colors, rgb, ascii);
        }
        let token = |hex: u32, n, ansi| {
            if rgb {
                Color::Rgb((hex >> 16) as u8, (hex >> 8) as u8, hex as u8)
            } else if indexed {
                Color::Indexed(n)
            } else {
                ansi
            }
        };
        Self {
            bg: token(0x080A0D, 232, Color::Black),
            panel: token(0x101318, 233, Color::Black),
            raised: token(0x171C23, 234, Color::DarkGray),
            border: token(0x303844, 237, Color::DarkGray),
            text: token(0xE5E7EB, 254, Color::White),
            secondary: token(0x9CA3AF, 248, Color::Gray),
            muted: token(0x6B7280, 243, Color::Gray),
            accent: token(0x1683FF, 33, Color::LightBlue),
            on_accent: token(0x080A0D, 232, Color::Black),
            string: token(0x9CA3AF, 248, Color::Gray),
            selection: token(0x10263D, 235, Color::Blue),
            current_line: token(0x101F30, 234, Color::DarkGray),
            error: token(0xEF4444, 203, Color::LightRed),
            error_line: token(0x331820, 52, Color::Black),
            success: token(0x6DD9A1, 114, Color::LightGreen),
            warning: token(0xF59E0B, 214, Color::LightYellow),
            ascii,
        }
    }

    fn dmon(c: &DmonColors, truecolor: bool, ascii: bool) -> Self {
        let token = |color: Rgb| color.terminal(truecolor);
        Self {
            bg: token(c.bg0),
            panel: token(c.bg1),
            raised: token(c.elevated),
            border: token(c.border),
            text: token(c.fg),
            secondary: token(c.fg2),
            muted: token(c.fg3),
            accent: token(c.accent),
            on_accent: token(c.on_accent),
            string: token(c.info),
            selection: token(c.bg1.mix(c.accent, 18)),
            current_line: token(c.bg0.mix(c.accent, 9)),
            error: token(c.error),
            error_line: token(c.bg0.mix(c.error, 16)),
            success: token(c.success),
            warning: token(c.warning),
            ascii,
        }
    }
    pub fn base(&self) -> Style {
        Style::default().fg(self.text).bg(self.bg)
    }
    pub fn panel(&self) -> Style {
        Style::default().fg(self.text).bg(self.panel)
    }
    pub fn active(&self) -> Style {
        Style::default()
            .fg(self.accent)
            .bg(self.selection)
            .add_modifier(Modifier::BOLD)
    }
    pub fn block(&self, borders: Borders, focused: bool) -> Block<'static> {
        Block::default()
            .borders(borders)
            .border_type(if self.ascii {
                BorderType::Plain
            } else {
                BorderType::Rounded
            })
            .border_set(if self.ascii {
                ASCII_BORDER
            } else {
                ratatui::symbols::border::ROUNDED
            })
            .border_style(Style::default().fg(if focused { self.accent } else { self.border }))
            .style(self.panel())
    }
    pub fn glyph<'a>(&self, unicode: &'a str, ascii: &'a str) -> &'a str {
        if self.ascii {
            ascii
        } else {
            unicode
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const FROST: &str = r##"{ "colors": {
        "bg0": "#ECECEC", "bg1": "#F5F5F5", "elevated": "#E0E0E0",
        "border": "#B8B8B8", "fg": "#141414", "fg2": "#2E2E2E", "fg3": "#4A4A4A",
        "accent": "#1A1A1A", "on_accent": "#F5F5F5", "info": "#3A3A3A",
        "error": "#B01F1F", "success": "#2E2E2E", "warning": "#4A4A4A"
    } }"##;

    #[test]
    fn dmon_palette_maps_surfaces_and_readable_accent_text() {
        let theme: DmonTheme = serde_json::from_str(FROST).unwrap();
        let palette = Design::dmon(&theme.colors, true, true);
        assert_eq!(palette.bg, Color::Rgb(236, 236, 236));
        assert_eq!(palette.panel, Color::Rgb(245, 245, 245));
        assert_eq!(palette.accent, Color::Rgb(26, 26, 26));
        assert_eq!(palette.on_accent, Color::Rgb(245, 245, 245));
        assert_eq!(palette.error, Color::Rgb(176, 31, 31));
        assert_ne!(palette.selection, palette.panel);
        assert!(palette.ascii);
        let indexed = Design::dmon(&theme.colors, false, false);
        assert_eq!(indexed.bg, Color::Indexed(255));
        assert_eq!(indexed.accent, Color::Indexed(234));
    }

    #[test]
    fn refresh_updates_the_palette_and_keeps_it_during_invalid_writes() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("tokens.json");
        let mut current = None;
        fs::write(&file, FROST).unwrap();
        DmonTheme::refresh(&file, &mut current);
        fs::write(&file, "{").unwrap();
        DmonTheme::refresh(&file, &mut current);
        assert_eq!(current.as_ref().unwrap().colors.accent, Rgb([26; 3]));
        fs::write(&file, FROST.replace("#1A1A1A", "#5EF0B4")).unwrap();
        DmonTheme::refresh(&file, &mut current);
        assert_eq!(current.as_ref().unwrap().colors.accent, Rgb([94, 240, 180]));
        fs::remove_file(&file).unwrap();
        DmonTheme::refresh(&file, &mut current);
        assert!(current.is_none());
    }
}
