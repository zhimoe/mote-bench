package mote

import (
	"bufio"
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// Client is an authenticated loopback client for one `mote serve` process.
type Client struct {
	baseURL string
	token   string
	http    *http.Client
}

func NewClient(baseURL, token string) *Client {
	return &Client{
		baseURL: strings.TrimRight(baseURL, "/"),
		token:   token,
		http:    &http.Client{Timeout: 60 * time.Second},
	}
}

func (c *Client) URL() string { return c.baseURL }

func NewToken() (string, error) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return hex.EncodeToString(buf), nil
}

type apiError struct {
	Error string `json:"error"`
}

func (c *Client) request(ctx context.Context, method, path string, body io.Reader, contentType string) (*http.Request, error) {
	req, err := http.NewRequestWithContext(ctx, method, c.baseURL+path, body)
	if err != nil {
		return nil, err
	}
	if c.token != "" {
		req.Header.Set("Authorization", "Bearer "+c.token)
	}
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	req.Header.Set("Accept", "application/json")
	return req, nil
}

func (c *Client) do(ctx context.Context, method, path string, in, out any) error {
	_, err := c.doStatus(ctx, method, path, in, out)
	return err
}

func (c *Client) doStatus(ctx context.Context, method, path string, in, out any) (int, error) {
	var body io.Reader
	contentType := ""
	if in != nil {
		raw, err := json.Marshal(in)
		if err != nil {
			return 0, err
		}
		body = bytes.NewReader(raw)
		contentType = "application/json"
	}
	req, err := c.request(ctx, method, path, body, contentType)
	if err != nil {
		return 0, err
	}
	return c.roundTrip(req, out)
}

func (c *Client) roundTrip(req *http.Request, out any) (int, error) {
	resp, err := c.http.Do(req)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		raw, _ := io.ReadAll(io.LimitReader(resp.Body, 64<<10))
		msg := strings.TrimSpace(string(raw))
		var parsed apiError
		if json.Unmarshal(raw, &parsed) == nil && parsed.Error != "" {
			msg = parsed.Error
		}
		if msg == "" {
			msg = fmt.Sprintf("mote returned HTTP %d", resp.StatusCode)
		}
		return resp.StatusCode, errors.New(msg)
	}
	if out == nil {
		_, _ = io.Copy(io.Discard, resp.Body)
		return resp.StatusCode, nil
	}
	if err := json.NewDecoder(resp.Body).Decode(out); err != nil {
		if errors.Is(err, io.EOF) {
			return resp.StatusCode, nil
		}
		return resp.StatusCode, err
	}
	return resp.StatusCode, nil
}

func sidPath(sid, action string) string {
	return "/api/v1/sessions/" + url.PathEscape(sid) + action
}

func (c *Client) ListSessions(ctx context.Context) ([]Session, error) {
	var out struct {
		Sessions []Session `json:"sessions"`
	}
	err := c.do(ctx, http.MethodGet, "/api/v1/sessions", nil, &out)
	return out.Sessions, err
}

func (c *Client) CreateSession(ctx context.Context, title string) (Session, error) {
	var out Session
	err := c.do(ctx, http.MethodPost, "/api/v1/sessions", map[string]any{"title": title}, &out)
	return out, err
}

func (c *Client) DeleteSession(ctx context.Context, sid string) error {
	return c.do(ctx, http.MethodDelete, sidPath(sid, "")+"?purge_files=true", nil, nil)
}

func (c *Client) Messages(ctx context.Context, sid string) (History, error) {
	var raw struct {
		Messages []Message `json:"messages"`
		LastSeq  int64     `json:"last_seq"`
		Draft    string    `json:"draft"`
	}
	err := c.do(ctx, http.MethodGet, sidPath(sid, "/messages"), nil, &raw)
	return History{Messages: raw.Messages, LastSeq: raw.LastSeq, Draft: raw.Draft}, err
}

func (c *Client) State(ctx context.Context, sid string) (SessionState, error) {
	var out SessionState
	err := c.do(ctx, http.MethodGet, sidPath(sid, "/state"), nil, &out)
	return out, err
}

