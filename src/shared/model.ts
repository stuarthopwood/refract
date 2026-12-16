import type { ThemeId } from './themes'; import type { StatusStyle } from './statusStyle'; import type { ChatRowDensity } from './chatRowDensity'; import type { ChecklistView } from './checklistView'; import type { ActivityReadoutFields, ActivityText } from './activity'; import type { RightPaneSettings } from './rightPane';
import type { PullRequestState } from './github';
import type { ChatWidth } from './chatWidth'; import type { HolidayTouches } from './holidayTouches'; import type { CustomVoice } from './gemini-voice';
import type { TranscriptDisplaySettings } from './transcriptDisplay'; import type { UsageLimit } from './usageLimit'
import type { TodoPhase } from './todo'; import type { TranscriptImageRef } from './ipc-images'; import type { ProjectTrustFields, SessionTrustFields } from './trust';
import type { McpPolicy } from './mcpPolicy';
import type { DefaultWorkingMode } from './workingMode';

/** A local git project the developer has added to Refract. */
export interface Repository extends ProjectTrustFields {
  id: string;
  path: string;
  // An empty (after trimming) rename resets it back to the folder's own basename.
  name: string;
  defaultBranch: string;
  addedAt: string;
  color?: ProjectColor;
  // Per-Project MCP policy override (#2155); absent means the Project follows the global default.
  mcpPolicy?: McpPolicy;
  // Folders omp always asks about for this Project's Sessions (#2525); absolute paths, absent when none.
  restrictedFolders?: string[];
  // NEVER persisted in `registry.json` (the remote can change on disk with no Refract action); absent until first computed.
  remote?: RepositoryRemote;
}

/** A preset id (see `projectColor.ts`) or a custom hex exactly as typed. */
export type ProjectColor = { kind: 'preset'; id: string } | { kind: 'custom'; hex: string };

/** `unknown` means detection could not confirm either way, never conflated with a confirmed `none`. */
export type RepositoryRemote =
  | { kind: 'none' }
  // `owner` and `repo` come from the remote URL path (no credentials); absent when it holds fewer than two segments.
  // `hasOriginRemote` is true only when a remote named `origin` exists (Pull from origin needs it).
  | { kind: 'has'; host: string; owner?: string; repo?: string; hasOriginRemote: boolean }
  | { kind: 'unknown' };

/** Fields shared by both Session kinds. */
export interface SessionBase extends SessionTrustFields {
  id: string;
  name: string;
  sessionDir: string | null;
  currentConversation: string | null;
  lastMessageCount: number | null;
  // Written by `SessionAgent.syncFromState` at session start and after every settle.
  lastModel?: { provider: string; id: string; name?: string };
  lastThinkingLevel?: string;
  createdAt: string;
  lastActivityAt: string;
  archivedAt: string | null; hiddenAt?: string | null;
  /** Set only when #476's cleanup archived this Session; a hand-archived Session never carries it and is never auto-deleted. */
  archivedBy?: 'cleanup';
  currentTurnSubagents?: string[];
  stoppedOnRequestConversation?: string | null;
  stoppedOnRequestAtSize?: number | null;
  /** The issue this Session was started from (#1310); absent for every other Session. */
  originIssue?: { number: number; title: string; url: string };
  /** The parent Session when this is a Child Session (#1859); absent for a root Session. */
  parentSessionId?: string;
}

/** One unit of work: a Worktree together with the Conversations held in it. */
export interface ProjectSession extends SessionBase {
  kind: 'project';
  repositoryId: string;
  branch: string;
  baseBranch: string;
  worktreePath: string;
}

/** The single project-less Personal Agent: no repository, branch or worktree. */
export interface PersonalSession extends SessionBase {
  kind: 'personal';
  repositoryId: null;
  branch: null;
  baseBranch: null;
  worktreePath: null;
}

export type Session = ProjectSession | PersonalSession;

export const isProjectSession = <S extends Session>(s: S): s is Extract<S, { kind: 'project' }> =>
  s.kind === 'project';
/** The app-wide setting for how much the agent may do without asking. */
export type ApprovalMode = 'ask' | 'ask-and-remember' | 'edit-freely' | 'auto';

export type ReadoutKind =
  | 'changes'
  | 'context-usage'
  | 'turn-time'
  | 'current-time'
  | 'subagents'
  | 'todo-progress' | 'current-work';

