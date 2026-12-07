// Session cleanup (#476): which Sessions are archived once their pull request merged, and which
// archived ones are deleted. Eligibility is pure; the plan reads the registry and changes nothing;
// the run acts on a re-checked plan and the scheduler starts runs.

pub mod eligibility;
pub mod plan;
pub mod run;
pub mod scheduler;

pub use plan::build_plan;
pub use run::{run_cleanup, CleanupIds, Trigger};
pub use scheduler::{is_running, try_begin};
