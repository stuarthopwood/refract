//! The text-to-speech engine behind the sidecar: a `Synthesizer` trait every other module tests
//! against, and `SherpaPocketTts`, which drives sherpa-onnx's C API (the same DLL as the
//! recogniser) with the PocketTTS model and clones the voice of a reference clip.

use std::ffi::{c_char, c_void, CString};
use std::path::{Path, PathBuf};
use std::time::Instant;

use libloading::Library;

use crate::engine::{
    c_path, elapsed_ms, load_library, symbol, verify_model_dir, EngineError, ModelFile,
    SHERPA_DLL_NAME,
};
use crate::protocol::ErrorCode;
use crate::wav;

/// Longest stretch of the reference clip the model encodes.
const MAX_REFERENCE_SECONDS: u32 = 10;

/// Sampling steps per frame; 2 was the fastest setting that sounded right on the target machine.
const NUM_STEPS: i32 = 2;

/// Voice embeddings kept by the library, so a repeated clip is not re-encoded for every sentence.
const VOICE_CACHE_CAPACITY: i32 = 4;

const LM_FLOW: &str = "lm_flow.int8.onnx";
const LM_MAIN: &str = "lm_main.int8.onnx";
const ENCODER: &str = "encoder.onnx";
const DECODER: &str = "decoder.int8.onnx";
const TEXT_CONDITIONER: &str = "text_conditioner.onnx";
const VOCAB: &str = "vocab.json";
const TOKEN_SCORES: &str = "token_scores.json";

/// The PocketTTS int8 model set, with the exact sizes the downloader verified.
pub const TTS_MODEL_FILES: [ModelFile; 8] = [
    ModelFile {
        name: LM_MAIN,
        bytes: 76_341_079,
    },
    ModelFile {
        name: ENCODER,
        bytes: 72_713_165,
    },
    ModelFile {
        name: DECODER,
        bytes: 22_693_618,
    },
    ModelFile {
        name: TEXT_CONDITIONER,
        bytes: 16_388_343,
    },
    ModelFile {
        name: LM_FLOW,
        bytes: 9_962_530,
    },
    ModelFile {
        name: TOKEN_SCORES,
        bytes: 123_616,
    },
    ModelFile {
        name: VOCAB,
        bytes: 69_478,
    },
    ModelFile {
        name: "LICENSE",
        bytes: 18_655,
    },
];

/// What a successful `load` reports back as `ttsReady`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TtsLoadInfo {
    pub load_ms: u64,
    /// Rate of the audio the model produces, read from the model rather than assumed.
    pub sample_rate: u32,
}

/// How one sentence went. Lengths and timings only, never the text.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SpeakStats {
    /// Time to the first chunk, `None` when the sentence produced no audio.
    pub first_audio_ms: Option<u64>,
    pub audio_ms: u64,
    pub infer_ms: u64,
    /// True when the chunk callback asked to stop and generation was cut short.
    pub stopped: bool,
}

/// A text-to-speech engine. Chunks are mono `f32` in `[-1, 1]` at the rate `load` reported.
pub trait Synthesizer {
    fn load(
        &mut self,
        model_dir: &Path,
        clip: &Path,
        threads: u32,
    ) -> Result<TtsLoadInfo, EngineError>;

    /// Generates `text`, handing each chunk to `on_chunk` as it is produced. `on_chunk` returns
    /// `false` to abort the sentence.
    fn speak(
        &mut self,
        text: &str,
        on_chunk: &mut dyn FnMut(&[f32]) -> bool,
    ) -> Result<SpeakStats, EngineError>;
}

// Mirrors sherpa-onnx v2.0.3's `SherpaOnnxOfflineTtsConfig` (c-api.h). The model families this
// sidecar does not use are opaque zeroed blocks of the right size, which the layout test pins.
#[repr(C)]
struct PocketConfig {
    lm_flow: *const c_char,
    lm_main: *const c_char,
    encoder: *const c_char,
    decoder: *const c_char,
    text_conditioner: *const c_char,
    vocab_json: *const c_char,
    token_scores_json: *const c_char,
    voice_embedding_cache_capacity: i32,
}

#[repr(C)]
struct TtsModelConfig {
    vits: [u64; 7],
    num_threads: i32,
    debug: i32,
    provider: *const c_char,
    matcha: [u64; 7],
    kokoro: [u64; 8],
    kitten: [u64; 6],
    zipvoice: [u64; 8],
    pocket: PocketConfig,
    supertonic: [u64; 7],
}