/** One-shot composer-clock alarm (#1426); `fireAtMs` is a UTC epoch in ms and `active` turns false once it fires. */
export interface Alarm { id: string; label: string; fireAtMs: number; active: boolean }
/** Alarm list and label caps; the Rust store enforces the same values (`store/alarms.rs`). */
export const MAX_ALARMS = 20; export const MAX_ALARM_LABEL_CHARS = 80

/** Where the Personal Agent orb can show; each has its own Settings switch (#2061). */
export type PersonalAgentOrbPlacement = 'composer' | 'row';
/** Size of the Personal Agent character in one placement (64, 128 or 256 CSS px). */
export type CharacterSize = 'small' | 'medium' | 'large';

export interface Settings {
  version: 1;
  approvalMode: ApprovalMode;
  sessionReadout: Record<ReadoutKind, boolean>;
  split: SplitLayout | null;
  theme: ThemeId;
  watermarkEnabled: boolean;
  chatWidth: ChatWidth; customTheme: string | null; holidayTouches: HolidayTouches; activityText?: ActivityText; statusStyle?: StatusStyle; chatRowDensity?: ChatRowDensity; checklistView?: ChecklistView;
  transcriptDisplay: TranscriptDisplaySettings;
  showSampleData: boolean;
  detectImagePathsOnPaste: boolean; showContextUsageBar?: boolean;
  wordPredictionEnabled: boolean; showAgentStoppedBar?: boolean; summariseAgentCards?: boolean; aiCommitMessage?: boolean; showAiCredits?: boolean; animatedStatusText?: boolean; codeLigatures?: boolean; reduceMotion?: boolean; showScrollbarMap?: boolean; stackedPullRequests?: boolean; typography?: { appScale: number; chatScale: number; codeScale: number }; showFinishedTurnTimes?: boolean; alarms?: Alarm[]; sessionNotificationSounds?: boolean; alarmSounds?: boolean; conversationRetention?: ConversationRetention;
  personalAgentCharacter?: boolean; personalAgentOrbComposer?: boolean; personalAgentOrbRow?: boolean; personalAgentMessageable?: boolean; // #2512: the corner character; absent reads as on.
  personalAgentCharacterId?: string; // #2512: absent or unknown reads as bot-1.
  personalAgentCharacterRow?: boolean; personalAgentCharacterFooter?: boolean; // #2874: extra placements; absent reads as off.
  personalAgentCharacterCornerSize?: CharacterSize; personalAgentCharacterRowSize?: CharacterSize; personalAgentCharacterFooterSize?: CharacterSize; // absent or unknown reads as medium.
  sessionCleanup?: SessionCleanupSettings; idleStopMinutes?: number | null; // #846: `null` is Never; absent reads as the default via `idleStopMinutesOf`.
  mcpPolicy?: McpPolicy; // #2155: global default; read through `mcpPolicyOf`.
  directorStrict?: boolean; directorMcpAllow?: string[]; // Strict off reads as the default; on, the next Director launch lists no read tool. The allow list names exact `mcp__` tools it leaves callable; absent reads as none.
  defaultWorkingMode?: DefaultWorkingMode; // #2826: the mode a root Session you start begins in; absent reads as Director.
  autoHandoff?: boolean; /* #2670: absent reads as on */ sessionListCollapse: SessionListCollapse; pullRequestsListWidthPx: number; rightPane: RightPaneSettings; voiceInputEnabled?: boolean; voicePushToTalkKey?: string; voiceSendOnRelease?: boolean; voiceRepliesEnabled?: boolean;
  voiceLiveProvider?: VoiceProvider; voiceDictationProvider?: VoiceProvider; voiceRepliesProvider?: VoiceProvider; // absent reads as Local.
  voiceLiveModel?: string; voiceDictationModel?: string; voiceRepliesModel?: string; // absent reads as the flagship.
  voiceLiveThinkingLevel?: GeminiThinkingLevel; voicePersona?: string; voiceGeminiCustomVoices?: CustomVoice[]; voiceRepliesGeminiVoice?: string; // absent reads as minimal, the built-in persona, no custom voices and the default voice.
}
/** The three voice features that each choose Local or Gemini. */
export type VoiceMode = 'live' | 'dictation' | 'replies';
export type VoiceProvider = 'local' | 'gemini';
export type GeminiThinkingLevel = 'minimal' | 'low' | 'medium' | 'high';
export interface GeminiModel { id: string; displayName: string }
export interface GeminiModelList { mode: VoiceMode; models: GeminiModel[]; defaultModelId: string | null }
export type GeminiErrorCode = 'gemini_missing_key' | 'gemini_invalid_key' | 'gemini_offline' | 'gemini_rate_limited' | 'gemini_error' | 'keystore_unavailable' | 'gemini_custom_voice_unavailable' | 'gemini_sidecar_outdated';
export type { CustomVoice, CustomVoiceStatus, GeminiVoice, GeminiVoiceErrorEvent } from './gemini-voice';
export const SESSION_SORTS = ['recent', 'name', 'status'] as const;
export type SessionSort = (typeof SESSION_SORTS)[number];
export const DEFAULT_SESSION_SORT: SessionSort = 'recent';
/** Reads a stored sort; anything absent or unknown (an older file, a newer build's value) is the default. */
export function sessionSortOf(value: unknown): SessionSort {
  return SESSION_SORTS.find((sort) => sort === value) ?? DEFAULT_SESSION_SORT;
}
export interface SessionListCollapse { collapsedRepositoryIds: string[]; archivedOpen: boolean; collapsedParentIds: string[]; sort?: SessionSort; }
export const DEFAULT_SESSION_LIST_COLLAPSE: Readonly<SessionListCollapse> = Object.freeze({ collapsedRepositoryIds: [], archivedOpen: false, collapsedParentIds: [], sort: DEFAULT_SESSION_SORT });
export { type TranscriptDisplaySettings, type TranscriptDisplayFlag, type ToolTargets, DEFAULT_TRANSCRIPT_DISPLAY } from './transcriptDisplay';

