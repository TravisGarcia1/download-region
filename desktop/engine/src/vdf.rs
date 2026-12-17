use std::fmt;
use std::ops::Range;

const STEAM_BLOCK: [&str; 4] = ["InstallConfigStore", "Software", "Valve", "Steam"];

#[derive(Debug, PartialEq, Eq)]
pub enum VdfError {
    Malformed,
    NoSteamBlock,
    NotANumber,
}

impl fmt::Display for VdfError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::Malformed => "config.vdf is not valid KeyValues text",
            Self::NoSteamBlock => {
                "config.vdf has no InstallConfigStore > Software > Valve > Steam block"
            }
            Self::NotANumber => "config.vdf holds a region setting that is not a plain number",
        })
    }
}

impl std::error::Error for VdfError {}

pub fn read_steam_value<'a>(text: &'a str, key: &str) -> Result<Option<&'a str>, VdfError> {
    let found = scan(text, key)?;
    Ok(found.pairs.last().map(|pair| &text[pair.value.clone()]))
}

pub fn write_steam_number(text: &str, key: &str, value: u32) -> Result<String, VdfError> {
    let found = numbers_only(text, scan(text, key)?)?;
    let value = value.to_string();
    let mut out = text.to_owned();
    if found.pairs.is_empty() {
        let body = found.block_body.ok_or(VdfError::NoSteamBlock)?;
        let newline = if text[body..].starts_with("\r\n") {
            "\r\n"
        } else {
            "\n"
        };
        let at = if text[body..].starts_with(newline) {
            body + newline.len()
        } else {
            body
        };
        let indent = "\t".repeat(STEAM_BLOCK.len());
        out.insert_str(at, &format!("{indent}\"{key}\"\t\t\"{value}\"{newline}"));
    } else {
        for pair in found.pairs.iter().rev() {
            out.replace_range(pair.value.clone(), &value);
        }
    }
    Ok(out)
}

pub fn remove_steam_number(text: &str, key: &str) -> Result<String, VdfError> {
    let found = numbers_only(text, scan(text, key)?)?;
    let mut out = text.to_owned();
    for pair in found.pairs.iter().rev() {
        out.replace_range(whole_line(text, pair), "");
    }
    Ok(out)
}

// A value with a missing closing quote can swallow the text after it, so only a plain number
// is ever treated as the region setting.
fn numbers_only(text: &str, found: Found) -> Result<Found, VdfError> {
    let numeric = |pair: &Pair| {
        let value = &text[pair.value.clone()];
        !value.is_empty() && value.bytes().all(|b| b.is_ascii_digit())
    };
    if found.pairs.iter().all(numeric) {
        Ok(found)
    } else {
        Err(VdfError::NotANumber)
    }
}

fn whole_line(text: &str, pair: &Pair) -> Range<usize> {
    let Range { mut start, mut end } = pair.tokens.clone();
    let line_start = text[..start].rfind('\n').map_or(0, |i| i + 1);
    if text[line_start..start]
        .bytes()
        .all(|b| b == b' ' || b == b'\t')
    {
        start = line_start;
        let rest = &text[end..];
        let blank = rest.len() - rest.trim_start_matches([' ', '\t']).len();
        let after = &rest[blank..];
        if after.starts_with("\r\n") {
            end += blank + 2;
        } else if after.starts_with('\n') {
            end += blank + 1;
        }
    }
    start..end
}

struct Pair {
    tokens: Range<usize>,
    value: Range<usize>,
}

struct Found {
    pairs: Vec<Pair>,
    block_body: Option<usize>,
}

