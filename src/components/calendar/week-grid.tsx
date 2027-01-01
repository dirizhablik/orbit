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
import type { Basic } from "@/modules/basics/domain";
import { countsTowardDay, minuteOfDay, type CalendarDay } from "@/modules/events/domain";
import type { DropTarget } from "@/components/tasks/use-list-drag";
import {
  InstantSchema,
  localDateAt,
  type LifeAreaId,
  type TimeZoneId,
} from "@/modules/shared/domain";
import { itemColor } from "./color";
import { BasicBlocks } from "./basic-blocks";
import { AddGhost, createDragStore, DragGhost, layoutWithGhosts, useGhosts } from "./drag-ghost";
import { DraftBlock, EventBlock, useBlockDrag } from "./event-block";
import { clockOfMinute, formatDayTitle, type TimeFormat } from "./format";
import { NowLine } from "./now-line";
import { useEmptyTime } from "./slot";
import { useFlip } from "./use-flip";
import { useDragGesture } from "./use-drag-gesture";

const PX_PER_MINUTE = 0.6;
const SCROLL_MARGIN = 40;

/** Seven day columns of timed blocks under shared hour labels, the now line in today's column. */
export function WeekGrid({
  days,
  openAt,
  zone,
  timeFormat,
  areaColors,
  areaNames,
  off,
  dropTarget,
  basics,
}: {
  days: readonly CalendarDay[];
  /** Each day's meals (useWeekBasics), in `days` order; omitted, none are drawn. */
  basics?: readonly (readonly Basic[])[];
  /** The minute a week without today opens at when it has no events (the earliest wake hour). */
  openAt: number;
  zone: TimeZoneId;
  timeFormat: TimeFormat;
  areaColors: ReadonlyMap<string, string>;
  areaNames: ReadonlyMap<string, string>;
  /** Areas switched off (offAreas): their events draw lighter. */
  off: ReadonlySet<LifeAreaId>;
  /** Filled in for drags from the view's task list. */
  dropTarget?: RefObject<DropTarget | null>;
}) {
  // The whole day is drawn, so any hour can be clicked; it opens scrolled to now or openAt.
  const start = 0;
  const allGhosts = useGhosts();
  const columns = days.map((day, i) => ({
    day,
    ...layoutWithGhosts(day, zone, allGhosts),
    basics: basics?.[i] ?? [],
  }));
  const hours = Array.from({ length: 24 - start / 60 }, (_, i) => start + i * 60);
  const height = (1440 - start) * PX_PER_MINUTE;
  const firstBlock = Math.min(...columns.flatMap(({ blocks }) => blocks.map((b) => b.startMinute)));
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
  const emptyTime = useEmptyTime(start, PX_PER_MINUTE, gesture, dragStore, timeFormat);
  const drag = useBlockDrag(start, PX_PER_MINUTE, gesture, dragStore, days, zone, timeFormat);
  const content = useRef<HTMLDivElement>(null);
  const shown = useMemo(() => [days, basics], [days, basics]);
  useFlip(content, dragStore.drop, shown, start * PX_PER_MINUTE, days[0]?.date);
  // After useFlip's effect: the drop's rect is for one commit only.
  useLayoutEffect(() => {
    dragStore.clearDrop();
  });
  const weekKey = days[0]?.date;
  const scrolledFor = useRef<string | null>(null);

  // On open: now near the top in the current week, else the earliest block. Read the clock once.
  // Once per week and zone: a block moved by a drop must not scroll the view away.
  useEffect(() => {
    const key = `${weekKey} ${zone}`;
    if (scrolledFor.current === key) return;
    scrolledFor.current = key;
    const nowMs = new Date().getTime();
    const today = days.find((d) => d.date === localDateAt(nowMs, zone))?.date;
    const target = today
      ? minuteOfDay(InstantSchema.parse(new Date(nowMs).toISOString()), today, zone)
      : Number.isFinite(firstBlock)
        ? firstBlock
        : openAt;
    if (scroller.current)
      scroller.current.scrollTop = Math.max(0, (target - start) * PX_PER_MINUTE - SCROLL_MARGIN);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run per week, not per render
  }, [weekKey, zone, firstBlock, openAt]);

  return (
    <div
      ref={scroller}
      tabIndex={0}
      aria-label="Week timeline"
      role="region"
      className="max-h-[calc(100dvh-17rem)] min-h-72 overflow-y-auto"
    >
      <div ref={content} className="grid grid-cols-[52px_repeat(7,minmax(0,1fr))] pt-2">
        <div className="relative" style={{ height }}>
          {hours.map((minute) => (
            <span
              key={minute}
              className="absolute left-2.5 -translate-y-1/2 text-[11px] text-muted-foreground"
              style={{ top: (minute - start) * PX_PER_MINUTE }}
            >
              {minute === start ? "" : clockOfMinute(minute, timeFormat)}
            </span>
          ))}
        </div>
        {columns.map(({ day, blocks, ghosts, basics: dayBasics }) => (
          <div
            key={day.date}
            role="group"
            aria-label={formatDayTitle(day.date)}
            className="relative border-l bg-[repeating-linear-gradient(to_bottom,var(--border)_0_1px,transparent_1px_36px)] select-none [-webkit-touch-callout:none]"
            style={{ height }}
            {...emptyTime(day.date)}
          >
            {/* 10px on the right keeps same-time blocks on neighbouring days apart. */}
            <div className="absolute inset-y-0 right-2.5 left-0.5">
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
                    compact
                  />
                );
              })}
              <BasicBlocks
                basics={dayBasics}
                date={day.date}
                start={start}
                pxPerMinute={PX_PER_MINUTE}
                zone={zone}
                timeFormat={timeFormat}
                gesture={gesture}
                dragStore={dragStore}
                timed={blocks}
                compact
              />
              <DraftBlock
                date={day.date}
                start={start}
                pxPerMinute={PX_PER_MINUTE}
                areaColors={areaColors}
                compact
              />
              {/* In the events' lanes, so a ghost sits beside the event it overlaps. */}
              <AddGhost
                ghosts={ghosts}
                timelineStart={start}
                pxPerMinute={PX_PER_MINUTE}
                timeFormat={timeFormat}
                areaColors={areaColors}
              />
            </div>
            <DragGhost
              store={dragStore}
              date={day.date}
              timelineStart={start}
              pxPerMinute={PX_PER_MINUTE}
              compact
            />
            <NowLine
              start={start}
              pxPerMinute={PX_PER_MINUTE}
              zone={zone}
              date={day.date}
              timeFormat={timeFormat}
              showLabel={false}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