func (c *Client) RenameSession(ctx context.Context, sid, title string) error {
	return c.do(ctx, http.MethodPost, sidPath(sid, "/rename"), map[string]any{"title": title}, nil)
}

func (c *Client) SetSessionModel(ctx context.Context, sid, provider, model string) error {
	return c.do(ctx, http.MethodPost, "/api/v1/model", map[string]any{"session_id": sid, "provider": provider, "model": model}, nil)
}

func (c *Client) SetSessionMode(ctx context.Context, sid, mode string) (string, error) {
	var out struct {
		Mode string `json:"mode"`
	}
	err := c.do(ctx, http.MethodPost, "/api/v1/mode", map[string]any{"session_id": sid, "mode": mode}, &out)
	return out.Mode, err
}

func (c *Client) SetEffort(ctx context.Context, sid, level string) (string, error) {
	var out struct {
		Level string `json:"level"`
	}
	err := c.do(ctx, http.MethodPost, sidPath(sid, "/effort"), map[string]any{"level": level}, &out)
	return out.Level, err
}

type promptBody struct {
	QueueMode string            `json:"queue_mode,omitempty"`
	Prompt    string            `json:"prompt"`
	Wait      bool              `json:"wait"`
	Images    []ImageAttachment `json:"images,omitempty"`
}

func (c *Client) Prompt(ctx context.Context, sid, prompt, queueMode string, images []ImageAttachment) (PromptResult, error) {
	body := promptBody{QueueMode: queueMode, Prompt: prompt, Wait: false}
	for _, img := range images {
		body.Images = append(body.Images, ImageAttachment{MIMEType: img.MIMEType, Data: img.Data, Path: img.Path})
	}
	req, err := c.newJSONRequest(ctx, http.MethodPost, sidPath(sid, "/prompt"), body)
	if err != nil {
		return PromptResult{}, err
	}
	key, err := NewToken()
	if err != nil {
		return PromptResult{}, fmt.Errorf("generate idempotency key: %w", err)
	}
	req.Header.Set("Idempotency-Key", key[:min(24, len(key))])
	var out struct {
		SessionID string `json:"session_id"`
		Trace     struct {
			SessionID string `json:"session_id"`
			TurnID    string `json:"turn_id"`
		} `json:"trace"`
	}
	if _, err := c.roundTrip(req, &out); err != nil {
		return PromptResult{}, err
	}
	sessionID := out.SessionID
	if sessionID == "" {
		sessionID = out.Trace.SessionID
	}
	return PromptResult{TurnID: out.Trace.TurnID, SessionID: sessionID}, nil
}

func (c *Client) newJSONRequest(ctx context.Context, method, path string, in any) (*http.Request, error) {
	raw, err := json.Marshal(in)
	if err != nil {
		return nil, err
	}
	return c.request(ctx, method, path, bytes.NewReader(raw), "application/json")
}

func (c *Client) Steer(ctx context.Context, sid, text string) error {
	return c.do(ctx, http.MethodPost, sidPath(sid, "/steer"), map[string]any{"text": text}, nil)
}

func (c *Client) FollowUp(ctx context.Context, sid, prompt string, images []ImageAttachment) error {
	return c.do(ctx, http.MethodPost, sidPath(sid, "/followup"), map[string]any{"prompt": prompt, "images": images}, nil)
}

func (c *Client) Cancel(ctx context.Context, sid string) error {
	return c.do(ctx, http.MethodPost, sidPath(sid, "/cancel"), map[string]any{}, nil)
}

type goalBody struct {
	Goal       string  `json:"goal"`
	Verify     string  `json:"verify,omitempty"`
	MaxCycles  int     `json:"max_cycles,omitzero"`
	MaxCostUSD float64 `json:"max_cost_usd,omitzero"`
}

