import ICAL from "ical.js";
import { IntegrationError } from "@/modules/integrations/application/ports";
import type { CanvasIcalItem } from "@/modules/integrations/domain";
import {
  canonicalTimeZone,
  InstantSchema,
  LocalDateSchema,
  TimeZoneIdSchema,
  zoneOffsetMs,
} from "@/modules/shared/domain";

const DAY_MS = 86_400_000;

/** VEVENTs of an iCalendar feed. Throws `canvas_not_a_feed` when the text isn't a VCALENDAR. */
export function parseCanvasIcs(text: string): CanvasIcalItem[] {
  try {
    const root = new ICAL.Component(ICAL.parse(text));
    if (root.name !== "vcalendar") throw new Error("not a calendar");
    return root.getAllSubcomponents("vevent").flatMap((event) => {
      const uid = event.getFirstPropertyValue("uid");
      const start = timeOf(event.getFirstProperty("dtstart"));
      if (typeof uid !== "string" || uid === "" || start === null) return [];
      return [
        {
          uid,
          summary: textOf(event.getFirstPropertyValue("summary")) ?? "",
          description: textOf(event.getFirstPropertyValue("description")),
          url: textOf(event.getFirstPropertyValue("url")),
          start,
          end: timeOf(event.getFirstProperty("dtend")),
        },
      ];
    });
  } catch {
    throw new IntegrationError("canvas_not_a_feed");
  }
}

const textOf = (value: unknown) => (typeof value === "string" ? value : null);

function timeOf(property: ICAL.Property | null): CanvasIcalItem["start"] | null {
  const time = property?.getFirstValue();
  if (!(time instanceof ICAL.Time)) return null;
  if (time.isDate) return { date: LocalDateSchema.parse(time.toString()) };

  const tzid = property?.getParameter("tzid");
  const zone = typeof tzid === "string" ? canonicalTimeZone(tzid) : null;
  // UTC and the feed's VTIMEZONEs resolve here. ical.js calls an unresolved zone "local" but reads it as UTC.
  let epochMs = time.toUnixTime() * 1000;
  if (time.zone === ICAL.Timezone.localTimezone && zone !== null) {
    epochMs = wallTimeToEpoch(epochMs, zone);
  }
  return {
    at: InstantSchema.parse(new Date(epochMs).toISOString()),
    timeZone: TimeZoneIdSchema.parse(zone ?? "UTC"),
  };
}

/**
 * A wall-clock time (as UTC ms) in an IANA zone the feed didn't define. RFC 5545: a repeated
 * time is its first occurrence; a skipped one is read with the offset before the gap.
 */
function wallTimeToEpoch(wallMs: number, zone: string): number {
  const before = wallMs - zoneOffsetMs(wallMs - DAY_MS, zone);
  const after = wallMs - zoneOffsetMs(wallMs + DAY_MS, zone);
  const valid = (epochMs: number) => zoneOffsetMs(epochMs, zone) === wallMs - epochMs;
  return valid(before) || !valid(after) ? before : after;
}
