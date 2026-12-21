// Display text in a pack manifest is untrusted: control, line-break and invisible direction characters could spoof the picker.

/// True for a control, soft hyphen, line or paragraph separator, zero-width, bidi format or tag character.
pub(super) fn has_hidden_char(text: &str) -> bool {
    text.chars().any(|c| {
        c.is_control()
            || matches!(
                c,
                '\u{00AD}'
                    | '\u{061C}'
                    | '\u{200B}'..='\u{200F}'
                    | '\u{2028}'..='\u{202E}'
                    | '\u{2060}'..='\u{2064}'
                    | '\u{2066}'..='\u{206F}'
                    | '\u{FEFF}'
                    | '\u{E0000}'..='\u{E007F}'
            )
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::avatar::manifest::bundled_catalog;

    fn rejected_field(name: &str, short_name: &str) -> Option<String> {
        let mut manifest = bundled_catalog().characters[0].clone();
        manifest.name = name.to_string();
        manifest.short_name = short_name.to_string();
        manifest.validate().err().map(|err| err.field)
    }

    #[test]
    fn a_name_or_short_name_with_a_hidden_character_is_rejected() {
        for hidden in [
            "\n",
            "\u{202E}",
            "\u{200D}",
            "\u{200B}",
            "\u{FEFF}",
            "\u{0007}",
            "\u{00AD}",
            "\u{061C}",
            "\u{206A}",
            "\u{E0041}",
        ] {
            let spoofed = format!("Ri{hidden}vet");
            assert_eq!(
                rejected_field(&spoofed, "Rivet").as_deref(),
                Some("name"),
                "name {hidden:?}"
            );
            assert_eq!(
                rejected_field("Rivet character", &spoofed).as_deref(),
                Some("shortName"),
                "shortName {hidden:?}"
            );
        }
    }

    #[test]
    fn plain_and_accented_names_pass() {
        assert_eq!(rejected_field("Rivet character", "Rivet"), None);
        assert_eq!(rejected_field("Zoë the robot", "Zoë"), None);
    }

    #[test]
    fn the_hidden_set_covers_both_ends_of_each_range() {
        for code in [
            0x00AD, 0x061C, 0x200B, 0x200F, 0x2028, 0x202E, 0x2060, 0x2064, 0x2066, 0x206A, 0x206F,
            0xFEFF, 0xE0000, 0xE007F,
        ] {
            let c = char::from_u32(code).unwrap();
            assert!(has_hidden_char(&c.to_string()), "{code:#X}");
        }
        for code in [
            0x00AC, 0x00AE, 0x061B, 0x061D, 0x200A, 0x2010, 0x202F, 0x205F, 0x2065, 0x2070,
            0xDFFFF, 0xE0080,
        ] {
            let c = char::from_u32(code).unwrap();
            assert!(!has_hidden_char(&c.to_string()), "{code:#X}");
        }
    }

    /// The renderer's copy of the hidden set; Rust is the authority it must match.
    const TS_MANIFEST: &str =
        include_str!("../../../src/renderer/features/character/validateManifest.ts");

    fn escape_code_point(chars: &[char], at: &mut usize) -> u32 {
        assert_eq!(chars[*at], '\\', "expected an escape at {at}");
        assert_eq!(chars[*at + 1], 'u', "only \\u escapes are supported");
        *at += 2;
        let (digits, next) = if chars[*at] == '{' {
            let close = chars[*at..].iter().position(|&c| c == '}').unwrap() + *at;
            (chars[*at + 1..close].iter().collect::<String>(), close + 1)
        } else {
            (chars[*at..*at + 4].iter().collect::<String>(), *at + 4)
        };
        *at = next;
        u32::from_str_radix(&digits, 16).unwrap_or_else(|_| panic!("bad code point `{digits}`"))
    }

    /// Reads one class member: `\p{Cc}` (the C0 and C1 controls) or a code point with an optional `-` range.
    fn class_member(chars: &[char], at: &mut usize) -> Vec<(u32, u32)> {
        let control: Vec<char> = "\\p{Cc}".chars().collect();
        if chars[*at..].starts_with(&control) {
            *at += control.len();
            return vec![(0x00, 0x1F), (0x7F, 0x9F)];
        }
        let low = escape_code_point(chars, at);
        if chars.get(*at) == Some(&'-') {
            *at += 1;
            return vec![(low, escape_code_point(chars, at))];
        }
        vec![(low, low)]
    }

    fn ts_hidden_ranges() -> Vec<(u32, u32)> {
        let marker = "const HIDDEN_CHARS = /[";
        let start = TS_MANIFEST
            .find(marker)
            .unwrap_or_else(|| panic!("HIDDEN_CHARS is missing from validateManifest.ts"))
            + marker.len();
        let end = start
            + TS_MANIFEST[start..]
                .find("]/u")
                .unwrap_or_else(|| panic!("HIDDEN_CHARS class has no closing `]/u`"));
        let chars: Vec<char> = TS_MANIFEST[start..end].chars().collect();
        let mut ranges = Vec::new();
        let mut at = 0;
        while at < chars.len() {
            ranges.extend(class_member(&chars, &mut at));
        }
        assert!(ranges.len() > 10, "parsed too few ranges: {ranges:?}");
        ranges
    }

    #[test]
    fn the_typescript_hidden_set_matches_the_rust_one_for_every_code_point() {
        let ranges = ts_hidden_ranges();
        for code in 0..=0x10FFFF_u32 {
            let Some(c) = char::from_u32(code) else {
                continue;
            };
            let in_ts = ranges
                .iter()
                .any(|&(low, high)| (low..=high).contains(&code));
            assert_eq!(
                has_hidden_char(c.encode_utf8(&mut [0; 4])),
                in_ts,
                "{code:#X}: Rust and validateManifest.ts disagree"
            );
        }
    }
}
