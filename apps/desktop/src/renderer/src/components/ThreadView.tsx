import { useEffect, useRef, useState } from "react";
import type { Message } from "@carbon/protocol";
import { Icon, GlassButton } from "@carbon/ui";
import { useApp } from "../store";
import { useI18n } from "../i18n";

const cleanContent = (content: string): string => content.split("\n\n[[attachments]]")[0] ?? content;

export function ThreadView() {
  const { t } = useI18n();
  const thread = useApp((s) => s.thread);
  const messages = useApp((s) => s.messages);
  const liveText = useApp((s) => s.liveText);
  const liveTools = useApp((s) => s.liveTools);
  const approvals = useApp((s) => s.approvals);
  const runStatus = useApp((s) => s.runStatus);
  const approve = useApp((s) => s.approve);
  const rewriteMessage = useApp((s) => s.rewriteMessage);
  const setToast = useApp((s) => s.setToast);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length, liveText, approvals.length, liveTools.length]);

  if (!thread) return null;

  const busy = runStatus === "running" || runStatus === "waiting_approval";

  const copy = async (message: Message): Promise<void> => {
    try {
      await navigator.clipboard.writeText(cleanContent(message.content));
      setToast(t("copied"));
    } catch {
      setToast(t("copyFailed"));
    }
  };

  const startEdit = (message: Message): void => {
    setEditing(message.id);
    setDraft(cleanContent(message.content));
  };

  const saveEdit = async (message: Message): Promise<void> => {
    const value = draft.trim();
    if (!value || value === cleanContent(message.content)) {
      setEditing(null);
      return;
    }
    setEditing(null);
    await rewriteMessage(message.id, value);
  };

  const regenerate = async (message: Message): Promise<void> => {
    const index = messages.findIndex((item) => item.id === message.id);
    const previousUser = [...messages.slice(0, index)].reverse().find((item) => item.role === "user");
    if (!previousUser) return;
    await rewriteMessage(previousUser.id, cleanContent(previousUser.content));
  };

  return (
    <div className="thread">
      {messages.map((message) => (
        <article key={message.id} className={`msg ${message.role === "user" ? "is-user" : "is-assistant"}`}>
          <div className="msg-avatar">
            {message.role === "user" ? <Icon name="message" size={13} /> : <span className="msg-spark" />}
          </div>
          <div className="msg-body">
            <div className="msg-name">
              {message.role === "user" ? t("you") : t("carbon")}
              <span className="msg-actions">
                <button type="button" onClick={() => void copy(message)} title={t("copy")} aria-label={t("copy")}>
                  <Icon name="copy" size={13} />
                </button>
                {message.role === "user" ? (
                  <button
                    type="button"
                    onClick={() => startEdit(message)}
                    disabled={busy}
                    title={t("edit")}
                    aria-label={t("edit")}
                  >
                    <Icon name="pencil" size={13} />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void regenerate(message)}
                    disabled={busy}
                    title={t("regenerate")}
                    aria-label={t("regenerate")}
                  >
                    <Icon name="refresh" size={13} />
                  </button>
                )}
              </span>
            </div>
            {editing === message.id ? (
              <div className="msg-edit">
                <textarea
                  value={draft}
                  autoFocus
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      void saveEdit(message);
                    }
                    if (event.key === "Escape") setEditing(null);
                  }}
                />
                <div className="msg-edit-actions">
                  <GlassButton onClick={() => setEditing(null)}>{t("cancel")}</GlassButton>
                  <GlassButton variant="primary" onClick={() => void saveEdit(message)}>
                    {t("save")}
                  </GlassButton>
                </div>
              </div>
            ) : (
              <div className="msg-content" dir="auto">
                {cleanContent(message.content)}
              </div>
            )}
          </div>
        </article>
      ))}

      {liveTools.length > 0 ? (
        <div style={{ paddingInlineStart: 36 }}>
          {liveTools.map((tool) => (
            <div className="tool-card" key={tool.id}>
              <div className="tool-card-head">
                <Icon name={tool.running ? "activity" : "check"} size={13} />
                <code>{tool.name}</code>
                <span className="spacer" />
                <span className="badge">
                  {tool.running ? t("toolRunning") : tool.ok ? t("done") : t("failed")}
                </span>
              </div>
              <pre dir="ltr">{JSON.stringify(tool.input, null, 2)}</pre>
              {tool.output ? <pre>{tool.output}</pre> : null}
            </div>
          ))}
        </div>
      ) : null}

      {approvals.map((approval) => (
        <div className="approval-card" key={approval.id}>
          <h4>{t("approvalNeeded")} · {approval.tool}</h4>
          <p>{approval.reason}</p>
          <pre dir="ltr">{JSON.stringify(approval.input, null, 2)}</pre>
          <div className="approval-actions">
            <GlassButton variant="primary" onClick={() => void approve(approval.id, true)}>
              <Icon name="check" size={13} /> {t("allow")}
            </GlassButton>
            <GlassButton variant="danger" onClick={() => void approve(approval.id, false)}>
              <Icon name="close" size={13} /> {t("deny")}
            </GlassButton>
          </div>
        </div>
      ))}

      {liveText || (busy && messages.length > 0) ? (
        <article className="msg is-assistant">
          <div className="msg-avatar">
            <span className="msg-spark" />
          </div>
          <div className="msg-body">
            <div className="msg-name">{t("carbon")}</div>
            <div className="msg-content">
              {liveText}
              {busy ? <span className="msg-caret" /> : null}
            </div>
          </div>
        </article>
      ) : null}

      {busy ? (
        <div className="run-banner">
          <span className="pulse" />
          <span>{runStatus === "waiting_approval" ? t("waitingTool") : t("runBanner")}</span>
        </div>
      ) : null}

      <div ref={bottomRef} />
    </div>
  );
}
