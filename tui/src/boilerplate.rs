use std::path::Path;

const CPP: &str = r#"#include <bits/stdc++.h>
using namespace std;

int main() {
    cout << "Hello, world!\n";
    return 0;
}
"#;

const PYTHON: &str = r#"import sys


def main():
    sys.stdout.write("Hello, world!\n")


if __name__ == "__main__":
    main()
"#;

pub fn for_file(path: &Path) -> Option<String> {
    let extension = path.extension()?.to_str()?.to_ascii_lowercase();
    match extension.as_str() {
        "cpp" | "cc" | "cxx" | "c++" => Some(CPP.into()),
        "py" => Some(PYTHON.into()),
        "java" => {
            let class = path.file_stem()?.to_str()?;
            if !java_class_name(class) {
                return None;
            }
            Some(format!(
                r#"import java.util.*;

public class {class} {{
    public static void main(String[] args) {{
        System.out.println("Hello, world!");
    }}
}}
"#
            ))
        }
        _ => None,
    }
}

fn java_class_name(name: &str) -> bool {
    const RESERVED: &[&str] = &[
        "abstract",
        "assert",
        "boolean",
        "break",
        "byte",
        "case",
        "catch",
        "char",
        "class",
        "const",
        "continue",
        "default",
        "do",
        "double",
        "else",
        "enum",
        "extends",
        "false",
        "final",
        "finally",
        "float",
        "for",
        "goto",
        "if",
        "implements",
        "import",
        "instanceof",
        "int",
        "interface",
        "long",
        "native",
        "new",
        "null",
        "package",
        "permits",
        "private",
        "protected",
        "public",
        "record",
        "return",
        "sealed",
        "short",
        "static",
        "strictfp",
        "super",
        "switch",
        "synchronized",
        "this",
        "throw",
        "throws",
        "transient",
        "true",
        "try",
        "var",
        "void",
        "volatile",
        "while",
        "yield",
        "_",
    ];
    let mut chars = name.chars();
    chars
        .next()
        .is_some_and(|ch| ch.is_alphabetic() || matches!(ch, '_' | '$'))
        && chars.all(|ch| ch.is_alphanumeric() || matches!(ch, '_' | '$'))
        && !RESERVED.contains(&name)
}
