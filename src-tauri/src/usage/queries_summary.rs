// Headline totals and the Averages inputs, split from `queries.rs` for the 600-line cap.

use rusqlite::Connection;
use serde::Serialize;

use super::queries::{
    day_bucket, exact_day_rows, ratio, Filters, QueryCtx, QueryResult, Rollup, MESSAGES,
    MESSAGE_ROLLUP, TOOL_CALLS, TOOL_ROLLUP,
};
use super::timeutil::month_start_local;

/// Matches only tool names starting `refract_`; `_` is escaped because it is a LIKE wildcard.
/// A literal because `concat!` cannot take `TOOL_PREFIX`; a test keeps the two in step.
const REFRACT_TOOLS: &str = "tool LIKE 'refract\\_%' ESCAPE '\\'";

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub spend_usd: f64,
    pub credits: f64,
    pub calls: i64,
    pub total_tokens: i64,
    pub cache_hit_rate: f64,
    pub avg_context_per_call: f64,
    pub tool_calls: i64,
    /// Tool calls whose result arrived: the denominator of `tool_error_rate`.
    pub tool_resolved: i64,
    pub tool_error_rate: f64,
    /// Refract's own tools (`refract_*`): calls with a result, failed results, and results whose
    /// arguments were repaired before running (#2053).
    pub refract_resolved: i64,
    pub refract_errors: i64,
    pub refract_repaired: i64,
    /// Local days with at least one call in the filtered window.
    pub active_days: i64,
    /// Distinct session files with a call in the filtered window.
    pub sessions: i64,
    /// Spend since the start of the local month; ignores the caller's date range.
    pub month_to_date_usd: f64,
    pub month_active_days: i64,
}

/// Day-bucket count plus spend over the filtered rollup, using the chart's day buckets.
fn spend_and_days(conn: &Connection, f: &Filters, ctx: &QueryCtx) -> QueryResult<(f64, i64)> {
    rollup_days(conn, f, ctx, "coalesce(sum(cost_total),0)")
}

/// Active local days only; skips the spend column the headline query already has.
fn active_days(conn: &Connection, f: &Filters, ctx: &QueryCtx) -> QueryResult<i64> {
    Ok(rollup_days(conn, f, ctx, "0.0")?.1)
}

fn rollup_days(
    conn: &Connection,
    f: &Filters,
    ctx: &QueryCtx,
    spend_expr: &str,
) -> QueryResult<(f64, i64)> {
    let mut w = f.build_dims(&MESSAGE_ROLLUP, ctx)?;
    let src = f.rollup_source(&mut w, Rollup::Messages, ctx, exact_day_rows(ctx))?;
    let bucket = day_bucket(&mut w, ctx);
    let sql = format!(
        "SELECT {spend_expr}, count(DISTINCT CASE WHEN calls > 0 THEN {bucket} END) \
         FROM {src}{}",
        w.sql()
    );
    Ok(
        conn.query_row(&sql, rusqlite::params_from_iter(w.params()), |r| {
            Ok((r.get(0)?, r.get(1)?))
        })?,
    )
}

fn session_count(conn: &Connection, f: &Filters, ctx: &QueryCtx) -> QueryResult<i64> {
    let w = f.build(&MESSAGES, ctx)?;
    let sql = format!(
        "SELECT count(DISTINCT session_file) FROM messages{}",
        w.sql()
    );
    Ok(conn.query_row(&sql, rusqlite::params_from_iter(w.params()), |r| r.get(0))?)
}

