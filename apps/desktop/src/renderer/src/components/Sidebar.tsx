import { useState } from "react";
import type { Thread } from "@carbon/protocol";
import { Icon, type IconName } from "@carbon/ui";
import { useApp, type Page } from "../store";
import { useI18n, type MessageKey } from "../i18n";

const RAIL: Array<{ page: Page; icon: IconName; label: MessageKey }> = [
  { page: "home", icon: "home", label: "navHome" },
  { page: "workspaces", icon: "folder", label: "navProjects" },
  { page: "library", icon: "library", label: "navLibrary" },
  { page: "routines", icon: "clock", label: "navRoutines" },
  { page: "tracking", icon: "activity", label: "navTracking" },
  { page: "skills", icon: "sparkles", label: "navSkills" },
  { page: "settings", icon: "settings", label: "navSettings" },
];

export function Rail() {
  const { t } = useI18n();
  const page = useApp((s) => s.page);
  const setPage = useApp((s) => s.setPage);

  return (
    <nav className="rail" aria-label={t("navHome")}>
      {RAIL.map((item) => (
        <button
          key={item.page}
          type="button"
          className={`rail-item ${page === item.page ? "is-active" : ""}`}
          onClick={() => setPage(item.page)}
          aria-label={t(item.label)}
        >
          <Icon name={item.icon} size={19} />
          <span className="rail-tooltip">{t(item.label)}</span>
        </button>
      ))}
    </nav>
  );
}

