import { useEffect, useRef, useState } from "react";
import type { Attachment, PermissionMode, SubMode } from "@carbon/protocol";
import { Icon, PrismSelect, Sheet } from "@carbon/ui";
import { useApp } from "../store";
import { apiClient } from "../api";
import type { VoiceApi } from "../voice";
import { useI18n } from "../i18n";

const readBase64 = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("read failed"));
    reader.readAsDataURL(file);
  });

const kindOf = (file: File): Attachment["kind"] => {
  const name = file.name.toLowerCase();
  if (file.type.startsWith("image/") || /\.(png|jpe?g|gif|webp|svg|bmp|heic)$/.test(name)) return "image";
  if (file.type.startsWith("video/") || /\.(mp4|mov|mkv|webm|avi)$/.test(name)) return "video";
  if (file.type.startsWith("audio/") || /\.(mp3|wav|ogg|m4a|flac)$/.test(name)) return "audio";
  return "file";
};

export function Composer({ voice }: { voice: VoiceApi }) {
  const { t } = useI18n();
  const thread = useApp((s) => s.thread);
  const workspaces = useApp((s) => s.workspaces);
  const runStatus = useApp((s) => s.runStatus);
  const engineStatus = useApp((s) => s.engineStatus);
  const settings = useApp((s) => s.settings);
  const queued = useApp((s) => s.queued);
  const draftMode = useApp((s) => s.draftMode);
  const send = useApp((s) => s.send);
  const stop = useApp((s) => s.stop);
  const newThread = useApp((s) => s.newThread);
  const setSubMode = useApp((s) => s.setSubMode);
  const setPermission = useApp((s) => s.setPermission);
  const draftPermission = useApp((s) => s.draftPermission);
  const setDraftPermission = useApp((s) => s.setDraftPermission);
  const skills = useApp((s) => s.skills);
  const toggleSkill = useApp((s) => s.toggleSkill);
  const queueSend = useApp((s) => s.queueSend);
  const interruptAndSend = useApp((s) => s.interruptAndSend);
  const setVoiceMode = useApp((s) => s.setVoiceMode);
  const voiceMode = useApp((s) => s.voiceMode);
  const setPage = useApp((s) => s.setPage);
  const setToast = useApp((s) => s.setToast);
  const patchSettings = useApp((s) => s.patchSettings);

  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [skillsOpen, setSkillsOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const [tools, setTools] = useState<Array<{ name: string; description: string; risk: string }>>([]);
  const [uploading, setUploading] = useState(false);
  const [dictating, setDictating] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  const workspace = workspaces.find((w) => w.id === thread?.workspaceId);
  const mode = thread?.mode ?? draftMode;
  const subMode = thread?.subMode ?? "build";
  const permission = thread?.permission ?? draftPermission;
  const busy = runStatus === "running" || runStatus === "waiting_approval" || runStatus === "queued";
  const activeModel = engineStatus?.active.model || t("auto");

  const permissions: Array<{ value: PermissionMode; label: string }> = [
    { value: "read-only", label: t("readOnly") },
    { value: "ask", label: t("ask") },
    { value: "auto", label: t("auto") },
    { value: "full", label: t("full") },
  ];
  const submodes: Array<{ value: SubMode; label: string }> = [
    { value: "plan", label: t("plan") },
    { value: "build", label: t("build") },
    { value: "mission", label: t("mission") },
    { value: "research", label: t("research") },
  ];

  useEffect(() => () => recognitionRef.current?.abort(), []);

  const submit = async (interrupt = false): Promise<void> => {
    const value = text.trim();
    if (!value || uploading) return;
    const files = attachments;
    setText("");
    setAttachments([]);
    if (!thread) await newThread(mode);
    if (busy) {
      if (interrupt) await interruptAndSend(value, files);
      else {
        // A live run takes the message as steering input; a queued turn is the fallback.
        // Attachments cannot travel as steering text, so those messages stay queued.
        const steered =
          thread && files.length === 0
            ? await apiClient
                .steer(thread.id, value)
                .then((result) => result.ok)
                .catch(() => false)
            : false;
        if (steered) setToast(t("steered"));
        else queueSend(value, files);
      }
    } else {
      await send(value, files);
    }
    inputRef.current?.focus();
  };

  const addFiles = async (files: FileList | null): Promise<void> => {
    if (!files || files.length === 0) return;
    const list = [...files].slice(0, 12);
    setUploading(true);
    const workspaceId = workspace?.id ?? workspaces[0]?.id;
    const added: Attachment[] = [];
    for (const file of list) {
      if (file.size > 100 * 1024 * 1024) {
        setToast(`${file.name}: larger than 100MB`);
        continue;
      }
      try {
        const data = await readBase64(file);
        const saved = await apiClient.uploadAttachment({
          workspaceId,
          name: file.name,
          kind: kindOf(file),
          data,
        });
        added.push({
          id: `${saved.path}-${Date.now()}`,
          name: saved.name,
          kind: saved.kind as Attachment["kind"],
          size: saved.size,
          path: saved.path,
          source: "attach",
        });
      } catch (error) {
        setToast(error instanceof Error ? error.message : String(error));
      }
    }
    setAttachments((current) => [...current, ...added].slice(0, 20));
    setUploading(false);
  };

  /** A folder is attached as the folder itself (one path), never as its contents. */
  const addFolder = async (): Promise<void> => {
    setMenu(false);
    const bridge = window.carbon;
    if (!bridge?.pickFolder) {
      setToast(t("outsideApp"));
      return;
    }
    const picked = await bridge.pickFolder();
    if (!picked.ok || !picked.path) return;
    setUploading(true);
    try {
      const workspaceId = workspace?.id ?? workspaces[0]?.id;
      const saved = await apiClient.attachFolder({ workspaceId, path: picked.path });
      const folderAttachment: Attachment = {
        id: `folder-${Date.now()}`,
        name: saved.name,
        kind: "folder",
        size: saved.size,
        path: saved.path,
        source: "attach",
      };
      setAttachments((current) => [...current, folderAttachment].slice(0, 20));
    } catch (error) {
      setToast(error instanceof Error ? error.message : String(error));
    } finally {
      setUploading(false);
    }
  };

  const toggleDictation = (): void => {
    if (dictating) {
      recognitionRef.current?.stop();
      setDictating(false);
      return;
    }
    const Ctor = window.SpeechRecognition ?? window.webkitSpeechRecognition;
    if (!Ctor) {
      setToast(t("voiceUnsupported"));
      return;
    }
    const recognition = new Ctor();
    recognition.lang = settings?.voice.language ?? "ar-EG";
    recognition.continuous = false;
    recognition.interimResults = true;
    let finalText = "";
    recognition.onresult = (event) => {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i]!;
        if (result.isFinal) finalText += result[0]?.transcript ?? "";
        else interim += result[0]?.transcript ?? "";
      }
      if (finalText || interim) setText((current) => `${current}${current ? " " : ""}${finalText || interim}`.trimStart());
    };
    recognition.onend = () => {
      setDictating(false);
      if (finalText.trim()) setText((current) => current.replace(/\s+/g, " ").trim());
    };
    recognition.onerror = () => setDictating(false);
    recognitionRef.current = recognition;
    setDictating(true);
    recognition.start();
  };

  const openVoiceMode = (): void => {
    setVoiceMode(true);
    // A conversation you talk to must also answer out loud.
    if (settings && (!settings.voice.enabled || !settings.voice.speakReplies)) {
      void patchSettings({ voice: { ...settings.voice, enabled: true, speakReplies: true } });
    }
    if (voice.phase === "off") void voice.start();
  };

  const openSkills = (): void => {
    setMenu(false);
    setSkillsOpen(true);
    if (tools.length === 0) void apiClient.tools().then(setTools).catch(() => setTools([]));
  };

  return (
    <div className="composer-wrap">
      <div className="composer">
        {queued ? (
          <div className="queued-strip">
            <Icon name="clock" size={13} />
            <span>{t("queued")}: {queued.text}</span>
          </div>
        ) : null}

        {attachments.length > 0 ? (
          <div className="attach-chips">
            {attachments.map((attachment) => (
              <span className="attach-chip" key={attachment.id}>
                <Icon
                  name={
                    attachment.kind === "folder"
                      ? "folder"
                      : attachment.kind === "image"
                        ? "browser"
                        : attachment.kind === "audio"
                          ? "waveform"
                          : "files"
                  }
                  size={12}
                />
                <span title={attachment.path}>{attachment.name}{attachment.kind === "folder" ? "/" : ""}</span>
                <button
                  type="button"
                  onClick={() => setAttachments((current) => current.filter((a) => a.id !== attachment.id))}
                  aria-label={t("remove")}
                >
                  <Icon name="close" size={11} />
                </button>
              </span>
            ))}
          </div>
        ) : null}

        {skills.length > 0 ? (
          <div className="attach-chips">
            {skills.map((skill) => (
              <span className="attach-chip is-skill" key={skill}>
                <Icon name="sparkles" size={12} />
                <span>{skill}</span>
                <button type="button" onClick={() => toggleSkill(skill)} aria-label={t("remove")}>
                  <Icon name="close" size={11} />
                </button>
              </span>
            ))}
          </div>
        ) : null}

        <textarea
          ref={inputRef}
          className="composer-input"
          value={text}
          placeholder={mode === "forge" ? t("forgePlaceholder") : t("chatPlaceholder")}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void submit(event.altKey);
            }
          }}
          rows={1}
        />

        <div className="composer-bottom">
          <input
            ref={fileRef}
            type="file"
            multiple
            hidden
            onChange={(event) => {
              void addFiles(event.target.files).then(() => setMenu(false));
              event.target.value = "";
            }}
          />

          <div className="attach-wrap">
            <button
              type="button"
              className={`composer-icon ${menu ? "is-on" : ""}`}
              onClick={() => setMenu(!menu)}
              title={t("attach")}
              aria-label={t("attach")}
            >
              <Icon name="paperclip" size={17} />
            </button>
            {menu ? (
              <div className="attach-menu">
                <button type="button" onClick={() => fileRef.current?.click()}>
                  <Icon name="files" size={15} /> {t("uploadFiles")}
                </button>
                <button type="button" onClick={() => void addFolder()}>
                  <Icon name="folder" size={15} /> {t("uploadFolder")}
                </button>
                <button type="button" onClick={openSkills}>
                  <Icon name="sparkles" size={15} /> {t("navSkills")}
                </button>
              </div>
            ) : null}
          </div>

          <button
            type="button"
            className="model-chip"
            onClick={() => setPage("settings")}
            title={engineStatus?.active.label ?? t("model")}
          >
            <Icon name="cpu" size={13} />
            <span>{activeModel}</span>
          </button>

          <PrismSelect<PermissionMode>
            value={permission}
            options={permissions}
            onChange={(value) => void (thread ? setPermission(value) : setDraftPermission(value))}
            compact
          />

          {mode === "forge" && thread ? (
            <PrismSelect<SubMode>
              value={subMode}
              options={submodes}
              onChange={(value) => void setSubMode(value)}
              compact
            />
          ) : null}

          <div className="composer-spacer" />

          {uploading ? <span className="tiny muted">{t("loading")}</span> : null}

          <button
            type="button"
            className={`composer-icon ${voiceMode ? "is-on" : ""}`}
            onClick={openVoiceMode}
            title={t("liveVoice")}
            aria-label={t("liveVoice")}
          >
            <Icon name="waveform" size={18} />
          </button>

          <button
            type="button"
            className={`composer-icon ${dictating ? "is-on" : ""}`}
            onClick={toggleDictation}
            title={t("dictation")}
            aria-label={t("dictation")}
          >
            <Icon name="mic" size={18} />
          </button>
          {busy && !text.trim() ? (
            <button type="button" className="send-button is-stop" onClick={() => void stop()} aria-label={t("stop")}>
              <Icon name="stop" size={15} />
            </button>
          ) : (
            <button
              type="button"
              className="send-button"
              onClick={() => void submit(false)}
              disabled={!text.trim() || uploading}
              aria-label={t("send")}
            >
              <Icon name={busy ? "clock" : "send"} size={16} />
            </button>
          )}
          {busy && text.trim() ? (
            <button type="button" className="composer-icon stop-inline" onClick={() => void stop()} aria-label={t("stop")}>
              <Icon name="stop" size={14} />
            </button>
          ) : null}
        </div>
      </div>
      <div className="composer-hint">
        <span>{busy ? t("queueHint") : t("enterHint")}</span>
      </div>

      <Sheet open={skillsOpen} title={t("skillsPick")} onClose={() => setSkillsOpen(false)} wide>
        {tools.length === 0 ? (
          <p className="hint">{t("skillsEmpty")}</p>
        ) : (
          <div className="skill-picker">
            {tools.map((tool) => {
              const on = skills.includes(tool.name);
              return (
                <label className={`skill-pick ${on ? "is-on" : ""}`} key={tool.name}>
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={() => toggleSkill(tool.name)}
                    aria-label={tool.name}
                  />
                  <span>{tool.name}</span>
                </label>
              );
            })}
          </div>
        )}
        <p className="group-footer">{skills.length > 0 ? t("skillsSelected") : t("skillsNone")}</p>
      </Sheet>
    </div>
  );
}
