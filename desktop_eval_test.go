package main

import (
	"encoding/base64"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/zhimoe/mote-bench/internal/testutil"
)

func desktopEvalServer(name string) *httptest.Server {
	var evalRequests atomic.Int32
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasSuffix(r.URL.Path, "/chat/completions") {
			http.NotFound(w, r)
			return
		}
		body, err := io.ReadAll(r.Body)
		if err != nil {
			return
		}
		if name == "attachments" || name == "plan" {
			request := string(body)
			if strings.Contains(request, "FILE_BODY_942587") || !strings.Contains(request, "附件.txt") || (name == "attachments" && !strings.Contains(request, "mote-upload-")) {
				http.Error(w, "invalid attachment payload", 400)
				return
			}
		}
		if name == "preview" {
			request := string(body)
			if !strings.Contains(request, "表格.xlsx") || !strings.Contains(request, "看板.html") ||
				strings.Contains(request, "SVG_EVAL") || strings.Contains(request, "HTML_EVAL") || strings.Contains(request, "flowchart") {
				http.Error(w, "invalid preview attachment payload", 400)
				return
			}
		}
		if name == "skills" {
			request := string(body)
			if !strings.Contains(request, `load_skill(\"code-review\")`) || strings.Contains(request, `load_skill(\"aaa-extra\")`) {
				http.Error(w, "invalid skill prompt", 400)
				return
			}
		}
		n := evalRequests.Add(1)
		switch name {
		case "queue", "interrupt":
			select {
			case <-r.Context().Done():
				return
			case <-time.After(35 * time.Second):
				http.Error(w, "timeout", 504)
				return
			}
		case "approval", "artifact":
			if n == 1 {
				w.Header().Set("Content-Type", "text/event-stream")
				chunk := `data: {"id":"1","object":"chat.completion.chunk","model":"mock-model","choices":[{"index":0,"delta":{"role":"assistant","tool_calls":[{"index":0,"id":"tool1","type":"function","function":{"name":"run_command","arguments":"{\"command\":\"echo approved-ok\"}"}}]}}]}

data: {"id":"1","object":"chat.completion.chunk","model":"mock-model","choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]}

data: [DONE]

`
				if name == "artifact" {
					chunk = strings.NewReplacer("run_command", "publish_artifact", `\"command\"`, `\"path\"`, "echo approved-ok", "report.txt").Replace(chunk)
				}
				fmt.Fprint(w, chunk)
				return
			}
		}
		testutil.MockCompletion(w, r)
	}))
}

