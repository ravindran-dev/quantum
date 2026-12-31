use crate::editor::Language;
use serde::Deserialize;
use std::collections::BTreeSet;
use std::path::PathBuf;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ComplexitySource {
    Gemini,
    RuleBased,
}

impl ComplexitySource {
    pub fn label(self) -> &'static str {
        match self {
            Self::Gemini => "Gemini",
            Self::RuleBased => "Rule-based",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ComplexityResult {
    pub path: PathBuf,
    pub revision: u64,
    pub time: String,
    pub time_worst: String,
    pub time_worst_simplified: String,
    pub space: String,
    pub space_worst: String,
    pub vars: String,
    pub why: String,
    pub source: ComplexitySource,
}

#[derive(Deserialize)]
struct RawComplexity {
    #[serde(default)]
    time_output_sensitive: String,
    #[serde(default)]
    time_worst_case: String,
    #[serde(default)]
    time_worst_case_simplified: String,
    #[serde(default)]
    time: String,
    space: String,
    #[serde(default)]
    space_worst_case: String,
    #[serde(default)]
    vars: String,
    #[serde(default)]
    why: String,
}

impl ComplexityResult {
    pub fn parse_gemini(
        path: PathBuf,
        revision: u64,
        raw: &str,
    ) -> Result<Self, String> {
        let trimmed = raw.trim();
        let json = trimmed
            .strip_prefix("```json")
            .or_else(|| trimmed.strip_prefix("```"))
            .and_then(|rest| rest.trim_start().strip_suffix("```"))
            .map(str::trim)
            .unwrap_or(trimmed);
        let parsed: RawComplexity = serde_json::from_str(json)
            .map_err(|_| "Could not read structured complexity reply.".to_owned())?;
        let time = normalize_bound(if !parsed.time_output_sensitive.trim().is_empty() {
            &parsed.time_output_sensitive
        } else {
            &parsed.time
        });
        let time_worst = normalize_bound(&parsed.time_worst_case);
        let time_worst_simplified = normalize_bound(&parsed.time_worst_case_simplified);
        let space = normalize_bound(&parsed.space);
        let space_worst = normalize_bound(&parsed.space_worst_case);
        if time.is_empty() || space.is_empty() {
            return Err("Complexity reply was missing time or space bounds.".to_owned());
        }
        Ok(Self {
            path,
            revision,
            time,
            time_worst,
            time_worst_simplified,
            space,
            space_worst,
            vars: parsed.vars.trim().to_owned(),
            why: parsed.why.trim().to_owned(),
            source: ComplexitySource::Gemini,
        })
    }

    pub fn badge(&self) -> String {
        let t = if !self.time_worst.is_empty() && self.time_worst.len() <= 20 {
            &self.time_worst
        } else {
            &self.time
        };
        format!("T: {}  S: {}", t, self.space)
    }

    pub fn format_reply(&self) -> String {
        let worst = if !self.time_worst.is_empty() {
            self.time_worst.as_str()
        } else {
            self.time.as_str()
        };
        let worst_line = if !self.time_worst_simplified.is_empty()
            && self.time_worst_simplified != worst
        {
            format!("{worst}  [~ {}]", self.time_worst_simplified)
        } else {
            worst.to_owned()
        };
        let space_line = if !self.space_worst.is_empty() && self.space_worst != self.space {
            format!("{}  [worst case: {}]", self.space, self.space_worst)
        } else {
            self.space.clone()
        };
        let mut out = format!(
            "Time (Output-Sensitive): {}\nTime (Tight Worst-Case): {}\nSpace: {}",
            self.time, worst_line, space_line
        );
        if !self.vars.is_empty() {
            out.push_str(&format!("\nVars: {}", self.vars));
        }
        if !self.why.is_empty() {
            out.push_str(&format!("\nWhy: {}", self.why));
        }
        out.push_str(&format!("\nSource: {}", self.source.label()));
        out
    }
}

fn normalize_bound(s: &str) -> String {
    let s = s.trim();
    if s.is_empty() {
        return String::new();
    }
    s.to_owned()
}

/// Strip comments and collapse blank lines/indentation only mildly to keep
/// Gemini input tokens small while preserving variable names and structure.
pub fn compact_code(code: &str, language: Language) -> String {
    let mut out = String::with_capacity(code.len());
    let mut prev_blank = false;
    let is_hash_comment = language == Language::Python;
    let is_slash_comment = matches!(
        language,
        Language::Cpp | Language::Java | Language::JavaScript
    );
    let mut in_block_comment = false;

    for raw_line in code.lines() {
        let line = if is_slash_comment {
            strip_slash_comment(raw_line, &mut in_block_comment)
        } else if is_hash_comment {
            strip_hash_comment(raw_line)
        } else {
            raw_line.to_owned()
        };
        let trimmed_end = line.trim_end();
        if trimmed_end.trim().is_empty() {
            if !prev_blank && !out.is_empty() {
                out.push('\n');
                prev_blank = true;
            }
            continue;
        }
        prev_blank = false;
        out.push_str(trimmed_end);
        out.push('\n');
    }
    out.trim_end().to_owned()
}

fn strip_hash_comment(line: &str) -> String {
    let mut in_single = false;
    let mut in_double = false;
    let mut escaped = false;
    for (idx, ch) in line.char_indices() {
        if escaped {
            escaped = false;
            continue;
        }
        if ch == '\\' && (in_single || in_double) {
            escaped = true;
            continue;
        }
        if ch == '\'' && !in_double {
            in_single = !in_single;
        } else if ch == '"' && !in_single {
            in_double = !in_double;
        } else if ch == '#' && !in_single && !in_double {
            return line[..idx].to_owned();
        }
    }
    line.to_owned()
}

fn strip_slash_comment(line: &str, in_block: &mut bool) -> String {
    let mut out = String::with_capacity(line.len());
    let bytes = line.as_bytes();
    let mut i = 0;
    let mut in_single = false;
    let mut in_double = false;
    let mut escaped = false;

    while i < bytes.len() {
        if *in_block {
            if i + 1 < bytes.len() && bytes[i] == b'*' && bytes[i + 1] == b'/' {
                *in_block = false;
                i += 2;
            } else {
                i += 1;
            }
            continue;
        }
        let ch = line[i..].chars().next().unwrap();
        let len = ch.len_utf8();
        if escaped {
            out.push(ch);
            escaped = false;
            i += len;
            continue;
        }
        if ch == '\\' && (in_single || in_double) {
            out.push(ch);
            escaped = true;
            i += len;
            continue;
        }
        if ch == '\'' && !in_double {
            in_single = !in_single;
            out.push(ch);
            i += len;
            continue;
        }
        if ch == '"' && !in_single {
            in_double = !in_double;
            out.push(ch);
            i += len;
            continue;
        }
        if !in_single && !in_double && i + 1 < bytes.len() {
            if bytes[i] == b'/' && bytes[i + 1] == b'/' {
                break;
            }
            if bytes[i] == b'/' && bytes[i + 1] == b'*' {
                *in_block = true;
                i += 2;
                continue;
            }
        }
        out.push(ch);
        i += len;
    }
    out
}

#[derive(Clone, Debug)]
struct LoopInfo {
    var: String,
    is_log: bool,
    depth: usize,
    indent: usize,
}

/// Instant, offline rule-based fallback that tries to keep real variable names
/// from the source code.
pub fn analyze_rule_based(
    path: PathBuf,
    revision: u64,
    code: &str,
    language: Language,
) -> ComplexityResult {
    let cleaned = compact_code(code, language);
    let mut active_loops: Vec<LoopInfo> = Vec::new();
    let mut best_chain: Vec<(String, bool)> = Vec::new();
    let mut brace_depth: usize = 0;
    let mut has_sort = false;
    let mut sort_var: Option<String> = None;
    let mut has_linear_space = false;
    let mut has_2d_space = false;
    let mut space_vars: BTreeSet<String> = BTreeSet::new();
    let mut func_names: Vec<String> = Vec::new();
    let mut recursive = false;
    let mut recursive_calls_in_body = 0usize;
    let mut current_fn: Option<(String, usize)> = None;
    let mut has_memo = false;

    for raw_line in cleaned.lines() {
        let trimmed = raw_line.trim();
        let indent = raw_line.len() - raw_line.trim_start().len();

        // Detect function definitions for recursion heuristic
        if let Some(name) = detect_function_name(trimmed, language) {
            func_names.push(name.clone());
            current_fn = Some((name, if language == Language::Python { indent } else { brace_depth }));
            recursive_calls_in_body = 0;
        }

        // Track memo/DP keywords
        if contains_any(trimmed, &["memo", "cache", "lru_cache", "dp[", "dp =", "dp="]) {
            has_memo = true;
        }

        // Detect recursive calls inside current function
        if let Some((ref fn_name, _)) = current_fn {
            if !is_function_def_line(trimmed, fn_name, language) {
                let needle = format!("{fn_name}(");
                let count = count_ident_calls(trimmed, &needle);
                if count > 0 {
                    recursive = true;
                    recursive_calls_in_body = recursive_calls_in_body.max(count);
                }
            }
        }

        // Pop finished loops
        if language == Language::Python {
            if !trimmed.is_empty() {
                while active_loops.last().is_some_and(|l| indent <= l.indent) {
                    active_loops.pop();
                }
                if let Some((_, fn_indent)) = &current_fn {
                    if indent <= *fn_indent && !is_function_def_line(trimmed, current_fn.as_ref().unwrap().0.as_str(), language) {
                        current_fn = None;
                    }
                }
            }
        } else {
            while active_loops.last().is_some_and(|l| brace_depth < l.depth) {
                active_loops.pop();
            }
        }

        // Detect sorting calls
        if let Some(sv) = detect_sort(trimmed, language) {
            has_sort = true;
            if sort_var.is_none() {
                sort_var = sv;
            }
        }

        // Detect space allocations
        detect_space(trimmed, language, &mut has_linear_space, &mut has_2d_space, &mut space_vars);

        // Detect loops
        if let Some((var, is_log)) = detect_loop(trimmed, language) {
            let depth = brace_depth + usize::from(trimmed.contains('{'));
            active_loops.push(LoopInfo {
                var,
                is_log,
                depth,
                indent,
            });
            if active_loops.len() > best_chain.len() {
                best_chain = active_loops
                    .iter()
                    .map(|l| (l.var.clone(), l.is_log))
                    .collect();
            }
        }

        if language != Language::Python {
            let opens = trimmed.matches('{').count();
            let closes = trimmed.matches('}').count();
            brace_depth = brace_depth.saturating_add(opens).saturating_sub(closes);
            if let Some((_, fn_depth)) = &current_fn {
                if brace_depth < *fn_depth {
                    current_fn = None;
                }
            }
        }
    }

    let mut reasons = Vec::new();
    let mut vars_set: BTreeSet<String> = BTreeSet::new();

    // Build time complexity
    let time = if recursive && !has_memo && recursive_calls_in_body >= 2 && best_chain.is_empty() {
        let v = "n".to_owned();
        vars_set.insert(v.clone());
        reasons.push("Branching recursion without memoization detected".to_owned());
        format!("O(2^{v})")
    } else if !best_chain.is_empty() {
        let mut factors: Vec<String> = Vec::new();
        for (var, is_log) in &best_chain {
            vars_set.insert(var.clone());
            if *is_log {
                factors.push(format!("log {var}"));
            } else {
                factors.push(var.clone());
            }
        }
        let loop_expr = combine_factors(&factors);
        if has_sort && best_chain.len() == 1 && !best_chain[0].1 {
            let sv = sort_var.clone().unwrap_or_else(|| best_chain[0].0.clone());
            vars_set.insert(sv.clone());
            reasons.push(format!("Sorting plus loop over {}", best_chain[0].0));
            format!("O({sv} log {sv})")
        } else {
            reasons.push(format!(
                "{} nested loop level(s) detected",
                best_chain.len()
            ));
            if has_sort {
                reasons.push("includes sorting".to_owned());
            }
            format!("O({loop_expr})")
        }
    } else if has_sort {
        let sv = sort_var.unwrap_or_else(|| "n".to_owned());
        vars_set.insert(sv.clone());
        reasons.push("Sorting call dominates".to_owned());
        format!("O({sv} log {sv})")
    } else if recursive {
        let v = "n".to_owned();
        vars_set.insert(v.clone());
        reasons.push(if has_memo {
            "Memoized recursion detected".to_owned()
        } else {
            "Linear recursion detected".to_owned()
        });
        format!("O({v})")
    } else {
        reasons.push("No loops or recursion detected".to_owned());
        "O(1)".to_owned()
    };

    // Build space complexity
    let space = if has_2d_space {
        if space_vars.len() >= 2 {
            let mut it = space_vars.iter().take(2);
            let a = it.next().unwrap().clone();
            let b = it.next().unwrap().clone();
            vars_set.insert(a.clone());
            vars_set.insert(b.clone());
            reasons.push("2D container allocation detected".to_owned());
            format!("O({a} * {b})")
        } else if !space_vars.is_empty() {
            let a = space_vars.iter().next().unwrap().clone();
            vars_set.insert(a.clone());
            reasons.push("2D container allocation detected".to_owned());
            format!("O({a}^2)")
        } else if best_chain.len() >= 2 {
            let a = best_chain[0].0.clone();
            let b = best_chain[1].0.clone();
            reasons.push("2D container allocation detected".to_owned());
            if a == b {
                format!("O({a}^2)")
            } else {
                format!("O({a} * {b})")
            }
        } else {
            let a = vars_set
                .iter()
                .next()
                .cloned()
                .unwrap_or_else(|| "n".to_owned());
            vars_set.insert(a.clone());
            reasons.push("2D container allocation detected".to_owned());
            format!("O({a}^2)")
        }
    } else if has_linear_space {
        let a = space_vars
            .iter()
            .next()
            .cloned()
            .or_else(|| vars_set.iter().next().cloned())
            .unwrap_or_else(|| "n".to_owned());
        vars_set.insert(a.clone());
        reasons.push("Auxiliary container allocation detected".to_owned());
        format!("O({a})")
    } else if recursive {
        reasons.push("Recursion call stack".to_owned());
        "O(n)".to_owned()
    } else {
        "O(1)".to_owned()
    };

    let vars = if vars_set.is_empty() {
        String::new()
    } else {
        vars_set.into_iter().collect::<Vec<_>>().join(", ")
    };

    let mut why = reasons.join("; ");
    if !why.is_empty() {
        why.push('.');
    }

    ComplexityResult {
        path,
        revision,
        time: time.clone(),
        time_worst: time,
        time_worst_simplified: String::new(),
        space,
        space_worst: String::new(),
        vars,
        why,
        source: ComplexitySource::RuleBased,
    }
}

fn combine_factors(factors: &[String]) -> String {
    let mut counts: Vec<(String, usize)> = Vec::new();
    for f in factors {
        if let Some(entry) = counts.iter_mut().find(|(name, _)| name == f) {
            entry.1 += 1;
        } else {
            counts.push((f.clone(), 1));
        }
    }
    counts
        .into_iter()
        .map(|(name, count)| {
            if count == 1 {
                name
            } else if name.contains(' ') {
                format!("({name})^{count}")
            } else {
                format!("{name}^{count}")
            }
        })
        .collect::<Vec<_>>()
        .join(" * ")
}

fn contains_any(haystack: &str, needles: &[&str]) -> bool {
    needles.iter().any(|n| haystack.contains(n))
}

fn is_valid_var(s: &str) -> bool {
    let mut chars = s.chars();
    match chars.next() {
        Some(c) if c.is_ascii_alphabetic() || c == '_' => {}
        _ => return false,
    }
    chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
}

fn extract_bound_var(expr: &str) -> Option<String> {
    let expr = expr.trim().trim_matches(|c| matches!(c, '(' | ')' | '{' | '}'));
    if let Some(inner) = expr
        .strip_prefix("len(")
        .and_then(|s| s.strip_suffix(')'))
    {
        let name = inner.trim();
        if is_valid_var(name) {
            return Some(format!("|{name}|"));
        }
    }
    for suffix in [".size()", ".length()", ".length"] {
        if let Some(prefix) = expr.strip_suffix(suffix) {
            let name = prefix.trim();
            if is_valid_var(name) {
                return Some(format!("|{name}|"));
            }
        }
    }
    // Single variable name (e.g. n, m, k, rows, cols)
    if is_valid_var(expr)
        && !matches!(
            expr,
            "true" | "false" | "null" | "None" | "int" | "auto" | "let" | "var" | "const"
        )
    {
        return Some(expr.to_owned());
    }
    // Check last identifier in simple bound like `n - 1` or `nums.size() - 1`
    for token in expr.split(|c: char| !c.is_ascii_alphanumeric() && c != '_' && c != '.' && c != '(' && c != ')') {
        let tok = token.trim();
        if tok.is_empty() || tok.chars().all(|c| c.is_ascii_digit()) {
            continue;
        }
        if tok.ends_with(".size()") || tok.ends_with(".length()") || tok.ends_with(".length") {
            let base = tok
                .trim_end_matches(".size()")
                .trim_end_matches(".length()")
                .trim_end_matches(".length");
            if is_valid_var(base) {
                return Some(format!("|{base}|"));
            }
        }
        if let Some(inner) = tok.strip_prefix("len(").and_then(|s| s.strip_suffix(')')) {
            if is_valid_var(inner) {
                return Some(format!("|{inner}|"));
            }
        }
        if is_valid_var(tok) && !matches!(tok, "i" | "j" | "k" | "l" | "r" | "idx" | "it") {
            return Some(tok.to_owned());
        }
    }
    None
}

fn detect_loop(trimmed: &str, language: Language) -> Option<(String, bool)> {
    let is_log_step = trimmed.contains("*= 2")
        || trimmed.contains("*=2")
        || trimmed.contains("/= 2")
        || trimmed.contains("/=2")
        || trimmed.contains(">>= 1")
        || trimmed.contains("<<= 1");

    if language == Language::Python {
        if let Some(rest) = trimmed.strip_prefix("for ") {
            if let Some((_, iter)) = rest.split_once(" in ") {
                let iter = iter.trim().trim_end_matches(':').trim();
                if let Some(inner) = iter
                    .strip_prefix("range(")
                    .and_then(|s| s.strip_suffix(')'))
                {
                    let args: Vec<&str> = inner.split(',').collect();
                    let bound = if args.len() >= 2 { args[1] } else { args[0] };
                    let var = extract_bound_var(bound).unwrap_or_else(|| "n".to_owned());
                    return Some((var, false));
                }
                let var = extract_bound_var(iter)
                    .map(|v| {
                        if v.starts_with('|') {
                            v
                        } else {
                            format!("|{v}|")
                        }
                    })
                    .unwrap_or_else(|| "n".to_owned());
                return Some((var, false));
            }
        }
        if trimmed.starts_with("while ") {
            return Some(("n".to_owned(), is_log_step));
        }
        return None;
    }

    // C-family: C++, Java, JavaScript
    if let Some(rest) = trimmed
        .strip_prefix("for(")
        .or_else(|| trimmed.strip_prefix("for ("))
    {
        let header = rest.split(')').next().unwrap_or(rest);
        // Range-for: for (auto x : nums) or for (int x : nums) or for (const x of nums)
        if let Some((_, rhs)) = header.split_once(':').or_else(|| header.split_once(" of ")) {
            let var = extract_bound_var(rhs)
                .map(|v| {
                    if v.starts_with('|') {
                        v
                    } else {
                        format!("|{v}|")
                    }
                })
                .unwrap_or_else(|| "n".to_owned());
            return Some((var, false));
        }
        let parts: Vec<&str> = header.split(';').collect();
        if parts.len() == 3 {
            let cond = parts[1];
            let step = parts[2];
            let step_log = step.contains("*= 2")
                || step.contains("*=2")
                || step.contains("/= 2")
                || step.contains("/=2")
                || step.contains(">>= 1")
                || step.contains("<<= 1");
            let bound = cond
                .split_once("<=")
                .or_else(|| cond.split_once('<'))
                .or_else(|| cond.split_once(">="))
                .or_else(|| cond.split_once('>'))
                .map(|(_, r)| r)
                .unwrap_or(cond);
            let var = extract_bound_var(bound).unwrap_or_else(|| "n".to_owned());
            return Some((var, step_log));
        }
        return Some(("n".to_owned(), is_log_step));
    }
    if trimmed.starts_with("while(") || trimmed.starts_with("while (") {
        let header = trimmed
            .split_once('(')
            .map(|(_, r)| r.split(')').next().unwrap_or(r))
            .unwrap_or("");
        let var = if header.contains("left") && header.contains("right")
            || header.contains("lo") && header.contains("hi")
            || header.contains("low") && header.contains("high")
        {
            return Some(("n".to_owned(), true));
        } else {
            extract_bound_var(header).unwrap_or_else(|| "n".to_owned())
        };
        return Some((var, is_log_step));
    }
    None
}

fn detect_sort(trimmed: &str, language: Language) -> Option<Option<String>> {
    match language {
        Language::Cpp => {
            if let Some(idx) = trimmed.find("sort(") {
                let args = &trimmed[idx + 5..];
                let first = args.split(',').next().unwrap_or("").trim();
                let var = first
                    .strip_suffix(".begin()")
                    .filter(|s| is_valid_var(s))
                    .map(|s| format!("|{s}|"));
                return Some(var);
            }
        }
        Language::Python => {
            if let Some(idx) = trimmed.find(".sort(") {
                let lhs = trimmed[..idx].trim();
                let var = lhs
                    .rsplit(|c: char| !c.is_ascii_alphanumeric() && c != '_')
                    .next()
                    .filter(|s| is_valid_var(s))
                    .map(|s| format!("|{s}|"));
                return Some(var);
            }
            if let Some(idx) = trimmed.find("sorted(") {
                let inner = trimmed[idx + 7..]
                    .split([',', ')'])
                    .next()
                    .unwrap_or("")
                    .trim();
                let var = is_valid_var(inner).then(|| format!("|{inner}|"));
                return Some(var);
            }
        }
        Language::Java => {
            if trimmed.contains("Arrays.sort(") || trimmed.contains("Collections.sort(") {
                return Some(None);
            }
        }
        Language::JavaScript => {
            if let Some(idx) = trimmed.find(".sort(") {
                let lhs = trimmed[..idx].trim();
                let var = lhs
                    .rsplit(|c: char| !c.is_ascii_alphanumeric() && c != '_')
                    .next()
                    .filter(|s| is_valid_var(s))
                    .map(|s| format!("|{s}|"));
                return Some(var);
            }
        }
        _ => {}
    }
    None
}

fn detect_space(
    trimmed: &str,
    language: Language,
    linear: &mut bool,
    two_d: &mut bool,
    vars: &mut BTreeSet<String>,
) {
    match language {
        Language::Cpp => {
            if trimmed.contains("vector<vector<") {
                *two_d = true;
                *linear = true;
                if let Some(start) = trimmed.find('(') {
                    let rest = &trimmed[start + 1..];
                    if let Some(first) = rest.split([',', ')']).next() {
                        if let Some(v) = extract_bound_var(first) {
                            vars.insert(v);
                        }
                    }
                    if let Some(inner_start) = rest.find('(') {
                        let inner_arg = rest[inner_start + 1..].split([',', ')']).next().unwrap_or("");
                        if let Some(v) = extract_bound_var(inner_arg) {
                            vars.insert(v);
                        }
                    }
                }
            } else if contains_any(
                trimmed,
                &[
                    "vector<",
                    "unordered_map<",
                    "unordered_set<",
                    "map<",
                    "set<",
                    "queue<",
                    "stack<",
                    "priority_queue<",
                ],
            ) {
                *linear = true;
                if let Some(start) = trimmed.find('(') {
                    let arg = trimmed[start + 1..].split([',', ')']).next().unwrap_or("");
                    if let Some(v) = extract_bound_var(arg) {
                        vars.insert(v);
                    }
                }
            }
        }
        Language::Python => {
            if trimmed.contains("for _ in ") && trimmed.matches("for ").count() >= 2 {
                *two_d = true;
                *linear = true;
            } else if contains_any(trimmed, &["set()", "dict()", "deque(", "defaultdict(", "Counter("])
                || trimmed.contains("= {}")
                || trimmed.contains("={}")
                || trimmed.contains("= []")
                || trimmed.contains("=[]")
                || trimmed.contains("] * ")
            {
                *linear = true;
            }
        }
        Language::Java => {
            if trimmed.contains("][") && trimmed.contains("new ") {
                *two_d = true;
                *linear = true;
            } else if contains_any(
                trimmed,
                &[
                    "new HashMap",
                    "new HashSet",
                    "new ArrayList",
                    "new LinkedList",
                    "new ArrayDeque",
                    "new PriorityQueue",
                    "new Stack",
                    "new TreeMap",
                    "new TreeSet",
                    "new int[",
                    "new long[",
                    "new boolean[",
                ],
            ) {
                *linear = true;
            }
        }
        Language::JavaScript => {
            if contains_any(trimmed, &["new Map(", "new Set(", "new Array("])
                || trimmed.contains("Array.from(")
            {
                *linear = true;
            }
        }
        _ => {}
    }
}

fn detect_function_name(trimmed: &str, language: Language) -> Option<String> {
    if language == Language::Python {
        let rest = trimmed.strip_prefix("def ")?;
        let name = rest.split('(').next()?.trim();
        return is_valid_var(name).then(|| name.to_owned());
    }
    if language == Language::JavaScript {
        if let Some(rest) = trimmed.strip_prefix("function ") {
            let name = rest.split('(').next()?.trim();
            return is_valid_var(name).then(|| name.to_owned());
        }
    }
    if matches!(language, Language::Cpp | Language::Java)
        && trimmed.contains('(')
        && !trimmed.starts_with("if ")
        && !trimmed.starts_with("for ")
        && !trimmed.starts_with("while ")
        && !trimmed.starts_with("switch ")
        && !trimmed.starts_with("return ")
        && !trimmed.ends_with(';')
    {
        let before = trimmed.split('(').next()?.trim();
        let name = before.split_whitespace().last()?;
        let name = name.trim_start_matches('*').trim_start_matches('&');
        if is_valid_var(name) && !matches!(name, "main" | "if" | "for" | "while" | "class" | "struct") {
            return Some(name.to_owned());
        }
    }
    None
}

fn is_function_def_line(trimmed: &str, fn_name: &str, language: Language) -> bool {
    match language {
        Language::Python => trimmed.starts_with(&format!("def {fn_name}(")),
        Language::JavaScript => trimmed.starts_with(&format!("function {fn_name}(")),
        _ => trimmed.contains(&format!(" {fn_name}(")) && !trimmed.ends_with(';'),
    }
}

fn count_ident_calls(line: &str, needle: &str) -> usize {
    let mut count = 0;
    let mut start = 0;
    while let Some(pos) = line[start..].find(needle) {
        let abs = start + pos;
        let boundary_ok = abs == 0
            || !line[..abs]
                .chars()
                .next_back()
                .is_some_and(|c| c.is_ascii_alphanumeric() || c == '_');
        if boundary_ok {
            count += 1;
        }
        start = abs + needle.len();
    }
    count
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compacts_comments_and_extra_blank_lines() {
        let cpp = "// header comment\nint main() {\n\n\n    /* block\n       comment */\n    return 0; // exit\n}\n";
        let out = compact_code(cpp, Language::Cpp);
        assert!(!out.contains("header comment"));
        assert!(!out.contains("block"));
        assert!(!out.contains("exit"));
        assert!(out.contains("return 0;"));
    }

    #[test]
    fn parses_gemini_json_and_fenced_json() {
        let raw = r#"{"check":"ok","time_output_sensitive":"O(N*t + Q*C + sum_{i=1..Q} (M_i + A_i + K_i * log(K_i + 1)))","time_worst_case":"O(N*t + Q*C + Q*(N*t + N*log(N + 1)))","time_worst_case_simplified":"O(Q * N * log N) for bounded t, C","space":"O(N*t + Q*C + sum_{i=1..Q} K_i)","space_worst_case":"O(N*t + Q*C + Q*N)","vars":"N=queries, t=nodes, Q=ops, C=cols, M_i=leaves, A_i=internal, K_i=triggered","why":"Guarded traversal runs additively; sort/unique adds K_i*log(K_i+1)."}"#;
        let res = ComplexityResult::parse_gemini(PathBuf::from("a.cpp"), 3, raw).unwrap();
        assert_eq!(res.source, ComplexitySource::Gemini);
        let formatted = res.format_reply();
        assert!(formatted.contains("Time (Output-Sensitive): O(N*t + Q*C + sum_{i=1..Q} (M_i + A_i + K_i * log(K_i + 1)))"));
        assert!(formatted.contains("Time (Tight Worst-Case): O(N*t + Q*C + Q*(N*t + N*log(N + 1)))  [~ O(Q * N * log N) for bounded t, C]"));
        assert!(formatted.contains("Space: O(N*t + Q*C + sum_{i=1..Q} K_i)  [worst case: O(N*t + Q*C + Q*N)]"));
        assert!(formatted.contains("Vars:"));
        assert!(formatted.contains("Why:"));
        assert!(formatted.ends_with("Source: Gemini"));
        assert_eq!(formatted.lines().count(), 6);

        let fenced = format!("```json\n{raw}\n```");
        let res2 = ComplexityResult::parse_gemini(PathBuf::from("a.cpp"), 3, &fenced).unwrap();
        assert_eq!(res2.time_worst, "O(N*t + Q*C + Q*(N*t + N*log(N + 1)))");

        // Backward compatibility with legacy {"time":...} payload
        let legacy = r#"{"time":"O(|nums| log |nums|)","space":"O(1)","vars":"|nums|=input size","why":"Sorts in place."}"#;
        let res3 = ComplexityResult::parse_gemini(PathBuf::from("b.cpp"), 1, legacy).unwrap();
        assert_eq!(res3.time, "O(|nums| log |nums|)");
    }

    #[test]
    fn rule_based_keeps_variable_names_for_nested_loops_and_space() {
        let code = r#"
void run(int rows, int cols) {
    vector<vector<int>> dp(rows, vector<int>(cols, 0));
    for (int i = 0; i < rows; i++) {
        for (int j = 0; j < cols; j++) {
            dp[i][j] = i + j;
        }
    }
}
"#;
        let res = analyze_rule_based(PathBuf::from("grid.cpp"), 1, code, Language::Cpp);
        assert_eq!(res.source, ComplexitySource::RuleBased);
        assert_eq!(res.time, "O(rows * cols)");
        assert!(res.space.contains("rows"));
    }

    #[test]
    fn rule_based_detects_python_sort_and_space() {
        let code = "seen = set()\nnums.sort()\nfor x in nums:\n    seen.add(x)\n";
        let res = analyze_rule_based(PathBuf::from("sol.py"), 1, code, Language::Python);
        assert_eq!(res.time, "O(|nums| log |nums|)");
        assert!(res.space.contains("|nums|"));
    }

    #[test]
    fn rule_based_detects_binary_search_log() {
        let code = "while (left <= right) {\n    int mid = (left + right) / 2;\n}\n";
        let res = analyze_rule_based(PathBuf::from("bs.cpp"), 1, code, Language::Cpp);
        assert_eq!(res.time, "O(log n)");
    }
}
