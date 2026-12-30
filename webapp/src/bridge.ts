import type * as T from "./types";

declare global {
  interface Window {
    mygo?: {
      call(method: string, ...args: unknown[]): Promise<any>;
      on(event: string, handler: (payload: any) => void): void;
    };
  }
}

export const isDesktop = typeof window !== "undefined" && Boolean(window.mygo);

let mockModule: Promise<typeof import("./mock")> | null = null;
function mock() {
  if (!mockModule) mockModule = import("./mock");
  return mockModule;
}

/** Call a Go Desktop method. Falls back to the in-browser demo host outside MyGo. */
export async function call<K extends keyof DesktopApi>(
  method: K,
  ...args: DesktopApi[K] extends (...a: infer A) => any ? A : never
): Promise<DesktopApi[K] extends (...a: any) => Promise<infer R> ? R : never> {
  if (window.mygo) {
    return window.mygo.call("Desktop." + String(method), ...args);
  }
  const m = await mock();
  return (m.mockCall as any)(String(method), ...args);
}

const listeners = new Map<string, Set<(payload: any) => void>>();
const registeredNativeEvents = new Set<string>();
const registeredMockEvents = new Set<string>();

function dispatchEvent(event: string, payload: any) {
  const set = listeners.get(event);
  if (!set) return;
  for (const fn of Array.from(set)) {
    try {
      fn(payload);
    } catch (err) {
      console.error(`[bridge] listener error on ${event}:`, err);
    }
  }
}

export function on(event: string, handler: (payload: any) => void): () => void {
  let set = listeners.get(event);
  if (!set) {
    set = new Set();
    listeners.set(event, set);
  }
  set.add(handler);
  if (window.mygo) {
    if (!registeredNativeEvents.has(event)) {
      registeredNativeEvents.add(event);
      window.mygo.on(event, (payload: any) => dispatchEvent(event, payload));
    }
  } else if (!registeredMockEvents.has(event)) {
    registeredMockEvents.add(event);
    void mock().then((m) => m.mockOn(event, (payload: any) => dispatchEvent(event, payload)));
  }
  return () => {
    listeners.get(event)?.delete(handler);
  };
}

/** Typed surface of Desktop methods exposed to the UI. */
export interface DesktopApi {
  // workspaces
  Workspaces(): Promise<T.Folder[]>;
  WorkspaceInfos(): Promise<T.WorkspaceInfo[]>;
  PickWorkspace(): Promise<T.Folder | null>;
  RenameWorkspace(dir: string, name: string): Promise<void>;
  RemoveWorkspace(dir: string): Promise<void>;
  WorkspaceStatus(dir: string): Promise<T.WorkspaceStatus>;
  SetWorkspaceTrust(dir: string, trusted: boolean): Promise<void>;
  NewWorktreeTask(dir: string, name: string): Promise<T.Folder>;
  NewWorktreeWithBase(dir: string, name: string, base: string): Promise<T.Folder>;
  RemoveWorktree(dir: string): Promise<void>;

  // runtime
  MoteStatus(dir: string): Promise<T.MoteState>;
  Diagnostics(dir: string): Promise<T.Diagnostics>;
  RunHealthCheck(dir: string, testModel: boolean): Promise<T.HealthReport>;
  FixHealthIssue(action: string): Promise<string>;
  ExportDiagnostics(dir: string): Promise<string>;
  InstallMote(): Promise<T.MoteState>;
  RefreshMote(): Promise<T.MoteState>;
  ChooseMote(reset: boolean): Promise<void>;
  Relaunch(): Promise<void>;
  Platform(): Promise<string>;
  Version(): Promise<string>;
  OpenLink(url: string): Promise<void>;
  OpenPath(path: string): Promise<void>;
  RevealMoteConfig(): Promise<void>;

