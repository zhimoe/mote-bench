// Shared data contracts mirrored from the Go desktop host (JSON over mygo IPC).

export type ThemeMode = "dark" | "light" | "system";
export type Accent = "red" | "blue" | "emerald" | "amber" | "rose";

export interface Folder {
  directory: string;
  name: string;
  trusted?: boolean;
  worktreeOf?: string;
  branch?: string;
}

export interface WorkspaceStatus {
  remotes: string[];
  git: boolean;
  branch: string;
  changes: number;
  trusted: boolean;
  projectConfig: boolean;
  projectFiles: string[];
  upstream?: string;
  ahead?: number;
  behind?: number;
}

export interface WorkspaceInfo extends Folder {
  status: WorkspaceStatus;
}

export interface Session {
  id: string;
  title: string;
  workspace: string;
  provider: string;
  model: string;
  head_event_id?: string;
  parent_session?: string;
  agent_profile?: string;
  permission_mode?: string;
  created_at: string;
  updated_at: string;
}

export interface ImageAttachment {
  name?: string;
  mime_type: string;
  data: string;
  path?: string;
}

export interface PickedAttachment {
  name: string;
  mimeType: string;
  size: number;
  path?: string;
  image?: boolean;
  data?: string;
}

/** File attachment reference attached to a user message (stored in the prompt
 *  as a small machine-readable manifest; the file itself lives in the workspace). */
export interface AttachmentMeta {
  name: string;
  mime: string;
  size: number;
  path: string;
  id?: string;
}

export interface ToolCall {
  id: string;
  name: string;
  arguments?: Record<string, unknown>;
  raw_args?: string;
}

export interface ToolResult {
  images?: ImageAttachment[];
  status?: string;
  exit_code?: number;
  timed_out?: boolean;
  tool_call_id: string;
  name: string;
  content: string;
  is_error?: boolean;
  tainted?: boolean;
  spill_path?: string;
  duration_ms?: number;
}

export interface Message {
  id: string;
  parent_id?: string;
  session_id: string;
  role: "system" | "user" | "assistant" | "tool" | string;
  content?: string;
  thinking?: string;
  images?: ImageAttachment[];
  tool_calls?: ToolCall[];
  tool_result?: ToolResult;
  kind?: string;
  metadata?: Record<string, unknown>;
  created_at: string;
}

export interface Usage {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_tokens?: number;
  cache_write_tokens?: number;
  reasoning_tokens?: number;
  cost_usd?: number;
}

export interface MoteEvent {
  seq: number;
  id?: string;
  session_id: string;
  turn_id?: string;
  timestamp: string;
  type: string;
  payload?: Record<string, any>;
}

export interface QueuedPrompt {
  id: string;
  session_id: string;
  kind: "steer" | "followup" | string;
  text: string;
  images?: ImageAttachment[];
}

export interface TurnSummary {
  turn_id: string;
  stop_reason: string;
  finished_at: string;
  duration_ms: number;
}

export interface TurnRun {
  turn_id: string;
  session_id: string;
  status: string;
  stop_reason?: string;
  created_at: string;
  finished_at?: string;
}

export interface SessionState {
  session_id?: string;
  busy: boolean;
  active_turn_id?: string;
  last_seq: number;
  draft?: string;
  provider?: string;
  model?: string;
  thinking_level?: string;
  mode?: string;
  pending_queue_count?: number;
  steering?: QueuedPrompt[];
  followup?: QueuedPrompt[];
  pending_approvals: MoteEvent[];
  pending_asks: MoteEvent[];
  last_turn?: TurnSummary;
  latest_run?: TurnRun;
}

export interface WatchEvent {
  directory: string;
  sessionId: string;
  kind: "event" | "resync" | "status";
  event?: MoteEvent;
  status?: "connecting" | "connected" | "reconnecting" | "error";
  message?: string;
}

export interface History {
  messages: Message[];
  lastSeq: number;
  draft: string;
}

export interface ModelRef {
  provider: string;
  id: string;
}

export interface PromptRequest {
  text: string;
  images?: ImageAttachment[];
  files?: PickedAttachment[];
  queueMode?: "enqueue" | "steer" | "followup" | string;
  model?: ModelRef | null;
  mode?: string;
  effort?: string;
}