/** OMP model-role ids: built-in chat roles plus model-kind roles. */
export type ModelRoleId =
  | 'default'
  | 'smol'
  | 'slow'
  | 'vision'
  | 'plan'
  | 'commit'
  | 'tiny'
  | 'memory'
  | 'task'
  | 'advisor' | 'widget' | 'director' | 'manager' | 'staff'
  | 'image'
  | 'web'
  | 'speech'
  | 'dictation'
  | 'judge';

/** Chat roles (`omp://models.md`): accept ordinary chat models (`tiny`/`memory` also accept `tiny`-catalog ones). */
export const CHAT_MODEL_ROLES: readonly ModelRoleId[] = ['default', 'smol', 'slow', 'vision', 'plan', 'commit', 'tiny', 'widget', 'memory', 'task', 'advisor', 'director', 'manager', 'staff'];

/** Model-kind roles (`omp://models.md`): each selects a different catalog kind's runner. */
export const MODEL_KIND_ROLES: readonly ModelRoleId[] = ['image', 'web', 'speech', 'dictation', 'judge'];

/** `omp models --kind <kind>` catalog groupings (`omp://models.md`). */
export type CatalogKind = 'chat' | 'tiny' | 'image' | 'tts' | 'stt' | 'search' | 'judge';

const CATALOG_KINDS: Record<string, true> = { chat: true, tiny: true, image: true, tts: true, stt: true, search: true, judge: true };

export function isCatalogKind(value: unknown): value is CatalogKind {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(CATALOG_KINDS, value);
}

/** Which catalog kind each role's model picker queries. */
export const ROLE_CATALOG_KIND: Record<ModelRoleId, CatalogKind> = {
  default: 'chat',
  smol: 'chat',
  slow: 'chat',
  vision: 'chat',
  plan: 'chat',
  commit: 'chat',
  tiny: 'chat',
  memory: 'chat',
  task: 'chat',
  advisor: 'chat',
  widget: 'chat', director: 'chat', manager: 'chat', staff: 'chat',
  image: 'image',
  web: 'search',
  speech: 'tts',
  dictation: 'stt',
  judge: 'judge',
};

/** Type guard preserving narrowing at the IPC boundary. */
export function isModelRoleId(value: unknown): value is ModelRoleId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(ROLE_CATALOG_KIND, value);
}