#[repr(C)]
struct TtsConfig {
    model: TtsModelConfig,
    rule_fsts: *const c_char,
    max_num_sentences: i32,
    rule_fars: *const c_char,
    silence_scale: f32,
}

// Mirrors `SherpaOnnxGenerationConfig`.
#[repr(C)]
struct GenerationConfig {
    silence_scale: f32,
    speed: f32,
    sid: i32,
    reference_audio: *const f32,
    reference_audio_len: i32,
    reference_sample_rate: i32,
    reference_text: *const c_char,
    num_steps: i32,
    extra: *const c_char,
    phoneme_codepoints: *const i32,
    phoneme_codepoints_lens: *const i32,
    phoneme_codepoints_num_sentences: i32,
    tokens: *const *const c_char,
    tokens_lens: *const i32,
    tokens_num_sentences: i32,
}

#[repr(C)]
struct GeneratedAudio {
    samples: *const f32,
    n: i32,
    sample_rate: i32,
}

type ProgressCallback = unsafe extern "C" fn(*const f32, i32, f32, *mut c_void) -> i32;
type CreateFn = unsafe extern "C" fn(*const TtsConfig) -> *const c_void;
type DestroyFn = unsafe extern "C" fn(*const c_void);
type SampleRateFn = unsafe extern "C" fn(*const c_void) -> i32;
type GenerateFn = unsafe extern "C" fn(
    *const c_void,
    *const c_char,
    *const GenerationConfig,
    Option<ProgressCallback>,
    *mut c_void,
) -> *const GeneratedAudio;
type DestroyAudioFn = unsafe extern "C" fn(*const GeneratedAudio);

/// Entry points resolved from the DLL. `_library` keeps them valid for as long as they are held.
struct Api {
    create: CreateFn,
    destroy: DestroyFn,
    sample_rate: SampleRateFn,
    generate: GenerateFn,
    destroy_audio: DestroyAudioFn,
    _library: Library,
}

impl Api {
    fn open(dll_path: &Path) -> Result<Self, EngineError> {
        // SAFETY: loading the DLL runs its initialisers; it is the sherpa-onnx build shipped
        // beside this executable.
        let library = unsafe { load_library(dll_path) }.map_err(|e| {
            EngineError::internal(format!("cannot load {}: {e}", dll_path.display()))
        })?;
        // SAFETY: each signature below is the one declared in sherpa-onnx v2.0.3's c-api.h.
        unsafe {
            Ok(Self {
                create: symbol(&library, b"SherpaOnnxCreateOfflineTts\0")?,
                destroy: symbol(&library, b"SherpaOnnxDestroyOfflineTts\0")?,
                sample_rate: symbol(&library, b"SherpaOnnxOfflineTtsSampleRate\0")?,
                generate: symbol(&library, b"SherpaOnnxOfflineTtsGenerateWithConfig\0")?,
                destroy_audio: symbol(&library, b"SherpaOnnxDestroyOfflineTtsGeneratedAudio\0")?,
                _library: library,
            })
        }
    }
}

struct Loaded {
    // Declared before `api` so the model is gone before the library that owns its code.
    tts: *const c_void,
    sample_rate: u32,
    reference: wav::Clip,
    api: Api,
}

impl Drop for Loaded {
    fn drop(&mut self) {
        // SAFETY: `tts` came from `create` of this same `api` and is destroyed exactly once, here.
        unsafe { (self.api.destroy)(self.tts) }
    }
}

/// PocketTTS through sherpa-onnx's offline TTS API.
pub struct SherpaPocketTts {
    dll_path: PathBuf,
    files: Vec<ModelFile>,
    loaded: Option<Loaded>,
}

impl SherpaPocketTts {
    /// Uses the DLL at `dll_path`; it loads when `load` runs, not now.
    pub fn new(dll_path: PathBuf) -> Self {
        Self {
            dll_path,
            files: TTS_MODEL_FILES.to_vec(),
            loaded: None,
        }
    }

    /// Uses the DLL that ships beside the running executable.
    pub fn beside_exe() -> Result<Self, EngineError> {
        let exe = std::env::current_exe()
            .map_err(|e| EngineError::internal(format!("cannot locate this executable: {e}")))?;
        let dir = exe
            .parent()
            .ok_or_else(|| EngineError::internal("executable has no parent folder"))?;
        Ok(Self::new(dir.join(SHERPA_DLL_NAME)))
    }
}

