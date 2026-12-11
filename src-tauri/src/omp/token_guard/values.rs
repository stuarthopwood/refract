// Token guard values store (`token-guard.json`). A bad stored value falls back to its default for that key only.

use std::collections::BTreeMap;
use std::path::Path;

use serde_json::{json, Map, Value};

use crate::ipc::model_roles::set_model_role_with;
use crate::omp::config::{
    installed_version_with, list_config_with, set_config_with, OmpConfigError, OmpExecutor,
    RealOmpExecutor,
};

use super::config_yaml;

pub const STORE_VERSION: u32 = 2;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Kind {
    Int,
    Bool,
    Text,
    TextList,
    PercentRecord,
    /// A positive USD amount; unset by default, which omp reads as no cap (#2523).
    Usd,
}

/// Refract's name for the "load rare tools on demand" key. omp 19 calls it `tools.commands`, omp 18.x `tools.xdev`.
pub const RARE_TOOLS_KEY: &str = "tools.commands";
const RARE_TOOLS_KEY_V18: &str = "tools.xdev";
/// omp renamed `tools.xdev` to `tools.commands` in this major version.
const RARE_TOOLS_RENAME_MAJOR: u32 = 19;

/// The key omp itself uses for the rare-tools toggle. An unreadable version gets the current name,
/// so a failing write names a key omp 19 knows.
pub fn rare_tools_omp_key(version: Option<(u32, u32, u32)>) -> &'static str {
    match version {
        Some((major, _, _)) if major < RARE_TOOLS_RENAME_MAJOR => RARE_TOOLS_KEY_V18,
        _ => RARE_TOOLS_KEY,
    }
}

const KEYS: &[(&str, Kind)] = &[
    ("compaction.modelThresholds", Kind::PercentRecord),
    ("compaction.thresholdPercent", Kind::Int),
    ("compaction.idleEnabled", Kind::Bool),
    ("compaction.idleThresholdTokens", Kind::Int),
    ("compaction.idleTimeoutSeconds", Kind::Int),
    ("compaction.methodOrder", Kind::TextList),
    ("snapcompact.toolResults", Kind::Bool),
    ("snapcompact.systemPrompt", Kind::Text),
    ("task.softRequestBudget", Kind::Int),
    ("providers.cacheWarming", Kind::Text),
    ("providers.cacheWarmingStrategy", Kind::Text),
    ("providers.cacheWarmingCompactPercent", Kind::Int),
    ("providers.cacheWarmingCompactTokens", Kind::Int),
    ("providers.cacheRetention", Kind::Text),
    ("task.maxConcurrency", Kind::Int),
    ("autolearn.autoContinue", Kind::Bool),
    ("advisor.reviewMode", Kind::Text),
    ("modelRoles.advisor", Kind::Text),
    ("grep.contextBefore", Kind::Int),
    ("grep.contextAfter", Kind::Int),
    ("read.defaultLimit", Kind::Int),
    ("read.summarize.enabled", Kind::Bool),
    ("todo.eager", Kind::Text),
    ("prewalk.enabled", Kind::Bool),
    ("prewalk.auto", Kind::Text),
    ("plan.defaultOnStartup", Kind::Bool),
    ("tools.artifactSpillThreshold", Kind::Int),
    ("session.maxCost", Kind::Usd),
    ("session.warnCost", Kind::Usd),
    (RARE_TOOLS_KEY, Kind::Bool),
];

pub type ValueMap = BTreeMap<String, Value>;

fn kind_of(key: &str) -> Option<Kind> {
    KEYS.iter().find(|(k, _)| *k == key).map(|(_, kind)| *kind)
}

pub fn is_key(key: &str) -> bool {
    kind_of(key).is_some()
}

