use super::*;

fn lines_of(splitter: &mut LineSplitter, bytes: &[u8]) -> Vec<String> {
    let mut seen = Vec::new();
    splitter.push(bytes, |line| seen.push(line.to_string()));
    seen
}

#[test]
fn a_line_split_across_reads_is_delivered_once_whole_and_trimmed() {
    let mut splitter = LineSplitter::new(100);
    assert!(lines_of(&mut splitter, b"  {\"a\":").is_empty());
    assert_eq!(
        lines_of(&mut splitter, b"1}  \n\n{\"b\":2}\n"),
        ["{\"a\":1}", "{\"b\":2}"]
    );
}

#[test]
fn an_unterminated_line_at_the_ceiling_is_dropped_and_its_tail_skipped() {
    let mut splitter = LineSplitter::new(100);
    assert!(lines_of(&mut splitter, &[b'x'; 100]).is_empty());
    assert!(lines_of(&mut splitter, &[b'y'; 50]).is_empty());
    // The tail of the dropped line ends at this newline and is not read as a frame of its own.
    assert_eq!(lines_of(&mut splitter, b"{}\n{\"ok\":1}\n"), ["{\"ok\":1}"]);
}

#[test]
fn a_terminated_line_at_the_ceiling_is_dropped_but_the_next_one_is_kept() {
    let mut splitter = LineSplitter::new(100);
    let mut bytes = vec![b'x'; 100];
    bytes.extend_from_slice(b"\n{\"ok\":1}\n");
    assert_eq!(lines_of(&mut splitter, &bytes), ["{\"ok\":1}"]);
}

#[test]
fn a_line_just_under_the_ceiling_is_kept() {
    let mut splitter = LineSplitter::new(100);
    let mut bytes = vec![b'x'; 99];
    bytes.push(b'\n');
    assert_eq!(lines_of(&mut splitter, &bytes).len(), 1);
}
