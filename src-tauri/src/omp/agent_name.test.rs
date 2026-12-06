use std::future::Future;
use std::pin::Pin;

use tokio::sync::Mutex;

use super::super::config::{OmpConfigError, OmpConfigErrorCode};
use super::*;

struct Version {
    reply: Result<&'static str, ()>,
    calls: Mutex<usize>,
}

impl Version {
    fn new(reply: Result<&'static str, ()>) -> Self {
        Self {
            reply,
            calls: Mutex::new(0),
        }
    }
}

impl OmpExecutor for Version {
    fn call<'a>(
        &'a self,
        _args: &'a [String],
        _failure_message: &'a str,
        _strip_env_vars: &'a [&'a str],
    ) -> Pin<Box<dyn Future<Output = Result<String, OmpConfigError>> + Send + 'a>> {
        Box::pin(async move {
            *self.calls.lock().await += 1;
            self.reply.map(str::to_string).map_err(|()| {
                OmpConfigError::new(OmpConfigErrorCode::OmpFailed, "omp did not answer")
            })
        })
    }
}

fn pair(name: &str) -> Vec<String> {
    vec!["--agent-name".to_string(), name.to_string()]
}

#[test]
fn the_flag_is_passed_from_the_first_version_that_has_it() {
    for version in [(19, 4, 3), (19, 4, 4), (19, 5, 0), (20, 0, 0)] {
        assert_eq!(
            flag_args(Some("PriyaTestLead"), Some(version)),
            pair("PriyaTestLead"),
            "{version:?}"
        );
    }
}

#[test]
fn an_older_or_unknown_version_gets_no_flag() {
    for version in [Some((19, 4, 2)), Some((19, 4, 1)), Some((18, 99, 9)), None] {
        assert!(
            flag_args(Some("PriyaTestLead"), version).is_empty(),
            "{version:?}"
        );
    }
}

#[test]
fn no_persona_or_an_empty_name_gets_no_flag() {
    assert!(flag_args(None, Some((19, 4, 4))).is_empty());
    assert!(flag_args(Some("  "), Some((19, 4, 4))).is_empty());
}

#[test]
fn a_name_that_is_not_a_valid_task_name_gets_no_flag() {
    let too_long = "a".repeat(33);
    for bad in ["--cwd", "Priya Shah", "Priya\nLead", too_long.as_str()] {
        assert!(flag_args(Some(bad), Some((19, 4, 4))).is_empty(), "{bad:?}");
    }
}

#[tokio::test]
async fn a_current_omp_is_asked_once_and_the_flag_follows() {
    let omp = Version::new(Ok("omp/19.4.4\n"));
    assert_eq!(launch_args_with(&omp, Some("Priya")).await, pair("Priya"));
    assert_eq!(*omp.calls.lock().await, 1);
}

#[tokio::test]
async fn an_old_omp_starts_without_the_flag() {
    let omp = Version::new(Ok("omp/19.4.1\n"));
    assert!(launch_args_with(&omp, Some("Priya")).await.is_empty());
}

#[tokio::test]
async fn a_failed_or_unreadable_version_starts_without_the_flag() {
    for omp in [Version::new(Err(())), Version::new(Ok("unknown\n"))] {
        assert!(launch_args_with(&omp, Some("Priya")).await.is_empty());
    }
}

#[tokio::test]
async fn no_persona_never_runs_omp() {
    let omp = Version::new(Ok("omp/19.4.4\n"));
    assert!(launch_args_with(&omp, None).await.is_empty());
    assert_eq!(*omp.calls.lock().await, 0);
}
