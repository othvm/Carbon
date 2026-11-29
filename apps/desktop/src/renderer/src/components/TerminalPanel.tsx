import { useCallback, useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { Icon } from "@carbon/ui";
import { apiClient } from "../api";
import { monoFont } from "../editorSetup";
import { useI18n } from "../i18n";

interface Tab {
  id: string;
  label: string;
}

function terminalTheme(): Record<string, string> {
  const light = document.documentElement.dataset.theme === "light";
  return light
    ? { background: "#ffffff", foreground: "#0a0a0c", cursor: "#0b0b0d", selectionBackground: "#dcdce2" }
    : { background: "#0d0d0f", foreground: "#fafafa", cursor: "#fafafa", selectionBackground: "#2c2c33" };
}

/** One live shell session rendered by xterm, fed by the core's persistent process. */
function ShellSurface({ id }: { id: string }) {
  const host = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!host.current) return undefined;
    const term = new Terminal({
      fontSize: 11.5,
      fontFamily: monoFont(),
      cursorBlink: true,
      scrollback: 4000,
      theme: terminalTheme(),
      convertEol: false,
    });
    term.open(host.current);
    term.focus();
    let cursor = 0;
    let stopped = false;

    const pull = async (): Promise<void> => {
      try {
        const result = await apiClient.terminalRead(id, cursor);
        if (stopped) return;
        if (result.data) term.write(result.data);
        cursor = result.cursor;
        if (!result.alive) window.clearInterval(timer);
      } catch {
        window.clearInterval(timer);
      }
    };
    const timer = window.setInterval(() => void pull(), 120);
    void pull();

    const typing = term.onData((data) => {
      void apiClient.terminalWrite(id, data).catch(() => undefined);
    });
    const observer = new MutationObserver(() => {
      term.options.theme = terminalTheme();
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

    return () => {
      stopped = true;
      window.clearInterval(timer);
      typing.dispose();
      observer.disconnect();
      term.dispose();
    };
  }, [id]);

  return <div className="wb-term-host" ref={host} onClick={() => host.current?.querySelector('textarea')?.focus()} />;
}

/** Persistent terminal tabs: each tab is a long-lived shell in the workspace. */
export function TerminalPanel({ workspaceId }: { workspaceId: string }) {
  const { t } = useI18n();
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [error, setError] = useState("");
  const opening = useRef(false);

  const open = useCallback(async (): Promise<void> => {
    if (opening.current) return;
    opening.current = true;
    try {
      const view = await apiClient.terminalOpen(workspaceId);
      const label = `${tabs.length + 1} · ${view.shell.split(/[\\/]/).pop() ?? "shell"}`;
      setTabs((current) => [...current, { id: view.id, label }]);
      setActive(view.id);
      setError("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      opening.current = false;
    }
  }, [workspaceId, tabs.length]);

  useEffect(() => {
    if (tabs.length === 0) void open();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId]);

  const close = async (id: string): Promise<void> => {
    await apiClient.terminalClose(id).catch(() => undefined);
    setTabs((current) => {
      const next = current.filter((tab) => tab.id !== id);
      if (active === id) setActive(next[next.length - 1]?.id ?? null);
      return next;
    });
  };

  return (
    <div className="wb-term">
      <div className="wb-term-tabs">
        {tabs.map((tab) => (
          <span key={tab.id} className={`wb-term-tab ${active === tab.id ? "is-active" : ""}`}>
            <button type="button" onClick={() => setActive(tab.id)}>
              {tab.label}
            </button>
            <button type="button" className="wb-term-x" onClick={() => void close(tab.id)} aria-label={t("close")}>
              <Icon name="close" size={9} />
            </button>
          </span>
        ))}
        <button type="button" className="icon-button" onClick={() => void open()} aria-label={t("newChat")}>
          <Icon name="plus" size={12} />
        </button>
      </div>
      {error ? <p className="tiny muted">{error}</p> : null}
      {tabs.map((tab) => (
        <div key={tab.id} className="wb-term-surface" style={{ display: active === tab.id ? "flex" : "none" }}>
          <ShellSurface id={tab.id} />
        </div>
      ))}
      {tabs.length === 0 ? <p className="tiny muted">{t("commandPlaceholder")}</p> : null}
    </div>
  );
}
