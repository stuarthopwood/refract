// Which changed files look like secrets. Refract withholds them before any model call, because
// `omp commit` refuses a diff that holds one and the diff would otherwise leave the machine.
// This list is name-based only: omp's own refusal is the sole content backstop, so lean broad.

/// Extensions that hold key material, a certificate, a keyring or infrastructure state.
const SECRET_EXTENSIONS: [&str; 16] = [
    "pem", "key", "p12", "pfx", "jks", "keystore", "ppk", "p8", "crt", "cer", "env", "tfvars",
    "tfstate", "gpg", "asc", "kdbx",
];
/// Private SSH key file names; the `.pub` halves are public and stay.
const SSH_KEY_NAMES: [&str; 4] = ["id_rsa", "id_dsa", "id_ecdsa", "id_ed25519"];
/// Fixed names that only ever hold credentials.
const SECRET_NAMES: [&str; 8] = [
    ".netrc",
    ".pgpass",
    ".htpasswd",
    ".git-credentials",
    ".npmrc",
    ".pypirc",
    ".dockercfg",
    "kubeconfig",
];
/// Cloud credential downloads, which carry a project or client suffix (`client_secret_123.json`).
const SECRET_JSON_PREFIXES: [&str; 2] = ["client_secret", "service-account"];
/// Names that are secret when they carry no extension or a config-file one.
const SECRET_STEMS: [&str; 3] = ["credentials", "secrets", "secret"];
const CONFIG_EXTENSIONS: [&str; 7] = ["json", "yml", "yaml", "toml", "ini", "xml", "txt"];

fn file_name(path: &str) -> &str {
    path.rsplit(['/', '\\']).next().unwrap_or(path)
}

/// `config` is only a credential file (cluster tokens, client keys) inside a `.kube` folder.
fn is_in_kube_dir(path: &str) -> bool {
    let mut parts = path.rsplit(['/', '\\']);
    parts.next();
    parts
        .next()
        .is_some_and(|dir| dir.eq_ignore_ascii_case(".kube"))
}

pub fn is_secret_path(path: &str) -> bool {
    let name = file_name(path).to_ascii_lowercase();
    if name == ".env" || name.starts_with(".env.") {
        return true;
    }
    if SECRET_NAMES.contains(&name.as_str()) {
        return true;
    }
    if name.ends_with(".json") && SECRET_JSON_PREFIXES.iter().any(|p| name.starts_with(p)) {
        return true;
    }
    // Terraform keeps the previous state beside the current one under a `.backup` extension.
    if name.ends_with("tfstate.backup") {
        return true;
    }
    if name == "config" && is_in_kube_dir(path) {
        return true;
    }
    let (stem, extension) = match name.rsplit_once('.') {
        Some((stem, extension)) if !stem.is_empty() => (stem, Some(extension)),
        _ => (name.as_str(), None),
    };
    if SSH_KEY_NAMES.contains(&stem) && extension != Some("pub") {
        return true;
    }
    if extension.is_some_and(|ext| SECRET_EXTENSIONS.contains(&ext)) {
        return true;
    }
    SECRET_STEMS.contains(&stem) && extension.is_none_or(|ext| CONFIG_EXTENSIONS.contains(&ext))
}

/// Splits `paths` into the ones safe to send and the secret ones, each in input order.
pub fn split_secret_paths(paths: &[String]) -> (Vec<String>, Vec<String>) {
    paths
        .iter()
        .cloned()
        .partition(|path| !is_secret_path(path))
}

#[cfg(test)]
#[path = "commit_message_secrets_tests.rs"]
mod tests;
