"use client";

import { type PointerEvent, useState, useSyncExternalStore } from "react";
import type { Basic, SleepBasic } from "@/modules/basics/domain";
import { minuteOfDay } from "@/modules/events/domain";
import {
  localDateAt,
  type Instant,
  type LocalDate,
  type TimeZoneId,
} from "@/modules/shared/domain";
import { cn } from "@/lib/utils";
import { useEditor } from "@/components/editor/editor-provider";
import { minuteAtY, movedStart } from "./drag-geometry";
import type { DragStore } from "./drag-ghost";
import { clockOfMinute, formatClock, formatDuration, type TimeFormat } from "./format";
import { MealCard } from "./meal-card";
import { SleepCard } from "./sleep-card";
import type { Point, useDragGesture } from "./use-drag-gesture";

export type PlacedMeal = Extract<Basic, { kind: "meal"; start: Instant }>;
type Walk = Extract<Basic, { kind: "walk" }>;

const MEAL_MINUTES = 30;
/** The prototype's `.blk.auto` edge: quiet gray, no area. */
const MEAL_EDGE = "#c4c7cc";

/** "lunch" -> "Lunch". */
export const mealLabel = (meal: PlacedMeal) => meal.name[0]!.toUpperCase() + meal.name.slice(1);

/** A night's bed and wake as wall-clock minutes (0-1439), as a sleep override stores them. */
export function sleepTimes(sleep: SleepBasic, zone: TimeZoneId): { bed: number; wake: number } {
  const wall = (at: Instant) =>
    minuteOfDay(at, localDateAt(Date.parse(at), zone) as LocalDate, zone);
  return { bed: wall(sleep.start), wake: wall(sleep.end) };
}

/**
 * "Sleep", "Sleep · about 5h 30m" (short: the hours really slept, so a DST night counts its lost or
 * extra hour; to the half hour) or "Sleep · after Party" (moved).
 */
function sleepLabel(sleep: SleepBasic): string {
  const length = (Date.parse(sleep.end) - Date.parse(sleep.start)) / 60_000;
  const why = sleep.short
    ? `about ${formatDuration(Math.round(length / 30) * 30)}`
    : sleep.moved && (sleep.after ?? sleep.before)
      ? sleep.after
        ? `after ${sleep.after}`
        : `before ${sleep.before}`
      : null;
  return why ? `Sleep · ${why}` : "Sleep";
}

/** The note on the block a walk leads to: "Leave 8:45am, about 15 min". */
export function leaveText(walk: Walk, zone: TimeZoneId, timeFormat: TimeFormat): string {
  const at = `Leave ${formatClock(walk.start, zone, timeFormat)}`;
  if (walk.tight) return `${at}, you'd be late`;
  return walk.estimated ? `${at}, about ${walk.minutes} min` : `${at}, ${walk.minutes} min walk`;
}

/**
 * The day's meals and sleep as quiet blocks (tap for the card, drag to move) and wind-down as a
 * faint band that takes no pointer. Sleep draws only from the timeline's start. Walks aren't
 * drawn: the block after one says when to leave.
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
  /** Week: no wind-down band, and no time or note in the label. */
  compact?: boolean;
}) {
  const [card, setCard] = useState<{ key: string; from: HTMLElement } | null>(null);
  const editor = useEditor();
  const drag = useBasicDrag(date, start, pxPerMinute, gesture, dragStore, () => setCard(null));
  const clock = (m: number) => clockOfMinute(m, timeFormat);
  const box = (from: Instant, to: Instant) => {
    const [a, b] = [minuteOfDay(from, date, zone), minuteOfDay(to, date, zone)];
    return { top: `${(a - start) * pxPerMinute}px`, height: `${(b - a) * pxPerMinute}px`, a };
  };
  const open = card && basics.find((b) => b.key === card.key);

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
        if (b.kind === "sleep") {
          const [a, z] = [
            Math.max(start, minuteOfDay(b.start, date, zone)),
            minuteOfDay(b.end, date, zone),
          ];
          if (z <= a) return null; // before the timeline's start: not drawn
          const times = sleepTimes(b, zone);
          const label = sleepLabel(b);
          const night = `${clock(times.bed)} to ${clock(times.wake)}`;
          return (
            <SleepBlock
              key={b.key}
              sleep={b}
              label={compact ? "Sleep" : label}
              name={`${label}, ${night}`}
              top={`${(a - start) * pxPerMinute}px`}
              height={`${(z - a) * pxPerMinute}px`}
              dragStore={dragStore}
              compact={compact}
              onOpen={(from) => setCard({ key: b.key, from })}
              onDrag={(event) =>
                drag(event, {
                  key: b.key,
                  title: "Sleep",
                  from: a,
                  length: z - a,
                  label: (m) => {
                    const moved = shift(times, m - a);
                    return `${clock(moved.bed)} to ${clock(moved.wake)}`;
                  },
                  save: (m) => {
                    const moved = shift(times, m - a);
                    editor.sleep(
                      { action: "move", ...moved },
                      { night: b.night },
                      `Sleep moved to ${clock(moved.bed)}`,
                    );
                  },
                })
              }
            />
          );
        }
        if (!isPlaced(b)) return null; // a walk, or a missing meal: the notice covers it
        const { top, a } = box(b.start, b.end);
        const narrow = timed.some((t) => t.startMinute < a + MEAL_MINUTES && a < t.endMinute);
        const label = mealLabel(b);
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
            onDrag={(event) =>
              drag(event, {
                key: b.key,
                title: label,
                from: a,
                length: MEAL_MINUTES,
                label: (m) => `${clock(m)} to ${clock(m + MEAL_MINUTES)}`,
                save: (m) =>
                  editor.meal(
                    "move",
                    { date, meal: b.name, minute: m },
                    `${label} moved to ${clock(m)}`,
                  ),
              })
            }
          />
        );
      })}
      {open && card && isPlaced(open) && (
        <MealCard meal={open} date={date} from={card.from} onClose={() => setCard(null)} />
      )}
      {open && card && open.kind === "sleep" && (
        <SleepCard
          sleep={open}
          zone={zone}
          timeFormat={timeFormat}
          from={card.from}
          onClose={() => setCard(null)}
        />
      )}
    </>
  );
}

