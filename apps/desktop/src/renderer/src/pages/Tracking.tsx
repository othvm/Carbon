import { useEffect, useState } from "react";
import { Badge, EmptyState, Icon, Row, Sheet } from "@carbon/ui";
import { apiClient } from "../api";
import { useApp } from "../store";
import { dateLocale, useI18n, type MessageKey } from "../i18n";

const STATUS_KEY: Record<string, MessageKey> = {
  running: "statusRunning",
  queued: "statusQueued",
  waiting_approval: "statusWaiting",
  succeeded: "statusSucceeded",
  failed: "statusFailed",
  cancelled: "statusCancelled",
  interrupted: "statusInterrupted",
};

interface ReplayStep {
  idx?: number;
  kind?: string;
  name?: string;
  status?: string;
  started_at?: string;
  output?: string | null;
}

export function Tracking() {
  const { t, locale } = useI18n();
  const runs = useApp((s) => s.runs);
  const refreshRuns = useApp((s) => s.refreshRuns);
  const openThread = useApp((s) => s.openThread);
  const [replay, setReplay] = useState<{ runId: string; steps: ReplayStep[]; events: number } | null>(null);

  useEffect(() => {
    void refreshRuns();
    const timer = setInterval(() => void refreshRuns(), 5000);
    return () => clearInterval(timer);
  }, [refreshRuns]);

  const showReplay = async (runId: string): Promise<void> => {
    const data = await apiClient.replay(runId).catch(() => null);
    if (!data) return;
    setReplay({
      runId,
      steps: (data.steps as ReplayStep[]) ?? [],
      events: data.events?.length ?? 0,
    });
  };

  return (
    <div className="main-inner wide">
      {runs.length === 0 ? (
        <EmptyState icon="activity" title={t("noRuns")} body={t("trackingEmpty")} />
      ) : (
        runs.map((run) => {
          const duration = run.endedAt
            ? Math.round((Date.parse(run.endedAt) - Date.parse(run.startedAt)) / 1000)
            : Math.round((Date.now() - Date.parse(run.startedAt)) / 1000);
          const usage = run.usage;
          const tokens = usage
            ? `${usage.estimated ? "≈" : ""}${usage.totalTokens.toLocaleString(dateLocale(locale))} ${t("tokens")}`
            : null;
          const cost = usage?.costUsd === undefined ? "" : ` · $${usage.costUsd.toFixed(4)}`;
          return (
            <div key={run.id} className="list-card is-run">
              <button type="button" className="run-open" onClick={() => void openThread(run.threadId)}>
                <span className="workspace-glyph">
                  <Icon name={run.mode === "forge" ? "bolt" : "message"} size={14} />
                </span>
                <span className="list-card-main">
                  <strong>
                    {run.mode === "forge" ? `Forge · ${run.subMode}` : "Chat"} · {run.provider ?? t("engineAuto")}
                  </strong>
                  <span>
                    {new Date(run.startedAt).toLocaleString(dateLocale(locale))} · {duration}s
                    {tokens ? ` · ${tokens}${cost}` : ""}
                  </span>
                </span>
              </button>
              <button
                type="button"
                className="icon-button"
                onClick={() => void showReplay(run.id)}
                aria-label={t("replay")}
                title={t("replay")}
              >
                <Icon name="refresh" size={13} />
              </button>
              <Badge tone={run.status === "running" ? "live" : run.status === "succeeded" ? "ok" : "neutral"}>
                {t(STATUS_KEY[run.status] ?? "statusQueued")}
              </Badge>
            </div>
          );
        })
      )}

      <Sheet open={replay !== null} title={t("replay")} onClose={() => setReplay(null)} wide>
        {replay && replay.steps.length === 0 ? <p className="hint">{t("replayEmpty")}</p> : null}
        {replay?.steps.map((step, index) => (
          <Row
            key={`${replay.runId}-${index}`}
            icon={step.kind === "tool" ? "bolt" : "message"}
            label={`${index + 1}. ${step.name ?? step.kind ?? "step"}`}
            detail={`${step.status ?? ""}${step.started_at ? ` · ${new Date(step.started_at).toLocaleTimeString(dateLocale(locale))}` : ""}`}
          />
        ))}
        {replay ? <p className="tiny muted">{replay.events} events</p> : null}
      </Sheet>
    </div>
  );
}
