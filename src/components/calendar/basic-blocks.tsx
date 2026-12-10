"use client";

import { type PointerEvent, useState, useSyncExternalStore } from "react";
import type { Basic } from "@/modules/basics/domain";
import { minuteOfDay } from "@/modules/events/domain";
import type { Instant, LocalDate, TimeZoneId } from "@/modules/shared/domain";
import { cn } from "@/lib/utils";
import { useEditor } from "@/components/editor/editor-provider";
import { minuteAtY, movedStart } from "./drag-geometry";
import type { DragStore } from "./drag-ghost";
import { clockOfMinute, formatClock, type TimeFormat } from "./format";
import { MealCard } from "./meal-card";
import type { Point, useDragGesture } from "./use-drag-gesture";

export type PlacedMeal = Extract<Basic, { kind: "meal"; start: Instant }>;
type Walk = Extract<Basic, { kind: "walk" }>;

const MEAL_MINUTES = 30;
const LAST_MEAL_START = 1440 - MEAL_MINUTES;
/** The prototype's `.blk.auto` edge: quiet gray, no area. */
const MEAL_EDGE = "#c4c7cc";

/** "lunch" -> "Lunch". */
export const mealLabel = (meal: PlacedMeal) => meal.name[0]!.toUpperCase() + meal.name.slice(1);

/** The note on the block a walk leads to: "Leave 8:45am, about 15 min". */
export function leaveText(walk: Walk, zone: TimeZoneId, timeFormat: TimeFormat): string {
  const at = `Leave ${formatClock(walk.start, zone, timeFormat)}`;
  if (walk.tight) return `${at}, you'd be late`;
  return walk.estimated ? `${at}, about ${walk.minutes} min` : `${at}, ${walk.minutes} min walk`;
}

/**
 * The day's meals as quiet blocks (tap for the meal card, drag to move) and wind-down as a faint
 * band that takes no pointer. Walks aren't drawn: the block after one says when to leave.
 */
export function BasicBlocks({
  basics,
  date,
  start,
  pxPerMinute,
  zone,
  timeFormat,
  gesture,
  dragStore,
  timed = [],
  compact = false,
}: {
  basics: readonly Basic[];
  date: LocalDate;
  start: number;
  pxPerMinute: number;
  zone: TimeZoneId;
  timeFormat: TimeFormat;
  gesture: ReturnType<typeof useDragGesture>;
  dragStore: DragStore;
  /** The column's timed blocks: a meal over one draws narrow, so the block stays tappable. */
  timed?: readonly { startMinute: number; endMinute: number }[];
  /** Week: meals only (no wind-down band), and no time in the label. */
  compact?: boolean;
}) {
  const [card, setCard] = useState<{ key: string; from: HTMLElement } | null>(null);
  const drag = useMealDrag(date, start, pxPerMinute, gesture, dragStore, timeFormat, () =>
    setCard(null),
  );
  const box = (from: Instant, to: Instant) => {
    const [a, b] = [minuteOfDay(from, date, zone), minuteOfDay(to, date, zone)];
    return { top: `${(a - start) * pxPerMinute}px`, height: `${(b - a) * pxPerMinute}px`, a };
  };
  const open = card && basics.find((b): b is PlacedMeal => b.key === card.key && isPlaced(b));

  return (
    <>
      {basics.map((b) => {
        if (b.kind === "wind") {
          if (compact) return null;
          const { top, height } = box(b.start, b.end);
          return (
            <div
              key={b.key}
              data-basic={b.key}
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 z-0 rounded-md"
              style={{
                top,
                height,
                background:
                  "repeating-linear-gradient(135deg, var(--card) 0 6px, #f1f1ee 6px 12px)",
              }}
            />
          );
        }
        if (!isPlaced(b)) return null; // a walk, or a missing meal: the notice covers it
        const { top, a } = box(b.start, b.end);
        const narrow = timed.some((t) => t.startMinute < a + MEAL_MINUTES && a < t.endMinute);
        return (
          <MealBlock
            key={b.key}
            meal={b}
            minute={a}
            top={top}
            height={`${Math.max(14, MEAL_MINUTES * pxPerMinute - 2)}px`}
            zone={zone}
            timeFormat={timeFormat}
            dragStore={dragStore}
            compact={compact}
            narrow={narrow}
            onOpen={(from) => setCard({ key: b.key, from })}
            onDrag={(event) => drag(event, b, a)}
          />
        );
      })}
      {open && card && (
        <MealCard meal={open} date={date} from={card.from} onClose={() => setCard(null)} />
      )}
    </>
  );
}

const isPlaced = (b: Basic): b is PlacedMeal => b.kind === "meal" && "start" in b;

