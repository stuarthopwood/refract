// Personal Agent character (spec 152): the AI Studio kit's emotion model, ported. The renderer only
// draws what `avatar:state` says; everything that decides the pose lives here.
pub mod driver;
pub mod emotion;
pub mod event;
pub mod manifest;
pub mod motion;
pub mod state_machine;
#[cfg(test)]
pub(crate) mod test_support;
mod text;

/// The cross-lane emotion-to-frame table the renderer's tests read too, so the two sides cannot drift.
#[cfg(test)]
pub(crate) fn contract_emotion_to_frame(
) -> std::collections::BTreeMap<emotion::AvatarEmotion, emotion::AvatarFrameKey> {
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Fixture {
        emotion_to_frame:
            std::collections::BTreeMap<emotion::AvatarEmotion, emotion::AvatarFrameKey>,
    }
    let raw = include_str!(
        "../../../specs/152-personal-agent-character-2512/contracts/emotion-to-frame.json"
    );
    serde_json::from_str::<Fixture>(raw)
        .expect("contract fixture parses")
        .emotion_to_frame
}
