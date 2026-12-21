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
}
