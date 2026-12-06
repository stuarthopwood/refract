//! `refract-voice`: speech-to-text sidecar. Speaks the protocol of `refract_voice::protocol` on
//! stdin and stdout; diagnostics go to stderr.

use std::io::{self, BufReader};
use std::process::ExitCode;

use refract_voice::capture::CpalCapture;
use refract_voice::engine::SherpaRecognizer;
use refract_voice::session::{parse_args, run, Settings};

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
    match run(
        settings,
        SherpaRecognizer::beside_exe,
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
