use std::sync::Mutex;

use super::super::audio::encode_wav;
use super::*;

const KEY: &str = "sk-secret-key-123";
const CUSTOM: &str = "voice_testfixture1";

/// Hands back one queued answer and records every request it was asked to send.
struct Fake {
    reply: Mutex<Option<Result<SpeechResponse, TransportFailure>>>,
    seen: Mutex<Vec<(String, Value)>>,
}

impl Fake {
    fn new(reply: Result<SpeechResponse, TransportFailure>) -> Self {
        Self {
            reply: Mutex::new(Some(reply)),
            seen: Mutex::new(Vec::new()),
        }
    }
}

impl SpeechTransport for &Fake {
    async fn generate(
        &self,
        _key: &ApiKey,
        model: &str,
        body: &Value,
    ) -> Result<SpeechResponse, TransportFailure> {
        self.seen
            .lock()
            .unwrap()
            .push((model.to_owned(), body.clone()));
        self.reply.lock().unwrap().take().expect("one reply queued")
    }
}

fn client(fake: &Fake) -> GeminiClient<&Fake> {
    GeminiClient::new(ApiKey::new(KEY).unwrap(), fake)
}

fn response(value: Value) -> SpeechResponse {
    serde_json::from_value(value).unwrap()
}

fn audio_response(mime: &str, bytes: &[u8]) -> SpeechResponse {
    response(json!({
        "candidates": [{ "content": { "parts": [{
            "inlineData": { "mimeType": mime, "data": BASE64.encode(bytes) }
        }] } }],
        "usageMetadata": { "promptTokenCount": 7, "candidatesTokenCount": 120 },
    }))
}

fn http(status: u16, body: &str) -> TransportFailure {
    TransportFailure::Http {
        status,
        body: body.to_owned(),
    }
}

async fn failure_for(voice: &str, failure: TransportFailure) -> GeminiError {
    let fake = Fake::new(Err(failure));
    client(&fake)
        .synthesize("gemini-3.8-flash-tts", voice, "Hello.")
        .await
        .unwrap_err()
        .error
}

#[tokio::test]
async fn the_voice_is_in_the_speech_config_and_not_in_the_prompt() {
    let fake = Fake::new(Ok(audio_response(
        "audio/wav",
        &encode_wav(24_000, &[0; 48]),
    )));
    client(&fake)
        .synthesize("gemini-3.8-flash-tts", CUSTOM, "Say this sentence.")
        .await
        .unwrap();
    let seen = fake.seen.lock().unwrap();
    let (model, body) = &seen[0];
    assert_eq!(model, "gemini-3.8-flash-tts");
    assert_eq!(body["contents"][0]["role"], "user");
    assert_eq!(
        body["contents"][0]["parts"][0]["text"],
        "Say this sentence."
    );
    assert!(!body["contents"].to_string().contains("testfixture1"));
    assert_eq!(
        body["generationConfig"]["responseModalities"],
        json!(["AUDIO"])
    );
    assert_eq!(
        body.pointer("/generationConfig/speechConfig/voiceConfig/voice"),
        Some(&json!(CUSTOM))
    );
}

#[tokio::test]
async fn a_prebuilt_voice_name_is_sent_as_given() {
    let fake = Fake::new(Ok(audio_response(
        "audio/wav",
        &encode_wav(24_000, &[0; 48]),
    )));
    client(&fake)
        .synthesize("gemini-3.8-flash-tts", "Kore", "Hi.")
        .await
        .unwrap();
    let seen = fake.seen.lock().unwrap();
    assert_eq!(
        seen[0]
            .1
            .pointer("/generationConfig/speechConfig/voiceConfig/voice"),
        Some(&json!("Kore"))
    );
}

#[tokio::test]
async fn a_wav_answer_decodes_to_pcm_with_its_seconds_and_raw_usage() {
    let pcm: Vec<u8> = (0..48).collect();
    let fake = Fake::new(Ok(audio_response("audio/wav", &encode_wav(24_000, &pcm))));
    let audio = client(&fake)
        .synthesize("gemini-3.8-flash-tts", "Kore", "Hi.")
        .await
        .unwrap();
    assert_eq!(audio.model, "gemini-3.8-flash-tts");
    assert_eq!(audio.clip.sample_rate, 24_000);
    assert_eq!(audio.clip.pcm, pcm);
    assert!((audio.audio_seconds - 24.0 / 24_000.0).abs() < 1e-9);
    assert_eq!(
        audio.usage_metadata,
        Some(json!({ "promptTokenCount": 7, "candidatesTokenCount": 120 }))
    );
}

