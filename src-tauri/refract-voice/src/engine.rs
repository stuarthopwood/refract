//! The speech recogniser behind the sidecar: a `Recognizer` trait every other module tests
//! against, and `SherpaRecognizer`, which drives sherpa-onnx's C API from a DLL loaded at run time
//! so the sidecar builds and tests without the DLLs.

use std::ffi::{c_char, c_void, CStr, CString};
use std::path::{Path, PathBuf};
use std::time::Instant;

use libloading::Library;
use thiserror::Error;

use crate::protocol::ErrorCode;

/// Name of the sherpa-onnx library, which ships beside the sidecar executable.
pub const SHERPA_DLL_NAME: &str = "sherpa-onnx-c-api.dll";

/// The sherpa-onnx release whose `c-api.h` the `#[repr(C)]` structs below mirror by hand. Bump it
/// only together with a re-check of those structs.
pub const SHERPA_ONNX_VERSION: &str = "2.0.3";

const SAMPLE_RATE: i32 = 16_000;
const FEATURE_DIM: i32 = 80;

/// One file of the model set, with the exact size the downloader verified.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ModelFile {
    pub name: &'static str,
    pub bytes: u64,
}

const ENCODER: &str = "encoder-model.int8.onnx";
const DECODER: &str = "decoder.int8.onnx";
const JOINER: &str = "joiner.int8.onnx";
const TOKENS: &str = "vocab.txt";

/// The int8 model set of ADR 0022, with its sizes.
pub const MODEL_FILES: [ModelFile; 8] = [
    ModelFile {
        name: "encoder-model.int8.onnx.data",
        bytes: 745_971_712,
    },
    ModelFile {
        name: "decoder.int8.onnx.data",
        bytes: 47_251_456,
    },
    ModelFile {
        name: "joiner.int8.onnx.data",
        bytes: 6_564_352,
    },
    ModelFile {
        name: ENCODER,
        bytes: 955_592,
    },
    ModelFile {
        name: DECODER,
        bytes: 4_797,
    },
    ModelFile {
        name: JOINER,
        bytes: 2_754,
    },
    ModelFile {
        name: TOKENS,
        bytes: 93_939,
    },
    ModelFile {
        name: "config.json",
        bytes: 98,
    },
];

/// A load or transcribe failure, already classified for the `error` event.
#[derive(Debug, Error, PartialEq, Eq)]
#[error("{message}")]
pub struct EngineError {
    pub code: ErrorCode,
    pub message: String,
}

impl EngineError {
    pub fn new(code: ErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }

    pub(crate) fn internal(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::Internal, message)
    }
}

/// What a successful `load` reports back as `ready`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LoadInfo {
    pub load_ms: u64,
}

/// The text of one utterance and how long the model took to produce it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Transcript {
    pub text: String,
    pub infer_ms: u64,
}

/// A speech-to-text engine. `samples` are 16 kHz mono `f32` in `[-1, 1]`.
pub trait Recognizer {
    fn load(&mut self, model_dir: &Path, threads: u32) -> Result<LoadInfo, EngineError>;
    fn transcribe(&mut self, samples: &[f32]) -> Result<Transcript, EngineError>;
}

/// Checks `dir` against `files` by name and size. Hashes were verified at download time, so a
/// size check is enough to catch a truncated or swapped file without reading 800 MB on every load.
pub(crate) fn verify_model_dir(dir: &Path, files: &[ModelFile]) -> Result<(), EngineError> {
    let mut entries = std::fs::read_dir(dir).map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => EngineError::new(
            ErrorCode::ModelMissing,
            format!("model folder not found: {}", dir.display()),
        ),
        _ => EngineError::internal(format!("cannot read model folder: {e}")),
    })?;
    if entries.next().is_none() {
        return Err(EngineError::new(
            ErrorCode::ModelMissing,
            format!("model folder is empty: {}", dir.display()),
        ));
    }
    for file in files {
        let len = match std::fs::metadata(dir.join(file.name)) {
            Ok(meta) => meta.len(),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                return Err(EngineError::new(
                    ErrorCode::ModelMissing,
                    format!("model file missing: {}", file.name),
                ))
            }
            Err(e) => {
                return Err(EngineError::internal(format!(
                    "cannot read model file {}: {e}",
                    file.name
                )))
            }
        };
        if len != file.bytes {
            return Err(EngineError::new(
                ErrorCode::ModelCorrupt,
                format!(
                    "model file {} is {len} bytes, expected {}",
                    file.name, file.bytes
                ),
            ));
        }
    }
    Ok(())
}

// Mirrors the leading fields of sherpa-onnx v2.0.3's `SherpaOnnxOfflineRecognizerConfig`
// (c-api.h) up to `model_type`. Only these are set; the C++ side reads the rest of the struct
// from the zeroed tail, so a layout change after `model_type` cannot break this binding.
#[repr(C)]
struct FeatureConfig {
    sample_rate: i32,
    feature_dim: i32,
}