/** One `omp models --kind <kind> --json` row. */
export interface ModelCatalogEntry {
  provider: string;
  id: string;
  selector: string;
  name: string;
  reasoning: boolean; thinking: string[] | null;
  /** OMP's reported context window; absent or null when OMP omits it. */
  contextWindow?: number | null;
  /** OMP's per-million-token USD price; absent or null without a usable cost block, and zero means "unknown". */
  cost?: { input: number; output: number } | null;
}

/** Holds the two Session ids shown. */
export interface SplitLayout {
  sessionIds: [string, string];
  dividerPercent: number;
  focusedIndex: 0 | 1;
}

export const DEFAULT_SESSION_READOUT: Record<ReadoutKind, boolean> = {
  changes: true,
  'context-usage': true,
  'turn-time': true,
  'current-time': false,
  subagents: true,
  'todo-progress': true, 'current-work': true,
};

/** Maps Settings.approvalMode to the value OMP's `--approval-mode` flag expects. */
export const OMP_APPROVAL_MODE: Record<ApprovalMode, string> = {
  ask: 'always-ask',
  'ask-and-remember': 'always-ask-cached',
  'edit-freely': 'write',
  auto: 'yolo',
};

/** As direct as the word Stuart actually typed resuming his own crashed session ("resume"). */
export const DEFAULT_RESUME_INSTRUCTION = 'resume';

/** One record per running `omp` root process; the pid-and-start-time fallback for stale process reaping. */
export interface ProcessRecord {
  pid: number;
  startTime: string;
  sessionId: string;
}

/** The full contents of `registry.json`. */
export interface Registry {
  version: 1;
  repositories: Repository[];
  sessions: Session[];
}

export type SessionStatus = 'idle' | 'working' | 'needs-you' | 'stopped';

/** The staged ready-wait's default ceiling. */
export const READY_CEILING_MS = 180_000;

/** Absent once `start()` settles. */
export type SessionStartProgress =
  | { kind: 'queued' }
  | { kind: 'memory-deferred'; elapsedMs: number }
  | { kind: 'waiting' | 'prompt' | 'extended'; elapsedMs: number };

/** Held in memory: one per Session with a live or recently live agent. */
export interface SessionRuntime {
  sessionId: string;
  status: SessionStatus;
  stopReason?: 'agent-exited' | 'worktree-missing' | 'start-failed' | 'not-started' | 'idle-timeout';
  stopDetail?: string;
  stoppedAt?: string;
  startProgress?: SessionStartProgress;
  launchedMode: ApprovalMode;
  pendingMode: ApprovalMode | null;
  unread: boolean;
  transcript: TranscriptItem[];
  queue: { followUp: string[]; steering: string[] };
  pending: PendingRequest[];
  turnStartedAt: number | null;
  readout: SessionReadout;
  subagents: SubagentSummary[];
  /** A requested stop is never "terminated unexpectedly" by definition, regardless of what the Conversation's tail happens to show; readers must check this before re-deriving `terminatedUnexpectedly` from the tail. */
  stoppedOnRequest: boolean;
}

/** `partial` is set only when the 200-file cap stopped counting before the real total. */
export interface DiffStat {
  files: number;
  additions: number;
  deletions: number;
  partial: boolean;
}

export type PullRequestDisplayState = PullRequestState;
export type PullRequestChecks = 'pass' | 'fail' | 'pending';

export interface LinkedIssue {
  number: number;
  state: 'open' | 'closed' | 'unknown';
  title: string;
}

/** The Session branch's PR as the header badge shows it; `linkedIssues` are its closing issues. */
export interface SessionPullRequest {
  number: number;
  url: string;
  state: PullRequestDisplayState;
  checks: PullRequestChecks | null;
  linkedIssues: LinkedIssue[];
}

/** A PR or issue a Session wrote to through `gh`; `repositoryId` is the registered Project that owns it, else null. */
export interface TouchedRef {
  ownerRepo: string;
  repositoryId: string | null;
  kind: 'pr' | 'issue';
  number: number;
  title: string;
  url: string;
  state: 'open' | 'closed' | 'merged' | 'draft' | 'unknown';
  lastTouchedAt: number;
}

