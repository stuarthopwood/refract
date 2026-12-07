use serde::{Deserialize, Serialize};

/// Poses that persist until the Session's state changes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RestEmotion {
    Idle,
    Listening,
    Thinking,
    Working,
    Waiting,
    Concerned,
    Sleepy,
}

/// Short expressions that decay back to the rest pose. Nothing raises one in v1 (#2513 does).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReactionEmotion {
    Happy,
    Excited,
    Amused,
    Smug,
    Confused,
    Sad,
    Surprised,
}

/// The 14-emotion union; serializes exactly like the renderer's `AvatarEmotion`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AvatarEmotion {
    Idle,
    Listening,
    Thinking,
    Working,
    Waiting,
    Concerned,
    Sleepy,
    Happy,
    Excited,
    Amused,
    Smug,
    Confused,
    Sad,
    Surprised,
}

/// The six bundled base frames; several emotions share one.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AvatarFrameKey {
    Idle,
    Working,
    Thinking,
    Excited,
    Surprised,
    Concerned,
}

impl From<RestEmotion> for AvatarEmotion {
    fn from(value: RestEmotion) -> Self {
        match value {
            RestEmotion::Idle => Self::Idle,
            RestEmotion::Listening => Self::Listening,
            RestEmotion::Thinking => Self::Thinking,
            RestEmotion::Working => Self::Working,
            RestEmotion::Waiting => Self::Waiting,
            RestEmotion::Concerned => Self::Concerned,
            RestEmotion::Sleepy => Self::Sleepy,
        }
    }
}

impl From<ReactionEmotion> for AvatarEmotion {
    fn from(value: ReactionEmotion) -> Self {
        match value {
            ReactionEmotion::Happy => Self::Happy,
            ReactionEmotion::Excited => Self::Excited,
            ReactionEmotion::Amused => Self::Amused,
            ReactionEmotion::Smug => Self::Smug,
            ReactionEmotion::Confused => Self::Confused,
            ReactionEmotion::Sad => Self::Sad,
            ReactionEmotion::Surprised => Self::Surprised,
        }
    }
}

impl ReactionEmotion {
    /// How long the reaction shows before Rust emits the return-to-rest snapshot.
    pub const fn default_ttl_ms(self) -> u64 {
        match self {
            Self::Happy => 2_200,
            Self::Excited => 2_800,
            Self::Amused => 2_400,
            Self::Smug => 2_400,
            Self::Confused => 2_600,
            Self::Sad => 3_000,
            Self::Surprised => 1_900,
        }
    }
}

impl AvatarEmotion {
    pub const ALL: [Self; 14] = [
        Self::Idle,
        Self::Listening,
        Self::Thinking,
        Self::Working,
        Self::Waiting,
        Self::Concerned,
        Self::Sleepy,
        Self::Happy,
        Self::Excited,
        Self::Amused,
        Self::Smug,
        Self::Confused,
        Self::Sad,
        Self::Surprised,
    ];

    /// The kit's table; the bundled manifest repeats it and a test pins the two together.
    pub const fn frame_key(self) -> AvatarFrameKey {
        match self {
            Self::Idle | Self::Happy | Self::Listening | Self::Sleepy => AvatarFrameKey::Idle,
            Self::Working => AvatarFrameKey::Working,
            Self::Thinking | Self::Waiting | Self::Smug => AvatarFrameKey::Thinking,
            Self::Excited | Self::Amused => AvatarFrameKey::Excited,
            Self::Surprised | Self::Confused => AvatarFrameKey::Surprised,
            Self::Concerned | Self::Sad => AvatarFrameKey::Concerned,
        }
    }

    pub const fn is_reaction(self) -> bool {
        matches!(
            self,
            Self::Happy
                | Self::Excited
                | Self::Amused
                | Self::Smug
                | Self::Confused
                | Self::Sad
                | Self::Surprised
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn json_serialization_matches_typescript_literals() {
        assert_eq!(
            serde_json::to_string(&AvatarEmotion::Surprised).unwrap(),
            "\"surprised\""
        );
        let parsed: AvatarEmotion = serde_json::from_str("\"working\"").unwrap();
        assert_eq!(parsed, AvatarEmotion::Working);
        assert_eq!(parsed.frame_key(), AvatarFrameKey::Working);
        assert_eq!(
            serde_json::to_string(&AvatarFrameKey::Concerned).unwrap(),
            "\"concerned\""
        );
    }

    #[test]
    fn every_emotion_round_trips_through_its_wire_name() {
        for emotion in AvatarEmotion::ALL {
            let wire = serde_json::to_string(&emotion).unwrap();
            assert_eq!(
                serde_json::from_str::<AvatarEmotion>(&wire).unwrap(),
                emotion
            );
        }
        let distinct: std::collections::BTreeSet<_> = AvatarEmotion::ALL.into_iter().collect();
        assert_eq!(distinct.len(), 14);
    }

    #[test]
    fn unknown_emotion_strings_fail_to_parse() {
        for bad in ["\"ecstatic\"", "\"Idle\"", "\"\"", "7"] {
            assert!(serde_json::from_str::<AvatarEmotion>(bad).is_err(), "{bad}");
        }
        assert!(serde_json::from_str::<RestEmotion>("\"happy\"").is_err());
        assert!(serde_json::from_str::<ReactionEmotion>("\"idle\"").is_err());
        assert!(serde_json::from_str::<AvatarFrameKey>("\"sleepy\"").is_err());
    }

    #[test]
    fn rest_and_reaction_convert_to_the_same_wire_name() {
        for (rest, emotion) in [
            (RestEmotion::Listening, AvatarEmotion::Listening),
            (RestEmotion::Sleepy, AvatarEmotion::Sleepy),
        ] {
            assert_eq!(AvatarEmotion::from(rest), emotion);
            assert_eq!(
                serde_json::to_string(&rest).unwrap(),
                serde_json::to_string(&emotion).unwrap()
            );
        }
        assert_eq!(
            AvatarEmotion::from(ReactionEmotion::Sad),
            AvatarEmotion::Sad
        );
        assert!(AvatarEmotion::Sad.is_reaction());
        assert!(!AvatarEmotion::Sleepy.is_reaction());
    }

    #[test]
    fn frame_table_matches_the_cross_lane_contract() {
        let contract = crate::avatar::contract_emotion_to_frame();
        assert_eq!(contract.len(), 14);
        for emotion in AvatarEmotion::ALL {
            assert_eq!(contract[&emotion], emotion.frame_key(), "{emotion:?}");
        }
    }

    #[test]
    fn reaction_ttls_are_positive_and_bounded() {
        for reaction in [
            ReactionEmotion::Happy,
            ReactionEmotion::Excited,
            ReactionEmotion::Amused,
            ReactionEmotion::Smug,
            ReactionEmotion::Confused,
            ReactionEmotion::Sad,
            ReactionEmotion::Surprised,
        ] {
            assert!(
                (1_000..=5_000).contains(&reaction.default_ttl_ms()),
                "{reaction:?}"
            );
        }
    }
}
