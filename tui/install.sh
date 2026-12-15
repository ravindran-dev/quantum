#!/bin/sh
set -eu

release=tui-v0.1.0
base="https://github.com/ravindran-dev/quantum/releases/download/$release"

if [ "$(uname -s)" != Linux ]; then
    printf '%s\n' 'QuantumIDE TUI requires Linux.' >&2
    exit 1
fi

case "$(uname -m)" in
    x86_64) arch=x86_64 ;;
    aarch64|arm64) arch=aarch64 ;;
    *) printf '%s\n' 'QuantumIDE TUI is available for x86-64 and ARM64 Linux.' >&2; exit 1 ;;
esac

bin_dir="$HOME/.local/bin"
asset="quantumide-linux-$arch"
mkdir -p "$bin_dir"
work=$(mktemp -d "$bin_dir/.quantumide-install.XXXXXX")
trap 'rm -rf -- "$work"' EXIT
trap 'exit 1' HUP INT TERM

cd "$work"
curl -fsSL "$base/$asset" -o "$asset"
curl -fsSL "$base/$asset.sha256" -o "$asset.sha256"
sha256sum -c "$asset.sha256" >/dev/null
chmod 755 "$asset"
"./$asset" --help >/dev/null
mv -fT "$asset" "$bin_dir/quantumide"

case ":$PATH:" in
    *":$bin_dir:"*) printf '%s\n' 'Installed QuantumIDE TUI. Run quantumide to open it.' ;;
    *) printf 'Installed QuantumIDE TUI. Run %s/quantumide to open it.\n' "$bin_dir" ;;
esac