export interface PromptResult {
  turnId?: string;
  sessionId: string;
}

export type GoalStatus =
  | "running"
  | "completed"
  | "blocked"
  | "cancelled"
  | "budget_exceeded"
  | "max_cycles"
  | "interrupted";

export interface GoalRequest {
  goal: string;
  verify?: string;
  max_cycles?: number;
  max_cost_usd?: number;
  model?: ModelRef | null;
  mode?: string;
  effort?: string;
}

export interface GoalStartResult {
  run_id: string;
  goal_id: string;
  session_id?: string;
}

export interface GoalState {
  id: string;
  session_id: string;
  goal: string;
  verify_command?: string;
  status: GoalStatus | string;
  cycle: number;
  max_cycles: number;
  max_cost_usd?: number;
  total_steps: number;
  total_tool_calls: number;
  total_cost_usd: number;
  usage?: Usage;
  base_commit?: string;
  changed_files?: string[];
  last_external_action?: string;
  milestones?: string[];
  dead_ends?: string[];
  last_verify_ok: boolean;
  last_verify_summary?: string;
  last_error?: string;
  started_at: string;
  updated_at: string;
  finished_at?: string;
}

export interface GoalRecoveryReport {
  goal: GoalState;
  current_head?: string;
  head_changed?: boolean;
  dirty_files?: string[];
  remaining_cost_usd?: number;
  remaining_cycles?: number;
  can_resume: boolean;
  warnings?: string[];
}

export interface PendingInteraction {
  id: string;
  kind: "approval" | "ask" | string;
  directory?: string;
  workspace_name?: string;
  workspace?: string;
  session_id: string;
  parent_session_id?: string;
  session_title?: string;
  agent_profile?: string;
  turn_id?: string;
  tool_name?: string;
  risk_level?: string;
  summary?: string;
  reason?: string;
  diff?: string;
  args?: Record<string, unknown>;
  question?: string;
  options?: string[];
  multiple?: boolean;
  allow_other?: boolean;
  questions?: AskQuestion[];
  created_at: string;
  expires_at?: string;
}

export interface QueueState {
  steering: QueuedPrompt[];
  followup: QueuedPrompt[];
}

export interface RewindFilePreview {
  path: string;
  action: "restore" | "delete" | "unchanged" | string;
  conflict?: boolean;
  reason?: string;
}

export interface RewindPreview {
  session_id: string;
  target_message_id: string;
  can_rewind: boolean;
  reason?: string;
  files: RewindFilePreview[];
  note?: string;
}

export interface RewindResult {
  restored_files: number;
}

export interface FileDiff {
  snapshot_id: string;
  message_id: string;
  path: string;
  status: string;
  binary?: boolean;
  truncated?: boolean;
  additions?: number;
  deletions?: number;
  patch?: string;
}

export interface SessionDiff {
  session_id: string;
  files: FileDiff[];
}

export interface UsageReport {
  usage: Usage;
  turns: number;
}

export interface ToolTrace {
  call_id: string;
  tool_name: string;
  risk_level: string;
  args?: Record<string, unknown>;
  duration_ms: number;
  status: string;
  error?: string;
  exit_code?: number;
}

export interface TurnTrace {
  turn_id: string;
  session_id: string;
  provider: string;
  model: string;
  user_input: string;
  steps: number;
  usage: Usage;
  tools?: ToolTrace[];
  stop_reason: string;
  error?: string;
  started_at: string;
  finished_at: string;
  duration_ms: number;
}

export interface SessionSearchHit {
  sessionId: string;
  title: string;
  snippet: string;
  messageId?: string;
  updatedAt: string;
}

export interface Artifact {
  id: string;
  session_id: string;
  name: string;
  path: string;
  kind: string;
  size: number;
  sha256: string;
  created_at: string;
}

export interface ArtifactPreview {
  name: string;
  text: string;
  binary: boolean;
  truncated: boolean;
  size: number;
  kind?: string;
  dataUrl?: string;
  sheets?: SheetPreview[];
}

export interface SheetPreview {
  name: string;
  rows: string[][];
  totalRows: number;
  totalCols: number;
  truncatedRows?: boolean;
  truncatedCols?: boolean;
}