export interface SessionReadout extends ActivityReadoutFields {
  changes: DiffStat | 'not-available' | null; // DiffStat is spec 001 sessions.diffStat's return shape; null = not yet read
  contextUsage: ContextUsage | 'not-available' | null; aiCredits?: number | null; usageLimit?: UsageLimit | null; // usageLimit: Claude subscription only
  turnTime: { startedAt: number } | null;
  pullRequest: SessionPullRequest | null;
  /** Counts of the retained list only: Refract drops an earlier turn's settled Stages (#1085). The composer pill reads it, and the field is `null` once nothing runs and the turn's last Stage had no failed or exited agent. */
  subagentCount: { running: number; finished: number; exited: number; failed: number; cancelled: number } | null;
  todoTree: TodoPhase[] | null; branch?: { name: string; detached: boolean } | null;
  todoPhases: Array<{ name: string; pendingCount: number }> | null;
  /** Newest first; omitted when the Session has touched nothing. */
  touched?: TouchedRef[];
}

export interface ContextUsage {
  usedTokens: number;
  windowTokens: number;
  percent: number;
}

/** One step an agent recently ran; `endMs` is absent while the step is still in flight. */
export interface SubagentRecentStep {
  tool: string;
  intent?: string;
  target?: string;
  isError?: boolean;
  endMs?: number;
}

/** `id` is `${toolCallId}:${nameOrTask}`, plus a `:N` suffix when two members of one call share an identical name. The last four fields are the synthesis contract of ADR 0013: each is omitted, never null, when unknown. */
export interface SubagentSummary {
  id: string;
  toolCallId: string;
  specIndex: number;
  /** The owning assistant message id, the key the transcript groups a Stage by; Rust prunes by it. Empty when no assistant message was seen (#1085). */
  stageKey?: string;
  nameOrTask: string;
  /** A freshly launched `OmpProcess` never reuses a previous one. Distinct from `failed`: nothing about the subagent's own work is known to have failed, only its process disappeared. */
  status: 'running' | 'finished' | 'failed' | 'cancelled' | 'exited' | 'parked';
  startedAt: number;
  durationMs?: number;
  taskSummary?: string;
  name?: string;
  background?: boolean;
  /** A short human role for the agent, at most 40 characters. */
  role?: string;
  /** The orchestration's goal, at most 120 characters; the same on every agent of one `toolCallId`. */
  overallGoal?: string;
  /** The Stage's own title, at most 80 characters, written from the agents' assignments and never the shared context. Omitted when unknown. */
  stageTitle?: string;
  /** Files the agent touched: at most 50, deduplicated, first-seen order. Live only, so best-effort. */
  filesTouched?: string[];
  /** The agent's last steps, newest last, at most 5. Live only. */
  recentSteps?: SubagentRecentStep[];
  /** The synthesised one-line card summary, at most 160 characters; omitted when unset, off, failed or timed out. */
  cardSummary?: string;
}

/** One file or folder attached via the Attach button, drag-and-drop, or a clipboard file paste, parsed back out of the prompt text. */
export interface FileAttachmentRef {
  id: string;
  name: string;
  byteLength: number;
  sentAs: 'inline' | 'path';
  isDirectory: boolean;
}

/** Who sent a user turn when it was not Stuart: another Session (#1858), an agent's own handoff note (#1861), or the developer through a Manager (#2673). Absent for ordinary turns. */
export type MessageSource =
  | { kind: 'session'; sessionId: string; name: string }
  | { kind: 'handoff' }
  /** A child Session's first turn, from its parent (#2062); the name comes from the Session list. */
  | { kind: 'parent'; sessionId: string }
  | { kind: 'developer'; managerId: string; managerName: string; developer: string }
  | { kind: 'checklist-item'; checklistId: string; itemId: string; action: 'ask' | 'value' | 'complete'; trigger?: 'scheduled' | 'runNow' };

/** A notice injected by OMP or Refract whose source must survive the history merge: an OMP extension's `notify` request (#2114), OMP's auto-prewalk judge (#2563), or Refract's own one-time Director default notice (`default-mode`), which the renderer shows with a link to Settings. */
export type NoticeSource = 'extension' | 'prewalk' | 'default-mode';

