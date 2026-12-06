use std::collections::HashMap;
use std::sync::atomic::AtomicBool;
use std::sync::Mutex;

use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

use super::*;

#[derive(Debug, Clone, PartialEq, Eq)]
struct Seen {
    path: String,
    range: Option<String>,
}

#[derive(Default)]
struct Behaviour {
    /// Served under `/m/<name>`; the manifest hash comes from `ManifestFile`, so a body here may differ.
    files: HashMap<String, Vec<u8>>,
    ignore_range: bool,
    /// The first response sends this many body bytes, then the socket closes.
    kill_first_after: Option<usize>,
    /// `/m/<name>` answers 302 to `<location>/<name>`; `/cdn/<name>` serves the file.
    redirect_to: Option<String>,
    /// Any request carrying `Range` is answered 416, as a server that disagrees with the part does.
    refuse_range: bool,
}

struct Server {
    base: String,
    seen: Arc<Mutex<Vec<Seen>>>,
}

impl Server {
    async fn start(behaviour: Behaviour) -> Server {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}/m", listener.local_addr().unwrap());
        let seen = Arc::new(Mutex::new(Vec::new()));
        let behaviour = Arc::new(behaviour);
        let killed = Arc::new(AtomicBool::new(false));
        let log = seen.clone();
        tokio::spawn(async move {
            loop {
                let (stream, _) = listener.accept().await.unwrap();
                tokio::spawn(serve(
                    stream,
                    behaviour.clone(),
                    log.clone(),
                    killed.clone(),
                ));
            }
        });
        Server { base, seen }
    }

    fn requests(&self) -> Vec<Seen> {
        self.seen.lock().unwrap().clone()
    }
}