func (c *Client) StartGoal(ctx context.Context, sid string, req GoalRequest) (GoalStartResult, error) {
	goalText := strings.TrimSpace(req.Goal)
	if goalText == "" {
		return GoalStartResult{}, errors.New("goal prompt must not be empty")
	}
	if req.MaxCycles < 0 {
		return GoalStartResult{}, errors.New("max_cycles must not be negative")
	}
	if math.IsNaN(req.MaxCostUSD) || math.IsInf(req.MaxCostUSD, 0) || req.MaxCostUSD < 0 {
		return GoalStartResult{}, errors.New("max_cost_usd must be a non-negative finite number")
	}
	body := goalBody{
		Goal:       goalText,
		Verify:     strings.TrimSpace(req.Verify),
		MaxCycles:  req.MaxCycles,
		MaxCostUSD: req.MaxCostUSD,
	}
	var out GoalStartResult
	status, err := c.doStatus(ctx, http.MethodPost, sidPath(sid, "/goal"), body, &out)
	if err != nil {
		if status == http.StatusMethodNotAllowed {
			return GoalStartResult{}, ErrGoalUnsupported
		}
		if status == http.StatusNotFound {
			// Distinguish an older Mote kernel missing /goal from a nonexistent session.
			if _, serr := c.State(ctx, sid); serr == nil {
				return GoalStartResult{}, ErrGoalUnsupported
			}
		}
		return GoalStartResult{}, err
	}
	if out.SessionID == "" {
		out.SessionID = sid
	}
	return out, nil
}

// GoalStatus returns the active or most recent goal state for sid, or (nil, nil)
// when no goal has been run in the session (or the kernel does not expose /goal).
func (c *Client) GoalStatus(ctx context.Context, sid string) (*GoalState, error) {
	var out GoalState
	status, err := c.doStatus(ctx, http.MethodGet, sidPath(sid, "/goal"), nil, &out)
	if err != nil {
		if status == http.StatusNotFound || status == http.StatusMethodNotAllowed {
			return nil, nil
		}
		return nil, err
	}
	if out.ID == "" && out.Goal == "" && out.Status == "" {
		return nil, nil
	}
	return &out, nil
}

func (c *Client) StopGoal(ctx context.Context, sid string) (bool, error) {
	var out struct {
		Stopped bool `json:"stopped"`
	}
	status, err := c.doStatus(ctx, http.MethodPost, sidPath(sid, "/goal/stop"), map[string]any{}, &out)
	if err != nil {
		if status == http.StatusMethodNotAllowed {
			return false, ErrGoalUnsupported
		}
		if status == http.StatusNotFound {
			if _, serr := c.State(ctx, sid); serr == nil {
				return false, ErrGoalUnsupported
			}
		}
		return false, err
	}
	return out.Stopped, nil
}

func (c *Client) GoalRecovery(ctx context.Context, sid string) (*GoalRecoveryReport, error) {
	var out GoalRecoveryReport
	status, err := c.doStatus(ctx, http.MethodGet, sidPath(sid, "/goal/recovery"), nil, &out)
	if err != nil {
		if status == http.StatusNotFound || status == http.StatusMethodNotAllowed {
			return nil, nil
		}
		return nil, err
	}
	if out.Goal.ID == "" && out.Goal.Goal == "" {
		return nil, nil
	}
	return &out, nil
}

func (c *Client) PendingInteractions(ctx context.Context) ([]PendingInteraction, error) {
	var out struct {
		Items []PendingInteraction `json:"items"`
	}
	status, err := c.doStatus(ctx, http.MethodGet, "/api/v1/pending", nil, &out)
	if err != nil {
		if status == http.StatusNotFound || status == http.StatusMethodNotAllowed {
			return []PendingInteraction{}, nil
		}
		return nil, err
	}
	if out.Items == nil {
		return []PendingInteraction{}, nil
	}
	return out.Items, nil
}

func (c *Client) Compact(ctx context.Context, sid string) (CompactResult, error) {
	var out CompactResult
	err := c.do(ctx, http.MethodPost, sidPath(sid, "/compact"), map[string]any{}, &out)
	return out, err
}

func (c *Client) Fork(ctx context.Context, sid, messageID, title string) (Session, error) {
	var out Session
	err := c.do(ctx, http.MethodPost, sidPath(sid, "/fork"), map[string]any{"message_id": messageID, "title": title}, &out)
	return out, err
}

