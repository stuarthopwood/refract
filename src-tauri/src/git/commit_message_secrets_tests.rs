use super::*;

#[test]
fn dotenv_files_are_secret() {
    for path in [
        ".env",
        ".env.local",
        ".env.production",
        "apps/web/.env",
        "A\\.ENV.test",
    ] {
        assert!(is_secret_path(path), "{path}");
    }
}

#[test]
fn private_keys_and_certificates_are_secret() {
    for path in [
        "id_rsa",
        ".ssh/id_ed25519",
        "certs/server.pem",
        "certs/CLIENT.PEM",
        "tls.key",
        "bundle.p12",
        "ca.crt",
        "prod.tfstate",
        "infra/terraform.tfstate.backup",
        "vars/prod.tfvars",
        "keys/signing.gpg",
        "release.ASC",
        "vault.kdbx",
        "config/prod.env",
    ] {
        assert!(is_secret_path(path), "{path}");
    }
}

#[test]
fn credential_files_are_secret() {
    for path in [
        "credentials.json",
        "aws/credentials",
        "config/secrets.yml",
        ".netrc",
        "deploy/service-account.json",
        "deploy/service-account-prod-123.json",
        "client_secret_123.apps.json",
        "web/.npmrc",
        ".pypirc",
        ".dockercfg",
        ".kube/config",
        "home\\.KUBE\\config",
    ] {
        assert!(is_secret_path(path), "{path}");
    }
}

#[test]
fn ordinary_files_are_not_secret() {
    for path in [
        "src/main.rs",
        "README.md",
        "src/env.ts",
        "src/environment.ts",
        "docs/dotenv.md",
        "id_rsa.pub",
        "src/credentials.rs",
        "keyboard.ts",
        "secretary.md",
        "src/config",
    ] {
        assert!(!is_secret_path(path), "{path}");
    }
}

#[test]
fn splitting_keeps_order_and_separates_secrets() {
    let paths: Vec<String> = ["a.rs", ".env", "b.rs", "id_rsa"]
        .iter()
        .map(|p| (*p).to_string())
        .collect();
    let (keep, secret) = split_secret_paths(&paths);
    assert_eq!(keep, ["a.rs", "b.rs"]);
    assert_eq!(secret, [".env", "id_rsa"]);
}
