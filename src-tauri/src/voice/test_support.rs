//! In-memory stand-ins for the sidecar, the downloader and the renderer, shared by the voice tests
//! so none of them spawns a process or touches the network.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use refract_voice::protocol::{decode_line, encode_line, Command, Event, SpeakDoneReason};
use serde_json::{json, Value};
use tokio::io::{duplex, AsyncBufReadExt, AsyncWriteExt, BufReader, DuplexStream};
use tokio::sync::Notify;

use super::cloud_usage::CloudUsage;
use super::download::{DownloadError, Progress};
use super::manifest::Manifest;
use super::manifest_tts::TtsManifest;
use super::service::{DownloadFn, Emit, Parts, VoiceService};
use super::service_tts::TtsParts;
use super::sidecar::{DynWriter, SidecarClient};
use super::spawn::{ClosureSpawner, Launched};
use super::usage_sink::LocalUsage;
use super::{model_dir, tts_model_dir};
use crate::store::session_kind::SessionKind;
use crate::usage::voice_recorder::{EndReason, RowId, VoiceCounts, VoiceMode, VoiceProvider};

pub(crate) const TRANSCRIPT: &str = "hello world";

/// A neutral Gemini key for tests; any string `ApiKey::new` accepts (1-512 printable characters).
pub(crate) const TEST_API_KEY: &str = "test-key-0000";

/// Collects the local use the voice side reports, so no test opens a usage database.
#[derive(Default)]
pub(crate) struct FakeUsage(Mutex<Vec<(VoiceMode, u64)>>);

impl FakeUsage {
    pub(crate) fn rows(&self) -> Vec<(VoiceMode, u64)> {
        self.0.lock().unwrap().clone()
    }
}

impl LocalUsage for Arc<FakeUsage> {
    fn record(&self, mode: VoiceMode, audio_ms: u64) {
        self.0.lock().unwrap().push((mode, audio_ms));
    }
}

/// One call the voice side made on the Gemini usage recorder.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum UsageCall {
    Start {
        row: RowId,
        mode: VoiceMode,
        provider: VoiceProvider,
        model: String,
    },
    Update {
        row: RowId,
        audio_seconds: f64,
        counts: VoiceCounts,
    },
    Finish {
        row: RowId,
        audio_seconds: f64,
        counts: VoiceCounts,
        reason: EndReason,
    },
}

/// Stands in for the Gemini usage recorder: it hands out row 1, 2, ... and keeps every call in
/// order, so a test can assert which row each call touched.
#[derive(Default)]
pub(crate) struct FakeCloudUsage(Mutex<Vec<UsageCall>>);

impl FakeCloudUsage {
    pub(crate) fn calls(&self) -> Vec<UsageCall> {
        self.0.lock().unwrap().clone()
    }
}

impl CloudUsage for FakeCloudUsage {
    fn start(&self, mode: VoiceMode, provider: VoiceProvider, model: &str) -> Option<RowId> {
        let mut calls = self.0.lock().unwrap();
        let opened = calls
            .iter()
            .filter(|call| matches!(call, UsageCall::Start { .. }))
            .count();
        let row = RowId::for_test(i64::try_from(opened).unwrap() + 1);
        calls.push(UsageCall::Start {
            row,
            mode,
            provider,
            model: model.to_owned(),
        });
        Some(row)
    }

    fn update(&self, row: RowId, audio_seconds: f64, counts: VoiceCounts) {
        self.0.lock().unwrap().push(UsageCall::Update {
            row,
            audio_seconds,
            counts,
        });
    }

    fn finish(&self, row: RowId, audio_seconds: f64, counts: VoiceCounts, reason: EndReason) {
        self.0.lock().unwrap().push(UsageCall::Finish {
            row,
            audio_seconds,
            counts,
            reason,
        });
    }
}

/// A fake recorder, and the same one as the `Arc<dyn CloudUsage>` the voice side takes.
pub(crate) fn counting_usage() -> (Arc<FakeCloudUsage>, Arc<dyn CloudUsage>) {
    let fake = Arc::new(FakeCloudUsage::default());
    let sink: Arc<dyn CloudUsage> = fake.clone();
    (fake, sink)
}

