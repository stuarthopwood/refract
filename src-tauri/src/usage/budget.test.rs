// `parse_usage` on a LiteLLM-shaped `omp usage --json` document.

use serde_json::json;

use super::*;

fn litellm_report() -> Value {
    json!({
        "reports": [{
            "provider": "litellm",
            "limits": [
                {
                    "label": "Key budget",
                    "amount": { "used": 2.6, "limit": 10.0, "unit": "USD" },
                    "window": { "resetsAt": 1_798_761_600_000_i64 }
                },
                {
                    "label": "User budget",
                    "amount": { "used": 41.5, "limit": 100.0, "unit": "USD" },
                    "window": { "resetsAt": 1_798_761_600_000_i64 }
                }
            ]
        }]
    })
}

#[test]
fn litellm_key_and_user_budgets_become_provider_budgets() {
    let parsed = parse_usage(&litellm_report());

    assert_eq!(
        parsed.providers,
        vec![
            ProviderBudget {
                provider: "litellm".into(),
                label: "Key budget".into(),
                used: 2.6,
                limit: Some(10.0),
                unit: "USD".into(),
                resets_at: Some(1_798_761_600_000),
            },
            ProviderBudget {
                provider: "litellm".into(),
                label: "User budget".into(),
                used: 41.5,
                limit: Some(100.0),
                unit: "USD".into(),
                resets_at: Some(1_798_761_600_000),
            },
        ]
    );
}

#[test]
fn unlimited_budget_has_no_limit_and_a_limit_without_usage_is_dropped() {
    let value = json!({
        "reports": [{
            "provider": "litellm",
            "limits": [
                { "label": "Spend", "amount": { "used": 3.0, "unit": "usd" } },
                { "label": "Broken", "amount": { "unit": "USD" } }
            ]
        }]
    });

    let parsed = parse_usage(&value);

    assert_eq!(parsed.providers.len(), 1);
    assert_eq!(parsed.providers[0].limit, None);
    assert_eq!(parsed.providers[0].unit, "usd");
    assert_eq!(parsed.providers[0].resets_at, None);
}