  // sessions
  Sessions(dir: string, search: string): Promise<T.Session[]>;
  SearchSessions(dir: string, query: string): Promise<T.SessionSearchHit[]>;
  Create(dir: string, title: string): Promise<T.Session>;
  Rename(dir: string, id: string, title: string): Promise<void>;
  Delete(dir: string, id: string): Promise<void>;
  History(dir: string, id: string): Promise<T.History>;
  SessionState(dir: string, id: string): Promise<T.SessionState>;
  WatchSession(dir: string, id: string, lastSeq: number): Promise<void>;
  UnwatchSession(dir: string, id: string): Promise<void>;
  Prompt(dir: string, id: string, req: T.PromptRequest): Promise<T.PromptResult>;
  StartGoal(dir: string, id: string, req: T.GoalRequest): Promise<T.GoalStartResult>;
  GoalStatus(dir: string, id: string): Promise<T.GoalState | null>;
  GoalRecovery(dir: string, id: string): Promise<T.GoalRecoveryReport | null>;
  StopGoal(dir: string, id: string): Promise<boolean>;
  PendingInteractions(): Promise<T.PendingInteraction[]>;
  Steer(dir: string, id: string, text: string): Promise<void>;
  FollowUp(dir: string, id: string, text: string): Promise<void>;
  Cancel(dir: string, id: string): Promise<void>;
  Queue(dir: string, id: string): Promise<T.QueueState>;
  RemoveQueueItem(dir: string, id: string, itemId: string): Promise<boolean>;
  ClearQueue(dir: string, id: string): Promise<void>;
  AnswerApproval(dir: string, id: string, approvalId: string, approved: boolean, always: boolean): Promise<void>;
  AnswerAsk(dir: string, id: string, askId: string, answer: string): Promise<void>;
  ModelsCatalog(dir: string, sessionId: string): Promise<T.ModelsReport>;
  SetModel(dir: string, session: string, provider: string, model: string): Promise<T.ModelRef>;
  SetMode(dir: string, session: string, mode: string): Promise<string>;
  SetEffort(dir: string, session: string, level: string): Promise<string>;
  Compact(dir: string, id: string): Promise<{ head_event_id: string }>;
  Fork(dir: string, id: string, messageId: string, title: string): Promise<T.Session>;
  Clone(dir: string, id: string): Promise<T.Session>;
  RewindPreview(dir: string, id: string, messageId: string): Promise<T.RewindPreview>;
  Rewind(dir: string, id: string, messageId: string): Promise<T.RewindResult>;
  ExportSession(dir: string, id: string, format: string): Promise<string>;
  SessionUsage(dir: string, id: string): Promise<T.UsageReport>;
  Traces(dir: string, id: string): Promise<T.TurnTrace[]>;
  RuntimeAudit(dir: string, id: string, limit: number): Promise<T.AuditEvent[]>;
  Agents(dir: string, id: string): Promise<T.Session[]>;
  AgentReport(dir: string, id: string, agentId: string): Promise<T.AgentReport>;
  AgentPatch(dir: string, id: string, agentId: string): Promise<T.AgentWorktreeInfo | null>;
  SteerAgent(dir: string, id: string, agentId: string, text: string): Promise<void>;
  StopAgent(dir: string, id: string, agentId: string): Promise<boolean>;

  // artifacts & images
  Artifacts(dir: string, id: string): Promise<T.Artifact[]>;
  PickUpload(dir: string, id: string): Promise<T.Artifact>;
  UploadFile(dir: string, id: string, name: string, dataBase64: string): Promise<T.Artifact>;
  UploadAttachment(dir: string, id: string, path: string): Promise<T.Artifact>;
  WorkspaceAttachment(dir: string, path: string): Promise<T.PickedAttachment>;
  WorkspaceAttachmentPreview(dir: string, path: string): Promise<T.ArtifactPreview>;
  ArtifactPreview(dir: string, id: string, artifactId: string): Promise<T.ArtifactPreview>;
  SaveArtifact(dir: string, id: string, artifactId: string, name: string): Promise<string>;
  OpenArtifact(dir: string, id: string, artifactId: string, name: string): Promise<string>;
  RevealArtifact(dir: string, id: string, artifactId: string, name: string): Promise<string>;
  PickImages(dir: string): Promise<T.ImageAttachment[]>;
  FileToImageAttachment(path: string): Promise<T.ImageAttachment>;
  PickAttachments(dir: string): Promise<T.PickedAttachment[]>;
  FileToAttachment(path: string): Promise<T.PickedAttachment>;

  // providers & settings
  Providers(): Promise<T.ProvidersState>;
  SaveProvider(input: T.ProviderInput): Promise<T.ProvidersState>;
  SetDefaultProvider(id: string): Promise<T.ProvidersState>;
  TestProvider(input: T.ProviderInput): Promise<T.ProviderTestResult>;
  ReadSettings(): Promise<T.RuntimeSettings>;
  SaveSettings(settings: T.RuntimeSettings): Promise<T.RuntimeSettings>;
  RawConfig(): Promise<string>;
  SaveRawConfig(text: string): Promise<string>;

  // MCP, skills, rules, commands
  MCPState(dir: string): Promise<T.MCPState>;
  SaveMCPServer(srv: T.MCPServer): Promise<void>;
  DeleteMCPServer(name: string): Promise<void>;
  MCPRefresh(dir: string): Promise<void>;
  MCPLogin(dir: string, name: string): Promise<string>;
  MCPLogout(dir: string, name: string): Promise<string>;
  SkillsLibrary(dir: string): Promise<T.SkillsLibrary>;
  SaveSkill(dir: string, scope: string, name: string, description: string, body: string): Promise<T.SkillRecord>;
  DeleteSkill(dir: string, scope: string, folderName: string): Promise<void>;
  SetSkillEnabled(dir: string, name: string, enabled: boolean): Promise<T.SkillsLibrary>;
  ScanClaudeSkills(): Promise<T.ExternalSkillItem[]>;
  ImportClaudeSkills(dir: string, folders: string[], overwrite: boolean): Promise<T.ImportSkillsResult>;
  RulesState(dir: string): Promise<T.RulesState>;
  SaveGlobalRules(text: string): Promise<void>;
  SaveWorkspaceRule(dir: string, name: string, text: string): Promise<void>;
  DeleteWorkspaceRule(dir: string, name: string): Promise<void>;
  CustomCommands(dir: string): Promise<T.CustomCommandView[]>;
  SaveCustomCommand(dir: string, scope: string, name: string, description: string, body: string): Promise<T.CustomCommandView>;
  DeleteCustomCommand(dir: string, scope: string, name: string): Promise<void>;
  Memories(): Promise<T.Memory[]>;
  SaveMemory(mem: T.Memory): Promise<T.Memory>;
  DeleteMemory(id: string): Promise<void>;
  ProjectMemories(dir: string): Promise<T.Memory[]>;
  SaveProjectMemory(dir: string, mem: T.Memory): Promise<T.Memory>;
  DeleteProjectMemory(dir: string, id: string): Promise<void>;
  SaveTextFile(defaultName: string, content: string): Promise<string>;