pub fn default_for(key: &str) -> Option<Value> {
    Some(match key {
        "compaction.modelThresholds" => json!({}),
        "compaction.thresholdPercent" => json!(70),
        "compaction.idleEnabled" => json!(true),
        "compaction.idleThresholdTokens" => json!(80000),
        "compaction.idleTimeoutSeconds" => json!(240),
        "compaction.methodOrder" => json!(["snapcompact", "shake", "handoff", "soft"]),
        "snapcompact.toolResults" => json!(true),
        "snapcompact.systemPrompt" => json!("none"),
        "task.softRequestBudget" => json!(60),
        "providers.cacheWarming" => json!("idle"),
        "providers.cacheWarmingStrategy" => json!("auto"),
        "providers.cacheWarmingCompactPercent" => json!(60),
        "providers.cacheWarmingCompactTokens" => json!(150000),
        "providers.cacheRetention" => json!("long"),
        "task.maxConcurrency" => json!(6),
        "autolearn.autoContinue" => json!(false),
        // Refract never picks an advisor for the user (#2631): unset until one is chosen.
        "advisor.reviewMode" | "modelRoles.advisor" => Value::Null,
        "grep.contextBefore" => json!(0),
        "grep.contextAfter" => json!(1),
        "read.defaultLimit" => json!(1000),
        "read.summarize.enabled" => json!(false),
        "todo.eager" => json!("default"),
        "prewalk.enabled" => json!(false),
        "prewalk.auto" => json!("on"),
        "plan.defaultOnStartup" => json!(false),
        "tools.artifactSpillThreshold" => json!(30),
        // omp has no default for these: unset means no cap, and `defaults()` leaves them out.
        "session.maxCost" | "session.warnCost" => Value::Null,
        "tools.commands" => json!(true),
        _ => return None,
    })
}

/// Every default omp can be written. A key whose default is "unset" is left out, so a reset-all and
/// the legacy overlay never carry a cap.
pub fn defaults() -> ValueMap {
    KEYS.iter()
        .filter_map(|(key, _)| default_for(key).map(|v| ((*key).to_string(), v)))
        .filter(|(_, v)| !v.is_null())
        .collect()
}

const MAX_TEXT_CHARS: usize = 200;
const MAX_ENTRIES: usize = 64;
const METHODS: &[&str] = &["remote", "snapcompact", "shake", "handoff", "soft"];
const REVIEW_MODES: &[&str] = &["agent-end", "turn"];
const TODO_EAGER_MODES: &[&str] = &["default", "preferred", "always"];
const CACHE_WARMING_MODES: &[&str] = &["off", "streaming", "idle"];
const CACHE_WARMING_STRATEGIES: &[&str] = &["auto", "keepalive", "compact"];
const CACHE_RETENTION_MODES: &[&str] = &["auto", "short", "long", "none"];
const PREWALK_AUTO_MODES: &[&str] = &["off", "suggest", "on", "escalate"];
/// The agent clamps a percent threshold to this range.
const PERCENT_RANGE: std::ops::RangeInclusive<u64> = 1..=99;
const MODEL_THRESHOLD_MAX_TOKENS: u64 = 100_000_000;
/// A cap is a whole number of cents from 1 cent to this ceiling, which only rejects an obvious typo.
const MIN_USD: f64 = 0.01;
const MAX_USD: f64 = 1_000_000.0;

/// Upper bound for a count key (thresholds and line/size counts share the token ceiling).
fn max_count(key: &str) -> u64 {
    match key {
        "compaction.thresholdPercent" | "providers.cacheWarmingCompactPercent" => {
            *PERCENT_RANGE.end()
        }
        "task.maxConcurrency" => 64,
        "task.softRequestBudget" => 10_000,
        _ => 2_000_000,
    }
}

fn min_count(key: &str) -> u64 {
    match key {
        "compaction.thresholdPercent" | "providers.cacheWarmingCompactPercent" => {
            *PERCENT_RANGE.start()
        }
        // A bridge-compaction trigger near zero would compact every long tool call.
        "providers.cacheWarmingCompactTokens" => 1_000,
        _ => 0,
    }
}

fn is_count(value: &Value, min: u64, max: u64) -> bool {
    value.as_u64().is_some_and(|n| (min..=max).contains(&n))
}

fn is_usd(value: &Value) -> bool {
    value.as_f64().is_some_and(|n| {
        let cents = n * 100.0;
        (MIN_USD..=MAX_USD).contains(&n) && (cents - cents.round()).abs() < 1e-6
    })
}

/// `"N%"` with N a whole percent 1-99 (`^(\d{1,2})%$`).
fn is_percent_string(value: &Value) -> bool {
    value
        .as_str()
        .and_then(|s| s.strip_suffix('%'))
        .is_some_and(|digits| {
            (1..=2).contains(&digits.len())
                && !digits.starts_with('0')
                && digits.bytes().all(|b| b.is_ascii_digit())
                && digits
                    .parse::<u64>()
                    .is_ok_and(|n| PERCENT_RANGE.contains(&n))
        })
}

