#!/usr/bin/env bash
# Install only the native TUI and its per-user desktop entry.
set -euo pipefail
here=$(cd -- "$(dirname -- "$0")" && pwd)
repo=$(dirname -- "$here")
bin="$HOME/.local/bin"
apps="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
cargo build --locked --release --manifest-path "$here/Cargo.toml"
install -d "$bin" "$apps"
install -m755 "$here/target/release/quantumide-tui" "$bin/quantumide.new"
mv -f "$bin/quantumide.new" "$bin/quantumide"
cat > "$apps/quantumide-tui.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=QuantumIDE TUI
Comment=Terminal IDE for local workspaces
Exec=kitty --class quantumide-tui --title "QuantumIDE TUI" -e "$bin/quantumide" "$repo"
Icon=$repo/assets/icon.png
Terminal=false
Categories=Development;IDE;
Keywords=Code;Editor;Terminal;Quantum;
DESKTOP
if command -v update-desktop-database >/dev/null; then update-desktop-database "$apps"; fi
printf 'Installed %s and the QuantumIDE TUI desktop entry.\n' "$bin/quantumide"
