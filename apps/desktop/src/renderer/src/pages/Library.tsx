import { useEffect, useState } from "react";
import { EmptyState, Icon } from "@carbon/ui";
import { apiClient } from "../api";
import { dateLocale, useI18n } from "../i18n";

export function Library() {
  const { t, locale } = useI18n();
  const [items, setItems] = useState<Array<Record<string, unknown>>>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    void apiClient
      .library()
      .then(setItems)
      .catch(() => setItems([]))
      .finally(() => setLoaded(true));
  }, []);

  return (
    <div className="main-inner wide">
      {items.length === 0 && loaded ? (
        <EmptyState icon="library" title={t("noArtifacts")} body={t("libraryEmpty")} />
      ) : (
        <div className="card-grid">
          {items.map((item, index) => (
            <div className="prism-card" key={String(item.id ?? index)}>
              <div className="row-inline">
                <Icon name="files" size={14} />
                <h4>{String(item.name ?? "artifact")}</h4>
              </div>
              <p>{String(item.path ?? "")}</p>
              <div className="card-meta">
                <span>{String(item.kind ?? "file")}</span>
                <span>·</span>
                <span>
                  {new Date(String(item.created_at ?? Date.now())).toLocaleDateString(dateLocale(locale))}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
