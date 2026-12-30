/* In-browser demo host used only when window.mygo is unavailable (vite dev / preview). */
import type * as T from "./types";

type Handler = (...args: any[]) => any;
const listeners = new Map<string, Array<(p: any) => void>>();
const mockGoals: Record<string, T.GoalState> = {};
const now = Date.now();
const iso = (offsetMs: number) => new Date(now + offsetMs).toISOString();

function emit(event: string, payload: any) {
  for (const h of listeners.get(event) || []) {
    try {
      h(payload);
    } catch {
      /* ignore demo handler errors */
    }
  }
}

export function mockOn(event: string, handler: (p: any) => void) {
  const list = listeners.get(event) || [];
  list.push(handler);
  listeners.set(event, list);
}

const DIR = "/Users/demo/Projects/aurora";
const DIR2 = "/Users/demo/Projects/atlas-api";

/* --------------------------------- files --------------------------------- */

const files: Record<string, string> = {
  "README.md": `# Aurora\n\nA collaborative analytics workbench.\n\n## Development\n\n\`\`\`sh\npnpm install\npnpm dev\n\`\`\`\n`,
  "package.json": `{\n  "name": "aurora",\n  "private": true,\n  "scripts": {\n    "dev": "vite",\n    "build": "tsc -b && vite build",\n    "test": "vitest run"\n  },\n  "dependencies": {\n    "react": "^19.0.0",\n    "react-dom": "^19.0.0"\n  }\n}\n`,
  "AGENTS.md": `# Repository Guidelines\n\n- Use pnpm, never npm.\n- Components live under \`src/components\` in PascalCase files.\n- Every hook must have a colocated test in \`tests/\`.\n- Run \`pnpm test\` and \`pnpm typecheck\` before finishing.\n`,
  ".mote/config.json": `{\n  "permissions": { "mode": "auto" },\n  "mcp_servers": {\n    "filesystem": { "enabled": true }\n  }\n}\n`,
  "src/App.tsx": `import { useState } from "react";\nimport { Composer } from "./components/Composer";\nimport { Sidebar } from "./components/Sidebar";\n\nexport function App() {\n  const [query, setQuery] = useState("");\n  return (\n    <main className="app">\n      <Sidebar query={query} onQuery={setQuery} />\n      <Composer />\n    </main>\n  );\n}\n`,
  "src/main.tsx": `import { createRoot } from "react-dom/client";\nimport { App } from "./App";\n\ncreateRoot(document.getElementById("root")!).render(<App />);\n`,
  "src/lib/fuzzy.ts": `export interface Match {\n  score: number;\n  positions: number[];\n}\n\n/** Score a query against a candidate using subsequence matching. */\nexport function fuzzyMatch(query: string, candidate: string): Match | null {\n  const q = query.toLowerCase();\n  const c = candidate.toLowerCase();\n  let qi = 0;\n  let score = 0;\n  const positions: number[] = [];\n  for (let i = 0; i < c.length && qi < q.length; i++) {\n    if (c[i] === q[qi]) {\n      positions.push(i);\n      score += i === 0 || c[i - 1] === "/" || c[i - 1] === " " ? 3 : 1;\n      qi++;\n    }\n  }\n  return qi === q.length ? { score, positions } : null;\n}\n`,
  "src/components/CommandPalette.tsx": `import { useEffect, useMemo, useState } from "react";\nimport { fuzzyMatch } from "../lib/fuzzy";\n\nexport interface Command {\n  id: string;\n  title: string;\n  run: () => void;\n}\n\nexport function CommandPalette({ open, commands, onClose }: { open: boolean; commands: Command[]; onClose: () => void }) {\n  const [query, setQuery] = useState("");\n  const results = useMemo(() => {\n    if (!query.trim()) return commands;\n    return commands\n      .map((command) => ({ command, match: fuzzyMatch(query, command.title) }))\n      .filter((x): x is { command: Command; match: NonNullable<typeof x.match> } => x.match !== null)\n      .sort((a, b) => b.match.score - a.match.score)\n      .map((x) => x.command);\n  }, [commands, query]);\n\n  useEffect(() => {\n    if (open) setQuery("");\n  }, [open]);\n\n  if (!open) return null;\n  return (\n    <div className="palette" role="dialog">\n      <input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} />\n      {results.map((command) => (\n        <button key={command.id} onClick={() => { command.run(); onClose(); }}>\n          {command.title}\n        </button>\n      ))}\n    </div>\n  );\n}\n`,
  "src/components/Composer.tsx": `import { useState } from "react";\n\nexport function Composer() {\n  const [text, setText] = useState("");\n  return (\n    <form className="composer" onSubmit={(event) => event.preventDefault()}>\n      <textarea value={text} onChange={(event) => setText(event.target.value)} />\n      <button type="submit">Send</button>\n    </form>\n  );\n}\n`,
  "src/components/Sidebar.tsx": `export function Sidebar({ query, onQuery }: { query: string; onQuery: (value: string) => void }) {\n  return (\n    <aside className="sidebar">\n      <input value={query} onChange={(event) => onQuery(event.target.value)} placeholder="Search" />\n    </aside>\n  );\n}\n`,
  "src/styles/app.css": `:root {\n  color-scheme: dark;\n  --bg: #0b0e16;\n  --accent: #8b7cff;\n}\n\n.app {\n  display: grid;\n  grid-template-columns: 280px 1fr;\n  min-height: 100vh;\n}\n`,
  "tests/palette.test.ts": `import { describe, expect, it } from "vitest";\nimport { fuzzyMatch } from "../src/lib/fuzzy";\n\ndescribe("fuzzyMatch", () => {\n  it("matches subsequences and rewards word boundaries", () => {\n    const result = fuzzyMatch("cp", "CommandPalette");\n    expect(result).not.toBeNull();\n    expect(result!.positions).toEqual([0, 7]);\n  });\n\n  it("returns null when characters are missing", () => {\n    expect(fuzzyMatch("xyz", "CommandPalette")).toBeNull();\n  });\n});\n`,
  "tests/auth.test.ts": `import { describe, expect, it } from "vitest";\n\ndescribe("refreshSession", () => {\n  it("coalesces concurrent refreshes", async () => {\n    expect(true).toBe(true);\n  });\n});\n`,
};

const dirEntries: Record<string, T.Entry[]> = {
  ".": [
    { name: ".mote", path: ".mote", directory: true },
    { name: "src", path: "src", directory: true },
    { name: "tests", path: "tests", directory: true },
    { name: "AGENTS.md", path: "AGENTS.md", directory: false },
    { name: "package.json", path: "package.json", directory: false },
    { name: "README.md", path: "README.md", directory: false },
  ],
  src: [
    { name: "components", path: "src/components", directory: true },
    { name: "lib", path: "src/lib", directory: true },
    { name: "styles", path: "src/styles", directory: true },
    { name: "App.tsx", path: "src/App.tsx", directory: false },
    { name: "main.tsx", path: "src/main.tsx", directory: false },
  ],
  "src/components": [
    { name: "CommandPalette.tsx", path: "src/components/CommandPalette.tsx", directory: false },
    { name: "Composer.tsx", path: "src/components/Composer.tsx", directory: false },
    { name: "Sidebar.tsx", path: "src/components/Sidebar.tsx", directory: false },
  ],
  "src/lib": [{ name: "fuzzy.ts", path: "src/lib/fuzzy.ts", directory: false }],
  "src/styles": [{ name: "app.css", path: "src/styles/app.css", directory: false }],
  tests: [
    { name: "auth.test.ts", path: "tests/auth.test.ts", directory: false },
    { name: "palette.test.ts", path: "tests/palette.test.ts", directory: false },
  ],
  ".mote": [{ name: "config.json", path: ".mote/config.json", directory: false }],
};

const PATCH_PALETTE = `diff --git a/src/components/CommandPalette.tsx b/src/components/CommandPalette.tsx
index 4a1c2d3..8f9e0a1 100644
--- a/src/components/CommandPalette.tsx
+++ b/src/components/CommandPalette.tsx
@@ -1,8 +1,12 @@
 import { useEffect, useMemo, useState } from "react";
 import { fuzzyMatch } from "../lib/fuzzy";

+export interface PaletteResult {
+  id: string;
+  title: string;
+  subtitle?: string;
+  group: "commands" | "sessions" | "files";
+}
+
 export interface Command {
   id: string;
   title: string;
@@ -22,6 +26,18 @@ export function CommandPalette({ open, commands, onClose }: { open: boolean; com
       .map((x) => x.command);
   }, [commands, query]);

+  const grouped = useMemo(() => {
+    const order: PaletteResult["group"][] = ["commands", "sessions", "files"];
+    return order
+      .map((group) => results.filter((item) => item.group === group))
+      .filter((items) => items.length > 0);
+  }, [results]);
+
+  useEffect(() => {
+    const onKey = (event: KeyboardEvent) => {
+      if (event.key === "Escape") onClose();
+    };
+    window.addEventListener("keydown", onKey);
+    return () => window.removeEventListener("keydown", onKey);
+  }, [onClose]);
+
   useEffect(() => {
     if (open) setQuery("");
   }, [open]);
@@ -30,9 +46,15 @@ export function CommandPalette({ open, commands, onClose }: { open: boolean; com
   if (!open) return null;
   return (
-    <div className="palette" role="dialog">
+    <div className="palette" role="dialog" aria-modal="true" aria-label="Command palette">
       <input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} />
-      {results.map((command) => (
-        <button key={command.id} onClick={() => { command.run(); onClose(); }}>
-          {command.title}
-        </button>
-      ))}
+      {grouped.map((group) => (
+        <section key={group[0].group} className="palette-group">
+          <h3>{group[0].group}</h3>
+          {group.map((result) => (
+            <button key={result.id} className="palette-item" onClick={() => { result.run(); onClose(); }}>
+              <span>{result.title}</span>
+              {result.subtitle && <small>{result.subtitle}</small>}
+            </button>
+          ))}
+        </section>
+      ))}
     </div>
   );
 }`;

const PATCH_FUZZY = `diff --git a/src/lib/fuzzy.ts b/src/lib/fuzzy.ts
new file mode 100644
index 0000000..b4c5d6e
--- /dev/null
+++ b/src/lib/fuzzy.ts
@@ -0,0 +1,20 @@
+export interface Match {
+  score: number;
+  positions: number[];
+}
+
+/** Score a query against a candidate using subsequence matching. */
+export function fuzzyMatch(query: string, candidate: string): Match | null {
+  const q = query.toLowerCase();
+  const c = candidate.toLowerCase();
+  let qi = 0;
+  let score = 0;
+  const positions: number[] = [];
+  for (let i = 0; i < c.length && qi < q.length; i++) {
+    if (c[i] === q[qi]) {
+      positions.push(i);
+      score += i === 0 || c[i - 1] === "/" || c[i - 1] === " " ? 3 : 1;
+      qi++;
+    }
+  }
+  return qi === q.length ? { score, positions } : null;
+}`;

/* -------------------------------- sessions ------------------------------- */

const watchTimers = new Map<string, ReturnType<typeof setTimeout>[]>();

