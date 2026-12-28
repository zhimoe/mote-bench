// Package mote speaks to the Mote agent kernel over its local HTTP/SSE API.
package mote

import (
	"errors"
	"time"
)

// ErrResync is returned by the SSE reader when the server cannot replay from
// the requested cursor and the caller must reload the transcript snapshot.
var ErrResync = errors.New("session event cursor expired")

// ErrGoalUnsupported is returned when the active Mote runtime does not expose
// the HTTP autonomous goal endpoints.
var ErrGoalUnsupported = errors.New("当前 Mote 内核版本不支持目标模式，请升级运行时")

type Session struct {
	ID             string    `json:"id"`
	Title          string    `json:"title"`
	Workspace      string    `json:"workspace"`
	Provider       string    `json:"provider"`
	Model          string    `json:"model"`
	HeadEventID    string    `json:"head_event_id,omitempty"`
	ParentSession  string    `json:"parent_session,omitempty"`
	AgentProfile   string    `json:"agent_profile,omitempty"`
	PermissionMode string    `json:"permission_mode,omitempty"`
	CreatedAt      time.Time `json:"created_at"`
	UpdatedAt      time.Time `json:"updated_at"`
}

type ImageAttachment struct {
	Name     string `json:"name,omitempty"`
	MIMEType string `json:"mime_type"`
	Data     string `json:"data"`
	Path     string `json:"path,omitempty"`
}

type ToolCall struct {
	ID        string         `json:"id"`
	Name      string         `json:"name"`
	Arguments map[string]any `json:"arguments,omitempty"`
	RawArgs   string         `json:"raw_args,omitempty"`
}

type ToolResult struct {
	Images     []ImageAttachment `json:"images,omitempty"`
	Status     string            `json:"status,omitempty"`
	ExitCode   *int              `json:"exit_code,omitempty"`
	TimedOut   bool              `json:"timed_out,omitempty"`
	ToolCallID string            `json:"tool_call_id"`
	Name       string            `json:"name"`
	Content    string            `json:"content"`
	IsError    bool              `json:"is_error,omitempty"`
	Tainted    bool              `json:"tainted,omitempty"`
	SpillPath  string            `json:"spill_path,omitempty"`
	DurationMS int64             `json:"duration_ms,omitempty"`
}

type Message struct {
	ID         string            `json:"id"`
	ParentID   string            `json:"parent_id,omitempty"`
	SessionID  string            `json:"session_id"`
	Role       string            `json:"role"`
	Content    string            `json:"content,omitempty"`
	Thinking   string            `json:"thinking,omitempty"`
	Images     []ImageAttachment `json:"images,omitempty"`
	ToolCalls  []ToolCall        `json:"tool_calls,omitempty"`
	ToolResult *ToolResult       `json:"tool_result,omitempty"`
	Kind       string            `json:"kind,omitempty"`
	Metadata   map[string]any    `json:"metadata,omitempty"`
	CreatedAt  time.Time         `json:"created_at"`
}

type Usage struct {
	InputTokens      int     `json:"input_tokens,omitempty"`
	OutputTokens     int     `json:"output_tokens,omitempty"`
	CacheReadTokens  int     `json:"cache_read_tokens,omitempty"`
	CacheWriteTokens int     `json:"cache_write_tokens,omitempty"`
	ReasoningTokens  int     `json:"reasoning_tokens,omitempty"`
	CostUSD          float64 `json:"cost_usd,omitempty"`
}

type Event struct {
	Seq       int64          `json:"seq"`
	ID        string         `json:"id,omitempty"`
	SessionID string         `json:"session_id"`
	TurnID    string         `json:"turn_id,omitempty"`
	Timestamp time.Time      `json:"timestamp"`
	Type      string         `json:"type"`
	Payload   map[string]any `json:"payload,omitempty"`
}

type QueuedPrompt struct {
	ID        string            `json:"id"`
	SessionID string            `json:"session_id"`
	Kind      string            `json:"kind"`
	Text      string            `json:"text"`
	Images    []ImageAttachment `json:"images,omitempty"`
}

type TurnSummary struct {
	TurnID     string    `json:"turn_id"`
	StopReason string    `json:"stop_reason"`
	FinishedAt time.Time `json:"finished_at"`
	DurationMS int64     `json:"duration_ms"`
}