func (c *Client) RewindPreview(ctx context.Context, sid, messageID string) (RewindPreview, error) {
	var out RewindPreview
	err := c.do(ctx, http.MethodPost, sidPath(sid, "/rewind/preview"), map[string]any{"message_id": messageID}, &out)
	return out, err
}

func (c *Client) Rewind(ctx context.Context, sid, messageID string) (RewindResult, error) {
	var out RewindResult
	err := c.do(ctx, http.MethodPost, sidPath(sid, "/rewind"), map[string]any{"message_id": messageID}, &out)
	return out, err
}

func (c *Client) Approve(ctx context.Context, approvalID string, approved, always bool) error {
	return c.do(ctx, http.MethodPost, "/api/v1/approvals/"+url.PathEscape(approvalID), map[string]any{"approved": approved, "always_allow": always}, nil)
}

func (c *Client) Answer(ctx context.Context, askID, answer string) error {
	return c.do(ctx, http.MethodPost, "/api/v1/asks/"+url.PathEscape(askID), map[string]any{"answer": answer}, nil)
}

func (c *Client) Queue(ctx context.Context, sid string) (QueueState, error) {
	var out QueueState
	err := c.do(ctx, http.MethodGet, sidPath(sid, "/queue"), nil, &out)
	return out, err
}

func (c *Client) RemoveQueueItem(ctx context.Context, sid, itemID string) (bool, error) {
	var out struct {
		Removed bool `json:"removed"`
	}
	err := c.do(ctx, http.MethodDelete, sidPath(sid, "/queue/")+url.PathEscape(itemID), nil, &out)
	return out.Removed, err
}

func (c *Client) ClearQueue(ctx context.Context, sid string) error {
	return c.do(ctx, http.MethodPost, sidPath(sid, "/queue/clear"), map[string]any{}, nil)
}

func (c *Client) Usage(ctx context.Context, sid string) (UsageReport, error) {
	var out UsageReport
	err := c.do(ctx, http.MethodGet, sidPath(sid, "/usage"), nil, &out)
	return out, err
}

func (c *Client) Traces(ctx context.Context, sid string) ([]TurnTrace, error) {
	var out struct {
		Traces []TurnTrace `json:"traces"`
	}
	err := c.do(ctx, http.MethodGet, sidPath(sid, "/traces"), nil, &out)
	return out.Traces, err
}

func (c *Client) Changes(ctx context.Context, sid, messageID string) ([]map[string]any, error) {
	path := sidPath(sid, "/changes")
	if messageID != "" {
		path += "?message_id=" + url.QueryEscape(messageID)
	}
	var out struct {
		Changes []map[string]any `json:"changes"`
	}
	err := c.do(ctx, http.MethodGet, path, nil, &out)
	return out.Changes, err
}

func (c *Client) Diff(ctx context.Context, sid, messageID string) (SessionDiff, error) {
	path := sidPath(sid, "/diff")
	if messageID != "" {
		path += "?message_id=" + url.QueryEscape(messageID)
	}
	var out SessionDiff
	err := c.do(ctx, http.MethodGet, path, nil, &out)
	return out, err
}

func (c *Client) Export(ctx context.Context, sid, format string) (string, error) {
	var out struct {
		Content string `json:"content"`
	}
	path := sidPath(sid, "/export") + "?format=" + url.QueryEscape(format)
	err := c.do(ctx, http.MethodGet, path, nil, &out)
	return out.Content, err
}

func (c *Client) Search(ctx context.Context, query string, limit int) ([]SearchHit, error) {
	path := "/api/v1/sessions/search?q=" + url.QueryEscape(query)
	if limit > 0 {
		path += fmt.Sprintf("&limit=%d", limit)
	}
	var out struct {
		Hits []SearchHit `json:"hits"`
	}
	err := c.do(ctx, http.MethodGet, path, nil, &out)
	return out.Hits, err
}