/// The `usageMetadata` body Gemini sends for `counts`, split by modality as the real one is.
pub(crate) fn usage_metadata(counts: VoiceCounts) -> Value {
    json!({
        "promptTokensDetails": [
            {"modality": "AUDIO", "tokenCount": counts.input_audio},
            {"modality": "TEXT", "tokenCount": counts.input_text},
        ],
        "candidatesTokensDetails": [
            {"modality": "AUDIO", "tokenCount": counts.output_audio},
            {"modality": "TEXT", "tokenCount": counts.output_text},
        ],
    })
}

/// Two files, one in a sub-folder, so progress can name a file and a size mismatch can be staged.
pub(crate) fn small_manifest() -> Manifest {
    let digest = "0".repeat(64);
    Manifest::parse(&format!(
        r#"{{"version":1,"baseUrl":"https://example.test","files":[
            {{"path":"a.bin","bytes":3,"sha256":"{digest}"}},
            {{"path":"sub/b.bin","bytes":5,"sha256":"{digest}"}}]}}"#
    ))
    .expect("the test manifest is valid")
}

/// Writes every manifest file at its full size, as a finished download leaves them.
pub(crate) fn put_model(data_dir: &Path) {
    write_files(&model_dir(data_dir), &small_manifest());
}

fn write_files(dir: &Path, manifest: &Manifest) {
    for file in &manifest.files {
        let path = dir.join(&file.path);
        std::fs::create_dir_all(path.parent().expect("a file path has a folder")).unwrap();
        std::fs::write(
            path,
            vec![0u8; usize::try_from(file.bytes).expect("small test file")],
        )
        .unwrap();
    }
}

/// The counters and switches behind one fake service.
#[derive(Default)]
pub(crate) struct Fakes {
    pub spawns: Arc<AtomicUsize>,
    pub downloads: Arc<AtomicUsize>,
    pub tts_downloads: Arc<AtomicUsize>,
    pub events: Arc<Mutex<Vec<(&'static str, Value)>>>,
    hold_downloads: Arc<AtomicBool>,
    release: Arc<Notify>,
    network_failure: Arc<Mutex<Option<String>>>,
    reported_bytes: Arc<Mutex<Option<u64>>>,
    panic_next_download: Arc<AtomicBool>,
    /// How many fake sidecar guards (the stand-in for the child process) have been dropped.
    pub guards_dropped: Arc<AtomicUsize>,
}

/// Stands in for the process guard: dropping it is how the real one kills the sidecar.
struct DropCount(Arc<AtomicUsize>);

impl Drop for DropCount {
    fn drop(&mut self) {
        self.0.fetch_add(1, Ordering::SeqCst);
    }
}

impl Fakes {
    /// Downloads wait until `release_downloads` or a cancel.
    pub(crate) fn hold_downloads(&self) {
        self.hold_downloads.store(true, Ordering::SeqCst);
    }

    pub(crate) fn release_downloads(&self) {
        self.release.notify_one();
    }

    pub(crate) fn fail_downloads_with(&self, message: &str) {
        *self.network_failure.lock().unwrap() = Some(message.to_owned());
    }

    /// Makes each download report this many bytes before it finishes or waits.
    pub(crate) fn report_bytes(&self, bytes: u64) {
        *self.reported_bytes.lock().unwrap() = Some(bytes);
    }

    /// The next download panics instead of finishing.
    pub(crate) fn panic_next_download(&self) {
        self.panic_next_download.store(true, Ordering::SeqCst);
    }

    pub(crate) fn service(&self, data_dir: PathBuf) -> Arc<VoiceService> {
        VoiceService::new(Parts {
            data_dir,
            manifest: Arc::new(small_manifest()),
            emit: self.emit(),
            spawner: self.spawner(),
            download: self.download(),
            tts: tts_parts(Arc::clone(&self.tts_downloads)),
            usage: None,
            cloud_usage: None,
        })
    }

