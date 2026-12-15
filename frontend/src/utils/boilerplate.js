// Starter code for new source files, matching the QuantumIDE TUI (tui/src/boilerplate.rs).

const CPP = `#include <bits/stdc++.h>
using namespace std;

int main() {
    cout << "Hello, world!\\n";
    return 0;
}
`;

const PYTHON = `import sys


def main():
    sys.stdout.write("Hello, world!\\n")


if __name__ == "__main__":
    main()
`;

const JAVASCRIPT = `console.log("Hello, world!");
`;

const JAVA_RESERVED = new Set([
  'abstract', 'assert', 'boolean', 'break', 'byte', 'case', 'catch', 'char', 'class', 'const',
  'continue', 'default', 'do', 'double', 'else', 'enum', 'extends', 'false', 'final', 'finally',
  'float', 'for', 'goto', 'if', 'implements', 'import', 'instanceof', 'int', 'interface', 'long',
  'native', 'new', 'null', 'package', 'permits', 'private', 'protected', 'public', 'record',
  'return', 'sealed', 'short', 'static', 'strictfp', 'super', 'switch', 'synchronized', 'this',
  'throw', 'throws', 'transient', 'true', 'try', 'var', 'void', 'volatile', 'while', 'yield', '_'
]);

export function isJavaClassName(name) {
  return /^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(name || '') && !JAVA_RESERVED.has(name);
}

function baseName(fileName) {
  return String(fileName || '').split(/[\\/]/).pop();
}

/**
 * Returns the starter program for a new file, or '' when the file type starts empty.
 * C++, Python and Java start with a runnable "Hello, world!" program like the TUI.
 * Java uses the file name as the class name, so it must be a valid Java identifier.
 * JavaScript keeps the web IDE's existing starter. A name without an extension is
 * created as C++, which is the web IDE's default language.
 */
export function starterFor(fileName) {
  const name = baseName(fileName);
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return CPP;
  const ext = name.slice(dot + 1).toLowerCase();
  const stem = name.slice(0, dot);
  switch (ext) {
    case 'cpp':
    case 'cc':
    case 'cxx':
    case 'c++':
      return CPP;
    case 'py':
      return PYTHON;
    case 'js':
    case 'mjs':
    case 'cjs':
      return JAVASCRIPT;
    case 'java':
      if (!isJavaClassName(stem)) return '';
      return `import java.util.*;

public class ${stem} {
    public static void main(String[] args) {
        System.out.println("Hello, world!");
    }
}
`;
    default:
      return '';
  }
}