type TurnRun struct {
	TurnID     string    `json:"turn_id"`
	SessionID  string    `json:"session_id"`
	Status     string    `json:"status"`
	StopReason string    `json:"stop_reason,omitempty"`
	CreatedAt  time.Time `json:"created_at"`
	FinishedAt time.Time `json:"finished_at,omitempty"`
}

type SessionState struct {
	SessionID         string         `json:"session_id,omitempty"`
	Busy              bool           `json:"busy"`
	ActiveTurnID      string         `json:"active_turn_id,omitempty"`
	LastSeq           int64          `json:"last_seq"`
	Draft             string         `json:"draft,omitempty"`
	Provider          string         `json:"provider,omitempty"`
	Model             string         `json:"model,omitempty"`
	ThinkingLevel     string         `json:"thinking_level,omitempty"`
	Mode              string         `json:"mode,omitempty"`
	PendingQueueCount int            `json:"pending_queue_count,omitempty"`
	Steering          []QueuedPrompt `json:"steering,omitempty"`
	FollowUp          []QueuedPrompt `json:"followup,omitempty"`
	PendingApprovals  []Event        `json:"pending_approvals"`
	PendingAsks       []Event        `json:"pending_asks"`
	LastTurn          *TurnSummary   `json:"last_turn,omitempty"`
	LatestRun         *TurnRun       `json:"latest_run,omitempty"`
}

type History struct {
	Messages []Message `json:"messages"`
	LastSeq  int64     `json:"lastSeq"`
	Draft    string    `json:"draft"`
}

// WatchEvent is delivered to the frontend through the desktop event bridge.
type WatchEvent struct {
	Directory string        `json:"directory"`
	SessionID string        `json:"sessionId"`
	Kind      string        `json:"kind"` // event | resync | status
	Event     *Event        `json:"event,omitempty"`
	Status    string        `json:"status,omitempty"` // connecting | connected | reconnecting | error
	Message   string        `json:"message,omitempty"`
	State     *SessionState `json:"state,omitempty"`
}

type ModelRef struct {
	Provider string `json:"provider"`
	ID       string `json:"id"`
}

type PromptRequest struct {
	Text      string            `json:"text"`
	Images    []ImageAttachment `json:"images,omitempty"`
	QueueMode string            `json:"queueMode,omitempty"` // enqueue (default) | steer | followup
	Model     *ModelRef         `json:"model,omitempty"`
	Mode      string            `json:"mode,omitempty"`
	Effort    string            `json:"effort,omitempty"`
}

type PromptResult struct {
	TurnID    string `json:"turnId,omitempty"`
	SessionID string `json:"sessionId"`
}

type GoalRequest struct {
	Goal       string    `json:"goal"`
	Verify     string    `json:"verify,omitempty"`
	MaxCycles  int       `json:"max_cycles,omitzero"`
	MaxCostUSD float64   `json:"max_cost_usd,omitzero"`
	Model      *ModelRef `json:"model,omitempty"`
	Mode       string    `json:"mode,omitempty"`
	Effort     string    `json:"effort,omitempty"`
}

type GoalStartResult struct {
	RunID     string `json:"run_id"`
	GoalID    string `json:"goal_id"`
	SessionID string `json:"session_id,omitempty"`
}

type GoalState struct {
	ID                 string    `json:"id"`
	SessionID          string    `json:"session_id"`
	Goal               string    `json:"goal"`
	VerifyCommand      string    `json:"verify_command,omitempty"`
	Status             string    `json:"status"`
	Cycle              int       `json:"cycle"`
	MaxCycles          int       `json:"max_cycles"`
	MaxCostUSD         float64   `json:"max_cost_usd,omitzero"`
	TotalSteps         int       `json:"total_steps"`
	TotalToolCalls     int       `json:"total_tool_calls"`
	TotalCostUSD       float64   `json:"total_cost_usd"`
	Usage              Usage     `json:"usage"`
	BaseCommit         string    `json:"base_commit,omitempty"`
	ChangedFiles       []string  `json:"changed_files,omitempty"`
	LastExternalAction string    `json:"last_external_action,omitempty"`
	Milestones         []string  `json:"milestones,omitempty"`
	DeadEnds           []string  `json:"dead_ends,omitempty"`
	LastVerifyOK       bool      `json:"last_verify_ok"`
	LastVerifySummary  string    `json:"last_verify_summary,omitempty"`
	LastError          string    `json:"last_error,omitempty"`
	StartedAt          time.Time `json:"started_at"`
	UpdatedAt          time.Time `json:"updated_at"`
	FinishedAt         time.Time `json:"finished_at,omitzero"`
}