/// `"f<tokens>"`: a fixed trigger in tokens.
fn is_fixed_string(value: &Value) -> bool {
    value
        .as_str()
        .and_then(|s| s.strip_prefix('f'))
        .is_some_and(|digits| {
            (1..=9).contains(&digits.len())
                && !digits.starts_with('0')
                && digits.bytes().all(|b| b.is_ascii_digit())
        })
}

/// A `compaction.modelThresholds` entry: a token base (`120000`), a fixed trigger (`"f200000"`) or a percent (`"80%"`).
fn is_model_threshold(value: &Value) -> bool {
    is_count(value, 1, MODEL_THRESHOLD_MAX_TOKENS)
        || is_fixed_string(value)
        || is_percent_string(value)
}

fn is_text(value: &Value) -> bool {
    value
        .as_str()
        .is_some_and(|s| !s.trim().is_empty() && s.chars().count() <= MAX_TEXT_CHARS)
}

fn is_member(value: &Value, allowed: &[&str]) -> bool {
    value.as_str().is_some_and(|s| allowed.contains(&s))
}

/// Per-type validation (data-model.md): counts are bounded non-negative integers, text is
/// non-empty and short, lists and maps are size-capped, enum-like keys take known values only.
pub fn validate(key: &str, value: &Value) -> Result<(), String> {
    let kind = kind_of(key).ok_or_else(|| format!("Unknown token guard key: {key}"))?;
    let (min, max) = (min_count(key), max_count(key));
    let ok = match (kind, key) {
        (Kind::Int, _) => is_count(value, min, max),
        (Kind::Bool, _) => value.is_boolean(),
        (Kind::Text, "advisor.reviewMode") => is_member(value, REVIEW_MODES),
        (Kind::Text, "providers.cacheWarming") => is_member(value, CACHE_WARMING_MODES),
        (Kind::Text, "providers.cacheWarmingStrategy") => {
            is_member(value, CACHE_WARMING_STRATEGIES)
        }
        (Kind::Text, "providers.cacheRetention") => is_member(value, CACHE_RETENTION_MODES),
        (Kind::Text, "prewalk.auto") => is_member(value, PREWALK_AUTO_MODES),
        (Kind::Text, "todo.eager") => is_member(value, TODO_EAGER_MODES),
        (Kind::Text, _) => is_text(value),
        (Kind::Usd, _) => is_usd(value),
        (Kind::TextList, _) => value.as_array().is_some_and(|items| {
            !items.is_empty()
                && items.len() <= MAX_ENTRIES
                && items.iter().all(|i| is_member(i, METHODS))
        }),
        (Kind::PercentRecord, _) => value.as_object().is_some_and(|map| {
            map.len() <= MAX_ENTRIES
                && map.iter().all(|(k, v)| {
                    !k.trim().is_empty()
                        && k.chars().count() <= MAX_TEXT_CHARS
                        && is_model_threshold(v)
                })
        }),
    };
    if ok {
        Ok(())
    } else {
        Err(format!("Invalid value for {key}"))
    }
}

/// The value `omp config list --json` holds for one omp key, as stored.
fn listed<'a>(list: &'a Value, key: &str) -> Option<&'a Value> {
    match key.strip_prefix("modelRoles.") {
        Some(role) => list.pointer(&format!("/modelRoles/value/{role}")),
        None => list.get(key).and_then(|entry| entry.get("value")),
    }
}

/// The value `omp config list --json` holds for a key, as stored (no validation or default). The
/// rare-tools key is read under whichever of its two omp names the installed omp lists.
pub fn raw_value<'a>(list: &'a Value, key: &str) -> Option<&'a Value> {
    if key == RARE_TOOLS_KEY {
        return listed(list, RARE_TOOLS_KEY).or_else(|| listed(list, RARE_TOOLS_KEY_V18));
    }
    listed(list, key)
}

/// The effective value of every token guard key in one `omp config list --json` result. A value
/// that fails validation (for example omp's own `-1` percent) is shown as Refract's default.
pub fn effective_from_list(list: &Value) -> ValueMap {
    let mut values = defaults();
    for (key, _) in KEYS {
        if let Some(value) = raw_value(list, key).filter(|v| validate(key, v).is_ok()) {
            values.insert((*key).to_string(), value.clone());
        }
    }
    values
}