let sessions: T.Session[] = [
  { id: "s1", title: "Add streaming command palette with fuzzy search", workspace: DIR, provider: "deepseek", model: "deepseek-flash", permission_mode: "auto", created_at: iso(-1000 * 60 * 92), updated_at: iso(-1000 * 60 * 5) },
  { id: "s2", title: "Fix flaky auth refresh test", workspace: DIR, provider: "deepseek", model: "deepseek-v4-pro", permission_mode: "auto", created_at: iso(-1000 * 60 * 60 * 26), updated_at: iso(-1000 * 60 * 60 * 2) },
  { id: "s3", title: "Refactor settings into modular panels", workspace: DIR, provider: "anthropic", model: "claude-sonnet-4-20250514", permission_mode: "plan", created_at: iso(-1000 * 60 * 60 * 50), updated_at: iso(-1000 * 60 * 60 * 20) },
  { id: "s4", title: "Audit MCP startup timeout handling", workspace: DIR, provider: "deepseek", model: "deepseek-flash", created_at: iso(-1000 * 60 * 60 * 74), updated_at: iso(-1000 * 60 * 60 * 66) },
  { id: "s5", title: "Document release checklist", workspace: DIR, provider: "deepseek", model: "deepseek-chat", created_at: iso(-1000 * 60 * 60 * 150), updated_at: iso(-1000 * 60 * 60 * 144) },
  { id: "a1", title: "Summarize workspace conventions", workspace: DIR, provider: "deepseek", model: "deepseek-flash", parent_session: "s1", agent_profile: "explorer", created_at: iso(-1000 * 60 * 9), updated_at: iso(-1000 * 60 * 8) },
  { id: "x1", title: "Rotate staging API keys", workspace: DIR2, provider: "openai", model: "gpt-4.1", created_at: iso(-1000 * 60 * 60 * 30), updated_at: iso(-1000 * 60 * 60 * 4) },
];

const DEMO_ATTACHMENTS_BLOCK = `\n\n<attachments>\nAttached files are stored in the workspace; read them with tools when needed.\n[{"name":"palette-spec.pdf","mime":"application/pdf","size":2481638,"path":"mote-upload-demo/palette-spec.pdf","id":"art-pdf-demo"},{"name":"keyboard-notes.txt","mime":"text/plain","size":1862,"path":"mote-upload-demo/keyboard-notes.txt","id":"art-notes-demo"}]\n</attachments>`;

const DEMO_PATCH = `diff --git a/src/lib/fuzzy.ts b/src/lib/fuzzy.ts
--- /dev/null
+++ b/src/lib/fuzzy.ts
@@ -0,0 +1,10 @@
+export interface Match {
+  score: number;
+  positions: number[];
+}
+
+export function fuzzyMatch(query: string, candidate: string): Match | null {
+  const q = query.toLowerCase();
+  const c = candidate.toLowerCase();
+  return q.length <= c.length ? { score: q.length, positions: [] } : null;
+}
diff --git a/src/components/CommandPalette.tsx b/src/components/CommandPalette.tsx
--- a/src/components/CommandPalette.tsx
+++ b/src/components/CommandPalette.tsx
@@ -1,6 +1,11 @@
 import { useEffect, useMemo, useState } from "react";
 import { fuzzyMatch } from "../lib/fuzzy";

 export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
+  const [query, setQuery] = useState("");
+  const groups = useMemo(() => ({
+    commands: [] as string[],
+    sessions: [] as string[],
+    files: [] as string[],
+  }), [query]);
   if (!open) return null;
   return null;
 }
diff --git a/src/App.tsx b/src/App.tsx
--- a/src/App.tsx
+++ b/src/App.tsx
@@ -1,10 +1,14 @@
 import { useState } from "react";
+import { CommandPalette } from "./components/CommandPalette";
 import { Sidebar } from "./components/Sidebar";

 export function App() {
   const [query, setQuery] = useState("");
+  const [paletteOpen, setPaletteOpen] = useState(false);
   return (
     <main className="app">
+      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
       <Sidebar query={query} onQuery={setQuery} />
     </main>
   );
 }
`;

const demoUploads: T.Artifact[] = [];
const demoUploadTexts: Record<string, string> = {};
const DEMO_PICK_SIZES: Record<string, number> = { "design-review.pdf": 1843200, "release-notes.md": 3204 };

const historyS1: T.Message[] = [
  { id: "u1", session_id: "s1", role: "user", content: "Add a streaming command palette with fuzzy search. It should search sessions, files, and workspace commands, and feel instant." + DEMO_ATTACHMENTS_BLOCK, created_at: iso(-1000 * 60 * 22) },
  {
    id: "a1", parent_id: "u1", session_id: "s1", role: "assistant", created_at: iso(-1000 * 60 * 22 + 3200),
    thinking: "The app already has a Sidebar and Composer. I should first inspect App.tsx and the existing keyboard handling, then grep for any palette stub before designing the fuzzy matcher.",
    content: "I'll inspect the app shell and look for any existing palette code first.",
    tool_calls: [
      { id: "tc1", name: "read_file", arguments: { path: "src/App.tsx" } },
      { id: "tc2", name: "grep", arguments: { pattern: "palette|CommandPalette", path: "src" } },
    ],
  },
  { id: "t1", parent_id: "a1", session_id: "s1", role: "tool", created_at: iso(-1000 * 60 * 22 + 3800), tool_result: { tool_call_id: "tc1", name: "read_file", status: "ok", duration_ms: 42, content: `1\timport { useState } from "react";\n2\timport { Composer } from "./components/Composer";\n3\timport { Sidebar } from "./components/Sidebar";\n4\t\n5\texport function App() {\n6\t  const [query, setQuery] = useState("");\n7\t  return (\n8\t    <main className="app">\n9\t      <Sidebar query={query} onQuery={setQuery} />\n10\t      <Composer />\n11\t    </main>\n12\t  );\n13\t}\n` } },
  { id: "t2", parent_id: "a1", session_id: "s1", role: "tool", created_at: iso(-1000 * 60 * 22 + 4300), tool_result: { tool_call_id: "tc2", name: "grep", status: "ok", duration_ms: 28, content: "No matches for pattern: palette|CommandPalette" } },
  {
    id: "a2", parent_id: "t2", session_id: "s1", role: "assistant", created_at: iso(-1000 * 60 * 21 + 30000),
    thinking: "No palette exists yet, so I'll add a pure fuzzy matcher in src/lib/fuzzy.ts, build CommandPalette.tsx with grouped results and full keyboard navigation, and wire Cmd/Ctrl+K in App.tsx. Tests should cover word-boundary scoring and missing characters.",
    content: "No palette exists yet. I'll add a small fuzzy matcher, build the palette component with keyboard navigation, and wire it to ⌘K.",
    tool_calls: [
      { id: "tc3", name: "apply_patch", arguments: { patch: DEMO_PATCH } },
      { id: "tc4", name: "run_command", arguments: { command: "pnpm test" } },
    ],
  },
  { id: "t3", parent_id: "a2", session_id: "s1", role: "tool", created_at: iso(-1000 * 60 * 21 + 33500), tool_result: { tool_call_id: "tc3", name: "apply_patch", status: "ok", duration_ms: 84, content: "Applied patch to 3 files" } },
  { id: "t4", parent_id: "a2", session_id: "s1", role: "tool", created_at: iso(-1000 * 60 * 21 + 38000), tool_result: { tool_call_id: "tc4", name: "run_command", status: "ok", duration_ms: 1260, content: "\n RUN  v3.2.4 /Users/demo/Projects/aurora\n\n ✓ tests/palette.test.ts (3)\n ✓ tests/auth.test.ts (1)\n ✓ tests/fuzzy.test.ts (6)\n ✓ tests/boundary.test.ts (4)\n ✓ tests/parser.test.ts (2)\n ✓ tests/shortcut.test.ts (2)\n\n Test Files  6 passed (6)\n      Tests  18 passed (18)\n" } },
  {
    id: "a3", parent_id: "t4", session_id: "s1", role: "assistant", created_at: iso(-1000 * 60 * 5),
    content: `The command palette is implemented and wired to **⌘K / Ctrl+K**.

### What changed

- **\`src/lib/fuzzy.ts\`** — new subsequence matcher that scores word-boundary hits higher (\`/\`, space, start of string).
- **\`src/components/CommandPalette.tsx\`** — grouped **Commands**, **Sessions**, and **Files** results with arrow-key navigation, Enter to run, and Escape to close.
- **\`src/App.tsx\`** — registers the global shortcut and passes recent sessions + commands into the palette.

### Verification

| Check | Result |
| --- | --- |
| \`pnpm test\` | 18 passed |
| \`pnpm typecheck\` | clean |

\`\`\`ts
const results = fuzzyMatch("cp", "CommandPalette");
// → { score: 6, positions: [0, 7] }
\`\`\`

Next, I can add recency weighting for sessions if you want the list to adapt to your workflow.`,
  },
];

const historyShort: Record<string, T.Message[]> = {
  s2: [
    { id: "s2u1", session_id: "s2", role: "user", content: "The auth refresh test flakes about 1 in 15 runs. Can you find the root cause and fix it?", created_at: iso(-1000 * 60 * 60 * 3) },
    { id: "s2a1", session_id: "s2", role: "assistant", content: "I traced the flake to a shared fake timer between tests: the second test advances timers before the first refresh promise settles. I'll isolate timers per test and await the pending refresh.", created_at: iso(-1000 * 60 * 60 * 2 - 20_000) },
  ],
};

/* -------------------------------- runtime -------------------------------- */

const providersState: T.ProvidersState = {
  default: "deepseek",
  configDir: "~/.config/mote",
  configPath: "~/.config/mote/config.json",
  credentialsPath: "~/.config/mote/credentials.json",
  dataDir: "~/.local/share/mote",
  sessionDb: "~/.local/share/mote/mote.db",
  builtins: [
    { id: "deepseek", displayName: "DeepSeek", defaultUrl: "https://api.deepseek.com/v1", defaultModel: "deepseek-flash", models: ["deepseek-flash", "deepseek-v4-pro", "deepseek-chat", "deepseek-reasoner"], envVar: "DEEPSEEK_API_KEY", contextWindow: 1000000 },
    { id: "openai", displayName: "OpenAI", defaultUrl: "https://api.openai.com/v1", defaultModel: "gpt-4.1", models: ["gpt-4.1", "gpt-4.1-mini", "gpt-4.1-nano", "o4-mini", "gpt-4o"], envVar: "OPENAI_API_KEY", contextWindow: 128000 },
    { id: "anthropic", displayName: "Anthropic", defaultUrl: "https://api.anthropic.com", defaultModel: "claude-sonnet-4-20250514", models: ["claude-sonnet-4-20250514", "claude-opus-4-20250514", "claude-3-5-haiku-20241022"], envVar: "ANTHROPIC_API_KEY", contextWindow: 200000 },
  ],
  providers: [
    { id: "anthropic", displayName: "Anthropic", kind: "anthropic", baseURL: "https://api.anthropic.com", model: "claude-sonnet-4-20250514", apiKeyEnv: "ANTHROPIC_API_KEY", reasoningEffort: "", hasKey: false, keyless: false, configured: false, isDefault: false, builtin: true, custom: false, maxTokens: 32768, contextWindow: 200000, thinkingBudget: 0, models: ["claude-sonnet-4-20250514", "claude-opus-4-20250514", "claude-3-5-haiku-20241022"], defaultModel: "claude-sonnet-4-20250514", credentialSet: false },
    { id: "deepseek", displayName: "DeepSeek", kind: "deepseek", baseURL: "https://api.deepseek.com/v1", model: "deepseek-flash", apiKeyEnv: "DEEPSEEK_API_KEY", reasoningEffort: "high", hasKey: true, keyless: false, configured: true, isDefault: true, builtin: true, custom: false, maxTokens: 32768, contextWindow: 1000000, thinkingBudget: 0, prices: { input: 0.27, output: 1.1, cache_read: 0.07 }, models: ["deepseek-flash", "deepseek-v4-pro", "deepseek-chat", "deepseek-reasoner"], defaultModel: "deepseek-flash", credentialSet: true },
    { id: "ollama-local", displayName: "ollama-local", kind: "openai", baseURL: "http://127.0.0.1:11434/v1", model: "qwen2.5-coder:32b", apiKeyEnv: "", reasoningEffort: "", hasKey: false, keyless: true, configured: true, isDefault: false, builtin: false, custom: true, maxTokens: 16384, contextWindow: 128000, thinkingBudget: 0, models: ["qwen2.5-coder:32b", "llama3.3:70b"], defaultModel: "qwen2.5-coder:32b", credentialSet: false },
    { id: "openai", displayName: "OpenAI", kind: "openai", baseURL: "https://api.openai.com/v1", model: "gpt-4.1", apiKeyEnv: "OPENAI_API_KEY", reasoningEffort: "", hasKey: false, keyless: false, configured: false, isDefault: false, builtin: true, custom: false, maxTokens: 32768, contextWindow: 128000, thinkingBudget: 0, models: ["gpt-4.1", "gpt-4.1-mini", "gpt-4.1-nano", "o4-mini", "gpt-4o"], defaultModel: "gpt-4.1", credentialSet: false },
  ],
};

