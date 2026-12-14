use base64::{engine::general_purpose::STANDARD, Engine as _};
use crossterm::{
    cursor::{MoveTo, RestorePosition, SavePosition},
    queue,
};
use ratatui::layout::Rect;
use std::io::{self, Write};

pub const COLUMNS: u16 = 5;
pub const ROWS: u16 = 2;
const PNG: &[u8] = include_bytes!("../../assets/icon.png");

pub struct Logo {
    id: u32,
    image: String,
    screen: Option<Rect>,
}

impl Logo {
    pub fn new() -> Self {
        Self {
            id: 0x5100_0000 + std::process::id(),
            image: STANDARD.encode(PNG),
            screen: None,
        }
    }

    pub fn render(&mut self, area: Rect) -> io::Result<()> {
        let screen = (area.width >= 60 && area.height >= 18).then_some(area);
        if screen == self.screen {
            return Ok(());
        }
        self.clear()?;
        if let Some(screen) = screen {
            self.screen = Some(screen);
            self.place(screen, &mut io::stdout().lock())?;
        }
        Ok(())
    }

    fn place(&self, screen: Rect, output: &mut impl Write) -> io::Result<()> {
        queue!(output, SavePosition, MoveTo(screen.x + 1, screen.y))?;
        let mut chunks = self.image.as_bytes().chunks(4096).peekable();
        let mut first = true;
        // Kitty accepts the original PNG in chunks and fits it to the logo cells.
        while let Some(chunk) = chunks.next() {
            let more = u8::from(chunks.peek().is_some());
            if first {
                write!(
                    output,
                    "\x1b_Ga=T,f=100,q=2,i={},c={COLUMNS},r={ROWS},C=1,m={more};",
                    self.id
                )?;
                first = false;
            } else {
                write!(output, "\x1b_Gm={more};")?;
            }
            output.write_all(chunk)?;
            output.write_all(b"\x1b\\")?;
        }
        queue!(output, RestorePosition)?;
        output.flush()
    }

    pub fn clear(&mut self) -> io::Result<()> {
        if self.screen.take().is_some() {
            let mut output = io::stdout().lock();
            write!(output, "\x1b_Ga=d,d=I,q=2,i={};\x1b\\", self.id)?;
            output.flush()?;
        }
        Ok(())
    }
}

impl Drop for Logo {
    fn drop(&mut self) {
        let _ = self.clear();
    }
}
