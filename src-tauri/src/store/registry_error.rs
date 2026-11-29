// Registry error types, split out of `registry.rs` for the size cap (#476).

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RegistryErrorCode {
    Duplicate,
    NotFound,
    HasSessions,
    PersonalAgentExists,
    PersonalAgentProtected,
    InvalidShape,
}

impl RegistryErrorCode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Duplicate => "duplicate",
            Self::NotFound => "not-found",
            Self::HasSessions => "has-sessions",
            Self::PersonalAgentExists => "personal-agent-exists",
            Self::PersonalAgentProtected => "personal-agent-protected",
            Self::InvalidShape => "invalid-shape",
        }
    }
}

#[derive(Debug)]
pub struct RegistryError {
    pub code: RegistryErrorCode,
    pub message: String,
}

impl RegistryError {
    pub fn new(code: RegistryErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
}

impl std::fmt::Display for RegistryError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.message)
    }
}

impl std::error::Error for RegistryError {}

/// Single source of truth for the `has-sessions` refusal text.
pub const REPOSITORY_HAS_SESSIONS_MESSAGE: &str =
    "Delete this project's Sessions before removing it.";

/// Any error a `RegistryStore` method can produce: a business-rule `RegistryError` or an I/O
/// failure writing `registry.json`.
#[derive(Debug)]
pub enum RegistryStoreError {
    Registry(RegistryError),
    Io(std::io::Error),
}

impl From<RegistryError> for RegistryStoreError {
    fn from(err: RegistryError) -> Self {
        Self::Registry(err)
    }
}

impl From<std::io::Error> for RegistryStoreError {
    fn from(err: std::io::Error) -> Self {
        Self::Io(err)
    }
}
