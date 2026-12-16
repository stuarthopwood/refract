use std::sync::Mutex;

use super::super::audio::encode_wav;
use super::*;

const KEY: &str = "sk-secret";

/// Serves queued answers in order and records the model and body of every request.
struct Fake {
    replies: Mutex<Vec<Result<Value, TransportFailure>>>,
    calls: Mutex<Vec<(String, Value)>>,
}

impl Fake {
    fn new(replies: Vec<Result<Value, TransportFailure>>) -> Self {
        Self {
            replies: Mutex::new(replies),
            calls: Mutex::new(Vec::new()),
        }
    }

    fn answering(fixture: &str) -> Self {
        Self::new(vec![Ok(serde_json::from_str(fixture).unwrap())])
    }

    fn call_count(&self) -> usize {
        self.calls.lock().unwrap().len()
    }
}

impl TranscribeTransport for &Fake {
    async fn generate(
        &self,
        _key: &ApiKey,
        model: &str,
        body: &Value,
    ) -> Result<Value, TransportFailure> {
        self.calls
            .lock()
            .unwrap()
            .push((model.to_owned(), body.clone()));
        self.replies.lock().unwrap().remove(0)
    }
}

fn transcriber(fake: &Fake) -> GeminiTranscriber<&Fake> {
    GeminiTranscriber::new(ApiKey::new(KEY).unwrap(), fake)
}

/// Two seconds of silence at 16 kHz, the shape the dictation host uploads.
fn two_second_wav() -> Vec<u8> {
    encode_wav(16_000, &vec![0u8; 64_000])
}

fn http(status: u16, body: &str) -> TransportFailure {
    TransportFailure::Http {
        status,
        body: body.to_owned(),
    }
}

#[tokio::test]
async fn the_request_is_the_fixed_instruction_the_wav_and_the_chosen_model() {
    let fake = Fake::answering(include_str!("fixtures/transcribe_response.json"));
    let wav = two_second_wav();
    transcriber(&fake)
        .transcribe("gemini-transcribe-1", &wav)
        .await
        .unwrap();
    let calls = fake.calls.lock().unwrap();
    let (model, body) = &calls[0];
    assert_eq!(model, "gemini-transcribe-1");
    let content = &body["contents"][0];
    assert_eq!(content["role"], "user");
    assert_eq!(content["parts"][0]["text"], INSTRUCTION);
    assert_eq!(content["parts"][1]["inlineData"]["mimeType"], "audio/wav");
    let data = content["parts"][1]["inlineData"]["data"].as_str().unwrap();
    assert_eq!(BASE64.decode(data).unwrap(), wav);
    assert_eq!(content["parts"].as_array().unwrap().len(), 2);
    assert!(!body.to_string().contains(KEY));
}

#[tokio::test]
async fn the_answer_is_trimmed_and_carries_model_seconds_and_raw_usage() {
    let fake = Fake::answering(include_str!("fixtures/transcribe_response.json"));
    let transcript = transcriber(&fake)
        .transcribe("gemini-transcribe-1", &two_second_wav())
        .await
        .unwrap();
    assert_eq!(transcript.text, "Hello world.");
    assert_eq!(transcript.model, "gemini-transcribe-1");
    assert_eq!(transcript.audio_seconds, 2.0);
    let usage = transcript.usage_metadata.unwrap();
    assert_eq!(usage["totalTokenCount"], 86);
    assert_eq!(usage["promptTokensDetails"][1]["modality"], "AUDIO");
}

#[tokio::test]
async fn text_parts_are_joined_in_order() {
    let fake = Fake::answering(include_str!("fixtures/transcribe_multipart.json"));
    let transcript = transcriber(&fake)
        .transcribe("m", &two_second_wav())
        .await
        .unwrap();
    assert_eq!(transcript.text, "Hello, brave new world.");
}

#[tokio::test]
async fn a_clean_stop_with_no_text_is_an_empty_transcript_not_an_error() {
    let fake = Fake::answering(include_str!("fixtures/transcribe_empty.json"));
    let transcript = transcriber(&fake)
        .transcribe("m", &two_second_wav())
        .await
        .unwrap();
    assert_eq!(transcript.text, "");
    assert_eq!(transcript.usage_metadata.unwrap()["totalTokenCount"], 40);
}

#[tokio::test]
async fn a_missing_or_blocked_candidate_is_an_unreadable_answer() {
    let answers = [
        include_str!("fixtures/transcribe_blocked.json"),
        r#"{"candidates":[]}"#,
        r#"{}"#,
    ];
    for answer in answers {
        let fake = Fake::answering(answer);
        let err = transcriber(&fake)
            .transcribe("m", &two_second_wav())
            .await
            .unwrap_err()
            .error;
        assert_eq!(err, GeminiError::UnreadableAnswer, "{answer}");
    }
}

#[tokio::test]
async fn a_failed_transport_call_still_reports_the_model_and_the_clip_seconds_without_usage() {
    let fake = Fake::new(vec![Err(TransportFailure::Network)]);
    let failed = transcriber(&fake)
        .transcribe("gemini-transcribe-1", &two_second_wav())
        .await
        .unwrap_err();
    assert_eq!(failed.error, GeminiError::Offline);
    assert_eq!(failed.model, "gemini-transcribe-1");
    assert_eq!(failed.audio_seconds, 2.0);
    assert_eq!(failed.usage_metadata, None);
}