const isPlaced = (b: Basic): b is PlacedMeal => b.kind === "meal" && "start" in b;

/** Bed and wake `by` minutes later (earlier when negative), on the clock. */
const shift = ({ bed, wake }: { bed: number; wake: number }, by: number) => ({
  bed: (bed + by + 1440) % 1440,
  wake: (wake + by + 1440) % 1440,
});

/** A night (or its piece on this day): muted, no border, under events; tap for the card. */
function SleepBlock({
  sleep,
  label,
  name,
  top,
  height,
  dragStore,
  compact,
  onOpen,
  onDrag,
}: {
  sleep: SleepBasic;
  label: string;
  name: string;
  top: string;
  height: string;
  dragStore: DragStore;
  compact: boolean;
  onOpen(from: HTMLElement): void;
  onDrag(event: PointerEvent<HTMLElement>): void;
}) {
  const lifted = useSyncExternalStore(
    dragStore.subscribe,
    () => dragStore.get()?.lift?.key === sleep.key,
    () => false,
  );
  return (
    <div
      data-flip-key={sleep.key}
      data-basic={sleep.key}
      style={{ top, height }}
      className={cn(
        "absolute inset-x-0 z-0 select-none [-webkit-touch-callout:none] has-[:focus-visible]:z-[2]",
        lifted && "opacity-40",
      )}
    >
      <button
        type="button"
        aria-label={name}
        onClick={(event) => onOpen(event.currentTarget)}
        onPointerDown={onDrag}
        className={cn(
          "flex size-full items-start overflow-hidden rounded-md bg-muted text-left leading-[1.3] text-muted-foreground hover:brightness-[.98]",
          compact ? "px-1.5 pt-0.5 text-xs" : "px-2.5 pt-1 text-sm",
        )}
      >
        <span className="min-w-0 truncate">{label}</span>
      </button>
    </div>
  );
}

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

/** What a drag moves: a meal, or a night's piece on this day (`length` as drawn). */
type BasicMove = {
  key: string;
  title: string;
  /** Its drawn start and length, in minutes of the day. */
  from: number;
  length: number;
  /** The ghost's time text for a start of `minute`. */
  label(minute: number): string;
  save(minute: number): void;
};

/**
 * Moves a meal or a night (mouse drag, or touch hold and drag) on the 15-minute grid. The block
 * dims while its lifted copy shows the new time; the drop saves it, drawn at once, with Undo.
 */
function useBasicDrag(
  date: LocalDate,
  timelineStart: number,
  pxPerMinute: number,
  gesture: ReturnType<typeof useDragGesture>,
  store: DragStore,
  onStart: () => void,
) {
  const { closeForDrag } = useEditor();
  return (event: PointerEvent<HTMLElement>, move: BasicMove) => {
    const column = event.currentTarget.closest<HTMLElement>("[data-day]");
    if (!column) return;
    const minuteIn = (at: Point) =>
      minuteAtY(at.clientY - column.getBoundingClientRect().top, timelineStart, pxPerMinute);
    const press = minuteIn(event);
    let minute = move.from;
    let touch = false;
    const show = (at: Point) => {
      minute = Math.min(
        movedStart(minuteIn(at), press, move.from, timelineStart),
        1440 - move.length,
      );
      store.set({
        date,
        start: minute,
        end: minute + move.length,
        label: move.label(minute),
        lift: { key: move.key, title: move.title, color: MEAL_EDGE, touch },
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
        if (minute === move.from) return;
        if (ghost) store.drop = { key: move.key, rect: ghost.getBoundingClientRect() };
        move.save(minute);
      },
      onCancel: putBack,
      onHoldRelease: putBack,
    });
  };
}