func (c *Client) Capabilities(ctx context.Context) (Capabilities, error) {
	var out Capabilities
	err := c.do(ctx, http.MethodGet, "/api/v1/capabilities", nil, &out)
	return out, err
}

func (c *Client) Doctor(ctx context.Context) (DoctorReport, error) {
	var out DoctorReport
	err := c.do(ctx, http.MethodGet, "/api/v1/doctor", nil, &out)
	return out, err
}

func (c *Client) Models(ctx context.Context, sid string) (ModelsReport, error) {
	path := "/api/v1/models"
	if sid != "" {
		path += "?session_id=" + url.QueryEscape(sid)
	}
	var out ModelsReport
	err := c.do(ctx, http.MethodGet, path, nil, &out)
	return out, err
}

func (c *Client) Skills(ctx context.Context) ([]SkillInfo, error) {
	var out struct {
		Skills []SkillInfo `json:"skills"`
	}
	err := c.do(ctx, http.MethodGet, "/api/v1/skills", nil, &out)
	return out.Skills, err
}

func (c *Client) MCPStatus(ctx context.Context) ([]MCPServerStatus, error) {
	var out struct {
		Servers []MCPServerStatus `json:"servers"`
	}
	err := c.do(ctx, http.MethodGet, "/api/v1/mcp", nil, &out)
	return out.Servers, err
}

func (c *Client) Plugins(ctx context.Context) ([]PluginInfo, error) {
	var out struct {
		Plugins []PluginInfo `json:"plugins"`
	}
	err := c.do(ctx, http.MethodGet, "/api/v1/plugins", nil, &out)
	return out.Plugins, err
}

func (c *Client) Audit(ctx context.Context, sid string, limit int) ([]AuditEvent, error) {
	path := "/api/v1/audit?limit=" + fmt.Sprint(limit)
	if sid != "" {
		path += "&session_id=" + url.QueryEscape(sid)
	}
	var out struct {
		Events []AuditEvent `json:"audit_events"`
	}
	err := c.do(ctx, http.MethodGet, path, nil, &out)
	return out.Events, err
}

func (c *Client) Reload(ctx context.Context) error {
	return c.do(ctx, http.MethodPost, "/api/v1/reload", map[string]any{}, nil)
}

func (c *Client) Agents(ctx context.Context, sid string) ([]Session, error) {
	var out struct {
		Agents []Session `json:"agents"`
	}
	err := c.do(ctx, http.MethodGet, sidPath(sid, "/agents"), nil, &out)
	return out.Agents, err
}

func (c *Client) AgentReport(ctx context.Context, sid, agentID string) (AgentReport, error) {
	var out AgentReport
	err := c.do(ctx, http.MethodGet, sidPath(sid, "/agents/")+url.PathEscape(agentID), nil, &out)
	return out, err
}

func (c *Client) AgentPatch(ctx context.Context, sid, agentID string) (*AgentWorktreeInfo, error) {
	var out AgentWorktreeInfo
	status, err := c.doStatus(ctx, http.MethodGet, sidPath(sid, "/agents/")+url.PathEscape(agentID)+"/patch", nil, &out)
	if err != nil {
		if status == http.StatusNotFound || status == http.StatusMethodNotAllowed {
			return nil, nil
		}
		return nil, err
	}
	return &out, nil
}

func (c *Client) SteerAgent(ctx context.Context, sid, agentID, text string) error {
	return c.do(ctx, http.MethodPost, sidPath(sid, "/agents/")+url.PathEscape(agentID)+"/steer", map[string]any{"text": text}, nil)
}

func (c *Client) StopAgent(ctx context.Context, sid, agentID string) (bool, error) {
	var out struct {
		Stopped bool `json:"stopped"`
	}
	err := c.do(ctx, http.MethodPost, sidPath(sid, "/agents/")+url.PathEscape(agentID)+"/stop", map[string]any{}, &out)
	return out.Stopped, err
}

func (c *Client) Artifacts(ctx context.Context, sid string) ([]Artifact, error) {
	var out struct {
		Artifacts []Artifact `json:"artifacts"`
	}
	err := c.do(ctx, http.MethodGet, sidPath(sid, "/artifacts"), nil, &out)
	return out.Artifacts, err
}

