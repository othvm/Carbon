import { useApp } from "../store";
import { useI18n, dateLocale } from "../i18n";

/** The home surface stays intentionally quiet: recent chats only, no decoration. */
export function Home() {
  const { t, locale } = useI18n();
  const threads = useApp((s) => s.threads);
  const openThread = useApp((s) => s.openThread);

  return (
    <div className="home-clean">
      <div className="home-ghost" aria-hidden="true">
        Carbon
      </div>
      {threads.length > 0 ? (
        <section className="home-recent">
          <h3>{t("continue")}</h3>
          {threads.slice(0, 7).map((thread) => (
            <button
              key={thread.id}
              type="button"
              className="home-thread"
              onClick={() => void openThread(thread.id)}
            >
              <span className="home-thread-title">{thread.title}</span>
              <span className="home-thread-meta">
                {thread.mode === "forge" ? "Forge" : t("chatTitle")}
                <span>·</span>
                {new Date(thread.updatedAt).toLocaleDateString(dateLocale(locale))}
              </span>
            </button>
          ))}
        </section>
      ) : null}
    </div>
  );
}