    /// The payloads emitted under one event name, oldest first.
    pub(crate) fn emitted(&self, name: &str) -> Vec<Value> {
        self.events
            .lock()
            .unwrap()
            .iter()
            .filter(|(emitted, _)| *emitted == name)
            .map(|(_, payload)| payload.clone())
            .collect()
    }

    fn emit(&self) -> Emit {
        let events = Arc::clone(&self.events);
        Arc::new(move |name, payload| events.lock().unwrap().push((name, payload)))
    }

    fn spawner(&self) -> ClosureSpawner {
        let spawns = Arc::clone(&self.spawns);
        let dropped = Arc::clone(&self.guards_dropped);
        ClosureSpawner::new(move || {
            spawns.fetch_add(1, Ordering::SeqCst);
            let (client_writes, fake_reads) = duplex(4096);
            let (fake_writes, client_reads) = duplex(4096);
            let (client, events) =
                SidecarClient::new(client_reads, Box::new(client_writes) as DynWriter);
            tokio::spawn(run_fake_sidecar(fake_reads, fake_writes));
            Ok(Launched {
                client,
                events,
                guard: Box::new(DropCount(Arc::clone(&dropped))),
            })
        })
    }

    fn download(&self) -> DownloadFn {
        let downloads = Arc::clone(&self.downloads);
        let hold = Arc::clone(&self.hold_downloads);
        let release = Arc::clone(&self.release);
        let failure = Arc::clone(&self.network_failure);
        let reported = Arc::clone(&self.reported_bytes);
        let panics = Arc::clone(&self.panic_next_download);
        Arc::new(move |dir, manifest, cancel, mut on_progress| {
            let downloads = Arc::clone(&downloads);
            let hold = Arc::clone(&hold);
            let release = Arc::clone(&release);
            let failure = Arc::clone(&failure);
            let reported = Arc::clone(&reported);
            let panics = Arc::clone(&panics);
            Box::pin(async move {
                downloads.fetch_add(1, Ordering::SeqCst);
                assert!(
                    !panics.swap(false, Ordering::SeqCst),
                    "the fake download was told to panic"
                );
                let total_bytes = manifest.total_bytes();
                let bytes = *reported.lock().unwrap();
                if let Some(downloaded_bytes) = bytes {
                    on_progress(Progress {
                        downloaded_bytes,
                        total_bytes,
                    });
                }
                if hold.load(Ordering::SeqCst) {
                    loop {
                        if cancel.load(Ordering::Relaxed) {
                            return Err(DownloadError::Cancelled);
                        }
                        let timeout = Duration::from_millis(1);
                        if tokio::time::timeout(timeout, release.notified())
                            .await
                            .is_ok()
                        {
                            break;
                        }
                    }
                }
                let message = failure.lock().unwrap().clone();
                if let Some(message) = message {
                    return Err(DownloadError::Network(message));
                }
                write_files(&dir, &manifest);
                on_progress(Progress {
                    downloaded_bytes: total_bytes,
                    total_bytes,
                });
                Ok(())
            })
        })
    }
}

/// Answers `load`, `stop`, `loadTts`, `speak` and `speakStop` like the real sidecar; a sentence
/// keeps playing until `speakStop`, so tests can stop speech mid-reply.
async fn run_fake_sidecar(reads: DuplexStream, mut out: DuplexStream) {
    let mut commands = BufReader::new(reads).lines();
    while let Ok(Some(line)) = commands.next_line().await {
        let command: Command = decode_line(&line).unwrap();
        let reply = match command {
            Command::Load { id, .. } => Some(Event::Ready { id, load_ms: 5 }),
            Command::Stop { id } => Some(Event::Transcript {
                id,
                text: TRANSCRIPT.to_owned(),
                audio_ms: 900,
                infer_ms: 100,
            }),
            Command::LoadTts { id, .. } => Some(Event::TtsReady {
                id,
                load_ms: 5,
                sample_rate: 24_000,
            }),
            Command::Speak {
                reply_id, index, ..
            } => Some(Event::SpeakStarted {
                reply_id,
                index,
                first_audio_ms: 5,
            }),
            Command::SpeakStop { .. } => Some(Event::SpeakDone {
                reply_id: String::new(),
                index: 0,
                reason: SpeakDoneReason::Stopped,
                audio_ms: 0,
                infer_ms: 0,
            }),
            Command::Shutdown { .. } => return,
            _ => None,
        };
        if let Some(reply) = reply {
            out.write_all(encode_line(&reply).unwrap().as_bytes())
                .await
                .unwrap();
        }
    }
}

/// A service for tests that never touch voice: fakes only, no model on disk.
pub(crate) fn inert() -> Arc<VoiceService> {
    Fakes::default().service(crate::test_scratch::path("voice-inert"))
}

/// A fresh, empty in-memory Gemini key store for tests that build an `AppState`.
pub(crate) fn memory_keys() -> Arc<dyn super::gemini::key_store::KeyStore> {
    Arc::new(super::gemini::key_store::MemoryKeyStore::default())
}

/// A Gemini key store whose every call fails, for the unreadable Credential Manager case.
pub(crate) fn broken_keys() -> Arc<dyn super::gemini::key_store::KeyStore> {
    use super::gemini::key_store::{KeyStore, KeyStoreError};

    struct Broken;

    impl KeyStore for Broken {
        fn get(&self) -> Result<Option<super::gemini::ApiKey>, KeyStoreError> {
            Err(KeyStoreError)
        }
        fn set(&self, _key: &super::gemini::ApiKey) -> Result<(), KeyStoreError> {
            Err(KeyStoreError)
        }
        fn clear(&self) -> Result<(), KeyStoreError> {
            Err(KeyStoreError)
        }
    }
    Arc::new(Broken)
}

/// Lets the spawned fake sidecar and manager tasks run to quiescence without moving the clock.
pub(crate) async fn settle() {
    for _ in 0..50 {
        tokio::task::yield_now().await;
    }
}

/// One entry of a crafted archive; `name` is written verbatim, so `../evil` and `C:\x` survive.
pub(crate) struct TarEntry<'a> {
    pub name: &'a str,
    pub kind: tar::EntryType,
    pub data: &'a [u8],
}

