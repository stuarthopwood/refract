# Contract: voice usage recorder (Rust)

Module `src-tauri/src/usage/voice_recorder.rs`. Called by this slice (local paths), #2932 (Gemini Dictation, Spoken replies) and #2504 (Live). Additive only; the signatures below are the contract.

```rust
pub struct VoiceUsageRecorder { /* handle to the usage-ingest channel and a Clock */ }

impl VoiceUsageRecorder {
    /// Opens a row (end reason `error` until finished) and returns its id.
    pub fn start(&self, mode: VoiceMode, provider: VoiceProvider, model: &str) -> RowId;
    /// Upserts the latest cumulative counts and seconds; recomputes cost.
    pub fn update(&self, id: RowId, audio_seconds: f64, counts: VoiceCounts);
    /// Sets the end reason and the final seconds; recomputes cost.
    pub fn finish(&self, id: RowId, audio_seconds: f64, counts: VoiceCounts, reason: EndReason);
    /// One-shot start + finish for Dictation, Spoken replies and local use.
    pub fn record(&self, mode: VoiceMode, provider: VoiceProvider, model: &str,
                  audio_seconds: f64, counts: VoiceCounts, reason: EndReason);
}

/// Parses a Gemini `usageMetadata` JSON object (Live or generateContent) into typed counts.
pub fn parse_usage_metadata(value: &serde_json::Value) -> VoiceCounts;
```

Rules:
- Fire-and-forget: methods never block the audio path and never panic; a full or closed channel is logged and dropped.
- `update` replaces counts (cumulative), it does not add (D11).
- Local rows: `provider = Local`, counts all 0, cost stored 0.
- Unknown model: cost `NULL`.
- Callers pass no transcript, audio, voice ID or key; the API cannot carry them.
- Tests use `FakeClock` and fake `serde_json` usage metadata.

## Merge-order rule (pairwise, never stubbed)

- Dictation and Spoken replies on Gemini (pair #2933 + #2932): whichever of those two merges second wires the `voice_recorder` calls for #2932's path.
- Live (pair #2933 + #2504): whichever of those two merges second wires the calls for #2504's path.
- #2932 and #2504 never wire each other's paths. If #2933 merges before both, each wires its own path; if #2933 merges after one, #2933 wires that one's path in its PR.
- Nobody stubs or no-ops the call.