async fn serve(
    mut stream: TcpStream,
    behaviour: Arc<Behaviour>,
    log: Arc<Mutex<Vec<Seen>>>,
    killed: Arc<AtomicBool>,
) {
    let mut head = Vec::new();
    let mut buf = [0u8; 1024];
    while !head.windows(4).any(|w| w == b"\r\n\r\n") {
        let n = stream.read(&mut buf).await.unwrap();
        if n == 0 {
            return;
        }
        head.extend_from_slice(&buf[..n]);
    }
    let text = String::from_utf8_lossy(&head).to_string();
    let path = text.split_whitespace().nth(1).unwrap().to_string();
    let range = text
        .lines()
        .find_map(|line| {
            line.to_ascii_lowercase()
                .strip_prefix("range: bytes=")
                .map(str::to_string)
        })
        .map(|value| value.trim().to_string());
    log.lock().unwrap().push(Seen {
        path: path.clone(),
        range: range.clone(),
    });

    if let (Some(location), Some(name)) = (&behaviour.redirect_to, path.strip_prefix("/m/")) {
        let reply = format!(
            "HTTP/1.1 302 Found\r\nLocation: {location}{name}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        );
        stream.write_all(reply.as_bytes()).await.unwrap();
        return;
    }
    if behaviour.refuse_range && range.is_some() {
        let reply =
            "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
        stream.write_all(reply.as_bytes()).await.unwrap();
        return;
    }
    let name = path
        .strip_prefix("/m/")
        .or_else(|| path.strip_prefix("/cdn/"))
        .unwrap_or("");
    let Some(data) = behaviour.files.get(name) else {
        let _ = stream
            .write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
            .await;
        return;
    };

    let start = range
        .as_deref()
        .and_then(|value| value.trim_end_matches('-').parse::<usize>().ok())
        .filter(|_| !behaviour.ignore_range);
    let (status, from) = match start {
        Some(from) => ("206 Partial Content", from),
        None => ("200 OK", 0),
    };
    let body = &data[from..];
    let mut reply = format!(
        "HTTP/1.1 {status}\r\nContent-Length: {}\r\nAccept-Ranges: bytes\r\nConnection: close\r\n",
        body.len()
    );
    if start.is_some() {
        reply.push_str(&format!(
            "Content-Range: bytes {from}-{}/{}\r\n",
            data.len() - 1,
            data.len()
        ));
    }
    reply.push_str("\r\n");
    stream.write_all(reply.as_bytes()).await.unwrap();

    let kill_after = behaviour
        .kill_first_after
        .filter(|_| !killed.swap(true, Ordering::SeqCst));
    let limit = kill_after.unwrap_or(body.len());
    for chunk in body[..limit.min(body.len())].chunks(4096) {
        if stream.write_all(chunk).await.is_err() {
            return;
        }
        tokio::task::yield_now().await;
    }
    let _ = stream.flush().await;
}

fn bytes_of(len: usize, seed: u8) -> Vec<u8> {
    (0..len)
        .map(|i| (i as u8).wrapping_mul(31).wrapping_add(seed))
        .collect()
}

fn manifest_for(base: &str, files: &[(&str, &[u8])]) -> Manifest {
    let entries: Vec<String> = files
        .iter()
        .map(|(path, data)| {
            format!(
                r#"{{"path":"{path}","bytes":{},"sha256":"{:x}"}}"#,
                data.len(),
                Sha256::digest(data)
            )
        })
        .collect();
    Manifest::parse(&format!(
        r#"{{"version":1,"baseUrl":"{base}","files":[{}]}}"#,
        entries.join(",")
    ))
    .unwrap()
}

fn serving(files: &[(&str, &[u8])]) -> Behaviour {
    Behaviour {
        files: files
            .iter()
            .map(|(name, data)| (name.to_string(), data.to_vec()))
            .collect(),
        ..Behaviour::default()
    }
}

fn downloader(dir: &Path) -> Downloader {
    let mut downloader = Downloader::new(dir.to_path_buf()).unwrap();
    downloader.free_space = Arc::new(|_| Ok(u64::MAX));
    downloader
}

fn no_cancel() -> AtomicBool {
    AtomicBool::new(false)
}

fn read(dir: &Path, name: &str) -> Vec<u8> {
    std::fs::read(dir.join(name)).unwrap()
}

#[tokio::test]
async fn a_fresh_download_verifies_and_renames_every_file() {
    let (a, b) = (bytes_of(300_000, 1), bytes_of(5_000, 2));
    let files: [(&str, &[u8]); 2] = [("a.bin", &a), ("b.txt", &b)];
    let server = Server::start(serving(&files)).await;
    let dir = tempfile::tempdir().unwrap();
    let mut last = None;

    downloader(dir.path())
        .download(&manifest_for(&server.base, &files), &no_cancel(), |p| {
            last = Some(p)
        })
        .await
        .unwrap();

    assert_eq!(read(dir.path(), "a.bin"), a);
    assert_eq!(read(dir.path(), "b.txt"), b);
    assert!(!dir.path().join("a.bin.part").exists());
    assert!(!dir.path().join("b.txt.part").exists());
    assert_eq!(
        last,
        Some(Progress {
            downloaded_bytes: 305_000,
            total_bytes: 305_000
        })
    );
}

#[tokio::test]
async fn a_killed_connection_resumes_from_the_part_offset_and_ends_with_the_right_hash() {
    let data = bytes_of(400_000, 3);
    let files: [(&str, &[u8]); 1] = [("a.bin", &data)];
    let mut behaviour = serving(&files);
    behaviour.kill_first_after = Some(120_000);
    let server = Server::start(behaviour).await;
    let manifest = manifest_for(&server.base, &files);
    let dir = tempfile::tempdir().unwrap();
    let engine = downloader(dir.path());

    let err = engine
        .download(&manifest, &no_cancel(), |_| {})
        .await
        .unwrap_err();

    assert_eq!(err.code(), "network", "{err}");
    let kept = std::fs::metadata(dir.path().join("a.bin.part"))
        .unwrap()
        .len();
    assert!(kept > 0 && kept < 400_000, "{kept}");
    engine
        .download(&manifest, &no_cancel(), |_| {})
        .await
        .unwrap();
    assert_eq!(read(dir.path(), "a.bin"), data);
    assert!(!dir.path().join("a.bin.part").exists());
    let ranges: Vec<Option<String>> = server.requests().into_iter().map(|s| s.range).collect();
    assert_eq!(ranges, vec![None, Some(format!("{kept}-"))]);
}

#[tokio::test]
async fn a_tampered_body_deletes_the_file_and_reports_model_corrupt() {
    let genuine = bytes_of(50_000, 4);
    let mut tampered = genuine.clone();
    tampered[25_000] ^= 0xff;
    let server = Server::start(serving(&[("a.bin", &tampered)])).await;
    let dir = tempfile::tempdir().unwrap();

    let err = downloader(dir.path())
        .download(
            &manifest_for(&server.base, &[("a.bin", &genuine)]),
            &no_cancel(),
            |_| {},
        )
        .await
        .unwrap_err();

    assert_eq!(err.code(), "model_corrupt");
    assert!(!dir.path().join("a.bin").exists());
    assert!(!dir.path().join("a.bin.part").exists());
}

#[tokio::test]
async fn cancel_keeps_the_part_and_a_second_run_completes() {
    let data = bytes_of(2_000_000, 5);
    let files: [(&str, &[u8]); 1] = [("a.bin", &data)];
    let server = Server::start(serving(&files)).await;
    let manifest = manifest_for(&server.base, &files);
    let dir = tempfile::tempdir().unwrap();
    let mut engine = downloader(dir.path());
    engine.progress_interval = Duration::ZERO;
    let cancel = AtomicBool::new(false);

    let err = engine
        .download(&manifest, &cancel, |p| {
            if p.downloaded_bytes >= 64 * 1024 {
                cancel.store(true, Ordering::Relaxed);
            }
        })
        .await
        .unwrap_err();

    assert_eq!(err, DownloadError::Cancelled);
    let kept = std::fs::metadata(dir.path().join("a.bin.part"))
        .unwrap()
        .len();
    assert!(kept >= 64 * 1024, "{kept}");
    assert!(!dir.path().join("a.bin").exists());
    engine
        .download(&manifest, &no_cancel(), |_| {})
        .await
        .unwrap();
    assert_eq!(read(dir.path(), "a.bin"), data);
    let last = server.requests().pop().unwrap();
    assert_eq!(last.range, Some(format!("{kept}-")));
}

#[tokio::test]
async fn less_than_one_gigabyte_free_refuses_before_any_request() {
    let data = bytes_of(1_000, 6);
    let files: [(&str, &[u8]); 1] = [("a.bin", &data)];
    let server = Server::start(serving(&files)).await;
    let manifest = manifest_for(&server.base, &files);
    let dir = tempfile::tempdir().unwrap();
    let mut engine = downloader(dir.path());
    engine.free_space = Arc::new(|_| Ok(MIN_FREE_BYTES - 1));

    let err = engine
        .download(&manifest, &no_cancel(), |_| {})
        .await
        .unwrap_err();

    assert_eq!(err.code(), "insufficient-space");
    assert!(server.requests().is_empty());
    engine.free_space = Arc::new(|_| Ok(MIN_FREE_BYTES));
    engine
        .download(&manifest, &no_cancel(), |_| {})
        .await
        .unwrap();
    assert_eq!(read(dir.path(), "a.bin"), data);
}

#[tokio::test]
async fn a_file_that_already_verifies_is_not_requested_again() {
    let (a, b) = (bytes_of(10_000, 7), bytes_of(20_000, 8));
    let files: [(&str, &[u8]); 2] = [("a.bin", &a), ("b.bin", &b)];
    let server = Server::start(serving(&files)).await;
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("a.bin"), &a).unwrap();

    downloader(dir.path())
        .download(&manifest_for(&server.base, &files), &no_cancel(), |_| {})
        .await
        .unwrap();

    let paths: Vec<String> = server.requests().into_iter().map(|s| s.path).collect();
    assert_eq!(paths, vec!["/m/b.bin"]);
}

