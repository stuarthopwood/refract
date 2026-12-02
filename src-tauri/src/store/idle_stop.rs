// "Stop idle agents after" setting (#846, spec 145): minutes an idle Session may sit before its
// agent is stopped; `None` is Never. Child module of `settings.rs` for the size cap (#806).
use serde_json::{Map, Value};

use super::{Settings, SettingsStore};

pub(super) const KEY: &str = "idleStopMinutes";

pub const DEFAULT_MINUTES: u32 = 60;
pub const MIN_MINUTES: u32 = 5;
/// One week.
pub const MAX_MINUTES: u32 = 10_080;

pub fn valid_idle_stop_minutes(minutes: Option<u32>) -> bool {
    minutes.is_none_or(|m| (MIN_MINUTES..=MAX_MINUTES).contains(&m))
}

/// An explicit `null` is Never; a missing, non-numeric or out-of-range value is the default.
pub(super) fn parse(object: &Map<String, Value>) -> Option<u32> {
    match object.get(KEY) {
        Some(Value::Null) => None,
        Some(value) => Some(
            value
                .as_u64()
                .and_then(|m| u32::try_from(m).ok())
                .filter(|m| valid_idle_stop_minutes(Some(*m)))
                .unwrap_or(DEFAULT_MINUTES),
        ),
        None => Some(DEFAULT_MINUTES),
    }
}

pub(super) fn write(map: &mut Map<String, Value>, minutes: Option<u32>) {
    map.insert(KEY.to_string(), minutes.map_or(Value::Null, Value::from));
}

impl SettingsStore {
    /// `settings.setIdleStopMinutes`: the caller has validated the value.
    pub async fn set_idle_stop_minutes(
        &mut self,
        minutes: Option<u32>,
    ) -> std::io::Result<Settings> {
        let next = Settings {
            idle_stop_minutes: minutes,
            ..self.data.clone()
        };
        self.persist_whole(next).await
    }
}
