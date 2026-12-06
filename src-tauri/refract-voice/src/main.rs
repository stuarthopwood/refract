//! `refract-voice`: speech-to-text sidecar. Speaks the protocol of `refract_voice::protocol` on
//! stdin and stdout; diagnostics go to stderr.

use std::io::{self, BufReader};
use std::process::ExitCode;
use std::sync::Arc;

use refract_voice::capture::CpalCapture;
use refract_voice::engine::SherpaRecognizer;
use refract_voice::engine_tts::SherpaPocketTts;
use refract_voice::playback::CpalOutput;
use refract_voice::session::{parse_args, run_with_speech, Settings};
use refract_voice::speak::Speech;

fn main() -> ExitCode {
    let default_threads = match parse_args(std::env::args().skip(1)) {
        Ok(threads) => threads,
        Err(e) => {
            eprintln!("refract-voice: {e}");
            return ExitCode::from(2);
        }
    };
    let settings = Settings {
        default_threads,
        ..Settings::default()
    };
    match run_with_speech(
        settings,
        SherpaRecognizer::beside_exe,
        Some(|emit, note| {
            Speech::new(
                SherpaPocketTts::beside_exe,
                Arc::new(CpalOutput::new()),
                emit,
                note,
            )
        }),
        CpalCapture::new(),
        BufReader::new(io::stdin()),
        io::stdout(),
        io::stderr(),
    ) {
        Ok(outcome) => ExitCode::from(outcome.exit_code()),
        Err(e) => {
            eprintln!("refract-voice: {e}");
            ExitCode::from(1)
        }
    }
}