type GoalRecoveryReport struct {
	Goal             GoalState `json:"goal"`
	CurrentHead      string    `json:"current_head,omitempty"`
	HeadChanged      bool      `json:"head_changed,omitzero"`
	DirtyFiles       []string  `json:"dirty_files,omitempty"`
	RemainingCostUSD float64   `json:"remaining_cost_usd,omitzero"`
	RemainingCycles  int       `json:"remaining_cycles,omitzero"`
	CanResume        bool      `json:"can_resume"`
	Warnings         []string  `json:"warnings,omitempty"`
}

type PendingInteraction struct {
	ID              string         `json:"id"`
	Kind            string         `json:"kind"`
	Directory       string         `json:"directory,omitempty"`
	WorkspaceName   string         `json:"workspace_name,omitempty"`
	Workspace       string         `json:"workspace,omitempty"`
	SessionID       string         `json:"session_id"`
	ParentSessionID string         `json:"parent_session_id,omitempty"`
	SessionTitle    string         `json:"session_title,omitempty"`
	AgentProfile    string         `json:"agent_profile,omitempty"`
	TurnID          string         `json:"turn_id,omitempty"`
	ToolName        string         `json:"tool_name,omitempty"`
	RiskLevel       string         `json:"risk_level,omitempty"`
	Summary         string         `json:"summary,omitempty"`
	Reason          string         `json:"reason,omitempty"`
	Diff            string         `json:"diff,omitempty"`
	Args            map[string]any `json:"args,omitempty"`
	Question        string         `json:"question,omitempty"`
	Options         []string       `json:"options,omitempty"`
	Multiple        bool           `json:"multiple,omitzero"`
	AllowOther      bool           `json:"allow_other,omitzero"`
	Questions       []AskQuestion  `json:"questions,omitempty"`
	CreatedAt       time.Time      `json:"created_at"`
	ExpiresAt       time.Time      `json:"expires_at,omitzero"`
}

type QueueState struct {
	Revision int64          `json:"revision,omitempty"`
	Steering []QueuedPrompt `json:"steering"`
	FollowUp []QueuedPrompt `json:"followup"`
}

type CompactResult struct {
	HeadEventID string `json:"head_event_id"`
}

type RewindFilePreview struct {
	Path     string `json:"path"`
	Action   string `json:"action"`
	Conflict bool   `json:"conflict,omitempty"`
	Reason   string `json:"reason,omitempty"`
}

type RewindPreview struct {
	SessionID       string              `json:"session_id"`
	TargetMessageID string              `json:"target_message_id"`
	CanRewind       bool                `json:"can_rewind"`
	Reason          string              `json:"reason,omitempty"`
	Files           []RewindFilePreview `json:"files"`
	Note            string              `json:"note,omitempty"`
}

type RewindResult struct {
	RestoredFiles int `json:"restored_files"`
}

type FileDiff struct {
	SnapshotID string `json:"snapshot_id"`
	MessageID  string `json:"message_id"`
	Path       string `json:"path"`
	Status     string `json:"status"`
	Binary     bool   `json:"binary,omitempty"`
	Truncated  bool   `json:"truncated,omitempty"`
	Additions  int    `json:"additions,omitempty"`
	Deletions  int    `json:"deletions,omitempty"`
	Patch      string `json:"patch,omitempty"`
}

type SessionDiff struct {
	SessionID string     `json:"session_id"`
	Files     []FileDiff `json:"files"`
}

type UsageReport struct {
	Usage Usage `json:"usage"`
	Turns int   `json:"turns"`
}

