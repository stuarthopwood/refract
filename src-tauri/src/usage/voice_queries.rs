// Voice usage totals for the Usage view. Voice follows only the date range, never the other filters.

use rusqlite::Connection;
use serde::Serialize;

use super::queries::{Filters, QueryCtx, QueryResult};

/// Where the price table comes from; the renderer links to it from the cost footnote.
pub const PRICING_SOURCE: &str = "https://aistudio.google.com/docs/pricing";

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceModeTotals {
    pub gemini_minutes: f64,
    pub local_minutes: f64,
    pub audio_tokens: i64,
    /// Sum of the rows with a known cost; `None` when no row has one.
    pub est_cost_usd: Option<f64>,
    pub unknown_cost_count: i64,
    pub rows: i64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct VoiceModes {
    pub live: VoiceModeTotals,
    pub dictation: VoiceModeTotals,
    pub replies: VoiceModeTotals,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceSummary {
    pub modes: VoiceModes,
    pub pricing_source: &'static str,
    pub has_any: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceDayRow {
    /// Local day, `YYYY-MM-DD`.
    pub day: String,
    pub mode: String,
    pub provider: String,
    pub model: String,
    pub minutes: f64,
    pub audio_tokens: i64,
    /// `None` when any row in the group has an unknown cost, so a partial sum never reads as complete.
    pub est_cost_usd: Option<f64>,
}

/// The `WHERE` clause and its parameters for the filters' date range.
fn range_clause(f: &Filters, ctx: &QueryCtx) -> QueryResult<(String, Vec<i64>)> {
    f.validate()?;
    let (from, to) = f.window(ctx)?;
    let mut clauses = Vec::new();
    let mut params = Vec::new();
    if let Some(from) = from {
        clauses.push("started_at_ms >= ?");
        params.push(from);
    }
    if let Some(to) = to {
        clauses.push("started_at_ms <= ?");
        params.push(to);
    }
    let sql = if clauses.is_empty() {
        String::new()
    } else {
        format!(" WHERE {}", clauses.join(" AND "))
    };
    Ok((sql, params))
}

pub fn voice_summary(
    conn: &Connection,
    f: &Filters,
    ctx: &QueryCtx,
) -> QueryResult<VoiceSummary> {
    let (clause, params) = range_clause(f, ctx)?;
    let sql = format!(
        "SELECT mode, count(*), \
         coalesce(sum(CASE WHEN provider = 'gemini' THEN audio_seconds END), 0), \
         coalesce(sum(CASE WHEN provider = 'local' THEN audio_seconds END), 0), \
         coalesce(sum(input_audio_tokens + output_audio_tokens), 0), \
         sum(est_cost_usd), count(est_cost_usd) \
         FROM voice_usage{clause} GROUP BY mode"
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(rusqlite::params_from_iter(params), |r| {
        let rows: i64 = r.get(1)?;
        let known: i64 = r.get(6)?;
        let gemini_seconds: f64 = r.get(2)?;
        let local_seconds: f64 = r.get(3)?;
        let totals = VoiceModeTotals {
            gemini_minutes: gemini_seconds / 60.0,
            local_minutes: local_seconds / 60.0,
            audio_tokens: r.get(4)?,
            est_cost_usd: if known > 0 { r.get(5)? } else { None },
            unknown_cost_count: rows - known,
            rows,
        };
        Ok((r.get::<_, String>(0)?, totals))
    })?;
    let mut modes = VoiceModes::default();
    let mut has_any = false;
    for row in rows {
        let (mode, totals) = row?;
        has_any |= totals.rows > 0;
        // The table's CHECK allows only these three modes.
        match mode.as_str() {
            "live" => modes.live = totals,
            "dictation" => modes.dictation = totals,
            "replies" => modes.replies = totals,
            _ => {}
        }
    }
    Ok(VoiceSummary {
        modes,
        pricing_source: PRICING_SOURCE,
        has_any,
    })
}

/// Rows per local day, mode, provider and model; newest day first, then Live, Dictation, Replies.
pub fn voice_by_day(
    conn: &Connection,
    f: &Filters,
    ctx: &QueryCtx,
) -> QueryResult<Vec<VoiceDayRow>> {
    let (clause, range_params) = range_clause(f, ctx)?;
    // Shifting by the zone offset makes the instant's UTC date the local date.
    let mut params = vec![ctx.offset_ms()];
    params.extend(range_params);
    let sql = format!(
        "SELECT date((started_at_ms + ?) / 1000, 'unixepoch') AS day, mode, provider, model, \
         coalesce(sum(audio_seconds), 0), \
         coalesce(sum(input_audio_tokens + output_audio_tokens), 0), \
         CASE WHEN count(*) = count(est_cost_usd) THEN sum(est_cost_usd) END \
         FROM voice_usage{clause} \
         GROUP BY day, mode, provider, model \
         ORDER BY day DESC, \
         CASE mode WHEN 'live' THEN 0 WHEN 'dictation' THEN 1 ELSE 2 END, provider, model"
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(rusqlite::params_from_iter(params), |r| {
        let seconds: f64 = r.get(4)?;
        Ok(VoiceDayRow {
            day: r.get(0)?,
            mode: r.get(1)?,
            provider: r.get(2)?,
            model: r.get(3)?,
            minutes: seconds / 60.0,
            audio_tokens: r.get(5)?,
            est_cost_usd: r.get(6)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

#[cfg(test)]
#[path = "voice_queries.test.rs"]
mod tests;

#[cfg(test)]
#[path = "voice_privacy.test.rs"]
mod privacy_tests;
