import { useEffect, useState } from "react";
import type { Mode, PermissionMode, Workspace } from "@carbon/protocol";
import { GlassButton, Icon, PrismSelect, Sheet } from "@carbon/ui";
import { apiClient } from "../api";
import { useApp } from "../store";
import { useI18n } from "../i18n";

interface MemoryRow {
  id: string;
  content: string;
  workspace_id?: string | null;
}

export function Projects() {
  const { t } = useI18n();
  const workspaces = useApp((s) => s.workspaces);
  const threads = useApp((s) => s.threads);
  const openThread = useApp((s) => s.openThread);
  const refresh = useApp((s) => s.refresh);
  const newThread = useApp((s) => s.newThread);
  const patchWorkspace = useApp((s) => s.patchWorkspace);
  const [memories, setMemories] = useState<MemoryRow[]>([]);
  const [memoryDraft, setMemoryDraft] = useState<Record<string, string>>({});
  const [expanded, setExpanded] = useState<string | null>(null);
  const [editing, setEditing] = useState<Workspace | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    name: "",
    path: "",
    description: "",
    instructions: "",
    commands: "",
    permission: "ask" as PermissionMode,
    defaultMode: "chat" as Mode,
  });

  useEffect(() => {
    void apiClient.memories().then((rows) => setMemories(rows as unknown as MemoryRow[])).catch(() => setMemories([]));
  }, []);

  const permissions: Array<{ value: PermissionMode; label: string }> = [
    { value: "read-only", label: t("readOnly") },
    { value: "ask", label: t("ask") },
    { value: "auto", label: t("auto") },
    { value: "full", label: t("full") },
  ];
  const modes: Array<{ value: Mode; label: string }> = [
    { value: "chat", label: t("chatTitle") },
    { value: "forge", label: "Forge" },
  ];

  const resetForm = (): void => {
    setForm({ name: "", path: "", description: "", instructions: "", commands: "", permission: "ask", defaultMode: "chat" });
  };

  const startCreate = (): void => {
    resetForm();
    setEditing(null);
    setOpen(true);
  };

  const startEdit = (workspace: Workspace): void => {
    setForm({
      name: workspace.name,
      path: workspace.path,
      description: workspace.description,
      instructions: workspace.instructions,
      commands: workspace.commands,
      permission: workspace.permission,
      defaultMode: workspace.defaultMode,
    });
    setEditing(workspace);
    setOpen(true);
  };

  const save = async (): Promise<void> => {
    if (!form.name.trim() || busy) return;
    setBusy(true);
    try {
      if (editing) {
        await patchWorkspace(editing.id, {
          name: form.name.trim(),
          path: form.path.trim(),
          description: form.description.trim(),
          instructions: form.instructions,
          commands: form.commands,
          permission: form.permission,
          defaultMode: form.defaultMode,
        });
      } else {
        await apiClient.createWorkspace({
          name: form.name.trim(),
          path: form.path.trim(),
          description: form.description.trim(),
          instructions: form.instructions,
          commands: form.commands,
          permission: form.permission,
          defaultMode: form.defaultMode,
        });
        await refresh();
      }
      setOpen(false);
      setEditing(null);
      resetForm();
    } finally {
      setBusy(false);
    }
  };

  const addMemory = async (workspace: Workspace): Promise<void> => {
    const content = (memoryDraft[workspace.id] ?? "").trim();
    if (!content) return;
    await apiClient.addMemory({ workspaceId: workspace.id, content });
    const rows = (await apiClient.memories()) as unknown as MemoryRow[];
    setMemories(rows);
    setMemoryDraft((current) => ({ ...current, [workspace.id]: "" }));
  };

  return (
    <div className="main-inner wide">
      <header className="page-head is-actions-only">
        <GlassButton variant="primary" onClick={startCreate}>
          <Icon name="plus" size={14} /> {t("newProject")}
        </GlassButton>
      </header>

      {workspaces.length === 0 ? <p className="hint">{t("noWorkspaces")}</p> : null}

      <div className="project-list">
        {workspaces.map((workspace) => {
          const items = threads.filter((thread) => thread.workspaceId === workspace.id);
          const isOpen = expanded === workspace.id;
          const projectMemories = memories.filter((memory) => memory.workspace_id === workspace.id);
          return (
            <div className={`project-block ${isOpen ? "is-open" : ""}`} key={workspace.id}>
              <div className="project-block-head">
                <button
                  type="button"
                  className="project-block-toggle"
                  onClick={() => setExpanded(isOpen ? null : workspace.id)}
                  aria-expanded={isOpen}
                >
                  <Icon
                    name="chevron"
                    size={13}
                    style={{ transform: isOpen ? "rotate(90deg)" : undefined }}
                  />
                  <span className="workspace-glyph">
                    <Icon name="folder" size={15} />
                  </span>
                  <span className="project-block-name">{workspace.name}</span>
                  <small>{items.length} {t("statThreads")}</small>
                </button>
                <div className="project-block-actions">
                  <button
                    type="button"
                    className="icon-button"
                    onClick={() => void newThread(workspace.defaultMode, workspace.id)}
                    title={t("newChat")}
                    aria-label={t("newChat")}
                  >
                    <Icon name="plus" size={14} />
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    onClick={() => startEdit(workspace)}
                    title={t("editProject")}
                    aria-label={t("editProject")}
                  >
                    <Icon name="pencil" size={14} />
                  </button>
                </div>
              </div>

              {isOpen ? (
                <div className="project-block-body">
                  <div className="project-meta">
                    <p>{workspace.description || t("noDescription")}</p>
                    <code dir="ltr">{workspace.path}</code>
                    <div className="project-tags">
                      <span className="badge">{workspace.defaultMode === "forge" ? "Forge" : t("chatTitle")}</span>
                      <span className="badge">{permissions.find((p) => p.value === workspace.permission)?.label}</span>
                    </div>
                    {workspace.instructions ? (
                      <div className="project-instructions">
                        <strong>{t("projectInstructions")}</strong>
                        <p>{workspace.instructions}</p>
                      </div>
                    ) : null}
                    {workspace.commands ? (
                      <div className="project-instructions">
                        <strong>{t("projectCommands")}</strong>
                        <p>{workspace.commands}</p>
                      </div>
                    ) : null}
                    {projectMemories.length > 0 ? (
                      <div className="project-instructions">
                        <strong>{t("projectMemory")}</strong>
                        {projectMemories.slice(0, 4).map((memory) => (
                          <p key={memory.id}>{memory.content}</p>
                        ))}
                      </div>
                    ) : null}
                    <div className="project-memory-add">
                      <input
                        className="text-input"
                        value={memoryDraft[workspace.id] ?? ""}
                        placeholder={t("projectMemory")}
                        onChange={(event) =>
                          setMemoryDraft((current) => ({ ...current, [workspace.id]: event.target.value }))
                        }
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            void addMemory(workspace);
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="icon-button"
                        onClick={() => void addMemory(workspace)}
                        aria-label={t("add")}
                        title={t("add")}
                      >
                        <Icon name="plus" size={14} />
                      </button>
                    </div>
                  </div>

                  <div className="project-chats">
                    <div className="sidebar-section-title">
                      <span>{t("chatsSection")}</span>
                      <span>{items.length}</span>
                    </div>
                    {items.length === 0 ? <p className="hint">{t("noChats")}</p> : null}
                    {items.map((thread) => (
                      <button
                        type="button"
                        className="project-chat"
                        key={thread.id}
                        onClick={() => void openThread(thread.id)}
                      >
                        <Icon name={thread.mode === "forge" ? "bolt" : "message"} size={14} />
                        <span>{thread.title}</span>
                        <small>{new Date(thread.updatedAt).toLocaleDateString()}</small>
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      <Sheet open={open} title={editing ? t("editProject") : t("newProject")} onClose={() => setOpen(false)}>
        <div className="field">
          <label>{t("projectName")}</label>
          <input className="text-input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </div>
        <div className="field">
          <label>{t("projectPath")}</label>
          <input
            className="text-input"
            dir="ltr"
            value={form.path}
            onChange={(e) => setForm({ ...form, path: e.target.value })}
            placeholder="D:\projects\..."
          />
        </div>
        <div className="field">
          <label>{t("projectDesc")}</label>
          <textarea
            className="text-input"
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
          />
        </div>
        <div className="field">
          <label>{t("projectInstructions")}</label>
          <textarea
            className="text-input settings-textarea"
            value={form.instructions}
            onChange={(e) => setForm({ ...form, instructions: e.target.value })}
          />
        </div>
        <div className="field">
          <label>{t("projectCommands")}</label>
          <textarea
            className="text-input settings-textarea"
            value={form.commands}
            onChange={(e) => setForm({ ...form, commands: e.target.value })}
            placeholder="/test — run the project test command"
          />
        </div>
        <div className="row-inline">
          <div className="field">
            <label>{t("permissions")}</label>
            <PrismSelect<PermissionMode>
              value={form.permission}
              options={permissions}
              onChange={(permission) => setForm({ ...form, permission })}
            />
          </div>
          <div className="field">
            <label>{t("mode")}</label>
            <PrismSelect<Mode>
              value={form.defaultMode}
              options={modes}
              onChange={(defaultMode) => setForm({ ...form, defaultMode })}
            />
          </div>
        </div>
        <div className="row-inline" style={{ marginTop: 12, justifyContent: "flex-end" }}>
          <GlassButton onClick={() => setOpen(false)}>{t("cancel")}</GlassButton>
          <GlassButton variant="primary" onClick={() => void save()} disabled={busy || !form.name.trim()}>
            {t("save")}
          </GlassButton>
        </div>
      </Sheet>
    </div>
  );
}