/// What one `omp config list` yields for the token guard: its values plus the default model
/// (not a token guard key, but it picks the compaction trigger shown next to them).
#[derive(Clone)]
pub struct Global {
    pub values: ValueMap,
    pub default_model: Option<String>,
}

impl Global {
    fn from_list(list: &Value) -> Self {
        Self {
            values: effective_from_list(list),
            default_model: raw_value(list, "modelRoles.default")
                .and_then(Value::as_str)
                .map(str::to_string),
        }
    }
}

/// The last snapshot read from omp. A write patches it instead of paying for another
/// `omp config list` (about 2 s); `load_global` refreshes it, so an outside edit shows up the next
/// time Settings loads.
static SNAPSHOT: std::sync::Mutex<Option<Global>> = std::sync::Mutex::new(None);

fn cached() -> Option<Global> {
    SNAPSHOT.lock().expect("poisoned").clone()
}

fn remember(global: &Global) {
    *SNAPSHOT.lock().expect("poisoned") = Some(global.clone());
}

pub(crate) fn forget() {
    *SNAPSHOT.lock().expect("poisoned") = None;
}

fn omp_error(err: OmpConfigError) -> String {
    format!("Could not save token guard values: {}", err.message)
}

/// Reads every key from the global omp config with one `omp config list`.
pub async fn load_global_with(
    executor: &dyn OmpExecutor,
    config: Option<&Path>,
) -> Result<Global, String> {
    let list = list_config_with(executor, &[])
        .await
        .map_err(|err| format!("Could not read token guard values: {}", err.message))?;
    let mut global = Global::from_list(&list);
    // The list shows omp's own `turn` for an unset review mode; only a stored one is a value.
    if !review_mode_is_stored(config).await {
        global.values.remove(REVIEW_MODE_KEY);
    }
    remember(&global);
    Ok(global)
}

pub async fn load_global(config: Option<&Path>) -> Result<Global, String> {
    load_global_with(&RealOmpExecutor, config).await
}

/// The remembered snapshot, or a fresh read when there is none yet.
async fn current(executor: &dyn OmpExecutor, config: Option<&Path>) -> Result<Global, String> {
    match cached() {
        Some(global) => Ok(global),
        None => load_global_with(executor, config).await,
    }
}

/// Writes the rare-tools toggle under the installed omp's key, then drops the other name from the
/// global config so one key is ever written. `omp config reset` cannot do it: each omp line only
/// knows one of the two names. `config` is `None` when no real config file is in play.
async fn write_rare_tools(
    executor: &dyn OmpExecutor,
    value: &Value,
    config: Option<&Path>,
) -> Result<(), String> {
    // A failed version call leaves the write itself to report omp's trouble.
    let version = installed_version_with(executor).await.ok();
    let key = rare_tools_omp_key(version);
    set_config_with(executor, key, value, &[])
        .await
        .map_err(omp_error)?;
    let Some(config) = config else {
        return Ok(());
    };
    let stale = if key == RARE_TOOLS_KEY {
        RARE_TOOLS_KEY_V18
    } else {
        RARE_TOOLS_KEY
    };
    let leaf = stale.strip_prefix("tools.").unwrap_or(stale);
    // `omp config set` already succeeded, so a failed cleanup only warns. The file is read, edited and
    // renamed with no lock, so an omp write in between can lose the edit.
    if let Err(err) = config_yaml::remove_key_from_file(config, "tools", leaf).await {
        log::warn!(
            "token guard: saved {key}, but could not remove {stale} from the omp config: {err}"
        );
    }
    Ok(())
}

/// True when `value` is the "unset" default of `key`, which only `omp config reset` can write.
fn is_unset(key: &str, value: &Value) -> bool {
    value.is_null() && default_for(key).is_some_and(|d| d.is_null())
}

const ADVISOR_ROLE_KEY: &str = "modelRoles.advisor";
const REVIEW_MODE_KEY: &str = "advisor.reviewMode";

/// Whether the global config file itself holds a review mode. `omp config list` cannot say: it
/// shows omp's own `turn` for an unset key. Only a missing file, or a readable one without the key,
/// is "not stored"; no path, an unreadable file or an unreadable shape counts as stored, so a
/// user's choice is never dropped or overwritten.
async fn review_mode_is_stored(config: Option<&Path>) -> bool {
    let Some(config) = config else {
        return true;
    };
    match tokio::fs::read_to_string(config).await {
        Ok(text) => config_yaml::string_at(&text, &["advisor", "reviewMode"])
            .map_or(true, |stored| stored.is_some()),
        Err(err) => err.kind() != std::io::ErrorKind::NotFound,
    }
}

