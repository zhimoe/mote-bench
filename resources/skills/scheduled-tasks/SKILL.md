---
name: scheduled-tasks
description: Create, list, pause, resume, or delete MoteBench Automations (scheduled prompts) from a natural-language request. Use when the user asks to run a prompt periodically or at a set time, e.g. "every morning summarize commits", "every 30 minutes check CI", "schedule this weekly", "remind me every day", "cron", "定时任务".
---

# Scheduled tasks (MoteBench Automations)

MoteBench runs cron-scheduled prompts in the desktop host. While the app is
running it exposes a small loopback HTTP API to your shell. Always manage
schedules through this API; never edit `schedules.json` or app data files.

## Browser workflows

For an explicitly requested recurring browser SOP, schedule its reviewed skill name or the complete verified semantic steps, approved site and non-secret inputs. Include the expected result, failure reporting and closing the task label. Use a fresh session. Do not schedule raw flow captures, cookies, transient element refs or direct request replay. Stop and report when login or approval is required. Never use recording consent as authorization to schedule or submit.

## Connection

1. If `DESK_SCHEDULER_URL` and `DESK_SCHEDULER_TOKEN` are already set in your
   environment, use them.
2. Otherwise read the connection file the desktop keeps at a fixed per-OS path
   (this is needed because Mote's macOS sandbox strips custom environment
   variables from shell commands):

   - macOS: `"$HOME/Library/Application Support/MoteBench/scheduler.json"`
   - Windows (PowerShell): `Join-Path $env:APPDATA "MoteBench\scheduler.json"`
   - Linux: `"${XDG_CONFIG_HOME:-$HOME/.config}/MoteBench/scheduler.json"`

   The file is JSON: `{"url":"http://127.0.0.1:PORT","token":"..."}`. Read it with
   your file tools or shell and extract `url` and `token`.
3. If neither is available (for example sandboxed Linux cannot see the file),
   tell the user to open **Settings → Automations** in MoteBench to create the
   task, and stop.

Every request needs `Authorization: Bearer <token>` and `Content-Type: application/json`.

## API

- `GET $URL/workspaces` → `[{"directory":"/abs/path","name":"repo"}]`
- `GET $URL/schedules` → tasks with `id`, `name`, `directory`, `prompt`, `cron`,
  `enabled`, `reuseSession`, `nextRunAt`, `lastRunAt`, `lastStatus`,
  `lastError`, `lastSessionId`.
- `POST $URL/schedules` → create or update a task.
  - Omit `id` to create: `name`, `directory`, `prompt`, `cron` required;
    `enabled` defaults to true; `reuseSession` defaults to false.
  - Include `id` to update; only the fields you send change, so
    `{"id":"<id>","enabled":false}` pauses a task.
  - Optional: `model` (`{"provider":"...","id":"..."}`), `reuseSession`,
    `sessionId`.
- `DELETE $URL/schedules/<id>` → remove a task (`204 No Content`).

Errors come back as `{"error":"..."}` with a non-2xx status. Read the response
and surface errors to the user.

### Cron syntax

5 fields in local system time: `minute hour day-of-month month weekday`
(weekday `0`/`7` = Sunday). `@hourly`, `@daily`, `@weekly` are accepted.

| Request | Cron |
| --- | --- |
| every day at 09:00 | `0 9 * * *` |
| weekdays at 08:30 | `30 8 * * 1-5` |
| every 30 minutes | `*/30 * * * *` |
| every Monday at 10:00 | `0 10 * * 1` |
| first of each month at 09:00 | `0 9 1 * *` |

## Workflows

### Create from one sentence

1. List workspaces and pick the matching one (prefer the workspace containing
   the current directory, otherwise the one the user named).
2. Turn the request into a short `name`, a `cron` expression, and a
   **self-contained** `prompt` that a fresh session can execute later. The
   prompt must not depend on this conversation; include absolute paths,
   instructions, and expected output.
3. Create it (bash/zsh example; on Windows use curl.exe or Invoke-RestMethod):

```bash
curl -sS -X POST "$URL/schedules" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  --data-binary '{"name":"Daily standup digest","directory":"/abs/path","prompt":"Summarize commits from the last 24 hours and any failing tests.","cron":"0 9 * * *","enabled":true,"reuseSession":false}'
```

4. Confirm using the returned task: name, cron, workspace, and note that runs
   happen only while MoteBench is open (closing the window keeps it in the tray).

### List / inspect

`GET /schedules`, then summarize name, cron, enabled state, next run (convert
`nextRunAt` from Unix ms), and last status.

### Update, pause, resume

Find the id with `GET /schedules`, then `POST /schedules` with `id` and only the
fields to change. If several tasks match the user's description, ask which one.

### Delete

Find the id, `DELETE /schedules/<id>`, and confirm. Existing sessions are kept.

## Rules

- Never edit `schedules.json` or other app data files directly.
- Use the exact workspace `directory` returned by `/workspaces`.
- Default to a fresh session per run (`reuseSession: false`) unless the user
  explicitly asks to continue in the same session.
- Convert natural-language times faithfully; ask one brief clarifying question
  if the time or workspace is genuinely ambiguous.
- Report the authoritative fields returned by the API; do not guess values.