export interface AgentWorktreeInfo {
  isolated: boolean;
  base_commit?: string;
  includes_uncommitted: boolean;
  worktree_alive: boolean;
  running: boolean;
  can_followup: boolean;
  merged?: boolean;
  changed_files?: string[];
  patch?: string;
  patch_truncated?: boolean;
  recovery_note?: string;
}

export interface AgentReport {
  session: Session;
  messages: Message[];
  worktree?: AgentWorktreeInfo | null;
}

export interface Capabilities {
  protocol_version: number;
  name: string;
  version: string;
  workspace: string;
  trusted_workspace: boolean;
  provider: string;
  model: string;
  thinking_level?: string;
  approval_mode: string;
  sandbox: Record<string, unknown>;
  features: string[];
  limits: Record<string, unknown>;
}

export interface Prices {
  input?: number;
  output?: number;
  cache_read?: number;
  cache_write?: number;
}

export interface ModelInfo {
  id: string;
  context_window?: number;
  thinking_levels?: string[];
  prices_per_million?: Prices;
}

export interface ProviderCatalogItem {
  id: string;
  display_name?: string;
  kind: string;
  base_url?: string;
  configured: boolean;
  keyless?: boolean;
  default_model?: string;
  models: ModelInfo[];
}

export interface ModelsReport {
  active: { provider: string; model: string; thinking_level?: string };
  providers: ProviderCatalogItem[];
}

export interface MCPServerStatus {
  name: string;
  transport: string;
  connected: boolean;
  tool_count: number;
  oauth?: boolean;
  auth_required?: boolean;
  error?: string;
}

export interface PluginInfo {
  name: string;
  path: string;
  tools: string[];
  hooks: string[];
  commands: string[];
  error?: string;
}

export interface SkillInfo {
  name: string;
  description: string;
  path: string;
  source: string;
}

export interface DoctorReport {
  workspace: string;
  trusted_workspace: boolean;
  provider: string;
  model: string;
  api_key_configured: boolean;
  approval_mode: string;
  sandbox: { os?: string; backend?: string; available?: boolean; mode?: string; warning?: string };
  browser_available: boolean;
  browser_path?: string;
  files_enabled: boolean;
  active_tools: number;
  deferred_tools: number;
  skills_count: number;
  plugins?: PluginInfo[];
  mcp_servers?: MCPServerStatus[];
}

export interface MoteState {
  available: boolean;
  version?: string;
  source?: string;
  path?: string;
  runtimeDir?: string;
  bundledVersion?: string;
  archive: boolean;
  error?: string;
  configDir: string;
  configPath: string;
  credentialsPath: string;
  dataDir: string;
  sessionDb: string;
  skillsDir: string;
  chrome?: string;
  language: string;
  platform: string;
  activeWorkspaces: string[];
  serverRunning: boolean;
  serverError?: string;
  capabilities?: Capabilities;
  doctor?: DoctorReport;
}

export interface BuiltinProvider {
  id: string;
  displayName: string;
  defaultUrl: string;
  defaultModel: string;
  models: string[];
  envVar: string;
  contextWindow: number;
}

export interface ProviderView {
  id: string;
  displayName: string;
  kind: string;
  baseURL: string;
  model: string;
  apiKeyEnv: string;
  reasoningEffort: string;
  hasKey: boolean;
  keyless: boolean;
  configured: boolean;
  isDefault: boolean;
  builtin: boolean;
  custom: boolean;
  maxTokens: number;
  contextWindow: number;
  thinkingBudget: number;
  prices?: Prices;
  models: string[];
  defaultModel: string;
  credentialSet: boolean;
}

export interface ProvidersState {
  providers: ProviderView[];
  default: string;
  configDir: string;
  configPath: string;
  credentialsPath: string;
  dataDir: string;
  sessionDb: string;
  builtins: BuiltinProvider[];
}

export interface ProviderInput {
  id: string;
  kind?: string;
  baseURL?: string;
  model?: string;
  apiKey?: string;
  apiKeyEnv?: string;
  reasoningEffort?: string;
  maxTokens?: number;
  contextWindow?: number;
  thinkingBudget?: number;
  prices?: Prices;
  requiresAPIKey?: boolean;
  remove?: boolean;
  makeDefault?: boolean;
}