#[tokio::test]
async fn a_complete_set_needs_no_request_and_no_free_space() {
    let a = bytes_of(10_000, 9);
    let files: [(&str, &[u8]); 1] = [("a.bin", &a)];
    let server = Server::start(serving(&files)).await;
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("a.bin"), &a).unwrap();
    let mut engine = downloader(dir.path());
    engine.free_space = Arc::new(|_| Ok(0));

    engine
        .download(&manifest_for(&server.base, &files), &no_cancel(), |_| {})
        .await
        .unwrap();

    assert!(server.requests().is_empty());
}

#[tokio::test]
async fn a_final_file_with_the_wrong_content_is_replaced() {
    let data = bytes_of(10_000, 10);
    let files: [(&str, &[u8]); 1] = [("a.bin", &data)];
    let server = Server::start(serving(&files)).await;
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("a.bin"), bytes_of(10_000, 11)).unwrap();

    downloader(dir.path())
        .download(&manifest_for(&server.base, &files), &no_cancel(), |_| {})
        .await
        .unwrap();

    assert_eq!(read(dir.path(), "a.bin"), data);
}

#[tokio::test]
async fn a_server_that_ignores_range_restarts_the_file_cleanly() {
    let data = bytes_of(200_000, 12);
    let files: [(&str, &[u8]); 1] = [("a.bin", &data)];
    let mut behaviour = serving(&files);
    behaviour.ignore_range = true;
    let server = Server::start(behaviour).await;
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("a.bin.part"), &data[..70_000]).unwrap();
    let mut last = None;

    downloader(dir.path())
        .download(&manifest_for(&server.base, &files), &no_cancel(), |p| {
            last = Some(p)
        })
        .await
        .unwrap();

    assert_eq!(server.requests()[0].range, Some("70000-".to_string()));
    assert_eq!(read(dir.path(), "a.bin"), data);
    assert_eq!(last.unwrap().downloaded_bytes, 200_000);
}

