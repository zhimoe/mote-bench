import { Component, type ErrorInfo, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/shell.css";
import "./styles/chat.css";
import "./styles/panels.css";
import "./styles/settings.css";
import "./styles/settings-panels.css";
import "./styles/overlays.css";
import "./styles/theme.css";

// Browser-only demo host seed (never runs inside the MyGo desktop shell).
if (!(window as any).mygo) {
  try {
    if (!localStorage.getItem("mote.demoSeeded")) {
      localStorage.setItem("mote.theme", JSON.stringify("light"));
      localStorage.setItem("mote.tabs", JSON.stringify([{ key: "s1", directory: "/Users/demo/Projects/aurora", sessionId: "s1", draft: false, title: "Add streaming command palette with fuzzy search" }]));
      localStorage.setItem("mote.activeKey", JSON.stringify("s1"));
      localStorage.setItem("mote.activeDir", JSON.stringify("/Users/demo/Projects/aurora"));
      localStorage.setItem("mote.rightOpen", JSON.stringify(true));
      localStorage.setItem("mote.rightTab", JSON.stringify("context"));
      localStorage.setItem("mote.demoSeeded", "1");
    }
  } catch {
    /* ignore */
  }
}

try {
  // One-time theme migration: the redesigned app ships with the light theme by default.
  if (!localStorage.getItem("mote.theme.v2")) {
    localStorage.setItem("mote.theme", JSON.stringify("light"));
    localStorage.setItem("mote.theme.v2", "1");
  }
  const theme = JSON.parse(localStorage.getItem("mote.theme") || '"light"');
  let accent = JSON.parse(localStorage.getItem("mote.accent") || '"red"');
  if (!["red", "blue", "emerald", "amber", "rose"].includes(accent)) {
    accent = "red";
    try { localStorage.setItem("mote.accent", JSON.stringify("red")); } catch { /* ignore */ }
  }
  const dark = theme === "dark" || (theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.documentElement.dataset.accent = accent;
} catch {
  /* defaults from index.html */
}

class RootErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[RootErrorBoundary]", error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    const msg = this.state.error.stack || this.state.error.message || String(this.state.error);
    return (
      <div style={{ padding: 32, fontFamily: "system-ui, sans-serif", maxWidth: 680, margin: "40px auto" }}>
        <h2 style={{ marginBottom: 8 }}>界面渲染出现异常</h2>
        <p style={{ opacity: 0.75, marginBottom: 16 }}>应用遇到了未预期的渲染错误，您可以重新加载界面或复制错误信息用于排障。</p>
        <pre style={{ padding: 12, borderRadius: 8, background: "rgba(128,128,128,0.12)", overflow: "auto", maxHeight: 240, fontSize: 12 }}>{msg}</pre>
        <div style={{ display: "flex", gap: 10, marginTop: 16 }}>
          <button type="button" onClick={() => window.location.reload()}>重新加载界面</button>
          <button type="button" onClick={() => void navigator.clipboard?.writeText(msg).catch(() => {})}>复制错误信息</button>
        </div>
      </div>
    );
  }
}

createRoot(document.getElementById("root")!).render(
  <RootErrorBoundary>
    <App />
  </RootErrorBoundary>,
);
