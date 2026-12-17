"use client";

import {
  type RefObject,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { countsTowardDay, layoutDay, minuteOfDay, type CalendarDay } from "@/modules/events/domain";
import type { DropTarget } from "@/components/tasks/use-list-drag";
import type { Basic } from "@/modules/basics/domain";
import { InstantSchema, type LifeAreaId, type TimeZoneId } from "@/modules/shared/domain";
import { BasicBlocks } from "./basic-blocks";
import { itemColor } from "./color";
import { AddGhost, createDragStore, DragGhost } from "./drag-ghost";
import { DraftBlock, EventBlock, useBlockDrag } from "./event-block";
import { clockOfMinute, type TimeFormat } from "./format";
import { NowLine } from "./now-line";
import { useEmptyTime } from "./slot";
import { useFlip } from "./use-flip";
import { useNow } from "./use-now";
import { useDragGesture } from "./use-drag-gesture";

const PX_PER_MINUTE = 1;
const SCROLL_MARGIN = 60;

/** One day's hours from `start` to midnight, with its timed blocks and the now line. */
export function DayTimeline({
  day,
  nextDay,
  start,
  isToday,
  zone,
  timeFormat,
  areaColors,
  areaNames,
  off,
  dropTarget,
  basics,
}: {
  day: CalendarDay;
  /** Searched for overlaps too, not shown. */
  nextDay?: CalendarDay;
  start: number;
  isToday: boolean;
  zone: TimeZoneId;
  timeFormat: TimeFormat;
  areaColors: ReadonlyMap<string, string>;
  areaNames: ReadonlyMap<string, string>;
  /** Areas switched off (offAreas): their events draw lighter. */
  off: ReadonlySet<LifeAreaId>;
  /** Filled in for drags from the view's task list. */
  dropTarget?: RefObject<DropTarget | null>;
  /** Meals and wind-down drawn; walks as the leave note on the block they lead to. */
  basics: readonly Basic[];
}) {
  const blocks = layoutDay(day, zone);
  const empty = day.allDay.length + day.timed.length + day.due.length === 0;
  const hours = Array.from({ length: 24 - start / 60 }, (_, i) => start + i * 60);
  const firstBlock = blocks[0]?.startMinute;
  const scroller = useRef<HTMLDivElement>(null);
  // One gesture per timeline, so only one drag runs at a time.
  const gesture = useDragGesture(scroller);
  const [dragStore] = useState(createDragStore);
  useImperativeHandle(dropTarget, () => ({
    gesture,
    store: dragStore,
    timelineStart: start,
    pxPerMinute: PX_PER_MINUTE,
  }));
  const scrolledFor = useRef<string | null>(null);
  const content = useRef<HTMLDivElement>(null);
  // Basics re-plan without the day changing (a meal moved or skipped): they glide too.
  const shown = useMemo(() => [day, basics], [day, basics]);
  useFlip(content, dragStore.drop, shown, start * PX_PER_MINUTE);
  // As the Now strip: a walk's note shows until the walk starts, by the live clock.
  const now = useNow();
  const leaves = new Map(
    basics.flatMap((b) =>
      b.kind === "walk" && b.before && Date.parse(b.start) > now ? [[b.before, b]] : [],
    ),
  );
  // A new first hour redraws everything lower or higher: scroll as much, so the view stays put.
  const shownStart = useRef(start);
  useLayoutEffect(() => {
    if (scroller.current)
      scroller.current.scrollTop += (shownStart.current - start) * PX_PER_MINUTE;
    shownStart.current = start;
  }, [start]);
  // After useFlip's effect: the drop's rect is for one commit only.
  useLayoutEffect(() => {
    dragStore.clearDrop();
  });
  const emptyTime = useEmptyTime(start, PX_PER_MINUTE, gesture, dragStore, timeFormat);
  const drag = useBlockDrag(
    start,
    PX_PER_MINUTE,
    gesture,
    dragStore,
    nextDay ? [day, nextDay] : [day],
    zone,
    timeFormat,
  );

  // On open: now near the top today, else the first block. The clock is read once, not every minute.
  // Once per date and zone: a block moved by a drop must not scroll the view away.
  useEffect(() => {
    const key = `${day.date} ${zone}`;
    if (scrolledFor.current === key) return;
    scrolledFor.current = key;
    const target = isToday
      ? minuteOfDay(InstantSchema.parse(new Date().toISOString()), day.date, zone)
      : firstBlock;
    if (scroller.current)
      scroller.current.scrollTop = Math.max(
        0,
        ((target ?? start) - start) * PX_PER_MINUTE - SCROLL_MARGIN,
      );
  }, [day.date, isToday, zone, firstBlock, start]);

  return (
    <section
      aria-label="Timeline"
      ref={scroller}
      // Focusable so keyboard users can scroll an empty day (no blocks to tab to).
      tabIndex={0}
      className="max-h-[calc(100dvh-15rem)] min-h-80 overflow-y-auto rounded-[10px] border bg-card lg:max-h-none lg:flex-1"
    >
      {empty && (
        <p className="pointer-events-none sticky top-3 z-[2] -mb-5 h-5 text-center text-sm text-muted-foreground">
          Nothing planned.
        </p>
      )}
      <div
        ref={content}
        className="relative my-3.5 mr-3.5 ml-16 select-none [-webkit-touch-callout:none]"
        style={{ height: `${(1440 - start) * PX_PER_MINUTE}px` }}
        {...emptyTime(day.date)}
      >
        {hours.map((minute) => (
          <div
            key={minute}
            className="absolute -right-3.5 -left-16 border-t"
            style={{ top: `${(minute - start) * PX_PER_MINUTE}px` }}
          >
            <span className="absolute -top-[9px] left-3 bg-card pr-1.5 text-xs text-muted-foreground">
              {clockOfMinute(minute, timeFormat)}
            </span>
          </div>
        ))}
        {blocks.map((block) => {
          const area = block.item.lifeAreaId;
          return (
            <EventBlock
              key={block.item.key}
              block={block}
              start={start}
              pxPerMinute={PX_PER_MINUTE}
              color={itemColor(block.item, areaColors)}
              areaName={(area && areaNames.get(area)) || null}
              timeFormat={timeFormat}
              zone={zone}
              day={day.date}
              drag={drag}
              dragStore={dragStore}
              counts={countsTowardDay(block.item, off)}
              leave={leaves.get(block.item.key)}
            />
          );
        })}
        <BasicBlocks
          basics={basics}
          date={day.date}
          start={start}
          pxPerMinute={PX_PER_MINUTE}
          zone={zone}
          timeFormat={timeFormat}
          gesture={gesture}
          dragStore={dragStore}
          timed={blocks}
        />
        <DraftBlock
          date={day.date}
          start={start}
          pxPerMinute={PX_PER_MINUTE}
          areaColors={areaColors}
        />
        <DragGhost
          store={dragStore}
          date={day.date}
          timelineStart={start}
          pxPerMinute={PX_PER_MINUTE}
        />
        <AddGhost
          date={day.date}
          timelineStart={start}
          pxPerMinute={PX_PER_MINUTE}
          timeFormat={timeFormat}
          areaColors={areaColors}
        />
        <NowLine
          start={start}
          pxPerMinute={PX_PER_MINUTE}
          zone={zone}
          date={day.date}
          timeFormat={timeFormat}
        />
      </div>
    </section>
  );
}