/** Built in the main process from OMP frames; the renderer only renders items. */
export type TranscriptItem =
  | { kind: 'user'; id: string; text: string; at: number; fileAttachments?: FileAttachmentRef[]; images?: TranscriptImageRef[]; source?: MessageSource }
  | { kind: 'assistant-text'; id: string; text: string; streaming: boolean }
  | {
      kind: 'thinking';
      id: string;
      text: string;
      streaming: boolean;
      startedAt?: number;
      endedAt?: number;
    }
  | {
      kind: 'tool';
      id: string;
      toolCallId: string;
      tool: string;
      target: string;
      /** `'cancelled'`: the user's own Stop button cut a still-running call short, same family as a `subagent` item's own `'cancelled'` (#563 decision 15). */
      status: 'running' | 'done' | 'error' | 'interrupted' | 'cancelled';
      startedAt?: number;
      durationMs?: number;
      args: unknown;
      output?: string;
      diff?: string;
      details?: unknown;
      edit?: { path: string; oldText: string; newText: string };
      write?: { path: string; content: string };
      intent?: string;
      /** Set when this `read` call's target is a `skill://` URL: `name` is the URL's remainder after `skill://`. */
      skill?: { name: string };
    }
  | {
      kind: 'subagent';
      id: string;
      toolCallId: string;
      specIndex: number;
      name: string;
      task: string;
      context?: string;
      status: 'running' | 'done' | 'error' | 'cancelled' | 'exited' | 'parked';
      startedAt?: number;
      durationMs?: number;
      result?: string;
      /** The batch call's own `details.progress[].id`/the later `details.jobs[].jobId`, used only to correlate this row across the two frames; never rendered. */
      jobId?: string;
      /** From the synthesis cache only (ADR 0013); at most 40 characters. A `SubagentSummary` value wins over this one. */
      role?: string;
      /** From the synthesis cache only; at most 120 characters, the same on every agent of one `toolCallId`. */
      overallGoal?: string;
      stageTitle?: string;
      messageId: string;
    }
  | {
      kind: 'agent-message';
      id: string;
      from: string;
      to: string;
      text: string;
      at: number; fromParent?: boolean; replyTo?: string;
    }
  | {
      kind: 'advisory';
      id: string;
      severity: 'nit' | 'concern' | 'blocker';
      advisor?: string;
      turnsAgo?: number;
      guidance?: string;
      text: string;
    }
  | { kind: 'request'; id: string; requestId: string; resolved?: 'approved' | 'denied' | 'answered' | 'cancelled' }
  | { kind: 'notice'; id: string; level: 'info' | 'warning' | 'error'; text: string; source?: NoticeSource }
  | { kind: 'turn-error'; id: string; text: string }
  | {
      kind: 'skill-prompt';
      id: string;
      name: string;
      args?: string;
      lineCount?: number;
      /** The skill's own summary (front-matter `description`, else the first body paragraph) for the row's tooltip. */
      description?: string;
      text: string;
    };

/** Tool names the agent calls for its own bookkeeping. */
export const HIDDEN_TOOLS: ReadonlySet<string> = new Set(['todo']);

/** `id` prefix for the `notice` a hidden tool's failure becomes. */
export const HIDDEN_TOOL_NOTICE_PREFIX = 'hidden-tool-error:';

/** `id` prefix for a `notice` built from a `command_output`/`notice` frame that arrived before the user had taken any action. */
export const STARTUP_NOTICE_PREFIX = 'startup-notice:';

/** One question of an `ask`-tool batch. */
export interface AskQuestion { id: string; question: string; header?: string; options: { label: string; description?: string; recommended?: boolean; reason?: string }[]; multi: boolean; recommended?: number; }

/** The native `ask` and the host-owned `refract_ask` rows share every question and answer row. */
export const REFRACT_ASK_TOOL = 'refract_ask';
export const isRefractAsk = (tool: string): boolean => tool === REFRACT_ASK_TOOL;
export const isAskTool = (tool: string): boolean => tool === 'ask' || isRefractAsk(tool);

/** `requestId` is the `id` of the OMP `extension_ui_request`. */
export type PendingRequest =
  | { kind: 'approval'; requestId: string; tool: string; target: string; details: string[]; options?: string[] } // #1140: OMP's own option labels, answered verbatim
  | { kind: 'question'; requestId: string; title: string; message?: string; options: string[]; optionDetails?: (string | undefined)[]; inputKind: 'choice' | 'text' | 'confirm'; secret?: boolean }
  | { kind: 'ask'; requestId: string; questions: AskQuestion[]; deadlineAt?: number; hostCall?: boolean }
  | { kind: 'form'; requestId: string; html: string; deadlineAt?: number }; // OMP v19 whole-form dialog: one HTML document answered at once

