use super::*;

fn assistant(id: &str, text: &str) -> Arc<TranscriptItem> {
    Arc::new(TranscriptItem::AssistantText {
        id: id.into(),
        text: text.into(),
        streaming: false,
    })
}

#[test]
fn the_last_non_empty_assistant_text_is_the_reply() {
    let items = [
        assistant("a", "first"),
        assistant("b", "  done "),
        assistant("c", " "),
    ];
    assert_eq!(reply_after_last_user(&items).as_deref(), Some("done"));
}

#[test]
fn no_assistant_text_is_no_reply() {
    assert_eq!(reply_after_last_user(&[]), None);
    assert_eq!(reply_after_last_user(&[assistant("a", "")]), None);
}