/** One chat row with its full action menu, shared by projects and the chats area. */
function ThreadRow({
  item,
  editing,
  draft,
  menu,
  onEdit,
  onDraft,
  onSave,
  onCancel,
  onMenu,
  onRename,
  onDelete,
}: {
  item: Thread;
  editing: boolean;
  draft: string;
  menu: boolean;
  onEdit: () => void;
  onDraft: (value: string) => void;
  onSave: () => void;
  onCancel: () => void;
  onMenu: () => void;
  onRename: () => void;
  onDelete: () => void;
}) {
  const { t } = useI18n();
  const active = useApp((s) => s.thread?.id === item.id);
  const openThread = useApp((s) => s.openThread);
  const togglePin = useApp((s) => s.togglePin);
  const moveThread = useApp((s) => s.moveThread);

  return (
    <div className={`thread-row ${active ? "is-active" : ""}`}>
      {editing ? (
        <input
          className="thread-rename"
          value={draft}
          autoFocus
          onChange={(event) => onDraft(event.target.value)}
          onBlur={onSave}
          onKeyDown={(event) => {
            if (event.key === "Enter") onSave();
            if (event.key === "Escape") onCancel();
          }}
        />
      ) : (
        <button
          type="button"
          className="thread-item"
          onClick={() => void openThread(item.id)}
          onDoubleClick={onEdit}
        >
          <Icon name={item.mode === "forge" ? "bolt" : "message"} size={12} />
          <span className="thread-title">{item.title}</span>
          {item.pinned ? <Icon name="pin" size={11} className="thread-pin" /> : null}
        </button>
      )}
      <button type="button" className="thread-more" onClick={onMenu} aria-label={t("more")}>
        <Icon name="more" size={15} />
      </button>
      {menu ? (
        <div className="thread-menu">
          <button type="button" onClick={onRename}>
            <Icon name="pencil" size={13} /> {t("rename")}
          </button>
          <button type="button" onClick={() => void togglePin(item.id)}>
            <Icon name="pin" size={13} /> {item.pinned ? t("unpin") : t("pin")}
          </button>
          <button type="button" onClick={() => void moveThread(item.id, -1)}>
            <Icon name="chevron" size={13} style={{ transform: "rotate(-90deg)" }} /> {t("moveUp")}
          </button>
          <button type="button" onClick={() => void moveThread(item.id, 1)}>
            <Icon name="chevron" size={13} style={{ transform: "rotate(90deg)" }} /> {t("moveDown")}
          </button>
          <button type="button" className="is-danger" onClick={onDelete}>
            <Icon name="trash" size={13} /> {t("delete")}
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function Sidebar() {
  const { t } = useI18n();
  const workspaces = useApp((s) => s.workspaces);
  const threads = useApp((s) => s.threads);
  const thread = useApp((s) => s.thread);
  const searchQuery = useApp((s) => s.searchQuery);
  const searchHits = useApp((s) => s.searchHits);
  const search = useApp((s) => s.search);
  const openThread = useApp((s) => s.openThread);
  const newThread = useApp((s) => s.newThread);
  const setPage = useApp((s) => s.setPage);
  const renameThread = useApp((s) => s.renameThread);
  const removeThread = useApp((s) => s.removeThread);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [menu, setMenu] = useState<string | null>(null);

  // workspaces[0] is the seeded Personal workspace: the chat inbox. Everything else
  // is a project environment with its own chats.
  const inbox = workspaces[0];
  const projects = workspaces.slice(1);
  const inboxThreads = inbox ? threads.filter((item) => item.workspaceId === inbox.id) : [];

  const startRename = (id: string, title: string): void => {
    setEditing(id);
    setDraft(title);
    setMenu(null);
  };

  const saveRename = (id: string): void => {
    if (draft.trim()) void renameThread(id, draft);
    setEditing(null);
  };

  const remove = (id: string): void => {
    setMenu(null);
    if (window.confirm(`${t("deleteThread")}?`)) void removeThread(id);
  };

  const rowProps = (item: Thread) => ({
    item,
    editing: editing === item.id,
    draft,
    menu: menu === item.id,
    onEdit: () => startRename(item.id, item.title),
    onDraft: setDraft,
    onSave: () => saveRename(item.id),
    onCancel: () => setEditing(null),
    onMenu: () => setMenu(menu === item.id ? null : item.id),
    onRename: () => startRename(item.id, item.title),
    onDelete: () => remove(item.id),
  });

  return (
    <aside className="sidebar">
      <div className="sidebar-actions">
        <button type="button" className="new-chat" onClick={() => void newThread()}>
          <Icon name="plus" size={15} />
          <span>{t("newChat")}</span>
        </button>
      </div>

      <label className="sidebar-search">
        <Icon name="search" size={14} />
        <input
          value={searchQuery}
          onChange={(event) => void search(event.target.value)}
          placeholder={t("searchPlaceholder")}
          aria-label={t("searchPlaceholder")}
        />
      </label>

      <div className="sidebar-scroll">
        {searchHits.length > 0 ? (
          <div className="search-results">
            <div className="sidebar-section-title">
              <span>{t("searchResults")}</span>
              <span>{searchHits.length}</span>
            </div>
            {searchHits.map((hit) => (
              <button
                key={hit.messageId}
                type="button"
                className="search-hit"
                onClick={() => void openThread(hit.threadId)}
              >
                <strong>{hit.threadTitle}</strong>
                <p>{hit.snippet}</p>
              </button>
            ))}
          </div>
        ) : null}

        <section className="sidebar-area is-projects">
          <div className="sidebar-section-title">
            <span>{t("navProjects")}</span>
            <span>{projects.length}</span>
          </div>

          {projects.map((workspace) => {
            const items = threads.filter((item) => item.workspaceId === workspace.id);
            const isCollapsed = collapsed[workspace.id] ?? false;
            return (
              <div className="project-folder" key={workspace.id}>
                <div className={`project-row ${thread?.workspaceId === workspace.id ? "is-active" : ""}`}>
                  <button
                    type="button"
                    className="project-toggle"
                    onClick={() => setCollapsed((current) => ({ ...current, [workspace.id]: !isCollapsed }))}
                    aria-expanded={!isCollapsed}
                  >
                    <Icon
                      name="chevron"
                      size={12}
                      className="project-chevron"
                      style={{ transform: isCollapsed ? undefined : "rotate(90deg)" }}
                    />
                    <Icon name="folder" size={14} />
                    <span>{workspace.name}</span>
                    <small>{items.length}</small>
                  </button>
                  <button
                    type="button"
                    className="project-add"
                    onClick={() => void newThread(workspace.defaultMode, workspace.id)}
                    aria-label={t("newChat")}
                  >
                    <Icon name="plus" size={12} />
                  </button>
                </div>

                {!isCollapsed ? (
                  <div className="project-threads">
                    {items.length === 0 ? <p className="project-empty">{t("noChats")}</p> : null}
                    {items.map((item) => (
                      <ThreadRow key={item.id} {...rowProps(item)} />
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })}

          <button type="button" className="new-project-row" onClick={() => setPage("workspaces")}>
            <Icon name="folderPlus" size={14} /> {t("newProject")}
          </button>
        </section>

        <section className="sidebar-area is-chats">
          <div className="sidebar-section-title">
            <span>{t("chatsSection")}</span>
            <span>{inboxThreads.length}</span>
          </div>
          {inboxThreads.length === 0 ? <p className="thread-list-empty">{t("noThreads")}</p> : null}
          {inboxThreads.map((item) => (
            <ThreadRow key={item.id} {...rowProps(item)} />
          ))}
        </section>
      </div>

      <div className="sidebar-footer">
        <span>{projects.length} {t("navProjects")}</span>
        <span>{threads.length} {t("statThreads")}</span>
      </div>
    </aside>
  );
}
