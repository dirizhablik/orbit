"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { fromText } from "@/components/calendar/event-panel";
import {
  LINK_MAX,
  LOCATION_MAX,
  NOTES_MAX,
  TITLE_MAX,
  describeRule,
  presetOf,
  repeatPresets,
} from "@/modules/events/domain";
import { LocalDateSchema, type LifeAreaId } from "@/modules/shared/domain";
import { answerNames } from "./area-answer";
import { invalidFields, isMeetingLink, timingOf, withStart } from "./draft";
import { useEditor } from "./editor-provider";
import { RepeatDialog } from "./repeat-dialog";

const INPUT =
  "h-8 min-w-0 rounded-md border bg-card px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring aria-invalid:border-destructive";
const LABEL = "text-[13px] text-muted-foreground";

const clock = (minute: number) =>
  `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
/** "HH:MM" from a time input as minutes, or null while it is cleared. */
function minuteOf(value: string): number | null {
  const match = /^(\d{2}):(\d{2})/.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}
const dateOf = (value: string) => LocalDateSchema.safeParse(value).data ?? null;

function FieldError({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p id={id} className="col-start-2 -mt-1 text-[13px] text-destructive">
      {children}
    </p>
  );
}

/** Every field of the open event, edited in place; the card and the side panel share it. */
export function EventForm({ variant }: { variant: "card" | "panel" }) {
  const editor = useEditor();
  const { open, draft, change, showDetails, remove, taskOp, close, zone, areas, weekStart } =
    editor;
  const id = useId();
  const [customOpen, setCustomOpen] = useState(false);
  // Custom… reached with the arrow keys waits for Enter or Space; the select shows it meanwhile.
  const [customPending, setCustomPending] = useState(false);
  const stepping = useRef(false);
  const areaField = useRef<HTMLSelectElement>(null);
  if (!open || !draft) return null;
  const { item, isNew } = open;
  const invalid = invalidFields(draft, zone);
  const link = draft.meetingLink.trim();
  const from = variant === "panel" ? fromText(item.origin) : null;
  const areaOptions = areas.filter((a) => a.archivedAt === null || a.id === draft.lifeAreaId);
  const alsoOptions = areas.filter(
    (a) => a.id !== draft.lifeAreaId && (a.archivedAt === null || a.id === draft.alsoLifeAreaId),
  );
  // Only active areas can be an answer.
  const activeName = (areaId: LifeAreaId | null) =>
    areas.find((a) => a.id === areaId && a.archivedAt === null)?.name;
  // Orbit's unsure guess, asked once the event is saved; a confident or user-set one isn't.
  const guessed =
    !isNew && item.ref && item.areaGuess === "unsure" && activeName(item.lifeAreaId)
      ? {
          lifeAreaId: item.lifeAreaId,
          alsoLifeAreaId: activeName(item.alsoLifeAreaId) ? item.alsoLifeAreaId : null,
        }
      : null;
  const guess = guessed && answerNames(areas, [guessed.lifeAreaId, guessed.alsoLifeAreaId]);
  const ids = {
    title: `${id}title`,
    starts: `${id}starts`,
    ends: `${id}ends`,
    endError: `${id}end-error`,
    area: `${id}area`,
    also: `${id}also`,
    repeats: `${id}repeats`,
    location: `${id}location`,
    locationError: `${id}location-error`,
    link: `${id}link`,
    linkError: `${id}link-error`,
    notes: `${id}notes`,
    notesError: `${id}notes-error`,
  };
  const presets = repeatPresets(draft.startDate, weekStart);
  const preset = presetOf(draft.rule, draft.startDate);
  const t = timingOf(draft, zone);
  // The draft's custom rule; once a preset replaces it, the event's own custom rule stays pickable.
  const customRule =
    draft.rule && preset === "custom"
      ? draft.rule
      : item.rule && presetOf(item.rule, draft.startDate) === "custom"
        ? item.rule
        : null;
  const customText =
    customRule && describeRule(customRule, t.kind === "timed" ? { ...t, timeZone: zone } : t, zone);
  const endProps = {
    "aria-invalid": invalid.end || undefined,
    "aria-describedby": invalid.end ? ids.endError : undefined,
  };

  return (
    <div className="flex flex-col gap-3">
      <label htmlFor={ids.title} className="sr-only">
        Title
      </label>
      <input
        id={ids.title}
        value={draft.title}
        placeholder="Add title"
        maxLength={TITLE_MAX}
        autoFocus={isNew}
        onChange={(e) => change({ title: e.target.value })}
        // Enter is done, as Escape is: closing saves. Not while an input method is composing.
        onKeyDown={(e) => {
          // preventDefault: focus goes back to the block, and this Enter would click it open again.
          if (e.key === "Enter" && !e.nativeEvent.isComposing) {
            e.preventDefault();
            close();
          }
        }}
        className="-mx-1 rounded-md px-1 py-0.5 text-[19px] font-semibold tracking-[-0.01em] outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
      />

      {/* A task's block is timed: all-day would leave the task with no block. */}
      {!item.task && (
        <div className="flex items-center text-sm">
          <label className="flex items-center gap-2.5">
            <input
              type="checkbox"
              role="switch"
              checked={draft.allDay}
              onChange={(e) => change({ allDay: e.target.checked })}
              className="relative h-5 w-9 flex-none cursor-pointer appearance-none rounded-full bg-border transition-colors outline-none after:absolute after:top-0.5 after:left-0.5 after:size-4 after:rounded-full after:bg-white after:shadow-sm after:transition-transform checked:bg-foreground checked:after:translate-x-4 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            />
            All day
          </label>
        </div>
      )}

      <div className="grid grid-cols-[76px_minmax(0,1fr)] items-center gap-x-3 gap-y-2">
        <label htmlFor={ids.starts} className={LABEL}>
          Starts
        </label>
        <div className="flex gap-1.5">
          <input
            id={ids.starts}
            type="date"
            required
            value={draft.startDate}
            onChange={(e) => {
              const date = dateOf(e.target.value);
              if (date) change(withStart(draft, date, draft.startMinute, zone));
            }}
            className={cn(INPUT, "flex-1")}
          />
          {!draft.allDay && (
            <input
              type="time"
              aria-label="Start time"
              required
              value={clock(draft.startMinute)}
              onChange={(e) => {
                const minute = minuteOf(e.target.value);
                if (minute !== null) change(withStart(draft, draft.startDate, minute, zone));
              }}
              className={INPUT}
            />
          )}
        </div>

        <label htmlFor={ids.ends} className={LABEL}>
          Ends
        </label>
        <div className="flex gap-1.5">
          <input
            id={ids.ends}
            type="date"
            required
            value={draft.endDate}
            onChange={(e) => {
              const date = dateOf(e.target.value);
              if (date) change({ endDate: date });
            }}
            className={cn(INPUT, "flex-1")}
            {...endProps}
          />
          {!draft.allDay && (
            <input
              type="time"
              aria-label="End time"
              required
              value={clock(draft.endMinute)}
              onChange={(e) => {
                const minute = minuteOf(e.target.value);
                if (minute !== null) change({ endMinute: minute });
              }}
              className={INPUT}
              {...endProps}
            />
          )}
        </div>
        {invalid.end && <FieldError id={ids.endError}>Must end after it starts.</FieldError>}

        {item.task ? null : item.repeat && !item.rule ? (
          // The series isn't loaded: its rule can't be shown, so it can't be changed here.
          <>
            <span className={LABEL}>Repeats</span>
            <span className="text-sm">{item.repeat}</span>
          </>
        ) : (
          <>
            <label htmlFor={ids.repeats} className={LABEL}>
              Repeats
            </label>
            <select
              id={ids.repeats}
              value={
                customPending
                  ? "custom"
                  : customRule && customRule === draft.rule
                    ? "custom-current"
                    : preset
              }
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  if (!customPending) return;
                  e.preventDefault(); // Space would open the native list
                  setCustomPending(false);
                  setCustomOpen(true);
                  return;
                }
                // A closed select's arrow and letter keys change it within this keydown; a pick
                // from its open list comes later, after the timer.
                stepping.current = true;
                setTimeout(() => (stepping.current = false));
              }}
              onBlur={() => setCustomPending(false)}
              onChange={(e) => {
                const value = e.target.value;
                setCustomPending(value === "custom" && stepping.current);
                if (value === "custom") {
                  if (!stepping.current) setCustomOpen(true);
                  return;
                }
                if (value === "custom-current") return change({ rule: customRule });
                const picked = presets.find((p) => p.id === value);
                if (picked) change({ rule: picked.rule });
              }}
              className={INPUT}
            >
              {presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
              {customText && <option value="custom-current">{customText}</option>}
              <option value="custom">Custom…</option>
            </select>
            <RepeatDialog
              open={customOpen}
              start={draft.startDate}
              rule={draft.rule}
              weekStart={weekStart}
              onDone={(rule) => {
                setCustomOpen(false);
                change({ rule });
              }}
              onCancel={() => setCustomOpen(false)}
            />
          </>
        )}

        {guessed && (
          <div className="col-span-2 flex flex-wrap items-center gap-1.5 rounded-md bg-muted px-2.5 py-1.5 text-sm">
            <span className="mr-auto">Orbit isn&apos;t sure.</span>
            <button
              type="button"
              onClick={() => editor.answerArea(guessed)}
              className="rounded-md bg-card px-2 py-0.5 font-medium hover:bg-background"
            >
              {guess}?
            </button>
            <button
              type="button"
              onClick={() => areaField.current?.focus()}
              className="rounded-md px-2 py-0.5 font-medium hover:bg-card"
            >
              Other
            </button>
            <button
              type="button"
              aria-label={`Leave ${item.title} unsorted`}
              onClick={() => editor.answerArea({ lifeAreaId: null, alsoLifeAreaId: null })}
              className="rounded-md p-1 text-muted-foreground hover:bg-card"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        <label htmlFor={ids.area} className={LABEL}>
          Area
        </label>
        <select
          id={ids.area}
          ref={areaField}
          value={draft.lifeAreaId ?? ""}
          onChange={(e) => {
            const lifeAreaId = (e.target.value || null) as LifeAreaId | null;
            // An also area needs a primary and can't be it.
            const keep = lifeAreaId !== null && lifeAreaId !== draft.alsoLifeAreaId;
            change({ lifeAreaId, alsoLifeAreaId: keep ? draft.alsoLifeAreaId : null });
          }}
          className={INPUT}
        >
          <option value="">No area</option>
          {areaOptions.map((area) => (
            <option key={area.id} value={area.id}>
              {area.name}
            </option>
          ))}
        </select>

        {draft.lifeAreaId !== null && (
          <>
            <label htmlFor={ids.also} className={LABEL}>
              Also counts for
            </label>
            <select
              id={ids.also}
              value={draft.alsoLifeAreaId ?? ""}
              onChange={(e) =>
                change({ alsoLifeAreaId: (e.target.value || null) as LifeAreaId | null })
              }
              className={INPUT}
            >
              <option value="">Nothing else</option>
              {alsoOptions.map((area) => (
                <option key={area.id} value={area.id}>
                  {area.name}
                </option>
              ))}
            </select>
          </>
        )}

        <label htmlFor={ids.location} className={LABEL}>
          Location
        </label>
        <input
          id={ids.location}
          value={draft.location}
          maxLength={LOCATION_MAX}
          aria-invalid={invalid.location || undefined}
          aria-describedby={invalid.location ? ids.locationError : undefined}
          onChange={(e) => change({ location: e.target.value })}
          className={INPUT}
        />
        {invalid.location && (
          <FieldError id={ids.locationError}>
            Location can be up to {LOCATION_MAX.toLocaleString("en-US")} characters.
          </FieldError>
        )}

        <label htmlFor={ids.link} className={LABEL}>
          Meeting link
        </label>
        <div className="flex items-center gap-1.5">
          <input
            id={ids.link}
            type="url"
            inputMode="url"
            value={draft.meetingLink}
            maxLength={LINK_MAX}
            aria-invalid={invalid.meetingLink || undefined}
            aria-describedby={invalid.meetingLink ? ids.linkError : undefined}
            onChange={(e) => change({ meetingLink: e.target.value })}
            className={cn(INPUT, "flex-1")}
          />
          {link !== "" && isMeetingLink(link) && (
            <a
              href={link}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-md bg-foreground px-2.5 py-1 text-[13px] font-semibold text-background hover:opacity-90"
            >
              Join
            </a>
          )}
        </div>
        {invalid.meetingLink && (
          <FieldError id={ids.linkError}>
            Use a link that starts with https:// or http://.
          </FieldError>
        )}

        <label htmlFor={ids.notes} className={cn(LABEL, "self-start pt-1.5")}>
          Notes
        </label>
        <textarea
          id={ids.notes}
          rows={variant === "card" ? 3 : 8}
          value={draft.notes}
          maxLength={NOTES_MAX}
          aria-invalid={invalid.notes || undefined}
          aria-describedby={invalid.notes ? ids.notesError : undefined}
          onChange={(e) => change({ notes: e.target.value })}
          className={cn(INPUT, "h-auto resize-y py-1.5")}
        />
        {invalid.notes && (
          <FieldError id={ids.notesError}>
            Notes can be up to {NOTES_MAX.toLocaleString("en-US")} characters.
          </FieldError>
        )}

        {from && (
          <>
            <span className={LABEL}>From</span>
            <span className="text-sm">{from}</span>
          </>
        )}
      </div>

      {item.task && (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={item.task.done}
            onChange={(e) => {
              if (!item.task) return;
              const done = e.target.checked;
              taskOp(
                "setTaskDone",
                { taskId: item.task.id, done },
                item.task.id,
                `${done ? "Done" : "Not done"}: ${item.title}`,
              );
              // Closing saves the draft as any close does: two saves, in separate queues.
              close();
            }}
          />
          Done
        </label>
      )}

      <div
        role="group"
        aria-label="Busy or free"
        className="flex gap-0.5 self-start rounded-md border p-0.5"
      >
        {[true, false].map((busy) => (
          <button
            key={String(busy)}
            type="button"
            aria-pressed={draft.busy === busy}
            onClick={() => change({ busy })}
            className="h-6 rounded px-2.5 text-[13px] text-muted-foreground aria-pressed:bg-foreground aria-pressed:text-background"
          >
            {busy ? "Busy" : "Free"}
          </button>
        ))}
      </div>

      <div className="flex items-center justify-between border-t pt-3">
        <button
          type="button"
          onClick={remove}
          className="rounded-md px-2 py-1 text-sm font-medium text-destructive hover:bg-muted"
        >
          {item.task ? "Unschedule" : "Delete"}
        </button>
        {variant === "card" && (
          <button
            type="button"
            onClick={showDetails}
            className="rounded-md px-2 py-1 text-sm font-medium hover:bg-muted"
          >
            Open details
          </button>
        )}
      </div>
    </div>
  );
}
