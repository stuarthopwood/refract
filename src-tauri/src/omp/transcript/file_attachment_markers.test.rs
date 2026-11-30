// Tests for the pasted-image line in the attachments section (#431).

use super::*;

const PATH: &str = "C:/Users/x/.omp/agent/blobs/0123abcd.png";

fn image_line() -> String {
    pasted_image_line("0123abcd.png", PATH)
}

fn user_text(item: TranscriptItem) -> (String, usize) {
    match item {
        TranscriptItem::User {
            text,
            file_attachments,
            ..
        } => (text, file_attachments.len()),
        other => panic!("expected a user item, got {other:?}"),
    }
}

#[test]
fn the_line_names_the_image_and_carries_its_path() {
    assert_eq!(
        image_line(),
        format!("Attached image \"0123abcd.png\" (saved copy, read with your own tools): {PATH}")
    );
}

#[test]
fn appending_opens_a_section_after_the_typed_text() {
    let sent = append_pasted_image_lines("look at this", &[image_line()]);
    assert_eq!(
        sent,
        format!("look at this\n\n[[refract-attachments]]\n{}", image_line())
    );
}

#[test]
fn appending_to_an_image_only_message_starts_with_the_marker() {
    let sent = append_pasted_image_lines("", &[image_line()]);
    assert_eq!(sent, format!("[[refract-attachments]]\n{}", image_line()));
}

#[test]
fn appending_joins_an_existing_section_instead_of_opening_a_second() {
    let folder = "Attached folder \"d\" (sent as path, read with your own tools): C:/d";
    let text = format!("hi\n\n[[refract-attachments]]\n{folder}\n");
    let sent = append_pasted_image_lines(&text, &[image_line()]);
    assert_eq!(sent.matches("[[refract-attachments]]").count(), 1);
    assert_eq!(
        sent,
        format!("hi\n\n[[refract-attachments]]\n{folder}\n{}", image_line())
    );
}

#[test]
fn appending_no_lines_leaves_the_text_alone() {
    assert_eq!(append_pasted_image_lines("hi", &[]), "hi");
}

#[test]
fn the_sent_bubble_strips_the_image_line_and_never_shows_the_path() {
    let sent = append_pasted_image_lines("look at this", &[image_line()]);
    let (text, chips) = user_text(build_user_item("m1".into(), sent, 0, &[]));
    assert_eq!(text, "look at this");
    assert_eq!(chips, 0);
}

#[test]
fn an_image_only_message_displays_as_empty_text() {
    let sent = append_pasted_image_lines("", &[image_line()]);
    let (text, chips) = user_text(build_user_item("m1".into(), sent, 0, &[]));
    assert_eq!(text, "");
    assert_eq!(chips, 0);
}

#[test]
fn the_image_line_after_a_file_keeps_the_file_chip() {
    let folder = "Attached folder \"d\" (sent as path, read with your own tools): C:/d";
    let text = format!("hi\n\n[[refract-attachments]]\n{folder}");
    let sent = append_pasted_image_lines(&text, &[image_line(), image_line()]);
    let (text, chips) = user_text(build_user_item("m1".into(), sent, 0, &[]));
    assert_eq!(text, "hi");
    assert_eq!(chips, 1);
}

#[test]
fn a_malformed_image_line_leaves_the_message_untouched() {
    let sent = "hi\n\n[[refract-attachments]]\nAttached image \"x.png\" (saved copy, read with your own tools): ";
    let (text, chips) = user_text(build_user_item("m1".into(), sent.to_string(), 0, &[]));
    assert_eq!(text, sent);
    assert_eq!(chips, 0);
}
