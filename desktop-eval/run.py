"""Run MoteBench acceptance checks locally, without real provider credentials."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
UI = {
    "setup": "空配置通过 IPC 保存首个模型、重载并发送",
    "smoke": "对话、连接、Git、编辑器、终端、设置与重载",
    "drafts": "两份新草稿、会话草稿与附件隔离",
    "attachments": "仅附件、同名文件、PDF 与 Excel 文件传递",
    "plan": "规划模式引用工作区文件并预览",
    "external": "规划模式拒绝外部文件并保留草稿",
    "queue": "插话、撤回、附件排队、停止",
    "parallel": "两工作区并行发送与历史隔离（含非 Git 目录）",
    "restart": "任务中退出进程、重开会话、继续发送",
    "approval": "待审批时切换标签并拒绝",
    "long": "长中文代码输入、滚动与压缩",
    "artifact": "发布、预览、另存、内容比对",
    "preview": "表格/SVG/Mermaid/HTML 预览（附件、文件与产物）",
    "skills": "技能斜杠排序、绑定发送、禁用持久化与 Claude 导入",
    "browser": "持久化 Chrome Profile 设置、重载恢复与清除登录态",
    "actions": "Diff、编辑器行与终端报错一键带入对话",
}
HOST = {
    "provider": ("./internal/moteconfig", ["TestProviderLifecycle", "TestTestProvider"]),
    "faults": ("./internal/moteconfig", ["TestDesktopProviderFailures"]),
    "settings": ("./internal/moteconfig", ["TestBrowserProfileAndDisabledSkills"]),
    "conflict": ("./internal/workspace", ["TestSaveFileRevisionAndModes"]),
    "sheets": ("./internal/workspace", ["TestParseXLSXMultiSheetAndTruncation", "TestParseXLSBIFF8", "TestParseSampleFixtureAndPreview"]),
    "rollback": ("./internal/desktop", ["TestDesktopCheckpointRestore"]),
    "paths": ("./internal/desktop", ["TestDesktopWorkspaceAttachment", "TestReadAttachmentClassifiesFiles"]),
    "plain": ("./internal/desktop", ["TestWorkspaceStatusOutsideGit"]),
    "features": ("./internal/desktop", ["TestBrowserProfileRemovalGuard", "TestPreviewAttachmentKinds", "TestScanAndImportClaudeSkillsAndToggle"]),
    "session": ("./internal/desktop", ["TestDesktopMoteIntegration"]),
    "runtime": ("./internal/mote", ["TestServeLifecycle", "TestApprovalFlow"]),
}

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cases", nargs="*", help="默认全部，也可以指定 drafts queue 等")
    parser.add_argument("--host", action="store_true", help="仅执行无需图形界面的测试")
    parser.add_argument("--list", action="store_true")
    parser.add_argument("--no-build", action="store_true", help="直接使用 webapp/dist/app/ 已构建资源")
    args = parser.parse_args()
    if args.list:
        for key, value in {**UI, **HOST}.items():
            print(key, value)
        return 0
    selected = args.cases or list(HOST if args.host else {**HOST, **UI})
    if set(selected) - set(HOST if args.host else {**HOST, **UI}):
        parser.error("无效用例，使用 --list 查看")
    out = ROOT / "desktop-eval/results" / time.strftime("%Y%m%d-%H%M%S")
    out.mkdir(parents=True, exist_ok=False)
    print(out, flush=True)
    env = dict(os.environ, MYGO_E2E="0", MOTE_E2E_KEEP="0", MOTE_E2E_BUNDLED="0")
    exe = ".exe" if os.name == "nt" else ""
    binary = Path(env.get("MOTE_BENCH_MOTE") or ROOT.parent / "mote/bin" / ("mote"+exe)).resolve()
    env["MOTE_BENCH_MOTE"] = str(binary)
    report = {"platform": sys.platform, "runtime": str(binary), "cases": []}

    def run(key, cmd, extra=None, cwd=ROOT):
        try:
            proc = subprocess.run(cmd, cwd=cwd, env={**env, **(extra or {})},
                                  stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                  timeout=180, encoding="utf-8", errors="replace")
            data = proc.stdout
            ok = proc.returncode == 0
        except (OSError, subprocess.TimeoutExpired) as err:
            data, ok = str(err), False
        (out / (key+".log")).write_text(data, encoding="utf-8")
        if not ok:
            print(data[-500:])
            raise RuntimeError(key+" failed")
        return data

    with tempfile.TemporaryDirectory(prefix="desktop-eval-") as tmp:
        test_bin = Path(tmp) / ("desktop.test"+exe)
        if set(UI).intersection(selected):
            if not binary.is_file():
                parser.error("请用 MOTE_BENCH_MOTE 指定真实 Mote 可执行文件")
            if not args.no_build:
                run("build", [shutil.which("npm") or "npm", "run", "build"], cwd=ROOT / "webapp")
            run("compile", ["go", "test", "-c", "-o", str(test_bin), "."])
        def native(stage, **extra):
            data = run(stage, [str(test_bin), "-test.run=^TestDesktopE2E$", "-test.v", "-test.timeout=110s"],
                       dict(MYGO_E2E="1", DESKTOP_EVAL_CASE=stage, DESKTOP_EVAL_OUTPUT=str(out),
                            TMPDIR=tmp, TEMP=tmp, TMP=tmp, **extra))
            if "--- PASS: TestDesktopE2E " not in data:
                raise RuntimeError("未实际执行原生测试")

        for key in selected:
            start = time.monotonic()
            status = "PASS"
            try:
                if key in HOST:
                    pkg, tests = HOST[key]
                    log = run(key, ["go", "test", "-count=1", "-v", "-run", "^("+"|".join(tests)+")$", pkg])
                    if any("--- PASS: "+test+" " not in log for test in tests):
                        status = "SKIP" if "--- SKIP:" in log else "FAIL"
                elif key == "restart":
                    native("interrupt", MOTE_E2E_KEEP="1")
                    fixture, = Path(tmp).glob("mote-bench-e2e-*/.desktop-eval")
                    native("resume", DESKTOP_EVAL_RESUME=str(fixture.parent))
                else:
                    native(key)
            except (RuntimeError, ValueError) as err:
                status = "FAIL"
                print(err)
            seconds = round(time.monotonic()-start, 2)
            print(status, key, seconds, flush=True)
            report["cases"].append(dict(name=key, layer="host" if key in HOST else "desktop",
                                        status=status, seconds=seconds))
            (out / "report.json").write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    return int(any(case["status"] != "PASS" for case in report["cases"]))

if __name__ == "__main__":
    sys.exit(main())
