#!/bin/sh
set -eu

release=tui-v0.1.2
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
data_dir="${XDG_DATA_HOME:-$HOME/.local/share}"
apps_dir="$data_dir/applications"
app_dir="$data_dir/quantumide-tui"
asset="quantumide-linux-$arch"
mkdir -p "$bin_dir" "$apps_dir" "$app_dir"
work=$(mktemp -d "$bin_dir/.quantumide-install.XXXXXX")
trap 'rm -rf -- "$work"' EXIT
trap 'exit 1' HUP INT TERM

desktop_value() {
    printf '%s' "$1" | sed 's/\\/\\\\/g'
}

desktop_argument() {
    # Encode both Desktop Entry string escapes and Exec argument quoting.
    printf '"%s"' "$(printf '%s' "$1" | sed 's/\\/\\\\\\\\/g; s/["`$]/\\\\&/g; s/%/%%/g')"
}

tool_available() {
    case "$1" in
        java|javac) "$1" -version ;;
        *) "$1" --version ;;
    esac >/dev/null 2>&1
}

run_package_manager() {
    # Package tools must not read the installer script from curl's pipe.
    if [ "$(id -u)" -eq 0 ]; then
        "$@" </dev/null
    elif command -v sudo >/dev/null 2>&1; then
        sudo "$@" </dev/null
    elif command -v doas >/dev/null 2>&1; then
        doas "$@" </dev/null
    else
        printf '%s\n' 'Administrator access through sudo or doas is required to install missing development tools.' >&2
        return 1
    fi
}

apt_index_ready=no
install_packages() {
    case "$manager" in
        apt-get)
            if [ "$apt_index_ready" = no ]; then
                run_package_manager apt-get update || return
                apt_index_ready=yes
            fi
            run_package_manager apt-get -y install "$@"
            ;;
        dnf) run_package_manager dnf -y install "$@" ;;
        pacman) run_package_manager pacman -S --needed --noconfirm "$@" ;;
        zypper) run_package_manager zypper --non-interactive install "$@" ;;
        apk) run_package_manager apk add "$@" ;;
    esac
}

ensure_dependencies() {
    needs_cpp=no
    needs_python=no
    needs_java=no
    tool_available g++ || needs_cpp=yes
    tool_available python3 || needs_python=yes
    if ! tool_available java || ! tool_available javac; then needs_java=yes; fi
    needs_toolchains=yes
    if [ "$needs_cpp" = no ] && [ "$needs_python" = no ] && [ "$needs_java" = no ]; then
        needs_toolchains=no
    fi
    if [ "$needs_toolchains" = no ] && command -v kitty >/dev/null 2>&1; then
        return 0
    fi

    python_package=python3
    if command -v apt-get >/dev/null 2>&1; then
        manager=apt-get
        cpp_package=g++
        java_package=default-jdk-headless
    elif command -v dnf >/dev/null 2>&1; then
        manager=dnf
        cpp_package=gcc-c++
        java_package=java-latest-openjdk-devel
    elif command -v pacman >/dev/null 2>&1; then
        manager=pacman
        cpp_package=gcc
        python_package=python
        java_package=jdk21-openjdk
    elif command -v zypper >/dev/null 2>&1; then
        manager=zypper
        cpp_package=gcc-c++
        java_package=java-21-openjdk-devel
    elif command -v apk >/dev/null 2>&1; then
        manager=apk
        cpp_package=build-base
        java_package=openjdk21-jdk
    else
        if [ "$needs_toolchains" = no ]; then
            return 0
        fi
        printf '%s\n' 'Automatic toolchain setup requires APT, DNF, pacman, Zypper, or apk. Install g++, Python 3, and a JDK, then run this installer again.' >&2
        return 1
    fi

    set --
    if [ "$needs_cpp" = yes ]; then set -- "$@" "$cpp_package"; fi
    if [ "$needs_python" = yes ]; then set -- "$@" "$python_package"; fi
    if [ "$needs_java" = yes ]; then set -- "$@" "$java_package"; fi
    if [ "$#" -gt 0 ]; then
        printf 'Installing development tools with %s: %s\n' "$manager" "$*"
        install_packages "$@"

        for tool in g++ python3 java javac; do
            if ! tool_available "$tool"; then
                printf 'Could not run %s after installation. Check the toolchain on your PATH and run the installer again.\n' "$tool" >&2
                return 1
            fi
        done
    fi

    if ! command -v kitty >/dev/null 2>&1; then
        printf '%s\n' 'Installing Kitty for the QuantumIDE desktop theme.'
        if ! install_packages kitty || ! command -v kitty >/dev/null 2>&1; then
            printf '%s\n' 'The QuantumIDE launcher will use your desktop terminal.' >&2
        fi
    fi
}

cd "$work"
curl -fsSL "$base/$asset" -o "$asset"
curl -fsSL "$base/$asset.sha256" -o "$asset.sha256"
curl -fsSL "https://raw.githubusercontent.com/ravindran-dev/quantum/$release/assets/icon.png" -o icon.png
sha256sum -c "$asset.sha256" >/dev/null
chmod 755 "$asset"
"./$asset" --help >/dev/null
ensure_dependencies

cat > kitty.conf <<'EOF'
font_size 16.0
background #080a0d
foreground #e5e7eb
cursor #1683ff
cursor_text_color #080a0d
selection_background #10263d
selection_foreground #e5e7eb
window_padding_width 4
enable_audio_bell no
EOF

exec_path="env NO_COLOR= $(desktop_argument "$bin_dir/quantumide")"
terminal=true
if kitty=$(command -v kitty); then
    exec_path="$(desktop_argument "$kitty") --config $(desktop_argument "$app_dir/kitty.conf") --class quantumide-tui --title \"QuantumIDE TUI\" -e $exec_path"
    terminal=false
fi

cat > quantumide-tui.desktop <<EOF
[Desktop Entry]
Type=Application
Name=QuantumIDE TUI
Comment=Edit source code and run test cases
Exec=$exec_path %f
Path=$(desktop_value "$HOME")
Icon=$(desktop_value "$app_dir/icon.png")
Terminal=$terminal
Categories=Development;IDE;
Keywords=Code;Editor;Terminal;Quantum;
MimeType=text/plain;text/markdown;text/x-csrc;text/x-chdr;text/x-c++src;text/x-c++hdr;text/x-python;text/x-java;text/javascript;text/rust;application/json;
EOF

mv -fT "$asset" "$bin_dir/quantumide"
install -m 644 icon.png kitty.conf "$app_dir/"
install -m 644 quantumide-tui.desktop "$apps_dir/quantumide-tui.desktop"
if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database "$apps_dir"
fi
printf '%s\n' 'Installed QuantumIDE TUI with C++, Python, and Java ready to run.'
printf '%s\n' 'Open QuantumIDE TUI from your app menu or choose it under Open With for a source file.'