type ToolTrace struct {
	CallID     string         `json:"call_id"`
	ToolName   string         `json:"tool_name"`
	RiskLevel  string         `json:"risk_level"`
	Args       map[string]any `json:"args,omitempty"`
	DurationMS int64          `json:"duration_ms"`
	Status     string         `json:"status"`
	Error      string         `json:"error,omitempty"`
	ExitCode   *int           `json:"exit_code,omitempty"`
}

type TurnTrace struct {
	TurnID     string      `json:"turn_id"`
	SessionID  string      `json:"session_id"`
	Provider   string      `json:"provider"`
	Model      string      `json:"model"`
	UserInput  string      `json:"user_input"`
	Steps      int         `json:"steps"`
	Usage      Usage       `json:"usage"`
	Tools      []ToolTrace `json:"tools,omitempty"`
	StopReason string      `json:"stop_reason"`
	Error      string      `json:"error,omitempty"`
	StartedAt  time.Time   `json:"started_at"`
	FinishedAt time.Time   `json:"finished_at"`
	DurationMS int64       `json:"duration_ms"`
}

type SearchHit struct {
	SessionID string    `json:"session_id"`
	MessageID string    `json:"message_id"`
	Snippet   string    `json:"snippet"`
	CreatedAt time.Time `json:"created_at"`
}

type SessionSearchHit struct {
	SessionID string    `json:"sessionId"`
	Title     string    `json:"title"`
	Snippet   string    `json:"snippet"`
	MessageID string    `json:"messageId,omitempty"`
	UpdatedAt time.Time `json:"updatedAt"`
}

type Artifact struct {
	ID        string    `json:"id"`
	SessionID string    `json:"session_id"`
	Name      string    `json:"name"`
	Path      string    `json:"path"`
	Kind      string    `json:"kind"`
	Size      int       `json:"size"`
	SHA256    string    `json:"sha256"`
	CreatedAt time.Time `json:"created_at"`
}

type AgentWorktreeInfo struct {
	Isolated            bool     `json:"isolated"`
	BaseCommit          string   `json:"base_commit,omitempty"`
	IncludesUncommitted bool     `json:"includes_uncommitted"`
	WorktreeAlive       bool     `json:"worktree_alive"`
	Running             bool     `json:"running"`
	CanFollowUp         bool     `json:"can_followup"`
	Merged              bool     `json:"merged,omitzero"`
	ChangedFiles        []string `json:"changed_files,omitempty"`
	Patch               string   `json:"patch,omitempty"`
	PatchTruncated      bool     `json:"patch_truncated,omitzero"`
	RecoveryNote        string   `json:"recovery_note,omitempty"`
}

type AgentReport struct {
	Session  Session            `json:"session"`
	Messages []Message          `json:"messages"`
	Worktree *AgentWorktreeInfo `json:"worktree,omitempty"`
}

// --- Capabilities, catalog, and diagnostics ---------------------------------

type Capabilities struct {
	ProtocolVersion  int            `json:"protocol_version"`
	Name             string         `json:"name"`
	Version          string         `json:"version"`
	Workspace        string         `json:"workspace"`
	TrustedWorkspace bool           `json:"trusted_workspace"`
	Provider         string         `json:"provider"`
	Model            string         `json:"model"`
	ThinkingLevel    string         `json:"thinking_level,omitempty"`
	ApprovalMode     string         `json:"approval_mode"`
	Sandbox          map[string]any `json:"sandbox"`
	Features         []string       `json:"features"`
	Limits           map[string]any `json:"limits"`
}

type Prices struct {
	Input      float64 `json:"input,omitempty"`
	Output     float64 `json:"output,omitempty"`
	CacheRead  float64 `json:"cache_read,omitempty"`
	CacheWrite float64 `json:"cache_write,omitempty"`
}

type ModelInfo struct {
	ID             string   `json:"id"`
	ContextWindow  int      `json:"context_window,omitempty"`
	ThinkingLevels []string `json:"thinking_levels,omitempty"`
	Prices         *Prices  `json:"prices_per_million,omitempty"`
}

type ProviderCatalogItem struct {
	ID           string      `json:"id"`
	DisplayName  string      `json:"display_name,omitempty"`
	Kind         string      `json:"kind"`
	BaseURL      string      `json:"base_url,omitempty"`
	Configured   bool        `json:"configured"`
	Keyless      bool        `json:"keyless,omitempty"`
	DefaultModel string      `json:"default_model,omitempty"`
	Models       []ModelInfo `json:"models"`
}

