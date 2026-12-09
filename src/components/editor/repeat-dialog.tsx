"use client";

import { useId, useRef, useState, type RefObject } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import {
  DAY_NAMES,
  ORDINALS,
  WEEKDAYS,
  firstRuleDate,
  repeatPresets,
  type RepeatRule,
  type RuleEnd,
  type Weekday,
} from "@/modules/events/domain";
import { LocalDateSchema, type LocalDate } from "@/modules/shared/domain";

const INPUT =
  "h-8 min-w-0 rounded-md border bg-card px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 aria-invalid:border-destructive";
const UNITS = { daily: "day", weekly: "week", monthly: "month", yearly: "year" } as const;
type Freq = RepeatRule["freq"];
type MonthlyOn = Extract<RepeatRule, { freq: "monthly" }>["on"];

/** A whole number from 1 to `max` typed into `text`, or null. */
function wholeUpTo(text: string, max: number): number | null {
  const n = /^\d+$/.test(text) ? Number(text) : 0;
  return n >= 1 && n <= max ? n : null;
}

/** Google's "Custom recurrence" dialog: builds any rule the domain supports. Open while `open`. */
export function RepeatDialog({
  open,
  start,
  rule,
  weekStart,
  onDone,
  onCancel,
}: {
  open: boolean;
  start: LocalDate;
  rule: RepeatRule | null;
  weekStart: Weekday;
  onDone: (rule: RepeatRule) => void;
  onCancel: () => void;
}) {
  const first = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  return (
    // Escape, Cancel and a click outside cancel. Radix marks that Escape handled, so the card stays.
    <Dialog open={open} onOpenChange={(next) => next || onCancel()}>
      <DialogContent
        aria-describedby={undefined}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          opener.current = document.activeElement as HTMLElement | null;
          first.current?.focus();
        }}
        // No Radix trigger to go back to: focus returns to what opened it (the Repeats select).
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          opener.current?.focus();
        }}
      >
        <DialogTitle>Custom recurrence</DialogTitle>
        <RepeatForm first={first} start={start} rule={rule} weekStart={weekStart} onDone={onDone} />
      </DialogContent>
    </Dialog>
  );
}

