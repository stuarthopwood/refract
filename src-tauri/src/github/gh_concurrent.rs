// Starts a `gh` call in the background so its process-spawn cost overlaps other work. A call that
// panics reports `gh-failed` instead of taking the caller down.

use std::future::Future;

use tokio::task::JoinHandle;

use super::gh::{GhError, GhErrorCode};

pub struct StartedCall<T>(JoinHandle<Result<T, GhError>>);

/// Runs `call` in the background from now on; await its answer with `finish`.
pub fn start_call<T, F>(call: F) -> StartedCall<T>
where
    T: Send + 'static,
    F: Future<Output = Result<T, GhError>> + Send + 'static,
{
    StartedCall(tokio::spawn(call))
}

impl<T> StartedCall<T> {
    pub async fn finish(self) -> Result<T, GhError> {
        self.0.await.unwrap_or_else(|_| {
            Err(GhError::new(
                GhErrorCode::GhFailed,
                "A GitHub request stopped unexpectedly.",
            ))
        })
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;
    use std::time::Duration;

    use tokio::sync::Barrier;

    use super::*;

    #[tokio::test]
    async fn calls_overlap_instead_of_running_one_after_another() {
        // Each call waits for the other at the barrier, so a serial run would never get past it.
        let barrier = Arc::new(Barrier::new(2));
        let started: Vec<_> = (0..2u32)
            .map(|n| {
                let barrier = Arc::clone(&barrier);
                start_call(async move {
                    barrier.wait().await;
                    Ok::<_, GhError>(n)
                })
            })
            .collect();
        for (n, call) in started.into_iter().enumerate() {
            let result = tokio::time::timeout(Duration::from_secs(5), call.finish())
                .await
                .expect("calls did not overlap")
                .expect("call succeeds");
            assert_eq!(result, n as u32);
        }
    }

    #[tokio::test]
    async fn a_panicking_call_reports_gh_failed_and_does_not_poison_the_rest() {
        let call = start_call(async {
            if true {
                panic!("boom");
            }
            Ok::<u32, GhError>(1)
        });
        let ok = start_call(async { Ok::<_, GhError>(7u32) });
        let err = call.finish().await.expect_err("panic becomes an error");
        assert_eq!(err.code, GhErrorCode::GhFailed);
        assert_eq!(ok.finish().await.expect("sibling is fine"), 7);
    }
}