#[tokio::test]
async fn an_l16_answer_takes_its_rate_from_the_mime_type() {
    let fake = Fake::new(Ok(audio_response(
        "audio/L16;codec=pcm;rate=16000",
        &[0u8; 32_000],
    )));
    let audio = client(&fake)
        .synthesize("gemini-3.8-flash-tts", "Kore", "Hi.")
        .await
        .unwrap();
    assert_eq!(audio.clip.sample_rate, 16_000);
    assert!((audio.audio_seconds - 1.0).abs() < 1e-9);
}

#[tokio::test]
async fn an_answer_without_usage_has_none() {
    let reply = response(json!({
        "candidates": [{ "content": { "parts": [{
            "inlineData": { "mimeType": "audio/L16", "data": BASE64.encode([0u8; 4]) }
        }] } }],
    }));
    let fake = Fake::new(Ok(reply));
    let audio = client(&fake)
        .synthesize("gemini-3.8-flash-tts", "Kore", "Hi.")
        .await
        .unwrap();
    assert_eq!(audio.usage_metadata, None);
}

#[tokio::test]
async fn a_failed_synthesis_reports_the_model_and_zero_seconds_without_usage() {
    let fake = Fake::new(Err(TransportFailure::Network));
    let failed = client(&fake)
        .synthesize("gemini-3.8-flash-tts", "Kore", "Hi.")
        .await
        .unwrap_err();
    assert_eq!(failed.error, GeminiError::Offline);
    assert_eq!(failed.model, "gemini-3.8-flash-tts");
    assert_eq!(failed.audio_seconds, 0.0);
    assert_eq!(failed.usage_metadata, None);
}

#[tokio::test]
async fn an_unreadable_audio_answer_keeps_the_usage_google_returned() {
    let reply = response(json!({
        "candidates": [{ "content": { "parts": [{ "text": "no audio" }] } }],
        "usageMetadata": { "promptTokenCount": 9 },
    }));
    let fake = Fake::new(Ok(reply));
    let failed = client(&fake)
        .synthesize("gemini-3.8-flash-tts", "Kore", "Hi.")
        .await
        .unwrap_err();
    assert_eq!(failed.error, GeminiError::UnreadableAudio);
    assert_eq!(failed.model, "gemini-3.8-flash-tts");
    assert_eq!(failed.audio_seconds, 0.0);
    assert_eq!(
        failed.usage_metadata,
        Some(json!({ "promptTokenCount": 9 }))
    );
}

#[tokio::test]
async fn an_answer_with_no_inline_data_is_unreadable_audio() {
    for reply in [
        json!({ "candidates": [{ "content": { "parts": [{ "text": "no audio" }] } }] }),
        json!({ "candidates": [{ "content": { "parts": [] } }] }),
        json!({ "candidates": [{}] }),
        json!({ "candidates": [] }),
        json!({}),
    ] {
        let fake = Fake::new(Ok(response(reply.clone())));
        let error = client(&fake)
            .synthesize("gemini-3.8-flash-tts", "Kore", "Hi.")
            .await
            .unwrap_err()
            .error;
        assert_eq!(error, GeminiError::UnreadableAudio, "{reply}");
    }
}

#[tokio::test]
async fn bad_base64_and_unsupported_audio_are_unreadable() {
    let bad_base64 = response(json!({ "candidates": [{ "content": { "parts": [{
        "inlineData": { "mimeType": "audio/wav", "data": "!!not base64!!" }
    }] } }] }));
    let mp3 = audio_response("audio/mpeg", b"ID3 not pcm");
    for reply in [bad_base64, mp3] {
        let fake = Fake::new(Ok(reply));
        let error = client(&fake)
            .synthesize("gemini-3.8-flash-tts", "Kore", "Hi.")
            .await
            .unwrap_err()
            .error;
        assert_eq!(error, GeminiError::UnreadableAudio);
    }
}

