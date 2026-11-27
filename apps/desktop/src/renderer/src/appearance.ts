import type { Settings } from "@carbon/protocol";
import { localeDir } from "./i18n";

/** Applies theme, direction, density and motion to the document root.
 *  `system` follows the OS live; glass opacity is recalculated per theme. */
export function applyAppearance(settings: Settings): () => void {
  const root = document.documentElement;
  const media = window.matchMedia("(prefers-color-scheme: dark)");

  const render = (): void => {
    const theme = settings.appearance.theme;
    const resolved = theme === "system" ? (media.matches ? "dark" : "light") : theme;
    const locale = settings.appearance.language;
    root.dataset.theme = resolved;
    root.dataset.motion = settings.appearance.motion === "reduced" ? "reduced" : "full";
    root.dataset.density = settings.appearance.density;
    root.lang = locale;
    root.dir = localeDir(locale);
    root.style.setProperty(
      "--motion-scale",
      settings.appearance.motion === "reduced" ? "0.001" : String(1 / settings.appearance.motionSpeed),
    );

    const base = resolved === "light" ? "255 255 255" : "14 15 19";
    const alpha = 0.3 + (settings.appearance.glass / 100) * 0.46;
    root.style.setProperty("--glass-surface", `rgb(${base} / ${alpha.toFixed(3)})`);
    root.style.setProperty("--glass-surface-strong", `rgb(${base} / ${Math.min(0.98, alpha + 0.22).toFixed(3)})`);
    root.style.setProperty("--glass-well", `rgb(${base} / ${Math.max(0.18, alpha - 0.16).toFixed(3)})`);
  };

  render();
  media.addEventListener("change", render);
  return () => media.removeEventListener("change", render);
}