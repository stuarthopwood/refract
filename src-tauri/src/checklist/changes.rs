// The change record: what the developer changed since the agent last confirmed a
// `seenRev`. Nothing is logged separately; entries are read back from each item's
// `lastDeveloperOps` and from `removed`. The watermark moves when the agent quotes a `seenRev`,
// or when a plain `get` delivers the changes (the overflow guard still holds the rest back).

use super::model::{Actor, Checklist, ItemStatus, OpKind, MAX_USER_CHANGES};

/// Names the op and the changed fields only, never new text or a value, because it reaches the
/// agent's prompt.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UserChange {
    pub rev: u64,
    pub item_id: String,
    pub op: OpKind,
    /// The item's stored status when the result is built, not at the developer's op.
    pub status: Option<ItemStatus>,
    pub value_bytes: Option<usize>,
    pub fields: Vec<String>,
}

/// The developer edits an agent has not yet seen, plus whether more remain.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ChangeSet {
    pub changes: Vec<UserChange>,
    pub more: bool,
    /// What the agent should quote next: `rev` when everything fit, else just short of the first
    /// entry left out.
    pub seen_rev: u64,
}

/// Most peer changes one result lists; the newest win.
pub const MAX_PEER_CHANGES: usize = 10;

/// A step another Session's agent changed, named by id and Session only.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PeerChange {
    pub rev: u64,
    pub item_id: String,
    /// The Session whose agent last changed the step.
    pub by: String,
    pub status: ItemStatus,
}

/// The steps other Sessions changed, plus whether older ones were left out.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PeerSet {
    pub changes: Vec<PeerChange>,
    pub more: bool,
}

/// Pure: steps a Session other than `reader` last changed after the reader's `seenRev`, oldest
/// first, so a Director learns of a Manager's progress. The reader's own changes and the
/// developer's (which `user_changes` reports) are left out.
pub fn peer_changes(list: &Checklist, reader: &str) -> PeerSet {
    let seen = list.cursor(reader).seen_rev;
    let mut all: Vec<PeerChange> = list
        .items
        .iter()
        .filter(|i| i.rev > seen && i.updated_by == Actor::Agent)
        .filter_map(|i| {
            let by = i.updated_by_session.as_deref().filter(|by| *by != reader)?;
            Some(PeerChange {
                rev: i.rev,
                item_id: i.id.clone(),
                by: by.to_string(),
                status: i.status,
            })
        })
        .collect();
    all.sort_by_key(|c| c.rev);
    let more = all.len() > MAX_PEER_CHANGES;
    let skip = all.len().saturating_sub(MAX_PEER_CHANGES);
    PeerSet {
        changes: all.split_off(skip),
        more,
    }
}

/// Pure: reading never moves the watermark. A lost result returns the same changes again for
/// `update` and for a `get` that quotes `baseRev`; a lost plain `get` result can drop what it
/// delivered (accepted trade-off). Each reader Session has its own watermark on a shared list.
pub fn user_changes(list: &Checklist, reader: &str) -> ChangeSet {
    let seen = list.cursor(reader).seen_rev;
    let mut all = Vec::new();
    for item in &list.items {
        for record in item.last_developer_ops.iter().filter(|r| r.rev > seen) {
            all.push(UserChange {
                rev: record.rev,
                item_id: item.id.clone(),
                op: record.kind,
                status: (record.kind == OpKind::SetStatus).then_some(item.status),
                value_bytes: (record.kind == OpKind::SetValue)
                    .then(|| item.value.as_ref().map_or(0, String::len)),
                fields: record.fields.clone(),
            });
        }
    }
    for entry in list
        .removed
        .iter()
        .filter(|r| r.by == Actor::Developer && r.rev > seen)
    {
        all.push(UserChange {
            rev: entry.rev,
            item_id: entry.id.clone(),
            op: OpKind::Remove,
            status: None,
            value_bytes: None,
            fields: Vec::new(),
        });
    }
    all.sort_by_key(|c| c.rev);

    let more = all.len() > MAX_USER_CHANGES;
    let first_left_out = all.get(MAX_USER_CHANGES).map(|c| c.rev);
    all.truncate(MAX_USER_CHANGES);
    let seen_rev = match (more, all.last(), first_left_out) {
        // Two entries on one rev cannot be split by a watermark, so stop below it and re-deliver.
        (true, Some(last), Some(next)) if next > last.rev => last.rev,
        (true, Some(last), _) => last.rev.saturating_sub(1),
        _ => list.rev,
    };
    ChangeSet {
        changes: all,
        more,
        seen_rev,
    }
}

/// Raises the reader's `seenRev` to the one the agent quoted, clamped to what Rust issued it and to
/// `rev`, so quoting `rev` after an overflow cannot skip undelivered changes. A plain `get`
/// passes the `seenRev` of its own result, because a finished Checklist never prompts a quote and
/// the hint would otherwise repeat on every message; a lost plain `get` result can therefore drop
/// the changes it delivered. Call it on the checklist the call's own op produced, so both reach
/// the file in one write. A removal record is kept until every reader has passed it, so a shared
/// list never drops one a slower reader has not seen.
pub fn acknowledge(list: &mut Checklist, reader: &str, quoted: Option<u64>) {
    if let Some(quoted) = quoted {
        let reach = quoted
            .min(list.cursor(reader).issued_seen_rev)
            .min(list.rev);
        let cursor = list.cursor_mut(reader);
        cursor.seen_rev = cursor.seen_rev.max(reach);
    }
    let seen = list.readers.values().map(|c| c.seen_rev).min().unwrap_or(0);
    list.removed.retain(|r| r.rev > seen);
}

/// Records the `seenRev` a result carries; written before the result is sent.
pub fn issue_seen_rev(list: &mut Checklist, reader: &str, seen_rev: u64) {
    let cursor = list.cursor_mut(reader);
    cursor.issued_seen_rev = cursor.issued_seen_rev.max(seen_rev);
}

#[cfg(test)]
#[path = "changes.test.rs"]
mod tests;
