//! What the Gemini spoken-reply pipeline tells the usage recorder for each sentence.

use super::*;
use crate::usage::voice_recorder::{RowId, VoiceCounts, VoiceProvider};
use crate::voice::test_support::{counting_usage, usage_metadata, FakeCloudUsage, UsageCall};

const MODEL: &str = "gemini-3.8-flash-tts";

/// What the next synthesis request does.
enum Step {
    Speak {
        audio_seconds: f64,
        counts: VoiceCounts,
    },
    Fail(FailedCall),
    /// Never answers, like a request still in flight when the user stops.
    Hang,
}

struct Scripted(Mutex<VecDeque<Step>>);

impl Synthesizer for Scripted {
    async fn render(
        &self,
        model: &str,
        _voice: &str,
        _text: &str,
    ) -> Result<SpeechAudio, FailedCall> {
        let step = self
            .0
            .lock()
            .unwrap()
            .pop_front()
            .expect("the script has a step for every request");
        match step {
            Step::Speak {
                audio_seconds,
                counts,
            } => Ok(SpeechAudio {
                model: model.to_owned(),
                clip: AudioClip::new(24_000, vec![0; 4]).unwrap(),
                audio_seconds,
                usage_metadata: Some(usage_metadata(counts)),
            }),
            Step::Fail(failed) => Err(failed),
            Step::Hang => std::future::pending().await,
        }
    }
}

struct Mute;

impl ClipPlayer for Mute {
    async fn play(&self, _request: &SentenceRequest, _clip: &AudioClip) -> Result<(), VoiceError> {
        Ok(())
    }
}

fn counted(steps: Vec<Step>) -> (CloudSpeaker, Scripted, Arc<FakeCloudUsage>) {
    let (fake, sink) = counting_usage();
    (
        CloudSpeaker::new().with_usage(Some(sink)),
        Scripted(Mutex::new(steps.into())),
        fake,
    )
}

async fn say(
    speaker: &CloudSpeaker,
    synth: &Scripted,
    index: u32,
    text: &str,
) -> Result<(), CloudSpeakError> {
    say_through(speaker, synth, &Mute, index, text).await
}

async fn say_through<P: ClipPlayer>(
    speaker: &CloudSpeaker,
    synth: &Scripted,
    player: &P,
    index: u32,
    text: &str,
) -> Result<(), CloudSpeakError> {
    let target = SpeechTarget {
        model: MODEL.to_owned(),
        voice: None,
    };
    let request = SentenceRequest {
        session_id: "personal".to_owned(),
        reply_id: "r".to_owned(),
        index,
        text: text.to_owned(),
        enabled: true,
    };
    speaker
        .speak_sentence_cloud(synth, player, &target, &request)
        .await
}

async fn let_tasks_run() {
    for _ in 0..10 {
        tokio::task::yield_now().await;
    }
}

fn opened(row: i64) -> UsageCall {
    UsageCall::Start {
        row: RowId::for_test(row),
        mode: UsageMode::Replies,
        provider: VoiceProvider::Gemini,
        model: MODEL.to_owned(),
    }
}

fn closed(row: i64, audio_seconds: f64, counts: VoiceCounts, reason: EndReason) -> UsageCall {
    UsageCall::Finish {
        row: RowId::for_test(row),
        audio_seconds,
        counts,
        reason,
    }
}

const FIRST: VoiceCounts = VoiceCounts {
    input_audio: 0,
    output_audio: 500,
    input_text: 30,
    output_text: 0,
};

const SECOND: VoiceCounts = VoiceCounts {
    input_audio: 0,
    output_audio: 380,
    input_text: 25,
    output_text: 4,
};

