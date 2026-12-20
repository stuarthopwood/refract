// The Gemini voices API: the prebuilt catalog for the picker, and one stored custom voice check.
// A malformed or `voicekey_` ID is refused here, so it never reaches a URL or the network.
use serde::Deserialize;

use super::errors::{detailed_message, map_failure, FailureDetail, TransportFailure};
use super::voice_id::{is_prebuilt_name, CustomVoiceId, VoiceIdError};
use super::{ApiKey, GeminiError};

/// A well-behaved catalog fits in one page; the cap stops a loop on a misbehaving server.
const MAX_PAGES: usize = 10;

/// One voice as Google describes it; only the fields Refract shows are read.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RawVoice {
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub display_name: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
}

/// One decoded `voices.list` page.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RawVoicePage {
    #[serde(default)]
    pub voices: Vec<RawVoice>,
    #[serde(default)]
    pub next_page_token: Option<String>,
}

/// Fetches voice pages and single voices; tests substitute canned answers.
#[allow(async_fn_in_trait)]
pub trait VoicesTransport {
    /// One page of the prebuilt catalog (`type=prebuilt`), continuing from `page_token`.
    async fn list_prebuilt_page(
        &self,
        key: &ApiKey,
        page_token: Option<&str>,
    ) -> Result<RawVoicePage, TransportFailure>;

    /// `GET voices/{id}`; `id` has already passed `CustomVoiceId::parse`.
    async fn get_voice(&self, key: &ApiKey, id: &str) -> Result<RawVoice, TransportFailure>;
}

/// A voice for a picker: the speaker ID, a label and an optional one-line descriptor.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VoiceInfo {
    pub id: String,
    pub display_name: String,
    pub descriptor: Option<String>,
}

/// The answer to "does this stored voice exist for this key".
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum VoiceLookup {
    Found(VoiceInfo),
    /// Google answered 404: the ID is well formed but unknown to this key.
    Unknown,
}

/// Why a voice lookup failed.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum VoiceLookupError {
    /// The ID was refused before any request was made.
    #[error("{}", .0.message())]
    BadId(VoiceIdError),
    /// Google did not answer with the voice. The message names the status and Google's reason; no
    /// model applies, since this is the voices endpoint.
    #[error("{}", detailed_message(.error, "", .detail))]
    Failed {
        error: GeminiError,
        detail: FailureDetail,
    },
}

/// Lists and checks voices for a stored key through any transport.
pub struct GeminiVoices<T> {
    key: ApiKey,
    transport: T,
}

impl<T: VoicesTransport> GeminiVoices<T> {
    /// A voices client that signs every request with `key`.
    pub fn new(key: ApiKey, transport: T) -> Self {
        Self { key, transport }
    }

    /// Every prebuilt voice in API order (up to the page cap); entries with an unusable ID are skipped.
    pub async fn list_prebuilt(&self) -> Result<Vec<VoiceInfo>, GeminiError> {
        let mut voices = Vec::new();
        let mut token: Option<String> = None;
        for _ in 0..MAX_PAGES {
            let page = self
                .transport
                .list_prebuilt_page(&self.key, token.as_deref())
                .await
                .map_err(|failure| map_failure(&failure, self.key.expose()))?;
            voices.extend(page.voices.into_iter().filter_map(|raw| {
                let id = raw
                    .id
                    .as_deref()
                    .filter(|id| is_prebuilt_name(id))?
                    .to_owned();
                Some(info(raw, id))
            }));
            match page.next_page_token.filter(|next| !next.is_empty()) {
                Some(next) => token = Some(next),
                None => break,
            }
        }
        Ok(voices)
    }

    /// Checks a stored custom voice: `Found`, `Unknown` on 404, or the mapped error.
    pub async fn get_voice(&self, id: &str) -> Result<VoiceLookup, VoiceLookupError> {
        let id = CustomVoiceId::parse(id).map_err(VoiceLookupError::BadId)?;
        match self.transport.get_voice(&self.key, id.as_str()).await {
            Ok(raw) => Ok(VoiceLookup::Found(info(raw, id.as_str().to_owned()))),
            Err(TransportFailure::Http { status: 404, .. }) => Ok(VoiceLookup::Unknown),
            Err(failure) => Err(VoiceLookupError::Failed {
                error: map_failure(&failure, self.key.expose()),
                detail: FailureDetail::from_failure(&failure, self.key.expose()),
            }),
        }
    }
}

/// The label falls back to the ID; a blank descriptor is none.
fn info(raw: RawVoice, id: String) -> VoiceInfo {
    let display_name = raw
        .display_name
        .map(|name| name.trim().to_owned())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| id.clone());
    let descriptor = raw
        .description
        .map(|text| text.trim().to_owned())
        .filter(|text| !text.is_empty());
    VoiceInfo {
        id,
        display_name,
        descriptor,
    }
}

#[cfg(test)]
#[path = "voices.test.rs"]
mod tests;
