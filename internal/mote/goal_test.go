package mote

import (
	"encoding/json"
	"errors"
	"math"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestGoalClientContractAndOldKernelFallback(t *testing.T) {
	t.Run("supported kernel start status stop", func(t *testing.T) {
		var received map[string]any
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch {
			case r.Method == http.MethodPost && r.URL.Path == "/api/v1/sessions/s1/goal":
				if err := json.NewDecoder(r.Body).Decode(&received); err != nil {
					t.Errorf("decode goal body: %v", err)
				}
				w.WriteHeader(http.StatusAccepted)
				_ = json.NewEncoder(w).Encode(map[string]string{"run_id": "run-1", "goal_id": "goal-1"})
			case r.Method == http.MethodGet && r.URL.Path == "/api/v1/sessions/s1/goal":
				_ = json.NewEncoder(w).Encode(GoalState{
					ID:                "goal-1",
					SessionID:         "s1",
					Goal:              "fix tests",
					VerifyCommand:     "go test ./...",
					Status:            "running",
					Cycle:             1,
					MaxCycles:         4,
					TotalSteps:        3,
					TotalCostUSD:      0.015,
					LastVerifyOK:      false,
					LastVerifySummary: "FAIL pkg/foo",
				})
			case r.Method == http.MethodGet && r.URL.Path == "/api/v1/sessions/s-none/goal":
				http.NotFound(w, r)
			case r.Method == http.MethodPost && r.URL.Path == "/api/v1/sessions/s1/goal/stop":
				_ = json.NewEncoder(w).Encode(map[string]bool{"stopped": true})
			default:
				http.NotFound(w, r)
			}
		}))
		defer srv.Close()

		c := NewClient(srv.URL, "tok")
		res, err := c.StartGoal(t.Context(), "s1", GoalRequest{
			Goal:       "  fix tests ",
			Verify:     "go test ./...",
			MaxCycles:  4,
			MaxCostUSD: 2.5,
			Mode:       "auto", // desktop-only field must NOT be sent to Mote's strict /goal decoder
		})
		if err != nil {
			t.Fatalf("StartGoal: %v", err)
		}
		if res.RunID != "run-1" || res.GoalID != "goal-1" || res.SessionID != "s1" {
			t.Fatalf("StartGoal result = %+v", res)
		}
		if _, leaked := received["mode"]; leaked {
			t.Fatalf("StartGoal leaked desktop-only field 'mode': %+v", received)
		}
		if received["goal"] != "fix tests" || received["verify"] != "go test ./..." {
			t.Fatalf("received body = %+v", received)
		}

		st, err := c.GoalStatus(t.Context(), "s1")
		if err != nil || st == nil || st.ID != "goal-1" || st.Cycle != 1 || st.LastVerifySummary != "FAIL pkg/foo" {
			t.Fatalf("GoalStatus(s1) = %+v, %v", st, err)
		}
		none, err := c.GoalStatus(t.Context(), "s-none")
		if err != nil || none != nil {
			t.Fatalf("GoalStatus(s-none) = %+v, %v; want nil, nil", none, err)
		}
		stopped, err := c.StopGoal(t.Context(), "s1")
		if err != nil || !stopped {
			t.Fatalf("StopGoal = %v, %v", stopped, err)
		}
	})

	t.Run("old kernel without goal routes returns ErrGoalUnsupported", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Method == http.MethodGet && r.URL.Path == "/api/v1/sessions/s1/state" {
				_ = json.NewEncoder(w).Encode(SessionState{SessionID: "s1"})
				return
			}
			http.NotFound(w, r)
		}))
		defer srv.Close()

		c := NewClient(srv.URL, "tok")
		if _, err := c.StartGoal(t.Context(), "s1", GoalRequest{Goal: "do work"}); !errors.Is(err, ErrGoalUnsupported) {
			t.Fatalf("StartGoal old kernel err = %v, want ErrGoalUnsupported", err)
		}
		if st, err := c.GoalStatus(t.Context(), "s1"); err != nil || st != nil {
			t.Fatalf("GoalStatus old kernel = %+v, %v; want nil, nil", st, err)
		}
		if _, err := c.StopGoal(t.Context(), "s1"); !errors.Is(err, ErrGoalUnsupported) {
			t.Fatalf("StopGoal old kernel err = %v, want ErrGoalUnsupported", err)
		}
	})

	t.Run("client validation", func(t *testing.T) {
		c := NewClient("http://127.0.0.1:1", "")
		if _, err := c.StartGoal(t.Context(), "s1", GoalRequest{Goal: "   "}); err == nil {
			t.Fatal("expected error for blank goal")
		}
		if _, err := c.StartGoal(t.Context(), "s1", GoalRequest{Goal: "ok", MaxCycles: -1}); err == nil {
			t.Fatal("expected error for negative max_cycles")
		}
		if _, err := c.StartGoal(t.Context(), "s1", GoalRequest{Goal: "ok", MaxCostUSD: math.NaN()}); err == nil {
			t.Fatal("expected error for NaN max_cost_usd")
		}
	})

	t.Run("pending interactions, goal recovery, and agent patch contracts", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch {
			case r.Method == http.MethodGet && r.URL.Path == "/api/v1/pending":
				_ = json.NewEncoder(w).Encode(map[string]any{
					"items": []PendingInteraction{{
						ID:              "appr-1",
						Kind:            "approval",
						SessionID:       "sub-1",
						ParentSessionID: "s1",
						AgentProfile:    "coder",
						ToolName:        "run_command",
						Summary:         "Allow run_command?",
					}},
				})
			case r.Method == http.MethodGet && r.URL.Path == "/api/v1/sessions/s1/goal/recovery":
				_ = json.NewEncoder(w).Encode(GoalRecoveryReport{
					Goal:             GoalState{ID: "g1", SessionID: "s1", Goal: "fix", Status: "interrupted", BaseCommit: "aaaa1111"},
					CurrentHead:      "bbbb2222",
					HeadChanged:      true,
					DirtyFiles:       []string{"main.go"},
					RemainingCycles:  3,
					RemainingCostUSD: 1.5,
					CanResume:        true,
					Warnings:         []string{"head changed"},
				})
			case r.Method == http.MethodGet && r.URL.Path == "/api/v1/sessions/s1/agents/sub-1/patch":
				_ = json.NewEncoder(w).Encode(AgentWorktreeInfo{
					Isolated:     true,
					BaseCommit:   "aaaa1111",
					ChangedFiles: []string{"main.go"},
					Patch:        "--- a/main.go\n+++ b/main.go\n",
				})
			default:
				http.NotFound(w, r)
			}
		}))
		defer srv.Close()

		c := NewClient(srv.URL, "tok")
		items, err := c.PendingInteractions(t.Context())
		if err != nil || len(items) != 1 || items[0].AgentProfile != "coder" || items[0].ParentSessionID != "s1" {
			t.Fatalf("PendingInteractions = %+v, %v", items, err)
		}
		rec, err := c.GoalRecovery(t.Context(), "s1")
		if err != nil || rec == nil || !rec.HeadChanged || !rec.CanResume || rec.RemainingCycles != 3 {
			t.Fatalf("GoalRecovery = %+v, %v", rec, err)
		}
		if none, err := c.GoalRecovery(t.Context(), "missing"); err != nil || none != nil {
			t.Fatalf("GoalRecovery(missing) = %+v, %v", none, err)
		}
		patch, err := c.AgentPatch(t.Context(), "s1", "sub-1")
		if err != nil || patch == nil || !patch.Isolated || patch.Patch == "" {
			t.Fatalf("AgentPatch = %+v, %v", patch, err)
		}
		if none, err := c.AgentPatch(t.Context(), "s1", "missing"); err != nil || none != nil {
			t.Fatalf("AgentPatch(missing) = %+v, %v", none, err)
		}
	})
}