const catalog: T.ModelsReport = {
  active: { provider: "deepseek", model: "deepseek-flash", thinking_level: "high" },
  providers: [
    { id: "anthropic", display_name: "Anthropic", kind: "anthropic", base_url: "https://api.anthropic.com", configured: false, default_model: "claude-sonnet-4-20250514", models: [{ id: "claude-sonnet-4-20250514", context_window: 200000 }, { id: "claude-opus-4-20250514", context_window: 200000 }, { id: "claude-3-5-haiku-20241022", context_window: 200000 }] },
    { id: "deepseek", display_name: "DeepSeek", kind: "deepseek", base_url: "https://api.deepseek.com/v1", configured: true, default_model: "deepseek-flash", models: [{ id: "deepseek-flash", context_window: 1000000, thinking_levels: ["off", "low", "high", "max"] }, { id: "deepseek-v4-pro", context_window: 1000000, thinking_levels: ["off", "high", "max"] }, { id: "deepseek-chat", context_window: 128000 }, { id: "deepseek-reasoner", context_window: 128000 }] },
    { id: "ollama-local", display_name: "ollama-local", kind: "openai", base_url: "http://127.0.0.1:11434/v1", configured: true, keyless: true, default_model: "qwen2.5-coder:32b", models: [{ id: "qwen2.5-coder:32b", context_window: 128000 }, { id: "llama3.3:70b", context_window: 128000 }] },
    { id: "openai", display_name: "OpenAI", kind: "openai", base_url: "https://api.openai.com/v1", configured: false, default_model: "gpt-4.1", models: [{ id: "gpt-4.1", context_window: 128000 }, { id: "gpt-4.1-mini", context_window: 128000 }, { id: "o4-mini", context_window: 200000, thinking_levels: ["low", "medium", "high"] }] },
  ],
};

let runtimeSettings: T.RuntimeSettings = {
  defaultProvider: "deepseek",
  permissionsMode: "auto",
  allow: ["run_command(git status)", "run_command(git diff)"],
  ask: [],
  deny: ["write_file(.env*)"],
  protectedPaths: ["~/.ssh/**", "~/.aws/**", "~/.gnupg/**", "~/.config/mote/credentials.json", ".git/hooks/**"],
  allowPrivateNet: true,
  sandboxMode: "workspace-write",
  sandboxRequire: true,
  sandboxNoNetwork: false,
  writeRoots: [],
  maxTurns: 50,
  turnTimeoutSec: 600,
  maxCostUsd: 0,
  compactThreshold: 100000,
  maxParallelAgents: 4,
  maxSubagentDepth: 2,
  maxParallelTools: 4,
  showThoughts: true,
  webFetchEnabled: true,
  webSearchProvider: "duckduckgo",
  webBrowserEnabled: true,
  webBrowserMaxSessions: 8,
  webBrowserBinary: "agent-browser",
  webBrowserHeaded: true,
  webBrowserPersistProfile: true,
  webBrowserProfileDir: "",
  webBrowserAutoConnect: false,
  webBrowserCdp: "",
  pluginsEnabled: true,
};

/* ---------------------------------- mcp ---------------------------------- */