/// The speech-to-text checks report `model_*`; here the same failures are the voice model's.
fn tts_model_error(err: EngineError) -> EngineError {
    let code = match err.code {
        ErrorCode::ModelMissing => ErrorCode::TtsModelMissing,
        ErrorCode::ModelCorrupt => ErrorCode::TtsModelCorrupt,
        other => other,
    };
    EngineError::new(code, err.message)
}

fn read_clip(path: &Path) -> Result<wav::Clip, EngineError> {
    let bytes = std::fs::read(path).map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => {
            EngineError::new(ErrorCode::ClipMissing, "the reference clip does not exist")
        }
        _ => EngineError::internal(format!("cannot read the reference clip: {e}")),
    })?;
    let invalid = |why: &str| EngineError::new(ErrorCode::ClipInvalid, why.to_owned());
    if bytes.is_empty() {
        return Err(invalid("the reference clip is empty"));
    }
    let mut clip = wav::parse(&bytes).map_err(invalid)?;
    if clip.samples.len() < clip.sample_rate as usize {
        return Err(invalid("the reference clip is shorter than one second"));
    }
    clip.samples
        .truncate(clip.sample_rate as usize * MAX_REFERENCE_SECONDS as usize);
    Ok(clip)
}

impl Synthesizer for SherpaPocketTts {
    fn load(
        &mut self,
        model_dir: &Path,
        clip: &Path,
        threads: u32,
    ) -> Result<TtsLoadInfo, EngineError> {
        let started = Instant::now();
        self.loaded = None;
        verify_model_dir(model_dir, &self.files).map_err(tts_model_error)?;
        let reference = read_clip(clip)?;
        let api = Api::open(&self.dll_path)?;

        let lm_flow = c_path(model_dir, LM_FLOW)?;
        let lm_main = c_path(model_dir, LM_MAIN)?;
        let encoder = c_path(model_dir, ENCODER)?;
        let decoder = c_path(model_dir, DECODER)?;
        let text_conditioner = c_path(model_dir, TEXT_CONDITIONER)?;
        let vocab = c_path(model_dir, VOCAB)?;
        let token_scores = c_path(model_dir, TOKEN_SCORES)?;
        let num_threads = i32::try_from(threads.max(1))
            .map_err(|_| EngineError::internal("thread count out of range"))?;

        // SAFETY: every field of `TtsConfig` is an integer, a float, a pointer or an array of
        // integers, for which all-zero is the C API's documented "unset".
        let mut config: TtsConfig = unsafe { std::mem::zeroed() };
        config.model.num_threads = num_threads;
        config.model.provider = c"cpu".as_ptr();
        config.model.pocket = PocketConfig {
            lm_flow: lm_flow.as_ptr(),
            lm_main: lm_main.as_ptr(),
            encoder: encoder.as_ptr(),
            decoder: decoder.as_ptr(),
            text_conditioner: text_conditioner.as_ptr(),
            vocab_json: vocab.as_ptr(),
            token_scores_json: token_scores.as_ptr(),
            voice_embedding_cache_capacity: VOICE_CACHE_CAPACITY,
        };
        config.max_num_sentences = 1;

        // SAFETY: `config` and the C strings it points to outlive the call; the library copies
        // what it needs before returning.
        let tts = unsafe { (api.create)(&config) };
        if tts.is_null() {
            return Err(EngineError::internal(
                "sherpa-onnx rejected the text-to-speech model configuration",
            ));
        }
        // SAFETY: `tts` is the live handle just created.
        let rate = unsafe { (api.sample_rate)(tts) };
        let sample_rate = u32::try_from(rate).unwrap_or(0);
        if sample_rate == 0 {
            // SAFETY: `tts` is destroyed once, here, because no `Loaded` owns it yet.
            unsafe { (api.destroy)(tts) };
            return Err(EngineError::internal("the model reported no sample rate"));
        }
        self.loaded = Some(Loaded {
            tts,
            sample_rate,
            reference,
            api,
        });
        Ok(TtsLoadInfo {
            load_ms: elapsed_ms(started),
            sample_rate,
        })
    }

