import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Icon, type IconName } from "./icons.js";

export { Icon };
export type { IconName };

/* ------------------------------------------------------------------ */
/* Atoms                                                               */
/* ------------------------------------------------------------------ */

export function SquircleIcon({
  icon,
  size = 40,
  active = false,
  className = "",
  onClick,
  label,
}: {
  icon: IconName;
  size?: number;
  active?: boolean;
  className?: string;
  onClick?: () => void;
  label?: string;
}) {
  return (
    <button
      type="button"
      className={`squircle ${active ? "is-active" : ""} ${className}`}
      style={{ width: size, height: size }}
      onClick={onClick}
      aria-label={label ?? icon}
      aria-pressed={active}
    >
      <Icon name={icon} size={Math.round(size * 0.46)} />
    </button>
  );
}

export function GlassButton({
  children,
  variant = "default",
  className = "",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "default" | "primary" | "ghost" | "danger" }) {
  return (
    <button type="button" className={`glass-button is-${variant} ${className}`} {...rest}>
      {children}
    </button>
  );
}

export function ToggleSwitch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={`toggle ${checked ? "is-on" : ""}`}
      onClick={() => onChange(!checked)}
    >
      <span className="toggle-knob" />
    </button>
  );
}

export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  size = "md",
}: {
  value: T;
  options: Array<{ value: T; label: string; icon?: IconName }>;
  onChange: (value: T) => void;
  size?: "sm" | "md";
}) {
  const track = useRef<HTMLDivElement>(null);
  const [thumb, setThumb] = useState({ left: 0, width: 0 });
  const signature = options.map((option) => option.label).join("|");

  useLayoutEffect(() => {
    const root = track.current;
    if (!root) return;
    const measure = (): void => {
      const selected = root.querySelector<HTMLElement>(".segmented-item.is-selected");
      if (selected) setThumb({ left: selected.offsetLeft, width: selected.offsetWidth });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => observer.disconnect();
  }, [value, signature]);

  return (
    <div ref={track} className={`segmented is-${size}`} role="tablist">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="tab"
          aria-selected={value === option.value}
          className={`segmented-item ${value === option.value ? "is-selected" : ""}`}
          onClick={() => onChange(option.value)}
        >
          {option.icon ? <Icon name={option.icon} size={15} /> : null}
          <span>{option.label}</span>
        </button>
      ))}
      <span
        className="segmented-thumb"
        style={{ left: thumb.left, right: "auto", width: thumb.width, transform: "none" }}
      />
    </div>
  );
}

export function Badge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "live" | "ok" | "warn";
}) {
  return <span className={`badge is-${tone}`}>{children}</span>;
}

