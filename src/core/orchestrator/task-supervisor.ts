import * as crypto from 'node:crypto';
import { MemoryDatabase } from '../memory/database.js';

export type TaskStatus = 'running' | 'completed' | 'failed';

export interface TrackedTask {
  id: string;
  title: string;
  type: string;
  status: TaskStatus;
  progress?: string;
  result?: any;
  error?: string;
  startedAt: number;
  finishedAt?: number;
}

/**
 * Persistent Parallel & Background Task Supervisor backed by SQLite `tasks` table.
 */
export class TaskSupervisor {
  private static instance: TaskSupervisor;
  private db = MemoryDatabase.getInstance().getDb();

  public static getInstance(): TaskSupervisor {
    if (!TaskSupervisor.instance) {
      TaskSupervisor.instance = new TaskSupervisor();
    }
    return TaskSupervisor.instance;
  }

  private createTask(title: string, type: string): string {
    const id = `tsk_${Date.now()}_${crypto.randomUUID().slice(0, 6)}`;
    this.db
      .prepare(
        `INSERT INTO tasks (id, title, type, status, progress, started_at) VALUES (?, ?, ?, 'running', 'started', ?)`
      )
      .run(id, title, type, Date.now());
    return id;
  }

  private completeTask(id: string, result: any): void {
    const serialized = typeof result === 'string' ? result : JSON.stringify(result);
    this.db
      .prepare(
        `UPDATE tasks SET status = 'completed', progress = 'done', result = ?, finished_at = ? WHERE id = ?`
      )
      .run(serialized.slice(0, 8000), Date.now(), id);
  }

  private failTask(id: string, errMsg: string): void {
    this.db
      .prepare(
        `UPDATE tasks SET status = 'failed', progress = 'error', error = ?, finished_at = ? WHERE id = ?`
      )
      .run(errMsg.slice(0, 2000), Date.now(), id);
  }

  public async runTrackedTask<T>(
    title: string,
    type: string,
    fn: () => Promise<T>
  ): Promise<{ id: string; ok: boolean; value?: T; error?: string }> {
    const id = this.createTask(title, type);
    try {
      const value = await fn();
      this.completeTask(id, value);
      return { id, ok: true, value };
    } catch (err: any) {
      const msg = err?.message || String(err);
      this.failTask(id, msg);
      return { id, ok: false, error: msg };
    }
  }

  public async runParallelTasks<T>(
    jobs: Array<{ title: string; type: string; fn: () => Promise<T> }>
  ): Promise<Array<{ id: string; title: string; ok: boolean; value?: T; error?: string }>> {
    const settled = await Promise.allSettled(
      jobs.map(async (job) => {
        const res = await this.runTrackedTask(job.title, job.type, job.fn);
        return { title: job.title, ...res };
      })
    );

    return settled.map((s, idx) =>
      s.status === 'fulfilled'
        ? s.value
        : { id: 'err', title: jobs[idx].title, ok: false, error: String(s.reason) }
    );
  }

  public startBackgroundTask<T>(title: string, type: string, fn: () => Promise<T>): string {
    const id = this.createTask(title, type);
    fn()
      .then((res) => this.completeTask(id, res))
      .catch((err) => this.failTask(id, err?.message || String(err)));
    return id;
  }

  public listTasks(limit = 15): TrackedTask[] {
    const rows = this.db
      .prepare(
        `SELECT id, title, type, status, progress, result, error, started_at, finished_at
         FROM tasks ORDER BY started_at DESC LIMIT ?`
      )
      .all(limit) as any[];

    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      type: r.type,
      status: r.status,
      progress: r.progress,
      result: r.result,
      error: r.error,
      startedAt: r.started_at,
      finishedAt: r.finished_at ?? undefined,
    }));
  }
}
