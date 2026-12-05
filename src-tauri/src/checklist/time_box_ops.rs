// Validation of the `timeBox` and `alarm` an `add` or an `edit` carries (FR-641). Both engines call
// it through `ops`, so the agent and the developer are held to one set of rules. The values arrive
// as raw JSON, not typed fields, so an unknown `kind` or a fractional `minutes` is refused with
// `invalid_time_box` or `invalid_alarm` instead of an undecodable op.

use serde_json::{Map, Value};

use super::model::{
    Actor, Alarm, ChecklistItem, TimeBox, DEFAULT_WARN_MINUTES, MAX_DURATION_MINUTES,
    MAX_WARN_MINUTES,
};
use super::ops::{ChecklistError, ErrorCode};
use super::time_box::iso;
use crate::usage::timeutil::parse_iso_ms;

fn bad_box() -> ChecklistError {
    ChecklistError::field(ErrorCode::InvalidTimeBox, "timeBox")
}

fn bad_alarm() -> ChecklistError {
    ChecklistError::field(ErrorCode::InvalidAlarm, "alarm")
}

/// The keys of `map` must be exactly `allowed` (`required` of them present), so a typo is refused
/// rather than ignored.
fn only_keys(map: &Map<String, Value>, required: &[&str], optional: &[&str]) -> bool {
    required.iter().all(|k| map.contains_key(*k))
        && map
            .keys()
            .all(|k| required.contains(&k.as_str()) || optional.contains(&k.as_str()))
}

/// A whole number in `min..=max`; a float, a string or a negative number is `None`.
fn whole(value: Option<&Value>, min: u32, max: u32) -> Option<u32> {
    let n = u32::try_from(value?.as_u64()?).ok()?;
    (min..=max).contains(&n).then_some(n)
}

/// An instant that parses, in the canonical format of `createdAt` so stored values compare alike.
fn instant(value: Option<&Value>) -> Option<(i64, String)> {
    let ms = parse_iso_ms(value?.as_str()?)?;
    Some((ms, iso(ms)))
}

/// `Ok(None)` is `{kind:"none"}`, which clears the box; `Ok(Some(_))` is the box to store.
pub fn validate_time_box(value: &Value) -> Result<Option<TimeBox>, ChecklistError> {
    let map = value.as_object().ok_or_else(bad_box)?;
    let kind = map
        .get("kind")
        .and_then(Value::as_str)
        .ok_or_else(bad_box)?;
    match kind {
        "none" if only_keys(map, &["kind"], &[]) => Ok(None),
        "duration" if only_keys(map, &["kind", "minutes"], &[]) => {
            let minutes = whole(map.get("minutes"), 1, MAX_DURATION_MINUTES).ok_or_else(bad_box)?;
            Ok(Some(TimeBox::Duration { minutes }))
        }
        "due" if only_keys(map, &["kind", "at"], &[]) => {
            let (_, at) = instant(map.get("at")).ok_or_else(bad_box)?;
            Ok(Some(TimeBox::Due { at }))
        }
        "window" if only_keys(map, &["kind", "start", "end"], &[]) => {
            let (start_ms, start) = instant(map.get("start")).ok_or_else(bad_box)?;
            let (end_ms, end) = instant(map.get("end")).ok_or_else(bad_box)?;
            if end_ms <= start_ms {
                return Err(bad_box());
            }
            Ok(Some(TimeBox::Window { start, end }))
        }
        _ => Err(bad_box()),
    }
}

/// `Ok(None)` is `{kind:"none"}`, which clears the bell. A missing `warnMinutes` becomes the
/// default and is stored, so the bell is explicit from the first save (FR-648).
pub fn validate_alarm(value: &Value) -> Result<Option<Alarm>, ChecklistError> {
    let map = value.as_object().ok_or_else(bad_alarm)?;
    if map.get("kind").and_then(Value::as_str) == Some("none") {
        return if only_keys(map, &["kind"], &[]) {
            Ok(None)
        } else {
            Err(bad_alarm())
        };
    }
    if !only_keys(map, &["on"], &["warnMinutes"]) {
        return Err(bad_alarm());
    }
    let on = map
        .get("on")
        .and_then(Value::as_bool)
        .ok_or_else(bad_alarm)?;
    let warn_minutes = match map.get("warnMinutes") {
        None => DEFAULT_WARN_MINUTES,
        some => whole(some, 0, MAX_WARN_MINUTES).ok_or_else(bad_alarm)?,
    };
    Ok(Some(Alarm {
        on,
        warn_minutes: Some(warn_minutes),
    }))
}

/// A validated `timeBox` and `alarm` waiting to be written. Both are checked before either is
/// applied, so a refused call leaves the item as it was. The outer `Option` is "was it sent", the
/// inner one is "`kind: none` clears it".
pub struct TimeFields {
    time_box: Option<Option<TimeBox>>,
    alarm: Option<Option<Alarm>>,
}

/// Checks the two raw values an `add` or `edit` carried; the first bad one refuses the call.
pub fn validate_time_fields(
    time_box: Option<&Value>,
    alarm: Option<&Value>,
) -> Result<TimeFields, ChecklistError> {
    Ok(TimeFields {
        time_box: time_box.map(validate_time_box).transpose()?,
        alarm: alarm.map(validate_alarm).transpose()?,
    })
}

impl TimeFields {
    /// Writes what was sent and returns the wire names of the fields the caller named. The first
    /// time a box is set with no bell stored or sent, the bell is created: on for the developer,
    /// off for the agent, so the agent never makes the app ring unasked (FR-648).
    pub fn apply(self, item: &mut ChecklistItem, actor: Actor) -> Vec<&'static str> {
        let mut changed = Vec::new();
        if let Some(time_box) = self.time_box {
            item.time_box = time_box;
            changed.push("timeBox");
            if item.time_box.is_some() && item.alarm.is_none() && self.alarm.is_none() {
                item.alarm = Some(Alarm {
                    on: actor == Actor::Developer,
                    warn_minutes: Some(DEFAULT_WARN_MINUTES),
                });
            }
        }
        if let Some(alarm) = self.alarm {
            item.alarm = alarm;
            changed.push("alarm");
        }
        changed
    }
}

#[cfg(test)]
#[path = "time_box_ops.test.rs"]
mod tests;