func runDesktopCase(t *testing.T, name string, eval func(string), wait func(string, string)) {
	ws := os.Getenv("EVAL_WORKSPACE")
	enter := func(text string) {
		eval(fmt.Sprintf(`(()=>{const el=document.querySelector(".composer-input");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(el,%q);el.dispatchEvent(new Event("input",{bubbles:true}))})()`, text))
		wait(fmt.Sprintf(`document.querySelector(".composer-input")?.value===%q`, text), "input")
	}
	send := func() {
		wait(`!!document.querySelector(".composer-send:enabled")`, "send enabled")
		eval(`document.querySelector(".composer-send").click()`)
	}
	attach := func(path string) {
		eval(fmt.Sprintf(`(async()=>{const item=await window.mygo.call("Desktop.FileToAttachment",%q);window.dispatchEvent(new CustomEvent("mote:add-attachments",{detail:[item]}))})()`, path))
		wait(fmt.Sprintf(`document.querySelector(".composer")?.innerText.includes(%q)`, filepath.Base(path)), "attachment "+filepath.Base(path))
	}
	reply := func() {
		wait(`document.querySelector(".chat-scroll")?.innerText.includes("all systems nominal")`, "assistant reply")
	}
	reload := func() {
		eval(`window.__old=true;location.reload()`)
		wait(`!window.__old && !!document.querySelector(".composer-input")`, "reload")
	}
	newTab := func() {
		eval(`document.querySelector(".tab-new").click()`)
		wait(`!!document.querySelector(".tab.active.draft")`, "new draft")
	}
	firstTab := func() {
		eval(`document.querySelector(".tab").click()`)
		wait(`document.querySelector(".tab")?.classList.contains("active")`, "first tab")
	}
	write := func(rel, body string) string {
		path := filepath.Join(ws, rel)
		if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(body), 0600); err != nil {
			t.Fatal(err)
		}
		return path
	}
	const sentinel = "FILE_BODY_942587"
	switch name {
	case "setup":
		eval(fmt.Sprintf(`void (async()=>{
 const input={id:"evalmodel",kind:"openai",baseURL:%q,model:"eval-chat",apiKey:"fixture-key",makeDefault:true,contextWindow:128000,maxTokens:1024};
 const result=await window.mygo.call("Desktop.TestProvider",input);
 if(!result.ok)throw Error(result.message);
 await window.mygo.call("Desktop.SaveProvider",input);
 window.__configured=true;
 })().catch(e=>document.body.append(String(e)))`, os.Getenv("EVAL_MODEL_URL")))
		wait(`window.__configured===true`, "first provider")
		reload()
		wait(`document.querySelector(".composer")?.innerText.includes("eval-chat")`, "default model restored")
		enter("首次发送")
		send()
		reply()
	case "drafts":
		newTab()
		enter("未发送 A")
		attach(write("草稿.txt", sentinel))
		newTab()
		wait(`document.querySelectorAll(".tab").length===2 && document.querySelector(".composer-input").value==="" && !document.querySelector(".composer-file-chip")`, "independent B")
		enter("未发送 B")
		firstTab()
		wait(`document.querySelector(".composer-input").value==="未发送 A" && !!document.querySelector(".composer-file-chip")`, "draft A restored")
		reload()
		wait(`document.querySelector(".composer-input")?.value==="未发送 A" && !!document.querySelector(".composer-file-chip")`, "draft after reload")
		send()
		reply()
		enter("已有会话草稿")
		reload()
		reply()
		wait(`document.querySelector(".composer-input")?.value==="已有会话草稿" && !document.querySelector(".composer-file-chip")`, "session draft")
	case "plan", "attachments", "external":
		if name == "plan" || name == "external" {
			eval(`document.querySelector(".composer-tool.mode-auto").click()`)
			wait(`!!document.querySelector(".composer-mode-icon.mode-plan")`, "mode menu")
			eval(`document.querySelector(".composer-mode-icon.mode-plan").closest("button").click()`)
			wait(`!!document.querySelector(".composer-tool.mode-plan")`, "plan selected")
		}
		if name == "external" {
			enter("保留本条草稿")
			// Native drops deliver metadata directly. IPC may not read arbitrary external paths.
			path := write("../外部.txt", sentinel)
			eval(fmt.Sprintf(`window.dispatchEvent(new CustomEvent("mote:add-attachments",{detail:[{path:%q,name:"外部.txt",mimeType:"text/plain",size:%d}]}))`, path, len(sentinel)))
			wait(`document.querySelector(".composer")?.innerText.includes("外部.txt")`, "external drop")
			send()
			wait(`document.querySelector(".toast-stack")?.innerText.includes("当前工作区") && document.querySelector(".composer-input").value==="保留本条草稿" && !!document.querySelector(".composer-file-chip")`, "external file rejected without draft loss")
			return
		}
		attach(write("目录 1/附件.txt", sentinel))
		if name == "attachments" {
			attach(write("目录 2/附件.txt", "SECOND"))
			wait(`document.querySelectorAll(".composer-file-chip").length===2`, "same names")
			for _, file := range []string{"表格.xlsx", "报告.pdf"} {
				data, err := os.ReadFile(filepath.Join("desktop-eval", "fixtures", "sample"+filepath.Ext(file)))
				if err != nil {
					t.Fatal(err)
				}
				attach(write(file, string(data)))
			}
		}
		send()
		reply()
		reload()
		reply()
		count := 1
		if name == "attachments" {
			count = 4
		}
		wait(fmt.Sprintf(`document.querySelectorAll("button.msg-file-card").length===%d && !document.querySelector(".chat-scroll").innerText.includes("FILE_BODY_942587") && !document.querySelector(".chat-scroll").innerText.includes("<attachments>")`, count), "cards without body or manifest")
		eval(`document.querySelector("button.msg-file-card").click()`)
		wait(`document.querySelector(".att-preview-text")?.innerText.includes("FILE_BODY_942587")`, "preview")
		dirs, err := filepath.Glob(filepath.Join(ws, "mote-upload-*"))
		if err != nil || (name == "plan" && len(dirs) > 0) || (name == "attachments" && len(dirs) != 4) {
			t.Fatalf("unexpected uploads %v %v", dirs, err)
		}
	case "queue", "approval":
		enter("开始任务")
		send()
		wait(`!!document.querySelector(".composer-stop")`, "busy")
		if name == "approval" {
			wait(`!!document.querySelector(".appr-actions .btn-danger")`, "approval")
			newTab()
			firstTab()
			wait(`!!document.querySelector(".appr-actions .btn-danger")`, "approval retained")
			eval(`document.querySelector(".appr-actions .btn-danger").click()`)
			reply()
			return
		}
		if name == "queue" {
			eval(`document.querySelectorAll(".composer-queue-opt")[1].click()`)
			enter("文字插话")
			send()
			wait(`document.querySelector(".queue-text")?.innerText.includes("文字插话")`, "steer")
			eval(`document.querySelector(".queue-item button").click()`)
			wait(`!document.querySelector(".queue-item")`, "withdraw steer")
			png, err := base64.StdEncoding.DecodeString("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aGd8AAAAASUVORK5CYII=")
			if err != nil {
				t.Fatal(err)
			}
			enter("图片插话")
			eval(`document.querySelectorAll(".composer-queue-opt")[1].click()`)
			eval(fmt.Sprintf(`void (async()=>{const image=await window.mygo.call("Desktop.FileToImageAttachment",%q);window.dispatchEvent(new CustomEvent("mote:add-images",{detail:[image]}))})()`, write("截图.png", string(png))))
			wait(`!!document.querySelector(".composer-attachment img") && document.querySelectorAll(".composer-queue-opt")[1]?.disabled && document.querySelectorAll(".composer-queue-opt")[0].classList.contains("active")`, "image switches steer to queue")
			eval(`document.querySelector(".composer-attachment-remove").click()`)
			enter("排队文件")
			attach(write("排队.txt", sentinel))
			wait(`document.querySelectorAll(".composer-queue-opt")[1]?.disabled && document.querySelectorAll(".composer-queue-opt")[0].classList.contains("active")`, "files force queue")
			send()
			wait(`document.querySelector(".queue-text")?.title==="排队文件 · 排队.txt"`, "queue summary")
			eval(`document.querySelector(".queue-item button").click()`)
			wait(`!document.querySelector(".queue-item")`, "withdraw file")
		}
		wait(`!!document.querySelector(".composer-stop:enabled")`, "stop enabled")
		eval(`document.querySelector(".composer-stop").click()`)
		wait(`!document.querySelector(".composer-stop") && !!document.querySelector(".composer-input")`, "stopped")
	case "parallel":
		eval(`void (async()=>{
 const call=(method,...args)=>window.mygo.call("Desktop."+method,...args);
 const dirs=await call("WorkspaceInfos");
 if(dirs.length!==2 || !dirs.some(d=>!d.status.git))throw Error("workspace fixtures");
 const tasks=await Promise.all(dirs.map(async({directory},i)=>{
 const {id}=await call("Create",directory,"parallel-"+i);
 await call("Prompt",directory,id,{text:"MARKER_"+i});
 return {directory,id,i};
 }));
 for(const {directory,id,i} of tasks){
 for(let retry=0;retry<80;retry++){
 const {messages}=await call("History",directory,id);
 if(messages.some(m=>m.role==="assistant" && m.content.includes("all systems nominal"))){
 const prompts=messages.filter(m=>m.role==="user");
 if(prompts.length!==1 || prompts[0].content!=="MARKER_"+i)throw Error("wrong history");
 break;
 }
 if(retry===79)throw Error("no reply");
 await new Promise(resolve=>setTimeout(resolve,100));
 }
 }
 window.__parallel=true;
 })().catch(e=>document.body.append(String(e)))`)
		wait(`window.__parallel===true`, "independent parallel workspaces")
	case "interrupt":
		enter("RESTART_EVAL")
		send()
		wait(`!!document.querySelector(".composer-stop") && document.querySelector(".msg-user-text")?.innerText==="RESTART_EVAL"`, "active turn before exit")
		wait(`document.querySelector(".statusbar")?.dataset.connection==="connected"`, "connected")
	case "resume":
		wait(`Array.from(document.querySelectorAll(".session-title")).some(el=>el.innerText.includes("RESTART_EVAL"))`, "persisted session")
		eval(`Array.from(document.querySelectorAll(".session-title")).find(el=>el.innerText.includes("RESTART_EVAL")).click()`)
		wait(`document.querySelector(".msg-user-text")?.innerText==="RESTART_EVAL" && !document.querySelector(".composer-stop")`, "session reopened idle")
		enter("恢复任务")
		send()
		reply()
	case "artifact":
		write("report.txt", sentinel)
		enter("发布报告")
		send()
		reply()
		eval(`Array.from(document.querySelectorAll(".rp-tab")).find(el=>el.innerText.includes("产物")).click()`)
		wait(`document.querySelector(".art-card-name")?.innerText==="report.txt"`, "published artifact")
		eval(`document.querySelector(".art-card").click()`)
		wait(`document.querySelector(".art-preview-body")?.innerText.includes("FILE_BODY_942587")`, "artifact preview")
		eval(`document.querySelector('.art-preview-actions [aria-label="另存为"]').click()`)
		for deadline := time.Now().Add(4 * time.Second); time.Now().Before(deadline); {
			data, err := os.ReadFile(filepath.Join(filepath.Dir(ws), "saved-report.txt"))
			if err == nil && string(data) == sentinel {
				return
			}
			time.Sleep(50 * time.Millisecond)
		}
		t.Fatal("saved artifact mismatch")
	case "long":
		text := "请审查代码\n" + strings.Repeat("const 变量 = 123;\n", 900) + "END_998"
		enter(text)
		send()
		reply()
		wait(`document.querySelector(".msg-user-text")?.textContent.endsWith("END_998")`, "long text preserved")
		eval(`document.querySelector(".chat-scroll").scrollTop=0`)
		wait(`document.querySelector(".chat-scroll").scrollTop===0 && document.querySelector(".chat-scroll").scrollHeight>document.querySelector(".chat-scroll").clientHeight`, "scroll to top")
		wait(`!document.querySelector(".composer-stop")`, "idle before compact")
		enter("/compact")
		wait(`!!document.querySelector(".composer-mention-item")`, "compact command")
		eval(`document.querySelector(".composer-mention-item").dispatchEvent(new MouseEvent("mousedown",{bubbles:true}))`)
		wait(`Array.from(document.querySelectorAll("button")).some(el=>el.innerText.trim()==="压缩上下文")`, "compact confirmation")
		eval(`Array.from(document.querySelectorAll("button")).find(el=>el.innerText.trim()==="压缩上下文").click()`)
		wait(`document.body.innerText.includes("上下文已压缩")`, "compact completed")
	case "preview":
		xlsx, err := os.ReadFile(filepath.Join("desktop-eval", "fixtures", "sample.xlsx"))
		if err != nil {
			t.Fatal(err)
		}
		attach(write("表格.xlsx", string(xlsx)))
		attach(write("图表.svg", `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="60"><rect width="160" height="60" fill="#c7000b"/><text x="12" y="36" fill="#ffffff">SVG_EVAL</text></svg>`))
		attach(write("流程.mmd", "flowchart LR\n  MermaidEval --> Rendered\n"))
		attach(write("看板.html", `<!doctype html><html><head><meta charset="utf-8"><title>html-eval</title></head><body><h1>HTML_EVAL</h1><script>document.body.setAttribute("data-ran","1")</script></body></html>`))
		attach(write("报告.md", "# 报告\n\n```mermaid\nflowchart LR\n  MdMermaid --> Block\n```\n"))
		send()
		reply()
		wait(`document.querySelectorAll("button.msg-file-card").length===5`, "five attachment cards")
		// XLSX attachment preview shows parsed worksheet cells.
		eval(`Array.from(document.querySelectorAll("button.msg-file-card")).find(b=>b.innerText.includes("表格.xlsx"))?.click()`)
		wait(`document.querySelector(".att-preview-modal .sheet-tab")?.innerText.includes("Eval") && document.querySelector(".att-preview-modal .sheet-table")?.innerText.includes("FILE_BODY_942587")`, "xlsx attachment preview")
		eval(`document.querySelector('.att-preview-modal [aria-label="关闭"]')?.click()`)
		wait(`!document.querySelector(".att-preview-modal")`, "xlsx preview closed")
		// SVG preview renders in a read-only sandbox and can switch to source.
		eval(`Array.from(document.querySelectorAll("button.msg-file-card")).find(b=>b.innerText.includes("图表.svg"))?.click()`)
		wait(`document.querySelector(".att-preview-modal .sandbox-pill")?.innerText.includes("只读沙箱") && (document.querySelector(".att-preview-modal iframe.art-svg-frame")?.getAttribute("srcdoc")||"").includes("SVG_EVAL")`, "svg attachment preview")
		eval(`Array.from(document.querySelectorAll(".att-preview-modal .seg-option")).find(b=>b.innerText.includes("源码"))?.click()`)
		wait(`document.querySelector(".att-preview-modal .sandbox-body pre")?.innerText.includes("SVG_EVAL")`, "svg source view")
		eval(`document.querySelector('.att-preview-modal [aria-label="关闭"]')?.click()`)
		wait(`!document.querySelector(".att-preview-modal")`, "svg preview closed")
		// Mermaid diagram renders to an SVG iframe without errors.
		eval(`Array.from(document.querySelectorAll("button.msg-file-card")).find(b=>b.innerText.includes("流程.mmd"))?.click()`)
		wait(`document.querySelector(".att-preview-modal .sandbox-pill")?.innerText.includes("只读沙箱") && (document.querySelector(".att-preview-modal iframe.art-svg-frame")?.getAttribute("srcdoc")||"").includes("<svg") && !document.querySelector(".att-preview-modal .sandbox-err-wrap")`, "mermaid attachment preview")
		eval(`document.querySelector('.att-preview-modal [aria-label="关闭"]')?.click()`)
		wait(`!document.querySelector(".att-preview-modal")`, "mermaid preview closed")
		// HTML preview injects the offline CSP and stays sandboxed.
		eval(`Array.from(document.querySelectorAll("button.msg-file-card")).find(b=>b.innerText.includes("看板.html"))?.click()`)
		wait(`document.querySelector(".att-preview-modal .sandbox-pill")?.innerText.includes("沙箱 · 禁联网") && ((document.querySelector(".att-preview-modal iframe.art-html-frame")?.getAttribute("srcdoc"))||"").includes("HTML_EVAL") && ((document.querySelector(".att-preview-modal iframe.art-html-frame")?.getAttribute("srcdoc"))||"").includes("Content-Security-Policy")`, "html attachment preview")
		eval(`document.querySelector('.att-preview-modal [aria-label="关闭"]')?.click()`)
		wait(`!document.querySelector(".att-preview-modal")`, "html preview closed")
		// Files panel opens XLSX as a read-only spreadsheet tab.
		eval(`Array.from(document.querySelectorAll(".rp-tab")).find(b=>b.innerText.includes("文件"))?.click()`)
		wait(`document.querySelector(".rp-pane.is-active")?.innerText.includes("资源管理器")`, "files panel")
		wait(`Array.from(document.querySelectorAll(".rp-pane.is-active .files-tree-row")).some(el=>el.getAttribute("title")==="表格.xlsx")`, "xlsx in tree")
		eval(`Array.from(document.querySelectorAll(".rp-pane.is-active .files-tree-row")).find(el=>el.getAttribute("title")==="表格.xlsx")?.click()`)
		wait(`document.querySelector(".rp-pane.is-active .sheet-table")?.innerText.includes("FILE_BODY_942587") && document.querySelector(".rp-pane.is-active")?.innerText.includes("只读表格")`, "files spreadsheet preview")
		// Artifacts panel previews the same formats, including mermaid blocks in Markdown.
		eval(`Array.from(document.querySelectorAll(".rp-tab")).find(b=>b.innerText.includes("产物"))?.click()`)
		wait(`!!document.querySelector(".rp-pane.is-active .art-filter")`, "artifacts panel")
		eval(`Array.from(document.querySelectorAll(".rp-pane.is-active .art-filter .seg-option")).find(b=>b.innerText.includes("上传附件"))?.click()`)
		wait(`Array.from(document.querySelectorAll(".rp-pane.is-active .art-card-name")).some(el=>el.innerText==="看板.html")`, "uploaded artifacts listed")
		eval(`Array.from(document.querySelectorAll(".rp-pane.is-active .art-card")).find(el=>el.querySelector(".art-card-name")?.innerText==="看板.html")?.click()`)
		wait(`((document.querySelector(".rp-pane.is-active .art-preview-body iframe.art-html-frame")?.getAttribute("srcdoc"))||"").includes("HTML_EVAL") && ((document.querySelector(".rp-pane.is-active .art-preview-body iframe.art-html-frame")?.getAttribute("srcdoc"))||"").includes("Content-Security-Policy")`, "artifact html preview")
		eval(`Array.from(document.querySelectorAll(".rp-pane.is-active .art-card")).find(el=>el.querySelector(".art-card-name")?.innerText==="报告.md")?.click()`)
		wait(`!!document.querySelector(".rp-pane.is-active .art-md-mermaid") && ((document.querySelector(".rp-pane.is-active .art-md-mermaid iframe.art-svg-frame")?.getAttribute("srcdoc"))||"").includes("<svg")`, "artifact markdown mermaid")
		eval(`Array.from(document.querySelectorAll(".rp-pane.is-active .art-card")).find(el=>el.querySelector(".art-card-name")?.innerText==="表格.xlsx")?.click()`)
		wait(`document.querySelector(".rp-pane.is-active .art-preview-body .sheet-table")?.innerText.includes("FILE_BODY_942587")`, "artifact spreadsheet preview")
	case "skills":
		// Prepare a user skill whose description matches the query so ranking is testable.
		eval(`void (async()=>{
 const dir=(await window.mygo.call("Desktop.Workspaces"))[0].directory;
 await window.mygo.call("Desktop.SaveSkill",dir,"user","aaa-extra","code helper","A helper.");
 window.__seeded=true;
 })().catch(e=>document.body.append(String(e)))`)
		wait(`window.__seeded===true`, "seed extra skill")
		reload()
		wait(`!!document.querySelector(".composer-input")`, "composer after reload")
		enter("/code")
		wait(`document.querySelector(".composer-mention-list")?.innerText.includes("aaa-extra") && document.querySelector(".composer-mention-list")?.innerText.includes("code-review")`, "skills listed in slash menu")
		wait(`document.querySelector(".composer-mention-item .composer-mention-title")?.innerText==="code-review"`, "prefix skill ranked before description match")
		eval(`(()=>{const item=Array.from(document.querySelectorAll(".composer-mention-item")).find(el=>el.querySelector(".composer-mention-title")?.innerText==="code-review");if(!item)throw Error("missing code-review");item.dispatchEvent(new MouseEvent("mousedown",{bubbles:true}))})()`)
		wait(`document.querySelector(".composer-skill-chip")?.innerText.includes("/code-review") && document.querySelector(".composer-input")?.value===""`, "skill bound")
		send()
		reply()
		wait(`document.querySelector(".msg-user-text")?.innerText.includes("load_skill") && document.querySelector(".msg-user-text")?.innerText.includes("code-review")`, "bound skill prompt sent")
		// Settings: bundled skill can be disabled and Claude skills imported.
		eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: ',', metaKey: true, bubbles: true }))`)
		wait(`!!document.querySelector(".settings-nav-item")`, "settings modal")
		eval(`Array.from(document.querySelectorAll(".settings-nav-item")).find(b=>b.textContent.includes("技能"))?.click()`)
		wait(`Array.from(document.querySelectorAll(".skills-row")).some(el=>el.querySelector(".skills-row-name")?.innerText==="code-review")`, "skills panel loaded")
		eval(`document.querySelector('.skills-row-toggle [aria-label="禁用 code-review"]')?.click()`)
		wait(`Array.from(document.querySelectorAll(".skills-row")).find(el=>el.querySelector(".skills-row-name")?.innerText==="code-review")?.classList.contains("is-disabled")`, "skill disabled")
		eval(`Array.from(document.querySelectorAll(".skills-list-actions button")).find(b=>b.innerText.trim()==="导入")?.click()`)
		wait(`document.querySelector(".modal-title")?.innerText.includes("~/.claude/skills") && document.querySelector(".skills-import-list")?.innerText.includes("claude-import") && document.querySelector(".skills-import-list")?.innerText.includes("已存在")`, "claude import modal")
		wait(`Array.from(document.querySelectorAll(".modal-footer button")).some(b=>b.innerText.includes("导入所选（1）"))`, "import selection count")
		eval(`Array.from(document.querySelectorAll(".modal-footer button")).find(b=>b.innerText.includes("导入所选"))?.click()`)
		wait(`!document.querySelector(".skills-import-list") && Array.from(document.querySelectorAll(".skills-row")).some(el=>el.querySelector(".skills-row-name")?.innerText==="claude-import")`, "imported skill listed")
		reload()
		wait(`!!document.querySelector(".composer-input")`, "composer after second reload")
		eval(`void (async()=>{
 const dir=(await window.mygo.call("Desktop.Workspaces"))[0].directory;
 const lib=await window.mygo.call("Desktop.SkillsLibrary",dir);
 const skill=lib.skills.find(s=>s.name==="code-review");
 window.__skillCheck=!!skill && skill.enabled===false && lib.skills.some(s=>s.name==="claude-import");
 })().catch(e=>document.body.append(String(e)))`)
		wait(`window.__skillCheck===true`, "skill state persisted")
		enter("/code")
		wait(`(()=>{const list=document.querySelector(".composer-mention-list");if(!list)return false;return list.innerText.includes("aaa-extra") && !list.innerText.includes("code-review")})()`, "disabled skill hidden from composer")
	case "browser":
		eval(`void (async()=>{window.__b0=await window.mygo.call("Desktop.BrowserStatus")})().catch(e=>document.body.append(String(e)))`)
		wait(`window.__b0 && window.__b0.persistProfile===true && window.__b0.headed===true && String(window.__b0.profileDir).includes("browser-profile")`, "browser defaults")
		eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: ',', metaKey: true, bubbles: true }))`)
		wait(`!!document.querySelector(".settings-nav-item")`, "settings modal")
		eval(`Array.from(document.querySelectorAll(".settings-nav-item")).find(b=>b.textContent.includes("扩展"))?.click()`)
		wait(`!!document.querySelector(".ext-panel .ext-profile-path")`, "extensions panel")
		wait(`document.querySelector('.ext-panel [role="switch"][aria-label="持久化登录态"]')?.getAttribute("aria-checked")==="true" && document.querySelector('.ext-panel [role="switch"][aria-label="有头模式"]')?.getAttribute("aria-checked")==="true"`, "browser toggles")
		eval(fmt.Sprintf(`(()=>{const el=document.querySelector(".ext-profile-box .ext-login-url");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(el,"ftp://invalid");el.dispatchEvent(new Event("input",{bubbles:true}))})()`))
		wait(`document.querySelector(".ext-login-url")?.value==="ftp://invalid"`, "invalid login url")
		eval(`Array.from(document.querySelectorAll(".ext-profile-actions button")).find(b=>b.innerText.includes("打开工作台 Chrome"))?.click()`)
		wait(`document.querySelector(".toast-stack")?.innerText.includes("请输入有效的 http 或 https 网址")`, "invalid login url rejected")
		custom := filepath.Join(filepath.Dir(ws), "custom", "browser-profile")
		eval(`document.querySelector('.ext-panel [role="switch"][aria-label="有头模式"]').click()`)
		eval(`document.querySelector('.ext-panel [role="switch"][aria-label="持久化登录态"]').click()`)
		eval(fmt.Sprintf(`(()=>{const el=document.querySelector('.ext-profile-box input.input-mono:not(.ext-login-url)');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(el,%q);el.dispatchEvent(new Event("input",{bubbles:true}))})()`, custom))
		wait(fmt.Sprintf(`document.querySelector('.ext-profile-box input.input-mono:not(.ext-login-url)')?.value===%q`, custom), "custom profile input")
		wait(`!!document.querySelector(".ext-panel .sp-dirty")`, "browser settings dirty")
		eval(`Array.from(document.querySelectorAll(".ext-panel .sp-card-foot button")).find(b=>b.innerText.includes("保存更改"))?.click()`)
		wait(fmt.Sprintf(`document.querySelector(".ext-panel .ext-profile-path")?.innerText.trim()===%q && !document.querySelector(".ext-panel .sp-dirty")`, custom), "browser settings saved")
		eval(`void (async()=>{const s=await window.mygo.call("Desktop.ReadSettings");const b=await window.mygo.call("Desktop.BrowserStatus");window.__b1={headed:s.webBrowserHeaded,persist:s.webBrowserPersistProfile,dir:s.webBrowserProfileDir,profileDir:b.profileDir}})().catch(e=>document.body.append(String(e)))`)
		wait(fmt.Sprintf(`window.__b1 && window.__b1.headed===false && window.__b1.persist===false && window.__b1.dir===%q && window.__b1.profileDir===%q`, custom, custom), "browser settings persisted")
		reload()
		wait(`!!document.querySelector(".composer-input")`, "composer after reload")
		eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: ',', metaKey: true, bubbles: true }))`)
		wait(`!!document.querySelector(".settings-nav-item")`, "settings modal after reload")
		eval(`Array.from(document.querySelectorAll(".settings-nav-item")).find(b=>b.textContent.includes("扩展"))?.click()`)
		wait(fmt.Sprintf(`document.querySelector(".ext-panel .ext-profile-path")?.innerText.trim()===%q`, custom), "custom profile path restored")
		wait(`document.querySelector('.ext-panel [role="switch"][aria-label="有头模式"]')?.getAttribute("aria-checked")==="false" && document.querySelector('.ext-panel [role="switch"][aria-label="持久化登录态"]')?.getAttribute("aria-checked")==="false"`, "browser toggles restored")
		// Clear removes a populated profile directory and refuses unsafe targets (covered by host test).
		if err := os.MkdirAll(filepath.Join(custom, "Default"), 0700); err != nil {
			t.Fatal(err)
		}
		// Mote only clears recognized Chrome roots. An empty directory must survive.
		if err := os.WriteFile(filepath.Join(custom, "Local State"), []byte("{}"), 0600); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(custom, "Default", "Cookies"), []byte("eval-cookie"), 0600); err != nil {
			t.Fatal(err)
		}
		eval(`Array.from(document.querySelectorAll(".ext-panel .sp-toolbar button")).find(b=>b.innerText.includes("刷新"))?.click()`)
		wait(`document.querySelector(".ext-panel .ext-profile-state")?.innerText.includes("已初始化")`, "profile detected")
		eval(`Array.from(document.querySelectorAll(".ext-profile-actions button")).find(b=>b.innerText.includes("清除登录态"))?.click()`)
		wait(`document.querySelector(".modal-title")?.innerText.includes("清除浏览器登录态")`, "clear confirm dialog")
		eval(`Array.from(document.querySelectorAll(".modal-footer button")).find(b=>b.innerText.trim()==="确认清除")?.click()`)
		wait(`!document.querySelector(".modal") && document.querySelector(".ext-panel .ext-profile-state")?.innerText.includes("尚未创建")`, "profile cleared in ui")
		if _, err := os.Stat(custom); !os.IsNotExist(err) {
			t.Fatalf("profile directory still exists after clear: %v", err)
		}
	case "actions":
		enter("检查代码")
		send()
		reply()
		wait(`document.querySelector(".statusbar")?.dataset.connection==="connected"`, "connected")
		write("src/main.go", "package main\n\nfunc main() { println(\"hello actions\") }\n")
		wait(`document.querySelector(".rp") !== null`, "right panel")
		// Changes panel: send whole-file diff and a single hunk into the composer.
		eval(`Array.from(document.querySelectorAll(".rp-tab")).find(b=>b.innerText.includes("变更"))?.click()`)
		wait(`document.querySelector(".rp-pane.is-active")?.innerText.includes("工作区")`, "changes panel")
		eval(`document.querySelector('.rp-pane.is-active [aria-label="刷新更改"]')?.click()`)
		wait(`document.querySelector(".rp-pane.is-active .chg-row")?.innerText.includes("main.go")`, "changed file listed")
		wait(`document.querySelector(".rp-pane.is-active .chg-detail-name")?.innerText==="src/main.go"`, "diff selected")
		eval(`Array.from(document.querySelectorAll(".rp-pane.is-active .chg-detail-head button")).find(b=>b.innerText.includes("发送到对话"))?.click()`)
		wait(`document.querySelector(".composer-input")?.value.includes("请审查并按需修改以下文件改动 @src/main.go") && document.querySelector(".composer-input")?.value.includes("hello actions")`, "file diff injected")
		enter("")
		wait(`!!document.querySelector(".rp-pane.is-active .chg-detail .diff-hunk-send")`, "hunk send button")
		eval(`document.querySelector(".rp-pane.is-active .chg-detail .diff-hunk-send").click()`)
		wait(`document.querySelector(".composer-input")?.value.includes("请审查或修改 @src/main.go 中的更改块") && document.querySelector(".composer-input")?.value.includes("hello actions")`, "hunk injected")
		enter("")
		// Files panel: editor context menu sends the current line to chat.
		eval(`Array.from(document.querySelectorAll(".rp-tab")).find(b=>b.innerText.includes("文件"))?.click()`)
		wait(`document.querySelector(".rp-pane.is-active")?.innerText.includes("资源管理器")`, "files panel")
		wait(`!!document.querySelector('.rp-pane.is-active .files-tree-row[title="README.md"]')`, "readme in tree")
		eval(`document.querySelector('.rp-pane.is-active .files-tree-row[title="README.md"]')?.click()`)
		wait(`!!document.querySelector(".rp-pane.is-active .cm-content") && document.querySelector(".rp-pane.is-active .cm-content")?.innerText.includes("E2E workspace")`, "readme editor")
		eval(`(()=>{const el=document.querySelector(".rp-pane.is-active .cm-line")||document.querySelector(".rp-pane.is-active .cm-content");const r=el.getBoundingClientRect();el.dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true,clientX:r.left+40,clientY:r.top+10}))})()`)
		wait(`!!document.querySelector(".rp-pane.is-active .ctx-float-menu")`, "editor context menu")
		eval(`Array.from(document.querySelectorAll(".rp-pane.is-active .ctx-float-menu .menu-item")).find(b=>b.innerText.includes("发送到对话"))?.click()`)
		wait(`document.querySelector(".composer-input")?.value.includes("@README.md#L1") && document.querySelector(".composer-input")?.value.includes("E2E workspace")`, "editor line injected")
		enter("")
		// Terminal: error output surfaces the repair action and injects the snippet.
		eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', metaKey: true, bubbles: true }))`)
		wait(`!!document.querySelector(".term-drawer .xterm-rows")`, "terminal open")
		wait(`((document.querySelector(".term-drawer .xterm-rows")?.innerText||"").includes("❯") || (document.querySelector(".term-drawer .xterm-rows")?.innerText||"").trim().length>8)`, "terminal prompt")
		eval(`(()=>{const ta=document.querySelector(".term-drawer .xterm-helper-textarea");if(!ta)throw Error("missing terminal textarea");ta.focus();ta.dispatchEvent(new InputEvent("input",{data:"echo 'Error: drill-boom 中文 123'\r",inputType:"insertText",bubbles:true}))})()`)
		wait(`document.querySelector(".term-drawer .xterm-rows")?.textContent.includes("drill-boom 中文 123")`, "mixed-width terminal text")
		eval(`document.querySelector('[aria-label="最大化终端"]').click()`)
		wait(`!!document.querySelector('[aria-label="恢复终端高度"]') && document.querySelector(".term-drawer .xterm-rows")?.textContent.includes("drill-boom 中文 123")`, "terminal text after resize")
		wait(`!!document.querySelector(".term-drawer .term-error-pill .term-fix-btn.is-error")`, "terminal error pill")
		eval(`document.querySelector(".term-drawer .term-error-pill .term-fix-btn.is-error").click()`)
		wait(`document.querySelector(".composer-input")?.value.includes("检测到以下终端报错输出") && document.querySelector(".composer-input")?.value.includes("drill-boom")`, "terminal error injected")
		enter("")
	default:
		t.Fatalf("unknown desktop case %q", name)
	}
}
