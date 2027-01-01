interface YuktiAgentMarkProps {
  className?: string;
}

export function YuktiAgentMark({ className = "" }: YuktiAgentMarkProps) {
  return (
    <span className={`yukti-agent-mark ${className}`} aria-hidden="true">
      <svg viewBox="0 0 64 48" focusable="false">
        <path className="yukti-agent-trail" d="M1 24h8M55 24h8" />
        <path className="yukti-agent-frame yukti-agent-frame-outer" d="m9 24 7-10 16-7 16 7 7 10-7 10-16 7-16-7z" />
        <path className="yukti-agent-frame yukti-agent-frame-middle" d="m16 24 5-7 11-5 11 5 5 7-5 7-11 5-11-5z" />
        <path className="yukti-agent-frame yukti-agent-frame-inner" d="m22 24 4-5 6-3 6 3 4 5-4 5-6 3-6-3z" />
        <circle className="yukti-agent-core-ring" cx="32" cy="24" r="6" />
        <circle className="yukti-agent-core" cx="32" cy="24" r="2.25" />
        <circle className="yukti-agent-orbit" cx="49" cy="24" r="1.5" />
      </svg>
    </span>
  );
}