type ActiveModelInfo struct {
	Provider      string `json:"provider"`
	Model         string `json:"model"`
	ThinkingLevel string `json:"thinking_level,omitempty"`
}

type ModelsReport struct {
	Active    ActiveModelInfo       `json:"active"`
	Providers []ProviderCatalogItem `json:"providers"`
}

type MCPServerStatus struct {
	Name         string `json:"name"`
	Transport    string `json:"transport"`
	Connected    bool   `json:"connected"`
	ToolCount    int    `json:"tool_count"`
	OAuth        bool   `json:"oauth,omitempty"`
	AuthRequired bool   `json:"auth_required,omitempty"`
	Error        string `json:"error,omitempty"`
}

type PluginInfo struct {
	Name     string   `json:"name"`
	Path     string   `json:"path"`
	Tools    []string `json:"tools"`
	Hooks    []string `json:"hooks"`
	Commands []string `json:"commands"`
	Error    string   `json:"error,omitempty"`
}

type SkillInfo struct {
	Name        string `json:"name"`
	Description string `json:"description"`
	Path        string `json:"path"`
	Source      string `json:"source"`
}

type DoctorReport struct {
	Workspace        string            `json:"workspace"`
	TrustedWorkspace bool              `json:"trusted_workspace"`
	Provider         string            `json:"provider"`
	Model            string            `json:"model"`
	APIKeyConfigured bool              `json:"api_key_configured"`
	ApprovalMode     string            `json:"approval_mode"`
	Sandbox          map[string]any    `json:"sandbox"`
	BrowserAvailable bool              `json:"browser_available"`
	BrowserPath      string            `json:"browser_path,omitempty"`
	FileLimits       map[string]any    `json:"file_limits"`
	FilesEnabled     bool              `json:"files_enabled"`
	ActiveTools      int               `json:"active_tools"`
	DeferredTools    int               `json:"deferred_tools"`
	SkillsCount      int               `json:"skills_count"`
	Plugins          []PluginInfo      `json:"plugins,omitempty"`
	MCPServers       []MCPServerStatus `json:"mcp_servers,omitempty"`
}

type AuditEvent struct {
	ID          string         `json:"id"`
	Timestamp   time.Time      `json:"timestamp"`
	SessionID   string         `json:"session_id,omitempty"`
	TurnID      string         `json:"turn_id,omitempty"`
	Category    string         `json:"category"`
	Action      string         `json:"action"`
	Outcome     string         `json:"outcome"`
	RiskLevel   string         `json:"risk_level,omitempty"`
	Actor       string         `json:"actor,omitempty"`
	Target      string         `json:"target,omitempty"`
	Details     map[string]any `json:"details,omitempty"`
	SandboxMode string         `json:"sandbox_mode,omitempty"`
}

// ApprovalView and AskView are decoded from pending interaction events.
type ApprovalView struct {
	ApprovalID string         `json:"approval_id"`
	ToolName   string         `json:"tool_name"`
	RiskLevel  string         `json:"risk_level"`
	Summary    string         `json:"summary"`
	Reason     string         `json:"reason,omitempty"`
	Diff       string         `json:"diff,omitempty"`
	Args       map[string]any `json:"args,omitempty"`
}

type AskOption struct {
	Label       string `json:"label"`
	Description string `json:"description,omitempty"`
}

type AskQuestion struct {
	ID         string      `json:"id"`
	Header     string      `json:"header,omitempty"`
	Question   string      `json:"question"`
	Options    []AskOption `json:"options,omitempty"`
	Multiple   bool        `json:"multiple,omitempty"`
	AllowOther bool        `json:"allow_other,omitempty"`
}

type AskView struct {
	AskID      string        `json:"ask_id"`
	Question   string        `json:"question,omitempty"`
	Options    []string      `json:"options,omitempty"`
	Multiple   bool          `json:"multiple,omitempty"`
	AllowOther bool          `json:"allow_other,omitempty"`
	Questions  []AskQuestion `json:"questions,omitempty"`
}
