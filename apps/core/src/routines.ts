import type { Routine, RoutineSchedule } from "@carbon/protocol";
import type { Store } from "./db.js";
import type { RunEngine } from "./run-engine.js";

export function nextRun(schedule: RoutineSchedule, from = new Date()): Date {
  if (schedule.kind === "interval") {
    return new Date(from.getTime() + schedule.minutes * 60_000);
  }
  const [hour, minute] = schedule.time.split(":").map(Number);
  const next = new Date(from);
  next.setSeconds(0, 0);
  next.setHours(hour ?? 8, minute ?? 0, 0, 0);

  if (schedule.kind === "daily") {
    if (next <= from) next.setDate(next.getDate() + 1);
    return next;
  }

  const day = schedule.day ?? 1;
  next.setDate(next.getDate() + ((day - next.getDay() + 7) % 7));
  if (next <= from) next.setDate(next.getDate() + 7);
  return next;
}

export class RoutineScheduler {
  private timer: NodeJS.Timeout | undefined;
  private readonly busy = new Set<string>();

  constructor(
    private readonly store: Store,
    private readonly engine: RunEngine,
  ) {}

  start(): void {
    this.ensureNextRuns();
    this.timer = setInterval(() => void this.tick(), 30_000);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  ensureNextRuns(): void {
    for (const routine of this.store.listRoutines()) {
      if (!routine.nextRunAt) {
        this.store.updateRoutineRun(routine.id, routine.lastStatus ?? "scheduled", nextRun(routine.schedule).toISOString());
      }
    }
  }

  async tick(): Promise<void> {
    const now = Date.now();
    for (const routine of this.store.listRoutines()) {
      if (!routine.enabled || this.busy.has(routine.id)) continue;
      const due = routine.nextRunAt ? Date.parse(routine.nextRunAt) : Number.NaN;
      if (Number.isNaN(due) || due > now) continue;
      void this.execute(routine);
    }
  }

  async execute(routine: Routine): Promise<string | undefined> {
    if (this.busy.has(routine.id)) return undefined;
    this.busy.add(routine.id);
    try {
      const workspace = this.store.getWorkspace(routine.workspaceId) ?? this.store.listWorkspaces()[0];
      if (!workspace) return undefined;
      const thread = this.store.createThread({
        workspaceId: workspace.id,
        title: `Routine · ${routine.name}`,
        mode: "forge",
        subMode: "mission",
        permission: routine.permission,
      });
      this.store.addMessage({ threadId: thread.id, role: "user", content: routine.prompt });
      const { runId, done } = this.engine.startRun({
        threadId: thread.id,
        text: routine.prompt,
        mode: "forge",
        subMode: "mission",
        permission: routine.permission,
      });
      await done;
      const run = this.store.getRun(runId);
      const status = run?.status ?? "failed";
      this.store.updateRoutineRun(routine.id, status, nextRun(routine.schedule).toISOString());
      this.store.audit("routine:run", `${routine.name} → ${status}`, runId);
      return runId;
    } finally {
      this.busy.delete(routine.id);
    }
  }
}
