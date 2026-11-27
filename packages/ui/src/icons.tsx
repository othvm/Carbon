import type { CSSProperties } from "react";

const PATHS: Record<string, string[]> = {
  home: ["M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6H10v6H5a1 1 0 0 1-1-1z"],
  grid: ["M4 4h7v7H4z", "M13 4h7v7h-7z", "M4 13h7v7H4z", "M13 13h7v7h-7z"],
  library: ["M4 5v14", "M9 5v14", "M14 6l5 13", "M4 5h5", "M9 5h5"],
  clock: ["M12 7v5l3 2", "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z"],
  activity: ["M3 12h4l2.5-7 4 14L16 12h5"],
  sparkles: ["M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z", "M18 15l.9 2.1 2.1.9-2.1.9L18 21l-.9-2.1-2.1-.9 2.1-.9z"],
  settings: [
    "M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4z",
    "M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 1.56V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.1-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.56-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6h.09A1.7 1.7 0 0 0 10.65 3V3a2 2 0 1 1 4 0v.09A1.7 1.7 0 0 0 16.2 4.6a1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 20.4 9v.09A1.7 1.7 0 0 0 21.96 10.65H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1z",
  ],
  plus: ["M12 5v14", "M5 12h14"],
  search: ["M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z", "M21 21l-4.3-4.3"],
  paperclip: ["M21 11.5 12.5 20a5.5 5.5 0 0 1-7.8-7.8l8.5-8.5a3.7 3.7 0 0 1 5.2 5.2l-8.5 8.5a1.8 1.8 0 0 1-2.6-2.6l7.8-7.8"],
  mic: ["M12 15a4 4 0 0 0 4-4V6a4 4 0 0 0-8 0v5a4 4 0 0 0 4 4z", "M5 11a7 7 0 0 0 14 0", "M12 18v3"],
  send: ["M12 19V5", "M5.5 11.5 12 5l6.5 6.5"],
  chevron: ["M9 6l6 6-6 6"],
  chevronDown: ["M6 9l6 6 6-6"],
  terminal: ["M5 7l4 4-4 4", "M12 17h7", "M3 4h18v16H3z"],
  files: ["M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"],
  browser: ["M3 5h18v14H3z", "M3 9h18", "M6 7h.01", "M9 7h.01"],
  close: ["M6 6l12 12", "M18 6 6 18"],
  minimize: ["M5 12h14"],
  maximize: ["M5 5h14v14H5z"],
  check: ["M4 12.5 9.5 18 20 6.5"],
  bolt: ["M13 2 4 14h7l-1 8 9-12h-7z"],
  cpu: ["M7 7h10v10H7z", "M10 2v3", "M14 2v3", "M10 19v3", "M14 19v3", "M2 10h3", "M2 14h3", "M19 10h3", "M19 14h3"],
  folder: ["M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"],
  message: ["M21 12a8 8 0 0 1-8 8H7l-4 2 1.3-4.5A8 8 0 1 1 21 12z"],
  command: ["M9 6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3z"],
  shield: ["M12 3 5 6v5c0 4.5 3 8 7 10 4-2 7-5.5 7-10V6z", "M9 12l2 2 4-4"],
  key: ["M15 9a6 6 0 1 0-5.6 6L11 13.6V12h1.6L15 9z", "M15 9l6 6", "M18 12l2-2"],
  globe: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M3 12h18", "M12 3a14 14 0 0 1 0 18", "M12 3a14 14 0 0 0 0 18"],
  trash: ["M4 7h16", "M9 7V4h6v3", "M6 7l1 13h10l1-13"],
  play: ["M8 5l11 7-11 7z"],
  stop: ["M7 7h10v10H7z"],
  arrowUpRight: ["M7 17 17 7", "M9 7h8v8"],
  waveform: ["M4 10v4", "M8 6v12", "M12 3v18", "M16 7v10", "M20 10v4"],
  brain: ["M9 4a3 3 0 0 0-3 3 3 3 0 0 0-1 5.8V15a3 3 0 0 0 4 2.8V20h3V4z", "M15 4a3 3 0 0 1 3 3 3 3 0 0 1 1 5.8V15a3 3 0 0 1-4 2.8V20h-3V4z"],
  book: ["M4 5a2 2 0 0 1 2-2h4v16H6a2 2 0 0 0-2 2z", "M20 5a2 2 0 0 0-2-2h-4v16h4a2 2 0 0 1 2 2z"],
  more: ["M6 12h.01", "M12 12h.01", "M18 12h.01"],
  pencil: ["M4 20h4l10.5-10.5a2.8 2.8 0 0 0-4-4L4 16z", "M13.5 6.5l4 4"],
  copy: ["M9 9h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1z", "M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"],
  refresh: ["M20 11a8 8 0 1 0-2.3 6.7", "M20 4v7h-7"],
  folderPlus: ["M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z", "M12 11v6", "M9 14h6"],
  pin: ["M15 4l5 5-3.5 1.5L11 16l-1 4-4-4 4-1 5.5-5.5z", "M4 20l4.5-4.5"],
};

export type IconName = keyof typeof PATHS;

export function Icon({
  name,
  size = 18,
  className,
  style,
}: {
  name: IconName;
  size?: number;
  className?: string;
  style?: CSSProperties;
}) {
  const paths = PATHS[name] ?? PATHS.sparkles!;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      style={style}
      aria-hidden="true"
    >
      {paths.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
