// Starts independent `gh` calls at once so their process-spawn costs overlap (#2341). Each call
// keeps its own error; a call that panics reports `gh-failed` instead of taking the caller down.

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

/// Starts every call before awaiting any; results come back in call order, errors per call.
pub async fn run_concurrently<T, F, I>(calls: I) -> Vec<Result<T, GhError>>
where
    T: Send + 'static,
    F: Future<Output = Result<T, GhError>> + Send + 'static,
    I: IntoIterator<Item = F>,
{
    let started: Vec<StartedCall<T>> = calls.into_iter().map(start_call).collect();
    let mut results = Vec::with_capacity(started.len());
    for call in started {
        results.push(call.finish().await);
    }
    results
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
        let calls = (0..2u32).map(|n| {
            let barrier = Arc::clone(&barrier);
            async move {
                barrier.wait().await;
                Ok::<_, GhError>(n)
            }
        });
        let results = tokio::time::timeout(Duration::from_secs(5), run_concurrently(calls))
            .await
            .expect("calls did not overlap");
        assert_eq!(results.len(), 2);
    }

    #[tokio::test]
    async fn results_keep_call_order_even_when_a_later_call_finishes_first() {
        let delays = [40u64, 5, 20];
        let calls = delays.iter().enumerate().map(|(index, delay)| {
            let delay = *delay;
            async move {
                tokio::time::sleep(Duration::from_millis(delay)).await;
                Ok::<_, GhError>(index)
            }
        });
        let order: Vec<usize> = run_concurrently(calls)
            .await
            .into_iter()
            .map(|result| result.expect("call succeeds"))
            .collect();
        assert_eq!(order, vec![0, 1, 2]);
    }

    #[tokio::test]
    async fn one_failing_call_keeps_its_error_and_leaves_the_others_intact() {
        let calls = (0..3u32).map(|n| async move {
            if n == 1 {
                Err(GhError::new(GhErrorCode::RateLimited, "search limit"))
            } else {
                Ok(n)
            }
        });
        let results = run_concurrently(calls).await;
        assert_eq!(results[0].as_ref().ok(), Some(&0));
        let err = results[1].as_ref().expect_err("middle call fails");
        assert_eq!(err.code, GhErrorCode::RateLimited);
        assert_eq!(err.message, "search limit");
        assert_eq!(results[2].as_ref().ok(), Some(&2));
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
