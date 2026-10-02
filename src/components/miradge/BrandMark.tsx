type Motion = "intro" | "idle" | "listening" | "thinking" | "generating" | "speaking" | "complete" | "settled";

const MOTION_CLASS: Record<Motion, string> = {
  intro: "miradge-mark--intro",
  idle: "miradge-mark--idle",
  listening: "miradge-mark--listening",
  thinking: "miradge-mark--thinking",
  generating: "miradge-mark--generating",
  speaking: "miradge-mark--speaking",
  complete: "miradge-mark--complete",
  settled: "miradge-mark--complete",
};

export function BrandMark({
  size = 36,
  motion = "idle",
  className = "",
  tile = false,
}: {
  size?: number;
  motion?: Motion;
  className?: string;
  tile?: boolean;
}) {
  const stateClass = MOTION_CLASS[motion];

  return (
    <span
      className={`miradge-mark ${stateClass} ${tile ? "miradge-mark--tile" : ""} inline-flex shrink-0 items-center justify-center ${className}`}
      style={{
        width: size,
        height: size,
        color: "var(--logo-fg)",
        ...(tile ? { backgroundColor: "var(--logo-bg)" } : {}),
      }}
      role="img"
      aria-label={`MIRADGE ${motion} state`}
    >
      <svg viewBox="0 0 400 400" width="100%" height="100%" aria-hidden="true" focusable="false">
        <ellipse
          className="miradge-orbit-glow"
          cx="200" cy="200" rx="154" ry="62"
          transform="rotate(-17 200 200)"
          fill="none" stroke="currentColor" strokeWidth="10" opacity="0.08"
        />
        <ellipse
          className="miradge-orbit"
          cx="200" cy="200" rx="154" ry="62"
          transform="rotate(-17 200 200)"
          fill="none" stroke="currentColor" strokeWidth="3.8"
          strokeLinecap="round"
        />
        <ellipse
          className="miradge-orbit-light"
          cx="200" cy="200" rx="154" ry="62"
          transform="rotate(-17 200 200)"
          fill="none" stroke="currentColor" strokeWidth="6"
          strokeLinecap="round" strokeDasharray="2 120"
        />
        <path
          className="miradge-star"
          d="M200 28 C207 105 208 153 244 184 C254 192 267 197 298 200 C267 203 254 208 244 216 C208 247 207 295 200 372 C193 295 192 247 156 216 C146 208 133 203 102 200 C133 197 146 192 156 184 C192 153 193 105 200 28Z"
          fill="currentColor"
        />
        <g className="miradge-spark-orbit">
        <path
          className="miradge-spark"
          d="M307 92 C311 113 314 117 335 121 C314 125 311 129 307 150 C303 129 300 125 279 121 C300 117 303 113 307 92Z"
          fill="currentColor"
        />
        </g>
      </svg>    </span>
  );
}

export function BrandStatus({
  label,
  mode = "thinking",
}: {
  label: string;
  mode?: Exclude<Motion, "intro" | "idle" | "settled">;
}) {
  return (
    <div
      className="flex items-center gap-3 text-sm text-muted-foreground"
      role="status"
      aria-live="polite"
    >
      <BrandMark size={36} motion={mode} />
      <span>{label}</span>
    </div>
  );
}
