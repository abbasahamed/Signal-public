"use client";

import { AlertTriangle, type LucideIcon } from "lucide-react";
import { cloneElement, useId, useRef, useState, type ReactElement, type ReactNode } from "react";

/* ---------- Tooltip: hover/focus label for sighted users; screen readers get aria-describedby ----------
   After one tooltip has shown, neighbours open instantly (no delay, no animation) for 600 ms. */
let lastTooltipHide = 0;
export function Tooltip({ label, children, side = "bottom" }: { label: string; children: ReactElement<Record<string, unknown>>; side?: "bottom" | "left" | "top" }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [instant, setInstant] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = (delay: number) => {
    if (timer.current) clearTimeout(timer.current);
    const warm = Date.now() - lastTooltipHide < 600;
    setInstant(warm);
    timer.current = setTimeout(() => setOpen(true), warm ? 0 : delay);
  };
  const hide = () => { if (timer.current) clearTimeout(timer.current); if (open) lastTooltipHide = Date.now(); setOpen(false); };
  return (
    <span className="tooltip-anchor" onPointerEnter={() => show(450)} onPointerLeave={hide} onFocus={() => show(0)} onBlur={hide}
      onKeyDown={(e) => { if (e.key === "Escape") hide(); }}>
      {cloneElement(children, { "aria-describedby": id })}
      <span role="tooltip" id={id} className="tooltip" data-side={side} data-open={open} data-instant={instant}>{label}</span>
    </span>
  );
}

/* ---------- IconButton ---------- */
type IconButtonProps = {
  icon: LucideIcon; label: string; onClick?: () => void; pressed?: boolean; expanded?: boolean; controls?: string;
  variant?: "plain" | "floating"; tooltip?: boolean; tooltipSide?: "bottom" | "left" | "top"; testId?: string; disabled?: boolean;
};
export function IconButton({ icon: Icon, label, onClick, pressed, expanded, controls, variant = "plain", tooltip = true, tooltipSide, testId, disabled }: IconButtonProps) {
  const btn = (
    <button type="button" className={`icon-btn icon-btn--${variant}`} aria-label={label} aria-pressed={pressed} aria-expanded={expanded}
      aria-controls={controls} onClick={onClick} data-testid={testId} disabled={disabled}>
      <Icon size={18} strokeWidth={1.75} aria-hidden />
    </button>
  );
  return tooltip ? <Tooltip label={label} side={tooltipSide}>{btn}</Tooltip> : btn;
}

/* ---------- SegmentedControl (radiogroup semantics, roving arrow keys) ---------- */
export function SegmentedControl<T extends string>({ label, value, options, onChange, testId, size = "md", disabled = false }: {
  label: string; value: T; options: { value: T; label: string; icon?: LucideIcon }[]; onChange: (v: T) => void; testId?: string; size?: "sm" | "md"; disabled?: boolean;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const idx = Math.max(0, options.findIndex((o) => o.value === value));
  const move = (d: number) => {
    if (disabled) return;
    const n = (idx + d + options.length) % options.length;
    onChange(options[n].value);
    refs.current[n]?.focus();
  };
  return (
    <div role="radiogroup" aria-label={label} className={`segmented segmented--${size}`} data-testid={testId} aria-disabled={disabled || undefined}
      style={{ "--seg-count": options.length, "--seg-index": idx } as React.CSSProperties}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight" || e.key === "ArrowDown") { e.preventDefault(); move(1); }
        if (e.key === "ArrowLeft" || e.key === "ArrowUp") { e.preventDefault(); move(-1); }
      }}>
      <span className="segmented-thumb" aria-hidden />
      {options.map((o, i) => (
        <button key={o.value} ref={(el) => { refs.current[i] = el; }} type="button" role="radio" aria-checked={o.value === value}
          tabIndex={o.value === value ? 0 : -1} className="segmented-option" disabled={disabled && o.value !== value} onClick={() => { if (!disabled) onChange(o.value); }}>
          {o.icon && <o.icon size={14} strokeWidth={1.9} aria-hidden />}<span>{o.label}</span>
        </button>
      ))}
    </div>
  );
}

/* ---------- Metric ---------- */
export function Metric({ label, value, detail, testId, hero }: { label: string; value: number | string; detail?: ReactNode; testId?: string; hero?: boolean }) {
  return (
    <div className={`metric ${hero ? "metric--hero" : ""}`} data-testid={testId}>
      <div className="metric-value num">{typeof value === "number" ? value.toLocaleString("en-IN") : value}</div>
      <div className="metric-label">{label}</div>
      {detail && <div className="metric-detail">{detail}</div>}
    </div>
  );
}

/* ---------- DataBreakdown: proportional bars of real counts ---------- */
export function DataBreakdown({ title, rows, testId }: { title: string; rows: { label: string; count: number; muted?: boolean; tone?: string }[]; testId?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  const total = rows.reduce((s, r) => s + r.count, 0);
  return (
    <figure className="breakdown" data-testid={testId}>
      <figcaption className="breakdown-title">{title}</figcaption>
      <ul>
        {rows.map((r) => (
          <li key={r.label} className={r.muted ? "is-muted" : undefined} data-tone={r.tone}>
            <span className="breakdown-label">{r.label}</span>
            <span className="breakdown-count num">{r.count.toLocaleString("en-IN")}</span>
            <span className="breakdown-bar" aria-hidden><span style={{ transform: `scaleX(${r.count / max})` }} /></span>
            <span className="sr-only">{total ? Math.round((r.count / total) * 100) : 0}%</span>
          </li>
        ))}
      </ul>
    </figure>
  );
}

/* ---------- States ---------- */
export function EmptyState({ icon: Icon, title, children, testId, tone = "neutral" }: { icon: LucideIcon; title: string; children?: ReactNode; testId?: string; tone?: "neutral" | "caution" }) {
  return (
    <div className={`state state--${tone}`} data-testid={testId} role="status">
      <Icon size={18} strokeWidth={1.75} aria-hidden className="state-icon" />
      <div><div className="state-title">{title}</div>{children && <div className="state-body">{children}</div>}</div>
    </div>
  );
}

export function ErrorState({ title, message, onRetry, testId }: { title: string; message: string; onRetry?: () => void; testId?: string }) {
  return (
    <div className="state state--danger" role="alert" data-testid={testId}>
      <AlertTriangle size={18} strokeWidth={1.75} aria-hidden className="state-icon" />
      <div>
        <div className="state-title">{title}</div>
        <div className="state-body">{message}</div>
        {onRetry && <button type="button" className="btn btn--secondary btn--sm" onClick={onRetry}>Try again</button>}
      </div>
    </div>
  );
}

export function LoadingState({ label, testId }: { label: string; testId?: string }) {
  return (
    <div className="loading" role="status" aria-live="polite" data-testid={testId}>
      <span className="sr-only">{label}</span>
      <div className="skeleton skeleton--title" /><div className="skeleton-row"><div className="skeleton" /><div className="skeleton" /><div className="skeleton" /></div>
      <div className="skeleton skeleton--line" /><div className="skeleton skeleton--line short" />
    </div>
  );
}

export function Section({ title, children, action, id }: { title: string; children: ReactNode; action?: ReactNode; id?: string }) {
  return (
    <section className="panel-section" aria-labelledby={id}>
      <div className="panel-section-head"><h3 id={id}>{title}</h3>{action}</div>
      {children}
    </section>
  );
}