#[repr(C)]
struct TransducerConfig {
    encoder: *const c_char,
    decoder: *const c_char,
    joiner: *const c_char,
}

#[repr(C)]
struct SingleModelConfig {
    model: *const c_char,
}

#[repr(C)]
struct WhisperConfig {
    encoder: *const c_char,
    decoder: *const c_char,
    language: *const c_char,
    task: *const c_char,
    tail_paddings: i32,
    enable_token_timestamps: i32,
    enable_segment_timestamps: i32,
}

#[repr(C)]
struct ModelConfigHead {
    transducer: TransducerConfig,
    paraformer: SingleModelConfig,
    nemo_ctc: SingleModelConfig,
    whisper: WhisperConfig,
    tdnn: SingleModelConfig,
    tokens: *const c_char,
    num_threads: i32,
    debug: i32,
    provider: *const c_char,
    model_type: *const c_char,
}

#[repr(C)]
struct RecognizerConfig {
    feat_config: FeatureConfig,
    model_config: ModelConfigHead,
    zeroed_tail: [u64; 512],
}

#[repr(C)]
struct ResultHead {
    text: *const c_char,
}

type CreateRecognizerFn = unsafe extern "C" fn(*const RecognizerConfig) -> *const c_void;
type DestroyFn = unsafe extern "C" fn(*const c_void);
type CreateStreamFn = unsafe extern "C" fn(*const c_void) -> *const c_void;
type AcceptWaveformFn = unsafe extern "C" fn(*const c_void, i32, *const f32, i32);
type DecodeFn = unsafe extern "C" fn(*const c_void, *const c_void);
type GetResultFn = unsafe extern "C" fn(*const c_void) -> *const ResultHead;
type DestroyResultFn = unsafe extern "C" fn(*const ResultHead);

/// Entry points resolved from the DLL. `_library` keeps them valid for as long as they are held.
struct Api {
    create_recognizer: CreateRecognizerFn,
    destroy_recognizer: DestroyFn,
    create_stream: CreateStreamFn,
    destroy_stream: DestroyFn,
    accept_waveform: AcceptWaveformFn,
    decode: DecodeFn,
    get_result: GetResultFn,
    destroy_result: DestroyResultFn,
    _library: Library,
}

/// Windows only honours `LOAD_WITH_ALTERED_SEARCH_PATH` for a path with backslashes; with a `/`
/// it silently falls back to the default search order.
#[cfg(windows)]
fn native_separators(path: &Path) -> PathBuf {
    PathBuf::from(path.to_string_lossy().replace('/', "\\"))
}

/// Loads `path` so that the DLLs it imports are looked up beside it first. The default search
/// order skips that folder, and Windows ships its own, older `onnxruntime.dll` in System32, which
/// sherpa-onnx would pick up and then abort on ("requested API version [28] is not available").
///
/// # Safety
/// Loading a library runs its initialisers; `path` must be a trusted sherpa-onnx build.
pub(crate) unsafe fn load_library(path: &Path) -> Result<Library, libloading::Error> {
    #[cfg(windows)]
    {
        use libloading::os::windows::{Library as WindowsLibrary, LOAD_WITH_ALTERED_SEARCH_PATH};
        WindowsLibrary::load_with_flags(native_separators(path), LOAD_WITH_ALTERED_SEARCH_PATH)
            .map(Library::from)
    }
    #[cfg(not(windows))]
    {
        Library::new(path)
    }
}

/// # Safety
/// `T` must be the exact `extern "C"` signature of the exported symbol `name` (NUL-terminated).
pub(crate) unsafe fn symbol<T: Copy>(
    library: &Library,
    name: &'static [u8],
) -> Result<T, EngineError> {
    library.get::<T>(name).map(|s| *s).map_err(|e| {
        let shown = String::from_utf8_lossy(&name[..name.len() - 1]).into_owned();
        EngineError::internal(format!("{SHERPA_DLL_NAME} lacks {shown}: {e}"))
    })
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
                create_recognizer: symbol(&library, b"SherpaOnnxCreateOfflineRecognizer\0")?,
                destroy_recognizer: symbol(&library, b"SherpaOnnxDestroyOfflineRecognizer\0")?,
                create_stream: symbol(&library, b"SherpaOnnxCreateOfflineStream\0")?,
                destroy_stream: symbol(&library, b"SherpaOnnxDestroyOfflineStream\0")?,
                accept_waveform: symbol(&library, b"SherpaOnnxAcceptWaveformOffline\0")?,
                decode: symbol(&library, b"SherpaOnnxDecodeOfflineStream\0")?,
                get_result: symbol(&library, b"SherpaOnnxGetOfflineStreamResult\0")?,
                destroy_result: symbol(&library, b"SherpaOnnxDestroyOfflineRecognizerResult\0")?,
                _library: library,
            })
        }
    }
}