export interface ProviderTestResult {
  ok: boolean;
  status: number;
  message: string;
  endpoint: string;
  latencyMs: number;
  model: string;
}

export interface RuntimeSettings {
  defaultProvider: string;
  permissionsMode: "auto" | "plan" | "yolo" | string;
  allow: string[];
  ask: string[];
  deny: string[];
  protectedPaths: string[];
  allowPrivateNet: boolean;
  sandboxMode: "off" | "read-only" | "workspace-write" | string;
  sandboxRequire: boolean;
  sandboxNoNetwork: boolean;
  writeRoots: string[];
  maxTurns: number;
  turnTimeoutSec: number;
  maxCostUsd: number;
  compactThreshold: number;
  maxParallelAgents: number;
  maxSubagentDepth: number;
  maxParallelTools: number;
  showThoughts: boolean;
  webFetchEnabled: boolean;
  webSearchProvider: string;
  webBrowserEnabled: boolean;
  webBrowserMaxSessions: number;
  webBrowserBinary: string;
  webBrowserHeaded: boolean;
  webBrowserPersistProfile: boolean;
  webBrowserProfileDir: string;
  webBrowserAutoConnect?: boolean;
  webBrowserCdp?: string;
  pluginsEnabled: boolean;
}

export interface MCPServer {
  name: string;
  enabled: boolean;
  transport: string;
  command: string;
  args: string[];
  url: string;
  requireConfirmation: boolean;
  deferred: boolean;
  required: boolean;
  timeoutSec: number;
  oauth?: boolean;
  oauthScopes?: string[];
}

export interface MCPServerView extends MCPServer {
  connected: boolean;
  toolCount: number;
  statusError?: string;
  inRuntime: boolean;
  authRequired?: boolean;
}

export interface MCPState {
  servers: MCPServerView[];
  runtimeOk: boolean;
  runtimeError?: string;
  configPath: string;
}

export interface SkillRecord {
  name: string;
  description: string;
  dir: string;
  path: string;
  source: string;
  scope: string;
  editable: boolean;
  loaded: boolean;
  enabled: boolean;
  content: string;
}

export interface ExternalSkillItem {
  dir: string;
  name: string;
  description: string;
  path: string;
  exists: boolean;
  conflictName?: string;
}

export interface ImportSkillsResult {
  imported: string[];
  skipped: string[];
  errors: string[];
}

export interface SkillsLibrary {
  skills: SkillRecord[];
  userDir: string;
  workspaceDir: string;
  workspaceTrusted: boolean;
  runtimeError?: string;
}

export interface RuleFile {
  name: string;
  path: string;
  exists: boolean;
  size: number;
  content: string;
}

export interface RulesState {
  globalPath: string;
  globalContent: string;
  globalConfigured: boolean;
  useCustomFile: boolean;
  workspaceDir: string;
  workspaceTrusted: boolean;
  workspaceFiles: RuleFile[];
  maxProjectBytes: number;
}

export interface CustomCommandView {
  name: string;
  description: string;
  content: string;
  path: string;
  scope?: string;
  editable?: boolean;
}

export interface Memory {
  id: string;
  text: string;
  category?: string;
  importance?: number;
  enabled: boolean;
  source?: string;
  createdAt?: number;
  updatedAt?: number;
}

export interface BrowserStatus {
  chrome: string;
  configuredBin: string;
  resolvedBin?: string;
  binaryAvailable: boolean;
  enabled: boolean;
  headed: boolean;
  persistProfile: boolean;
  autoConnect?: boolean;
  cdp?: string;
  profileDir: string;
  profileExists: boolean;
  profileSizeBytes: number;
}

export interface HealthCheckItem {
  id: string;
  title: string;
  status: "ok" | "warn" | "error";
  detail: string;
  fixAction?: string;
  fixLabel?: string;
}

export interface HealthReport {
  checkedAt: number;
  okCount: number;
  warnCount: number;
  errCount: number;
  items: HealthCheckItem[];
}

