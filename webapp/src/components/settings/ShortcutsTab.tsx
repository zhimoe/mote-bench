import React from "react";
import { Command, Compass, Keyboard, MessageSquare, PanelsTopLeft } from "lucide-react";
import { isMac } from "../../lib/format";
import { Kbd } from "../ui";

interface ShortcutItem {
  label: string;
  keys: string[];
}

interface ShortcutGroup {
  title: string;
  icon: React.ReactNode;
  items: ShortcutItem[];
}

function buildGroups(): ShortcutGroup[] {
  const mac = isMac();
  const M = mac ? "⌘" : "Ctrl";
  const S = mac ? "⇧" : "Shift";
  return [
    {
      title: "通用",
      icon: <Command />,
      items: [
        { label: "命令面板", keys: [M, "K"] },
        { label: "新建任务", keys: [M, "N"] },
        { label: "打开设置", keys: [M, ","] },
        { label: "关闭标签页", keys: [M, "W"] },
        { label: "重新打开关闭的标签页", keys: [M, S, "T"] },
      ],
    },
    {
      title: "导航",
      icon: <Compass />,
      items: [
        { label: "会话", keys: [M, "1"] },
        { label: "文件", keys: [M, "2"] },
        { label: "搜索", keys: [M, "3"] },
        { label: "源代码管理", keys: [M, "4"] },
      ],
    },
    {
      title: "面板",
      icon: <PanelsTopLeft />,
      items: [
        { label: "切换侧边栏", keys: [M, "B"] },
        { label: "切换右侧面板", keys: [M, S, "E"] },
        { label: "切换终端", keys: [M, "J"] },
        { label: "变更面板", keys: [M, S, "G"] },
        { label: "文件面板", keys: [M, S, "F"] },
      ],
    },
    {
      title: "对话",
      icon: <MessageSquare />,
      items: [
        { label: "发送消息", keys: ["Enter"] },
        { label: "换行", keys: [S, "Enter"] },
        { label: "停止轮次 / 关闭", keys: ["Esc"] },
      ],
    },
  ];
}

export function ShortcutsTab() {
  const mac = isMac();
  const groups = buildGroups();
  return (
    <div className="shortcuts-page">
      <div className="shortcuts-banner">
        <span className="shortcuts-banner-icon">
          <Keyboard />
        </span>
        <div className="shortcuts-banner-text">
          <strong>键盘快捷键</strong>
          <span>
            {mac
              ? "此 Mac 使用 ⌘ Command。在 Windows 和 Linux 上，相同快捷键使用 Ctrl。"
              : "此设备使用 Ctrl。在 macOS 上，相同快捷键使用 ⌘ Command。"}
          </span>
        </div>
      </div>

      <div className="shortcuts-grid">
        {groups.map((g) => (
          <section key={g.title} className="shortcuts-group" aria-label={g.title}>
            <header className="shortcuts-group-head">
              <span className="shortcuts-group-icon">{g.icon}</span>
              <h3 className="shortcuts-group-title">{g.title}</h3>
              <span className="shortcuts-group-count">{g.items.length}</span>
            </header>
            <div className="shortcuts-list">
              {g.items.map((it) => (
                <div key={it.label} className="shortcuts-row">
                  <span className="shortcuts-label">{it.label}</span>
                  <span className="shortcuts-keys">
                    {it.keys.map((k, i) => (
                      <Kbd key={i}>{k}</Kbd>
                    ))}
                  </span>
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
