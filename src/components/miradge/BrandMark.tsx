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
}: {
  size?: number;
  motion?: Motion;
  className?: string;
}) {
  const stateClass = MOTION_CLASS[motion];

  return (
    <span
      className={`miradge-mark ${stateClass} inline-flex shrink-0 items-center justify-center ${className}`}
      style={{ width: size, height: size }}
      role="img"
      aria-label={`MIRADGE ${motion} state`}
    >
      <svg viewBox="0 0 100 100" width="100%" height="100%" aria-hidden="true" focusable="false">
        <defs>
          <filter id="miradge-glow" x="-80%" y="-80%" width="260%" height="260%">
            <feGaussianBlur stdDeviation="2.2" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <filter id="miradge-soft-glow" x="-100%" y="-100%" width="300%" height="300%">
            <feGaussianBlur stdDeviation="4" />
          </filter>
        </defs>

        <ellipse
          className="miradge-orbit-glow"
          cx="50"
          cy="50"
          rx="35"
          ry="16"
          transform="rotate(-24 50 50)"
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          opacity="0.12"
          filter="url(#miradge-soft-glow)"
        />

        <ellipse
          className="miradge-orbit"
          cx="50"
          cy="50"
          rx="35"
          ry="16"
          transform="rotate(-24 50 50)"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.15"
          opacity="0.72"
        />

        <ellipse
          className="miradge-orbit-light"
          cx="50"
          cy="50"
          rx="35"
          ry="16"
          transform="rotate(-24 50 50)"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeDasharray="1 45"
          filter="url(#miradge-glow)"
        />

        <path
          className="miradge-star"
          d="M50 7 L57.5 42.5 L93 50 L57.5 57.5 L50 93 L42.5 57.5 L7 50 L42.5 42.5 Z"
          fill="currentColor"
          filter="url(#miradge-glow)"
        />

        <path
          className="miradge-star-core"
          d="M50 17 L54.5 45.5 L83 50 L54.5 54.5 L50 83 L45.5 54.5 L17 50 L45.5 45.5 Z"
          fill="currentColor"
          opacity="0.35"
        />

        <g className="miradge-spark-orbit">
          <path
            className="miradge-spark"
            d="M76 18 L78 25 L85 27 L78 29 L76 36 L74 29 L67 27 L74 25 Z"
            fill="currentColor"
            filter="url(#miradge-glow)"
          />
        </g>
      </svg>
    </span>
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
