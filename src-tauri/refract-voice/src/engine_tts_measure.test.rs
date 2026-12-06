//! First-audio, real-time-factor and memory measurements of the real PocketTTS model. Nothing here
//! asserts a speed, because the numbers belong to the machine; the test prints one `measure:` line
//! per fact. Run: `REFRACT_TTS_MODEL_DIR=... REFRACT_SHERPA_DLL=... REFRACT_TTS_CLIP=...
//! [REFRACT_VOICE_MODEL_DIR=<speech-to-text model>] cargo test -p refract-voice measure -- --ignored --nocapture`.

use std::path::{Path, PathBuf};

use super::*;
use crate::engine::{Recognizer, SherpaRecognizer};

const TWO_SENTENCES: [&str; 2] = [
    "The build finished without errors.",
    "Two tests were skipped, and one file changed since the last run, so check the report.",
];

const SIX_SENTENCES: [&str; 6] = [
    "I checked the branch you asked about.",
    "It is two commits ahead of main and has no conflicts.",
    "The unit tests pass, and the one skipped test needs a model that is not installed here.",
    "Linting reports no warnings in the changed files.",
    "The pull request description still mentions the old file name.",
    "Once you fix that line, the branch is ready to merge.",
];

// Layout of PROCESS_MEMORY_COUNTERS_EX.
#[repr(C)]
#[derive(Default)]
struct MemoryCounters {
    cb: u32,
    page_faults: u32,
    peak_working_set: usize,
    working_set: usize,
    quota: [usize; 4],
    pagefile: usize,
    peak_pagefile: usize,
    private_usage: usize,
}

#[link(name = "kernel32")]
extern "system" {
    fn GetCurrentProcess() -> isize;
    fn K32GetProcessMemoryInfo(process: isize, counters: *mut MemoryCounters, cb: u32) -> i32;
    fn SetPriorityClass(process: isize, class: u32) -> i32;
}

const BELOW_NORMAL_PRIORITY_CLASS: u32 = 0x4000;

fn memory() -> MemoryCounters {
    let mut c = MemoryCounters {
        cb: size_of::<MemoryCounters>() as u32,
        ..Default::default()
    };
    // SAFETY: `c` is a correctly sized, writable PROCESS_MEMORY_COUNTERS_EX for this process.
    let ok = unsafe { K32GetProcessMemoryInfo(GetCurrentProcess(), &mut c, c.cb) };
    assert_ne!(ok, 0, "memory counters unavailable");
    c
}

fn report_memory(label: &str) {
    let m = memory();
    println!(
        "measure: memory {label}: working set {} MB, peak working set {} MB, private {} MB",
        m.working_set >> 20,
        m.peak_working_set >> 20,
        m.private_usage >> 20
    );
}

/// Speaks `sentences` one after another, as the sidecar's worker does, and prints the numbers.
fn speak_reply(tts: &mut SherpaPocketTts, label: &str, sentences: &[&str]) {
    let (mut audio, mut infer) = (0, 0);
    let mut firsts = Vec::new();
    let mut first_chunks = Vec::new();
    for sentence in sentences {
        let mut first_chunk = None;
        let stats = tts
            .speak(sentence, &mut |chunk| {
                first_chunk.get_or_insert(chunk.len());
                true
            })
            .unwrap();
        firsts.push(stats.first_audio_ms.unwrap_or(0));
        let rate = u64::from(tts.loaded.as_ref().unwrap().sample_rate);
        first_chunks.push(first_chunk.unwrap_or(0) as u64 * 1000 / rate);
        audio += stats.audio_ms;
        infer += stats.infer_ms;
    }
    let chars: usize = sentences.iter().map(|s| s.len()).sum();
    println!(
        "measure: {label}: {} chars, first audio {} ms, per-sentence first audio {firsts:?}, first chunk ms {first_chunks:?}, audio {audio} ms, infer {infer} ms, RTF {:.2}",
        chars,
        firsts[0],
        infer as f64 / audio as f64
    );
}

#[test]
#[ignore = "needs the PocketTTS model, the real sherpa-onnx 2.0.3 DLL and a reference clip"]
fn measure_the_real_model() {
    let var = |name: &str| std::env::var(name).unwrap_or_else(|_| panic!("{name} is not set"));
    let model_dir = PathBuf::from(var("REFRACT_TTS_MODEL_DIR"));
    let dll = PathBuf::from(var("REFRACT_SHERPA_DLL"));
    let clip = PathBuf::from(var("REFRACT_TTS_CLIP"));

    // The sidecar is spawned below normal priority; measure the same way.
    // SAFETY: plain Win32 call on this process's own pseudo-handle.
    unsafe { SetPriorityClass(GetCurrentProcess(), BELOW_NORMAL_PRIORITY_CLASS) };
    report_memory("before any model");

    let mut tts = SherpaPocketTts::new(dll.clone());
    let info = tts.load(&model_dir, &clip, 2).unwrap();
    println!(
        "measure: load {} ms, sample rate {}",
        info.load_ms, info.sample_rate
    );
    report_memory("TTS loaded, nothing spoken");

    // The first sentence after a load meets a voice the library has not encoded yet; the rest of
    // the run shows what a cached voice costs.
    speak_reply(
        &mut tts,
        "2-sentence reply, first after load",
        &TWO_SENTENCES,
    );
    speak_reply(
        &mut tts,
        "6-sentence reply, voice already encoded",
        &SIX_SENTENCES,
    );
    for round in 1..=3 {
        speak_reply(
            &mut tts,
            &format!("2-sentence reply, round {round}"),
            &TWO_SENTENCES,
        );
        speak_reply(
            &mut tts,
            &format!("6-sentence reply, round {round}"),
            &SIX_SENTENCES,
        );
    }
    report_memory("TTS only, after speaking");

    // A reload of the same clip starts with an empty voice cache again.
    tts.load(&model_dir, &clip, 2).unwrap();
    speak_reply(
        &mut tts,
        "2-sentence reply, first after a reload",
        &TWO_SENTENCES,
    );

    if let Ok(stt_dir) = std::env::var("REFRACT_VOICE_MODEL_DIR") {
        let mut recognizer = SherpaRecognizer::new(dll);
        let stt = recognizer.load(Path::new(&stt_dir), 2).unwrap();
        println!("measure: recogniser load {} ms", stt.load_ms);
        report_memory("TTS plus recogniser loaded");
        speak_reply(
            &mut tts,
            "6-sentence reply with the recogniser loaded",
            &SIX_SENTENCES,
        );
        report_memory("TTS plus recogniser, after speaking");
    }
}