function MealBlock({
  meal,
  minute,
  top,
  height,
  zone,
  timeFormat,
  dragStore,
  compact,
  narrow,
  onOpen,
  onDrag,
}: {
  meal: PlacedMeal;
  minute: number;
  top: string;
  height: string;
  zone: TimeZoneId;
  timeFormat: TimeFormat;
  dragStore: DragStore;
  compact: boolean;
  narrow: boolean;
  onOpen(from: HTMLElement): void;
  onDrag(event: PointerEvent<HTMLElement>): void;
}) {
  const lifted = useSyncExternalStore(
    dragStore.subscribe,
    () => dragStore.get()?.lift?.key === meal.key,
    () => false,
  );
  const label = mealLabel(meal);
  const start = formatClock(meal.start, zone, timeFormat);
  const until = formatClock(meal.end, zone, timeFormat);
  const why = meal.late
    ? `Late dinner, after ${meal.late.after}`
    : meal.moved && !meal.pinned
      ? `Moved from ${clockOfMinute(meal.usual, timeFormat)}`
      : null;
  return (
    <div
      data-flip-key={meal.key}
      data-basic={meal.key}
      style={{ top, height }}
      className={cn(
        "absolute z-[1] select-none [-webkit-touch-callout:none] has-[:focus-visible]:z-[2]",
        narrow ? "right-0 left-1/2" : "inset-x-0",
        lifted && "opacity-40",
      )}
    >
      <button
        type="button"
        // The visible text ("Lunch 1:30pm, Moved from 12:30pm") stays one unbroken run (WCAG 2.5.3).
        aria-label={[label, start, why, `until ${until}`, meal.skipped && "skipped"]
          .filter(Boolean)
          .join(", ")}
        onClick={(event) => onOpen(event.currentTarget)}
        onPointerDown={onDrag}
        className={cn(
          "flex size-full items-center overflow-hidden rounded-md border border-dashed border-[#cfd1d5] bg-card text-left leading-[1.3] text-muted-foreground hover:brightness-[.98]",
          compact ? "px-1.5 text-xs" : "px-2.5 text-sm",
        )}
        style={{ borderLeft: `3px solid ${MEAL_EDGE}` }}
      >
        <span className="min-w-0 truncate">
          <span
            className={cn(
              "mr-2 font-medium text-foreground",
              meal.skipped && "text-faint line-through",
            )}
          >
            {label}
          </span>
          {/* A real space, so the visible text reads "Lunch 12:30pm" and matches the accessible name. */}
          {!compact && " "}
          {!compact && (
            <span className="text-[12.5px] tabular-nums">
              {clockOfMinute(minute, timeFormat)}
              {why && `, ${why}`}
            </span>
          )}
        </span>
      </button>
    </div>
  );
}

/**
 * Moves a meal (mouse drag, or touch hold and drag) on the 15-minute grid. The meal dims while its
 * lifted copy shows the new time; the drop saves a moved override, drawn at once, with Undo.
 */
function useMealDrag(
  date: LocalDate,
  timelineStart: number,
  pxPerMinute: number,
  gesture: ReturnType<typeof useDragGesture>,
  store: DragStore,
  timeFormat: TimeFormat,
  onStart: () => void,
) {
  const { closeForDrag, meal: save } = useEditor();
  return (event: PointerEvent<HTMLElement>, meal: PlacedMeal, from: number) => {
    const column = event.currentTarget.closest<HTMLElement>("[data-day]");
    if (!column) return;
    const minuteIn = (at: Point) =>
      minuteAtY(at.clientY - column.getBoundingClientRect().top, timelineStart, pxPerMinute);
    const press = minuteIn(event);
    const label = mealLabel(meal);
    const clock = (m: number) => clockOfMinute(m, timeFormat);
    let minute = from;
    let touch = false;
    const show = (at: Point) => {
      minute = Math.min(movedStart(minuteIn(at), press, from, timelineStart), LAST_MEAL_START);
      store.set({
        date,
        start: minute,
        end: minute + MEAL_MINUTES,
        label: `${clock(minute)} to ${clock(minute + MEAL_MINUTES)}`,
        lift: { key: meal.key, title: label, color: MEAL_EDGE, touch },
      });
    };
    const putBack = () => store.set(null);
    gesture.begin(event, {
      onStart(at, pointerType) {
        touch = pointerType === "touch";
        if (!closeForDrag()) return false;
        onStart();
        return show(at);
      },
      onMove: show,
      onDrop() {
        const ghost = document.querySelector("[data-drag-ghost]");
        putBack();
        if (minute === from) return;
        if (ghost) store.drop = { key: meal.key, rect: ghost.getBoundingClientRect() };
        save("move", { date, meal: meal.name, minute }, `${label} moved to ${clock(minute)}`);
      },
      onCancel: putBack,
      onHoldRelease: putBack,
    });
  };
}
