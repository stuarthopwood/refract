// Plain-replace setters of `SettingsStore`; child module of `settings.rs` for the size cap (#806).
use super::{
    clamp_pull_requests_list_width_px, ApprovalMode, ChatWidth, HolidayTouches,
    SessionListCollapse, Settings, SettingsStore, SplitLayout, ToolTargets,
};

// Nested here so `settings.rs` stays under the size cap.
#[path = "personal_agent_messageable.rs"]
pub(in crate::store::settings) mod personal_agent_messageable;

impl SettingsStore {
    /// Persists the whole row; returns this call's own written value, not a shared read.
    pub async fn set_approval_mode(&mut self, mode: ApprovalMode) -> std::io::Result<Settings> {
        let next = Settings {
            approval_mode: mode,
            ..self.data.clone()
        };
        self.persist_whole(next).await
    }

    pub async fn set_custom_theme(&mut self, id: Option<String>) -> std::io::Result<Settings> {
        let next = Settings {
            custom_theme: id,
            ..self.data.clone()
        };
        self.persist_whole(next).await
    }

    /// Persists the whole Split layout (`None` for no split).
    pub async fn set_split(&mut self, layout: Option<SplitLayout>) -> std::io::Result<Settings> {
        let next = Settings {
            split: layout,
            ..self.data.clone()
        };
        self.persist_whole(next).await
    }

    pub async fn set_chat_width(&mut self, width: ChatWidth) -> std::io::Result<Settings> {
        let next = Settings {
            chat_width: width,
            ..self.data.clone()
        };
        self.persist_whole(next).await
    }

    /// Plain-replace setter (#1048).
    pub async fn set_holiday_touches(
        &mut self,
        value: HolidayTouches,
    ) -> std::io::Result<Settings> {
        let next = Settings {
            holiday_touches: value,
            ..self.data.clone()
        };
        self.persist_whole(next).await
    }

    /// Plain boolean setter (#514).
    pub async fn set_detect_image_paths_on_paste(
        &mut self,
        enabled: bool,
    ) -> std::io::Result<Settings> {
        let next = Settings {
            detect_image_paths_on_paste: enabled,
            ..self.data.clone()
        };
        self.persist_whole(next).await
    }

    /// Plain boolean setter (#772).
    pub async fn set_word_prediction_enabled(
        &mut self,
        enabled: bool,
    ) -> std::io::Result<Settings> {
        let next = Settings {
            word_prediction_enabled: enabled,
            ..self.data.clone()
        };
        self.persist_whole(next).await
    }

    /// Persists the whole `SessionListCollapse` row; the renderer is its sole writer (#735).
    pub async fn set_session_list_collapse(
        &mut self,
        value: SessionListCollapse,
    ) -> std::io::Result<Settings> {
        let next = Settings {
            session_list_collapse: value,
            ..self.data.clone()
        };
        self.persist_whole(next).await
    }

    /// Plain-replace setter (#930).
    pub async fn set_pull_requests_list_width_px(
        &mut self,
        width_px: i64,
    ) -> std::io::Result<Settings> {
        let next = Settings {
            pull_requests_list_width_px: clamp_pull_requests_list_width_px(width_px),
            ..self.data.clone()
        };
        self.persist_whole(next).await
    }

    /// Merges ONE field into `transcript_display`, so a quick second toggle cannot revert the
    /// first (#457).
    pub async fn set_transcript_display(
        &mut self,
        field: &str,
        visible: bool,
    ) -> std::io::Result<Settings> {
        let mut transcript_display = self.data.transcript_display.clone();
        match field {
            "thinking" => transcript_display.thinking = visible,
            "toolCalls" => transcript_display.tool_calls = visible,
            "toolNames" => transcript_display.tool_names = visible,
            "expandAnsweredAsks" => transcript_display.expand_answered_asks = visible,
            _ => return Ok(self.data.clone()),
        }
        let next = Settings {
            transcript_display,
            ..self.data.clone()
        };
        self.persist_whole(next).await
    }

    /// Sets only `transcript_display.tool_targets`; a separate setter because the value is a
    /// three-way enum, not a flag (#1758).
    pub async fn set_tool_targets(&mut self, value: ToolTargets) -> std::io::Result<Settings> {
        let mut transcript_display = self.data.transcript_display.clone();
        transcript_display.tool_targets = value;
        let next = Settings {
            transcript_display,
            ..self.data.clone()
        };
        self.persist_whole(next).await
    }

    /// The only place allowed to turn `raw_watermark_enabled` into a developer-saved value.
    pub async fn set_watermark_enabled(&mut self, enabled: bool) -> std::io::Result<Settings> {
        self.raw_watermark_enabled = Some(enabled);
        let next = Settings {
            watermark_enabled: enabled,
            ..self.data.clone()
        };
        self.persist_whole(next).await
    }

    /// The only place allowed to turn `raw_show_sample_data` into a developer-saved value.
    pub async fn set_show_sample_data(&mut self, enabled: bool) -> std::io::Result<Settings> {
        self.raw_show_sample_data = Some(enabled);
        let next = Settings {
            show_sample_data: enabled,
            ..self.data.clone()
        };
        self.persist_whole(next).await
    }

    /// An unrecognised `kind` is a no-op; the IPC handler validates it first.
    pub async fn set_readout_visibility(
        &mut self,
        kind: &str,
        visible: bool,
    ) -> std::io::Result<Settings> {
        let mut readout = self.data.session_readout.clone();
        match kind {
            "changes" => readout.changes = visible,
            "context-usage" => readout.context_usage = visible,
            "turn-time" => readout.turn_time = visible,
            "current-time" => readout.current_time = visible,
            "subagents" => readout.subagents = visible,
            "current-work" => readout.current_work = visible,
            _ => return Ok(self.data.clone()),
        }
        let next = Settings {
            session_readout: readout,
            ..self.data.clone()
        };
        self.persist_whole(next).await
    }
}

#[cfg(test)]
#[path = "settings_readout_tests.rs"]
mod readout_tests;