#[tokio::test]
async fn audio_longer_than_sixty_seconds_is_too_large() {
    let sixty_one_seconds = vec![0u8; 24_000 * 61 * 2];
    let fake = Fake::new(Ok(audio_response(
        "audio/L16;rate=24000",
        &sixty_one_seconds,
    )));
    let error = client(&fake)
        .synthesize("gemini-3.8-flash-tts", "Kore", "Hi.")
        .await
        .unwrap_err()
        .error;
    assert_eq!(error, GeminiError::AudioTooLarge);
}

#[tokio::test]
async fn an_oversized_base64_payload_is_refused_before_decoding() {
    let huge = response(json!({ "candidates": [{ "content": { "parts": [{
        "inlineData": { "mimeType": "audio/wav", "data": "A".repeat(MAX_BASE64_CHARS + 1) }
    }] } }] }));
    let fake = Fake::new(Ok(huge));
    let error = client(&fake)
        .synthesize("gemini-3.8-flash-tts", "Kore", "Hi.")
        .await
        .unwrap_err()
        .error;
    assert_eq!(error, GeminiError::AudioTooLarge);
}

#[tokio::test]
async fn a_refused_custom_voice_maps_to_the_tier_error() {
    let fixture = include_str!("fixtures/speech_custom_voice_refused.json");
    assert_eq!(
        failure_for(CUSTOM, http(403, fixture)).await,
        GeminiError::CustomVoiceUnavailable
    );
}

#[tokio::test]
async fn the_same_refusal_for_a_prebuilt_voice_is_not_mapped() {
    let fixture = include_str!("fixtures/speech_custom_voice_refused.json");
    assert_eq!(
        failure_for("Kore", http(403, fixture)).await,
        GeminiError::InvalidKey
    );
}

#[tokio::test]
async fn transport_failures_map_to_their_typed_errors() {
    assert_eq!(
        failure_for("Kore", http(401, "")).await,
        GeminiError::InvalidKey
    );
    assert_eq!(
        failure_for("Kore", http(403, "")).await,
        GeminiError::InvalidKey
    );
    assert!(matches!(
        failure_for("Kore", http(429, r#"{"error":{"message":"quota"}}"#)).await,
        GeminiError::RateLimited { reason } if reason == "quota"
    ));
    assert_eq!(
        failure_for("Kore", TransportFailure::Network).await,
        GeminiError::Offline
    );
    assert_eq!(
        failure_for("Kore", http(500, "")).await,
        GeminiError::Other { status: 500 }
    );
    assert_eq!(
        failure_for("Kore", TransportFailure::Malformed).await,
        GeminiError::MalformedResponse
    );
}

#[tokio::test]
async fn the_key_never_appears_in_an_error_display_or_debug() {
    let echoing = format!(r#"{{"error":{{"message":"bad {KEY} voice {CUSTOM}"}}}}"#);
    let cases = [
        (CUSTOM, http(429, &echoing)),
        (CUSTOM, http(400, &echoing)),
        ("Kore", http(500, &echoing)),
        ("Kore", http(401, &echoing)),
        ("Kore", TransportFailure::Network),
    ];
    for (voice, failure) in cases {
        let error = failure_for(voice, failure.clone()).await;
        assert!(!format!("{error}").contains(KEY), "{failure:?}");
        assert!(!format!("{error:?}").contains(KEY), "{failure:?}");
    }
}

#[tokio::test]
async fn an_unsafe_model_or_voice_is_refused_before_any_request() {
    let cases = [
        ("bad model/../x", "Kore"),
        ("gemini-3.8-flash-tts", "voicekey_abc123"),
        ("gemini-3.8-flash-tts", "voice_"),
        ("gemini-3.8-flash-tts", "voice_bad id"),
        ("gemini-3.8-flash-tts", "Ko re"),
        ("gemini-3.8-flash-tts", ""),
    ];
    for (model, voice) in cases {
        let fake = Fake::new(Err(TransportFailure::Network));
        let error = client(&fake)
            .synthesize(model, voice, "Hi.")
            .await
            .unwrap_err()
            .error;
        assert_eq!(error, GeminiError::ClientSetup, "{model} {voice}");
        assert!(fake.seen.lock().unwrap().is_empty(), "{model} {voice}");
    }
}
