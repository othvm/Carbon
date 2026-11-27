import { useCallback, useEffect, useState } from "react";
import { Icon } from "@carbon/ui";
import { apiClient } from "../api";
import { useApp } from "../store";
import { dateLocale, useI18n } from "../i18n";

type Tab = "files" | "terminal" | "tracking";

interface Entry {
  name: string;
  dir: boolean;
  size: number;
}

export function Workbench() {
  const { t, locale } = useI18n();
  const thread = useApp((s) => s.thread);
  const liveTools = useApp((s) => s.liveTools);
  const runs = useApp((s) => s.runs);
  const runStatus = useApp((s) => s.runStatus);
  const [tab, setTab] = useState<Tab>("files");
  const [path, setPath] = useState(".");
  const [entries, setEntries] = useState<Entry[]>([]);
  const [preview, setPreview] = useState<{ path: string; content: string } | null>(null);
  const [command, setCommand] = useState("");
  const [output, setOutput] = useState("");
  const [running, setRunning] = useState(false);

  const workspaceId = thread?.workspaceId;

  const load = useCallback(
    async (target: string) => {
      if (!workspaceId) return;
      try {
        const result = await apiClient.fsList(workspaceId, target);
        setEntries(result.entries);
        setPath(target);
        setPreview(null);
      } catch (error) {
        setOutput(error instanceof Error ? error.message : String(error));
      }
    },
    [workspaceId],
  );

  useEffect(() => {
    if (tab === "files") void load(".");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId, tab]);

  const runCommand = async (): Promise<void> => {
    if (!workspaceId || !command.trim() || running) return;
    setRunning(true);
    setOutput((current) => `${current}\n$ ${command}\n`);
    try {
      const result = await apiClient.exec(workspaceId, command);
      setOutput((current) => `${current}${result.output}\n`);
    } catch (error) {
      setOutput((current) => `${current}${error instanceof Error ? error.message : String(error)}\n`);
    } finally {
      setRunning(false);
      setCommand("");
    }
  };

  const openEntry = async (entry: Entry): Promise<void> => {
    if (!workspaceId) return;
    if (entry.dir) {
      await load(path === "." ? entry.name : `${path}/${entry.name}`);
      return;
    }
    try {
      const file = await apiClient.fsRead(workspaceId, path === "." ? entry.name : `${path}/${entry.name}`);
      setPreview(file);
    } catch (error) {
      setOutput(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <aside className="workbench">
      <div className="wb-tabs">
        <button type="button" className={`wb-tab ${tab === "files" ? "is-active" : ""}`} onClick={() => setTab("files")}>
          <Icon name="files" size={13} /> {t("workbenchFiles")}
        </button>
        <button
          type="button"
          className={`wb-tab ${tab === "terminal" ? "is-active" : ""}`}
          onClick={() => setTab("terminal")}
        >
          <Icon name="terminal" size={13} /> {t("workbenchTerminal")}
        </button>
        <button
          type="button"
          className={`wb-tab ${tab === "tracking" ? "is-active" : ""}`}
          onClick={() => setTab("tracking")}
        >
          <Icon name="activity" size={13} /> {t("live")}
        </button>
        <span className="spacer" />
        {runStatus === "running" ? <span className="badge is-live">{t("live")}</span> : null}
      </div>

      <div className="wb-body">
        {tab === "files" ? (
          <div>
            <div className="row-inline" style={{ marginBottom: 8 }}>
              <button
                type="button"
                className="icon-button"
                onClick={() => void load(path.includes("/") ? path.slice(0, path.lastIndexOf("/")) || "." : ".")}
                aria-label={t("up")}
              >
                <Icon name="chevron" size={13} style={{ transform: "rotate(90deg)" }} />
              </button>
              <span className="mono muted">{path}</span>
              <span className="spacer" />
              <button type="button" className="icon-button" onClick={() => void load(path)} aria-label={t("refresh")}>
                <Icon name="activity" size={13} />
              </button>
            </div>
            {entries.map((entry) => (
              <button
                type="button"
                key={entry.name}
                className="list-card"
                style={{ padding: "7px 9px", marginBottom: 3 }}
                onClick={() => void openEntry(entry)}
              >
                <Icon name={entry.dir ? "folder" : "files"} size={13} />
                <span className="list-card-main">
                  <strong style={{ fontFamily: "var(--font-mono)", fontSize: 10.8 }}>{entry.name}</strong>
                </span>
                <span className="list-card-side">{entry.dir ? "dir" : `${entry.size} B`}</span>
              </button>
            ))}
            {entries.length === 0 ? <p className="tiny muted">{t("emptyFolder")}</p> : null}
            {preview ? (
              <div className="term" style={{ marginTop: 10, height: 220 }}>
                <div className="term-output">{preview.content}</div>
              </div>
            ) : null}
          </div>
        ) : null}

        {tab === "terminal" ? (
          <div className="term" style={{ height: "calc(100vh - 210px)" }}>
            <div className="term-output">{output || t("commandPlaceholder")}</div>
            <div className="term-input-row">
              <span>$</span>
              <input
                value={command}
                onChange={(event) => setCommand(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void runCommand();
                }}
                placeholder={running ? t("voiceWorking") : "command"}
                disabled={running}
              />
              <button type="button" className="icon-button" onClick={() => void runCommand()} aria-label={t("runCommand")}>
                <Icon name="play" size={12} />
              </button>
            </div>
          </div>
        ) : null}

        {tab === "tracking" ? (
          <div>
            <div className="sidebar-section-title">{t("trackingLive")}</div>
            {liveTools.length === 0 ? <p className="tiny muted">{t("noTools")}</p> : null}
            {liveTools.map((tool) => (
              <div className="list-card" key={tool.id}>
                <span className="list-card-main">
                  <strong>{tool.name}</strong>
                  <span>{tool.running ? t("toolRunning") : tool.ok ? t("done") : t("failed")}</span>
                </span>
              </div>
            ))}
            <div className="sidebar-section-title" style={{ marginTop: 18 }}>
              {t("recentRuns")}
            </div>
            {runs.slice(0, 8).map((run) => (
              <div className="list-card" key={run.id}>
                <span className="list-card-main">
                  <strong>{run.mode.toUpperCase()} · {run.subMode}</strong>
                  <span>{new Date(run.startedAt).toLocaleTimeString(dateLocale(locale))}</span>
                </span>
                <span className="badge">{run.status}</span>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </aside>
  );
}