#[tokio::test]
async fn each_spoken_sentence_opens_one_replies_row_and_closes_it_with_its_own_usage() {
    let (speaker, synth, usage) = counted(vec![
        Step::Speak {
            audio_seconds: 0.75,
            counts: FIRST,
        },
        Step::Speak {
            audio_seconds: 0.5,
            counts: SECOND,
        },
    ]);

    say(&speaker, &synth, 0, "one").await.unwrap();
    say(&speaker, &synth, 1, "two").await.unwrap();

    assert_eq!(
        usage.calls(),
        [
            opened(1),
            closed(1, 0.75, FIRST, EndReason::Normal),
            opened(2),
            closed(2, 0.5, SECOND, EndReason::Normal),
        ]
    );
}

#[tokio::test]
async fn a_failed_sentence_closes_its_row_as_an_error_with_what_the_call_spent() {
    let failed = FailedCall {
        error: GeminiError::Offline,
        model: MODEL.to_owned(),
        audio_seconds: 0.5,
        usage_metadata: Some(usage_metadata(FIRST)),
        detail: Default::default(),
    };
    let expected = CloudSpeakError::from(failed.clone());
    let (speaker, synth, usage) = counted(vec![Step::Fail(failed)]);

    let result = say(&speaker, &synth, 0, "one").await;

    assert_eq!(result, Err(expected));
    assert_eq!(
        usage.calls(),
        [opened(1), closed(1, 0.5, FIRST, EndReason::Error)]
    );
}

#[tokio::test]
async fn a_stop_closes_the_sentence_in_flight_as_normal_and_opens_no_more_rows() {
    let (speaker, synth, usage) = counted(vec![
        Step::Speak {
            audio_seconds: 0.75,
            counts: FIRST,
        },
        Step::Hang,
    ]);
    say(&speaker, &synth, 0, "zero").await.unwrap();

    let stop = async {
        let_tasks_run().await;
        speaker.stop_reply("r");
        let_tasks_run().await;
    };
    let (in_flight, ()) = tokio::join!(say(&speaker, &synth, 1, "one"), stop);
    say(&speaker, &synth, 2, "two").await.unwrap();

    assert!(in_flight.is_ok());
    assert_eq!(
        usage.calls(),
        [
            opened(1),
            closed(1, 0.75, FIRST, EndReason::Normal),
            opened(2),
            closed(2, 0.0, VoiceCounts::default(), EndReason::Normal),
        ]
    );
}

#[tokio::test]
async fn a_sentence_dropped_after_gemini_answered_still_closes_its_row_once_as_normal() {
    let (speaker, synth, usage) = counted(vec![
        Step::Hang,
        Step::Speak {
            audio_seconds: 0.75,
            counts: FIRST,
        },
    ]);

    let stop = async {
        let_tasks_run().await;
        speaker.stop_reply("r");
        let_tasks_run().await;
    };
    let (first, second, ()) = tokio::join!(
        say(&speaker, &synth, 0, "zero"),
        say(&speaker, &synth, 1, "one"),
        stop
    );

    assert!(first.is_ok() && second.is_ok());
    assert_eq!(
        usage.calls(),
        [
            opened(1),
            opened(2),
            closed(2, 0.75, FIRST, EndReason::Normal),
            closed(1, 0.0, VoiceCounts::default(), EndReason::Normal),
        ]
    );
}

struct Broken;

impl ClipPlayer for Broken {
    async fn play(&self, _request: &SentenceRequest, _clip: &AudioClip) -> Result<(), VoiceError> {
        Err(VoiceError::Internal("no speaker".to_owned()))
    }
}

#[tokio::test]
async fn a_sentence_that_fails_to_play_still_closes_its_row_once_as_normal() {
    let (speaker, synth, usage) = counted(vec![Step::Speak {
        audio_seconds: 0.75,
        counts: FIRST,
    }]);

    let result = say_through(&speaker, &synth, &Broken, 0, "one").await;

    assert_eq!(
        result,
        Err(CloudSpeakError::Voice(VoiceError::Internal(
            "no speaker".to_owned()
        )))
    );
    assert_eq!(
        usage.calls(),
        [opened(1), closed(1, 0.75, FIRST, EndReason::Normal)]
    );
}
