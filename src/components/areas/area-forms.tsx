"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { createAreaAction } from "@/app/(app)/areas/actions";
import { useEditor } from "@/components/editor/editor-provider";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import type { Habit, HabitCadence } from "@/modules/habits/domain";
import { AREA_PALETTE, type Person } from "@/modules/life-areas/domain";

const INPUT =
  "h-8 min-w-0 rounded-md border bg-card px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";
const LABEL = "grid gap-1 text-sm font-medium";
const COLOR_NAMES: Record<string, string> = {
  "#3563d9": "Blue",
  "#9a7412": "Gold",
  "#2e9e6a": "Green",
  "#0e8fa0": "Teal",
  "#c2459a": "Pink",
  "#7a63d6": "Purple",
  "#8a8f99": "Gray",
};

const text = (data: FormData, name: string) => String(data.get(name) ?? "").trim();

/**
 * A dialog holding one form. Its fields mount on each open, so they start from the given values;
 * submitting closes it and hands over the form's data. Focus goes back to what opened it.
 */
function FormDialog({
  open,
  onClose,
  title,
  submitLabel,
  onSubmit,
  children,
}: {
  open: boolean;
  onClose(): void;
  title: string;
  submitLabel: string;
  onSubmit(data: FormData): void;
  children: ReactNode;
}) {
  const opener = useRef<HTMLElement | null>(null);
  return (
    <Dialog open={open} onOpenChange={(next) => next || onClose()}>
      <DialogContent
        aria-describedby={undefined}
        onOpenAutoFocus={() => {
          opener.current = document.activeElement as HTMLElement | null;
        }}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          if (opener.current?.isConnected) opener.current.focus();
        }}
      >
        <DialogTitle>{title}</DialogTitle>
        <form
          className="mt-4 grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit(new FormData(e.currentTarget));
            onClose();
          }}
        >
          {children}
          <div className="mt-2 flex justify-end gap-2">
            <DialogClose type="button">Cancel</DialogClose>
            <Button type="submit">{submitLabel}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function NameField({ value }: { value: string }) {
  return (
    <label className={LABEL}>
      Name
      <input name="name" required maxLength={200} defaultValue={value} className={INPUT} />
    </label>
  );
}

/** The area palette as radio swatches, each named for screen readers. */
function ColorField({ value }: { value: string }) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-medium">Color</legend>
      <div className="flex flex-wrap gap-2.5">
        {AREA_PALETTE.map((color) => (
          <label key={color} className="relative cursor-pointer">
            <input
              type="radio"
              name="color"
              value={color}
              defaultChecked={color === value}
              required
              className="peer sr-only"
            />
            <span
              aria-hidden="true"
              className="block size-7 rounded-full ring-offset-2 ring-offset-card peer-checked:ring-2 peer-checked:ring-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-ring"
              style={{ background: color }}
            />
            <span className="sr-only">{COLOR_NAMES[color] ?? color}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** New area (name and color), Rename (name only) or Color (color only). */
export function AreaDialog({
  open,
  onClose,
  title,
  submitLabel = "Save",
  name,
  color,
  onSubmit,
}: {
  open: boolean;
  onClose(): void;
  title: string;
  submitLabel?: string;
  name?: string;
  color?: string;
  onSubmit(fields: { name?: string; color?: string }): void;
}) {
  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={title}
      submitLabel={submitLabel}
      onSubmit={(data) =>
        onSubmit({
          ...(name !== undefined && { name: text(data, "name") }),
          ...(color !== undefined && { color: text(data, "color") }),
        })
      }
    >
      {name !== undefined && <NameField value={name} />}
      {color !== undefined && <ColorField value={color} />}
    </FormDialog>
  );
}

/** "New area" under the list; opens the new area once it's saved. */
export function NewAreaButton() {
  const [open, setOpen] = useState(false);
  const { notify } = useEditor();
  const router = useRouter();
  return (
    <>
      <Button variant="outline" className="mx-3 mt-2.5" onClick={() => setOpen(true)}>
        New area
      </Button>
      <AreaDialog
        open={open}
        onClose={() => setOpen(false)}
        title="New area"
        submitLabel="Add area"
        name=""
        color=""
        onSubmit={(fields) =>
          void createAreaAction(fields)
            .catch(() => null)
            .then((result) =>
              result?.ok ? router.push(`/areas/${result.area.id}`) : notify("Couldn't save"),
            )
        }
      />
    </>
  );
}

export type HabitFields = Pick<Habit, "title" | "cadence" | "counting" | "keyword">;

function CadenceFields({ cadence }: { cadence: HabitCadence }) {
  const [kind, setKind] = useState(cadence.kind);
  const count = cadence.kind === "per_week" ? cadence.times : cadence.days;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_6rem] gap-3">
      <label className={LABEL}>
        How often
        <select
          name="kind"
          value={kind}
          onChange={(e) => setKind(e.target.value as HabitCadence["kind"])}
          className={INPUT}
        >
          <option value="per_week">Times a week</option>
          <option value="every_days">Every few days</option>
        </select>
      </label>
      <label className={LABEL}>
        {kind === "per_week" ? "Times" : "Days"}
        <input
          name="count"
          type="number"
          required
          min={1}
          max={kind === "per_week" ? 14 : 60}
          defaultValue={count}
          className={`${INPUT} tabular-nums`}
        />
      </label>
    </div>
  );
}