#[tokio::test]
async fn a_part_longer_than_the_file_is_discarded_and_the_file_downloaded_whole() {
    let data = bytes_of(5_000, 13);
    let files: [(&str, &[u8]); 1] = [("a.bin", &data)];
    let server = Server::start(serving(&files)).await;
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("a.bin.part"), bytes_of(9_000, 13)).unwrap();

    downloader(dir.path())
        .download(&manifest_for(&server.base, &files), &no_cancel(), |_| {})
        .await
        .unwrap();

    assert_eq!(server.requests()[0].range, None);
    assert_eq!(read(dir.path(), "a.bin"), data);
}

#[tokio::test]
async fn a_complete_part_is_verified_and_renamed_without_a_request() {
    let data = bytes_of(5_000, 14);
    let files: [(&str, &[u8]); 1] = [("a.bin", &data)];
    let server = Server::start(serving(&files)).await;
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("a.bin.part"), &data).unwrap();

    downloader(dir.path())
        .download(&manifest_for(&server.base, &files), &no_cancel(), |_| {})
        .await
        .unwrap();

    assert!(server.requests().is_empty());
    assert_eq!(read(dir.path(), "a.bin"), data);
}

#[tokio::test]
async fn a_same_origin_redirect_is_followed_with_the_range_header() {
    let data = bytes_of(60_000, 15);
    let files: [(&str, &[u8]); 1] = [("a.bin", &data)];
    let mut behaviour = serving(&files);
    behaviour.redirect_to = Some("/cdn/".to_string());
    let server = Server::start(behaviour).await;
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("a.bin.part"), &data[..1_000]).unwrap();

    downloader(dir.path())
        .download(&manifest_for(&server.base, &files), &no_cancel(), |_| {})
        .await
        .unwrap();

    let seen = server.requests();
    assert_eq!(seen[1].path, "/cdn/a.bin");
    assert_eq!(seen[1].range, Some("1000-".to_string()));
    assert_eq!(read(dir.path(), "a.bin"), data);
}

