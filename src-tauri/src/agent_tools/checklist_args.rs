// The arguments of a `refract_checklist` call, and which one failed to decode.

use serde::Deserialize;
use serde_json::Value;

use crate::checklist::ops::NewItem;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Args {
    pub action: String,
    pub request_id: Option<String>,
    pub title: Option<String>,
    pub items: Option<Vec<NewItem>>,
    pub replace: Option<bool>,
    pub base_rev: Option<u64>,
    pub ops: Option<Vec<Value>>,
    pub item_id: Option<String>,
    pub full: Option<bool>,
    pub after: Option<String>,
}

/// The top-level argument that failed to decode, so the agent fixes the right one.
pub(super) fn offending_field(args: &Value) -> &'static str {
    let Some(map) = args.as_object() else {
        return "args";
    };
    if map.get("action").is_none_or(|v| !v.is_string()) {
        return "action";
    }
    type Check = (&'static str, fn(&Value) -> bool);
    let checks: [Check; 9] = [
        ("requestId", from::<Option<String>>),
        ("title", from::<Option<String>>),
        ("items", from::<Option<Vec<NewItem>>>),
        ("replace", from::<Option<bool>>),
        ("baseRev", from::<Option<u64>>),
        ("ops", from::<Option<Vec<Value>>>),
        ("itemId", from::<Option<String>>),
        ("full", from::<Option<bool>>),
        ("after", from::<Option<String>>),
    ];
    checks
        .iter()
        .find(|(key, bad)| map.get(*key).is_some_and(bad))
        .map_or("args", |(key, _)| *key)
}

fn from<T: serde::de::DeserializeOwned>(v: &Value) -> bool {
    serde_json::from_value::<T>(v.clone()).is_err()
}