// A hand scanner instead of a full parser, so an edit changes only the bytes of one value
// and Steam's own formatting, ordering and escapes stay exactly as Steam wrote them.
fn scan(text: &str, key: &str) -> Result<Found, VdfError> {
    let bytes = text.as_bytes();
    let mut path: Vec<Range<usize>> = Vec::new();
    let mut pending: Option<(Range<usize>, usize)> = None;
    let mut found = Found {
        pairs: Vec::new(),
        block_body: None,
    };
    let mut i = 0;
    while let Some(&byte) = bytes.get(i) {
        match byte {
            b if b.is_ascii_whitespace() => i += 1,
            b'/' if bytes.get(i + 1) == Some(&b'/') => {
                while bytes.get(i).is_some_and(|&b| b != b'\n') {
                    i += 1;
                }
            }
            b'{' => {
                path.push(pending.take().ok_or(VdfError::Malformed)?.0);
                i += 1;
                if is_steam_block(text, &path) && found.block_body.is_none() {
                    found.block_body = Some(i);
                }
            }
            b'}' => {
                if pending.is_some() || path.pop().is_none() {
                    return Err(VdfError::Malformed);
                }
                i += 1;
            }
            _ => {
                let start = i;
                let (span, next) = if byte == b'"' {
                    quoted(bytes, i)?
                } else {
                    bare(bytes, i)
                };
                i = next;
                if byte == b'[' {
                    continue;
                }
                match pending.take() {
                    None => pending = Some((span, start)),
                    Some((name, name_start)) => {
                        if is_steam_block(text, &path) && text[name].eq_ignore_ascii_case(key) {
                            found.pairs.push(Pair {
                                tokens: name_start..next,
                                value: span,
                            });
                        }
                    }
                }
            }
        }
    }
    if pending.is_some() || !path.is_empty() {
        return Err(VdfError::Malformed);
    }
    Ok(found)
}

fn quoted(bytes: &[u8], open: usize) -> Result<(Range<usize>, usize), VdfError> {
    let start = open + 1;
    let mut i = start;
    loop {
        match bytes.get(i) {
            None => return Err(VdfError::Malformed),
            Some(b'\\') => i += 2,
            Some(b'"') => return Ok((start..i, i + 1)),
            Some(_) => i += 1,
        }
    }
}

fn bare(bytes: &[u8], start: usize) -> (Range<usize>, usize) {
    let mut i = start;
    while bytes
        .get(i)
        .is_some_and(|b| !b.is_ascii_whitespace() && !matches!(b, b'{' | b'}' | b'"'))
    {
        i += 1;
    }
    (start..i, i)
}

fn is_steam_block(text: &str, path: &[Range<usize>]) -> bool {
    path.len() == STEAM_BLOCK.len()
        && path
            .iter()
            .zip(STEAM_BLOCK)
            .all(|(span, name)| text[span.clone()].eq_ignore_ascii_case(name))
}

#[cfg(test)]
mod tests {
    use super::*;

    const CONFIG: &str = include_str!("../tests/fixtures/config.vdf");
    const KEY: &str = "CellIDServerOverride";

    #[test]
    fn reads_values_from_the_steam_block_only() {
        assert_eq!(read_steam_value(CONFIG, KEY), Ok(Some("1")));
        assert_eq!(read_steam_value(CONFIG, "CurrentCellID"), Ok(Some("2")));
        assert_eq!(read_steam_value(CONFIG, "SteamID"), Ok(None));
    }

    #[test]
    fn replaces_only_the_value_bytes() {
        let out = write_steam_number(CONFIG, KEY, 31).unwrap();
        assert_eq!(read_steam_value(&out, KEY), Ok(Some("31")));
        assert_eq!(out.replace("\"31\"", "\"1\""), CONFIG);
    }

    #[test]
    fn leaves_the_same_key_in_other_blocks_alone() {
        let out = write_steam_number(CONFIG, KEY, 31).unwrap();
        assert!(out.contains("\"Decoy\"\n\t\t\t\t{\n\t\t\t\t\t\"CellIDServerOverride\"\t\t\"99\""));
    }

    #[test]
    fn inserts_the_key_when_missing() {
        let text = CONFIG.replace("\t\t\t\t\"CellIDServerOverride\"\t\t\"1\"\n", "");
        assert_eq!(read_steam_value(&text, KEY), Ok(None));
        let out = write_steam_number(&text, KEY, 52).unwrap();
        assert_eq!(read_steam_value(&out, KEY), Ok(Some("52")));
        assert!(
            out.contains("\t\t\t\"Steam\"\n\t\t\t{\n\t\t\t\t\"CellIDServerOverride\"\t\t\"52\"\n")
        );
    }

    #[test]
    fn keeps_windows_line_endings() {
        let crlf = CONFIG.replace('\n', "\r\n");
        let replaced = write_steam_number(&crlf, KEY, 31).unwrap();
        assert_eq!(replaced.replace("\"31\"", "\"1\""), crlf);

        let removed = remove_steam_number(&crlf, KEY).unwrap();
        assert_eq!(
            removed,
            CONFIG
                .replace("\t\t\t\t\"CellIDServerOverride\"\t\t\"1\"\n", "")
                .replace('\n', "\r\n")
        );

        let inserted = write_steam_number(&removed, KEY, 4).unwrap();
        assert!(inserted.contains("{\r\n\t\t\t\t\"CellIDServerOverride\"\t\t\"4\"\r\n"));
        assert!(!inserted.replace("\r\n", "").contains('\n'));
    }

