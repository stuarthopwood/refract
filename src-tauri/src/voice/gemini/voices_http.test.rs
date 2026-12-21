use super::*;

const SECRET: &str = "AIzaSy-test-secret-key-0123456789";

fn key() -> ApiKey {
    ApiKey::new(SECRET).unwrap()
}

#[test]
fn the_catalog_request_asks_for_prebuilt_voices_and_keeps_the_key_in_a_sensitive_header() {
    let request = list_request(&Client::new(), &key(), Some("next page")).unwrap();

    let url = request.url().to_string();
    assert!(url.starts_with("https://generativelanguage.googleapis.com/v1beta/voices?"));
    let pairs: Vec<(String, String)> = request
        .url()
        .query_pairs()
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect();
    assert!(pairs.contains(&("type".into(), "prebuilt".into())));
    assert!(!pairs.iter().any(|(k, _)| k == "filter"));
    assert!(pairs.contains(&("pageToken".into(), "next page".into())));
    assert!(pairs.iter().any(|(k, _)| k == "pageSize"));
    assert!(!url.contains(SECRET));
    let header = request.headers().get("x-goog-api-key").unwrap();
    assert!(header.is_sensitive());
    assert_eq!(header.to_str().unwrap(), SECRET);
}

#[test]
fn the_first_catalog_page_has_no_page_token() {
    let request = list_request(&Client::new(), &key(), None).unwrap();
    assert!(!request.url().to_string().contains("pageToken"));
}

#[test]
fn a_single_voice_request_names_the_id_in_the_path_and_never_the_key() {
    let request = get_request(&Client::new(), &key(), "voice_abc-1").unwrap();

    assert_eq!(
        request.url().as_str(),
        "https://generativelanguage.googleapis.com/v1beta/voices/voice_abc-1"
    );
    assert!(!request.url().to_string().contains(SECRET));
    assert!(request
        .headers()
        .get("x-goog-api-key")
        .unwrap()
        .is_sensitive());
}
