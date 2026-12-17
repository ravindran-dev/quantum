# QuantumIDE TUI

Install the standalone TUI on x86-64 or ARM64 Linux:

```sh
curl -fsSL https://raw.githubusercontent.com/ravindran-dev/quantum/main/tui/install.sh | sh
```

The installer sets up missing C++, Python 3, and Java development tools on systems with APT, DNF, pacman, Zypper, or apk. Installing system packages may require your administrator password.

Open **QuantumIDE TUI** from the app menu, or right-click a source file and choose **Open With → QuantumIDE TUI**. The installer sets up a dedicated Kitty profile for QuantumIDE's dark theme and image logo. It uses your desktop's terminal when Kitty is unavailable.

From a terminal, run `~/.local/bin/quantumide ~/workspace` to open a folder or pass a filename to open it directly. Use `quantumide` if `~/.local/bin` is on your `PATH`.

The native Linux terminal client works on a local directory. It remembers open tabs, the active file, and cursor positions for each workspace. It saves opens, file versions, runs, and test suite results as they happen in `$XDG_STATE_HOME/quantumide-tui` (default `~/.local/state/quantumide-tui`). Local History (**Alt+4**) lists file activity and test suite summaries from all sessions in the current workspace. Each save records the previous version. Select a version in Local History to load it into an editor buffer, then review it and save it to disk with **Ctrl+S**.

### Install from source with a desktop launcher

```sh
./tui/install-dmon.sh
quantumide ~/workspace
quantumide ~/workspace/main.cpp
```

The installer creates a **QuantumIDE TUI** entry for Dmon Hub and app launchers. It opens Kitty in the Quantum repository. The original QuantumIDE logo appears in the header in a direct Kitty session, including workspaces with **ASCII glyphs** enabled. Other terminals use the text badge. Pass `--ascii` to use the text badge and ASCII glyphs for a launch.

QuantumIDE follows Dmon's active palette on true-color and 256-color terminals. Changes made in Dmon appear in open editors without a restart. On systems without a Dmon palette, and on basic ANSI terminals, the TUI uses its built-in colors.

### Shortcuts

| Keys | Action |
| --- | --- |
| F1 or Ctrl+Shift+P | Command palette |
| Ctrl+P / Ctrl+F | Quick Open / workspace search |
| Tab / Shift+Tab | Move focus between panels |
| Alt+1…6 | Open a navigation item |
| i / v / Escape | Insert / Visual / Normal mode |
| Tap Ctrl / Alt+/ | Accept / cycle an inline completion in Insert mode |
| h j k l or arrows | Move cursor |
| Ctrl+S / Ctrl+W | Save / close current tab |
| F3 / Shift+F3 | Next / previous tab |
| Ctrl+N | Create a file in the current folder |
| F2 / F9 | File actions / refresh workspace tree |
| F4 / F7 | Toggle console / switch between output and diagnostics |
| F5 / F6 | Run again using current STDIN / stop |
| F10 | Open or focus Test Cases, then close the focused panel |
| F8 | Open or focus Quantum AI, or close it when focused |
| Alt+I | Import test cases from Markdown while Quantum AI is focused |
| Enter / Shift+Enter | Send a chat message / insert a newline (Alt+Enter also works) |
| Arrows / Shift+Arrows | Move the caret / select text in the chat prompt or STDIN |
| Ctrl+A / Ctrl+X | Select all / cut the selection in the chat prompt or STDIN |
| Alt+E / Ctrl+T | Cycle Auto, Edit & Save, and Ask / choose a prompt template |
| Ctrl+R | View the latest saved AI diff |
| PgUp / PgDn | Scroll the chat or edit review |
| Ctrl+C / Ctrl+V | Copy selection, line or focused output / paste |
| Ctrl+Y | Redo in the editor, copy console text or the latest AI reply |
| Space f f / f g / f b | Find files / live grep / open buffers |
| Space e / w / c r | Toggle tree / save / compile and run |
| Space n | Edit the saved file in Neovim, using your normal config |
| Ctrl+H/J/K/L | Navigate between panels in Normal mode |
| Ctrl+J/K in a picker | Move selection |
| Ctrl+Q | Quit |

The built-in editor uses absolute line numbers, a reserved gutter, cursor-line highlighting and scroll margins based on the local Neovim setup. **Space n** hands the current file and cursor position to `nvim` in the same terminal. Save the QuantumIDE buffer first. When Neovim exits, QuantumIDE reloads any saved change and keeps the previous version in Local History.

