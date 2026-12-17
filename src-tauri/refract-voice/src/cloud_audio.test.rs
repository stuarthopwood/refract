use super::*;

fn chunk(seq: u32, last: bool, pcm: Vec<i16>) -> Chunk {
    Chunk {
        reply_id: "r".to_owned(),
        index: 0,
        sample_rate: 1_000,
        seq,
        last,
        pcm,
    }
}

#[test]
fn chunks_join_in_order_into_one_sentence() {
    let mut assembler = Assembler::default();
    assert_eq!(assembler.push(chunk(0, false, vec![1, 2])), Ok(None));
    assert_eq!(assembler.pending(), Some(("r", 0)));
    assert_eq!(assembler.push(chunk(1, false, vec![3])), Ok(None));
    let done = assembler.push(chunk(2, true, vec![4])).unwrap().unwrap();
    assert_eq!(done.pcm, [1, 2, 3, 4]);
    assert_eq!(
        (done.reply_id.as_str(), done.index, done.sample_rate),
        ("r", 0, 1_000)
    );
    assert_eq!(assembler.pending(), None);
}

#[test]
fn a_single_chunk_marked_last_is_a_whole_sentence() {
    let done = Assembler::default()
        .push(chunk(0, true, vec![9]))
        .unwrap()
        .unwrap();
    assert_eq!(done.pcm, [9]);
}

#[test]
fn the_next_sentence_starts_clean_after_a_finished_one() {
    let mut assembler = Assembler::default();
    assembler.push(chunk(0, true, vec![1])).unwrap();
    assert!(assembler.push(chunk(0, true, vec![2])).unwrap().is_some());
}

#[test]
fn a_zero_sample_rate_is_refused() {
    let mut bad = chunk(0, true, vec![1]);
    bad.sample_rate = 0;
    assert!(Assembler::default().push(bad).is_err());
}

#[test]
fn an_out_of_order_seq_is_refused_and_drops_the_partial() {
    let mut assembler = Assembler::default();
    assembler.push(chunk(0, false, vec![1])).unwrap();
    assert!(assembler.push(chunk(2, true, vec![2])).is_err());
    assert_eq!(assembler.pending(), None);
    assert!(assembler.push(chunk(1, true, vec![2])).is_err());
}

#[test]
fn a_first_chunk_that_is_not_seq_zero_is_refused() {
    assert!(Assembler::default().push(chunk(1, true, vec![1])).is_err());
}

#[test]
fn a_rate_change_mid_sentence_is_refused() {
    let mut assembler = Assembler::default();
    assembler.push(chunk(0, false, vec![1])).unwrap();
    let mut changed = chunk(1, true, vec![2]);
    changed.sample_rate = 2_000;
    assert!(assembler.push(changed).is_err());
    assert_eq!(assembler.pending(), None);
}

#[test]
fn a_chunk_for_another_sentence_is_refused() {
    let mut assembler = Assembler::default();
    assembler.push(chunk(0, false, vec![1])).unwrap();
    let mut other = chunk(1, true, vec![2]);
    other.index = 1;
    assert!(assembler.push(other).is_err());
}

#[test]
fn a_sentence_over_sixty_seconds_is_refused() {
    let limit = (1_000 * MAX_SENTENCE_SECONDS) as usize;
    let mut assembler = Assembler::default();
    assert_eq!(assembler.push(chunk(0, false, vec![0; limit])), Ok(None));
    assert!(assembler.push(chunk(1, true, vec![0])).is_err());
    assert_eq!(assembler.pending(), None);
}

#[test]
fn a_sentence_of_exactly_sixty_seconds_is_accepted() {
    let limit = (1_000 * MAX_SENTENCE_SECONDS) as usize;
    let done = Assembler::default()
        .push(chunk(0, true, vec![0; limit]))
        .unwrap()
        .unwrap();
    assert_eq!(done.pcm.len(), limit);
}

#[test]
fn a_sentence_with_no_samples_is_refused() {
    assert!(Assembler::default().push(chunk(0, true, vec![])).is_err());
}

#[test]
fn reset_drops_a_half_built_sentence() {
    let mut assembler = Assembler::default();
    assembler.push(chunk(0, false, vec![1])).unwrap();
    assembler.reset();
    assert_eq!(assembler.pending(), None);
    assert!(assembler.push(chunk(0, true, vec![2])).unwrap().is_some());
}
