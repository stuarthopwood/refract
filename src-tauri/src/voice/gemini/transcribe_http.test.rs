use serde_json::json;

use super::*;

const SECRET: &str = "AIzaSy-test-secret-key-0123456789";

fn request() -> Request {
    let key = ApiKey::new(SECRET).unwrap();
    generate_request(&Client::new(), &key, "gemini-x", &json!({ "contents": [] })).unwrap()
}

#[test]
fn the_request_names_the_model_in_the_path_and_keeps_the_key_in_a_sensitive_header() {
    let request = request();

    assert_eq!(
        request.url().as_str(),
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-x:generateContent"
    );
    assert!(!request.url().to_string().contains(SECRET));
    let header = request.headers().get("x-goog-api-key").unwrap();
    assert!(header.is_sensitive());
    assert_eq!(header.to_str().unwrap(), SECRET);
}

#[test]
fn the_request_posts_the_body_as_json_and_never_puts_the_key_in_it() {
    let request = request();

    assert_eq!(request.method(), reqwest::Method::POST);
    let body = request.body().and_then(|body| body.as_bytes()).unwrap();
    assert_eq!(
        serde_json::from_slice::<Value>(body).unwrap(),
        json!({ "contents": [] })
    );
    assert!(!String::from_utf8_lossy(body).contains(SECRET));
}
