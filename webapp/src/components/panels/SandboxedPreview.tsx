import { useEffect, useMemo, useRef, useState } from "react";
import type { JSX } from "react";
import DOMPurify from "dompurify";
import { Code2, Download, Eye, ShieldCheck } from "lucide-react";
import { call, isDesktop } from "../../bridge";
import { cx } from "../../lib/format";
import { Button, Hint, Segmented, Spinner, toast, toastError } from "../ui";
import { CopyButton, useResolvedTheme } from "./shared";

const OFFLINE_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:;";

function injectSafeCSP(html: string): string {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${OFFLINE_CSP}">`;
  try {
    const parsed = new DOMParser().parseFromString(html, "text/html");
    parsed.querySelectorAll('meta[http-equiv="Content-Security-Policy" i]').forEach((el) => el.remove());
    const metaEl = parsed.createElement("meta");
    metaEl.setAttribute("http-equiv", "Content-Security-Policy");
    metaEl.setAttribute("content", OFFLINE_CSP);
    parsed.head.insertBefore(metaEl, parsed.head.firstChild);
    return "<!doctype html>\n" + parsed.documentElement.outerHTML;
  } catch {
    return `<!doctype html><html><head><meta charset="utf-8">${meta}</head><body>${html}</body></html>`;
  }
}

function buildSvgDocument(svgSource: string, theme: "dark" | "light"): string {
  const bg = theme === "dark" ? "#1a1b20" : "#ffffff";
  const grid = theme === "dark" ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.05)";
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:;"><style>html,body{margin:0;padding:16px;min-height:100%;box-sizing:border-box;display:flex;align-items:center;justify-content:center;background:${bg};background-image:linear-gradient(45deg,${grid} 25%,transparent 25%),linear-gradient(-45deg,${grid} 25%,transparent 25%),linear-gradient(45deg,transparent 75%,${grid} 75%),linear-gradient(-45deg,transparent 75%,${grid} 75%);background-size:20px 20px;background-position:0 0,0 10px,10px -10px,-10px 0;}svg{max-width:100%;height:auto;}</style></head><body>${svgSource}</body></html>`;
}

async function exportContent(fileName: string, content: string): Promise<void> {
  if (isDesktop) {
    const saved = await call("SaveTextFile", fileName, content);
    if (saved) toast(`已导出到 ${saved}`, "success");
    return;
  }
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
  toast(`已导出 ${fileName}`, "success");
}

let mermaidSeq = 0;
let mermaidQueue: Promise<void> = Promise.resolve();
let lastMermaidTheme: string | null = null;

export function MermaidFrame({
  code,
  title,
  onRenderedSvg,
}: {
  code: string;
  title?: string;
  onRenderedSvg?: (svg: string) => void;
}): JSX.Element {
  const theme = useResolvedTheme();
  const [svg, setSvg] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const onRenderedRef = useRef(onRenderedSvg);
  onRenderedRef.current = onRenderedSvg;

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    const run = async () => {
      try {
        const mod = await import("mermaid");
        const mermaid = mod.default;
        const mmdTheme = theme === "dark" ? "dark" : "default";
        if (lastMermaidTheme !== mmdTheme) {
          mermaid.initialize({
            startOnLoad: false,
            securityLevel: "strict",
            theme: mmdTheme,
          });
          lastMermaidTheme = mmdTheme;
        }
        const id = `mote-mmd-${++mermaidSeq}`;
        const result = await mermaid.render(id, code.trim());
        const cleanSvg = DOMPurify.sanitize(result.svg, {
          USE_PROFILES: { svg: true, svgFilters: true },
        });
        if (!alive) return;
        setSvg(cleanSvg);
        onRenderedRef.current?.(cleanSvg);
      } catch (e) {
        if (!alive) return;
        setSvg("");
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (alive) setLoading(false);
      }
    };
    mermaidQueue = mermaidQueue.then(run, run);
    return () => {
      alive = false;
    };
  }, [code, theme]);

  const doc = useMemo(() => (svg ? buildSvgDocument(svg, theme) : ""), [svg, theme]);

  if (loading) {
    return (
      <div className="art-preview-state">
        <Spinner />
        <span>正在渲染 Mermaid 图表…</span>
      </div>
    );
  }
  if (error) {
    return (
      <div className="sandbox-err-wrap">
        <Hint tone="danger">Mermaid 渲染失败：{error}</Hint>
        <pre className="art-pre mono selectable">{code}</pre>
      </div>
    );
  }
  return (
    <iframe
      className="art-frame art-svg-frame"
      sandbox=""
      srcDoc={doc}
      title={title || "Mermaid 图表预览"}
    />
  );
}