export function StatPill({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="stat-pill">
      <span className="stat-value">{value}</span>
      <span className="stat-label">{label}</span>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* iOS structure                                                       */
/* ------------------------------------------------------------------ */

export function GroupedList({ children }: { children: ReactNode }) {
  return <div className="grouped-list">{children}</div>;
}

export function Group({
  title,
  footer,
  children,
  collapsible = false,
  defaultOpen = false,
}: {
  title?: string;
  footer?: string;
  children: ReactNode;
  /** A long settings page reads better as a list of closed sections. */
  collapsible?: boolean;
  /** Only meaningful with `collapsible`; closed by default. */
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(collapsible ? defaultOpen : true);
  const shown = !collapsible || open;

  return (
    <section className={`group ${collapsible ? "is-collapsible" : ""} ${shown ? "" : "is-closed"}`}>
      {title ? (
        collapsible ? (
          <button type="button" className="group-head" aria-expanded={shown} onClick={() => setOpen((value) => !value)}>
            <span className="group-title">{title}</span>
            <Icon name="chevronDown" size={14} className="group-chevron" />
          </button>
        ) : (
          <h3 className="group-title">{title}</h3>
        )
      ) : null}
      {shown ? <div className="group-body">{children}</div> : null}
      {shown && footer ? <p className="group-footer">{footer}</p> : null}
    </section>
  );
}

export function Row({
  label,
  detail,
  value,
  icon,
  onClick,
  children,
  danger,
}: {
  label: string;
  detail?: string;
  value?: ReactNode;
  icon?: IconName;
  onClick?: () => void;
  children?: ReactNode;
  danger?: boolean;
}) {
  const content = (
    <>
      {icon ? (
        <span className="row-icon">
          <Icon name={icon} size={17} />
        </span>
      ) : null}
      <span className="row-text">
        <span className={`row-label ${danger ? "is-danger" : ""}`}>{label}</span>
        {detail ? <span className="row-detail">{detail}</span> : null}
      </span>
      {value !== undefined ? <span className="row-value">{value}</span> : null}
      {children}
      {onClick ? <Icon name="chevron" size={15} className="row-chevron" /> : null}
    </>
  );
  return onClick ? (
    <button type="button" className="row" onClick={onClick}>
      {content}
    </button>
  ) : (
    <div className="row">{content}</div>
  );
}

export function Sheet({
  open,
  title,
  onClose,
  children,
  wide,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  return (
    <div className={`sheet-layer ${open ? "is-open" : ""}`} aria-hidden={!open}>
      <button type="button" className="sheet-scrim" aria-label="Close" onClick={onClose} tabIndex={open ? 0 : -1} />
      <div className={`sheet ${wide ? "is-wide" : ""}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="sheet-grabber" />
        <header className="sheet-header">
          <h2>{title}</h2>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close">
            <Icon name="close" size={17} />
          </button>
        </header>
        <div className="sheet-body">{children}</div>
      </div>
    </div>
  );
}

export function RangeInput({
  value,
  min,
  max,
  step = 1,
  disabled,
  onChange,
  onCommit,
  label,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
  onChange: (value: number) => void;
  onCommit?: () => void;
  label?: string;
}) {
  const pct = max === min ? 0 : Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100));

  return (
    <span className={`brand-range ${disabled ? "is-disabled" : ""}`}>
      <span className="br-track" aria-hidden="true">
        <span className="br-fill" style={{ width: `${pct}%` }} />
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-label={label}
        onChange={(event) => onChange(Number(event.target.value))}
        onPointerUp={onCommit}
        onKeyUp={onCommit}
      />
    </span>
  );
}

export function PrismSelect<T extends string>({
  value,
  options,
  onChange,
  label,
  compact,
}: {
  value: T;
  options: Array<{ value: T; label: string; hint?: string }>;
  onChange: (value: T) => void;
  label?: string;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<{
    left?: number;
    right?: number;
    top?: number;
    bottom?: number;
    minWidth: number;
    maxHeight: number;
  } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  /**
   * The menu is portalled to <body>: settings sections clip their own overflow,
   * so an in-flow menu is cut away entirely. Fixed coordinates keep it next to
   * the trigger, and it flips above when the space below is too small.
   */
  const place = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const rtl = getComputedStyle(trigger).direction === "rtl";
    const spaceBelow = window.innerHeight - rect.bottom - 10;
    const spaceAbove = rect.top - 10;
    const flip = spaceBelow < 240 && spaceAbove > spaceBelow;
    setAnchor({
      left: rtl ? undefined : Math.max(8, Math.min(rect.left, window.innerWidth - 268)),
      right: rtl ? Math.max(8, window.innerWidth - rect.right) : undefined,
      top: flip ? undefined : rect.bottom + 5,
      bottom: flip ? window.innerHeight - rect.top + 5 : undefined,
      // A full-width field should not grow a full-width menu: 260px is plenty.
      minWidth: Math.max(160, Math.min(Math.round(rect.width), 260)),
      maxHeight: Math.max(140, Math.floor(flip ? spaceAbove : spaceBelow)),
    });
  }, []);

  useLayoutEffect(() => {
    if (open) place();
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent): void => {
      const target = event.target as Node;
      if (rootRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setOpen(false);
    };
    const onMove = (): void => place();
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onMove, true);
    };
  }, [open, place]);

  const current = options.find((option) => option.value === value);

  return (
    <div className={`prism-select ${compact ? "is-compact" : ""}`} ref={rootRef}>
      <button
        type="button"
        ref={triggerRef}
        className="prism-select-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {label ? <span className="ps-label">{label}</span> : null}
        <span className="ps-value">{current?.label ?? value}</span>
        <Icon name="chevronDown" size={14} />
      </button>
      {open && anchor
        ? createPortal(
            <div
              ref={menuRef}
              className="prism-select-menu"
              role="listbox"
              style={{
                left: anchor.left,
                right: anchor.right,
                top: anchor.top,
                bottom: anchor.bottom,
                minWidth: anchor.minWidth,
                maxHeight: anchor.maxHeight,
              }}
            >
              {options.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="option"
                  aria-selected={option.value === value}
                  className={`ps-option ${option.value === value ? "is-selected" : ""}`}
                  onClick={() => {
                    onChange(option.value);
                    setOpen(false);
                  }}
                >
                  <span>{option.label}</span>
                  {option.hint ? <small>{option.hint}</small> : null}
                  {option.value === value ? <Icon name="check" size={14} /> : null}
                </button>
              ))}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

export function EmptyState({
  icon = "sparkles",
  title,
  body,
  action,
}: {
  icon?: IconName;
  title: string;
  body: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <div className="empty-orb">
        <Icon name={icon} size={22} />
      </div>
      <h3>{title}</h3>
      <p>{body}</p>
      {action}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Waveform — lives only inside the app                                */
/* ------------------------------------------------------------------ */

export type WaveState = "idle" | "listening" | "thinking" | "speaking" | "working" | "error";

export function Waveform({
  state,
  level = 0.25,
  width = 260,
  height = 84,
  bars = 40,
}: {
  state: WaveState;
  level?: number;
  width?: number;
  height?: number;
  bars?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const levelRef = useRef(level);
  levelRef.current = level;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.scale(dpr, dpr);

    // The bars hang in open space: no panel, no frame, no fill behind them.
    // Edges fade to nothing so the shape has no visible cut-off.
    const still = document.documentElement.dataset.motion === "reduced";
    const gap = Math.max(2.5, width / bars / 2.6);
    const barWidth = Math.max(1.6, (width - gap * (bars - 1)) / bars);
    const mid = height / 2;
    let raf = 0;
    const start = performance.now();

    /** 0→1→0 across the row: full at the centre, silent at both ends. */
    const envelope = (phase: number): number => Math.pow(Math.sin(phase * Math.PI), 0.85);
    /** Smooth 0..1 wave, no sharp corners anywhere. */
    const wave = (x: number): number => (1 - Math.cos(x)) / 2;

    const draw = (time: number): void => {
      const t = still ? 1.4 : (time - start) / 1000;
      ctx.clearRect(0, 0, width, height);

      const shimmer =
        state === "listening"
          ? 0.52 + Math.min(0.48, levelRef.current * 1.1)
          : state === "speaking"
            ? 0.95
            : state === "thinking"
              ? 0.44
              : state === "working"
                ? 0.36
                : state === "error"
                  ? 0.3
                  : 0.26;

      const speed = state === "speaking" ? 7.5 : state === "listening" ? 5 : 1.9;
      ctx.shadowColor = "rgba(226,232,240,0.4)";
      ctx.shadowBlur = state === "idle" ? 7 : 12;

      for (let i = 0; i < bars; i++) {
        const phase = bars === 1 ? 0.5 : i / (bars - 1);
        const taper = envelope(phase);
        // Three waves of different speeds and directions: the peaks travel
        // instead of pulsing in place, so the shape never looks like a comb.
        const raw =
          (Math.sin(t * speed + phase * 10.5) +
            Math.sin(t * speed * 1.63 - phase * 6.1 + 1.1) +
            Math.sin(t * speed * 0.47 + i * 1.9)) /
          3;
        const spike = Math.pow(Math.min(1, Math.max(0, raw + 0.5) / 1.5), 1.35);
        const loud = 0.1 + spike * shimmer * 0.88;
        const h = Math.max(1.6, Math.min(height * 0.96, loud * taper * height));

        const x = i * (barWidth + gap);
        const alpha = (0.18 + 0.82 * taper) * (0.5 + 0.5 * spike);
        ctx.fillStyle = `rgba(248,250,252,${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.roundRect(x, mid - h / 2, barWidth, h, barWidth / 2);
        ctx.fill();
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [state, width, height, bars]);

  return <canvas ref={canvasRef} style={{ width, height }} className="waveform" />;
}


export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(mq.matches);
    const onChange = (): void => setReduced(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return reduced;
}

export const cssVars = (vars: Record<string, string | number>): CSSProperties =>
  vars as CSSProperties;
