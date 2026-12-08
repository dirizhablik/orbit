import type { LocalDate } from "@/modules/shared/domain";
import { formatShortDate } from "./format";

/** Where the shown dates leave Google's sync window; nothing when they don't. */
export function WindowNotes({
  notes,
  currentYear,
}: {
  notes: { before: LocalDate | null; after: LocalDate | null };
  currentYear: number;
}) {
  const lines = [
    notes.before &&
      `Google Calendar events before ${formatShortDate(notes.before, currentYear)} weren't brought in.`,
    notes.after &&
      `Google Calendar events past ${formatShortDate(notes.after, currentYear)} haven't been brought in yet.`,
  ].filter(Boolean);
  if (lines.length === 0) return null;
  return (
    <div className="text-sm text-muted-foreground">
      {lines.map((line) => (
        <p key={line}>{line}</p>
      ))}
    </div>
  );
}
