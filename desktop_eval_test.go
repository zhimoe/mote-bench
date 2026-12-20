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
			attach(write("../外部.txt", sentinel))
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
		eval(`document.querySelector('.art-card-actions [aria-label="保存产物"]').click()`)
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
	default:
		t.Fatalf("unknown desktop case %q", name)
	}
}