func (c *Client) Upload(ctx context.Context, sid, name string, data []byte) (Artifact, error) {
	var out Artifact
	req, err := c.request(ctx, http.MethodPost, sidPath(sid, "/uploads")+"?name="+url.QueryEscape(name), bytes.NewReader(data), "application/octet-stream")
	if err != nil {
		return out, err
	}
	_, err = c.roundTrip(req, &out)
	return out, err
}

func (c *Client) ArtifactBytes(ctx context.Context, sid, artifactID string) ([]byte, string, error) {
	req, err := c.request(ctx, http.MethodGet, sidPath(sid, "/artifacts/")+url.PathEscape(artifactID), nil, "")
	if err != nil {
		return nil, "", err
	}
	req.Header.Set("Accept", "*/*")
	resp, err := c.http.Do(req)
	if err != nil {
		return nil, "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		raw, _ := io.ReadAll(io.LimitReader(resp.Body, 8<<10))
		return nil, "", fmt.Errorf("download failed: %s", strings.TrimSpace(string(raw)))
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, 64<<20))
	return data, resp.Header.Get("Content-Disposition"), err
}

// StreamEvents consumes the session SSE stream until the connection ends or
// ctx is cancelled. Missed events from lastSeq are replayed by the server.
func (c *Client) StreamEvents(ctx context.Context, sid string, lastSeq int64, onEvent func(Event), onResync func()) error {
	streamCtx, cancelStream := context.WithCancel(ctx)
	defer cancelStream()
	req, err := c.request(streamCtx, http.MethodGet, sidPath(sid, "/events"), nil, "")
	if err != nil {
		return err
	}
	req.Header.Set("Accept", "text/event-stream")
	if lastSeq > 0 {
		req.Header.Set("Last-Event-ID", fmt.Sprint(lastSeq))
	}
	streamClient := &http.Client{Transport: c.http.Transport}
	resp, err := streamClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		raw, _ := io.ReadAll(io.LimitReader(resp.Body, 8<<10))
		return fmt.Errorf("event stream failed: %s", strings.TrimSpace(string(raw)))
	}
	const sseIdleTimeout = 60 * time.Second
	idleTimer := time.AfterFunc(sseIdleTimeout, cancelStream)
	defer idleTimer.Stop()
	reader := bufio.NewReaderSize(resp.Body, 64<<10)
	eventName := ""
	dataLines := make([]string, 0, 4)
	dispatch := func() error {
		if len(dataLines) == 0 {
			eventName = ""
			return nil
		}
		data := strings.Join(dataLines, "\n")
		name := eventName
		eventName = ""
		dataLines = dataLines[:0]
		var probe struct {
			Type string `json:"type"`
		}
		_ = json.Unmarshal([]byte(data), &probe)
		if name == "resync_required" || probe.Type == "resync_required" {
			if onResync != nil {
				onResync()
			}
			return nil
		}
		var ev Event
		if err := json.Unmarshal([]byte(data), &ev); err != nil || ev.Type == "" {
			return nil
		}
		if onEvent != nil {
			onEvent(ev)
		}
		return nil
	}
	for {
		line, err := reader.ReadString('\n')
		if len(line) > 0 {
			idleTimer.Reset(sseIdleTimeout)
			line = strings.TrimRight(line, "\r\n")
			switch {
			case line == "":
				if derr := dispatch(); derr != nil {
					return derr
				}
			case strings.HasPrefix(line, ":"):
				// heartbeat
			case strings.HasPrefix(line, "event:"):
				eventName = strings.TrimSpace(strings.TrimPrefix(line, "event:"))
			case strings.HasPrefix(line, "data:"):
				value := strings.TrimPrefix(line, "data:")
				value = strings.TrimPrefix(value, " ")
				dataLines = append(dataLines, value)
			}
		}
		if err != nil {
			if errors.Is(err, io.EOF) {
				_ = dispatch()
				return io.EOF
			}
			return err
		}
	}
}
