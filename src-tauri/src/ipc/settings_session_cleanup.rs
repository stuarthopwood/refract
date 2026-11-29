// IPC handler for `settings.setSessionCleanup` (#476, FR-268). Own file for the 600-line cap (#806).
use serde_json::Value;

use super::{AppState, Dispatcher, HandlerFuture, IpcError};
use crate::store::settings::session_cleanup::{valid_archive_days, valid_delete_days};

pub fn register(d: &mut Dispatcher) {
    d.register("settings.setSessionCleanup", settings_set_session_cleanup);
}

fn invalid(detail: &str) -> IpcError {
    IpcError::new(
        "invalid-argument",
        format!("settings.setSessionCleanup expects {detail}"),
    )
}

/// `null` is Never; any other value must be one of the offered whole-day choices.
fn read_period(
    object: &serde_json::Map<String, Value>,
    key: &str,
    valid: fn(Option<u32>) -> bool,
) -> Result<Option<u32>, IpcError> {
    let days = match object.get(key) {
        Some(Value::Null) => None,
        Some(value) => Some(
            value
                .as_u64()
                .and_then(|days| u32::try_from(days).ok())
                .ok_or_else(|| invalid(&format!("`{key}` to be null or a whole number")))?,
        ),
        None => return Err(invalid(&format!("`{key}`"))),
    };
    if valid(days) {
        Ok(days)
    } else {
        Err(invalid(&format!(
            "`{key}` to be one of the offered periods"
        )))
    }
}

fn parse_args(args: &[Value]) -> Result<(Option<u32>, Option<u32>), IpcError> {
    let object = args
        .first()
        .and_then(Value::as_object)
        .ok_or_else(|| invalid("an object argument"))?;
    Ok((
        read_period(object, "archiveAfterDays", valid_archive_days)?,
        read_period(object, "deleteAfterDays", valid_delete_days)?,
    ))
}

pub fn settings_set_session_cleanup(state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let (archive_after_days, delete_after_days) = parse_args(&args)?;
        let value = state
            .settings
            .lock()
            .await
            .set_session_cleanup(archive_after_days, delete_after_days)
            .await
            .map_err(|err| IpcError::new("git-failed", err.to_string()))?;
        let value_json = serde_json::to_value(value).expect("Settings is always JSON-serialisable");
        state.session_manager.emit_settings_changed(&value_json);
        Ok(value_json)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn should_parse_offered_periods_and_null_as_never() {
        let parsed = parse_args(&[json!({ "archiveAfterDays": 14, "deleteAfterDays": 60 })]);
        assert_eq!(parsed.unwrap(), (Some(14), Some(60)));
        let never = parse_args(&[json!({ "archiveAfterDays": null, "deleteAfterDays": null })]);
        assert_eq!(never.unwrap(), (None, None));
    }

    #[test]
    fn should_reject_every_other_argument_as_invalid() {
        for bad in [
            json!(null),
            json!("on"),
            json!({ "archiveAfterDays": 7 }),
            json!({ "deleteAfterDays": null }),
            json!({ "archiveAfterDays": 5, "deleteAfterDays": null }),
            json!({ "archiveAfterDays": 7, "deleteAfterDays": 3 }),
            json!({ "archiveAfterDays": 7, "deleteAfterDays": 8 }),
            json!({ "archiveAfterDays": "7", "deleteAfterDays": null }),
            json!({ "archiveAfterDays": -7, "deleteAfterDays": null }),
            json!({ "archiveAfterDays": 7.5, "deleteAfterDays": null }),
            json!({ "archiveAfterDays": 99_999_999_999u64, "deleteAfterDays": null }),
        ] {
            let err = parse_args(std::slice::from_ref(&bad)).unwrap_err();
            assert_eq!(err.code, "invalid-argument", "{bad}");
        }
        assert!(parse_args(&[]).is_err());
    }
}
