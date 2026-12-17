// `settings.json` store: the single app-wide Settings row.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use super::atomic_json::write_json_file;
pub use super::chat_width::ChatWidth;
pub use super::holiday_touches::HolidayTouches;

pub use super::approval_mode::ApprovalMode;
// `ThemeId` lives in `theme_id.rs` (#806); re-exported so callers keep their import path.
pub use super::theme_id::ThemeId;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionReadout {
    pub changes: bool,
    #[serde(rename = "context-usage")]
    pub context_usage: bool,
    #[serde(rename = "turn-time")]
    pub turn_time: bool,
    #[serde(rename = "current-time")]
    pub current_time: bool,
    pub subagents: bool,
    #[serde(rename = "todo-progress")]
    pub todo_progress: bool,
    #[serde(rename = "current-work")]
    pub current_work: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SplitLayout {
    pub session_ids: [String; 2],
    pub divider_percent: f64,
    pub focused_index: u8,
}

/// Stores only the difference from the default: an absent repository or parent id is open and
/// `archived_open` defaults `false` (#735, #1862).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionListCollapse {
    pub collapsed_repository_ids: Vec<String>,
    pub archived_open: bool,
    /// #748: the "Show hidden" toggle; absent in a pre-#748 file reads as `false`.
    #[serde(default)]
    pub show_hidden: bool,
    /// Absent in a pre-#1862 file reads as empty, so every parent starts expanded.
    #[serde(default)]
    pub collapsed_parent_ids: Vec<String>,
    /// Sessions whose nested Conversation list is open (#472); absent reads as empty.
    #[serde(default)]
    pub expanded_conversation_session_ids: Vec<String>,
    /// The order inside each Project group; absent or unknown reads as Recent.
    #[serde(default)]
    pub sort: settings_parse::SessionSort,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub version: u8,
    pub approval_mode: ApprovalMode,
    pub session_readout: SessionReadout,
    pub split: Option<SplitLayout>,
    pub theme: ThemeId,
    pub watermark_enabled: bool,
    pub chat_width: ChatWidth,
    /// File id of the active custom theme (#458); `None` means the built-in `theme`.
    pub custom_theme: Option<String>,
    /// Default `Full` (#1048).
    pub holiday_touches: HolidayTouches,
    /// How the status icon draws a state; default `Icons` (#482).
    pub status_style: StatusStyle,
    /// Gap between bookkeeping rows; default `Compact` (#1300).
    pub chat_row_density: ChatRowDensity,
    /// Checklist panel tab; default `Todo` (#2150).
    pub checklist_view: ChecklistView,
    /// Whether Mine and All list completed checklist steps; default `false`.
    pub checklist_show_completed: bool,
    /// Session row Activity line wording; default `Plain` (#526).
    pub activity_text: ActivityText,
    pub transcript_display: TranscriptDisplaySettings,
    pub show_sample_data: bool,
    pub detect_image_paths_on_paste: bool,
    /// The 2px context usage bar; default on (#1082).
    pub show_context_usage_bar: bool,
    /// The "Agent stopped" bar; default on (#1205).
    pub show_agent_stopped_bar: bool,
    /// Tiny-model summaries on the Subagents card; default on.
    pub summarise_agent_cards: bool,
    /// AI-written commit messages in the Git changes panel; unset until chosen, and unset is off.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ai_commit_message: Option<bool>,
    /// AI credits chip beside the Context usage chip; default on, independent of it (#1238).
    pub show_ai_credits: bool,
    /// Status-text shimmer switch; default on (#1242).
    pub animated_status_text: bool,
    /// Code ligatures on the Code font; default on (#1246).
    pub code_ligatures: bool,
    /// App-wide Reduce motion switch; default off, meaning follow the OS setting (#566).
    pub reduce_motion: bool,
    /// Chat scrollbar map; default on (#754).
    pub show_scrollbar_map: bool,
    /// Settled turn total under each turn; default off (#1250).
    pub show_finished_turn_times: bool,
    /// Stacked pull requests via `gh stack`; default on (#1867).
    pub stacked_pull_requests: bool,
    /// Personal Agent orb per placement: composer, Session row; default on (#2061).
    pub personal_agent_orb_composer: bool,
    pub personal_agent_orb_row: bool,
    /// Corner character beside the chat; default on (#2512).
    pub personal_agent_character: bool,
    /// Which bundled character the corner shows; an unknown stored id reads as `bot-1`.
    pub personal_agent_character_id: String,
    pub personal_agent_messageable: bool,
    /// Text size scales (`typography.rs`).
    pub typography: Typography,
    /// Collapsed/expanded state of session list groups; the renderer is the sole writer (#735).
    pub session_list_collapse: SessionListCollapse,
    pub pull_requests_list_width_px: i64,
    /// Right pane open/width/panels/active tab (`right_pane.rs`, #538).
    pub right_pane: RightPaneState,
    /// Word-prediction ghost-text switch; default `false`: the daemon cost 463 MB (#772).
    pub word_prediction_enabled: bool,
    /// Default Clone from GitHub folder; `None` when unset (`default_clone_folder.rs`, #867).
    pub default_clone_folder: Option<String>,
    /// One-shot Alarms from the composer clock (`alarms.rs`, #1426).
    pub alarms: Vec<Alarm>,
    /// Sound on Session needs-you and finished OS notifications; default on (#1666).
    pub session_notification_sounds: bool,
    /// Looping sound on the alarm OS notification; default on (#1666).
    pub alarm_sounds: bool,
    /// Opt-in Conversation retention; default off (`conversation_retention.rs`, #2161).
    pub conversation_retention: ConversationRetention,
    /// Session cleanup periods (`session_cleanup.rs`, #476); the last-run summary rides in `extra`.
    pub session_cleanup: SessionCleanup,
    /// Minutes an idle Session may sit before its agent is stopped; `None` is Never (`idle_stop.rs`, #846).
    pub idle_stop_minutes: Option<u32>,
    /// Global default MCP policy; a Project may override it (`mcp_policy.rs`, #2155).
    pub mcp_policy: crate::mcp_policy::McpPolicy,
    #[serde(flatten)]
    pub director: director_strict::DirectorSettings,
    #[serde(flatten)]
    pub default_working_mode: default_working_mode::DefaultModeSettings,
    #[serde(flatten)]
    pub agent_personas: agent_personas::AgentPersonaSettings,
    /// Voice input switch, push-to-talk chord and send-on-release (`voice.rs`, #2500).
    #[serde(flatten)]
    pub voice: voice::VoiceSettings,
    #[serde(flatten)]
    pub character_placements: personal_agent_character::placements::CharacterPlacements,
    /// Automatic handoff of a long Conversation; default on (#2670).
    pub auto_handoff: bool,
    /// Unrecognised keys, flattened into the top-level object; never overlaps a known field.
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

// Per-setting modules (#806); parse helpers are in `settings_parse.rs`.
#[path = "settings_parse.rs"]
mod settings_parse;
use settings_parse::{
    clamp_pull_requests_list_width_px, default_session_list_collapse, is_flattened_key,
    parse_approval_mode, parse_chat_width, parse_custom_theme, parse_pull_requests_list_width_px,
    parse_session_list_collapse, parse_session_readout, parse_split_layout,
};
pub(crate) use settings_parse::{sanitize_collapsed_ids, SessionSort};
#[path = "activity_text.rs"]
mod activity_text;
#[path = "alarms.rs"]
mod alarms;
pub use alarms::Alarm;
#[path = "agent_stopped_bar.rs"]
mod agent_stopped_bar;
#[path = "ai_commit_message.rs"]
mod ai_commit_message;
#[path = "ai_credits.rs"]
mod ai_credits;
#[path = "summarise_agent_cards.rs"]
mod summarise_agent_cards;
pub use activity_text::ActivityText;
#[path = "status_style.rs"]
mod status_style;
pub use status_style::StatusStyle;
#[path = "chat_row_density.rs"]
mod chat_row_density;
pub use chat_row_density::ChatRowDensity;
#[path = "checklist_view.rs"]
mod checklist_view;
pub use checklist_view::ChecklistView;
#[path = "checklist_show_completed.rs"]
mod checklist_show_completed;
#[path = "animated_status_text.rs"]
mod animated_status_text;
#[path = "code_ligatures.rs"]
mod code_ligatures;
#[path = "conversation_retention.rs"]
mod conversation_retention;
pub use conversation_retention::ConversationRetention;
#[path = "session_cleanup.rs"]
pub mod session_cleanup;
pub use session_cleanup::SessionCleanup;
#[path = "agent_personas.rs"]
mod agent_personas;
#[path = "default_clone_folder.rs"]
mod default_clone_folder;
#[path = "default_working_mode.rs"]
mod default_working_mode;
#[path = "director_strict.rs"]
mod director_strict;
pub use default_working_mode::{is_valid_default, DefaultModeSettings};
#[path = "finished_turn_times.rs"]
mod finished_turn_times;
#[path = "idle_stop.rs"]
pub mod idle_stop;
#[path = "mcp_policy.rs"]
pub mod mcp_policy;
#[path = "notification_sounds.rs"]
mod notification_sounds;
#[path = "personal_agent_character.rs"]
pub mod personal_agent_character;
#[path = "personal_agent_orb.rs"]
pub mod personal_agent_orb;
#[path = "reduce_motion.rs"]
mod reduce_motion;
#[path = "scrollbar_map.rs"]
mod scrollbar_map;
#[path = "stacked_pull_requests.rs"]
mod stacked_pull_requests;
#[path = "typography.rs"]
mod typography;
pub use typography::Typography;
#[path = "transcript_display.rs"]
mod transcript_display;
pub use transcript_display::{ToolTargets, TranscriptDisplaySettings};
#[path = "right_pane.rs"]
pub(crate) mod right_pane;
#[path = "settings_setters.rs"]
mod settings_setters;
use settings_setters::personal_agent_messageable;
#[path = "auto_handoff.rs"]
mod auto_handoff;
#[path = "voice.rs"]
pub mod voice;
use right_pane::RightPaneState;

pub struct SettingsStore {
    file: PathBuf,
    data: Settings,
    /// The exact `theme` as on disk (`None` if missing or invalid), kept apart from the corrected
    /// `data.theme` so another setter's whole-row write never persists the correction.
    raw_theme: Option<ThemeId>,
    raw_watermark_enabled: Option<bool>,
    raw_show_sample_data: Option<bool>,
}

impl SettingsStore {
    pub async fn open(dir: &Path) -> std::io::Result<Self> {
        let file = dir.join("settings.json");
        let raw =
            super::atomic_json::read_json_file::<Value, _>(&file, || Value::Object(Map::new()))
                .await?;
        let object = raw.as_object().cloned().unwrap_or_default();

        let approval_mode = parse_approval_mode(&object);

        let session_readout = parse_session_readout(object.get("sessionReadout"));

        let split = match object.get("split") {
            None | Some(Value::Null) => None,
            Some(v) => parse_split_layout(v),
        };

        let raw_theme = object
            .get("theme")
            .and_then(|v| serde_json::from_value::<ThemeId>(v.clone()).ok());
        let theme = raw_theme.unwrap_or(ThemeId::Dark);

        let raw_watermark_enabled = object.get("watermarkEnabled").and_then(Value::as_bool);
        let watermark_enabled = raw_watermark_enabled.unwrap_or(true);

        let chat_width = parse_chat_width(&object);

        let holiday_touches = super::holiday_touches::parse(&object);
        let status_style = status_style::parse(&object);
        let chat_row_density = chat_row_density::parse(&object);
        let checklist_view = checklist_view::parse(&object);
        let checklist_show_completed = checklist_show_completed::parse(&object);
        let activity_text = activity_text::parse(&object);
        let transcript_display = transcript_display::parse(&object);

        let raw_show_sample_data = object.get("showSampleData").and_then(Value::as_bool);
        let show_sample_data = raw_show_sample_data.unwrap_or(false);

        let detect_image_paths_on_paste = object
            .get("detectImagePathsOnPaste")
            .and_then(Value::as_bool)
            .unwrap_or(true);
        let show_context_usage_bar = object
            .get("showContextUsageBar")
            .and_then(Value::as_bool)
            .unwrap_or(true);
        let show_agent_stopped_bar = agent_stopped_bar::parse(&object);
        let show_ai_credits = ai_credits::parse(&object);
        let animated_status_text = animated_status_text::parse(&object);
        let code_ligatures = code_ligatures::parse(&object);
        let reduce_motion = reduce_motion::parse(&object);
        let default_clone_folder = default_clone_folder::parse(&object);
        let alarms = alarms::parse(&object);
        let show_scrollbar_map = scrollbar_map::parse(&object);
        let session_notification_sounds = notification_sounds::parse_session(&object);
        let alarm_sounds = notification_sounds::parse_alarm(&object);
        let conversation_retention = conversation_retention::parse(&object);
        let session_cleanup = session_cleanup::parse(&object);
        let idle_stop_minutes = idle_stop::parse(&object);
        let mcp_policy = mcp_policy::parse(&object);
        let show_finished_turn_times = finished_turn_times::parse(&object);
        let stacked_pull_requests = stacked_pull_requests::parse(&object);
        let personal_agent_orb_composer =
            personal_agent_orb::parse(&object, personal_agent_orb::COMPOSER_KEY);
        let personal_agent_orb_row =
            personal_agent_orb::parse(&object, personal_agent_orb::ROW_KEY);
        let typography = typography::parse(&object);

        // Default `false`; see `Settings::word_prediction_enabled` for why (#772).
        let word_prediction_enabled = object
            .get("wordPredictionEnabled")
            .and_then(Value::as_bool)
            .unwrap_or(false);

        // Missing or malformed resets to the default (#735).
        let session_list_collapse = match object.get("sessionListCollapse") {
            Some(v) if !v.is_null() => {
                parse_session_list_collapse(v).unwrap_or_else(default_session_list_collapse)
            }
            _ => default_session_list_collapse(),
        };
        // #930: one width for every Project; clamped rather than trusted.
        let pull_requests_list_width_px = parse_pull_requests_list_width_px(&object);
        let right_pane = right_pane::parse_from_disk(&object);

        let custom_theme = parse_custom_theme(&object);

        const KNOWN_FIELDS: [&str; 51] = [
            "customTheme",
            "version",
            "approvalMode",
            "sessionReadout",
            "split",
            "theme",
            "watermarkEnabled",
            "chatWidth",
            super::holiday_touches::KEY,
            status_style::KEY,
            chat_row_density::KEY,
            checklist_view::KEY,
            checklist_show_completed::KEY,
            activity_text::KEY,
            "transcriptDisplay",
            "showSampleData",
            "detectImagePathsOnPaste",
            "showContextUsageBar",
            agent_stopped_bar::KEY,
            summarise_agent_cards::KEY,
            ai_commit_message::KEY,
            ai_credits::KEY,
            animated_status_text::KEY,
            code_ligatures::KEY,
            reduce_motion::KEY,
            scrollbar_map::KEY,
            finished_turn_times::KEY,
            stacked_pull_requests::KEY,
            personal_agent_character::KEY,
            personal_agent_character::ID_KEY,
            personal_agent_orb::RETIRED_CHAT_KEY,
            personal_agent_orb::COMPOSER_KEY,
            personal_agent_orb::ROW_KEY,
            personal_agent_messageable::KEY,
            typography::KEY,
            "wordPredictionEnabled",
            "sessionListCollapse",
            "pullRequestsListWidthPx",
            right_pane::KEY,
            default_clone_folder::KEY,
            alarms::KEY,
            notification_sounds::SESSION_KEY,
            notification_sounds::ALARM_KEY,
            conversation_retention::KEY,
            session_cleanup::KEY,
            idle_stop::KEY,
            mcp_policy::KEY,
            agent_personas::KEY,
            agent_personas::TONE_KEY,
            auto_handoff::KEY,
            default_working_mode::KEY,
            default_working_mode::NOTICE_KEY,
        ];
        let extra: Map<String, Value> = object
            .iter()
            .filter(|(key, _)| !KNOWN_FIELDS.contains(&key.as_str()) && !is_flattened_key(key))
            .map(|(key, value)| (key.clone(), value.clone()))
            .collect();

        let data = Settings {
            version: 1,
            approval_mode,
            session_readout,
            split,
            theme,
            watermark_enabled,
            chat_width,
            custom_theme,
            holiday_touches,
            status_style,
            chat_row_density,
            checklist_view,
            checklist_show_completed,
            activity_text,
            transcript_display,
            show_sample_data,
            detect_image_paths_on_paste,
            show_context_usage_bar,
            show_agent_stopped_bar,
            summarise_agent_cards: summarise_agent_cards::parse(&object),
            ai_commit_message: ai_commit_message::parse(&object),
            show_ai_credits,
            animated_status_text,
            code_ligatures,
            reduce_motion,
            show_scrollbar_map,
            show_finished_turn_times,
            stacked_pull_requests,
            personal_agent_character: personal_agent_character::parse(&object),
            personal_agent_character_id: personal_agent_character::parse_id(&object),
            personal_agent_orb_composer,
            personal_agent_orb_row,
            personal_agent_messageable: personal_agent_messageable::parse(&object),
            typography,
            word_prediction_enabled,
            session_list_collapse,
            pull_requests_list_width_px,
            right_pane,
            default_clone_folder,
            alarms,
            session_notification_sounds,
            alarm_sounds,
            conversation_retention,
            session_cleanup,
            idle_stop_minutes,
            mcp_policy,
            director: director_strict::parse(&object),
            default_working_mode: default_working_mode::parse(&object),
            agent_personas: agent_personas::parse(&object),
            voice: voice::parse(&object),
            character_placements: personal_agent_character::placements::parse(&object),
            auto_handoff: auto_handoff::parse(&object),
            extra,
        };

        Ok(Self {
            file,
            data,
            raw_theme,
            raw_watermark_enabled,
            raw_show_sample_data,
        })
    }

    pub fn get(&self) -> Settings {
        self.data.clone()
    }

    /// Plain bool read for the per-keystroke prediction path, avoiding a whole-`Settings` clone (#772).
    pub fn word_prediction_enabled(&self) -> bool {
        self.data.word_prediction_enabled
    }

    /// Whole-row writes use the `raw_*` values as last on disk, not the corrected in-memory ones;
    /// an absent raw value omits its key.
    fn serialize_for_disk(&self) -> Value {
        let mut map = Map::new();
        map.insert("version".to_string(), json!(1));
        map.insert("approvalMode".to_string(), json!(self.data.approval_mode));
        map.insert(
            "sessionReadout".to_string(),
            json!(self.data.session_readout),
        );
        map.insert(
            "split".to_string(),
            match &self.data.split {
                Some(layout) => json!(layout),
                None => Value::Null,
            },
        );
        if let Some(theme) = self.raw_theme {
            map.insert("theme".to_string(), json!(theme));
        }
        if let Some(enabled) = self.raw_watermark_enabled {
            map.insert("watermarkEnabled".to_string(), json!(enabled));
        }
        map.insert("chatWidth".to_string(), json!(self.data.chat_width));
        map.insert("customTheme".to_string(), json!(self.data.custom_theme));
        super::holiday_touches::write(&mut map, self.data.holiday_touches);
        status_style::write(&mut map, self.data.status_style);
        chat_row_density::write(&mut map, self.data.chat_row_density);
        checklist_view::write(&mut map, self.data.checklist_view);
        checklist_show_completed::write(&mut map, self.data.checklist_show_completed);
        let activity_text = self.data.activity_text;
        map.insert(activity_text::KEY.to_string(), json!(activity_text));
        let transcript = &self.data.transcript_display;
        map.insert("transcriptDisplay".to_string(), json!(transcript));
        if let Some(enabled) = self.raw_show_sample_data {
            map.insert("showSampleData".to_string(), json!(enabled));
        }
        let detect_paths = self.data.detect_image_paths_on_paste;
        map.insert("detectImagePathsOnPaste".to_string(), json!(detect_paths));
        let context_bar = self.data.show_context_usage_bar;
        map.insert("showContextUsageBar".to_string(), json!(context_bar));
        let show_bar = self.data.show_agent_stopped_bar;
        map.insert(agent_stopped_bar::KEY.to_string(), json!(show_bar));
        summarise_agent_cards::write(&mut map, self.data.summarise_agent_cards);
        ai_commit_message::write(&mut map, self.data.ai_commit_message);
        ai_credits::write(&mut map, self.data.show_ai_credits);
        let animated = self.data.animated_status_text;
        map.insert(animated_status_text::KEY.to_string(), json!(animated));
        let reduce_motion = self.data.reduce_motion;
        map.insert(reduce_motion::KEY.to_string(), json!(reduce_motion));
        let ligatures = self.data.code_ligatures;
        map.insert(code_ligatures::KEY.to_string(), json!(ligatures));
        let scrollbar_map = self.data.show_scrollbar_map;
        map.insert(scrollbar_map::KEY.to_string(), json!(scrollbar_map));
        let turn_times = self.data.show_finished_turn_times;
        map.insert(finished_turn_times::KEY.to_string(), json!(turn_times));
        let stacked = self.data.stacked_pull_requests;
        map.insert(stacked_pull_requests::KEY.to_string(), json!(stacked));
        personal_agent_orb::write(&mut map, &self.data);
        personal_agent_character::write(&mut map, &self.data);
        personal_agent_messageable::write(&mut map, self.data.personal_agent_messageable);
        typography::write(&mut map, self.data.typography);
        map.insert(
            "wordPredictionEnabled".to_string(),
            json!(self.data.word_prediction_enabled),
        );
        map.insert(
            "sessionListCollapse".to_string(),
            json!(self.data.session_list_collapse),
        );
        map.insert(
            "pullRequestsListWidthPx".to_string(),
            json!(self.data.pull_requests_list_width_px),
        );
        map.insert(right_pane::KEY.to_string(), json!(self.data.right_pane));
        default_clone_folder::write(&mut map, &self.data.default_clone_folder);
        alarms::write(&mut map, &self.data.alarms);
        conversation_retention::write(&mut map, self.data.conversation_retention);
        session_cleanup::write(&mut map, self.data.session_cleanup);
        idle_stop::write(&mut map, self.data.idle_stop_minutes);
        mcp_policy::write(&mut map, &self.data);
        director_strict::write(&mut map, &self.data.director);
        default_working_mode::write(&mut map, &self.data.default_working_mode);
        agent_personas::write(&mut map, &self.data.agent_personas);
        voice::write(&mut map, &self.data.voice);
        auto_handoff::write(&mut map, self.data.auto_handoff);
        notification_sounds::write(
            &mut map,
            self.data.session_notification_sounds,
            self.data.alarm_sounds,
        );
        // Re-inserts keys captured at `open()` with no slot here, never overwriting a known key,
        // so unported settings survive every save and reach the wire.
        for (key, value) in &self.data.extra {
            map.insert(key.clone(), value.clone());
        }
        Value::Object(map)
    }

    async fn persist_whole(&mut self, next: Settings) -> std::io::Result<Settings> {
        self.data = next;
        write_json_file(&self.file, &self.serialize_for_disk()).await?;
        Ok(self.data.clone())
    }

    /// The only place allowed to turn `raw_theme` into a developer-saved value.
    pub async fn set_theme(&mut self, theme: ThemeId) -> std::io::Result<Settings> {
        let next = Settings {
            theme,
            ..self.data.clone()
        };
        self.data = next;
        self.raw_theme = Some(theme);
        write_json_file(&self.file, &self.serialize_for_disk()).await?;
        Ok(self.data.clone())
    }
}

// Tests live in a sibling file to keep this one under the size cap.
#[cfg(test)]
#[path = "settings_tests.rs"]
mod tests;
