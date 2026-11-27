import { Icon } from "@carbon/ui";
import { useApp } from "../store";
import { useI18n } from "../i18n";

export function TitleBar() {
  const { t } = useI18n();
  const engine = useApp((s) => s.engineStatus?.active);
  const mode = useApp((s) => s.engineMode);
  const toggleSidebar = useApp((s) => s.toggleSidebar);

  const act = (action: "minimize" | "maximize" | "close"): void => {
    void window.carbon?.windowAction(action);
  };

  return (
    <header className="titlebar">
      <div className="tb-left">
        <button type="button" className="tb-button" onClick={toggleSidebar} aria-label={t("showSidebar")}>
          <Icon name="grid" size={13} />
        </button>
      </div>
      <div className="tb-title">
        <span className="tb-dot" />
        <span>{engine ? `${engine.label} · ${engine.model}` : `Carbon · ${mode}`}</span>
      </div>
      <div className="tb-right">
        <button
          type="button"
          className="tb-button"
          title={`${t("navQuickBar")} (Ctrl+Shift+Space)`}
          aria-label={t("navQuickBar")}
          onClick={() => void window.carbon?.openBar()}
        >
          <Icon name="bolt" size={13} />
        </button>
        <button type="button" className="tb-button" onClick={() => act("minimize")} aria-label={t("minimize")}>
          <Icon name="minimize" size={13} />
        </button>
        <button type="button" className="tb-button" onClick={() => act("maximize")} aria-label={t("maximize")}>
          <Icon name="maximize" size={11} />
        </button>
        <button type="button" className="tb-button is-close" onClick={() => act("close")} aria-label={t("close")}>
          <Icon name="close" size={13} />
        </button>
      </div>
    </header>
  );
}