export function SandboxedPreview({
  kind,
  name,
  text,
  dataUrl,
  truncated,
  compact = false,
}: {
  kind: "html" | "svg" | "mermaid";
  name: string;
  text: string;
  dataUrl?: string;
  truncated?: boolean;
  compact?: boolean;
}): JSX.Element {
  const theme = useResolvedTheme();
  const [mode, setMode] = useState<"preview" | "source">("preview");
  const [renderedSvg, setRenderedSvg] = useState<string>("");

  const htmlSrcDoc = useMemo(() => (kind === "html" ? injectSafeCSP(text || "") : ""), [kind, text]);
  const svgSrcDoc = useMemo(() => {
    if (kind !== "svg") return "";
    const safe = DOMPurify.sanitize(text || "", { USE_PROFILES: { svg: true, svgFilters: true } });
    return buildSvgDocument(safe, theme);
  }, [kind, text, theme]);

  const handleExport = async () => {
    try {
      if (kind === "mermaid" && renderedSvg && mode === "preview") {
        const base = (name || "diagram").replace(/\.(mmd|mermaid)$/i, "");
        await exportContent(`${base}.svg`, renderedSvg);
        return;
      }
      await exportContent(name || `artifact.${kind === "mermaid" ? "mmd" : kind}`, text || "");
    } catch (e) {
      toastError(e, "导出失败");
    }
  };

  return (
    <div className={cx("sandbox-wrap", compact && "is-compact")}>
      <div className="sandbox-bar">
        <Segmented
          value={mode}
          options={[
            { value: "preview", label: "预览", icon: <Eye size={12} /> },
            { value: "source", label: "源码", icon: <Code2 size={12} /> },
          ]}
          onChange={setMode}
        />
        <span className="sandbox-pill" title="在隔离沙箱 iframe 中渲染，无法访问应用凭据或本机接口">
          <ShieldCheck size={12} />
          {kind === "html" ? "沙箱 · 禁联网" : "只读沙箱"}
        </span>
        <span className="spacer" />
        <CopyButton text={text || ""} label="复制源码" toastLabel="源码" />
        <Button size="sm" variant="ghost" onClick={() => void handleExport()}>
          <Download size={12} />
          {kind === "mermaid" && renderedSvg && mode === "preview" ? "导出 SVG" : "导出"}
        </Button>
      </div>

      {truncated && (
        <div className="art-preview-warn">
          <Hint tone="warn">源码预览已截断 — 保存产物以查看完整文件。</Hint>
        </div>
      )}

      <div className="sandbox-body">
        {mode === "source" ? (
          <pre className="art-pre mono selectable">{text || ""}</pre>
        ) : kind === "html" ? (
          <iframe
            className="art-frame art-html-frame"
            sandbox="allow-scripts"
            srcDoc={htmlSrcDoc}
            title={name || "HTML 沙箱预览"}
          />
        ) : kind === "svg" ? (
          text ? (
            <iframe
              className="art-frame art-svg-frame"
              sandbox=""
              srcDoc={svgSrcDoc}
              title={name || "SVG 预览"}
            />
          ) : dataUrl ? (
            <div className="art-media">
              <img src={dataUrl} alt={name || "SVG 预览"} />
            </div>
          ) : (
            <pre className="art-pre mono selectable">{text || ""}</pre>
          )
        ) : (
          <MermaidFrame code={text || ""} title={name || "Mermaid 预览"} onRenderedSvg={setRenderedSvg} />
        )}
      </div>
    </div>
  );
}

/** Extracts ```mermaid fenced blocks from markdown so users can switch to diagram previews. */
export function extractMermaidBlocks(markdown: string): string[] {
  const blocks: string[] = [];
  const re = /```mermaid\s*\n([\s\S]*?)```/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(markdown)) !== null) {
    const body = m[1].trim();
    if (body) blocks.push(body);
  }
  return blocks;
}

export default SandboxedPreview;