pub(crate) fn c_path(dir: &Path, name: &str) -> Result<CString, EngineError> {
    let path = dir.join(name);
    let text = path
        .to_str()
        .ok_or_else(|| EngineError::internal("model path is not valid UTF-8"))?;
    CString::new(text).map_err(|_| EngineError::internal("model path contains a NUL byte"))
}

/// Parakeet TDT through sherpa-onnx's `nemo_transducer` offline recogniser.
pub struct SherpaRecognizer {
    dll_path: PathBuf,
    files: Vec<ModelFile>,
    loaded: Option<Loaded>,
}

struct Loaded {
    // Declared before `api` so the recogniser is gone before the library that owns its code.
    recognizer: *const c_void,
    api: Api,
}

impl Drop for Loaded {
    fn drop(&mut self) {
        // SAFETY: `recognizer` came from `create_recognizer` of this same `api` and is destroyed
        // exactly once, here.
        unsafe { (self.api.destroy_recognizer)(self.recognizer) }
    }
}

impl SherpaRecognizer {
    /// Uses the DLL at `dll_path`; it loads when `load` runs, not now.
    pub fn new(dll_path: PathBuf) -> Self {
        Self {
            dll_path,
            files: MODEL_FILES.to_vec(),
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

impl Recognizer for SherpaRecognizer {
    fn load(&mut self, model_dir: &Path, threads: u32) -> Result<LoadInfo, EngineError> {
        let started = Instant::now();
        self.loaded = None;
        verify_model_dir(model_dir, &self.files)?;
        let api = Api::open(&self.dll_path)?;

        let encoder = c_path(model_dir, ENCODER)?;
        let decoder = c_path(model_dir, DECODER)?;
        let joiner = c_path(model_dir, JOINER)?;
        let tokens = c_path(model_dir, TOKENS)?;
        let provider = c"cpu";
        let model_type = c"nemo_transducer";
        let num_threads = i32::try_from(threads.max(1))
            .map_err(|_| EngineError::internal("thread count out of range"))?;

        // SAFETY: every field of `RecognizerConfig` is an integer or a pointer, for which all-zero
        // is the C API's documented "unset".
        let mut config: RecognizerConfig = unsafe { std::mem::zeroed() };
        config.feat_config.sample_rate = SAMPLE_RATE;
        config.feat_config.feature_dim = FEATURE_DIM;
        config.model_config.transducer.encoder = encoder.as_ptr();
        config.model_config.transducer.decoder = decoder.as_ptr();
        config.model_config.transducer.joiner = joiner.as_ptr();
        config.model_config.tokens = tokens.as_ptr();
        config.model_config.num_threads = num_threads;
        config.model_config.provider = provider.as_ptr();
        config.model_config.model_type = model_type.as_ptr();

        // SAFETY: `config` and the C strings it points to outlive the call; the library copies
        // what it needs before returning.
        let recognizer = unsafe { (api.create_recognizer)(&config) };
        if recognizer.is_null() {
            return Err(EngineError::internal(
                "sherpa-onnx rejected the model configuration",
            ));
        }
        self.loaded = Some(Loaded { recognizer, api });
        Ok(LoadInfo {
            load_ms: elapsed_ms(started),
        })
    }

    fn transcribe(&mut self, samples: &[f32]) -> Result<Transcript, EngineError> {
        let loaded = self
            .loaded
            .as_ref()
            .ok_or_else(|| EngineError::internal("transcribe called before load"))?;
        if samples.is_empty() {
            return Ok(Transcript {
                text: String::new(),
                infer_ms: 0,
            });
        }
        let count = i32::try_from(samples.len())
            .map_err(|_| EngineError::internal("recording is too long to transcribe"))?;
        let api = &loaded.api;
        let started = Instant::now();

        // SAFETY: `recognizer` is live (owned by `loaded`); `samples` outlives the call; the
        // stream and result are destroyed once each before returning, in the reverse of creation.
        let text = unsafe {
            let stream = (api.create_stream)(loaded.recognizer);
            if stream.is_null() {
                return Err(EngineError::internal(
                    "sherpa-onnx could not create a stream",
                ));
            }
            (api.accept_waveform)(stream, SAMPLE_RATE, samples.as_ptr(), count);
            (api.decode)(loaded.recognizer, stream);
            let result = (api.get_result)(stream);
            let text = if result.is_null() || (*result).text.is_null() {
                String::new()
            } else {
                CStr::from_ptr((*result).text)
                    .to_string_lossy()
                    .into_owned()
            };
            if !result.is_null() {
                (api.destroy_result)(result);
            }
            (api.destroy_stream)(stream);
            text
        };
        Ok(Transcript {
            text: text.trim().to_owned(),
            infer_ms: elapsed_ms(started),
        })
    }
}

pub(crate) fn elapsed_ms(since: Instant) -> u64 {
    u64::try_from(since.elapsed().as_millis()).unwrap_or(u64::MAX)
}

#[cfg(test)]
#[path = "engine.test.rs"]
mod tests;