/** Add a habit or edit one: title, cadence, what counts, and an optional keyword. */
export function HabitDialog({
  open,
  onClose,
  habit,
  onSubmit,
}: {
  open: boolean;
  onClose(): void;
  habit: HabitFields | null;
  onSubmit(fields: HabitFields): void;
}) {
  const start = habit ?? {
    title: "",
    cadence: { kind: "per_week", times: 1 },
    counting: "events",
    keyword: null,
  };
  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={habit ? "Edit habit" : "Add a habit"}
      submitLabel={habit ? "Save" : "Add"}
      onSubmit={(data) => {
        const count = Number(data.get("count"));
        onSubmit({
          title: text(data, "title"),
          cadence:
            data.get("kind") === "every_days"
              ? { kind: "every_days", days: count }
              : { kind: "per_week", times: count },
          counting: data.get("counting") as Habit["counting"],
          keyword: text(data, "keyword") || null,
        });
      }}
    >
      <label className={LABEL}>
        Title
        <input name="title" required maxLength={200} defaultValue={start.title} className={INPUT} />
      </label>
      <CadenceFields cadence={start.cadence} />
      <label className={LABEL}>
        Counts
        <select name="counting" defaultValue={start.counting} className={INPUT}>
          <option value="events">Events in this area</option>
          <option value="checkoff">When I check it off</option>
          <option value="both">Either</option>
        </select>
      </label>
      <label className={LABEL}>
        Keyword in event titles (optional)
        <input
          name="keyword"
          maxLength={200}
          defaultValue={start.keyword ?? ""}
          className={INPUT}
        />
      </label>
    </FormDialog>
  );
}

export type PersonFields = Pick<Person, "name" | "everyDays" | "lastSeenOn">;

/** Add a person (name, how often) or edit one, with the day you last saw them. */
export function PersonDialog({
  open,
  onClose,
  person,
  today,
  onSubmit,
}: {
  open: boolean;
  onClose(): void;
  person: PersonFields | null;
  today: string;
  onSubmit(fields: PersonFields): void;
}) {
  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={person ? "Edit person" : "Add a person"}
      submitLabel={person ? "Save" : "Add"}
      onSubmit={(data) =>
        onSubmit({
          name: text(data, "name"),
          everyDays: Number(data.get("everyDays")),
          lastSeenOn: (text(data, "lastSeenOn") || null) as Person["lastSeenOn"],
        })
      }
    >
      <NameField value={person?.name ?? ""} />
      <label className={LABEL}>
        Every how many days
        <input
          name="everyDays"
          type="number"
          required
          min={1}
          max={90}
          defaultValue={person?.everyDays ?? 14}
          className={`${INPUT} w-24 tabular-nums`}
        />
      </label>
      {person && (
        <label className={LABEL}>
          Last seen (optional)
          <input
            name="lastSeenOn"
            type="date"
            max={today}
            defaultValue={person.lastSeenOn ?? ""}
            className={`${INPUT} w-44`}
          />
        </label>
      )}
    </FormDialog>
  );
}

/** Add a checklist item or edit its text. */
export function ItemDialog({
  open,
  onClose,
  value,
  onSubmit,
}: {
  open: boolean;
  onClose(): void;
  value: string | null;
  onSubmit(text: string): void;
}) {
  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={value === null ? "Add a checklist item" : "Edit item"}
      submitLabel={value === null ? "Add" : "Save"}
      onSubmit={(data) => onSubmit(text(data, "text"))}
    >
      <label className={LABEL}>
        Text
        <input name="text" required maxLength={500} defaultValue={value ?? ""} className={INPUT} />
      </label>
    </FormDialog>
  );
}

/** Asks before something that can't be undone here: deleting, removing, archiving. */
export function Confirm({
  open,
  title,
  description,
  action,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  description: string;
  action: string;
  onConfirm(): void;
  onClose(): void;
}) {
  const descriptionId = useId();
  return (
    <AlertDialog open={open} onOpenChange={(next) => next || onClose()}>
      <AlertDialogContent aria-describedby={descriptionId}>
        <AlertDialogTitle>{title}</AlertDialogTitle>
        <p id={descriptionId} className="mt-2 text-sm text-muted-foreground">
          {description}
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <Button
            variant="destructive"
            onClick={() => {
              onConfirm();
              onClose();
            }}
          >
            {action}
          </Button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
