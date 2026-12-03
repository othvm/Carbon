import { useEffect, useState } from "react";
import type { Routine, RoutineSchedule } from "@carbon/protocol";
import { Badge, EmptyState, GlassButton, Icon, Row, Sheet, ToggleSwitch } from "@carbon/ui";
import { apiClient } from "../api";
import { useApp } from "../store";
import { dateLocale, useI18n } from "../i18n";

export function Routines() {
  const { t, locale } = useI18n();
  const workspaces = useApp((s) => s.workspaces);
  const [routines, setRoutines] = useState<Routine[]>([]);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [prompt, setPrompt] = useState("");
  const [kind, setKind] = useState<RoutineSchedule["kind"]>("daily");
  const [time, setTime] = useState("08:00");
  const [minutes, setMinutes] = useState(60);
  const [expression, setExpression] = useState("0 9 * * *");
  const [busy, setBusy] = useState(false);
  const [voice, setVoice] = useState(false);
  const [announce, setAnnounce] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = (): void => {
    void apiClient.routines().then(setRoutines).catch(() => setRoutines([]));
  };

  useEffect(load, []);

  const create = async (): Promise<void> => {
    const workspaceId = workspaces[0]?.id;
    if (!workspaceId || !name.trim() || !prompt.trim()) {
      setError(t("routineRequired"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const schedule: RoutineSchedule =
        kind === "interval"
          ? { kind: "interval", minutes }
          : kind === "cron"
            ? { kind: "cron", expression: expression.trim() }
            : { kind: "daily", time };
      await apiClient.createRoutine({
        name: name.trim(),
        prompt: prompt.trim(),
        workspaceId,
        schedule,
        permission: "read-only",
        enabled: true,
        voice,
        announce,
      });
      setName("");
      setPrompt("");
      setOpen(false);
      load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="main-inner wide">
      <header className="page-head is-actions-only">
        <GlassButton variant="primary" onClick={() => setOpen(true)}>
          <Icon name="plus" size={14} /> {t("newRoutine")}
        </GlassButton>
      </header>

      {routines.length === 0 ? (
        <EmptyState
          icon="clock"
          title={t("noRoutines")}
          body={t("routinesSubtitle")}
          action={
            <GlassButton variant="primary" onClick={() => setOpen(true)}>
              {t("newRoutine")}
            </GlassButton>
          }
        />
      ) : (
        routines.map((routine) => (
          <div className="list-card" key={routine.id}>
            <span className="workspace-glyph">
              <Icon name="clock" size={14} />
            </span>
            <span className="list-card-main">
              <strong>{routine.name}</strong>
              <span>
                {routine.schedule.kind === "interval"
                  ? `${routine.schedule.minutes} min`
                  : routine.schedule.kind === "cron"
                    ? `${t("cron")} ${routine.schedule.expression}`
                    : routine.schedule.kind === "daily"
                      ? `${t("daily")} ${routine.schedule.time}`
                      : t("weekly")}{" "}
                · {routine.nextRunAt ? new Date(routine.nextRunAt).toLocaleString(dateLocale(locale)) : t("notScheduled")}
              </span>
            </span>
            <Badge tone={routine.lastStatus === "succeeded" ? "ok" : "neutral"}>
              {routine.lastStatus ?? "scheduled"}
            </Badge>
            <button
              type="button"
              className="icon-button"
              onClick={() => void useApp.getState().runRoutine(routine.id).then(load)}
              aria-label={t("run")}
            >
              <Icon name="play" size={12} />
            </button>
            <button
              type="button"
              className="icon-button"
              onClick={() => void apiClient.deleteRoutine(routine.id).then(load)}
              aria-label={t("delete")}
            >
              <Icon name="trash" size={12} />
            </button>
          </div>
        ))
      )}

      <Sheet open={open} title={t("newRoutine")} onClose={() => setOpen(false)}>
        <div className="field">
          <label>{t("routineName")}</label>
          <input className="text-input" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="field">
          <label>{t("routinePrompt")}</label>
          <textarea className="text-input" value={prompt} onChange={(e) => setPrompt(e.target.value)} />
        </div>
        <div className="field">
          <label>{t("schedule")}</label>
          <div className="row-inline">
            <GlassButton variant={kind === "daily" ? "primary" : "default"} onClick={() => setKind("daily")}>
              {t("daily")}
            </GlassButton>
            <GlassButton variant={kind === "interval" ? "primary" : "default"} onClick={() => setKind("interval")}>
              {t("interval")}
            </GlassButton>
            <GlassButton variant={kind === "cron" ? "primary" : "default"} onClick={() => setKind("cron")}>
              {t("cron")}
            </GlassButton>
          </div>
        </div>
        {kind === "daily" ? (
          <div className="field">
            <label>{t("time")}</label>
            <input className="text-input" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
          </div>
        ) : kind === "cron" ? (
          <div className="field">
            <label>{t("cronExpression")}</label>
            <input
              className="text-input"
              dir="ltr"
              value={expression}
              placeholder="minute hour day month weekday"
              onChange={(e) => setExpression(e.target.value)}
            />
          </div>
        ) : (
          <div className="field">
            <label>{t("everyMinutes")}</label>
            <input
              className="text-input"
              type="number"
              min={1}
              value={minutes}
              onChange={(e) => setMinutes(Number(e.target.value))}
            />
          </div>
        )}
        <Row label={t("routineVoice")} detail={t("routineVoiceHint")}>
          <ToggleSwitch label={t("routineVoice")} checked={voice} onChange={setVoice} />
        </Row>
        <Row label={t("routineAnnounce")} detail={t("routineAnnounceHint")}>
          <ToggleSwitch label={t("routineAnnounce")} checked={announce} onChange={setAnnounce} />
        </Row>
        {error ? <p className="tiny">{error}</p> : null}
        <div className="row-inline" style={{ marginTop: 12, justifyContent: "flex-end" }}>
          <GlassButton onClick={() => setOpen(false)}>{t("cancel")}</GlassButton>
          <GlassButton variant="primary" onClick={() => void create()} disabled={busy}>
            {busy ? "…" : t("save")}
          </GlassButton>
        </div>
      </Sheet>
    </div>
  );
}