impl<'a> TarEntry<'a> {
    pub(crate) fn file(name: &'a str, data: &'a [u8]) -> Self {
        Self {
            name,
            kind: tar::EntryType::Regular,
            data,
        }
    }
}

/// A `.tar.bz2` holding exactly these entries.
pub(crate) fn tar_bz2(entries: &[TarEntry]) -> Vec<u8> {
    let mut builder = tar::Builder::new(Vec::new());
    for entry in entries {
        let mut header = tar::Header::new_gnu();
        header.as_old_mut().name[..entry.name.len()].copy_from_slice(entry.name.as_bytes());
        header.set_entry_type(entry.kind);
        header.set_size(entry.data.len() as u64);
        header.set_mode(0o644);
        header.set_cksum();
        builder.append(&header, entry.data).unwrap();
    }
    let tar = builder.into_inner().unwrap();
    let mut encoder = bzip2::write::BzEncoder::new(Vec::new(), bzip2::Compression::fast());
    std::io::Write::write_all(&mut encoder, &tar).unwrap();
    encoder.finish().unwrap()
}

pub(crate) fn sha256_hex(data: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    format!("{:x}", Sha256::digest(data))
}

/// The default reply voice every test manifest pins.
pub(crate) const TTS_VOICE: &[u8] = b"RIFF default voice";

/// A manifest whose folder is `m`, whose files are `files`, whose archive is `archive`, and whose
/// default voice is `TTS_VOICE` named `v.wav`.
pub(crate) fn tts_manifest_for(archive: &[u8], files: &[(&str, &[u8])]) -> TtsManifest {
    let entries: Vec<String> = files
        .iter()
        .map(|(path, data)| {
            format!(
                r#"{{"path":"{path}","bytes":{},"sha256":"{}"}}"#,
                data.len(),
                sha256_hex(data)
            )
        })
        .collect();
    TtsManifest::parse(&format!(
        r#"{{"version":1,"archive":{{"url":"https://example.test/m.tar.bz2","bytes":{},"sha256":"{}"}},"folder":"m","files":[{}],"voice":{{"url":"https://example.test/v.wav","bytes":{},"sha256":"{}"}}}}"#,
        archive.len(),
        sha256_hex(archive),
        entries.join(","),
        TTS_VOICE.len(),
        sha256_hex(TTS_VOICE)
    ))
    .expect("the test manifest is valid")
}