#[tokio::test]
async fn an_answer_that_is_unreadable_keeps_the_usage_google_returned() {
    let fake = Fake::answering(include_str!("fixtures/transcribe_blocked.json"));
    let failed = transcriber(&fake)
        .transcribe("m", &two_second_wav())
        .await
        .unwrap_err();
    assert_eq!(failed.error, GeminiError::UnreadableAnswer);
    assert_eq!(failed.model, "m");
    assert_eq!(failed.audio_seconds, 2.0);
    assert_eq!(failed.usage_metadata.unwrap()["totalTokenCount"], 40);
}

#[tokio::test]
async fn a_clip_refused_before_sending_reports_the_model_and_zero_seconds() {
    let fake = Fake::new(vec![]);
    let failed = transcriber(&fake)
        .transcribe("m", &vec![0u8; MAX_UPLOAD_BYTES + 1])
        .await
        .unwrap_err();
    assert_eq!(failed.error, GeminiError::AudioTooLarge);
    assert_eq!(failed.model, "m");
    assert_eq!(failed.audio_seconds, 0.0);
    assert_eq!(failed.usage_metadata, None);
}

#[tokio::test]
async fn a_clip_without_usage_metadata_reports_none() {
    let fake = Fake::answering(
        r#"{"candidates":[{"content":{"parts":[{"text":"hi"}]},"finishReason":"STOP"}]}"#,
    );
    let transcript = transcriber(&fake)
        .transcribe("m", &two_second_wav())
        .await
        .unwrap();
    assert_eq!(transcript.text, "hi");
    assert_eq!(transcript.usage_metadata, None);
}

#[tokio::test]
async fn audio_over_the_upload_cap_is_refused_before_anything_is_sent() {
    let fake = Fake::new(vec![]);
    let err = transcriber(&fake)
        .transcribe("m", &vec![0u8; MAX_UPLOAD_BYTES + 1])
        .await
        .unwrap_err()
        .error;
    assert_eq!(err, GeminiError::AudioTooLarge);
    assert_eq!(fake.call_count(), 0);
}

#[tokio::test]
async fn a_clip_at_the_cap_is_still_sent() {
    let samples = (MAX_UPLOAD_BYTES - WAV_HEADER_BYTES) / 2 * 2;
    let wav = encode_wav(16_000, &vec![0u8; samples]);
    assert_eq!(wav.len(), MAX_UPLOAD_BYTES);
    let fake = Fake::answering(include_str!("fixtures/transcribe_empty.json"));
    let transcript = transcriber(&fake).transcribe("m", &wav).await.unwrap();
    assert_eq!(fake.call_count(), 1);
    assert!(transcript.audio_seconds > 300.0);
}

#[tokio::test]
async fn bytes_that_are_not_a_timed_wav_are_refused_before_anything_is_sent() {
    let mut zero_rate = two_second_wav();
    zero_rate[24..28].copy_from_slice(&0u32.to_le_bytes());
    let no_samples = encode_wav(16_000, &[]);
    let not_wav = vec![7u8; 100];
    for bytes in [zero_rate, no_samples, not_wav, Vec::new()] {
        let fake = Fake::new(vec![]);
        let err = transcriber(&fake)
            .transcribe("m", &bytes)
            .await
            .unwrap_err()
            .error;
        assert_eq!(err, GeminiError::UnreadableAudio);
        assert_eq!(fake.call_count(), 0);
    }
}

#[tokio::test]
async fn failures_map_to_the_typed_errors() {
    let cases = [
        (http(401, ""), GeminiError::InvalidKey),
        (http(403, ""), GeminiError::InvalidKey),
        (TransportFailure::Network, GeminiError::Offline),
        (TransportFailure::Malformed, GeminiError::MalformedResponse),
        (http(500, "boom"), GeminiError::Other { status: 500 }),
    ];
    for (failure, expected) in cases {
        let fake = Fake::new(vec![Err(failure)]);
        let err = transcriber(&fake)
            .transcribe("m", &two_second_wav())
            .await
            .unwrap_err()
            .error;
        assert_eq!(err, expected);
    }
}

#[tokio::test]
async fn a_rate_limit_carries_a_reason_with_the_key_scrubbed() {
    let body = format!(r#"{{"error":{{"message":"quota exceeded for key {KEY}"}}}}"#);
    let fake = Fake::new(vec![Err(http(429, &body))]);
    let err = transcriber(&fake)
        .transcribe("m", &two_second_wav())
        .await
        .unwrap_err()
        .error;
    let GeminiError::RateLimited { reason } = &err else {
        panic!("expected a rate limit, got {err:?}");
    };
    assert!(reason.contains("quota exceeded"));
    assert!(!format!("{err} {err:?}").contains(KEY));
}

#[tokio::test]
async fn no_error_ever_shows_the_key() {
    let leaky = format!("{KEY} https://example.test/?key={KEY}");
    let failures = [
        http(400, &leaky),
        http(401, &leaky),
        http(500, &leaky),
        http(429, &leaky),
    ];
    for failure in failures {
        let fake = Fake::new(vec![Err(failure)]);
        let err = transcriber(&fake)
            .transcribe("m", &two_second_wav())
            .await
            .unwrap_err()
            .error;
        assert!(!format!("{err} {err:?}").contains(KEY), "{err:?}");
    }
}
