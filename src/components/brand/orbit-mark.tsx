import { cn } from "@/lib/utils";

/** Orbit logomark, as the prototype's ORB: a planet ring, its core and a moon. Decorative. */
export function OrbitMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 20 20"
      aria-hidden="true"
      focusable="false"
      className={cn("size-5", className)}
    >
      <circle cx="10" cy="10" r="6.6" fill="none" stroke="currentColor" strokeWidth="1.7" />
      <circle cx="10" cy="10" r="2.4" fill="currentColor" />
      <circle cx="14.7" cy="5.3" r="2.3" fill="currentColor" />
    </svg>
  );
}

export function OrbitWordmark({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2 text-[17px] font-semibold", className)}>
      <OrbitMark />
      Orbit
    </span>
  );
}
