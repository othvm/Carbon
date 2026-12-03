import type { Routine, RoutineSchedule } from "@carbon/protocol";
import type { Store } from "./db.js";
import { announceTelegram, speakLocal } from "./notify.js";
import type { RunEngine } from "./run-engine.js";

const cronField = (text: string, min: number, max: number): number[] => {
  const values = new Set<number>();
  for (const part of text.split(",")) {
    const stepMatch = part.match(/^(\*|\d+(?:-\d+)?)\/(\d+)$/);
    const rangeText = stepMatch ? stepMatch[1]! : part;
    const step = stepMatch ? Number(stepMatch[2]) : 1;
    let start = min;
    let end = max;
    if (rangeText !== "*") {
      const [a, b] = rangeText.split("-").map(Number);
      start = a ?? min;
      end = b ?? a ?? max;
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || step < 1) {
      throw new Error(`Invalid cron field: ${text}`);
    }
    for (let value = start; value <= end; value += step) {
      if (value >= min && value <= max) values.add(value);
    }
  }
  if (values.size === 0) throw new Error(`Invalid cron field: ${text}`);
  return [...values].sort((a, b) => a - b);
};

/** Next matching minute for a standard five-field cron expression. */
export function nextCron(expression: string, from = new Date()): Date {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5) throw new Error("A cron expression needs five fields: minute hour day month weekday");
  const minutes = cronField(parts[0]!, 0, 59);
  const hours = cronField(parts[1]!, 0, 23);
  const days = cronField(parts[2]!, 1, 31);
  const months = cronField(parts[3]!, 1, 12);
  const weekdays = cronField(parts[4]!, 0, 6);
  const cursor = new Date(from);
  cursor.setSeconds(0, 0);
  cursor.setMinutes(cursor.getMinutes() + 1);
  for (let step = 0; step < 60 * 24 * 366; step += 1) {
    if (
      minutes.includes(cursor.getMinutes()) &&
      hours.includes(cursor.getHours()) &&
      days.includes(cursor.getDate()) &&
      months.includes(cursor.getMonth() + 1) &&
      weekdays.includes(cursor.getDay())
    ) {
      return new Date(cursor);
    }
    cursor.setMinutes(cursor.getMinutes() + 1);
  }
  throw new Error("Cron expression never matches within the next year");
}

export function nextRun(schedule: RoutineSchedule, from = new Date()): Date {
  if (schedule.kind === "interval") {
    return new Date(from.getTime() + schedule.minutes * 60_000);
  }
  if (schedule.kind === "cron") {
    return nextCron(schedule.expression, from);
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
      // A routine is just a prompt with permissions; speaking and announcing are
      // the two extras that turn its result into something you notice.
      const messages = this.store.listMessages(thread.id).filter((message) => message.role === "assistant");
      const reply = messages[messages.length - 1]?.content ?? "";
      if (reply && routine.voice) speakLocal(reply.slice(0, 2000));
      if (reply && routine.announce) {
        void announceTelegram(this.store, `Routine "${routine.name}" finished:\n${reply.slice(0, 1200)}`);
      }
      this.store.updateRoutineRun(routine.id, status, nextRun(routine.schedule).toISOString());
      this.store.audit("routine:run", `${routine.name} → ${status}`, runId);
      return runId;
    } finally {
      this.busy.delete(routine.id);
    }
  }
}
