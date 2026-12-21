// The optional `motion` block of a character manifest: which idle movement the renderer plays.
use serde::{Deserialize, Serialize};

/// The idle movement; unknown values fail to parse, so a pack cannot ask for an effect the
/// renderer does not have.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum IdleMotion {
    None,
    Breathe,
    #[default]
    Float,
    Sway,
}

fn blink_by_default() -> bool {
    true
}

/// An absent block, or an absent field, means float and blink.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AvatarMotion {
    #[serde(default)]
    pub idle: IdleMotion,
    #[serde(default = "blink_by_default")]
    pub blink: bool,
}

impl Default for AvatarMotion {
    fn default() -> Self {
        Self {
            idle: IdleMotion::default(),
            blink: blink_by_default(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn parse(value: serde_json::Value) -> Result<AvatarMotion, serde_json::Error> {
        serde_json::from_value(value)
    }

    #[test]
    fn every_idle_value_and_the_blink_flag_are_read() {
        for (wire, idle) in [
            ("none", IdleMotion::None),
            ("breathe", IdleMotion::Breathe),
            ("float", IdleMotion::Float),
            ("sway", IdleMotion::Sway),
        ] {
            let motion = parse(json!({ "idle": wire, "blink": false })).unwrap();
            assert_eq!(motion, AvatarMotion { idle, blink: false });
        }
    }

    #[test]
    fn an_absent_field_reads_float_and_blink() {
        assert_eq!(parse(json!({})).unwrap(), AvatarMotion::default());
        assert_eq!(
            parse(json!({ "idle": "sway" })).unwrap(),
            AvatarMotion {
                idle: IdleMotion::Sway,
                blink: true
            }
        );
        assert_eq!(
            parse(json!({ "blink": false })).unwrap(),
            AvatarMotion {
                idle: IdleMotion::Float,
                blink: false
            }
        );
        assert_eq!(AvatarMotion::default().idle, IdleMotion::Float);
        assert!(AvatarMotion::default().blink);
    }

    #[test]
    fn an_unknown_idle_value_a_wrong_type_or_an_unknown_field_is_rejected() {
        for bad in [
            json!({ "idle": "spin" }),
            json!({ "idle": "Float" }),
            json!({ "idle": 1 }),
            json!({ "blink": "yes" }),
            json!({ "bounce": true }),
            json!(null),
        ] {
            assert!(parse(bad.clone()).is_err(), "{bad}");
        }
    }

    #[test]
    fn the_wire_form_is_lowercase() {
        let wire = serde_json::to_value(AvatarMotion::default()).unwrap();
        assert_eq!(wire, json!({ "idle": "float", "blink": true }));
    }
}
