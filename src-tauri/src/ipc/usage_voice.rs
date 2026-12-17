// `usage.voiceSummary`/`usage.voiceByDay`. Voice follows only the date range of the page's filters.

use serde_json::Value;

use super::usage::{parse_filters, query_ctx, read, to_json};
use super::{AppState, Dispatcher, HandlerFuture, IpcError};
use crate::usage::queries::{Filters, QueryCtx};
use crate::usage::voice_queries;

pub fn register(d: &mut Dispatcher) {
    d.register("usage.voiceSummary", usage_voice_summary);
    d.register("usage.voiceByDay", usage_voice_by_day);
}

/// The range, `from` and `to` of the renderer's filters; every other filter is dropped.
fn range_only(f: Filters) -> Filters {
    Filters {
        range: f.range,
        from: f.from,
        to: f.to,
        ..Filters::default()
    }
}

fn parse_args(args: &[Value]) -> Result<(Filters, QueryCtx), IpcError> {
    let filters = range_only(parse_filters(args.first())?);
    let ctx = query_ctx(args.get(1))?;
    Ok((filters, ctx))
}

fn usage_voice_summary(_state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let (filters, ctx) = parse_args(&args)?;
        to_json(&read(move |c| voice_queries::voice_summary(c, &filters, &ctx)).await?)
    })
}

fn usage_voice_by_day(_state: AppState, args: Vec<Value>) -> HandlerFuture {
    Box::pin(async move {
        let (filters, ctx) = parse_args(&args)?;
        to_json(&read(move |c| voice_queries::voice_by_day(c, &filters, &ctx)).await?)
    })
}

#[cfg(test)]
#[path = "usage_voice.test.rs"]
mod tests;