    fn speak(
        &mut self,
        text: &str,
        on_chunk: &mut dyn FnMut(&[f32]) -> bool,
    ) -> Result<SpeakStats, EngineError> {
        let loaded = self
            .loaded
            .as_ref()
            .ok_or_else(|| EngineError::internal("speak called before load"))?;
        if text.is_empty() {
            return Ok(SpeakStats {
                first_audio_ms: None,
                audio_ms: 0,
                infer_ms: 0,
                stopped: false,
            });
        }
        let text = CString::new(text)
            .map_err(|_| EngineError::internal("a sentence contains a NUL byte"))?;
        let reference_len = i32::try_from(loaded.reference.samples.len())
            .map_err(|_| EngineError::internal("the reference clip is too long"))?;
        let reference_rate = i32::try_from(loaded.reference.sample_rate)
            .map_err(|_| EngineError::internal("the reference clip rate is out of range"))?;

        // SAFETY: as for `TtsConfig`; all-zero leaves every optional input unset.
        let mut config: GenerationConfig = unsafe { std::mem::zeroed() };
        config.silence_scale = 0.2;
        config.speed = 1.0;
        config.reference_audio = loaded.reference.samples.as_ptr();
        config.reference_audio_len = reference_len;
        config.reference_sample_rate = reference_rate;
        config.num_steps = NUM_STEPS;
        config.extra = c"{\"max_reference_audio_len\": 10.0}".as_ptr();

        let started = Instant::now();
        let mut sink = Sink {
            on_chunk,
            started,
            samples: 0,
            first_audio_ms: None,
            stopped: false,
        };
        // SAFETY: `loaded.tts` is live; `text`, `config` and the reference samples outlive the
        // call; `sink` is only touched through `on_progress`, on this thread, during the call.
        let audio = unsafe {
            (loaded.api.generate)(
                loaded.tts,
                text.as_ptr(),
                &config,
                Some(on_progress),
                std::ptr::from_mut(&mut sink).cast::<c_void>(),
            )
        };
        if audio.is_null() && !sink.stopped {
            return Err(EngineError::internal(
                "sherpa-onnx could not synthesise the sentence",
            ));
        }
        if !audio.is_null() {
            // A model that does not stream still returns the whole sentence at the end.
            if sink.samples == 0 && !sink.stopped {
                // SAFETY: `audio` is a live result; its `samples` hold `n` floats until destroyed.
                let whole = unsafe {
                    let n = usize::try_from((*audio).n).unwrap_or(0);
                    if n == 0 || (*audio).samples.is_null() {
                        &[][..]
                    } else {
                        std::slice::from_raw_parts((*audio).samples, n)
                    }
                };
                sink.deliver(whole);
            }
            // SAFETY: `audio` came from `generate` of this `api` and is destroyed exactly once.
            unsafe { (loaded.api.destroy_audio)(audio) };
        }
        Ok(SpeakStats {
            first_audio_ms: sink.first_audio_ms,
            audio_ms: sink.samples * 1000 / u64::from(loaded.sample_rate),
            infer_ms: elapsed_ms(started),
            stopped: sink.stopped,
        })
    }
}

/// State the C callback reaches through the `arg` pointer.
struct Sink<'a> {
    on_chunk: &'a mut dyn FnMut(&[f32]) -> bool,
    started: Instant,
    samples: u64,
    first_audio_ms: Option<u64>,
    stopped: bool,
}

impl Sink<'_> {
    /// Returns whether generation should go on.
    fn deliver(&mut self, chunk: &[f32]) -> bool {
        if chunk.is_empty() {
            return true;
        }
        if self.first_audio_ms.is_none() {
            self.first_audio_ms = Some(elapsed_ms(self.started));
        }
        self.samples += chunk.len() as u64;
        let go_on = (self.on_chunk)(chunk);
        self.stopped = !go_on;
        go_on
    }
}

unsafe extern "C" fn on_progress(
    samples: *const f32,
    n: i32,
    _progress: f32,
    arg: *mut c_void,
) -> i32 {
    // SAFETY: `arg` is the `Sink` that `speak` keeps alive for the whole call, and the library
    // calls back on the calling thread only.
    let sink = unsafe { &mut *arg.cast::<Sink<'_>>() };
    let len = usize::try_from(n).unwrap_or(0);
    if samples.is_null() || len == 0 {
        return 1;
    }
    // SAFETY: the library guarantees `samples` holds `n` floats for the duration of the callback.
    let chunk = unsafe { std::slice::from_raw_parts(samples, len) };
    i32::from(sink.deliver(chunk))
}

#[cfg(test)]
#[path = "engine_tts.test.rs"]
mod tests;

#[cfg(test)]
#[path = "engine_tts_measure.test.rs"]
mod measure;