#[tokio::test]
async fn a_redirect_to_a_different_plain_http_host_is_refused() {
    let data = bytes_of(1_000, 16);
    let files: [(&str, &[u8]); 1] = [("a.bin", &data)];
    let mut behaviour = serving(&files);
    behaviour.redirect_to = Some("http://elsewhere.invalid/".to_string());
    let server = Server::start(behaviour).await;
    let dir = tempfile::tempdir().unwrap();

    let err = downloader(dir.path())
        .download(&manifest_for(&server.base, &files), &no_cancel(), |_| {})
        .await
        .unwrap_err();

    assert_eq!(err.code(), "network");
    assert!(err.to_string().contains("insecure"), "{err}");
}

#[tokio::test]
async fn a_missing_file_is_a_network_error() {
    let data = bytes_of(1_000, 17);
    let server = Server::start(serving(&[])).await;
    let dir = tempfile::tempdir().unwrap();

    let err = downloader(dir.path())
        .download(
            &manifest_for(&server.base, &[("a.bin", &data)]),
            &no_cancel(),
            |_| {},
        )
        .await
        .unwrap_err();

    assert_eq!(err.code(), "network");
    assert!(err.to_string().contains("404"), "{err}");
}

#[tokio::test(start_paused = true)]
async fn a_burst_inside_the_interval_reports_once_and_the_final_report_still_goes_out() {
    let mut reports = Vec::new();
    let mut reporter = Reporter {
        total: 1_000,
        done: 0,
        last: None,
        interval: PROGRESS_INTERVAL,
        callback: |p: Progress| reports.push(p.downloaded_bytes),
    };

    for _ in 0..5 {
        reporter.add(100);
        tokio::time::advance(Duration::from_millis(50)).await;
    }
    reporter.emit();

    assert_eq!(reports, vec![100, 500]);
}

#[tokio::test(start_paused = true)]
async fn a_report_goes_out_again_once_the_interval_has_passed() {
    let mut reports = Vec::new();
    let mut reporter = Reporter {
        total: 1_000,
        done: 0,
        last: None,
        interval: PROGRESS_INTERVAL,
        callback: |p: Progress| reports.push(p.downloaded_bytes),
    };

    reporter.add(100);
    reporter.add(100);
    tokio::time::advance(PROGRESS_INTERVAL).await;
    reporter.add(100);

    assert_eq!(reports, vec![100, 300]);
}

#[tokio::test]
async fn a_range_refusal_restarts_the_file_and_progress_still_ends_at_the_total() {
    let data = bytes_of(120_000, 19);
    let files: [(&str, &[u8]); 1] = [("a.bin", &data)];
    let mut behaviour = serving(&files);
    behaviour.refuse_range = true;
    let server = Server::start(behaviour).await;
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("a.bin.part"), &data[..40_000]).unwrap();
    let mut last = None;

    downloader(dir.path())
        .download(&manifest_for(&server.base, &files), &no_cancel(), |p| {
            last = Some(p)
        })
        .await
        .unwrap();

    let ranges: Vec<Option<String>> = server.requests().into_iter().map(|s| s.range).collect();
    assert_eq!(ranges, vec![Some("40000-".to_string()), None]);
    assert_eq!(read(dir.path(), "a.bin"), data);
    assert!(!dir.path().join("a.bin.part").exists());
    assert_eq!(
        last,
        Some(Progress {
            downloaded_bytes: 120_000,
            total_bytes: 120_000
        })
    );
}

#[tokio::test]
async fn a_body_longer_than_the_manifest_size_is_cut_off_and_its_part_deleted() {
    let genuine = bytes_of(50_000, 20);
    let mut oversized = genuine.clone();
    oversized.extend(bytes_of(400_000, 21));
    let server = Server::start(serving(&[("a.bin", &oversized)])).await;
    let dir = tempfile::tempdir().unwrap();

    let err = downloader(dir.path())
        .download(
            &manifest_for(&server.base, &[("a.bin", &genuine)]),
            &no_cancel(),
            |_| {},
        )
        .await
        .unwrap_err();

    assert_eq!(err.code(), "model_corrupt");
    assert!(!dir.path().join("a.bin").exists());
    assert!(!dir.path().join("a.bin.part").exists());
}