New C++, Java, and Python source files start with a runnable “Hello, world!” program. Use a valid Java class name for the filename, for example `Greeter.java`. Headers and other file types start empty.

In Insert mode, brackets, quotes, and backticks close automatically. Type the closer to move past it, or press Backspace inside an empty pair to remove both characters. Enter keeps the current indentation and adds four spaces inside blocks and bracket pairs.

After two identifier characters, QuantumIDE suggests names from open buffers and common built-ins for C++, Python, Java, JavaScript, and Rust. Keep typing to refine or dismiss the suggestion. Tap **Ctrl** in Kitty to accept it, or use **Ctrl+Space** in other terminals. Tab still indents in Insert mode.

The runner uses Linux `g++` (or `CXX`), Python 3, Java JDK, and Node.js 22.15 or later. It executes the current buffer with the workspace as its working directory. This is a local IDE runner with your user permissions. Run code you trust. STDIN is submitted as a complete input buffer when execution begins. Output is streamed and cancellation stops the process group.

QuantumIDE checks the active C++, Python, Java, or JavaScript buffer after a short pause in typing, including unsaved changes. Error lines have a red highlight and a `!` in the gutter. Runs and test cases also mark errors that report a location in the source file. Press **F7** to see the diagnostic text for a run.

Open **Run History** with **F11** to find past **F5** runs from any session in the workspace. Select an entry and press **Enter** to restore the submitted STDIN, displayed STDOUT, diagnostics, and exit status to the console. Use **F7** to switch to the restored diagnostics. Runs saved by older versions show their status and elapsed time.

Open **Test Cases** with **F10** and press **n** to add a named case. Tab through the name, multiline STDIN, and multiline expected output. **Ctrl+S** saves the case and its source-file assignment in local IDE state across launches. The Source bar shows the active file and follows tab changes after any current run finishes. Use **e** to edit, **d** to duplicate, and **x** to remove a case.

Press **m** to move all cases from the displayed source to another runnable file in the workspace. Search for the destination, then press **Enter** to select it and **Enter** again to confirm. The cases are added to any existing cases at the destination, and the destination opens automatically.

Press **a** to run all cases, **r** to run the selected case, or **f** to rerun failures after a fix. Each run uses the current editor buffer, compiles C++ or Java once, and runs up to four cases in parallel with separate working directories and a five-second timeout each. **F6** stops the suite. The input is on the left and the verdict and first mismatch are on the right. Press **2** to scroll the input with **PgUp/PgDn**, or use **1**, **3**, **4**, and **5** to switch the right pane between the result, expected output, actual output, and diagnostics. **Esc** returns focus to the editor.

The default comparison normalizes CRLF, ignores spaces and tabs at line ends, and allows one final newline. Internal spaces and blank lines still count. Press **Alt+M** while editing a case for exact comparison. Standard output exceeding 256 KiB receives an Output Limit verdict.

Open the program that should receive the cases. In **Quantum AI**, choose **Import Test Cases** or press **Alt+I**, then select a Markdown file or paste its path. The picker lists Markdown files from the workspace and Downloads. Review the input and expected output with **1** and **2**. **Enter** imports every parsed case, appends it to the active program's saved cases, and opens the F10 panel. Parsing runs locally and works without an AI API key.

For plain files, alternate input and output blocks and separate each block with an empty line. For example, this imports two cases:

~~~text
4
1 2 0 -1

3

1
0

0
~~~

For payloads with blank lines, use `Input` and `Output` headings with fenced blocks. The importer preserves all content inside each fence, including indentation, blank lines, trailing spaces, and line endings. Optional `Test Case` headings can name cases. A missing output or unclosed fence prevents the entire import and reports the line to fix.

Quantum AI attaches the active editor buffer and includes recent chat turns about that file. Auto is the default mode and saves valid edits when you ask for a change to the active file. Use Edit & Save to request an edit explicitly, or Ask for a read-only reply. Saved edits update the editor buffer. Press **Ctrl+R** to view the latest saved diff. Use **u**, then **Ctrl+S**, to undo and save the reversal, or open the previous version in Local History. QuantumIDE checks the buffer and the on-disk file before saving.

Set `GEMINI_API_KEY` and optionally `GEMINI_MODEL` in the Quantum repository’s root `.env` to use Gemini streaming from Dmon. Environment variables take precedence. Setting `QUANTUM_BACKEND_URL` selects the existing Quantum `/api/ai/chat` endpoint, which returns each reply in one response. `QUANTUM_ID_TOKEN` optionally forwards an existing Firebase token. The conversation stays in memory for the current session. Workspace files and local history stay on this machine.