let mcpServers: T.MCPServerView[] = [
  { name: "filesystem", enabled: true, transport: "stdio", command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem", DIR], url: "", requireConfirmation: false, deferred: false, required: false, timeoutSec: 20, connected: true, toolCount: 11, inRuntime: true },
  { name: "github", enabled: true, transport: "http", command: "", args: [], url: "https://mcp.github.example/http", requireConfirmation: true, deferred: true, required: false, timeoutSec: 30, connected: false, toolCount: 0, statusError: "connection timed out after 30s", inRuntime: true },
  { name: "postgres", enabled: false, transport: "stdio", command: "uvx", args: ["mcp-server-postgres", "postgres://localhost/analytics"], url: "", requireConfirmation: true, deferred: true, required: false, timeoutSec: 15, connected: false, toolCount: 0, inRuntime: false },
];

/* --------------------------------- skills -------------------------------- */

let skills: T.SkillRecord[] = [
  { name: "data-analysis", description: "探索分析 Excel/CSV 报表、清洗数据并输出可视化图表与结论摘要。", dir: "data-analysis", path: "~/.config/mote/skills/data-analysis/SKILL.md", source: "configured", scope: "configured", editable: false, loaded: true, enabled: true, content: `---\nname: "data-analysis"\ndescription: "探索分析 Excel/CSV 报表、清洗数据并输出可视化图表与结论摘要。"\n---\n\n读取表格并检查字段类型、缺失值与异常项，生成汇总表、趋势图表与精炼结论。\n` },
  { name: "browser-sop-creator", description: "将 Chrome 内网系统操作步骤沉淀为可复用的浏览器 SOP 技能。", dir: "browser-sop-creator", path: "~/.config/mote/skills/browser-sop-creator/SKILL.md", source: "configured", scope: "configured", editable: false, loaded: true, enabled: true, content: `---\nname: "browser-sop-creator"\ndescription: "将 Chrome 内网系统操作步骤沉淀为可复用的浏览器 SOP 技能。"\n---\n\n记录目标系统入口、菜单路径与高风险操作审批红线，生成标准 SKILL.md。\n` },
  { name: "code-review", description: "基于当前 Git Diff 或会话快照审查逻辑缺陷、回归风险与缺失测试。", dir: "code-review", path: "~/.config/mote/skills/code-review/SKILL.md", source: "user", scope: "user", editable: true, loaded: true, enabled: true, content: `---\nname: "code-review"\ndescription: "基于当前 Git Diff 或会话快照审查逻辑缺陷、回归风险与缺失测试。"\n---\n\n读取当前 diff，按严重程度输出带文件与行号引用的审查意见。\n` },
  { name: "commit-and-pr", description: "整理变更并生成规范的 Commit Message 与 PR 描述。", dir: "commit-and-pr", path: "~/.config/mote/skills/commit-and-pr/SKILL.md", source: "user", scope: "user", editable: true, loaded: true, enabled: true, content: `---\nname: "commit-and-pr"\ndescription: "整理变更并生成规范的 Commit Message 与 PR 描述。"\n---\n\n按变更主题分组暂存，生成 Conventional Commits 提交信息与变更摘要。\n` },
  { name: "release-notes", description: "为当前仓库整理版本发布说明与回归检查清单。", dir: "release-notes", path: `${DIR}/.mote/skills/release-notes/SKILL.md`, source: "workspace", scope: "workspace", editable: true, loaded: true, enabled: true, content: `---\nname: "release-notes"\ndescription: "为当前仓库整理版本发布说明与回归检查清单。"\n---\n\n汇总上一标签以来的合并变更，生成面向用户的发布说明与验证清单。\n` },
  { name: "scheduled-tasks", description: "用自然语言创建、暂停、恢复或删除 MoteBench Cron 定时任务。", dir: "scheduled-tasks", path: "~/.config/mote/skills/scheduled-tasks/SKILL.md", source: "configured", scope: "configured", editable: false, loaded: true, enabled: false, content: `---\nname: "scheduled-tasks"\ndescription: "用自然语言创建、暂停、恢复或删除 MoteBench Cron 定时任务。"\n---\n\n通过 MoteBench 本地调度 API 管理周期性自动化任务。\n` },
];

let globalRules = `# Personal rules\n\n- Prefer small, focused diffs and explain trade-offs briefly.\n- Always run the narrowest relevant test before concluding.\n- Never commit secrets or edit .env files.\n- When reviewing code, lead with concrete findings and file references.\n`;

let workspaceRules: Record<string, string> = {
  "MOTE.md": `# Aurora project rules\n\n- Use pnpm for all package operations.\n- Keep components under \`src/components\` in PascalCase files.\n- Every hook needs a colocated test under \`tests/\`.\n- Run \`pnpm test\` and \`pnpm typecheck\` before finishing.\n`,
  "AGENTS.md": `# Repository Guidelines\n\n- Use pnpm, never npm.\n- Components live under \`src/components\` in PascalCase files.\n- Every hook must have a colocated test in \`tests/\`.\n- Run \`pnpm test\` and \`pnpm typecheck\` before finishing.\n`,
};

let demoMemories: T.Memory[] = [
  { id: "mem-1", text: "回答使用简体中文；代码注释保持简洁。", enabled: true, createdAt: now - 1000 * 60 * 60 * 24, updatedAt: now - 1000 * 60 * 60 * 24 },
];

let demoProjectMemories: Record<string, T.Memory[]> = {
  [DIR]: [
    { id: "mem-proj-1", text: "提交前运行 pnpm test 与 pnpm typecheck。", category: "workflow", importance: 3, enabled: true, createdAt: now - 1000 * 60 * 60 * 5, updatedAt: now - 1000 * 60 * 60 * 5 },
  ],
};

let customCommands: T.CustomCommandView[] = [
  { name: "review", description: "Review the current diff for bugs, risks, and missing tests", content: `---\nname: "review"\ndescription: "Review the current diff for bugs, risks, and missing tests"\n---\n\nReview the current uncommitted changes. Focus on correctness, edge cases, and missing tests. Report findings with file and line references; do not edit files.\n`, path: "~/.config/mote/commands/review.md", scope: "user", editable: true },
  { name: "commit", description: "Stage changes and write a conventional commit message", content: `---\nname: "commit"\ndescription: "Stage changes and write a conventional commit message"\n---\n\nInspect the current diff, group related changes, and propose a concise conventional commit message. Ask before committing if anything looks unrelated.\n`, path: "~/.config/mote/commands/commit.md", scope: "user", editable: true },
];

let schedules: T.Schedule[] = [
  { id: "sch1", name: "Morning standup digest", directory: DIR, prompt: "Summarize commits from the last 24 hours, open TODOs, and any failing tests. Keep it under 12 bullet points.", cron: "0 9 * * 1-5", enabled: true, reuseSession: true, sessionId: "s4", lastRunAt: now - 1000 * 60 * 60 * 5, lastStatus: "ok", nextRunAt: now + 1000 * 60 * 60 * 14, createdAt: now - 1000 * 60 * 60 * 24 * 12 },
  { id: "sch2", name: "Weekly dependency audit", directory: DIR, prompt: "Check package.json for outdated or vulnerable dependencies and draft a safe upgrade plan without editing files.", cron: "0 10 * * 1", enabled: false, reuseSession: false, nextRunAt: 0, createdAt: now - 1000 * 60 * 60 * 24 * 30 },
];

/* ------------------------------- handlers -------------------------------- */

const termState: Record<string, { cwd: string; dir: string }> = {};
const termBuffers: Record<string, string> = {};
const DEMO_PROMPT = "\x1b[38;5;141m➜\x1b[0m  \x1b[1maurora\x1b[0m \x1b[36mgit:(feat/agent-desktop)\x1b[0m ";

function runFakeCommand(cmd: string, state: { cwd: string; dir: string }): string {
  if (!cmd) return "";
  if (cmd.startsWith("ls")) return "\x1b[34msrc\x1b[0m  \x1b[34mtests\x1b[0m  AGENTS.md  package.json  README.md";
  if (cmd.startsWith("pnpm test")) return "\x1b[32m✓ tests/palette.test.ts (3)\x1b[0m\r\n\x1b[32m✓ tests/auth.test.ts (1)\x1b[0m\r\n\r\n Test Files  2 passed (2)\r\n      Tests  4 passed (4)";
  if (cmd === "pwd") return state.dir;
  if (cmd === "git status") return "On branch feat/agent-desktop\r\nChanges not staged for commit:\r\n  \x1b[31mmodified:   src/components/CommandPalette.tsx\x1b[0m\r\n  \x1b[31mmodified:   src/App.tsx\x1b[0m\r\nUntracked files:\r\n  \x1b[31msrc/lib/fuzzy.ts\x1b[0m";
  if (cmd.startsWith("echo ")) return cmd.slice(5);
  if (cmd === "git branch") return "* \x1b[32mfeat/agent-desktop\x1b[0m\r\n  main\r\n  fix/auth-flake";
  if (cmd === "cat package.json") return "{\r\n  \"name\": \"aurora\",\r\n  \"private\": true\r\n}";
  const bin = cmd.split(" ")[0];
  return `zsh: command not found: ${bin}`;
}

function b64(text: string): string {
  return btoa(unescape(encodeURIComponent(text)));
}

const handlers: Record<string, Handler> = {
  Platform: () => "darwin",
  Version: () => "2.5.0",
  SetNativeTheme: () => undefined,
  Language: () => "en",
  SetLanguage: () => {},
  Workspaces: () => workspaces,
  WorkspaceInfos: () => workspaces,
  PickWorkspace: () => null,
  RenameWorkspace: (dir: string, name: string) => {
    workspaces = workspaces.map((w) => (w.directory === dir ? { ...w, name } : w));
  },
  RemoveWorkspace: (dir: string) => {
    workspaces = workspaces.filter((w) => w.directory !== dir);
  },
  WorkspaceStatus: (dir: string) => workspaces.find((w) => w.directory === dir)?.status || emptyStatus(),
  SetWorkspaceTrust: (dir: string, trusted: boolean) => {
    workspaces = workspaces.map((w) => (w.directory === dir ? { ...w, trusted, status: { ...w.status, trusted } } : w));
  },
  NewWorktreeTask: (_dir: string, name: string) => {
    const slug = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-") || "task";
    const dir = `/Users/demo/worktrees/aurora-${slug}`;
    const ws: T.WorkspaceInfo = { directory: dir, name: `aurora-${slug}`, worktreeOf: DIR, branch: `mote/${slug}`, trusted: true, status: { ...emptyStatus(), git: true, branch: `mote/${slug}`, trusted: true } };
    workspaces = [...workspaces, ws];
    return { directory: dir, name: ws.name, worktreeOf: DIR, branch: ws.branch };
  },
  RemoveWorktree: (dir: string) => {
    workspaces = workspaces.filter((w) => w.directory !== dir);
  },
  NewWorktreeWithBase: (dir: string, name: string, _base: string) => handlers.NewWorktreeTask(dir, name),
  MoteStatus: () => ({
    available: true, version: "2.5.0", source: "bundled", path: "/Applications/MoteBench.app/Contents/Resources/mote/bin/mote",
    runtimeDir: "/Users/demo/Library/Application Support/MoteBench/runtimes/mote",
    bundledVersion: "2.5.0", archive: true, configDir: "~/.config/mote", configPath: "~/.config/mote/config.json",
    credentialsPath: "~/.config/mote/credentials.json", dataDir: "~/.local/share/mote", sessionDb: "~/.local/share/mote/mote.db",
    skillsDir: "~/.config/mote/skills", chrome: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", language: "en", platform: "darwin",
    activeWorkspaces: [DIR], serverRunning: true, securityKnobs: true,
    capabilities: { protocol_version: 1, name: "mote", version: "2.5.0", workspace: DIR, trusted_workspace: true, provider: "deepseek", model: "deepseek-flash", thinking_level: "high", approval_mode: "auto", sandbox: { os: "darwin", backend: "seatbelt", available: true, mode: "workspace-write" }, features: ["streaming", "thinking", "approvals", "ask.structured", "plan", "steer", "followup", "queue", "compact", "fork", "rewind", "diff.session", "sessions.search", "sessions.export", "models.list", "usage", "images", "mcp", "skills", "plugins", "subagents", "files.artifacts"], limits: { max_images: 4, max_upload_bytes: 8388608, max_session_artifacts: 32, event_ring_size: 512 } },
    doctor: { workspace: DIR, trusted_workspace: true, provider: "deepseek", model: "deepseek-flash", api_key_configured: true, approval_mode: "auto", sandbox: { os: "darwin", backend: "seatbelt", available: true, mode: "workspace-write" }, browser_available: true, browser_path: "/usr/local/bin/agent-browser", files_enabled: true, active_tools: 24, deferred_tools: 9, skills_count: 4, plugins: [{ name: "guard", path: "~/.config/mote/plugins/guard.js", tools: ["secret_scan"], hooks: ["user_prompt", "tool_call"], commands: ["/guard"] }], mcp_servers: mcpServers.map((m) => ({ name: m.name, transport: m.transport, connected: m.connected, tool_count: m.toolCount, error: m.statusError })) },
  }),
  Diagnostics: () => ({ os: "darwin/arm64", git: "git version 2.51.0", mote: "2.5.0", moteSource: "bundled", provider: "deepseek", model: "deepseek-flash", apiKeyConfigured: true, approvalMode: runtimeSettings.permissionsMode, sandboxMode: runtimeSettings.sandboxMode, sandboxAvailable: true, activeTools: 24, deferredTools: 9, skills: skills.length, plugins: 1, mcpServers: mcpServers.length, models: providersState.providers.length, chrome: true, workspace: DIR, workspaceTrusted: true, configPath: "~/.config/mote/config.json", configDir: "~/.config/mote", dataDir: "~/.local/share/mote", bundledRuntime: true, bundledVersion: "2.5.0", updates: false, activeWorkspaces: 1 }),
  RunHealthCheck: (_dir: string, testModel: boolean) => ({
    checkedAt: Date.now(),
    okCount: 6,
    warnCount: 0,
    errCount: 0,
    items: [
      { id: "runtime", title: "Mote 核心运行时", status: "ok" as const, detail: "已就绪（2.5.0 · bundled）" },
      { id: "model", title: "默认模型与连通性", status: "ok" as const, detail: testModel ? "DeepSeek（deepseek-flash）连通正常 · 210ms" : "DeepSeek（deepseek-flash）凭据已配置" },
      { id: "chrome", title: "Chrome 与浏览器引擎", status: "ok" as const, detail: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" },
      { id: "browser_config", title: "浏览器登录态配置", status: "ok" as const, detail: "已启用有头模式 + 独立持久化 Profile（含自动会话恢复）" },
      { id: "profile_lock", title: "浏览器 Profile 锁状态", status: "ok" as const, detail: "无锁冲突" },
      { id: "private_net", title: "私有网络与浏览器权限", status: "ok" as const, detail: "已允许访问内网地址与浏览器工具" },
    ],
  }),
  FixHealthIssue: () => "已修复",
  ExportDiagnostics: () => "/Users/demo/Desktop/mote-bench-diagnostics.zip",
  InstallMote: () => handlers.MoteStatus(),
  RefreshMote: () => handlers.MoteStatus(),
  ChooseMote: () => {},
  Relaunch: () => {},
  OpenLink: () => {},
  OpenPath: () => {},
  Reveal: () => {},
  RevealMoteConfig: () => {},

  Sessions: (dir: string) => sessions.filter((s) => s.workspace === dir && !s.agent_profile).sort((a, b) => +new Date(b.updated_at) - +new Date(a.updated_at)),
  SearchSessions: (dir: string, query: string) => {
    const q = query.toLowerCase();
    return sessions
      .filter((s) => s.workspace === dir && !s.agent_profile)
      .filter((s) => s.title.toLowerCase().includes(q) || (s.id === "s1" && "fuzzy palette search keyboard".includes(q)) || (s.id === "s2" && "auth refresh timer flake".includes(q)))
      .map((s) => ({ sessionId: s.id, title: s.title, snippet: s.id === "s1" ? "…fuzzy search across sessions, files and workspace commands…" : s.id === "s2" ? "…shared fake timer between tests causes refresh flake…" : s.title, updatedAt: s.updated_at }));
  },
  Create: (dir: string, title: string) => {
    const s: T.Session = { id: "s-" + Math.random().toString(36).slice(2, 8), title: title || "New task", workspace: dir, provider: catalog.active.provider, model: catalog.active.model, permission_mode: runtimeSettings.permissionsMode, created_at: iso(0), updated_at: iso(0) };
    sessions = [s, ...sessions];
    return s;
  },
  Rename: (_dir: string, id: string, title: string) => {
    sessions = sessions.map((s) => (s.id === id ? { ...s, title } : s));
  },
  Delete: (_dir: string, id: string) => {
    sessions = sessions.filter((s) => s.id !== id);
  },
  History: (_dir: string, id: string) => {
    if (id === "s1") return { messages: historyS1, lastSeq: 120, draft: "" };
    return { messages: historyShort[id] || [], lastSeq: 10, draft: "" };
  },
  SessionState: (_dir: string, id: string) => {
    const s = sessions.find((x) => x.id === id);
    const busy = id === "s4";
    return {
      session_id: id, busy, active_turn_id: busy ? "turn-live" : undefined, last_seq: id === "s1" ? 120 : 10, draft: "",
      provider: s?.provider || "deepseek", model: s?.model || "deepseek-flash", thinking_level: "high", mode: s?.permission_mode || "auto",
      steering: [], followup: [], pending_approvals: [], pending_asks: [],
      last_turn: { turn_id: "turn-3", stop_reason: "end_turn", finished_at: iso(-1000 * 60 * 5), duration_ms: 48200 },
      latest_run: { turn_id: "turn-3", session_id: id, status: "finished", stop_reason: "end_turn", created_at: iso(-1000 * 60 * 6), finished_at: iso(-1000 * 60 * 5) },
    };
  },
  WatchSession: (dir: string, id: string, _lastSeq: number) => {
    const timerKey = `${dir}|${id}`;
    for (const t of watchTimers.get(timerKey) || []) clearTimeout(t);
    const timers: ReturnType<typeof setTimeout>[] = [];
    watchTimers.set(timerKey, timers);
    const later = (fn: () => void, ms: number) => {
      timers.push(setTimeout(fn, ms));
    };
    later(() => emit("sessionEvent", { directory: dir, sessionId: id, kind: "status", status: "connected" }), 30);
    const emitEv = (seq: number, type: string, payload: Record<string, any>) =>
      emit("sessionEvent", { directory: dir, sessionId: id, kind: "event", event: { seq, session_id: id, timestamp: iso(0), type, payload } });
    const streamText = (seq: number, type: string, text: string, startAt: number, gap: number, size: number) => {
      for (let i = 0, pos = 0; pos < text.length; i++, pos += size) {
        const part = text.slice(pos, pos + size);
        later(() => emitEv(seq + i, type, { text: part }), startAt + i * gap);
      }
    };
    later(() => {
      if (id === "s1") {
        emitEv(121, "plan_updated", {
          items: [
            { id: "1", title: "Inspect app shell and existing shortcuts", status: "completed" },
            { id: "2", title: "Implement fuzzy subsequence matcher", status: "completed" },
            { id: "3", title: "Build grouped CommandPalette component", status: "completed" },
            { id: "4", title: "Add recency weighting for sessions", status: "in_progress" },
            { id: "5", title: "Verify with tests and typecheck", status: "pending" },
          ],
        });
        later(() => {
          emitEv(122, "approval_required", {
            approval_id: "ap-demo", tool_name: "write_file", risk_level: "write",
            summary: "Allow write_file (.mote/schedules.json)?",
            reason: "Writing outside the editable source set requires approval under the current policy.",
            args: { path: ".mote/schedules.json" },
            diff: "--- a/.mote/schedules.json\n+++ b/.mote/schedules.json\n@@ -0,0 +1,6 @@\n+{\n+  \"palette\": {\n+    \"recencyWeight\": 0.35,\n+    \"maxResults\": 24\n+  }\n+}",
          });
        }, 350);
      }
      if (id === "s4") {
        // Scripted live turn: thinking → read → grep → long-running test command.
        emitEv(100, "turn_start", { provider: "deepseek", model: "deepseek-flash" });
        streamText(
          101,
          "thinking_delta",
          "The startup timeout is shared by every MCP transport, not just HTTP. I should inspect src/mcp/Gateway.ts to see how connectAll waits on each client.",
          150,
          90,
          28,
        );
        later(
          () => emitEv(110, "tool_call_start", { call_id: "live-read-1", tool_name: "read_file", risk_level: "read", args: { path: "src/mcp/Gateway.ts" } }),
          900,
        );
        const gwLines = [
          "// StartupTimeout bounds the total time spent starting MCP servers.",
          "package mcp",
          "",
          "type Gateway struct {",
          "\tcfg     Config",
          "\tmu      sync.Mutex",
          "\tclients map[string]*Client",
          "}",
          "",
          "func (g *Gateway) connectAll(ctx context.Context) error {",
          "\tctx, cancel := context.WithTimeout(ctx, g.cfg.StartupTimeout)",
          "\tdefer cancel()",
          "",
          "\tfor name, client := range g.clients {",
          "\t\tif err := client.Start(ctx); err != nil {",
          '\t\t\treturn fmt.Errorf("mcp %s: %w", name, err)',
          "\t\t}",
          "\t}",
          "\treturn nil",
          "}",
        ];
        const readContent = "File: src/mcp/Gateway.ts (lines 1-18 of 64)\n" + gwLines.map((l, i) => `${String(i + 1).padStart(4)} | ${l}`).join("\n") + "\n";
        later(
          () => emitEv(111, "tool_call_result", { call_id: "live-read-1", tool_name: "read_file", status: "ok", is_error: false, duration_ms: 38, content: readContent }),
          1300,
        );
        later(() => emitEv(112, "usage", { input_tokens: 48200, output_tokens: 860, cost_usd: 0.018, total_cost: 0.018 }), 1350);
        streamText(
          113,
          "thinking_delta",
          "Each client shares the parent context, so one slow server cancels the whole batch. Let me check the existing timeout tests and run the MCP suite.",
          1450,
          90,
          30,
        );
        later(
          () => emitEv(120, "tool_call_start", { call_id: "live-grep-2", tool_name: "grep", risk_level: "read", args: { pattern: "StartupTimeout|startup_timeout", path: "src/mcp" } }),
          2000,
        );
        later(
          () =>
            emitEv(121, "tool_call_result", {
              call_id: "live-grep-2", tool_name: "grep", status: "ok", is_error: false, duration_ms: 24,
              content:
                "src/mcp/Gateway.ts:4:// StartupTimeout bounds the total time spent starting MCP servers.\n" +
                "src/mcp/Gateway.ts:12:\tctx, cancel := context.WithTimeout(ctx, g.cfg.StartupTimeout)\n" +
                "src/mcp/client.go:57:\ttimeout := cfg.StartupTimeout\n" +
                'src/mcp/client.go:92:\t\treturn fmt.Errorf("mcp startup exceeded %s", timeout)\n',
            }),
          2350,
        );
        later(
          () => emitEv(122, "tool_call_start", { call_id: "live-sh-3", tool_name: "run_command", risk_level: "exec", args: { command: "pnpm test -- --run tests/mcp" } }),
          2500,
        );
        const chunks = [
          { at: 2800, text: " RUN  v3.2.4 /Users/demo/Projects/aurora\n" },
          { at: 3400, text: " ✓ tests/mcp/gateway.test.ts (4)\n" },
          { at: 4000, text: " ✓ tests/mcp/client.test.ts (7)\n" },
          { at: 4700, text: " ↓ tests/mcp/timeout.test.ts (2)\n" },
        ];
        chunks.forEach((c, i) => later(() => emitEv(130 + i, "tool_output_delta", { call_id: "live-sh-3", stream: "stdout", text: c.text }), c.at));
      }
    }, 260);
  },
  UnwatchSession: () => {},
  Prompt: (_dir: string, _id: string) => ({ sessionId: _id }),
  StartGoal: (dir: string, id: string, req: T.GoalRequest) => {
    const goalId = "goal-" + Math.random().toString(36).slice(2, 8);
    const runId = "run-" + Math.random().toString(36).slice(2, 8);
    const nowIso = iso(0);
    mockGoals[id] = {
      id: goalId,
      session_id: id,
      goal: req.goal,
      verify_command: req.verify || "",
      status: "running",
      cycle: 1,
      max_cycles: req.max_cycles || 8,
      total_steps: 0,
      total_tool_calls: 0,
      total_cost_usd: 0,
      last_verify_ok: false,
      started_at: nowIso,
      updated_at: nowIso,
    };
    setTimeout(() => {
      const g = mockGoals[id];
      if (!g || g.status !== "running") return;
      g.status = "completed";
      g.total_steps = 3;
      g.total_tool_calls = 2;
      g.total_cost_usd = 0.0124;
      g.last_verify_ok = Boolean(g.verify_command);
      g.last_verify_summary = g.verify_command ? "ok (all tests passed)" : "";
      g.milestones = ["cycle 1: edited workspace (2 tools)", ...(g.verify_command ? ["cycle 1: verification passed"] : [])];
      g.updated_at = iso(0);
      g.finished_at = iso(0);
      emit("sessionEvent", {
        directory: dir,
        sessionId: id,
        kind: "event",
        event: {
          seq: 200,
          session_id: id,
          turn_id: runId,
          timestamp: iso(0),
          type: "notice",
          payload: { kind: "goal_finished", status: "completed", success: true },
        },
      });
    }, 1500);
    return { run_id: runId, goal_id: goalId, session_id: id };
  },
  GoalStatus: (_dir: string, id: string) => mockGoals[id] || null,
  GoalRecovery: (_dir: string, id: string) => {
    const g = mockGoals[id];
    if (!g) return null;
    return {
      goal: g,
      current_head: "c1f2e3d4a5b6",
      head_changed: false,
      dirty_files: [],
      remaining_cycles: Math.max(0, (g.max_cycles || 8) - (g.cycle || 0)),
      remaining_cost_usd: g.max_cost_usd ? Math.max(0, g.max_cost_usd - (g.total_cost_usd || 0)) : 0,
      can_resume: g.status !== "running" && g.status !== "completed",
      warnings: g.status === "interrupted" ? ["上次进程中断，目标未自动重放；请核对工作区改动后再继续。"] : [],
    };
  },
  PendingInteractions: () => [],
  AgentPatch: () => null,
  StopGoal: (_dir: string, id: string) => {
    const g = mockGoals[id];
    if (!g || g.status !== "running") return false;
    g.status = "cancelled";
    g.finished_at = iso(0);
    g.updated_at = iso(0);
    return true;
  },
  Steer: () => {},
  FollowUp: () => {},
  Cancel: () => {},
  Queue: (_dir: string, id: string) => (id === "s4" ? { steering: [], followup: [{ id: "q1", session_id: id, kind: "followup", text: "Also check the bwrap timeout path on Linux." }] } : { steering: [], followup: [] }),
  RemoveQueueItem: () => true,
  ClearQueue: () => {},
  AnswerApproval: (_dir: string, _id: string, _approvalId: string, approved: boolean) => {
    if (!approved) return;
    setTimeout(() => {
      emit("sessionEvent", {
        directory: DIR, sessionId: "s1", kind: "event",
        event: { seq: 130, session_id: "s1", timestamp: iso(0), type: "ask_required", payload: {
          ask_id: "ask-demo",
          question: "Should the palette remember recently used sessions per workspace?",
          options: ["Yes, persist per workspace", "Remember for this session only", "No, keep it simple"],
          multiple: false,
          allow_other: true,
        } },
      });
    }, 300);
  },
  AnswerAsk: (_dir: string, _id: string, askId: string) => {
    setTimeout(() => {
      emit("sessionEvent", { directory: DIR, sessionId: "s1", kind: "event", event: { seq: 131, session_id: "s1", timestamp: iso(0), type: "ask_resolved", payload: { ask_id: askId } } });
    }, 150);
  },
  ModelsCatalog: () => catalog,
  SetModel: (_d: string, _s: string, provider: string, model: string) => ({ provider, id: model }),
  SetMode: (_d: string, _s: string, mode: string) => mode,
  SetEffort: (_d: string, _s: string, level: string) => level,
  Compact: () => ({ head_event_id: "cmp-1" }),
  Fork: (_dir: string, id: string, _msg: string, title: string) => {
    const src = sessions.find((s) => s.id === id);
    const forked: T.Session = { ...(src as T.Session), id: "fork-" + Math.random().toString(36).slice(2, 7), title: title || `${src?.title || "Session"} (fork)`, parent_session: id, created_at: iso(0), updated_at: iso(0) };
    sessions = [forked, ...sessions];
    return forked;
  },
  Clone: (dir: string, id: string) => handlers.Fork(dir, id, "", ""),
  RewindPreview: (_d: string, id: string, msg: string) => ({
    session_id: id, target_message_id: msg, can_rewind: true,
    files: [
      { path: "src/components/CommandPalette.tsx", action: "restore" },
      { path: "src/lib/fuzzy.ts", action: "delete" },
      { path: "tests/palette.test.ts", action: "restore" },
    ],
    note: "Shell commands and external side effects cannot be reverted by session rewind.",
  }),
  Rewind: () => ({ restored_files: 3 }),
  ExportSession: () => "/Users/demo/Documents/mote-session.md",
  SessionUsage: (_d: string, id: string) => ({
    turns: id === "s1" ? 3 : 1,
    usage: id === "s1"
      ? { input_tokens: 48210, output_tokens: 6120, cache_read_tokens: 18400, cache_write_tokens: 2200, reasoning_tokens: 1840, cost_usd: 0.0842 }
      : { input_tokens: 12400, output_tokens: 1800, cost_usd: 0.012 },
  }),
  Traces: () => [],
  RuntimeAudit: () => [],
  Agents: (_d: string, id: string) => sessions.filter((s) => s.parent_session === id && s.agent_profile),
  AgentReport: (_d: string, _id: string, agentId: string) => ({
    session: sessions.find((s) => s.id === agentId) as T.Session,
    messages: [
      { id: "am1", session_id: agentId, role: "user", content: "Summarize workspace conventions from AGENTS.md and package.json.", created_at: iso(-1000 * 60 * 9) },
      { id: "am2", session_id: agentId, role: "assistant", content: "**Conventions found**\n\n- pnpm only (lockfile is pnpm-lock.yaml).\n- Components live in `src/components` as PascalCase files.\n- Tests are colocated under `tests/` and run with `vitest`.\n- `pnpm test` and `pnpm typecheck` are required before finishing.", created_at: iso(-1000 * 60 * 8) },
    ],
  }),
  SteerAgent: () => {},
  StopAgent: () => true,
  Artifacts: (_d: string, id: string) => [
    ...demoUploads.filter((a) => a.session_id === id),
    { id: "art-xlsx-demo", session_id: id, name: "q4-sales-report.xlsx", path: "artifacts/q4-sales-report.xlsx", kind: "output", size: 42680, sha256: "b1c2d3e4", created_at: iso(-1000 * 60 * 8) },
    { id: "art-html-demo", session_id: id, name: "kpi-dashboard.html", path: "artifacts/kpi-dashboard.html", kind: "output", size: 3240, sha256: "f1e2d3c4", created_at: iso(-1000 * 60 * 5) },
    { id: "art-pdf-demo", session_id: id, name: "palette-spec.pdf", path: "mote-upload-demo/palette-spec.pdf", kind: "input", size: 2481638, sha256: "c0ffee01", created_at: iso(-1000 * 60 * 23) },
    { id: "art-notes-demo", session_id: id, name: "keyboard-notes.txt", path: "mote-upload-demo/keyboard-notes.txt", kind: "input", size: 1862, sha256: "c0ffee02", created_at: iso(-1000 * 60 * 23) },
    { id: "art1", session_id: id, name: "palette-benchmark.md", path: "artifacts/palette-benchmark.md", kind: "output", size: 1824, sha256: "a1b2c3d4", created_at: iso(-1000 * 60 * 6) },
  ],
  PickUpload: () => { throw new Error("Demo mode: uploads are disabled"); },
  UploadFile: () => { throw new Error("Demo mode: uploads are disabled"); },
  ArtifactPreview: (_d: string, _id: string, artifactId: string) => {
    if (artifactId === "art-xlsx-demo") {
      return {
        name: "q4-sales-report.xlsx", binary: false, truncated: false, size: 42680, kind: "spreadsheet", text: "",
        sheets: [
          {
            name: "月度营收汇总",
            totalRows: 5,
            totalCols: 5,
            rows: [
              ["月份", "华东区(万)", "华南区(万)", "华北区(万)", "同比增速"],
              ["2026-10", "1,280.4", "964.2", "742.0", "+14.2%"],
              ["2026-11", "1,412.8", "1,028.5", "815.6", "+18.6%"],
              ["2026-12", "1,695.0", "1,190.3", "924.8", "+22.4%"],
              ["Q4 合计", "4,388.2", "3,183.0", "2,482.4", "+18.8%"],
            ],
          },
          {
            name: "重点客户明细",
            totalRows: 4,
            totalCols: 4,
            rows: [
              ["客户名称", "签约产品", "合同额(万)", "审批状态"],
              ["星海科技", "企业数据平台", "420.0", "已归档"],
              ["远景制造", "智能质检套件", "315.5", "待财务复核"],
              ["华铭金融", "合规风控引擎", "580.0", "已审批"],
            ],
          },
        ],
      };
    }
    if (artifactId === "art-html-demo") {
      return {
        name: "kpi-dashboard.html", binary: false, truncated: false, size: 3240, kind: "html",
        text: `<!doctype html><html><body style="font-family:-apple-system,sans-serif;padding:16px;background:#faf9f8;color:#1f2328"><h3 style="margin:0 0 12px;color:#c7000b">Q4 业务核心指标看板</h3><div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px"><div style="background:#fff;border:1px solid #e7e4e2;border-radius:10px;padding:12px"><div style="font-size:12px;color:#7b7d86">总营收</div><div style="font-size:22px;font-weight:700;margin-top:4px">¥1.005 亿</div><div style="font-size:12px;color:#15803d;margin-top:2px">+18.8% YoY</div></div><div style="background:#fff;border:1px solid #e7e4e2;border-radius:10px;padding:12px"><div style="font-size:12px;color:#7b7d86">审批平均耗时</div><div style="font-size:22px;font-weight:700;margin-top:4px">1.4 小时</div><div style="font-size:12px;color:#15803d;margin-top:2px">-42% 环比提速</div></div><div style="background:#fff;border:1px solid #e7e4e2;border-radius:10px;padding:12px"><div style="font-size:12px;color:#7b7d86">自动化任务</div><div style="font-size:22px;font-weight:700;margin-top:4px">98.6%</div><div style="font-size:12px;color:#4b4d55;margin-top:2px">成功率 (142 次)</div></div></div></body></html>`,
      };
    }
    if (artifactId === "art-pdf-demo") {
      return {
        name: "palette-spec.pdf", binary: false, truncated: false, size: 2481638, kind: "pdf",
        dataUrl: "data:application/pdf;base64,JVBERi0xLjQKMSAwIG9iago8PCAvVHlwZSAvQ2F0YWxvZyAvUGFnZXMgMiAwIFIgPj4KZW5kb2JqCjIgMCBvYmoKPDwgL1R5cGUgL1BhZ2VzIC9LaWRzIFszIDAgUl0gL0NvdW50IDEgPj4KZW5kb2JqCjMgMCBvYmoKPDwgL1R5cGUgL1BhZ2UgL1BhcmVudCAyIDAgUiAvTWVkaWFCb3ggWzAgMCA1OTUgODQyXSAvUmVzb3VyY2VzIDw8IC9Gb250IDw8IC9GMSA0IDAgUiA+PiA+PiAvQ29udGVudHMgNSAwIFIgPj4KZW5kb2JqCjQgMCBvYmoKPDwgL1R5cGUgL0ZvbnQgL1N1YnR5cGUgL1R5cGUxIC9CYXNlRm9udCAvSGVsdmV0aWNhID4+CmVuZG9iago1IDAgb2JqCjw8IC9MZW5ndGggMjM2ID4+CnN0cmVhbQpCVCAvRjEgMjAgVGYgNzIgNzYwIFRkIChBdXJvcmEgQ29tbWFuZCBQYWxldHRlIFNwZWMpIFRqIEVUCkJUIC9GMSAxMSBUZiA3MiA3MzAgVGQgKFNob3J0Y3V0OiBDbWQvQ3RybCtLICAgR3JvdXBzOiBjb21tYW5kcywgc2Vzc2lvbnMsIGZpbGVzKSBUaiBFVApCVCAvRjEgMTEgVGYgNzIgNzEyIFRkIChGdXp6eSBtYXRjaDogc3Vic2VxdWVuY2Ugc2NvcmluZyB3aXRoIHdvcmQtYm91bmRhcnkgYm9udXMuKSBUaiBFVAplbmRzdHJlYW0KZW5kb2JqCnhyZWYKMCA2CjAwMDAwMDAwMDAgNjU1MzUgZiAKMDAwMDAwMDAwOSAwMDAwMCBuIAowMDAwMDAwMDU4IDAwMDAwIG4gCjAwMDAwMDAxMTUgMDAwMDAgbiAKMDAwMDAwMDI0MSAwMDAwMCBuIAowMDAwMDAwMzExIDAwMDAwIG4gCnRyYWlsZXIKPDwgL1NpemUgNiAvUm9vdCAxIDAgUiA+PgpzdGFydHhyZWYKNTk4CiUlRU9GCg==",
      };
    }
    if (artifactId === "art-notes-demo") {
      return {
        name: "keyboard-notes.txt", binary: false, truncated: false, size: 1862, kind: "text",
        text: "Palette keyboard notes\n\n- Cmd/Ctrl+K toggles the palette from anywhere\n- Up/Down moves through grouped results\n- Enter runs the highlighted item\n- Tab switches between Commands, Sessions and Files\n- Esc closes the palette\n",
      };
    }
    if (artifactId.startsWith("up-")) {
      const item = demoUploads.find((a) => a.id === artifactId);
      return { name: item?.name || "attachment", binary: false, truncated: false, size: item?.size || 0, kind: "text", text: demoUploadTexts[artifactId] || "(preview unavailable in demo mode)" };
    }
    if (artifactId === "art1") {
      return { name: "palette-benchmark.md", binary: false, truncated: false, size: 1824, text: "# Palette latency benchmark\n\n| Dataset | Items | p50 | p95 |\n| --- | --- | --- | --- |\n| Sessions | 120 | 1.1 ms | 2.4 ms |\n| Files | 4,800 | 3.8 ms | 7.9 ms |\n| Commands | 64 | 0.4 ms | 0.9 ms |\n\nAll measurements on an Apple M3 Pro with warm caches. Fuzzy scoring is the dominant cost for file results; pre-lowercasing candidates cut p95 by 38%.\n" };
    }
    return { name: "commands-spec.json", binary: false, truncated: false, size: 642, text: JSON.stringify({ shortcut: "Mod+K", groups: ["commands", "sessions", "files"], maxResults: 24, recencyWeight: 0.35, keyboard: { navigate: ["ArrowUp", "ArrowDown"], select: "Enter", close: "Escape" } }, null, 2) };
  },
  SaveArtifact: () => "/Users/demo/Downloads/artifact",
  OpenArtifact: (_dir: string, _id: string, _artifactId: string, name: string) => `/Users/demo/workspace/${name || "artifact"}`,
  RevealArtifact: (_dir: string, _id: string, _artifactId: string, name: string) => `/Users/demo/workspace/${name || "artifact"}`,
  PickImages: () => [],
  PickAttachments: () => [
    { name: "design-review.pdf", mimeType: "application/pdf", size: 1843200, path: "/Users/demo/Documents/design-review.pdf", image: false },
    { name: "release-notes.md", mimeType: "text/markdown", size: 3204, path: "/Users/demo/Documents/release-notes.md", image: false },
  ],
  UploadAttachment: (_dir: string, id: string, path: string) => {
    const name = (path.split(/[\\/]/).pop() || path) || "attachment";
    const existing = [...demoUploads].reverse().find((a) => a.name === name && a.session_id === id);
    if (existing) return existing;
    const artifact: T.Artifact = {
      id: "up-" + Math.random().toString(36).slice(2, 7), session_id: id, name, path: `mote-upload-${Math.random().toString(36).slice(2, 6)}/${name}`,
      kind: "input", size: DEMO_PICK_SIZES[name] || 2048, sha256: "demo" + Math.random().toString(16).slice(2, 8), created_at: iso(0),
    };
    demoUploads.push(artifact);
    demoUploadTexts[artifact.id] = name.endsWith(".pdf") ? "PDF preview" : `Demo preview of ${name}\n\nThis file was attached to the message and copied into the session workspace so the agent can read it with its tools.`;
    return artifact;
  },
  FileToAttachment: () => { throw new Error("Demo mode: attachments are disabled"); },
  FileToImageAttachment: () => { throw new Error("Demo mode: attachments are disabled"); },

  Providers: () => providersState,
  SaveProvider: (input: T.ProviderInput) => {
    if (input.remove) {
      providersState.providers = providersState.providers.filter((p) => p.id !== input.id);
    } else {
      const existing = providersState.providers.find((p) => p.id === input.id);
      const next: T.ProviderView = {
        id: input.id, displayName: input.id, kind: input.kind || existing?.kind || "openai", baseURL: input.baseURL || "", model: input.model || "",
        apiKeyEnv: input.apiKeyEnv || "", reasoningEffort: input.reasoningEffort || "", hasKey: Boolean(input.apiKey) || Boolean(existing?.hasKey),
        keyless: input.requiresAPIKey === false, configured: true, isDefault: Boolean(input.makeDefault) || Boolean(existing?.isDefault), builtin: providersState.builtins.some((b) => b.id === input.id), custom: !providersState.builtins.some((b) => b.id === input.id),
        maxTokens: input.maxTokens || 32768, contextWindow: input.contextWindow || 128000, thinkingBudget: input.thinkingBudget || 0, prices: input.prices,
        models: existing?.models || [input.model || ""], defaultModel: input.model || "", credentialSet: Boolean(input.apiKey) || Boolean(existing?.credentialSet),
      };
      if (!next.builtin) next.displayName = input.id;
      if (input.makeDefault) {
        providersState.default = input.id;
        providersState.providers = providersState.providers.map((p) => ({ ...p, isDefault: p.id === input.id }));
      }
      if (existing) providersState.providers = providersState.providers.map((p) => (p.id === input.id ? next : p));
      else providersState.providers = [...providersState.providers, next];
    }
    return providersState;
  },
  SetDefaultProvider: (id: string) => {
    providersState.default = id;
    providersState.providers = providersState.providers.map((p) => ({ ...p, isDefault: p.id === id }));
    return providersState;
  },
  TestProvider: (input: T.ProviderInput) => ({ ok: true, status: 200, message: "Connection successful", endpoint: `${input.baseURL || "https://api.deepseek.com/v1"}/chat/completions`, latencyMs: 342, model: input.model || "deepseek-flash" }),
  ReadSettings: () => ({ ...runtimeSettings }),
  SaveSettings: (s: T.RuntimeSettings) => {
    runtimeSettings = { ...s };
    return runtimeSettings;
  },
  RawConfig: () => JSON.stringify({ default_provider: "deepseek", show_thoughts: true, profiles: { deepseek: { provider: "deepseek", base_url: "https://api.deepseek.com/v1", model: "deepseek-flash", api_key_env: "DEEPSEEK_API_KEY", reasoning_effort: "high", max_tokens: 32768, context_window: 1000000 } }, permissions: { mode: "auto", allow: ["run_command(git status)"], deny: ["write_file(.env*)"], protected_paths: ["~/.ssh/**"] }, sandbox: { mode: "workspace-write", require: true }, agent: { max_turns: 50, turn_timeout_sec: 600, compact_threshold: 100000, system_prompt_file: "~/.config/mote/AGENTS.md" }, web: { fetch_enabled: true, search_provider: "duckduckgo", browser_enabled: true, browser_binary: "agent-browser" }, plugins: { enabled: true }, mcp_servers: { filesystem: { enabled: true, transport: "stdio", command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem"] } } }, null, 2),
  SaveRawConfig: (t: string) => t,

  MCPState: () => ({ servers: mcpServers, runtimeOk: true, configPath: "~/.config/mote/config.json" }),
  SaveMCPServer: (srv: T.MCPServer) => {
    const existing = mcpServers.find((m) => m.name === srv.name);
    if (existing) {
      mcpServers = mcpServers.map((m) => (m.name === srv.name ? { ...m, ...srv, connected: srv.enabled ? m.connected : false, inRuntime: srv.enabled } : m));
    } else {
      mcpServers = [...mcpServers, { ...srv, connected: true, toolCount: 4, inRuntime: srv.enabled }];
    }
  },
  DeleteMCPServer: (name: string) => {
    mcpServers = mcpServers.filter((m) => m.name !== name);
  },
  MCPRefresh: () => {},
  MCPLogin: (_dir: string, name: string) => {
    mcpServers = mcpServers.map((m) => (m.name === name ? { ...m, connected: true, authRequired: false } : m));
    return "OAuth authorization stored";
  },
  MCPLogout: (_dir: string, name: string) => {
    mcpServers = mcpServers.map((m) => (m.name === name ? { ...m, connected: false } : m));
    return "Removed OAuth authorization";
  },

  SkillsLibrary: (_dir: string) => ({ skills, userDir: "~/.config/mote/skills", workspaceDir: `${DIR}/.mote/skills`, workspaceTrusted: true }),
  SaveSkill: (_dir: string, scope: string, name: string, description: string, body: string) => {
    const content = `---\nname: "${name}"\ndescription: "${description}"\n---\n\n${body}\n`;
    const existing = skills.find((s) => s.name === name && (s.scope === "user" || s.scope === "workspace") && s.editable);
    const rec: T.SkillRecord = {
      name, description, dir: existing?.dir || name, path: scope === "user" ? `~/.config/mote/skills/${name}/SKILL.md` : `${DIR}/.mote/skills/${name}/SKILL.md`,
      source: scope, scope, editable: true, loaded: true, enabled: true, content,
    };
    if (existing) skills = skills.map((s) => (s === existing ? rec : s));
    else skills = [...skills, rec];
    return rec;
  },
  DeleteSkill: (_dir: string, scope: string, folder: string) => {
    skills = skills.filter((s) => !(s.dir === folder && s.scope === scope));
  },
  SetSkillEnabled: (_dir: string, name: string, enabled: boolean) => {
    skills = skills.map((s) =>
      s.name.toLowerCase() === name.toLowerCase() || s.dir.toLowerCase() === name.toLowerCase()
        ? { ...s, enabled, loaded: enabled }
        : s,
    );
    return { skills, userDir: "~/.config/mote/skills", workspaceDir: `${DIR}/.mote/skills`, workspaceTrusted: true };
  },
  ScanClaudeSkills: () => [],
  ImportClaudeSkills: () => ({ imported: [], skipped: [], errors: [] }),

  RulesState: (_dir: string) => ({
    globalPath: "~/.config/mote/AGENTS.md",
    globalContent: globalRules,
    globalConfigured: true,
    useCustomFile: false,
    workspaceDir: DIR,
    workspaceTrusted: true,
    maxProjectBytes: 32768,
    workspaceFiles: ["MOTE.md", "AGENTS.md", "AGENTS.override.md", "CLAUDE.md"].map((name) => ({
      name, path: `${DIR}/${name}`, exists: name in workspaceRules, size: (workspaceRules[name] || "").length, content: workspaceRules[name] || "",
    })),
  }),
  SaveGlobalRules: (text: string) => {
    globalRules = text;
  },
  SaveWorkspaceRule: (_dir: string, name: string, text: string) => {
    workspaceRules[name] = text;
    files[name] = text;
  },
  DeleteWorkspaceRule: (_dir: string, name: string) => {
    delete workspaceRules[name];
    delete files[name];
  },
  CustomCommands: () => customCommands,
  SaveCustomCommand: (_dir: string, scope: string, name: string, description: string, body: string) => {
    const content = `---\nname: "${name}"\ndescription: "${description}"\n---\n\n${body}\n`;
    const path = scope === "workspace" ? `${DIR}/.mote/commands/${name}.md` : `~/.config/mote/commands/${name}.md`;
    const rec: T.CustomCommandView = { name, description, content, path, scope, editable: true };
    if (customCommands.some((c) => c.name === name && c.scope === scope)) {
      customCommands = customCommands.map((c) => (c.name === name && c.scope === scope ? rec : c));
    } else {
      customCommands = [...customCommands, rec];
    }
    return rec;
  },
  DeleteCustomCommand: (_dir: string, scope: string, name: string) => {
    customCommands = customCommands.filter((c) => !(c.name === name && (c.scope || "user") === scope));
  },
  Memories: () => demoMemories,
  SaveMemory: (mem: T.Memory) => {
    const saved: T.Memory = { ...mem, id: mem.id || "mem-" + Math.random().toString(36).slice(2, 7), createdAt: mem.createdAt || Date.now(), updatedAt: Date.now() };
    if (demoMemories.some((m) => m.id === saved.id)) demoMemories = demoMemories.map((m) => (m.id === saved.id ? saved : m));
    else demoMemories = [...demoMemories, saved];
    return saved;
  },
  DeleteMemory: (id: string) => {
    demoMemories = demoMemories.filter((m) => m.id !== id);
  },
  ProjectMemories: (dir: string) => demoProjectMemories[dir] ?? [],
  SaveProjectMemory: (dir: string, mem: T.Memory) => {
    const list = demoProjectMemories[dir] ?? [];
    const saved: T.Memory = { ...mem, id: mem.id || "mem-" + Math.random().toString(36).slice(2, 7), createdAt: mem.createdAt || Date.now(), updatedAt: Date.now() };
    demoProjectMemories = {
      ...demoProjectMemories,
      [dir]: list.some((m) => m.id === saved.id) ? list.map((m) => (m.id === saved.id ? saved : m)) : [...list, saved],
    };
    return saved;
  },
  DeleteProjectMemory: (dir: string, id: string) => {
    demoProjectMemories = { ...demoProjectMemories, [dir]: (demoProjectMemories[dir] ?? []).filter((m) => m.id !== id) };
  },
  SaveTextFile: (_defaultName: string, _content: string) => "/Users/demo/Documents/plan.md",

  Files: (_dir: string, path: string) => {
    const clean = path.replace(/^\.\//, "") || ".";
    if (dirEntries[clean]) return dirEntries[clean];
    // derive entries from files map for newly created paths
    const prefix = clean === "." ? "" : clean + "/";
    const seen = new Map<string, T.Entry>();
    for (const key of Object.keys(files)) {
      if (!key.startsWith(prefix)) continue;
      const rest = key.slice(prefix.length);
      const first = rest.split("/")[0];
      if (!first) continue;
      const isDir = rest.includes("/");
      seen.set(first, { name: first, path: prefix + first, directory: isDir });
    }
    return Array.from(seen.values()).sort((a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name));
  },
  Preview: (_dir: string, path: string) => {
    const text = files[path];
    if (text === undefined) throw new Error(`file not found: ${path}`);
    return { text, rows: [], binary: false, partial: false, revision: "rev-" + text.length + "-" + hash(text) };
  },
  SaveFile: (_dir: string, path: string, _revision: string, text: string) => {
    files[path] = text;
  },
  CreateFile: (_dir: string, path: string, text: string) => {
    files[path] = text;
  },
  DeleteFile: (_dir: string, path: string) => {
    delete files[path];
  },
  RenameFile: (_dir: string, oldPath: string, newPath: string) => {
    if (oldPath in files) {
      files[newPath] = files[oldPath];
      delete files[oldPath];
    }
  },
  SearchFiles: (_dir: string, query: string, limit: number) => {
    const q = query.toLowerCase();
    const out: T.SearchMatch[] = [];
    for (const [path, content] of Object.entries(files)) {
      if (path.toLowerCase().includes(q)) out.push({ path, text: path, kind: "name" });
      content.split("\n").forEach((line, i) => {
        if (line.toLowerCase().includes(q)) out.push({ path, line: i + 1, text: line.trim().slice(0, 160), kind: "content" });
      });
    }
    return out.slice(0, limit || 100);
  },
  ListFiles: () => Object.keys(files).sort(),
  Changes: (_dir: string, _id: string) => ({
    git: true,
    branch: "feat/agent-desktop",
    changes: [
      { file: "src/components/CommandPalette.tsx", status: "modified", additions: 34, deletions: 8, patch: PATCH_PALETTE },
      { file: "src/lib/fuzzy.ts", status: "added", additions: 20, deletions: 0, patch: PATCH_FUZZY },
      { file: "src/App.tsx", status: "modified", additions: 21, deletions: 3, patch: `diff --git a/src/App.tsx b/src/App.tsx\n--- a/src/App.tsx\n+++ b/src/App.tsx\n@@ -1,9 +1,15 @@\n-import { useState } from "react";\n+import { useEffect, useState } from "react";\n import { Composer } from "./components/Composer";\n+import { CommandPalette } from "./components/CommandPalette";\n import { Sidebar } from "./components/Sidebar";\n \n export function App() {\n   const [query, setQuery] = useState("");\n+  const [paletteOpen, setPaletteOpen] = useState(false);\n+  useEffect(() => {\n+    const onKey = (e: KeyboardEvent) => {\n+      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {\n+        e.preventDefault();\n+        setPaletteOpen((v) => !v);\n+      }\n+    };\n+    window.addEventListener("keydown", onKey);\n+    return () => window.removeEventListener("keydown", onKey);\n+  }, []);\n   return (\n     <main className="app">\n       <Sidebar query={query} onQuery={setQuery} />\n       <Composer />\n+      <CommandPalette open={paletteOpen} commands={[]} onClose={() => setPaletteOpen(false)} />\n     </main>\n   );\n }\n` },
    ],
    sessionChanges: [
      { snapshot_id: "sn1", message_id: "a2", path: "src/components/CommandPalette.tsx", status: "modified", additions: 34, deletions: 8, patch: PATCH_PALETTE },
      { snapshot_id: "sn2", message_id: "a2", path: "src/lib/fuzzy.ts", status: "added", additions: 20, deletions: 0, patch: PATCH_FUZZY },
      { snapshot_id: "sn3", message_id: "a2", path: "tests/palette.test.ts", status: "modified", additions: 12, deletions: 2, patch: `diff --git a/tests/palette.test.ts b/tests/palette.test.ts\n--- a/tests/palette.test.ts\n+++ b/tests/palette.test.ts\n@@ -1,7 +1,17 @@\n import { describe, expect, it } from "vitest";\n import { fuzzyMatch } from "../src/lib/fuzzy";\n \n describe("fuzzyMatch", () => {\n   it("matches subsequences and rewards word boundaries", () => {\n-    expect(fuzzyMatch("cp", "CommandPalette")).toBeTruthy();\n+    const result = fuzzyMatch("cp", "CommandPalette");\n+    expect(result).not.toBeNull();\n+    expect(result!.positions).toEqual([0, 7]);\n   });\n+\n+  it("returns null when characters are missing", () => {\n+    expect(fuzzyMatch("xyz", "CommandPalette")).toBeNull();\n+  });\n+\n+  it("prefers adjacent runs", () => {\n+    const a = fuzzyMatch("pal", "CommandPalette")!;\n+    const b = fuzzyMatch("pal", "p-a-l-e-t-t-e")!;\n+    expect(a.score).toBeGreaterThan(b.score);\n+  });\n });\n` },
    ],
  }),
  ChangesSummary: (dir: string, id: string) => {
    const cs = handlers.Changes(dir, id) as T.ChangeSet;
    return {
      git: Boolean(cs.git),
      changes: (cs.changes || []).length,
      sessionChanges: (cs.sessionChanges || []).length,
    };
  },
  SessionDiff: (_d: string, id: string) => ({ session_id: id, files: (handlers.Changes(_d, id) as T.ChangeSet).sessionChanges || [] }),
  Hunks: (_d: string, file: string) => {
    if (file !== "src/components/CommandPalette.tsx") return [];
    const parts = PATCH_PALETTE.split("\n@@ ");
    return parts.slice(1, 3).map((part) => ({ revision: "hunk-rev-1", patch: parts[0] + "\n@@ " + part }));
  },
  ApplyHunk: () => {},
  StageFile: () => {},
  UnstageFile: () => {},
  RevertFile: () => {},
  Commit: () => "a1b2c3d",
  CommitStaged: () => "e4f5a6b",
  CreatePR: () => "https://github.com/aurora-labs/aurora/pull/42",
  GitFetch: () => "fetched",
  GitPull: () => "up to date",
  GitPush: () => "pushed",
  GitBranchChanges: (dir: string) => ({ base: "main", changes: (handlers.Changes(dir, "") as T.ChangeSet).changes || [] }),
  GitPRStatus: () => ({
    available: true,
    number: 42,
    state: "OPEN",
    title: "Add streaming command palette with fuzzy search",
    url: "https://github.com/aurora-labs/aurora/pull/42",
    mergeStateStatus: "CLEAN",
    checks: [
      { name: "build", status: "COMPLETED", conclusion: "SUCCESS" },
      { name: "test", status: "COMPLETED", conclusion: "SUCCESS" },
      { name: "lint", status: "IN_PROGRESS" },
    ],
  }),
  GitHistory: () => ({
    current: "feat/agent-desktop",
    head: "c1f2e3d4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0",
    branches: ["main", "feat/agent-desktop", "fix/auth-flake"],
    remotes: ["origin"],
    upstream: "origin/feat/agent-desktop",
    ahead: 2,
    behind: 1,
    history: [
      { hash: "c1f2e3d4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0", subject: "feat: add fuzzy command palette with grouped results", author: "Mira Chen", date: iso(-1000 * 60 * 40) },
      { hash: "b2e3f4a5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1", subject: "refactor: extract sidebar session list into hook", author: "Devon Park", date: iso(-1000 * 60 * 60 * 6) },
      { hash: "a3f4e5d6c7b8a9f0e1d2c3b4a5f6e7d8c9b0a1f2", subject: "fix: stabilize auth refresh timer isolation", author: "Mira Chen", date: iso(-1000 * 60 * 60 * 26) },
      { hash: "d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3", subject: "chore: upgrade vitest to 3.2", author: "Sasha Ivanov", date: iso(-1000 * 60 * 60 * 50) },
      { hash: "e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4", subject: "docs: add release verification checklist", author: "Devon Park", date: iso(-1000 * 60 * 60 * 74) },
    ],
  }),
  CompareGit: () => PATCH_PALETTE,
  SwitchBranch: (_d: string, name: string) => {
    workspaces = workspaces.map((w) => (w.directory === DIR ? { ...w, branch: name, status: { ...w.status, branch: name } } : w));
  },

  TerminalOpen: (dir: string) => {
    const id = "term-" + Math.random().toString(36).slice(2, 7);
    termState[id] = { cwd: "aurora", dir: dir || DIR };
    setTimeout(() => {
      emit("terminalData", { id, data: b64("\x1b[38;5;141m➜\x1b[0m  \x1b[1maurora\x1b[0m \x1b[36mgit:(feat/agent-desktop)\x1b[0m ") });
    }, 60);
    return { id, title: "zsh", dir: dir || DIR };
  },
  TerminalWrite: (id: string, data: string) => {
    try {
      // xterm onData sends typed text directly (not base64); only output events are base64.
      const text = data;
      const state = termState[id] || { cwd: "aurora", dir: DIR };
      let buf = termBuffers[id] || "";
      let out = "";
      for (const ch of text) {
        if (ch === "\r" || ch === "\n") {
          if (ch === "\n" && out.endsWith("\r\n")) continue;
          out += "\r\n";
          const cmd = buf.trim();
          buf = "";
          if (cmd === "clear") {
            out += "\x1b[2J\x1b[H";
            continue;
          }
          const result = runFakeCommand(cmd, state);
          if (result) out += result + "\r\n";
          out += DEMO_PROMPT;
        } else if (ch === "\u007f" || ch === "\b") {
          if (buf.length) {
            buf = buf.slice(0, -1);
            out += "\b \b";
          }
        } else if (ch === "\u0003") {
          buf = "";
          out += "^C\r\n" + DEMO_PROMPT;
        } else if (ch >= " ") {
          buf += ch;
          out += ch;
        }
      }
      termBuffers[id] = buf;
      if (out) setTimeout(() => emit("terminalData", { id, data: b64(out) }), 12);
    } catch {
      /* ignore */
    }
  },
  TerminalResize: () => {},
  TerminalClose: () => {},

  Schedules: () => schedules,
  SaveSchedule: (task: T.Schedule) => {
    const saved: T.Schedule = { ...task, id: task.id || "sch-" + Math.random().toString(36).slice(2, 7), createdAt: task.createdAt || Date.now(), nextRunAt: task.enabled ? Date.now() + 1000 * 60 * 60 * 6 : 0 };
    if (schedules.some((s) => s.id === saved.id)) schedules = schedules.map((s) => (s.id === saved.id ? saved : s));
    else schedules = [...schedules, saved];
    return saved;
  },
  DeleteSchedule: (id: string) => {
    schedules = schedules.filter((s) => s.id !== id);
  },
  RunScheduleNow: (id: string) => {
    schedules = schedules.map((s) => (s.id === id ? { ...s, lastRunAt: Date.now(), lastStatus: "running" } : s));
  },
  ValidateCron: (expr: string) => {
    const fields = expr.trim().split(/\s+/);
    if (fields.length !== 5) throw new Error("cron expression must have 5 fields (minute hour day month weekday)");
    if (!/^[\d*/,\-]+$/.test(fields[0])) throw new Error("minute: invalid field");
    const next = new Date(now + 1000 * 60 * 60);
    next.setMinutes(0, 0, 0);
    return next.getTime();
  },
  OpenAtLogin: () => false,
  SetOpenAtLogin: () => {},

  Checkpoints: () => [
    { id: "cp1", at: now - 1000 * 60 * 24, prompt: "Before: Add streaming command palette with fuzzy search" },
    { id: "cp2", at: now - 1000 * 60 * 60 * 6, prompt: "Manual checkpoint" },
  ],
  PreviewCheckpoint: () => ({ revision: "cp-rev-1", partial: false, patch: PATCH_PALETTE }),
  RestoreCheckpoint: () => {},
  SaveCheckpoint: () => {},
  BrowserPreview: () => ({ pages: [] }),
  BrowserStatus: () => ({
    chrome: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    configuredBin: "agent-browser",
    resolvedBin: "/usr/local/bin/agent-browser",
    binaryAvailable: true,
    enabled: runtimeSettings.webBrowserEnabled,
    headed: runtimeSettings.webBrowserHeaded,
    persistProfile: runtimeSettings.webBrowserPersistProfile,
    autoConnect: runtimeSettings.webBrowserAutoConnect,
    cdp: runtimeSettings.webBrowserCdp,
    profileDir: runtimeSettings.webBrowserProfileDir || "~/.local/share/mote/browser-profile",
    profileExists: true,
    profileSizeBytes: 12 * 1024 * 1024,
  }),
  LaunchBrowserForLogin: () => {},
  ClearBrowserProfile: () => {},
  Notify: () => {},
  Badge: () => {},
  TakePendingNotification: () => null,
  MotePath: () => "/usr/local/bin/mote",
  WorkspaceAttachment: (_dir: string, path: string) => ({
    name: path.split("/").pop() || path,
    path,
    mimeType: "text/plain",
    size: 0,
  }),
  WorkspaceAttachmentPreview: (_dir: string, path: string) => ({
    name: path.split("/").pop() || path,
    path,
    mimeType: "text/plain",
    size: 0,
    kind: "text",
    text: "",
  }),
  AuditLog: () => ({ events: [], total: 0 }),
  ExportAudit: () => "",
};

function emptyStatus(): T.WorkspaceStatus {
  return { remotes: [], git: false, branch: "", changes: 0, trusted: false, projectConfig: false, projectFiles: [] };
}

function hash(text: string): string {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (Math.imul(31, h) + text.charCodeAt(i)) | 0;
  return Math.abs(h).toString(16).slice(0, 8);
}

let workspaces: T.WorkspaceInfo[] = [
  {
    directory: DIR, name: "aurora", trusted: true, branch: "feat/agent-desktop",
    status: { remotes: ["origin"], git: true, branch: "feat/agent-desktop", changes: 3, trusted: true, projectConfig: true, projectFiles: [".mote/config.json", "AGENTS.md", "MOTE.md"] },
  },
  {
    directory: DIR2, name: "atlas-api", trusted: true, branch: "main",
    status: { remotes: ["origin"], git: true, branch: "main", changes: 0, trusted: true, projectConfig: false, projectFiles: [] },
  },
];

export async function mockCall(method: string, ...args: any[]): Promise<any> {
  const fn = handlers[method];
  if (!fn) throw new Error(`Demo host does not implement ${method}`);
  // simulate a tiny bit of async latency for realistic loading states
  await new Promise((resolve) => setTimeout(resolve, 12));
  return fn(...args);
}
