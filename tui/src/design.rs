use ratatui::style::{Color, Modifier, Style};
use ratatui::widgets::{Block, BorderType, Borders};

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

pub struct Design {
    pub bg: Color,
    pub panel: Color,
    pub raised: Color,
    pub border: Color,
    pub text: Color,
    pub secondary: Color,
    pub muted: Color,
    pub blue: Color,
    pub selection: Color,
    pub current_line: Color,
    pub error: Color,
    pub error_line: Color,
    pub success: Color,
    pub warning: Color,
    pub ascii: bool,
}
impl Design {
    pub fn new(ascii: bool) -> Self {
        let term = std::env::var("TERM").unwrap_or_default();
        let color = std::env::var("COLORTERM").unwrap_or_default();
        let rgb = color.contains("truecolor")
            || color.contains("24bit")
            || term.contains("kitty")
            || term.contains("direct")
            || term.contains("ghostty");
        let indexed = term.contains("256color");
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
            blue: token(0x1683FF, 33, Color::LightBlue),
            selection: token(0x10263D, 235, Color::Blue),
            current_line: token(0x101F30, 234, Color::DarkGray),
            error: token(0xEF4444, 203, Color::LightRed),
            error_line: token(0x331820, 52, Color::Black),
            success: token(0x6DD9A1, 114, Color::LightGreen),
            warning: token(0xF59E0B, 214, Color::LightYellow),
            ascii: ascii || term == "dumb",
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
            .fg(self.blue)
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
            .border_style(Style::default().fg(if focused { self.blue } else { self.border }))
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