export interface Diagnostics {
  os: string;
  git: string;
  mote: string;
  moteSource: string;
  moteError?: string;
  provider: string;
  model: string;
  apiKeyConfigured: boolean;
  approvalMode: string;
  sandboxMode: string;
  sandboxAvailable: boolean;
  activeTools: number;
  deferredTools: number;
  skills: number;
  plugins: number;
  mcpServers: number;
  models: number;
  chrome: boolean;
  workspace?: string;
  workspaceTrusted: boolean;
  configPath: string;
  configDir: string;
  dataDir: string;
  bundledRuntime: boolean;
  bundledVersion?: string;
  updates: boolean;
  serverError?: string;
  activeWorkspaces: number;
}

export interface TerminalSessionInfo {
  id: string;
  title: string;
  dir: string;
}

export interface TerminalDataEvent {
  id: string;
  data: string; // base64
}

export interface TerminalExitEvent {
  id: string;
  code: number;
}

export interface Entry {
  name: string;
  path: string;
  directory: boolean;
}

export interface Preview {
  text: string;
  rows: string[][] | null;
  sheets?: SheetPreview[];
  binary: boolean;
  partial: boolean;
  revision: string;
}

export interface Diff {
  file: string;
  status: string;
  additions: number;
  deletions: number;
  patch: string;
  untracked?: boolean;
}

export interface ChangeSet {
  git: boolean;
  branch: string;
  changes: Diff[] | null;
  sessionChanges: FileDiff[] | null;
}

export interface ChangeSummary {
  git: boolean;
  changes: number;
  sessionChanges: number;
}


export interface Hunk {
  revision: string;
  patch: string;
}

export interface Revision {
  hash: string;
  subject: string;
  author: string;
  date: string;
}

export interface Repository {
  current: string;
  head: string;
  branches: string[] | null;
  remotes: string[] | null;
  history: Revision[] | null;
  upstream?: string;
  ahead?: number;
  behind?: number;
}

export interface RangeChanges {
  base: string;
  changes: Diff[];
}

export interface PRCheck {
  name: string;
  status: string;
  conclusion?: string;
  url?: string;
}

export interface PRStatus {
  available: boolean;
  number?: number;
  state?: string;
  title?: string;
  url?: string;
  mergeStateStatus?: string;
  checks: PRCheck[];
  error?: string;
}

export interface ScheduleModel {
  provider: string;
  id: string;
  variant?: string;
}

export interface RunRecord {
  startedAt: number;
  durationMs?: number;
  status: string;
  error?: string;
  sessionId?: string;
}

export interface Schedule {
  id: string;
  name: string;
  directory: string;
  prompt: string;
  cron: string;
  model?: ScheduleModel;
  skill?: string;
  enabled: boolean;
  reuseSession?: boolean;
  sessionId?: string;
  lastRunAt?: number;
  lastStatus?: string;
  lastError?: string;
  lastSessionId?: string;
  nextRunAt?: number;
  createdAt?: number;
  history?: RunRecord[];
}

export interface SearchMatch {
  path: string;
  line?: number;
  text: string;
  kind: "name" | "content" | string;
}

export interface AuditEvent {
  id: string;
  timestamp: string;
  session_id?: string;
  turn_id?: string;
  category: string;
  action: string;
  outcome: string;
  risk_level?: string;
  actor?: string;
  target?: string;
  details?: Record<string, unknown>;
  sandbox_mode?: string;
}

export interface Checkpoint {
  id: string;
  sha?: string;
  ref?: string;
  at: number;
  prompt?: string;
}

export interface CheckpointPreview {
  revision: string;
  patch: string;
  partial: boolean;
}

export interface PlanItem {
  id: string;
  title: string;
  status: "pending" | "in_progress" | "completed" | "failed" | "skipped" | string;
}

export interface ScheduleEventPayload extends Array<Schedule> {}

export interface OpenTab {
  key: string;          // session id, or "draft:<uuid>" before the first message
  directory: string;
  sessionId: string;    // "" for drafts
  draft: boolean;
  title?: string;
  meta?: Session;
  lastActivatedAt?: number;
}

export interface AskOption {
  label: string;
  description?: string;
}

export interface AskQuestion {
  id: string;
  header?: string;
  question: string;
  options?: AskOption[];
  multiple?: boolean;
  allow_other?: boolean;
}
