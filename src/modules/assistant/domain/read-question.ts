import { wallTimeToInstant } from "@/modules/events/domain/recurrence";
import type { LocalDate, TimeZoneId } from "@/modules/shared/domain";
import { readAddText } from "@/modules/tasks/domain";
import { whenIsAllowed, type AssistantRequest, type Mood } from "./request";

type Intent = AssistantRequest["intent"];

// Pattern tables, as the prototype's `replies` and `moodOf`. First match wins.
const INTENTS: [Intent, RegExp][] = [
  ["plan_day", /\bplan\b(?=.*\b(?:day|today|tomorrow|tonight|morning|afternoon|evening)\b)/i],
  [
    "fit_new",
    /\b(?:start|begin|try|take up|pick up)\b|\bnew (?:thing|hobby|habit)\b|\btimes?\s+(?:a|per)\s+week\b|\b(?:once|twice)\s+a\s+week\b/i,
  ],
  [
    "should_i",
    // "What should I do? I want to go out" asks for ideas, not about an event.
    /^(?!.*\bwhat (?:should|can) i do\b).*\b(?:should|can|could|may|do)\s+i\b.*\b(?:go|skip|attend|miss|cancel|make it|come|still)\b/i,
  ],
  // "Week" alone isn't a recap: "what should I do this week" asks for ideas.
  ["week_recap", /\brecap\b|\bhow(?:'s| is| was| did)\b.*\bweek\b|how (?:am i|did i) doing/i],
  [
    "free_time",
    /free time|what (?:should i|to|can i) do|right now|bored|do (?:today|tonight)|not (?:really )?feeling|\bspend (?:it|my time)\b|\bi'?m (?:pretty |kind of |really )?free\b|\bhave (?:some|a lot of) (?:free )?time\b/i,
  ],
];
const MOODS: [Mood, RegExp][] = [
  ["low", /not (?:really )?feeling|\b(?:tired|meh|lazy|low|exhausted)\b/i],
  ["social", /\b(?:social\w*|friends?|people|club\w*)\b|\bgo out\b/i],
  ["focus", /\b(?:stud(?:y|ying|ies)|focus\w*|productiv\w*)\b/i],
];
const moodOf = (q: string): Mood => MOODS.find(([, re]) => re.test(q))?.[0] ?? "any";

const COUNT_WORDS = ["", "once", "twice", "three times", "four times", "five times"];
function timesPerWeekOf(q: string): number | null {
  const digits = q.match(/\b(\d{1,2})\s*(?:x|times?)\s+(?:a|per)\s+week\b/i);
  if (digits) return Number(digits[1]);
  const word = q.match(/\b(once|twice|three times|four times|five times)\s+(?:a|per)\s+week\b/i);
  return word ? COUNT_WORDS.indexOf(word[1]!.toLowerCase()) : null;
}

const clean = (s: string) =>
  s
    .replace(/[?!.,]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** What a phrase names after an action word ("go to the party" -> "the party"), or null. */
function after(q: string, lead: RegExp, strip: RegExp): string | null {
  const m = q.match(lead);
  if (!m) return null;
  const rest = clean(q.slice(m.index! + m[0].length).replace(strip, " "))
    .replace(/\b(?:on|at|for|this|next|from|by)\s*$/i, "")
    .trim();
  return rest || null;
}

/** The rules path: a question's text into a request, or null when no pattern fits. */
export function readQuestion(
  text: string,
  input: { today: LocalDate; nowMinute: number; zone: TimeZoneId },
): AssistantRequest | null {
  const intent = INTENTS.find(([, re]) => re.test(text))?.[0];
  if (!intent) return null;

  // The add bar's phrase parsing reads the day, time and length; `matched` says which words it used.
  const now = wallTimeToInstant(input.today, input.nowMinute, input.zone);
  const draft = readAddText(text, { now, zone: input.zone, areas: [] });
  const minute = draft.minute ?? draft.searchFrom;
  const day = draft.day ?? (intent === "plan_day" ? input.today : null);
  const when = day === null && minute === null ? null : { day, minute };
  const rest = Object.values(draft.matched).reduce((s, m) => s.replace(m, " "), text);

  const request: AssistantRequest = {
    intent,
    when,
    mood: intent === "free_time" ? moodOf(text) : null,
    activity: null,
    timesPerWeek: null,
    minutes: draft.matched.length === undefined ? null : draft.minutes,
    eventRef: null,
  };
  if (intent === "fit_new") {
    request.timesPerWeek = timesPerWeekOf(text);
    const activity = after(
      rest.replace(
        /\b(?:\d{1,2}\s*x|\d+\s*times?|once|twice|three times)\s+(?:a|per)\s+week\b/i,
        " ",
      ),
      /\b(?:start|begin|try|take up|pick up)\b(?:\s+(?:doing|going|to))?/i,
      /\b(?:a|an|the)?\s*(?:new)?\s*(?:thing|hobby|habit)s?\b|\bsomething new\b/gi,
    );
    request.activity = activity;
  }
  if (intent === "should_i") {
    request.eventRef = after(
      rest,
      /\b(?:go(?:\s+to)?|skip|attend|miss|cancel|make it(?:\s+to)?|come(?:\s+to)?)\b/i,
      /\bstill\b/gi,
    );
  }
  return whenIsAllowed(request, input.today) ? request : null;
}