pub fn summary(conn: &Connection, f: &Filters, ctx: &QueryCtx) -> QueryResult<Summary> {
    let mut w = f.build_dims(&MESSAGE_ROLLUP, ctx)?;
    let src = f.rollup_source(&mut w, Rollup::Messages, ctx, false)?;
    let sql = format!(
        "SELECT coalesce(sum(calls),0), coalesce(sum(input),0), coalesce(sum(cache_read),0), \
         coalesce(sum(cache_write),0), coalesce(sum(total_tokens),0), coalesce(sum(cost_total),0), \
         coalesce(sum(credits),0) FROM {src}{}",
        w.sql()
    );
    let v: [f64; 7] = conn.query_row(&sql, rusqlite::params_from_iter(w.params()), |r| {
        let mut out = [0.0; 7];
        for (i, slot) in out.iter_mut().enumerate() {
            *slot = r.get(i)?;
        }
        Ok(out)
    })?;
    let [calls, input, cache_read, cache_write, tokens, usd, credits] = v;
    let (tool_calls, tool_resolved, tool_errors, _) = tool_totals(conn, f, ctx, false)?;
    let (_, refract_resolved, refract_errors, refract_repaired) = tool_totals(conn, f, ctx, true)?;
    let context = input + cache_read + cache_write;
    let active_days = active_days(conn, f, ctx)?;
    // Only the date range is dropped; Project, model, reasoning, agent type and Session stay.
    let month = Filters {
        range: "custom".into(),
        from: Some(month_start_local(ctx.now_ms, ctx.offset_ms())),
        to: None,
        ..f.clone()
    };
    let (month_to_date_usd, month_active_days) = spend_and_days(conn, &month, ctx)?;
    Ok(Summary {
        spend_usd: usd,
        credits,
        calls: calls as i64,
        total_tokens: tokens as i64,
        cache_hit_rate: ratio(cache_read, context),
        avg_context_per_call: ratio(context, calls),
        tool_calls,
        tool_resolved,
        tool_error_rate: ratio(tool_errors as f64, tool_resolved as f64),
        refract_resolved,
        refract_errors,
        refract_repaired,
        active_days,
        sessions: session_count(conn, f, ctx)?,
        month_to_date_usd,
        month_active_days,
    })
}

/// `(calls, resolved, errors, repaired)` over the filtered tool calls, all tools or only Refract's
/// own (`refract_*`). `resolved` counts calls whose result arrived; a call still running has no
/// verdict yet, so it is neither an error nor a success.
fn tool_totals(
    conn: &Connection,
    f: &Filters,
    ctx: &QueryCtx,
    refract_only: bool,
) -> QueryResult<(i64, i64, i64, i64)> {
    let (sql, w) = if f.needs_tool_calls() {
        let mut w = f.build(&TOOL_CALLS, ctx)?;
        if refract_only {
            w.require(REFRACT_TOOLS);
        }
        (
            format!(
                "SELECT count(*), count(is_error), coalesce(sum(coalesce(is_error,0)),0), coalesce(sum(repaired),0) FROM tool_calls{}",
                w.sql()
            ),
            w,
        )
    } else {
        let mut w = f.build_dims(&TOOL_ROLLUP, ctx)?;
        let src = f.rollup_source(&mut w, Rollup::Tools, ctx, false)?;
        if refract_only {
            w.require(REFRACT_TOOLS);
        }
        (
            format!(
                "SELECT coalesce(sum(calls),0), coalesce(sum(resolved),0), coalesce(sum(errors),0), coalesce(sum(repaired),0) FROM {src}{}",
                w.sql()
            ),
            w,
        )
    };
    Ok(
        conn.query_row(&sql, rusqlite::params_from_iter(w.params()), |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
        })?,
    )
}

/// `f` shifted back one interval of its own length, ending the millisecond before `f` starts.
/// `None` for `all` and for a custom range open at either end, which have no prior window (#2037).
fn previous_window(f: &Filters, ctx: &QueryCtx) -> QueryResult<Option<Filters>> {
    let (from, to) = f.window(ctx)?;
    if f.range == "custom" && (f.from.is_none() || f.to.is_none()) {
        return Ok(None);
    }
    let Some(from) = from else {
        return Ok(None);
    };
    // A named range runs to now, so its length is measured to the query time.
    let span = (to.unwrap_or(ctx.now_ms) - from).max(0);
    Ok(Some(Filters {
        range: "custom".into(),
        from: Some(from - span - 1),
        to: Some(from - 1),
        ..f.clone()
    }))
}

/// The headline totals for the interval just before `f`'s window, so the cards can show a trend.
pub fn previous_summary(
    conn: &Connection,
    f: &Filters,
    ctx: &QueryCtx,
) -> QueryResult<Option<Summary>> {
    previous_window(f, ctx)?
        .map(|prior| summary(conn, &prior, ctx))
        .transpose()
}

#[cfg(test)]
#[path = "queries_summary.test.rs"]
mod tests;
