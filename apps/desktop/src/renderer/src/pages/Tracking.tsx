import { useEffect } from "react";
import { Badge, EmptyState, Icon } from "@carbon/ui";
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

export function Tracking() {
  const { t, locale } = useI18n();
  const runs = useApp((s) => s.runs);
  const refreshRuns = useApp((s) => s.refreshRuns);
  const openThread = useApp((s) => s.openThread);

  useEffect(() => {
    void refreshRuns();
    const timer = setInterval(() => void refreshRuns(), 5000);
    return () => clearInterval(timer);
  }, [refreshRuns]);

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
            <button key={run.id} type="button" className="list-card" onClick={() => void openThread(run.threadId)}>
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
              <Badge tone={run.status === "running" ? "live" : run.status === "succeeded" ? "ok" : "neutral"}>
                {t(STATUS_KEY[run.status] ?? "statusQueued")}
              </Badge>
            </button>
          );
        })
      )}
    </div>
  );
}
