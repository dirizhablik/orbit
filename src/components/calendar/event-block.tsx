"use client";

import {
  type CSSProperties,
  type PointerEvent,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from "react";
import {
  addDays,
  minuteOfDay,
  wallTimeToInstant,
  type CalendarDay,
  type PlacedBlock,
} from "@/modules/events/domain";
import type { Basic } from "@/modules/basics/domain";
import { localDateAt, type LocalDate, type TimeZoneId } from "@/modules/shared/domain";
import { cn } from "@/lib/utils";
import { useEditor } from "@/components/editor/editor-provider";
import { isMeetingLink } from "@/components/editor/draft";
import { leaveText } from "./basic-blocks";
import { NO_AREA_COLOR } from "./color";
import { dropText, firstOverlap } from "./drag-copy";
import {
  SNAP_MINUTES,
  minuteAtY,
  movedStart,
  movedTiming,
  resizedEnd,
  resizedTiming,
  type Timed,
} from "./drag-geometry";
import type { DragStore } from "./drag-ghost";
import { formatClock, type TimeFormat } from "./format";
import type { Point, useDragGesture } from "./use-drag-gesture";
const SHORT_MINUTES = 45;
/** Week blocks shorter than this (in px) put the time beside the title, on one line. */
const TWO_LINE_PX = 44;
/** The start time, in a muted shade of the block's color. */
const TIME = "text-[color-mix(in_srgb,var(--c)_60%,#333)]";
/** Blocks at least this tall (in px) show a Join link for their meeting. */
const JOIN_PX = 30;
/** A touch hold this close to a resizable block's bottom (at most a third of it) resizes it. */
const TOUCH_EDGE_PX = 12;
const LIFTED = "opacity-40";
const noSubscribe = () => () => {};

export type BlockDrag = (
  event: PointerEvent<HTMLElement>,
  block: PlacedBlock,
  mode: "move" | "resize",
) => void;

/**
 * A Classic tinted block (`event-tint`): its color at 22% with a 3px left edge, placed by minutes.
 * The button opens the editor; a tall enough block with a meeting link gets a Join link beside it.
 */
export function EventBlock({
  block,
  start,
  pxPerMinute,
  color,
  areaName,
  timeFormat,
  zone,
  day,
  drag,
  dragStore,
  leave,
  compact = false,
  counts = true,
}: {
  block: PlacedBlock;
  start: number;
  pxPerMinute: number;
  color: string;
  areaName: string | null;
  timeFormat: TimeFormat;
  zone: TimeZoneId;
  /** The column's date: a segment continued from further back than the day before can't move. */
  day: LocalDate;
  drag?: BlockDrag;
  /** The timeline's drag: this block dims while its lifted copy is in flight. */
  dragStore?: DragStore;
  /** The walk that leads here (Today): "Leave 8:45am, about 15 min" beside the title. */
  leave?: Extract<Basic, { kind: "walk" }>;
  /** Week columns: smaller type, time above the title. */
  compact?: boolean;
  /** False when every area it has is switched off: drawn lighter, same place and time. */
  counts?: boolean;
}) {
  const { select, previews } = useEditor();
  const { item } = block;
  // An open Ask answer moves or skips this event: it stays until applied, struck and faded.
  const leaving = previews.leaving.some((l) => l.key === item.key);
  const done = item.task?.done;
  const titleClass = [done && "text-muted-foreground", (done || leaving) && "line-through"];
  const check = done && (
    <span data-testid="done-check" aria-hidden className="mr-1">
      ✓
    </span>
  );
  // From the drag's state, not the DOM node: a block re-made mid-drag (new server days) stays dim.
  const lifted = useSyncExternalStore(
    dragStore?.subscribe ?? noSubscribe,
    () => dragStore?.get()?.lift?.key === item.key,
    () => false,
  );
  const timing = item.timing;
  // Only events the server has (a pending create has no ref yet).
  const draggable = drag && item.kind === "event" && item.ref !== null && timing.kind === "timed";
  const resizable =
    draggable && Date.parse(timing.end) <= Date.parse(wallTimeToInstant(addDays(day, 1), 0, zone));
  const startDate = draggable && localDateAt(Date.parse(timing.start), zone);
  // The morning of an overnight event (sleep) moves the whole event too.
  const movable = draggable && (startDate === day || (resizable && startDate === addDays(day, -1)));
  const times =
    timing.kind === "timed"
      ? `${formatClock(timing.start, zone, timeFormat)} to ${formatClock(timing.end, zone, timeFormat)}`
      : "";
  const minutes = block.endMinute - block.startMinute;
  const short = compact ? minutes * pxPerMinute < TWO_LINE_PX : minutes < SHORT_MINUTES;
  const startTime = times.split(" to ")[0];
  // Blocks sharing the column with others get 2px off their width, so neighbours never touch.
  const overlapping = block.left > 0 || block.width < 1;
  const height = Math.max(14, minutes * pxPerMinute - 2);
  const link = item.meetingLink?.trim() ?? "";
  const join = height >= JOIN_PX && isMeetingLink(link);
  const style = {
    "--c": color,
    top: `${(block.startMinute - start) * pxPerMinute}px`,
    height: `${height}px`,
    left: `${block.left * 100}%`,
    width: overlapping ? `calc(${block.width * 100}% - 2px)` : "100%",
  } as CSSProperties;
  // Stop the title before a block drawn over it (titleRoom < 1), so no text hides underneath.
  const room = block.titleRoom < 1 ? { maxWidth: `${block.titleRoom * 100}%` } : undefined;
  const leaveNote = leave && leaveText(leave, zone, timeFormat);

  // Only keyboard focus lifts a block over its neighbours: a press focuses it too, and a block
  // just dragged keeps that focus, which must not cover a block drawn inside it.
  return (
    <div
      data-flip-key={item.key}
      style={style}
      data-counts={counts ? undefined : "false"}
      data-preview={leaving ? "" : undefined}
      className={cn(
        "absolute z-[1] select-none [-webkit-touch-callout:none] has-[:focus-visible]:z-[2]",
        !counts && "opacity-60",
        lifted && LIFTED,
        leaving && "opacity-50",
      )}
    >
      <button
        type="button"
        data-event-block=""
        aria-label={[item.title, done && "done", times, areaName, leaveNote]
          .filter(Boolean)
          .join(", ")}
        onClick={(event) => select(item, event.currentTarget)}
        onPointerDown={(event) => {
          if (!drag) return;
          const { bottom, height } = event.currentTarget.getBoundingClientRect();
          const touchEdge =
            event.pointerType === "touch" &&
            event.clientY >= bottom - Math.min(TOUCH_EDGE_PX, height / 3);
          if (resizable && touchEdge) drag(event, block, "resize");
          else if (movable) drag(event, block, "move");
        }}
        className={cn(
          "relative flex size-full overflow-hidden rounded-md text-left leading-[1.3] event-tint hover:brightness-[.98]",
          compact ? "flex-col px-2 py-1 text-[12.5px]" : "gap-2.5 px-2.5 py-1.5 text-sm",
          short && "items-center py-0",
          join && (compact ? "pr-9" : "pr-12"),
          // Overlapping blocks get a card-colored outline so their edges stay apart.
          overlapping && "ring-[1.5px] ring-card",
        )}
      >
        {compact && short ? (
          <span className="w-full truncate" style={room}>
            <span className={cn("text-[11.5px]", TIME)}>{startTime}</span>{" "}
            <span className={cn("font-medium", ...titleClass)}>
              {check}
              {item.title}
            </span>
          </span>
        ) : compact ? (
          <>
            <span className={cn("text-[11.5px]", TIME)}>{startTime}</span>
            <span className={cn("truncate font-medium", ...titleClass)} style={room}>
              {check}
              {item.title}
            </span>
          </>
        ) : (
          <span className={cn("min-w-0", short && "truncate")} style={short ? room : undefined}>
            <span
              className={cn("font-medium", short ? "mr-2 inline" : "block", ...titleClass)}
              style={short ? undefined : room}
            >
              {check}
              {item.title}
            </span>
            <span className={cn("text-[12.5px]", TIME)}>{times}</span>
          </span>
        )}
        {leaveNote && (
          <span
            className={cn(
              "ml-auto flex-none text-xs whitespace-nowrap text-muted-foreground tabular-nums",
              leave.tight && "font-semibold text-destructive",
            )}
          >
            {leaveNote}
          </span>
        )}
        {resizable && (
          <span
            data-resize-handle=""
            aria-hidden
            className="absolute inset-x-0 bottom-0 h-2 cursor-ns-resize"
            onPointerDown={(event) => {
              event.stopPropagation();
              drag(event, block, "resize");
            }}
          />
        )}
      </button>
      {join && (
        <a
          href={link}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Join ${item.title}`}
          className="absolute top-1 right-1 rounded bg-card/85 px-1.5 text-[11.5px] leading-[18px] font-semibold hover:bg-card"
        >
          Join
        </a>
      )}
    </div>
  );
}

/**
 * Moves (mouse drag, or touch hold and drag) or resizes a block. The original dims in place while
 * the ghost shows it lifted with its new times; the drop saves what the ghost last showed, with
 * Undo. Week moves follow the pointer to another day's column.
 */
export function useBlockDrag(
  timelineStart: number,
  pxPerMinute: number,
  gesture: ReturnType<typeof useDragGesture>,
  store: DragStore,
  days: readonly CalendarDay[],
  zone: TimeZoneId,
  timeFormat: TimeFormat,
): BlockDrag {
  const { closeForDrag, reschedule } = useEditor();
  // The days of the latest render: server days that arrive mid-drag can bring a new ref.
  const latest = useRef(days);
  useLayoutEffect(() => {
    latest.current = days;
  });
  return (event, block, mode) => {
    const { item } = block;
    if (item.timing.kind !== "timed") return;
    const timing: Timed = item.timing;
    const node = event.currentTarget.closest<HTMLElement>("[data-flip-key]");
    const from = event.currentTarget.closest<HTMLElement>("[data-day]");
    if (!node || !from) return;
    // Rects are read on every call, so scrolling and auto-scroll keep the minute right.
    const minuteIn = (column: HTMLElement, at: Point) =>
      minuteAtY(at.clientY - column.getBoundingClientRect().top, timelineStart, pxPerMinute);
    const press = minuteIn(from, event);
    // The start in minutes from the pressed column's midnight: below 0 when it began the day before.
    const fromDay = from.dataset.day as LocalDate;
    const yesterday = localDateAt(Date.parse(timing.start), zone) !== fromDay;
    const startRel = yesterday
      ? minuteOfDay(timing.start, addDays(fromDay, -1), zone) - 1440
      : block.startMinute;
    // The earliest start: the timeline's top, or for one begun yesterday, where 15 minutes still show.
    const earliest = yesterday
      ? Math.min(startRel, timelineStart + SNAP_MINUTES - (block.endMinute - startRel))
      : timelineStart;
    const minutes = (Date.parse(timing.end) - Date.parse(timing.start)) / 60_000;
    let column = from;
    let next = timing;
    const color = node.style.getPropertyValue("--c");
    let touch = false;

    const show = (at: Point) => {
      const date = column.dataset.day as LocalDate;
      let start = block.startMinute;
      let end: number;
      if (mode === "resize") {
        end = resizedEnd(minuteIn(column, at), press, block.endMinute, block.startMinute);
        next = resizedTiming(timing, date, end, zone);
      } else {
        // Another column of this timeline under the pointer (Week); else the last one.
        const hit = document
          .elementFromPoint?.(at.clientX, at.clientY)
          ?.closest<HTMLElement>("[data-day]");
        if (hit && days.some((d) => d.date === hit.dataset.day)) column = hit;
        const rel = movedStart(minuteIn(column, at), press, startRel, earliest);
        const back = rel < 0 ? 1 : 0; // starts the day before this column
        start = Math.max(rel, timelineStart);
        end = Math.min(1440, rel + minutes);
        next = movedTiming(
          timing,
          addDays(column.dataset.day as LocalDate, -back),
          rel + back * 1440,
          zone,
        );
      }
      const label = `${formatClock(next.start, zone, timeFormat)} to ${formatClock(next.end, zone, timeFormat)}`;
      store.set({
        date: column.dataset.day as LocalDate,
        start,
        end,
        label,
        lift: { key: item.key, title: item.title, color, touch },
      });
    };
    const putBack = () => store.set(null);

    gesture.begin(event, {
      onStart(at, pointerType) {
        touch = pointerType === "touch";
        if (!closeForDrag()) return false;
        return show(at);
      },
      onMove: show,
      // The timing the ghost last showed, not one re-read from the release point.
      onDrop() {
        const ghost = document.querySelector("[data-drag-ghost]");
        const dropped = ghost ? { key: item.key, rect: ghost.getBoundingClientRect() } : null;
        putBack();
        if (
          Date.parse(next.start) === Date.parse(timing.start) &&
          Date.parse(next.end) === Date.parse(timing.end)
        )
          return;
        const newDay = localDateAt(Date.parse(next.start), zone) as LocalDate;
        const drop = {
          kind: mode,
          title: item.title,
          timing: next,
          newDay: newDay === localDateAt(Date.parse(timing.start), zone) ? null : newDay,
          // Every loaded day: a timing past midnight may overlap the next day's events.
          overlap: firstOverlap(item.key, next, latest.current),
        };
        store.drop = dropped; // read by the next commit only (useFlip), then cleared
        const now = latest.current.flatMap((d) => d.timed).find((i) => i.key === item.key);
        reschedule(now ?? item, next, (scope) => dropText(drop, zone, timeFormat, scope));
      },
      onCancel: putBack,
      onHoldRelease: putBack,
    });
  };
}

/** The new event being made on this day, at its draft's time: the card sits beside it. */
export function DraftBlock({
  date,
  start,
  pxPerMinute,
  areaColors,
  compact = false,
}: {
  date: string;
  start: number;
  pxPerMinute: number;
  areaColors: ReadonlyMap<string, string>;
  compact?: boolean;
}) {
  const { open, draft } = useEditor();
  if (!open?.isNew || !draft || draft.allDay || draft.startDate !== date) return null;
  const end = draft.endDate === draft.startDate ? draft.endMinute : 1440;
  const style = {
    "--c": (draft.lifeAreaId && areaColors.get(draft.lifeAreaId)) || NO_AREA_COLOR,
    top: `${(draft.startMinute - start) * pxPerMinute}px`,
    height: `${Math.max(14, (end - draft.startMinute) * pxPerMinute - 2)}px`,
  } as CSSProperties;
  return (
    <div
      data-draft-block=""
      style={style}
      className={cn(
        "absolute inset-x-0 z-[3] truncate rounded-md font-medium event-tint shadow-md",
        compact ? "px-2 py-1 text-[12.5px]" : "px-2.5 py-1.5 text-sm",
      )}
    >
      {draft.title || "(No title)"}
    </div>
  );
}
