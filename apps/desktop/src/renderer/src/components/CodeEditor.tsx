import { useEffect, useRef, useState } from "react";
import { GlassButton, Icon } from "@carbon/ui";
import { useI18n } from "../i18n";
import { editorTheme, languageFor, monoFont, monaco } from "../editorSetup";

interface Props {
  file: string;
  content: string;
  onSave: (content: string) => Promise<void>;
  onClose: () => void;
}

/** Monaco editor with dirty tracking and Ctrl/Cmd+S save for one workspace file. */
export function CodeEditor({ file, content, onSave, onClose }: Props) {
  const { t } = useI18n();
  const host = useRef<HTMLDivElement | null>(null);
  const editor = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState("");

  const saveRef = useRef<() => void>(() => undefined);
  saveRef.current = (): void => {
    const instance = editor.current;
    if (!instance) return;
    setSaving(true);
    const value = instance.getValue();
    void onSave(value)
      .then(() => {
        setDirty(false);
        setStatus(t("saved"));
      })
      .catch((error: unknown) => setStatus(error instanceof Error ? error.message : String(error)))
      .finally(() => setSaving(false));
  };

  useEffect(() => {
    if (!host.current) return undefined;
    const instance = monaco.editor.create(host.current, {
      value: content,
      language: languageFor(file),
      theme: editorTheme(),
      automaticLayout: true,
      minimap: { enabled: false },
      fontSize: 12,
      fontFamily: monoFont(),
      lineNumbers: "on",
      scrollBeyondLastLine: false,
      renderLineHighlight: "line",
      padding: { top: 10, bottom: 10 },
      smoothScrolling: true,
      tabSize: 2,
    });
    editor.current = instance;
    instance.onDidChangeModelContent(() => {
      setDirty(instance.getValue() !== content);
    });
    instance.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => saveRef.current());
    instance.focus();

    // The panel can mount before it has its final size, so lay out on the next
    // frame and again whenever the host box changes.
    const relayout = (): void => {
      window.requestAnimationFrame(() => instance.layout());
    };
    relayout();
    const resize = new ResizeObserver(relayout);
    resize.observe(host.current);
    // The panel mounts hidden and can stay at zero width for a few frames, where
    // ResizeObserver reports nothing useful; keep laying out until it has a box.
    const sizeTimer = window.setInterval(() => {
      if (!host.current) return;
      instance.layout();
      if (host.current.clientWidth > 0 && host.current.clientHeight > 0) window.clearInterval(sizeTimer);
    }, 150);

    const observer = new MutationObserver(() => {
      monaco.editor.setTheme(editorTheme());
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

    return () => {
      observer.disconnect();
      resize.disconnect();
      window.clearInterval(sizeTimer);
      instance.dispose();
      editor.current = null;
    };
  }, [file, content]);

  return (
    <div className="wb-editor">
      <div className="wb-editor-head">
        <button type="button" className="icon-button" onClick={onClose} aria-label={t("back")}>
          <Icon name="chevron" size={13} style={{ transform: "rotate(90deg)" }} />
        </button>
        <span className="wb-editor-name" title={file}>
          {file}
          {dirty ? " •" : ""}
        </span>
        <span className="spacer" />
        {status ? <span className="tiny muted">{status}</span> : null}
        <GlassButton variant={dirty ? "primary" : "default"} onClick={() => saveRef.current()} disabled={saving || !dirty}>
          {saving ? "…" : t("save")}
        </GlassButton>
      </div>
      <div className="wb-editor-host" ref={host} />
    </div>
  );
}