fn tts_manifest() -> TtsManifest {
    tts_manifest_for(b"archive", &[("model.bin", b"weights")])
}

/// Writes the fake text-to-speech model at its full size, as a finished download leaves it.
pub(crate) fn put_tts_model(data_dir: &Path) {
    write_files(&tts_model_dir(data_dir), &tts_manifest().files_manifest());
}

/// Text-to-speech parts whose download writes the model and counts itself, and whose only
/// Personal Agent session is `personal`.
fn tts_parts(downloads: Arc<AtomicUsize>) -> TtsParts {
    TtsParts {
        manifest: Arc::new(tts_manifest()),
        download: Arc::new(move |dir, manifest, _, _| {
            downloads.fetch_add(1, Ordering::SeqCst);
            Box::pin(async move {
                write_files(&dir, &manifest.files_manifest());
                Ok(())
            })
        }),
        kinds: Arc::new(|id: String| {
            Box::pin(async move { (id == "personal").then_some(SessionKind::Personal) })
        }),
    }
}

/// A loopback HTTP server that serves one body at any path and honours `Range`; the first
/// response is cut after `kill_first_after` bytes to stage a dropped connection.
pub(crate) struct Loopback {
    pub base: String,
    ranges: Arc<Mutex<Vec<Option<String>>>>,
}

impl Loopback {
    pub(crate) async fn serve(body: Vec<u8>, kill_first_after: Option<usize>) -> Loopback {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let ranges = Arc::new(Mutex::new(Vec::new()));
        let (log, killed) = (Arc::clone(&ranges), Arc::new(AtomicBool::new(false)));
        tokio::spawn(async move {
            loop {
                let (stream, _) = listener.accept().await.unwrap();
                let cut = kill_first_after.filter(|_| !killed.swap(true, Ordering::SeqCst));
                tokio::spawn(answer(stream, body.clone(), cut, Arc::clone(&log)));
            }
        });
        Loopback { base, ranges }
    }

    /// The `Range` header value (after `bytes=`) of every request so far, in order.
    pub(crate) fn ranges(&self) -> Vec<Option<String>> {
        self.ranges.lock().unwrap().clone()
    }
}

async fn answer(
    mut stream: tokio::net::TcpStream,
    body: Vec<u8>,
    cut: Option<usize>,
    log: Arc<Mutex<Vec<Option<String>>>>,
) {
    use tokio::io::AsyncReadExt;
    let mut head = Vec::new();
    let mut buf = [0u8; 1024];
    while !head.windows(4).any(|window| window == b"\r\n\r\n") {
        match stream.read(&mut buf).await {
            Ok(0) | Err(_) => return,
            Ok(read) => head.extend_from_slice(&buf[..read]),
        }
    }
    let range = String::from_utf8_lossy(&head).lines().find_map(|line| {
        let line = line.to_ascii_lowercase();
        line.strip_prefix("range: bytes=")
            .map(|value| value.trim().to_owned())
    });
    log.lock().unwrap().push(range.clone());
    let from = range
        .as_deref()
        .and_then(|value| value.trim_end_matches('-').parse::<usize>().ok());
    let part = &body[from.unwrap_or(0)..];
    let mut reply = format!(
        "HTTP/1.1 {}\r\nContent-Length: {}\r\nConnection: close\r\n",
        if from.is_some() {
            "206 Partial Content"
        } else {
            "200 OK"
        },
        part.len()
    );
    if let Some(from) = from {
        reply.push_str(&format!(
            "Content-Range: bytes {from}-{}/{}\r\n",
            body.len() - 1,
            body.len()
        ));
    }
    reply.push_str("\r\n");
    let mut wire = reply.into_bytes();
    wire.extend_from_slice(&part[..cut.unwrap_or(part.len()).min(part.len())]);
    let _ = stream.write_all(&wire).await;
    let _ = stream.flush().await;
}
