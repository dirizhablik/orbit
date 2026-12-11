"use client";

import { useRef, useState } from "react";
import {
  answerRoutineSuggestionAction,
  saveRoutineAction,
} from "@/app/(app)/settings/routine-action";
import type { Routine, RoutineSuggestion } from "@/modules/basics/domain";
import { clockOfMinute, type TimeFormat } from "@/modules/shared/domain/time-text";

const hhmm = (m: number) =>
  `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const toMinute = (v: string) => {
  const [h, m] = v.split(":").map(Number);
  return h! * 60 + m!;
};

function Row({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-5 border-t px-4 py-3 first:border-t-0">
      <span className="text-sm">
        {label}
        {hint && <small className="block text-xs text-muted-foreground">{hint}</small>}
      </span>
      {children}
    </div>
  );
}

const timeInput =
  "h-8 rounded-md border bg-card px-2.5 text-sm tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function RoutineForm({
  routine,
  suggestions = [],
  timeFormat = "12h",
}: {
  routine: Routine;
  /** "Orbit noticed": meals the student keeps moving to about the same time. */
  suggestions?: readonly RoutineSuggestion[];
  timeFormat?: TimeFormat;
}) {
  const [value, setValue] = useState(routine);
  const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set());
  const [notice, setNotice] = useState("");
  // The last routine the server took, and the newest save: only its answer sets the fields.
  const saved = useRef(routine);
  const latest = useRef(0);

  async function change(next: Routine) {
    setValue(next);
    const id = ++latest.current;
    const result = await saveRoutineAction(next);
    if (result.ok) saved.current = next;
    if (id !== latest.current) return;
    if (!result.ok) setValue(saved.current); // a failed save leaves nothing unsaved on screen
    setNotice(result.ok ? "Saved" : "Check your entries and try again.");
  }

  async function answer(s: RoutineSuggestion, accept: boolean) {
    const result = await answerRoutineSuggestionAction({
      meal: s.meal,
      minute: s.minute,
      accept,
    });
    if (!result.ok) return setNotice("Check your entries and try again.");
    setAnswered((prev) => new Set(prev).add(s.id));
    if (accept) {
      const next = { ...saved.current, meals: { ...saved.current.meals, [s.meal]: s.minute } };
      saved.current = next;
      setValue((v) => ({ ...v, meals: { ...v.meals, [s.meal]: s.minute } }));
      setNotice("Saved");
    }
  }
  const noticed = suggestions.filter((s) => !answered.has(s.id));

  const time = (label: string, minute: number, set: (m: number) => Routine) => (
    <input
      type="time"
      step={900}
      aria-label={label}
      value={hhmm(minute)}
      onChange={(e) => e.target.value && void change(set(toMinute(e.target.value)))}
      className={timeInput}
    />
  );
  const meal = (key: keyof Routine["meals"], label: string) => (
    <Row label={label}>
      {time(label, value.meals[key], (m) => ({ ...value, meals: { ...value.meals, [key]: m } }))}
    </Row>
  );

  return (
    <div>
      <h2 className="mb-1 text-xl font-semibold tracking-tight">Routine</h2>
      <p className="mb-4 text-sm text-muted-foreground">
        Orbit plans meals, walks and sleep around your calendar from these. Change anything and the
        rest of the week re-plans.
      </p>
      {noticed.length > 0 && (
        <>
          <h3 className="mb-2 text-sm font-medium">Orbit noticed</h3>
          <div className="mb-4 rounded-xl border bg-card">
            {noticed.map((s) => (
              <Row
                key={s.id}
                label={`You eat ${s.meal} around ${clockOfMinute(s.minute, timeFormat)}. Make that your usual?`}
              >
                <span className="flex gap-2">
                  <button
                    type="button"
                    className="rounded-md border border-foreground bg-foreground px-2.5 py-1 text-[13px] font-medium text-background"
                    onClick={() => void answer(s, true)}
                  >
                    Make it usual
                  </button>
                  <button
                    type="button"
                    className="text-sm font-medium underline underline-offset-3"
                    onClick={() => void answer(s, false)}
                  >
                    Not now
                  </button>
                </span>
              </Row>
            ))}
          </div>
        </>
      )}
      <h3 className="mb-2 text-sm font-medium">Meals</h3>
      <div className="mb-4 rounded-xl border bg-card">
        {meal("breakfast", "Breakfast")}
        {meal("lunch", "Lunch")}
        {meal("dinner", "Dinner")}
        <Row label="Protect meals" hint="Orbit tells you when a plan would push a meal out.">
          <input
            type="checkbox"
            role="switch"
            aria-label="Protect meals"
            checked={value.protectMeals}
            onChange={(e) => void change({ ...value, protectMeals: e.target.checked })}
            className="size-4"
          />
        </Row>
      </div>
      <h3 className="mb-2 text-sm font-medium">Sleep and energy</h3>
      <div className="mb-4 rounded-xl border bg-card">
        <Row label="In bed by" hint="Orbit keeps the hour before free to wind down.">
          {time("In bed by", value.bed, (m) => ({ ...value, bed: m }))}
        </Row>
        <Row label="Up at" hint="Orbit won't plan breakfast earlier.">
          {time("Up at", value.up, (m) => ({ ...value, up: m }))}
        </Row>
        <Row label="No heavy work after" hint="Orbit won't plan studying or calls later than this.">
          {time("No heavy work after", value.heavyAfter, (m) => ({ ...value, heavyAfter: m }))}
        </Row>
      </div>
      <p role="status" className="text-sm text-muted-foreground">
        {notice}
      </p>
    </div>
  );
}