/** Derived from OMP by scanning `Session.sessionDir` for `*.jsonl` files; not stored by Refract. */
export interface ConversationInfo {
  file: string;
  id: string;
  createdAt: string;
  title: string;
  preview: string;
  isCurrent: boolean;
  /** The `.jsonl` plus its artifact folder on disk. */
  sizeBytes: number;
}

/** One message entry of the current Conversation's tree (#696). `parentId` is the nearest message ancestor; `label` is OMP's `set_label` value. */
export interface ConversationTreeEntry {
  id: string;
  parentId: string | null;
  role: string;
  /** The first 200 characters of the message text, whitespace collapsed. */
  text: string;
  timestamp: string | null;
  label: string | null;
}
/** `leafId` is the entry the Conversation currently ends at, or null when it has no message yet. */
export interface ConversationTree { leafId: string | null; entries: ConversationTreeEntry[]; }

/** Opt-in Conversation retention (#2161, FR-189): off by default; `days` is clamped to 1..3650 by Rust. */
export interface ConversationRetention { enabled: boolean; days: number; }
export const DEFAULT_CONVERSATION_RETENTION: Readonly<ConversationRetention> = Object.freeze({ enabled: false, days: 90 });
/** Mirrors the Rust clamp in `conversation_retention.rs`; the Settings field uses them as its bounds. */
export const MIN_RETENTION_DAYS = 1;
export const MAX_RETENTION_DAYS = 3650;

/** One Conversation the retention setting would delete. */
export interface RetentionCandidate { sessionId: string; file: string; sizeBytes: number; modifiedAtMs: number; }
export interface RetentionPreview { enabled: boolean; days: number; candidates: RetentionCandidate[]; totalBytes: number; }
export interface RetentionRun { enabled: boolean; days: number; deleted: number; failed: number; bytesFreed: number; }
export interface OrphanLogFolder { folder: string; sizeBytes: number; }
export interface SessionLogsSweepPreview { folders: OrphanLogFolder[]; totalBytes: number; }
export interface SessionLogsSweepRun { deleted: number; failed: number; bytesFreed: number; }

/** Session cleanup (#476, FR-269): `null` means Never. Main owns the allowed values and `deleteListed` (FR-274). */
export interface SessionCleanupSettings { archiveAfterDays: number | null; deleteAfterDays: number | null; deleteListed: boolean; }
export const DEFAULT_SESSION_CLEANUP: Readonly<SessionCleanupSettings> = Object.freeze({ archiveAfterDays: 7, deleteAfterDays: null, deleteListed: false });

/** Refract never stores a GitHub access token. */
export interface ProfileCache {
  version: 1;
  accounts: Record<string, ProfileCacheEntry>;
}

export interface ProfileCacheEntry {
  displayName: string | null;
  avatarDataUrl: string | null;
  fetchedAt: string;
}

/** Relative to the Session's own worktree root. */
export type FileTreeEntryKind = 'file' | 'folder' | 'cannot-access';

export interface FileTreeNode {
  path: string;
  name: string;
  kind: FileTreeEntryKind;
  /** `undefined` means clean/untracked-and-not-shown, never "unknown". */
  gitStatus?: GitStatusMark;
}

export type GitStatusMark = 'modified' | 'added' | 'untracked' | 'deleted' | 'ignored' | 'renamed' | 'conflicted' | 'staged';

export type GitStatusMap = Record<string, GitStatusMark>;
export type { GitChangesGroupKind, GitChangesFileEntry, GitChangesHeader, GitChangesSnapshot } from './model-git-changes';
/** Replaced wholesale on every selection change. */
export type FilePreviewKind = 'text' | 'markdown' | 'image' | 'binary' | 'too-large' | 'deleted' | 'read-error' | 'invalid-utf8';

export interface FilePreview {
  path: string;
  kind: FilePreviewKind;
  size?: number;
  /** Hash of the raw bytes behind `content` (text and Markdown only); the editor returns it as `expectedHash` on save (#878). */
  hash?: string;
  content?: string;
  /** Detected by magic bytes, never by file extension. */
  base64?: string;
  mimeType?: string;
}
