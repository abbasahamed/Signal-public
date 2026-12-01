/**
 * Signal mark: a scan radius — circle (the area), centre point (a reported location) and the
 * measured radius. Original geometry; works in one colour via currentColor and at 16 px.
 */
export function SignalMark({ size = 22, title }: { size?: number; title?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" role={title ? "img" : undefined} aria-hidden={title ? undefined : true} aria-label={title}>
      <circle cx="12" cy="12" r="9.25" stroke="currentColor" strokeWidth="2.5" />
      <path d="M12 12 L18.54 5.46" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
      <circle cx="12" cy="12" r="3" fill="currentColor" />
    </svg>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={`wordmark ${className ?? ""}`}>
      <SignalMark size={22} />
      <span className="wordmark-text">signal<span className="wordmark-dot">.</span></span>
    </span>
  );
}