/// Writes one key to the global omp config. The advisor role is read-merge-written because `omp config get modelRoles.advisor` is unsupported.
pub async fn write_key(
    executor: &dyn OmpExecutor,
    key: &str,
    value: &Value,
    config: Option<&Path>,
) -> Result<(), String> {
    if key == ADVISOR_ROLE_KEY && value.is_null() {
        // `omp config reset modelRoles.advisor` would not drop the key from the role record.
        return set_model_role_with(executor, "advisor", None)
            .await
            .map(|_| ())
            .map_err(omp_error);
    }
    if is_unset(key, value) {
        let args = ["config", "reset", key, "--json"].map(String::from);
        return executor
            .call_config(&args, "Could not save omp config.", &[])
            .await
            .map(|_| ())
            .map_err(omp_error);
    }
    validate(key, value)?;
    if key == ADVISOR_ROLE_KEY {
        let selector = value.as_str().unwrap_or_default();
        return set_model_role_with(executor, "advisor", Some(selector))
            .await
            .map(|_| ())
            .map_err(omp_error);
    }
    if key == RARE_TOOLS_KEY {
        return write_rare_tools(executor, value, config).await;
    }
    set_config_with(executor, key, value, &[])
        .await
        .map(|_| ())
        .map_err(omp_error)
}

/// Stores a deliberate change for one key and returns the new effective values.
pub async fn set(
    executor: &dyn OmpExecutor,
    key: &str,
    value: Value,
    config: Option<&Path>,
) -> Result<Global, String> {
    if let Err(err) = write_key(executor, key, &value, config).await {
        // A write that fails midway (the rare-tools rename) may have changed omp anyway.
        forget();
        return Err(err);
    }
    // Choosing an advisor turns review on, unless the user already chose a cadence. The write lives
    // here, not in `write_key`, so the migration's raw writes never add a review mode.
    let turns_review_on =
        key == ADVISOR_ROLE_KEY && !value.is_null() && !review_mode_is_stored(config).await;
    if turns_review_on {
        let agent_end = json!("agent-end");
        if let Err(err) = set_config_with(executor, REVIEW_MODE_KEY, &agent_end, &[]).await {
            forget();
            return Err(omp_error(err));
        }
    }
    let mut global = current(executor, config).await?;
    // An unset key has no value in the snapshot, as in a fresh `omp config list`.
    if value.is_null() {
        global.values.remove(key);
    } else {
        global.values.insert(key.to_string(), value);
    }
    if turns_review_on {
        global
            .values
            .insert(REVIEW_MODE_KEY.to_string(), json!("agent-end"));
    }
    remember(&global);
    Ok(global)
}

/// Writes Refract's default for one key (omp has no unset) and returns the new effective values.
pub async fn reset(
    executor: &dyn OmpExecutor,
    key: &str,
    config: Option<&Path>,
) -> Result<Global, String> {
    let default = default_for(key).ok_or_else(|| format!("Unknown token guard key: {key}"))?;
    set(executor, key, default, config).await
}

/// Writes Refract's default for every key that has a value to write (the "Optimise token usage"
/// button). The cost caps and the advisor keys have no default, so they are left as they are.
pub async fn reset_all(
    executor: &dyn OmpExecutor,
    config: Option<&Path>,
) -> Result<Global, String> {
    for (key, value) in defaults() {
        if let Err(err) = write_key(executor, &key, &value, config).await {
            // Some keys are already written, so the remembered snapshot no longer matches.
            forget();
            return Err(err);
        }
    }
    let mut global = current(executor, config).await?;
    // Keeps the cost caps and the advisor keys: their default is unset, so `defaults()` omits them.
    let caps: ValueMap = global
        .values
        .iter()
        .filter(|(key, _)| default_for(key).is_some_and(|d| d.is_null()))
        .map(|(key, value)| (key.clone(), value.clone()))
        .collect();
    global.values = defaults();
    global.values.extend(caps);
    remember(&global);
    Ok(global)
}

pub fn to_object(values: &ValueMap) -> Value {
    Value::Object(
        values
            .iter()
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect::<Map<_, _>>(),
    )
}

#[cfg(test)]
#[path = "values_tests.rs"]
mod tests;
