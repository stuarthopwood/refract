use super::*;

#[test]
fn samples_pushed_by_the_device_thread_are_delivered_once() {
    let shared = Shared::default();
    shared.push(&[0.1, 0.2]);
    shared.push(&[0.3]);

    assert_eq!(shared.drain().unwrap(), vec![0.1, 0.2, 0.3]);
    assert_eq!(shared.drain().unwrap(), Vec::<f32>::new());
}

#[test]
fn a_disconnect_reports_mic_disconnected_and_drops_the_partial_audio() {
    let shared = Shared::default();
    shared.push(&[0.1]);
    shared.disconnect();

    let error = shared.drain().unwrap_err();

    assert_eq!(error.code, ErrorCode::MicDisconnected);
    assert_eq!(shared.finish(), Vec::<f32>::new());
}

#[test]
fn finishing_returns_what_was_not_drained() {
    let shared = Shared::default();
    shared.push(&[0.5, 0.25]);

    assert_eq!(shared.finish(), vec![0.5, 0.25]);
}

#[test]
fn only_a_lost_device_or_stream_ends_the_recording() {
    assert!(ends_recording(ErrorKind::DeviceNotAvailable));
    assert!(ends_recording(ErrorKind::StreamInvalidated));
    assert!(!ends_recording(ErrorKind::DeviceChanged));
    assert!(!ends_recording(ErrorKind::Xrun));
    assert!(!ends_recording(ErrorKind::RealtimeDenied));
}

#[test]
fn an_open_failure_maps_to_mic_unavailable() {
    let error = open_error(
        "cannot open the microphone",
        &cpal::Error::new(ErrorKind::PermissionDenied),
    );

    assert_eq!(error.code, ErrorCode::MicUnavailable);
    assert!(error.message.starts_with("cannot open the microphone"));
}

#[test]
fn an_unparseable_device_id_maps_to_mic_unavailable() {
    let host = cpal::default_host();

    let error = pick_device(&host, Some("no-colon-here")).unwrap_err();

    assert_eq!(error.code, ErrorCode::MicUnavailable);
}

#[test]
fn an_idle_capture_has_nothing_to_drain_or_stop() {
    let mut capture = CpalCapture::new();

    assert_eq!(capture.drain().unwrap(), Vec::<f32>::new());
    assert_eq!(capture.stop(), Vec::<f32>::new());
}