    #[test]
    fn removes_the_whole_line_and_nothing_else() {
        let out = remove_steam_number(CONFIG, KEY).unwrap();
        assert_eq!(read_steam_value(&out, KEY), Ok(None));
        assert_eq!(
            out,
            CONFIG.replace("\t\t\t\t\"CellIDServerOverride\"\t\t\"1\"\n", "")
        );
        assert_eq!(remove_steam_number(&out, KEY).unwrap(), out);
    }

    #[test]
    fn removes_exactly_the_tokens_of_a_bare_value() {
        let glued = CONFIG.replace(
            "\"CellIDServerOverride\"\t\t\"1\"\n\t\t\t\t\"SentryFile\"",
            "\"CellIDServerOverride\"1\"\n\t\t\t\tSentryFile\"",
        );
        assert_eq!(read_steam_value(&glued, KEY), Ok(Some("1")));
        let out = remove_steam_number(&glued, KEY).unwrap();
        assert_eq!(out, glued.replace("\t\t\t\t\"CellIDServerOverride\"1", ""));
        assert_eq!(read_steam_value(&out, KEY), Ok(None));
    }

    #[test]
    fn refuses_a_value_that_is_not_a_plain_number() {
        let swallowed =
            CONFIG.replace("\"1\"\n\t\t\t\t\"SentryFile\"", "\"1\n\t\t\t\t\"SentryFile");
        assert_eq!(read_steam_value(&swallowed, KEY), Ok(Some("1\n\t\t\t\t")));
        assert_eq!(
            write_steam_number(&swallowed, KEY, 31),
            Err(VdfError::NotANumber)
        );
        assert_eq!(
            remove_steam_number(&swallowed, KEY),
            Err(VdfError::NotANumber)
        );
        let empty = CONFIG.replace(
            "\"CellIDServerOverride\"\t\t\"1\"",
            "\"CellIDServerOverride\"\t\t\"\"",
        );
        assert_eq!(
            write_steam_number(&empty, KEY, 31),
            Err(VdfError::NotANumber)
        );
    }

    #[test]
    fn matches_names_without_case() {
        let text = CONFIG.replace("\"Valve\"", "\"valve\"");
        assert_eq!(
            read_steam_value(&text, "cellidserveroverride"),
            Ok(Some("1"))
        );
    }

    #[test]
    fn replaces_every_duplicate() {
        let text = CONFIG.replace(
            "\t\t\t\t\"CurrentCellID\"",
            "\t\t\t\t\"CellIDServerOverride\"\t\t\"7\"\n\t\t\t\t\"CurrentCellID\"",
        );
        let out = write_steam_number(&text, KEY, 15).unwrap();
        assert_eq!(out.matches("\"CellIDServerOverride\"\t\t\"15\"").count(), 2);
    }

    #[test]
    fn ignores_braces_and_quotes_inside_strings() {
        let text = CONFIG.replace(
            "\"SentryFile\"\t\t\"C:\\\\Steam\\\\ssfn0\"",
            "\"SentryFile\"\t\t\"C:\\\\a{b}\\\"c\\\\\"",
        );
        assert_ne!(text, CONFIG);
        assert_eq!(read_steam_value(&text, KEY), Ok(Some("1")));
    }

    #[test]
    fn skips_comments() {
        let text = format!("// a note with a brace {{ in it\n{CONFIG}");
        assert_eq!(read_steam_value(&text, KEY), Ok(Some("1")));
    }

    #[test]
    fn rejects_broken_files() {
        let unclosed = CONFIG.trim_end().trim_end_matches('}');
        assert_eq!(read_steam_value(unclosed, KEY), Err(VdfError::Malformed));
        assert_eq!(read_steam_value("\"a\" \"b", KEY), Err(VdfError::Malformed));
        assert_eq!(read_steam_value("}", KEY), Err(VdfError::Malformed));
        assert_eq!(
            write_steam_number("\"InstallConfigStore\" { }", KEY, 1),
            Err(VdfError::NoSteamBlock)
        );
    }
}
