// Session cleanup (#476): which Sessions are archived once their pull request merged, and which
// archived ones are deleted. Eligibility is pure; the plan reads the registry and changes nothing.

pub mod eligibility;
pub mod plan;

pub use eligibility::SkipReason;
pub use plan::{
    build_plan, CleanupArchiveRow, CleanupDeleteRow, CleanupPlan, CleanupSkippedRow, SkipAction,
    DELETE_CAP,
};
