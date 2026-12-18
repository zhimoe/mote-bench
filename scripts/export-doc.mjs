#!/usr/bin/env node
// Export docs/MoteBench-使用介绍.md to a self-contained, styled HTML file.
// Usage: node scripts/export-doc.mjs [input.md] [output.html]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const INPUT = path.resolve(ROOT, process.argv[2] || "docs/MoteBench-使用介绍.md");
const OUTPUT = path.resolve(ROOT, process.argv[3] || INPUT.replace(/\.md$/i, ".html"));
const BASE_DIR = path.dirname(INPUT);

const markedPath = path.join(ROOT, "webapp/node_modules/marked/lib/marked.esm.js");
if (!fs.existsSync(markedPath)) {
  console.error("marked not found; run `npm install` in webapp/ first.");
  process.exit(1);
}
const { marked } = await import(pathToFileURL(markedPath).href);

function escapeHtml(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function slugify(text) {
  return String(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, "")
    .trim()
    .replace(/\s+/g, "-");
}

const MIME = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
};
const imageCache = new Map();
function inlineImage(href) {
  if (/^(https?:|data:)/i.test(href)) return href;
  const file = path.resolve(BASE_DIR, decodeURIComponent(href.replace(/^\.\//, "")));
  if (!fs.existsSync(file)) {
    console.warn(`image not found: ${href}`);
    return href;
  }
  if (!imageCache.has(file)) {
    const mime = MIME[path.extname(file).toLowerCase()] || "application/octet-stream";
    imageCache.set(file, `data:${mime};base64,${fs.readFileSync(file).toString("base64")}`);
  }
  return imageCache.get(file);
}

const renderer = {
  heading({ tokens, depth }) {
    const inner = this.parser.parseInline(tokens);
    const plain = inner.replace(/<[^>]*>/g, "");
    return `<h${depth} id="${slugify(plain)}">${inner}</h${depth}>\n`;
  },
  image({ href, title, text }) {
    const alt = escapeHtml(text || "");
    const src = inlineImage(href);
    const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";
    return `<span class="figure"><img src="${src}" alt="${alt}"${titleAttr} loading="lazy" />${
      text ? `<span class="caption">${alt}</span>` : ""
    }</span>`;
  },
  link({ href, title, tokens }) {
    const inner = this.parser.parseInline(tokens);
    const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";
    const external = /^https?:/i.test(href || "");
    return `<a href="${escapeHtml(href || "")}"${titleAttr}${external ? ' target="_blank" rel="noopener noreferrer"' : ""}>${inner}</a>`;
  },
};
marked.use({ gfm: true, breaks: false, renderer });

const markdown = fs.readFileSync(INPUT, "utf8");
const titleMatch = markdown.match(/^#\s+(.+)$/m);
const title = titleMatch ? titleMatch[1].trim() : path.basename(INPUT, ".md");
const body = marked.parse(markdown);

const css = `
:root {
  --accent: #c7000b;
  --accent-soft: #fdf2f2;
  --text: #24262b;
  --text-2: #4b4d55;
  --muted: #7b7d86;
  --border: #e7e4e2;
  --border-soft: #f0eeec;
  --code-bg: #f7f6f4;
  --code-border: #eae7e4;
  --surface: #ffffff;
  --page-bg: #f3f3f5;
}
* { box-sizing: border-box; }
html { scroll-behavior: smooth; }
body {
  margin: 0;
  padding: 32px 20px 64px;
  background: var(--page-bg);
  color: var(--text);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB",
    "Microsoft YaHei", "Noto Sans CJK SC", "Helvetica Neue", Arial, sans-serif;
  font-size: 15px;
  line-height: 1.8;
  -webkit-font-smoothing: antialiased;
}
.doc {
  max-width: 1000px;
  margin: 0 auto;
  padding: 48px 56px 64px;
  background: var(--surface);
  border-radius: 18px;
  box-shadow: 0 10px 40px rgba(20, 20, 30, 0.08), 0 1px 2px rgba(20, 20, 30, 0.04);
}
h1, h2, h3, h4 {
  color: #1b1c20;
  line-height: 1.35;
  letter-spacing: -0.01em;
  scroll-margin-top: 20px;
}
h1 {
  margin: 0 0 18px;
  font-size: 34px;
  font-weight: 750;
  letter-spacing: -0.02em;
}
h1::after {
  content: "";
  display: block;
  width: 56px;
  height: 4px;
  margin-top: 14px;
  border-radius: 4px;
  background: var(--accent);
}
h2 {
  margin: 52px 0 16px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--border);
  font-size: 24px;
  font-weight: 700;
}
h3 {
  margin: 30px 0 10px;
  font-size: 17.5px;
  font-weight: 680;
  color: #2a2c33;
}
p { margin: 12px 0; color: var(--text-2); }
strong { color: #1d1e23; font-weight: 680; }
a { color: var(--accent); text-decoration: none; }
a:hover { text-decoration: underline; }
ul, ol { margin: 10px 0; padding-left: 1.55em; }
li { margin: 5px 0; color: var(--text-2); }
li > ul, li > ol { margin: 4px 0; }
li::marker { color: var(--muted); }
hr { border: 0; border-top: 1px solid var(--border); margin: 40px 0; }
blockquote {
  margin: 18px 0;
  padding: 12px 16px;
  border-left: 4px solid var(--accent);
  border-radius: 0 10px 10px 0;
  background: var(--accent-soft);
  color: #55565f;
}
blockquote p { margin: 4px 0; color: #55565f; }
code {
  padding: 2px 6px;
  border-radius: 5px;
  background: #f4f1ef;
  color: #a51d13;
  font-family: "SF Mono", ui-monospace, "Cascadia Code", Consolas, Menlo, monospace;
  font-size: 0.88em;
}
pre {
  margin: 16px 0;
  padding: 16px 18px;
  overflow-x: auto;
  border: 1px solid var(--code-border);
  border-radius: 12px;
  background: var(--code-bg);
  line-height: 1.6;
}
pre code { padding: 0; background: none; color: #33343b; font-size: 12.5px; }
table {
  width: 100%;
  margin: 18px 0;
  border-collapse: collapse;
  font-size: 14px;
  overflow: hidden;
  border-radius: 10px;
  border: 1px solid var(--border);
}
th, td {
  padding: 10px 13px;
  border: 1px solid var(--border);
  text-align: left;
  vertical-align: top;
}
th { background: #faf8f7; color: #1d1e23; font-weight: 680; }
tr:nth-child(even) td { background: #fcfbfb; }
.figure { display: block; margin: 22px 0 6px; text-align: center; }
.figure img {
  display: block;
  max-width: 100%;
  height: auto;
  margin: 0 auto;
  border-radius: 12px;
  border: 1px solid var(--border);
  box-shadow: 0 8px 28px rgba(20, 20, 30, 0.1);
}
.figure .caption {
  display: block;
  margin-top: 8px;
  color: var(--muted);
  font-size: 12.5px;
  line-height: 1.5;
}
p:has(> .figure:only-child) { margin: 0; }

@media (max-width: 760px) {
  body { padding: 12px 8px 32px; }
  .doc { padding: 26px 18px 36px; border-radius: 12px; }
  h1 { font-size: 27px; }
  h2 { font-size: 20px; }
  th, td { padding: 8px 9px; }
}

@media print {
  @page { margin: 16mm 14mm; }
  body { padding: 0; background: #fff; font-size: 10.5pt; }
  .doc { max-width: none; padding: 0; border-radius: 0; box-shadow: none; }
  h2 { break-after: avoid; }
  h3 { break-after: avoid; }
  tr, img, .figure, pre, table { break-inside: avoid; }
  .figure img { max-height: 150mm; box-shadow: none; }
  a { color: inherit; text-decoration: none; }
}
`;

const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
<style>${css}</style>
</head>
<body>
<main class="doc">
${body}
</main>
</body>
</html>
`;

fs.writeFileSync(OUTPUT, html, "utf8");
const kb = (fs.statSync(OUTPUT).size / 1024).toFixed(0);
console.log(`wrote ${path.relative(ROOT, OUTPUT)} (${kb} KB, ${imageCache.size} images embedded)`);