#[tokio::test]
async fn a_resumed_body_is_capped_at_the_bytes_the_part_still_needs() {
    let genuine = bytes_of(50_000, 22);
    let mut oversized = genuine.clone();
    oversized.extend(bytes_of(400_000, 23));
    let server = Server::start(serving(&[("a.bin", &oversized)])).await;
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("a.bin.part"), &genuine[..20_000]).unwrap();

    let err = downloader(dir.path())
        .download(
            &manifest_for(&server.base, &[("a.bin", &genuine)]),
            &no_cancel(),
            |_| {},
        )
        .await
        .unwrap_err();

    assert_eq!(err.code(), "model_corrupt");
    assert_eq!(server.requests()[0].range, Some("20000-".to_string()));
    assert!(!dir.path().join("a.bin.part").exists());
}

#[test]
fn error_codes_match_the_ipc_contract() {
    let cases = [
        (
            DownloadError::InsufficientSpace { free_bytes: 0 },
            "insufficient-space",
        ),
        (
            DownloadError::ModelCorrupt { path: "x".into() },
            "model_corrupt",
        ),
        (DownloadError::Network("x".into()), "network"),
        (DownloadError::Cancelled, "cancelled"),
        (DownloadError::Internal("x".into()), "internal"),
    ];
    for (error, code) in cases {
        assert_eq!(error.code(), code);
    }
}

#[test]
fn free_space_of_an_existing_folder_is_readable() {
    let dir = tempfile::tempdir().unwrap();

    assert!(free_space_bytes(dir.path()).unwrap() > 0);
}

const LICENSE_TEXT: &[u8] = b"Creative Commons Attribution 4.0 International\n";
const NOTICE_TEXT: &[u8] =
    b"Fluid Speech Pro by FluidVoice. Built on NVIDIA Parakeet TDT 0.6B v3.\n";

#[tokio::test]
async fn the_licence_and_notice_land_beside_the_weights_with_their_exact_text() {
    let weights = bytes_of(20_000, 6);
    let files: [(&str, &[u8]); 3] = [
        ("model.onnx", &weights),
        ("LICENSE", LICENSE_TEXT),
        ("NOTICE", NOTICE_TEXT),
    ];
    let server = Server::start(serving(&files)).await;
    let dir = tempfile::tempdir().unwrap();

    downloader(dir.path())
        .download(&manifest_for(&server.base, &files), &no_cancel(), |_| {})
        .await
        .unwrap();

    assert_eq!(read(dir.path(), "model.onnx"), weights);
    assert_eq!(read(dir.path(), "LICENSE"), LICENSE_TEXT);
    assert_eq!(read(dir.path(), "NOTICE"), NOTICE_TEXT);
}

#[tokio::test]
async fn an_altered_notice_is_deleted_and_the_model_is_not_complete() {
    let weights = bytes_of(20_000, 7);
    let served: [(&str, &[u8]); 3] = [
        ("model.onnx", &weights),
        ("LICENSE", LICENSE_TEXT),
        (
            "NOTICE",
            b"Fluid Speech Pro by FluidVoice. Built on NVIDIA Parakeet TDT 0.6B v4.\n",
        ),
    ];
    let pinned: [(&str, &[u8]); 3] = [
        ("model.onnx", &weights),
        ("LICENSE", LICENSE_TEXT),
        ("NOTICE", NOTICE_TEXT),
    ];
    let server = Server::start(serving(&served)).await;
    let manifest = manifest_for(&server.base, &pinned);
    let dir = tempfile::tempdir().unwrap();

    let err = downloader(dir.path())
        .download(&manifest, &no_cancel(), |_| {})
        .await
        .unwrap_err();

    assert_eq!(err.code(), "model_corrupt");
    assert!(!dir.path().join("NOTICE").exists());
    assert!(!crate::voice::model_files_present(dir.path(), &manifest));
}
