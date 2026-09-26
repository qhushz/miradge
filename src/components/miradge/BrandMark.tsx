import starAsset from "@/assets/miradge-star-orbit.jpg.asset.json";

type Motion = "intro" | "idle" | "thinking" | "generating" | "settled";

export function BrandMark({
  size = 36,
  motion = "idle",
  className = "",
}: {
  size?: number;
  motion?: Motion;
  className?: string;
}) {
  return (
    <span
      className={`miradge-mark miradge-mark--${motion} inline-flex shrink-0 items-center justify-center overflow-hidden ${className}`}
      style={{ width: size, height: size }}
      role="img"
      aria-label="MIRADGE star and orbit"
    >
      <img src={starAsset.url} alt="" className="h-full w-full object-contain mix-blend-screen" />
    </span>
  );
}

export function BrandStatus({ label, mode = "thinking" }: { label: string; mode?: "thinking" | "generating" | "settled" }) {
  return (
    <div className="flex items-center gap-3 text-sm text-muted-foreground" role="status" aria-live="polite">
      <BrandMark size={36} motion={mode} />
      <span>{label}</span>
    </div>
  );
}