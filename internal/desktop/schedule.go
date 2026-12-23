package desktop

import (
	"context"
	"errors"
	"log"
	"strings"
	"time"

	"github.com/egoist/mygo"

	"github.com/zhimoe/mote-bench/internal/mote"
	"github.com/zhimoe/mote-bench/internal/scheduler"
)

var schedulesEvent = mygo.NewEvent[[]scheduler.Task]("schedules")

func (d *Desktop) OpenAtLogin() bool {
	return mygo.App.OpenAtLogin()
}

func (d *Desktop) SetOpenAtLogin(enabled bool) (opErr error) {
	defer func() { d.record("", "", "app.openAtLogin", "", opErr) }()
	return mygo.App.SetOpenAtLogin(enabled)
}

func (d *Desktop) Schedules() []scheduler.Task {
	if d.schedules == nil {
		return nil
	}
	return d.schedules.List()
}

func (d *Desktop) SaveSchedule(task scheduler.Task) (result scheduler.Task, opErr error) {
	defer func() { d.record(task.Directory, "", "schedule.save", task.Name, opErr) }()
	if d.schedules == nil {
		return scheduler.Task{}, errors.New("scheduler is unavailable")
	}
	if _, err := d.folders.Get(task.Directory); err != nil {
		return scheduler.Task{}, err
	}
	return d.schedules.Save(task)
}

func (d *Desktop) DeleteSchedule(id string) (opErr error) {
	defer func() { d.record("", "", "schedule.delete", id, opErr) }()
	if d.schedules == nil {
		return errors.New("scheduler is unavailable")
	}
	return d.schedules.Delete(id)
}

func (d *Desktop) RunScheduleNow(ctx context.Context, id string) (opErr error) {
	defer func() { d.record("", "", "schedule.runNow", id, opErr) }()
	if d.schedules == nil {
		return errors.New("scheduler is unavailable")
	}
	return d.schedules.RunNow(context.WithoutCancel(ctx), id)
}

// ValidateCron validates a 5-field cron expression and returns the next run
// timestamp in Unix milliseconds.
func (d *Desktop) ValidateCron(expr string) (int64, error) {
	sched, err := scheduler.ParseCron(expr)
	if err != nil {
		return 0, err
	}
	next, err := sched.Next(time.Now())
	if err != nil {
		return 0, err
	}
	return next.UnixMilli(), nil
}

func (d *Desktop) runScheduledTask(ctx context.Context, task scheduler.Task) (sessionID string, opErr error) {
	defer func() { d.record(task.Directory, sessionID, "schedule.run", task.Name, opErr) }()
	if _, err := d.folders.Get(task.Directory); err != nil {
		return "", err
	}
	sessionID = ""
	if task.ReuseSession && task.SessionID != "" {
		sessionID = task.SessionID
	} else {
		created, err := d.Create(ctx, task.Directory, "["+task.Name+"] "+time.Now().Format("01-02 15:04"))
		if err != nil {
			return "", err
		}
		sessionID = created.ID
	}
	prompt := task.Prompt
	if skill := strings.TrimSpace(task.Skill); skill != "" {
		prompt = "请使用技能 `" + skill + "` 来完成以下任务：\n\n" + prompt
	}
	req := mote.PromptRequest{Text: prompt}
	if task.Model.Provider != "" && task.Model.ID != "" {
		req.Model = &mote.ModelRef{Provider: task.Model.Provider, ID: task.Model.ID}
	}
	if _, err := d.Prompt(ctx, task.Directory, sessionID, req); err != nil {
		log.Printf("schedule %q failed: %v", task.Name, err)
		d.Notify(task.Name, d.nativeLabel("定时任务启动失败："+err.Error(), "Scheduled task failed: "+err.Error()), task.Directory, sessionID)
		return sessionID, err
	}
	// Wait for the turn to settle so scheduler overlap protection, LastStatus,
	// and DurationMs reflect the real execution rather than enqueue latency.
	if srv := d.mote.Running(task.Directory); srv != nil {
		waitCtx, cancel := context.WithTimeout(ctx, 15*time.Minute)
		defer cancel()
		ticker := time.NewTicker(500 * time.Millisecond)
		defer ticker.Stop()
		for {
			st, err := srv.Client().State(waitCtx, sessionID)
			if err != nil {
				return sessionID, err
			}
			if !st.Busy {
				break
			}
			select {
			case <-waitCtx.Done():
				return sessionID, waitCtx.Err()
			case <-ticker.C:
			}
		}
	}
	return sessionID, nil
}
