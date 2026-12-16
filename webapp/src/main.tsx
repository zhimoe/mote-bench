import React from "react";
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

createRoot(document.getElementById("root")!).render(<App />);
