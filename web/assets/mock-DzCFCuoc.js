const q=new Map,g=Date.now(),a=t=>new Date(g+t).toISOString();function S(t,e){for(const s of q.get(t)||[])try{s(e)}catch{}}function te(t,e){const s=q.get(t)||[];s.push(e),q.set(t,s)}const c="/Users/demo/Projects/aurora",Q="/Users/demo/Projects/atlas-api",h={"README.md":`# Aurora

A collaborative analytics workbench.

## Development

\`\`\`sh
pnpm install
pnpm dev
\`\`\`
`,"package.json":`{
  "name": "aurora",
  "private": true,
  "scripts": {
    "dev": "vite",
    "build": "tsc -b && vite build",
    "test": "vitest run"
  },
  "dependencies": {
    "react": "^19.0.0",
    "react-dom": "^19.0.0"
  }
}
`,"AGENTS.md":"# Repository Guidelines\n\n- Use pnpm, never npm.\n- Components live under `src/components` in PascalCase files.\n- Every hook must have a colocated test in `tests/`.\n- Run `pnpm test` and `pnpm typecheck` before finishing.\n",".mote/config.json":`{
  "permissions": { "mode": "auto" },
  "mcp_servers": {
    "filesystem": { "enabled": true }
  }
}
`,"src/App.tsx":`import { useState } from "react";
import { Composer } from "./components/Composer";
import { Sidebar } from "./components/Sidebar";

export function App() {
  const [query, setQuery] = useState("");
  return (
    <main className="app">
      <Sidebar query={query} onQuery={setQuery} />
      <Composer />
    </main>
  );
}
`,"src/main.tsx":`import { createRoot } from "react-dom/client";
import { App } from "./App";

createRoot(document.getElementById("root")!).render(<App />);
`,"src/lib/fuzzy.ts":`export interface Match {
  score: number;
  positions: number[];
}

/** Score a query against a candidate using subsequence matching. */
export function fuzzyMatch(query: string, candidate: string): Match | null {
  const q = query.toLowerCase();
  const c = candidate.toLowerCase();
  let qi = 0;
  let score = 0;
  const positions: number[] = [];
  for (let i = 0; i < c.length && qi < q.length; i++) {
    if (c[i] === q[qi]) {
      positions.push(i);
      score += i === 0 || c[i - 1] === "/" || c[i - 1] === " " ? 3 : 1;
      qi++;
    }
  }
  return qi === q.length ? { score, positions } : null;
}
`,"src/components/CommandPalette.tsx":`import { useEffect, useMemo, useState } from "react";
import { fuzzyMatch } from "../lib/fuzzy";

export interface Command {
  id: string;
  title: string;
  run: () => void;
}

export function CommandPalette({ open, commands, onClose }: { open: boolean; commands: Command[]; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const results = useMemo(() => {
    if (!query.trim()) return commands;
    return commands
      .map((command) => ({ command, match: fuzzyMatch(query, command.title) }))
      .filter((x): x is { command: Command; match: NonNullable<typeof x.match> } => x.match !== null)
      .sort((a, b) => b.match.score - a.match.score)
      .map((x) => x.command);
  }, [commands, query]);

  useEffect(() => {
    if (open) setQuery("");
  }, [open]);

  if (!open) return null;
  return (
    <div className="palette" role="dialog">
      <input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} />
      {results.map((command) => (
        <button key={command.id} onClick={() => { command.run(); onClose(); }}>
          {command.title}
        </button>
      ))}
    </div>
  );
}
`,"src/components/Composer.tsx":`import { useState } from "react";

export function Composer() {
  const [text, setText] = useState("");
  return (
    <form className="composer" onSubmit={(event) => event.preventDefault()}>
      <textarea value={text} onChange={(event) => setText(event.target.value)} />
      <button type="submit">Send</button>
    </form>
  );
}
`,"src/components/Sidebar.tsx":`export function Sidebar({ query, onQuery }: { query: string; onQuery: (value: string) => void }) {
  return (
    <aside className="sidebar">
      <input value={query} onChange={(event) => onQuery(event.target.value)} placeholder="Search" />
    </aside>
  );
}
`,"src/styles/app.css":`:root {
  color-scheme: dark;
  --bg: #0b0e16;
  --accent: #8b7cff;
}

.app {
  display: grid;
  grid-template-columns: 280px 1fr;
  min-height: 100vh;
}
`,"tests/palette.test.ts":`import { describe, expect, it } from "vitest";
import { fuzzyMatch } from "../src/lib/fuzzy";

describe("fuzzyMatch", () => {
  it("matches subsequences and rewards word boundaries", () => {
    const result = fuzzyMatch("cp", "CommandPalette");
    expect(result).not.toBeNull();
    expect(result!.positions).toEqual([0, 7]);
  });

  it("returns null when characters are missing", () => {
    expect(fuzzyMatch("xyz", "CommandPalette")).toBeNull();
  });
});
`,"tests/auth.test.ts":`import { describe, expect, it } from "vitest";

describe("refreshSession", () => {
  it("coalesces concurrent refreshes", async () => {
    expect(true).toBe(true);
  });
});
`},B={".":[{name:".mote",path:".mote",directory:!0},{name:"src",path:"src",directory:!0},{name:"tests",path:"tests",directory:!0},{name:"AGENTS.md",path:"AGENTS.md",directory:!1},{name:"package.json",path:"package.json",directory:!1},{name:"README.md",path:"README.md",directory:!1}],src:[{name:"components",path:"src/components",directory:!0},{name:"lib",path:"src/lib",directory:!0},{name:"styles",path:"src/styles",directory:!0},{name:"App.tsx",path:"src/App.tsx",directory:!1},{name:"main.tsx",path:"src/main.tsx",directory:!1}],"src/components":[{name:"CommandPalette.tsx",path:"src/components/CommandPalette.tsx",directory:!1},{name:"Composer.tsx",path:"src/components/Composer.tsx",directory:!1},{name:"Sidebar.tsx",path:"src/components/Sidebar.tsx",directory:!1}],"src/lib":[{name:"fuzzy.ts",path:"src/lib/fuzzy.ts",directory:!1}],"src/styles":[{name:"app.css",path:"src/styles/app.css",directory:!1}],tests:[{name:"auth.test.ts",path:"tests/auth.test.ts",directory:!1},{name:"palette.test.ts",path:"tests/palette.test.ts",directory:!1}],".mote":[{name:"config.json",path:".mote/config.json",directory:!1}]},z=`diff --git a/src/components/CommandPalette.tsx b/src/components/CommandPalette.tsx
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
 }`,N=`diff --git a/src/lib/fuzzy.ts b/src/lib/fuzzy.ts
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
+}`,U=new Map;let u=[{id:"s1",title:"Add streaming command palette with fuzzy search",workspace:c,provider:"deepseek",model:"deepseek-flash",permission_mode:"auto",created_at:a(-1e3*60*92),updated_at:a(-1e3*60*5)},{id:"s2",title:"Fix flaky auth refresh test",workspace:c,provider:"deepseek",model:"deepseek-v4-pro",permission_mode:"auto",created_at:a(-1e3*60*60*26),updated_at:a(-1e3*60*60*2)},{id:"s3",title:"Refactor settings into modular panels",workspace:c,provider:"anthropic",model:"claude-sonnet-4-20250514",permission_mode:"plan",created_at:a(-1e3*60*60*50),updated_at:a(-1e3*60*60*20)},{id:"s4",title:"Audit MCP startup timeout handling",workspace:c,provider:"deepseek",model:"deepseek-flash",created_at:a(-1e3*60*60*74),updated_at:a(-1e3*60*60*66)},{id:"s5",title:"Document release checklist",workspace:c,provider:"deepseek",model:"deepseek-chat",created_at:a(-1e3*60*60*150),updated_at:a(-1e3*60*60*144)},{id:"a1",title:"Summarize workspace conventions",workspace:c,provider:"deepseek",model:"deepseek-flash",parent_session:"s1",agent_profile:"explorer",created_at:a(-1e3*60*9),updated_at:a(-1e3*60*8)},{id:"x1",title:"Rotate staging API keys",workspace:Q,provider:"openai",model:"gpt-4.1",created_at:a(-1e3*60*60*30),updated_at:a(-1e3*60*60*4)}];const $=`

<attachments>
Attached files are stored in the workspace; read them with tools when needed.
[{"name":"palette-spec.pdf","mime":"application/pdf","size":2481638,"path":"mote-upload-demo/palette-spec.pdf","id":"art-pdf-demo"},{"name":"keyboard-notes.txt","mime":"text/plain","size":1862,"path":"mote-upload-demo/keyboard-notes.txt","id":"art-notes-demo"}]
</attachments>`,Y=`diff --git a/src/lib/fuzzy.ts b/src/lib/fuzzy.ts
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
`,D=[],L={},Z={"design-review.pdf":1843200,"release-notes.md":3204},H=[{id:"u1",session_id:"s1",role:"user",content:"Add a streaming command palette with fuzzy search. It should search sessions, files, and workspace commands, and feel instant."+$,created_at:a(-1e3*60*22)},{id:"a1",parent_id:"u1",session_id:"s1",role:"assistant",created_at:a(-1e3*60*22+3200),thinking:"The app already has a Sidebar and Composer. I should first inspect App.tsx and the existing keyboard handling, then grep for any palette stub before designing the fuzzy matcher.",content:"I'll inspect the app shell and look for any existing palette code first.",tool_calls:[{id:"tc1",name:"read_file",arguments:{path:"src/App.tsx"}},{id:"tc2",name:"grep",arguments:{pattern:"palette|CommandPalette",path:"src"}}]},{id:"t1",parent_id:"a1",session_id:"s1",role:"tool",created_at:a(-1e3*60*22+3800),tool_result:{tool_call_id:"tc1",name:"read_file",status:"ok",duration_ms:42,content:`1	import { useState } from "react";
2	import { Composer } from "./components/Composer";
3	import { Sidebar } from "./components/Sidebar";
4	
5	export function App() {
6	  const [query, setQuery] = useState("");
7	  return (
8	    <main className="app">
9	      <Sidebar query={query} onQuery={setQuery} />
10	      <Composer />
11	    </main>
12	  );
13	}
`}},{id:"t2",parent_id:"a1",session_id:"s1",role:"tool",created_at:a(-1e3*60*22+4300),tool_result:{tool_call_id:"tc2",name:"grep",status:"ok",duration_ms:28,content:"No matches for pattern: palette|CommandPalette"}},{id:"a2",parent_id:"t2",session_id:"s1",role:"assistant",created_at:a(-1e3*60*21+3e4),thinking:"No palette exists yet, so I'll add a pure fuzzy matcher in src/lib/fuzzy.ts, build CommandPalette.tsx with grouped results and full keyboard navigation, and wire Cmd/Ctrl+K in App.tsx. Tests should cover word-boundary scoring and missing characters.",content:"No palette exists yet. I'll add a small fuzzy matcher, build the palette component with keyboard navigation, and wire it to ⌘K.",tool_calls:[{id:"tc3",name:"apply_patch",arguments:{patch:Y}},{id:"tc4",name:"run_command",arguments:{command:"pnpm test"}}]},{id:"t3",parent_id:"a2",session_id:"s1",role:"tool",created_at:a(-1e3*60*21+33500),tool_result:{tool_call_id:"tc3",name:"apply_patch",status:"ok",duration_ms:84,content:"Applied patch to 3 files"}},{id:"t4",parent_id:"a2",session_id:"s1",role:"tool",created_at:a(-1e3*60*21+38e3),tool_result:{tool_call_id:"tc4",name:"run_command",status:"ok",duration_ms:1260,content:`
 RUN  v3.2.4 /Users/demo/Projects/aurora

 ✓ tests/palette.test.ts (3)
 ✓ tests/auth.test.ts (1)
 ✓ tests/fuzzy.test.ts (6)
 ✓ tests/boundary.test.ts (4)
 ✓ tests/parser.test.ts (2)
 ✓ tests/shortcut.test.ts (2)

 Test Files  6 passed (6)
      Tests  18 passed (18)
`}},{id:"a3",parent_id:"t4",session_id:"s1",role:"assistant",created_at:a(-1e3*60*5),content:`The command palette is implemented and wired to **⌘K / Ctrl+K**.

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

Next, I can add recency weighting for sessions if you want the list to adapt to your workflow.`}],J={s2:[{id:"s2u1",session_id:"s2",role:"user",content:"The auth refresh test flakes about 1 in 15 runs. Can you find the root cause and fix it?",created_at:a(-1e3*60*60*3)},{id:"s2a1",session_id:"s2",role:"assistant",content:"I traced the flake to a shared fake timer between tests: the second test advances timers before the first refresh promise settles. I'll isolate timers per test and await the pending refresh.",created_at:a(-1e3*60*60*2-2e4)}]},m={default:"deepseek",configDir:"~/.config/mote",configPath:"~/.config/mote/config.json",credentialsPath:"~/.config/mote/credentials.json",dataDir:"~/.local/share/mote",sessionDb:"~/.local/share/mote/mote.db",builtins:[{id:"deepseek",displayName:"DeepSeek",defaultUrl:"https://api.deepseek.com/v1",defaultModel:"deepseek-flash",models:["deepseek-flash","deepseek-v4-pro","deepseek-chat","deepseek-reasoner"],envVar:"DEEPSEEK_API_KEY",contextWindow:1e6},{id:"openai",displayName:"OpenAI",defaultUrl:"https://api.openai.com/v1",defaultModel:"gpt-4.1",models:["gpt-4.1","gpt-4.1-mini","gpt-4.1-nano","o4-mini","gpt-4o"],envVar:"OPENAI_API_KEY",contextWindow:128e3},{id:"anthropic",displayName:"Anthropic",defaultUrl:"https://api.anthropic.com",defaultModel:"claude-sonnet-4-20250514",models:["claude-sonnet-4-20250514","claude-opus-4-20250514","claude-3-5-haiku-20241022"],envVar:"ANTHROPIC_API_KEY",contextWindow:2e5}],providers:[{id:"anthropic",displayName:"Anthropic",kind:"anthropic",baseURL:"https://api.anthropic.com",model:"claude-sonnet-4-20250514",apiKeyEnv:"ANTHROPIC_API_KEY",reasoningEffort:"",hasKey:!1,keyless:!1,configured:!1,isDefault:!1,builtin:!0,custom:!1,maxTokens:32768,contextWindow:2e5,thinkingBudget:0,models:["claude-sonnet-4-20250514","claude-opus-4-20250514","claude-3-5-haiku-20241022"],defaultModel:"claude-sonnet-4-20250514",credentialSet:!1},{id:"deepseek",displayName:"DeepSeek",kind:"deepseek",baseURL:"https://api.deepseek.com/v1",model:"deepseek-flash",apiKeyEnv:"DEEPSEEK_API_KEY",reasoningEffort:"high",hasKey:!0,keyless:!1,configured:!0,isDefault:!0,builtin:!0,custom:!1,maxTokens:32768,contextWindow:1e6,thinkingBudget:0,prices:{input:.27,output:1.1,cache_read:.07},models:["deepseek-flash","deepseek-v4-pro","deepseek-chat","deepseek-reasoner"],defaultModel:"deepseek-flash",credentialSet:!0},{id:"ollama-local",displayName:"ollama-local",kind:"openai",baseURL:"http://127.0.0.1:11434/v1",model:"qwen2.5-coder:32b",apiKeyEnv:"",reasoningEffort:"",hasKey:!1,keyless:!0,configured:!0,isDefault:!1,builtin:!1,custom:!0,maxTokens:16384,contextWindow:128e3,thinkingBudget:0,models:["qwen2.5-coder:32b","llama3.3:70b"],defaultModel:"qwen2.5-coder:32b",credentialSet:!1},{id:"openai",displayName:"OpenAI",kind:"openai",baseURL:"https://api.openai.com/v1",model:"gpt-4.1",apiKeyEnv:"OPENAI_API_KEY",reasoningEffort:"",hasKey:!1,keyless:!1,configured:!1,isDefault:!1,builtin:!0,custom:!1,maxTokens:32768,contextWindow:128e3,thinkingBudget:0,models:["gpt-4.1","gpt-4.1-mini","gpt-4.1-nano","o4-mini","gpt-4o"],defaultModel:"gpt-4.1",credentialSet:!1}]},T={active:{provider:"deepseek",model:"deepseek-flash",thinking_level:"high"},providers:[{id:"anthropic",display_name:"Anthropic",kind:"anthropic",base_url:"https://api.anthropic.com",configured:!1,default_model:"claude-sonnet-4-20250514",models:[{id:"claude-sonnet-4-20250514",context_window:2e5},{id:"claude-opus-4-20250514",context_window:2e5},{id:"claude-3-5-haiku-20241022",context_window:2e5}]},{id:"deepseek",display_name:"DeepSeek",kind:"deepseek",base_url:"https://api.deepseek.com/v1",configured:!0,default_model:"deepseek-flash",models:[{id:"deepseek-flash",context_window:1e6,thinking_levels:["off","low","high","max"]},{id:"deepseek-v4-pro",context_window:1e6,thinking_levels:["off","high","max"]},{id:"deepseek-chat",context_window:128e3},{id:"deepseek-reasoner",context_window:128e3}]},{id:"ollama-local",display_name:"ollama-local",kind:"openai",base_url:"http://127.0.0.1:11434/v1",configured:!0,keyless:!0,default_model:"qwen2.5-coder:32b",models:[{id:"qwen2.5-coder:32b",context_window:128e3},{id:"llama3.3:70b",context_window:128e3}]},{id:"openai",display_name:"OpenAI",kind:"openai",base_url:"https://api.openai.com/v1",configured:!1,default_model:"gpt-4.1",models:[{id:"gpt-4.1",context_window:128e3},{id:"gpt-4.1-mini",context_window:128e3},{id:"o4-mini",context_window:2e5,thinking_levels:["low","medium","high"]}]}]};let x={defaultProvider:"deepseek",permissionsMode:"auto",allow:["run_command(git status)","run_command(git diff)"],ask:[],deny:["write_file(.env*)"],protectedPaths:["~/.ssh/**","~/.aws/**","~/.gnupg/**","~/.config/mote/credentials.json",".git/hooks/**"],allowPrivateNet:!0,sandboxMode:"workspace-write",sandboxRequire:!0,sandboxNoNetwork:!1,writeRoots:[],maxTurns:50,turnTimeoutSec:600,maxCostUsd:0,compactThreshold:1e5,maxParallelAgents:4,maxSubagentDepth:2,maxParallelTools:4,showThoughts:!0,webFetchEnabled:!0,webSearchProvider:"duckduckgo",webBrowserEnabled:!0,webBrowserBinary:"agent-browser",pluginsEnabled:!0},f=[{name:"filesystem",enabled:!0,transport:"stdio",command:"npx",args:["-y","@modelcontextprotocol/server-filesystem",c],url:"",requireConfirmation:!1,deferred:!1,required:!1,timeoutSec:20,connected:!0,toolCount:11,inRuntime:!0},{name:"github",enabled:!0,transport:"http",command:"",args:[],url:"https://mcp.github.example/http",requireConfirmation:!0,deferred:!0,required:!1,timeoutSec:30,connected:!1,toolCount:0,statusError:"connection timed out after 30s",inRuntime:!0},{name:"postgres",enabled:!1,transport:"stdio",command:"uvx",args:["mcp-server-postgres","postgres://localhost/analytics"],url:"",requireConfirmation:!0,deferred:!0,required:!1,timeoutSec:15,connected:!1,toolCount:0,inRuntime:!1}],k=[{name:"changelog",description:"Turn merged commits into a polished changelog section grouped by type.",dir:"changelog",path:"~/.config/mote/skills/changelog/SKILL.md",source:"user",scope:"user",editable:!0,loaded:!0,content:`---
name: "changelog"
description: "Turn merged commits into a polished changelog section grouped by type."
---

Inspect recent commits with git log, group them into Features, Fixes, and Internal, and write a concise changelog entry with PR links when available.
`},{name:"codereview",description:"Review a diff for correctness, regressions, and missing tests.",dir:"codereview",path:"~/.config/mote/skills/codereview/SKILL.md",source:"user",scope:"user",editable:!0,loaded:!0,content:`---
name: "codereview"
description: "Review a diff for correctness, regressions, and missing tests."
---

Read the current diff, trace affected call sites, and report findings ordered by severity with exact file and line references. Do not edit code unless asked.
`},{name:"release-notes",description:"Draft release notes and a verification checklist for this repository.",dir:"release-notes",path:`${c}/.mote/skills/release-notes/SKILL.md`,source:"workspace",scope:"workspace",editable:!0,loaded:!0,content:`---
name: "release-notes"
description: "Draft release notes and a verification checklist for this repository."
---

Collect merged changes since the last tag, summarize user-facing impact, and include a short verification checklist.
`},{name:"office-docs",description:"Shared Office document toolkit from ~/.agents/skills.",dir:"office-docs",path:"~/.agents/skills/office-docs/SKILL.md",source:"user",scope:"shared",editable:!1,loaded:!0,content:`---
name: "office-docs"
description: "Shared Office document toolkit from ~/.agents/skills."
---

Shared skill managed for all agents on this machine. Create and edit DOCX, XLSX, and PPTX files using the Python helpers in this skill folder.
`}],K=`# Personal rules

- Prefer small, focused diffs and explain trade-offs briefly.
- Always run the narrowest relevant test before concluding.
- Never commit secrets or edit .env files.
- When reviewing code, lead with concrete findings and file references.
`,P={"MOTE.md":"# Aurora project rules\n\n- Use pnpm for all package operations.\n- Keep components under `src/components` in PascalCase files.\n- Every hook needs a colocated test under `tests/`.\n- Run `pnpm test` and `pnpm typecheck` before finishing.\n","AGENTS.md":"# Repository Guidelines\n\n- Use pnpm, never npm.\n- Components live under `src/components` in PascalCase files.\n- Every hook must have a colocated test in `tests/`.\n- Run `pnpm test` and `pnpm typecheck` before finishing.\n"},y=[{id:"mem-1",text:"回答使用简体中文；代码注释保持简洁。",enabled:!0,createdAt:g-1e3*60*60*24,updatedAt:g-1e3*60*60*24},{id:"mem-2",text:"提交前运行 go test ./... 与 npm run build。",enabled:!0,createdAt:g-1e3*60*60*5,updatedAt:g-1e3*60*60*5}],_=[{name:"review",description:"Review the current diff for bugs, risks, and missing tests",content:`---
name: "review"
description: "Review the current diff for bugs, risks, and missing tests"
---

Review the current uncommitted changes. Focus on correctness, edge cases, and missing tests. Report findings with file and line references; do not edit files.
`,path:"~/.config/mote/commands/review.md",scope:"user",editable:!0},{name:"commit",description:"Stage changes and write a conventional commit message",content:`---
name: "commit"
description: "Stage changes and write a conventional commit message"
---

Inspect the current diff, group related changes, and propose a concise conventional commit message. Ask before committing if anything looks unrelated.
`,path:"~/.config/mote/commands/commit.md",scope:"user",editable:!0}],b=[{id:"sch1",name:"Morning standup digest",directory:c,prompt:"Summarize commits from the last 24 hours, open TODOs, and any failing tests. Keep it under 12 bullet points.",cron:"0 9 * * 1-5",enabled:!0,reuseSession:!0,sessionId:"s4",lastRunAt:g-1e3*60*60*5,lastStatus:"ok",nextRunAt:g+1e3*60*60*14,createdAt:g-1e3*60*60*24*12},{id:"sch2",name:"Weekly dependency audit",directory:c,prompt:"Check package.json for outdated or vulnerable dependencies and draft a safe upgrade plan without editing files.",cron:"0 10 * * 1",enabled:!1,reuseSession:!1,nextRunAt:0,createdAt:g-1e3*60*60*24*30}];const j={},W={},O="\x1B[38;5;141m➜\x1B[0m  \x1B[1maurora\x1B[0m \x1B[36mgit:(feat/agent-desktop)\x1B[0m ";function X(t,e){return t?t.startsWith("ls")?"\x1B[34msrc\x1B[0m  \x1B[34mtests\x1B[0m  AGENTS.md  package.json  README.md":t.startsWith("pnpm test")?`\x1B[32m✓ tests/palette.test.ts (3)\x1B[0m\r
\x1B[32m✓ tests/auth.test.ts (1)\x1B[0m\r
\r
 Test Files  2 passed (2)\r
      Tests  4 passed (4)`:t==="pwd"?e.dir:t==="git status"?`On branch feat/agent-desktop\r
Changes not staged for commit:\r
  \x1B[31mmodified:   src/components/CommandPalette.tsx\x1B[0m\r
  \x1B[31mmodified:   src/App.tsx\x1B[0m\r
Untracked files:\r
  \x1B[31msrc/lib/fuzzy.ts\x1B[0m`:t.startsWith("echo ")?t.slice(5):t==="git branch"?`* \x1B[32mfeat/agent-desktop\x1B[0m\r
  main\r
  fix/auth-flake`:t==="cat package.json"?`{\r
  "name": "aurora",\r
  "private": true\r
}`:`zsh: command not found: ${t.split(" ")[0]}`:""}function G(t){return btoa(unescape(encodeURIComponent(t)))}const w={Platform:()=>"darwin",Version:()=>"2.0.2",SetNativeTheme:()=>{},Language:()=>"en",SetLanguage:()=>{},Workspaces:()=>p,WorkspaceInfos:()=>p,PickWorkspace:()=>null,RenameWorkspace:(t,e)=>{p=p.map(s=>s.directory===t?{...s,name:e}:s)},RemoveWorkspace:t=>{p=p.filter(e=>e.directory!==t)},WorkspaceStatus:t=>p.find(e=>e.directory===t)?.status||F(),SetWorkspaceTrust:(t,e)=>{p=p.map(s=>s.directory===t?{...s,trusted:e,status:{...s.status,trusted:e}}:s)},NewWorktreeTask:(t,e)=>{const s=e.trim().toLowerCase().replace(/[^a-z0-9]+/g,"-")||"task",o=`/Users/demo/worktrees/aurora-${s}`,i={directory:o,name:`aurora-${s}`,worktreeOf:c,branch:`mote/${s}`,trusted:!0,status:{...F(),git:!0,branch:`mote/${s}`,trusted:!0}};return p=[...p,i],{directory:o,name:i.name,worktreeOf:c,branch:i.branch}},RemoveWorktree:t=>{p=p.filter(e=>e.directory!==t)},NewWorktreeWithBase:(t,e,s)=>w.NewWorktreeTask(t,e),MoteStatus:()=>({available:!0,version:"2.0.2",source:"bundled",path:"/Applications/MoteBench.app/Contents/Resources/mote/bin/mote",runtimeDir:"/Users/demo/Library/Application Support/MoteBench/runtimes/mote",bundledVersion:"2.0.2",archive:!0,configDir:"~/.config/mote",configPath:"~/.config/mote/config.json",credentialsPath:"~/.config/mote/credentials.json",dataDir:"~/.local/share/mote",sessionDb:"~/.local/share/mote/mote.db",skillsDir:"~/.config/mote/skills",chrome:"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",language:"en",platform:"darwin",activeWorkspaces:[c],serverRunning:!0,securityKnobs:!0,capabilities:{protocol_version:1,name:"mote",version:"2.0.2",workspace:c,trusted_workspace:!0,provider:"deepseek",model:"deepseek-flash",thinking_level:"high",approval_mode:"auto",sandbox:{os:"darwin",backend:"seatbelt",available:!0,mode:"workspace-write"},features:["streaming","thinking","approvals","ask.structured","plan","steer","followup","queue","compact","fork","rewind","diff.session","sessions.search","sessions.export","models.list","usage","images","mcp","skills","plugins","subagents","files.artifacts"],limits:{max_images:4,max_upload_bytes:8388608,max_session_artifacts:32,event_ring_size:512}},doctor:{workspace:c,trusted_workspace:!0,provider:"deepseek",model:"deepseek-flash",api_key_configured:!0,approval_mode:"auto",sandbox:{os:"darwin",backend:"seatbelt",available:!0,mode:"workspace-write"},browser_available:!0,browser_path:"/usr/local/bin/agent-browser",files_enabled:!0,active_tools:24,deferred_tools:9,skills_count:4,plugins:[{name:"guard",path:"~/.config/mote/plugins/guard.js",tools:["secret_scan"],hooks:["user_prompt","tool_call"],commands:["/guard"]}],mcp_servers:f.map(t=>({name:t.name,transport:t.transport,connected:t.connected,tool_count:t.toolCount,error:t.statusError}))}}),Diagnostics:()=>({os:"darwin/arm64",git:"git version 2.51.0",mote:"2.0.2",moteSource:"bundled",provider:"deepseek",model:"deepseek-flash",apiKeyConfigured:!0,approvalMode:x.permissionsMode,sandboxMode:x.sandboxMode,sandboxAvailable:!0,activeTools:24,deferredTools:9,skills:k.length,plugins:1,mcpServers:f.length,models:m.providers.length,chrome:!0,workspace:c,workspaceTrusted:!0,configPath:"~/.config/mote/config.json",configDir:"~/.config/mote",dataDir:"~/.local/share/mote",bundledRuntime:!0,bundledVersion:"2.0.2",updates:!1,activeWorkspaces:1}),ExportDiagnostics:()=>"/Users/demo/Desktop/mote-bench-diagnostics.zip",InstallMote:()=>w.MoteStatus(),RefreshMote:()=>w.MoteStatus(),ChooseMote:()=>{},Relaunch:()=>{},OpenLink:()=>{},OpenPath:()=>{},Reveal:()=>{},RevealMoteConfig:()=>{},Sessions:t=>u.filter(e=>e.workspace===t&&!e.agent_profile).sort((e,s)=>+new Date(s.updated_at)-+new Date(e.updated_at)),SearchSessions:(t,e)=>{const s=e.toLowerCase();return u.filter(o=>o.workspace===t&&!o.agent_profile).filter(o=>o.title.toLowerCase().includes(s)||o.id==="s1"&&"fuzzy palette search keyboard".includes(s)||o.id==="s2"&&"auth refresh timer flake".includes(s)).map(o=>({sessionId:o.id,title:o.title,snippet:o.id==="s1"?"…fuzzy search across sessions, files and workspace commands…":o.id==="s2"?"…shared fake timer between tests causes refresh flake…":o.title,updatedAt:o.updated_at}))},Create:(t,e)=>{const s={id:"s-"+Math.random().toString(36).slice(2,8),title:e||"New task",workspace:t,provider:T.active.provider,model:T.active.model,permission_mode:x.permissionsMode,created_at:a(0),updated_at:a(0)};return u=[s,...u],s},Rename:(t,e,s)=>{u=u.map(o=>o.id===e?{...o,title:s}:o)},Delete:(t,e)=>{u=u.filter(s=>s.id!==e)},History:(t,e)=>e==="s1"?{messages:H,lastSeq:120,draft:""}:{messages:J[e]||[],lastSeq:10,draft:""},SessionState:(t,e)=>{const s=u.find(i=>i.id===e),o=e==="s4";return{session_id:e,busy:o,active_turn_id:o?"turn-live":void 0,last_seq:e==="s1"?120:10,draft:"",provider:s?.provider||"deepseek",model:s?.model||"deepseek-flash",thinking_level:"high",mode:s?.permission_mode||"auto",steering:[],followup:[],pending_approvals:[],pending_asks:[],last_turn:{turn_id:"turn-3",stop_reason:"end_turn",finished_at:a(-1e3*60*5),duration_ms:48200},latest_run:{turn_id:"turn-3",session_id:e,status:"finished",stop_reason:"end_turn",created_at:a(-1e3*60*6),finished_at:a(-1e3*60*5)}}},WatchSession:(t,e,s)=>{const o=`${t}|${e}`;for(const d of U.get(o)||[])clearTimeout(d);const i=[];U.set(o,i);const n=(d,v)=>{i.push(setTimeout(d,v))};n(()=>S("sessionEvent",{directory:t,sessionId:e,kind:"status",status:"connected"}),30);const r=(d,v,A)=>S("sessionEvent",{directory:t,sessionId:e,kind:"event",event:{seq:d,session_id:e,timestamp:a(0),type:v,payload:A}}),l=(d,v,A,C,M,I)=>{for(let R=0,E=0;E<A.length;R++,E+=I){const V=A.slice(E,E+I);n(()=>r(d+R,v,{text:V}),C+R*M)}};n(()=>{if(e==="s1"&&(r(121,"plan_updated",{items:[{id:"1",title:"Inspect app shell and existing shortcuts",status:"completed"},{id:"2",title:"Implement fuzzy subsequence matcher",status:"completed"},{id:"3",title:"Build grouped CommandPalette component",status:"completed"},{id:"4",title:"Add recency weighting for sessions",status:"in_progress"},{id:"5",title:"Verify with tests and typecheck",status:"pending"}]}),n(()=>{r(122,"approval_required",{approval_id:"ap-demo",tool_name:"write_file",risk_level:"write",summary:"Allow write_file (.mote/schedules.json)?",reason:"Writing outside the editable source set requires approval under the current policy.",args:{path:".mote/schedules.json"},diff:`--- a/.mote/schedules.json
+++ b/.mote/schedules.json
@@ -0,0 +1,6 @@
+{
+  "palette": {
+    "recencyWeight": 0.35,
+    "maxResults": 24
+  }
+}`})},350)),e==="s4"){r(100,"turn_start",{provider:"deepseek",model:"deepseek-flash"}),l(101,"thinking_delta","The startup timeout is shared by every MCP transport, not just HTTP. I should inspect src/mcp/Gateway.ts to see how connectAll waits on each client.",150,90,28),n(()=>r(110,"tool_call_start",{call_id:"live-read-1",tool_name:"read_file",risk_level:"read",args:{path:"src/mcp/Gateway.ts"}}),900);const v=`File: src/mcp/Gateway.ts (lines 1-18 of 64)
`+["// StartupTimeout bounds the total time spent starting MCP servers.","package mcp","","type Gateway struct {","	cfg     Config","	mu      sync.Mutex","	clients map[string]*Client","}","","func (g *Gateway) connectAll(ctx context.Context) error {","	ctx, cancel := context.WithTimeout(ctx, g.cfg.StartupTimeout)","	defer cancel()","","	for name, client := range g.clients {","		if err := client.Start(ctx); err != nil {",'			return fmt.Errorf("mcp %s: %w", name, err)',"		}","	}","	return nil","}"].map((C,M)=>`${String(M+1).padStart(4)} | ${C}`).join(`
`)+`
`;n(()=>r(111,"tool_call_result",{call_id:"live-read-1",tool_name:"read_file",status:"ok",is_error:!1,duration_ms:38,content:v}),1300),n(()=>r(112,"usage",{input_tokens:48200,output_tokens:860,cost_usd:.018,total_cost:.018}),1350),l(113,"thinking_delta","Each client shares the parent context, so one slow server cancels the whole batch. Let me check the existing timeout tests and run the MCP suite.",1450,90,30),n(()=>r(120,"tool_call_start",{call_id:"live-grep-2",tool_name:"grep",risk_level:"read",args:{pattern:"StartupTimeout|startup_timeout",path:"src/mcp"}}),2e3),n(()=>r(121,"tool_call_result",{call_id:"live-grep-2",tool_name:"grep",status:"ok",is_error:!1,duration_ms:24,content:`src/mcp/Gateway.ts:4:// StartupTimeout bounds the total time spent starting MCP servers.
src/mcp/Gateway.ts:12:	ctx, cancel := context.WithTimeout(ctx, g.cfg.StartupTimeout)
src/mcp/client.go:57:	timeout := cfg.StartupTimeout
src/mcp/client.go:92:		return fmt.Errorf("mcp startup exceeded %s", timeout)
`}),2350),n(()=>r(122,"tool_call_start",{call_id:"live-sh-3",tool_name:"run_command",risk_level:"exec",args:{command:"pnpm test -- --run tests/mcp"}}),2500),[{at:2800,text:` RUN  v3.2.4 /Users/demo/Projects/aurora
`},{at:3400,text:` ✓ tests/mcp/gateway.test.ts (4)
`},{at:4e3,text:` ✓ tests/mcp/client.test.ts (7)
`},{at:4700,text:` ↓ tests/mcp/timeout.test.ts (2)
`}].forEach((C,M)=>n(()=>r(130+M,"tool_output_delta",{call_id:"live-sh-3",stream:"stdout",text:C.text}),C.at))}},260)},UnwatchSession:()=>{},Prompt:(t,e)=>({sessionId:e}),Steer:()=>{},FollowUp:()=>{},Cancel:()=>{},Queue:(t,e)=>e==="s4"?{steering:[],followup:[{id:"q1",session_id:e,kind:"followup",text:"Also check the bwrap timeout path on Linux."}]}:{steering:[],followup:[]},RemoveQueueItem:()=>!0,ClearQueue:()=>{},AnswerApproval:(t,e,s,o)=>{o&&setTimeout(()=>{S("sessionEvent",{directory:c,sessionId:"s1",kind:"event",event:{seq:130,session_id:"s1",timestamp:a(0),type:"ask_required",payload:{ask_id:"ask-demo",question:"Should the palette remember recently used sessions per workspace?",options:["Yes, persist per workspace","Remember for this session only","No, keep it simple"],multiple:!1,allow_other:!0}}})},300)},AnswerAsk:(t,e,s)=>{setTimeout(()=>{S("sessionEvent",{directory:c,sessionId:"s1",kind:"event",event:{seq:131,session_id:"s1",timestamp:a(0),type:"ask_resolved",payload:{ask_id:s}}})},150)},ModelsCatalog:()=>T,SetModel:(t,e,s,o)=>({provider:s,id:o}),SetMode:(t,e,s)=>s,SetEffort:(t,e,s)=>s,Compact:()=>({head_event_id:"cmp-1"}),Fork:(t,e,s,o)=>{const i=u.find(r=>r.id===e),n={...i,id:"fork-"+Math.random().toString(36).slice(2,7),title:o||`${i?.title||"Session"} (fork)`,parent_session:e,created_at:a(0),updated_at:a(0)};return u=[n,...u],n},Clone:(t,e)=>w.Fork(t,e,"",""),RewindPreview:(t,e,s)=>({session_id:e,target_message_id:s,can_rewind:!0,files:[{path:"src/components/CommandPalette.tsx",action:"restore"},{path:"src/lib/fuzzy.ts",action:"delete"},{path:"tests/palette.test.ts",action:"restore"}],note:"Shell commands and external side effects cannot be reverted by session rewind."}),Rewind:()=>({restored_files:3}),ExportSession:()=>"/Users/demo/Documents/mote-session.md",SessionUsage:(t,e)=>({turns:e==="s1"?3:1,usage:e==="s1"?{input_tokens:48210,output_tokens:6120,cache_read_tokens:18400,cache_write_tokens:2200,reasoning_tokens:1840,cost_usd:.0842}:{input_tokens:12400,output_tokens:1800,cost_usd:.012}}),Traces:()=>[],RuntimeAudit:()=>[],Agents:(t,e)=>u.filter(s=>s.parent_session===e&&s.agent_profile),AgentReport:(t,e,s)=>({session:u.find(o=>o.id===s),messages:[{id:"am1",session_id:s,role:"user",content:"Summarize workspace conventions from AGENTS.md and package.json.",created_at:a(-1e3*60*9)},{id:"am2",session_id:s,role:"assistant",content:"**Conventions found**\n\n- pnpm only (lockfile is pnpm-lock.yaml).\n- Components live in `src/components` as PascalCase files.\n- Tests are colocated under `tests/` and run with `vitest`.\n- `pnpm test` and `pnpm typecheck` are required before finishing.",created_at:a(-1e3*60*8)}]}),SteerAgent:()=>{},StopAgent:()=>!0,Artifacts:(t,e)=>[...D.filter(s=>s.session_id===e),{id:"art-pdf-demo",session_id:e,name:"palette-spec.pdf",path:"mote-upload-demo/palette-spec.pdf",kind:"input",size:2481638,sha256:"c0ffee01",created_at:a(-1e3*60*23)},{id:"art-notes-demo",session_id:e,name:"keyboard-notes.txt",path:"mote-upload-demo/keyboard-notes.txt",kind:"input",size:1862,sha256:"c0ffee02",created_at:a(-1e3*60*23)},{id:"art1",session_id:e,name:"palette-benchmark.md",path:"artifacts/palette-benchmark.md",kind:"output",size:1824,sha256:"a1b2c3d4",created_at:a(-1e3*60*6)},{id:"art2",session_id:e,name:"commands-spec.json",path:"artifacts/commands-spec.json",kind:"output",size:642,sha256:"e5f6a7b8",created_at:a(-1e3*60*4)}],PickUpload:()=>{throw new Error("Demo mode: uploads are disabled")},UploadFile:()=>{throw new Error("Demo mode: uploads are disabled")},ArtifactPreview:(t,e,s)=>{if(s==="art-pdf-demo")return{name:"palette-spec.pdf",binary:!1,truncated:!1,size:2481638,kind:"pdf",dataUrl:"data:application/pdf;base64,JVBERi0xLjQKMSAwIG9iago8PCAvVHlwZSAvQ2F0YWxvZyAvUGFnZXMgMiAwIFIgPj4KZW5kb2JqCjIgMCBvYmoKPDwgL1R5cGUgL1BhZ2VzIC9LaWRzIFszIDAgUl0gL0NvdW50IDEgPj4KZW5kb2JqCjMgMCBvYmoKPDwgL1R5cGUgL1BhZ2UgL1BhcmVudCAyIDAgUiAvTWVkaWFCb3ggWzAgMCA1OTUgODQyXSAvUmVzb3VyY2VzIDw8IC9Gb250IDw8IC9GMSA0IDAgUiA+PiA+PiAvQ29udGVudHMgNSAwIFIgPj4KZW5kb2JqCjQgMCBvYmoKPDwgL1R5cGUgL0ZvbnQgL1N1YnR5cGUgL1R5cGUxIC9CYXNlRm9udCAvSGVsdmV0aWNhID4+CmVuZG9iago1IDAgb2JqCjw8IC9MZW5ndGggMjM2ID4+CnN0cmVhbQpCVCAvRjEgMjAgVGYgNzIgNzYwIFRkIChBdXJvcmEgQ29tbWFuZCBQYWxldHRlIFNwZWMpIFRqIEVUCkJUIC9GMSAxMSBUZiA3MiA3MzAgVGQgKFNob3J0Y3V0OiBDbWQvQ3RybCtLICAgR3JvdXBzOiBjb21tYW5kcywgc2Vzc2lvbnMsIGZpbGVzKSBUaiBFVApCVCAvRjEgMTEgVGYgNzIgNzEyIFRkIChGdXp6eSBtYXRjaDogc3Vic2VxdWVuY2Ugc2NvcmluZyB3aXRoIHdvcmQtYm91bmRhcnkgYm9udXMuKSBUaiBFVAplbmRzdHJlYW0KZW5kb2JqCnhyZWYKMCA2CjAwMDAwMDAwMDAgNjU1MzUgZiAKMDAwMDAwMDAwOSAwMDAwMCBuIAowMDAwMDAwMDU4IDAwMDAwIG4gCjAwMDAwMDAxMTUgMDAwMDAgbiAKMDAwMDAwMDI0MSAwMDAwMCBuIAowMDAwMDAwMzExIDAwMDAwIG4gCnRyYWlsZXIKPDwgL1NpemUgNiAvUm9vdCAxIDAgUiA+PgpzdGFydHhyZWYKNTk4CiUlRU9GCg=="};if(s==="art-notes-demo")return{name:"keyboard-notes.txt",binary:!1,truncated:!1,size:1862,kind:"text",text:`Palette keyboard notes

- Cmd/Ctrl+K toggles the palette from anywhere
- Up/Down moves through grouped results
- Enter runs the highlighted item
- Tab switches between Commands, Sessions and Files
- Esc closes the palette
`};if(s.startsWith("up-")){const o=D.find(i=>i.id===s);return{name:o?.name||"attachment",binary:!1,truncated:!1,size:o?.size||0,kind:"text",text:L[s]||"(preview unavailable in demo mode)"}}return s==="art1"?{name:"palette-benchmark.md",binary:!1,truncated:!1,size:1824,text:`# Palette latency benchmark

| Dataset | Items | p50 | p95 |
| --- | --- | --- | --- |
| Sessions | 120 | 1.1 ms | 2.4 ms |
| Files | 4,800 | 3.8 ms | 7.9 ms |
| Commands | 64 | 0.4 ms | 0.9 ms |

All measurements on an Apple M3 Pro with warm caches. Fuzzy scoring is the dominant cost for file results; pre-lowercasing candidates cut p95 by 38%.
`}:{name:"commands-spec.json",binary:!1,truncated:!1,size:642,text:JSON.stringify({shortcut:"Mod+K",groups:["commands","sessions","files"],maxResults:24,recencyWeight:.35,keyboard:{navigate:["ArrowUp","ArrowDown"],select:"Enter",close:"Escape"}},null,2)}},SaveArtifact:()=>"/Users/demo/Downloads/artifact",PickImages:()=>[],PickAttachments:()=>[{name:"design-review.pdf",mimeType:"application/pdf",size:1843200,path:"/Users/demo/Documents/design-review.pdf",image:!1},{name:"release-notes.md",mimeType:"text/markdown",size:3204,path:"/Users/demo/Documents/release-notes.md",image:!1}],UploadAttachment:(t,e,s)=>{const o=s.split(/[\\/]/).pop()||s||"attachment",i=[...D].reverse().find(r=>r.name===o&&r.session_id===e);if(i)return i;const n={id:"up-"+Math.random().toString(36).slice(2,7),session_id:e,name:o,path:`mote-upload-${Math.random().toString(36).slice(2,6)}/${o}`,kind:"input",size:Z[o]||2048,sha256:"demo"+Math.random().toString(16).slice(2,8),created_at:a(0)};return D.push(n),L[n.id]=o.endsWith(".pdf")?"PDF preview":`Demo preview of ${o}

This file was attached to the message and copied into the session workspace so the agent can read it with its tools.`,n},FileToAttachment:()=>{throw new Error("Demo mode: attachments are disabled")},FileToImageAttachment:()=>{throw new Error("Demo mode: attachments are disabled")},Providers:()=>m,SaveProvider:t=>{if(t.remove)m.providers=m.providers.filter(e=>e.id!==t.id);else{const e=m.providers.find(o=>o.id===t.id),s={id:t.id,displayName:t.id,kind:t.kind||e?.kind||"openai",baseURL:t.baseURL||"",model:t.model||"",apiKeyEnv:t.apiKeyEnv||"",reasoningEffort:t.reasoningEffort||"",hasKey:!!t.apiKey||!!e?.hasKey,keyless:t.requiresAPIKey===!1,configured:!0,isDefault:!!t.makeDefault||!!e?.isDefault,builtin:m.builtins.some(o=>o.id===t.id),custom:!m.builtins.some(o=>o.id===t.id),maxTokens:t.maxTokens||32768,contextWindow:t.contextWindow||128e3,thinkingBudget:t.thinkingBudget||0,prices:t.prices,models:e?.models||[t.model||""],defaultModel:t.model||"",credentialSet:!!t.apiKey||!!e?.credentialSet};s.builtin||(s.displayName=t.id),t.makeDefault&&(m.default=t.id,m.providers=m.providers.map(o=>({...o,isDefault:o.id===t.id}))),e?m.providers=m.providers.map(o=>o.id===t.id?s:o):m.providers=[...m.providers,s]}return m},SetDefaultProvider:t=>(m.default=t,m.providers=m.providers.map(e=>({...e,isDefault:e.id===t})),m),TestProvider:t=>({ok:!0,status:200,message:"Connection successful",endpoint:`${t.baseURL||"https://api.deepseek.com/v1"}/chat/completions`,latencyMs:342,model:t.model||"deepseek-flash"}),ReadSettings:()=>({...x}),SaveSettings:t=>(x={...t},x),RawConfig:()=>JSON.stringify({default_provider:"deepseek",show_thoughts:!0,profiles:{deepseek:{provider:"deepseek",base_url:"https://api.deepseek.com/v1",model:"deepseek-flash",api_key_env:"DEEPSEEK_API_KEY",reasoning_effort:"high",max_tokens:32768,context_window:1e6}},permissions:{mode:"auto",allow:["run_command(git status)"],deny:["write_file(.env*)"],protected_paths:["~/.ssh/**"]},sandbox:{mode:"workspace-write",require:!0},agent:{max_turns:50,turn_timeout_sec:600,compact_threshold:1e5,system_prompt_file:"~/.config/mote/AGENTS.md"},web:{fetch_enabled:!0,search_provider:"duckduckgo",browser_enabled:!0,browser_binary:"agent-browser"},plugins:{enabled:!0},mcp_servers:{filesystem:{enabled:!0,transport:"stdio",command:"npx",args:["-y","@modelcontextprotocol/server-filesystem"]}}},null,2),SaveRawConfig:t=>t,MCPState:()=>({servers:f,runtimeOk:!0,configPath:"~/.config/mote/config.json"}),SaveMCPServer:t=>{f.find(s=>s.name===t.name)?f=f.map(s=>s.name===t.name?{...s,...t,connected:t.enabled?s.connected:!1,inRuntime:t.enabled}:s):f=[...f,{...t,connected:!0,toolCount:4,inRuntime:t.enabled}]},DeleteMCPServer:t=>{f=f.filter(e=>e.name!==t)},MCPRefresh:()=>{},MCPLogin:(t,e)=>(f=f.map(s=>s.name===e?{...s,connected:!0,authRequired:!1}:s),"OAuth authorization stored"),MCPLogout:(t,e)=>(f=f.map(s=>s.name===e?{...s,connected:!1}:s),"Removed OAuth authorization"),SkillsLibrary:t=>({skills:k,userDir:"~/.config/mote/skills",workspaceDir:`${c}/.mote/skills`,workspaceTrusted:!0}),SaveSkill:(t,e,s,o,i)=>{const n=`---
name: "${s}"
description: "${o}"
---

${i}
`,r=k.find(d=>d.name===s&&(d.scope==="user"||d.scope==="workspace")&&d.editable),l={name:s,description:o,dir:r?.dir||s,path:e==="user"?`~/.config/mote/skills/${s}/SKILL.md`:`${c}/.mote/skills/${s}/SKILL.md`,source:e,scope:e,editable:!0,loaded:!0,content:n};return r?k=k.map(d=>d===r?l:d):k=[...k,l],l},DeleteSkill:(t,e,s)=>{k=k.filter(o=>!(o.dir===s&&o.scope===e))},RulesState:t=>({globalPath:"~/.config/mote/AGENTS.md",globalContent:K,globalConfigured:!0,useCustomFile:!1,workspaceDir:c,workspaceTrusted:!0,maxProjectBytes:32768,workspaceFiles:["MOTE.md","AGENTS.md","AGENTS.override.md","CLAUDE.md"].map(e=>({name:e,path:`${c}/${e}`,exists:e in P,size:(P[e]||"").length,content:P[e]||""}))}),SaveGlobalRules:t=>{K=t},SaveWorkspaceRule:(t,e,s)=>{P[e]=s,h[e]=s},DeleteWorkspaceRule:(t,e)=>{delete P[e],delete h[e]},CustomCommands:()=>_,SaveCustomCommand:(t,e,s,o,i)=>{const n=`---
name: "${s}"
description: "${o}"
---

${i}
`,r=e==="workspace"?`${c}/.mote/commands/${s}.md`:`~/.config/mote/commands/${s}.md`,l={name:s,description:o,content:n,path:r,scope:e,editable:!0};return _.some(d=>d.name===s&&d.scope===e)?_=_.map(d=>d.name===s&&d.scope===e?l:d):_=[..._,l],l},DeleteCustomCommand:(t,e,s)=>{_=_.filter(o=>!(o.name===s&&(o.scope||"user")===e))},Memories:()=>y,SaveMemory:t=>{const e={...t,id:t.id||"mem-"+Math.random().toString(36).slice(2,7),createdAt:t.createdAt||Date.now(),updatedAt:Date.now()};return y.some(s=>s.id===e.id)?y=y.map(s=>s.id===e.id?e:s):y=[...y,e],e},DeleteMemory:t=>{y=y.filter(e=>e.id!==t)},SaveTextFile:(t,e)=>"/Users/demo/Documents/plan.md",Files:(t,e)=>{const s=e.replace(/^\.\//,"")||".";if(B[s])return B[s];const o=s==="."?"":s+"/",i=new Map;for(const n of Object.keys(h)){if(!n.startsWith(o))continue;const r=n.slice(o.length),l=r.split("/")[0];if(!l)continue;const d=r.includes("/");i.set(l,{name:l,path:o+l,directory:d})}return Array.from(i.values()).sort((n,r)=>Number(r.directory)-Number(n.directory)||n.name.localeCompare(r.name))},Preview:(t,e)=>{const s=h[e];if(s===void 0)throw new Error(`file not found: ${e}`);return{text:s,rows:[],binary:!1,partial:!1,revision:"rev-"+s.length+"-"+ee(s)}},SaveFile:(t,e,s,o)=>{h[e]=o},CreateFile:(t,e,s)=>{h[e]=s},DeleteFile:(t,e)=>{delete h[e]},RenameFile:(t,e,s)=>{e in h&&(h[s]=h[e],delete h[e])},SearchFiles:(t,e,s)=>{const o=e.toLowerCase(),i=[];for(const[n,r]of Object.entries(h))n.toLowerCase().includes(o)&&i.push({path:n,text:n,kind:"name"}),r.split(`
`).forEach((l,d)=>{l.toLowerCase().includes(o)&&i.push({path:n,line:d+1,text:l.trim().slice(0,160),kind:"content"})});return i.slice(0,s||100)},ListFiles:()=>Object.keys(h).sort(),Changes:(t,e)=>({git:!0,branch:"feat/agent-desktop",changes:[{file:"src/components/CommandPalette.tsx",status:"modified",additions:34,deletions:8,patch:z},{file:"src/lib/fuzzy.ts",status:"added",additions:20,deletions:0,patch:N},{file:"src/App.tsx",status:"modified",additions:21,deletions:3,patch:`diff --git a/src/App.tsx b/src/App.tsx
--- a/src/App.tsx
+++ b/src/App.tsx
@@ -1,9 +1,15 @@
-import { useState } from "react";
+import { useEffect, useState } from "react";
 import { Composer } from "./components/Composer";
+import { CommandPalette } from "./components/CommandPalette";
 import { Sidebar } from "./components/Sidebar";
 
 export function App() {
   const [query, setQuery] = useState("");
+  const [paletteOpen, setPaletteOpen] = useState(false);
+  useEffect(() => {
+    const onKey = (e: KeyboardEvent) => {
+      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
+        e.preventDefault();
+        setPaletteOpen((v) => !v);
+      }
+    };
+    window.addEventListener("keydown", onKey);
+    return () => window.removeEventListener("keydown", onKey);
+  }, []);
   return (
     <main className="app">
       <Sidebar query={query} onQuery={setQuery} />
       <Composer />
+      <CommandPalette open={paletteOpen} commands={[]} onClose={() => setPaletteOpen(false)} />
     </main>
   );
 }
`}],sessionChanges:[{snapshot_id:"sn1",message_id:"a2",path:"src/components/CommandPalette.tsx",status:"modified",additions:34,deletions:8,patch:z},{snapshot_id:"sn2",message_id:"a2",path:"src/lib/fuzzy.ts",status:"added",additions:20,deletions:0,patch:N},{snapshot_id:"sn3",message_id:"a2",path:"tests/palette.test.ts",status:"modified",additions:12,deletions:2,patch:`diff --git a/tests/palette.test.ts b/tests/palette.test.ts
--- a/tests/palette.test.ts
+++ b/tests/palette.test.ts
@@ -1,7 +1,17 @@
 import { describe, expect, it } from "vitest";
 import { fuzzyMatch } from "../src/lib/fuzzy";
 
 describe("fuzzyMatch", () => {
   it("matches subsequences and rewards word boundaries", () => {
-    expect(fuzzyMatch("cp", "CommandPalette")).toBeTruthy();
+    const result = fuzzyMatch("cp", "CommandPalette");
+    expect(result).not.toBeNull();
+    expect(result!.positions).toEqual([0, 7]);
   });
+
+  it("returns null when characters are missing", () => {
+    expect(fuzzyMatch("xyz", "CommandPalette")).toBeNull();
+  });
+
+  it("prefers adjacent runs", () => {
+    const a = fuzzyMatch("pal", "CommandPalette")!;
+    const b = fuzzyMatch("pal", "p-a-l-e-t-t-e")!;
+    expect(a.score).toBeGreaterThan(b.score);
+  });
 });
`}]}),ChangesSummary:(t,e)=>{const s=w.Changes();return{git:!!s.git,changes:(s.changes||[]).length,sessionChanges:(s.sessionChanges||[]).length}},SessionDiff:(t,e)=>({session_id:e,files:w.Changes().sessionChanges||[]}),Hunks:(t,e)=>{if(e!=="src/components/CommandPalette.tsx")return[];const s=z.split(`
@@ `);return s.slice(1,3).map(o=>({revision:"hunk-rev-1",patch:s[0]+`
@@ `+o}))},ApplyHunk:()=>{},StageFile:()=>{},UnstageFile:()=>{},RevertFile:()=>{},Commit:()=>"a1b2c3d",CommitStaged:()=>"e4f5a6b",CreatePR:()=>"https://github.com/aurora-labs/aurora/pull/42",GitFetch:()=>"fetched",GitPull:()=>"up to date",GitPush:()=>"pushed",GitBranchChanges:t=>({base:"main",changes:w.Changes().changes||[]}),GitPRStatus:()=>({available:!0,number:42,state:"OPEN",title:"Add streaming command palette with fuzzy search",url:"https://github.com/aurora-labs/aurora/pull/42",mergeStateStatus:"CLEAN",checks:[{name:"build",status:"COMPLETED",conclusion:"SUCCESS"},{name:"test",status:"COMPLETED",conclusion:"SUCCESS"},{name:"lint",status:"IN_PROGRESS"}]}),GitHistory:()=>({current:"feat/agent-desktop",head:"c1f2e3d4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0",branches:["main","feat/agent-desktop","fix/auth-flake"],remotes:["origin"],upstream:"origin/feat/agent-desktop",ahead:2,behind:1,history:[{hash:"c1f2e3d4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0",subject:"feat: add fuzzy command palette with grouped results",author:"Mira Chen",date:a(-1e3*60*40)},{hash:"b2e3f4a5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1",subject:"refactor: extract sidebar session list into hook",author:"Devon Park",date:a(-1e3*60*60*6)},{hash:"a3f4e5d6c7b8a9f0e1d2c3b4a5f6e7d8c9b0a1f2",subject:"fix: stabilize auth refresh timer isolation",author:"Mira Chen",date:a(-1e3*60*60*26)},{hash:"d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3",subject:"chore: upgrade vitest to 3.2",author:"Sasha Ivanov",date:a(-1e3*60*60*50)},{hash:"e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4",subject:"docs: add release verification checklist",author:"Devon Park",date:a(-1e3*60*60*74)}]}),CompareGit:()=>z,SwitchBranch:(t,e)=>{p=p.map(s=>s.directory===c?{...s,branch:e,status:{...s.status,branch:e}}:s)},TerminalOpen:t=>{const e="term-"+Math.random().toString(36).slice(2,7);return j[e]={cwd:"aurora",dir:t||c},setTimeout(()=>{S("terminalData",{id:e,data:G("\x1B[38;5;141m➜\x1B[0m  \x1B[1maurora\x1B[0m \x1B[36mgit:(feat/agent-desktop)\x1B[0m ")})},60),{id:e,title:"zsh",dir:t||c}},TerminalWrite:(t,e)=>{try{const s=e,o=j[t]||{cwd:"aurora",dir:c};let i=W[t]||"",n="";for(const r of s)if(r==="\r"||r===`
`){if(r===`
`&&n.endsWith(`\r
`))continue;n+=`\r
`;const l=i.trim();if(i="",l==="clear"){n+="\x1B[2J\x1B[H";continue}const d=X(l,o);d&&(n+=d+`\r
`),n+=O}else r===""||r==="\b"?i.length&&(i=i.slice(0,-1),n+="\b \b"):r===""?(i="",n+=`^C\r
`+O):r>=" "&&(i+=r,n+=r);W[t]=i,n&&setTimeout(()=>S("terminalData",{id:t,data:G(n)}),12)}catch{}},TerminalResize:()=>{},TerminalClose:()=>{},Schedules:()=>b,SaveSchedule:t=>{const e={...t,id:t.id||"sch-"+Math.random().toString(36).slice(2,7),createdAt:t.createdAt||Date.now(),nextRunAt:t.enabled?Date.now()+216e5:0};return b.some(s=>s.id===e.id)?b=b.map(s=>s.id===e.id?e:s):b=[...b,e],e},DeleteSchedule:t=>{b=b.filter(e=>e.id!==t)},RunScheduleNow:t=>{b=b.map(e=>e.id===t?{...e,lastRunAt:Date.now(),lastStatus:"running"}:e)},ValidateCron:t=>{const e=t.trim().split(/\s+/);if(e.length!==5)throw new Error("cron expression must have 5 fields (minute hour day month weekday)");if(!/^[\d*/,\-]+$/.test(e[0]))throw new Error("minute: invalid field");const s=new Date(g+1e3*60*60);return s.setMinutes(0,0,0),s.getTime()},OpenAtLogin:()=>!1,SetOpenAtLogin:()=>{},Checkpoints:()=>[{id:"cp1",at:g-1e3*60*24,prompt:"Before: Add streaming command palette with fuzzy search"},{id:"cp2",at:g-1e3*60*60*6,prompt:"Manual checkpoint"}],PreviewCheckpoint:()=>({revision:"cp-rev-1",partial:!1,patch:z}),RestoreCheckpoint:()=>{},SaveCheckpoint:()=>{},BrowserStatus:()=>({chrome:"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",configuredBin:"agent-browser",resolvedBin:"/usr/local/bin/agent-browser",binaryAvailable:!0,enabled:x.webBrowserEnabled}),Notify:()=>{},Badge:()=>{},TakePendingNotification:()=>null,AuditLog:()=>({events:[],total:0}),ExportAudit:()=>""};function F(){return{remotes:[],git:!1,branch:"",changes:0,trusted:!1,projectConfig:!1,projectFiles:[]}}function ee(t){let e=0;for(let s=0;s<t.length;s++)e=Math.imul(31,e)+t.charCodeAt(s)|0;return Math.abs(e).toString(16).slice(0,8)}let p=[{directory:c,name:"aurora",trusted:!0,branch:"feat/agent-desktop",status:{remotes:["origin"],git:!0,branch:"feat/agent-desktop",changes:3,trusted:!0,projectConfig:!0,projectFiles:[".mote/config.json","AGENTS.md","MOTE.md"]}},{directory:Q,name:"atlas-api",trusted:!0,branch:"main",status:{remotes:["origin"],git:!0,branch:"main",changes:0,trusted:!0,projectConfig:!1,projectFiles:[]}}];async function se(t,...e){const s=w[t];if(!s)throw new Error(`Demo host does not implement ${t}`);return await new Promise(o=>setTimeout(o,12)),s(...e)}const oe={DIR:c,now:g,iso:a};export{oe as demoMeta,se as mockCall,te as mockOn};