  // files, git, terminal, schedules, checkpoints, browser, audit
  Files(dir: string, path: string): Promise<T.Entry[]>;
  Preview(dir: string, path: string): Promise<T.Preview>;
  SaveFile(dir: string, path: string, revision: string, text: string, rows?: string[][] | null): Promise<void>;
  CreateFile(dir: string, path: string, text: string): Promise<void>;
  DeleteFile(dir: string, path: string): Promise<void>;
  RenameFile(dir: string, oldPath: string, newPath: string): Promise<void>;
  SearchFiles(dir: string, query: string, limit: number): Promise<T.SearchMatch[]>;
  ListFiles(dir: string): Promise<string[]>;
  Reveal(dir: string, path: string): Promise<void>;
  Changes(dir: string, id: string): Promise<T.ChangeSet>;
  ChangesSummary(dir: string, id: string): Promise<T.ChangeSummary>;
  SessionDiff(dir: string, id: string, messageId: string): Promise<T.SessionDiff>;
  Hunks(dir: string, file: string): Promise<T.Hunk[]>;
  ApplyHunk(dir: string, file: string, rev: string, index: number, revert: boolean): Promise<void>;
  StageFile(dir: string, file: string): Promise<void>;
  UnstageFile(dir: string, file: string): Promise<void>;
  RevertFile(dir: string, file: string, untracked: boolean): Promise<void>;
  Commit(dir: string, message: string): Promise<string>;
  CommitStaged(dir: string, message: string): Promise<string>;
  CreatePR(dir: string, title: string, body: string): Promise<string>;
  GitFetch(dir: string): Promise<string>;
  GitPull(dir: string): Promise<string>;
  GitPush(dir: string): Promise<string>;
  GitBranchChanges(dir: string): Promise<T.RangeChanges>;
  GitPRStatus(dir: string): Promise<T.PRStatus>;
  GitHistory(dir: string): Promise<T.Repository>;
  CompareGit(dir: string, base: string, head: string): Promise<string>;
  SwitchBranch(dir: string, name: string, head: string, create: boolean): Promise<void>;
  TerminalOpen(dir: string, cols: number, rows: number): Promise<T.TerminalSessionInfo>;
  TerminalWrite(id: string, data: string): Promise<void>;
  TerminalResize(id: string, cols: number, rows: number): Promise<void>;
  TerminalClose(id: string): Promise<void>;
  Schedules(): Promise<T.Schedule[]>;
  SaveSchedule(task: Partial<T.Schedule>): Promise<T.Schedule>;
  DeleteSchedule(id: string): Promise<void>;
  RunScheduleNow(id: string): Promise<void>;
  ValidateCron(expr: string): Promise<number>;
  OpenAtLogin(): Promise<boolean>;
  SetOpenAtLogin(enabled: boolean): Promise<void>;
  Checkpoints(dir: string, session: string): Promise<T.Checkpoint[]>;
  PreviewCheckpoint(dir: string, session: string, id: string): Promise<T.CheckpointPreview>;
  RestoreCheckpoint(dir: string, session: string, id: string, revision: string): Promise<void>;
  SaveCheckpoint(dir: string, session: string, label: string): Promise<void>;
  BrowserPreview(target: string): Promise<{ pages?: {targetId: string; title: string}[]; jpeg?: string }>;
  BrowserStatus(): Promise<T.BrowserStatus>;
  LaunchBrowserForLogin(url: string): Promise<void>;
  ClearBrowserProfile(confirmedPath: string): Promise<void>;
  SetNativeTheme(theme: string): Promise<void>;
  Language(): Promise<string>;
  SetLanguage(language: string): Promise<void>;
  MotePath(): Promise<string>;
  AuditLog(q: Record<string, unknown>): Promise<unknown>;
  ExportAudit(q: Record<string, unknown>, format: string): Promise<string>;
  Notify(title: string, body: string, directory: string, session: string): Promise<void>;
  Badge(count: number): Promise<void>;
  TakePendingNotification(): Promise<{ directory: string; session: string } | null>;
}