/** The dialog's fields; mounted on each open, so they start from the current rule. */
function RepeatForm({
  first,
  start,
  rule,
  weekStart,
  onDone,
}: {
  first: RefObject<HTMLInputElement | null>;
  start: LocalDate;
  rule: RepeatRule | null;
  weekStart: Weekday;
  onDone: (rule: RepeatRule) => void;
}) {
  const id = useId();
  const dow = WEEKDAYS[(new Date(start).getUTCDay() + 6) % 7]!;
  const monthly: { label: string; on: MonthlyOn }[] = repeatPresets(start, weekStart)
    .sort((a, b) => Number(b.id === "monthly-day") - Number(a.id === "monthly-day"))
    .flatMap((p) => (p.rule?.freq === "monthly" ? [{ label: p.label, on: p.rule.on }] : []));
  const ownOn = rule?.freq === "monthly" ? rule.on : null;
  // A start moved off its monthly weekday still offers the rule's own, so Done unchanged keeps it.
  if (
    ownOn?.kind === "weekday" &&
    !monthly.some((m) => JSON.stringify(m.on) === JSON.stringify(ownOn))
  )
    monthly.push({
      label: `Monthly on the ${ORDINALS[ownOn.nth]} ${DAY_NAMES[ownOn.day]}`,
      on: ownOn,
    });

  const [every, setEvery] = useState(String(rule?.interval ?? 1));
  const [freq, setFreq] = useState<Freq>(rule?.freq ?? "weekly");
  const [days, setDays] = useState<Weekday[]>(rule?.freq === "weekly" ? rule.days : [dow]);
  const [onIndex, setOnIndex] = useState(() =>
    Math.max(
      0,
      monthly.findIndex((m) => JSON.stringify(m.on) === JSON.stringify(ownOn)),
    ),
  );
  const [endKind, setEndKind] = useState<RuleEnd["kind"]>(rule?.end.kind ?? "never");
  // null until a date is picked: the field then shows the rule's first date.
  const [until, setUntil] = useState<string | null>(
    (rule?.end.kind === "until" && LocalDateSchema.safeParse(rule.end.until).data) || null,
  );
  const [count, setCount] = useState(String(rule?.end.kind === "count" ? rule.end.count : 13));

  const interval = wholeUpTo(every, 999);
  const times = wholeUpTo(count, 5000);
  const never = { kind: "never" } as const;
  const pattern: RepeatRule | null = !interval
    ? null
    : freq === "weekly"
      ? days.length === 0
        ? null
        : {
            freq,
            interval,
            days: WEEKDAYS.filter((d) => days.includes(d)),
            weekStart: rule?.freq === "weekly" ? rule.weekStart : weekStart,
            end: never,
          }
      : freq === "monthly"
        ? { freq, interval, on: monthly[onIndex]!.on, end: never }
        : { freq, interval, end: never };
  // The end is checked against the first date the rule really makes: Mon/Wed from a Tuesday starts Wednesday.
  const firstDate = (pattern && firstRuleDate(pattern, start, start)) ?? start;
  const untilText = until ?? firstDate;
  const untilDate = LocalDateSchema.safeParse(untilText).data;
  const end: RuleEnd =
    endKind === "until" && untilDate
      ? { kind: "until", until: untilDate }
      : endKind === "count" && times
        ? { kind: "count", count: times }
        : never;
  // `end` last, in the schema's key order, so a rule compared as JSON reads the same as a stored one.
  const built: RepeatRule | null = pattern && { ...pattern, end };
  const errors = {
    interval: interval === null,
    days: freq === "weekly" && days.length === 0,
    until: endKind === "until" && !(untilDate && untilDate >= firstDate),
    count: endKind === "count" && times === null,
  };
  const ids = {
    every: `${id}every`,
    everyError: `${id}every-error`,
    repeatOn: `${id}repeat-on`,
    daysError: `${id}days-error`,
    untilError: `${id}until-error`,
    countError: `${id}count-error`,
  };
  const invalid = (bad: boolean, errorId: string) => ({
    "aria-invalid": bad || undefined,
    "aria-describedby": bad ? errorId : undefined,
  });
  const plural = (interval ?? 0) > 1;

  return (
    <div className="mt-4 flex flex-col gap-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={ids.every}>Repeat every</label>
        <input
          ref={first}
          id={ids.every}
          type="number"
          min={1}
          max={999}
          value={every}
          onChange={(e) => setEvery(e.target.value)}
          className={`${INPUT} w-16`}
          {...invalid(errors.interval, ids.everyError)}
        />
        <select
          aria-label="Unit"
          value={freq}
          onChange={(e) => setFreq(e.target.value as Freq)}
          className={INPUT}
        >
          {(Object.keys(UNITS) as Freq[]).map((f) => (
            <option key={f} value={f}>
              {UNITS[f]}
              {plural ? "s" : ""}
            </option>
          ))}
        </select>
        {errors.interval && (
          <FieldError id={ids.everyError}>Enter a number from 1 to 999.</FieldError>
        )}
      </div>

      {freq === "weekly" && (
        <div className="flex flex-col gap-2">
          <span id={ids.repeatOn}>Repeat on</span>
          <div
            role="group"
            aria-labelledby={ids.repeatOn}
            aria-describedby={errors.days ? ids.daysError : undefined}
            className="flex gap-1.5"
          >
            {WEEKDAYS.map((d) => (
              <button
                key={d}
                type="button"
                aria-label={DAY_NAMES[d]}
                aria-pressed={days.includes(d)}
                onClick={() =>
                  setDays(days.includes(d) ? days.filter((x) => x !== d) : [...days, d])
                }
                className="size-8 rounded-full bg-muted text-[13px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-foreground aria-pressed:text-background"
              >
                {DAY_NAMES[d][0]}
              </button>
            ))}
          </div>
          {errors.days && <FieldError id={ids.daysError}>Pick at least one day.</FieldError>}
        </div>
      )}

      {freq === "monthly" && (
        <select
          aria-label="Monthly on"
          value={onIndex}
          onChange={(e) => setOnIndex(Number(e.target.value))}
          className={`${INPUT} self-start`}
        >
          {monthly.map((m, i) => (
            <option key={m.label} value={i}>
              {m.label}
            </option>
          ))}
        </select>
      )}

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2">Ends</legend>
        <label className="flex items-center gap-2">
          <input
            type="radio"
            name={`${id}end`}
            checked={endKind === "never"}
            onChange={() => setEndKind("never")}
          />
          Never
        </label>
        <div className="flex items-center gap-2">
          <label className="flex w-16 items-center gap-2">
            <input
              type="radio"
              name={`${id}end`}
              checked={endKind === "until"}
              onChange={() => setEndKind("until")}
            />
            On
          </label>
          <input
            type="date"
            aria-label="End date"
            disabled={endKind !== "until"}
            value={untilText}
            onChange={(e) => setUntil(e.target.value)}
            className={INPUT}
            {...invalid(errors.until, ids.untilError)}
          />
        </div>
        {errors.until && (
          <FieldError id={ids.untilError}>Must end on or after the start.</FieldError>
        )}
        <div className="flex items-center gap-2">
          <label className="flex w-16 items-center gap-2">
            <input
              type="radio"
              name={`${id}end`}
              checked={endKind === "count"}
              onChange={() => setEndKind("count")}
            />
            After
          </label>
          <input
            type="number"
            aria-label="Occurrences"
            min={1}
            max={5000}
            disabled={endKind !== "count"}
            value={count}
            onChange={(e) => setCount(e.target.value)}
            className={`${INPUT} w-20`}
            {...invalid(errors.count, ids.countError)}
          />
          <span className={endKind === "count" ? undefined : "opacity-50"}>occurrences</span>
        </div>
        {errors.count && (
          <FieldError id={ids.countError}>Enter a number from 1 to 5000.</FieldError>
        )}
      </fieldset>

      <div className="mt-1 flex justify-end gap-2">
        <DialogClose>Cancel</DialogClose>
        <Button
          disabled={Object.values(errors).some(Boolean) || !built}
          onClick={() => built && onDone(built)}
        >
          Done
        </Button>
      </div>
    </div>
  );
}

function FieldError({ id, children }: { id: string; children: string }) {
  return (
    <p id={id} className="w-full text-[13px] text-destructive">
      {children}
    </p>
  );
}
