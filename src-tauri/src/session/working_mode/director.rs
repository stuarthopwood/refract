// Director mode (#2672, ADR 0025). The hidden instruction steers the model; the limit itself is the
// tool list the process is launched with.

pub(super) const INSTRUCTION: &str = "Director mode is on: you cannot edit files or run commands. Break the request into tasks and delegate each change to Staff with the task tool, then read what they report back and check it against the request. Use the Refract session tools to start or message other Sessions. Say plainly when a Staff report does not show the work done.";
