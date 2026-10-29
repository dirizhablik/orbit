import { cn } from "@/lib/utils";

/** Orbit logomark: a planet with an inclined orbit and a satellite. Decorative by default. */
export function OrbitMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      focusable="false"
      className={cn("size-7", className)}
    >
      <rect width="32" height="32" rx="9" className="fill-primary" />
      <ellipse
        cx="16"
        cy="16"
        rx="11"
        ry="5"
        transform="rotate(-24 16 16)"
        className="stroke-primary-foreground/45"
        strokeWidth="1.6"
      />
      <circle cx="16" cy="16" r="4.5" className="fill-primary-foreground" />
      <circle cx="25.4" cy="11.6" r="2" className="fill-primary-foreground" />
    </svg>
  );
}

export function OrbitWordmark({ className }: { className?: string }) {
  return (
    <span className={cn("flex items-center gap-2.5", className)}>
      <OrbitMark />
      <span className="text-[15px] font-semibold tracking-tight">Orbit</span>
    </span>
  );
}
