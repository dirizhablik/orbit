# Stage 6b: Ask Orbit, smarter areas and routine suggestions (design)

Parent spec: `docs/superpowers/specs/2026-12-04-orbit-v1-design.md` (§5 Add bar + Ask Orbit,
Settings; §7.4 AI; §7.5 Scheduler; §8 Stage 6). Follows Stage 6a
(`2026-12-10-stage-6a-areas-me-design.md`), which split Stage 6 into 6a (Areas, habits, Slipping,
Me) and 6b (Ask Orbit, the LLM adapter, routine suggestions). The developer added a fourth part
during this design: **events find their own areas**, by meaning and from the user's corrections,
and one event can belong to two areas.

## 1. Intent

The developer wants Orbit to feel less rigid. Two things today make it rigid:

- **Areas only know an event through fixed rules.** An event gets its calendar's default area, else
  the first match in a hard-coded keyword list (`gym` → fitness, `lecture` → academics). One area
  per event. Choosing an area by hand is remembered for that event but teaches Orbit nothing. "Gym
  with Sam" can't count for both Gym and Friends, and "Generate" (a club that is career-related
  *for this user*) never lands in Career.
- **You can't talk to Orbit.** The add bar adds things; it can't answer "should I go to Jordan's
  party, I present at 9 tomorrow?" or "plan my day".

**Built for everybody (as in 5 and 6a).** Nothing names an area, an activity or a person in code.
What an event means is learned from the user's own areas, people and corrections.

**Success:**
- A new "Generate standup" lands in Career because the user put one Generate event there once.
  "Deadlift session" lands in Gym with no correction, because it means gym. "Gym with Sam" counts
  for Gym and Friends. Anything Orbit isn't sure about, it asks once, with one tap.
- The developer asks "can I go to the party Saturday?" and gets a straight answer with reasons from
  their real calendar, and a one-tap plan ("Go 9–11pm") or skip.
- "Plan my day" puts the inbox's unscheduled tasks into today's free time, previewed on the
  calendar, applied with one tap.
- After moving lunch to about 1:30 most days, Orbit asks once: "You eat lunch around 1:30. Make
  that your usual?"

## 2. Goals, non-goals, anti-goals

**Goals**
- **Smarter areas:** a local embedding model and the user's own sorted events pick each event's
  area (or two); unsure guesses ask with one tap; every answer teaches Orbit.
- **Ask Orbit:** a sheet where you ask about your time, answered by Orbit's own planners with
  one-tap actions. Works with rules alone; understands free-form text when AI is on.
- **AI connection:** a provider-neutral `LanguageModel` port with one OpenAI-compatible adapter, so
  any provider that speaks that format works by configuration, behind a key
  **and** the user's switch.
- **Routine suggestions:** "Orbit noticed" offers to update the usual meal times from what the user
  actually does.
- **Leftovers from 6a:** a never-seen person's tile, the Coming up horizon, Today not waiting on
  Slipping, and loading placeholders.

**Non-goals (6b)**
- LLM rewording of status lines and patterns (pages stay instant and deterministic). (Claude's
  call: it adds an AI call to every page open for little gain.)
- Sending titles to an AI to sort events. Sorting is always local (developer's choice).
- A chat that remembers past conversations, or Orbit acting without a tap.
- More than two areas per event.
- Sorting Canvas items (they keep their calendar's default area, as today).

**Anti-goals**
- **The AI deciding:** the model only turns text into a structured request; Orbit's planners decide,
  and every change is a preview the user taps to apply.
- **Sending more than needed:** no event titles, notes, attendees, emails or people's names go to
  the AI (see §4 Privacy).
- **Nagging:** at most a few "Which area?" questions at once, each one asked once.
- **Breaking without a key:** no key, the switch off, a timeout or a bad answer all fall back to the
  rules path silently.

## 3. Approaches

**Sorting events into areas** (developer chose 2):
1. Learn from the user only: word overlap with events the user already sorted, area names, the
   keyword list, People. Private, but a new title with no shared words ("deadlift session") can't
   be placed.
2. **(chosen) 1 plus a local embedding model.** A small open model, run inside Orbit's server,
   turns each title into a vector; cosine similarity against the user's sorted examples and area
   names picks the area. Free, private, always on, no key. It measures closeness, it doesn't reason,
   so words that mean something only to this user (like "Generate") still need one tap.
3. 1 plus an AI model. Smarter, but sends titles to a provider. Rejected: the developer wants
   sorting private and always on.

**The AI provider** (developer's choice: not fixed; Gemini for now, maybe another later): one adapter
that speaks the OpenAI-compatible chat format, which Gemini, OpenAI, OpenRouter, Groq and Ollama
all accept. Switching provider is three settings (base URL, key, model), not code. A provider that
doesn't speak it (e.g. Claude's own API) would be a second adapter behind the same port.

**How a two-area event counts** (developer chose 3):
1. Full hours in both areas everywhere. Rejected: Me's week adds up to more than the real week.
2. Half in each everywhere. Rejected: the Gym page would say 30 minutes for an hour of gym.
3. **(chosen) Full on each area's page, half in each in Me.**

**When Orbit is unsure** (developer chose 2): 1. apply quietly, user corrects; 2. **(chosen)
confident guesses apply, unsure ones ask with one tap**; 3. always confirm.

## 4. Decided

### Smarter areas

**What an event can have.** A primary area and at most one "also" area. Stored on the event as
`life_area_id` (existing) and a new nullable `also_life_area_id` (same owner, same rules, never
equal to the primary). The event sheet's area field lets the user set, change or clear both.

**Where examples come from.** An example is a normalized title (6a's `normalizeTitle`) with the
area(s) the user gave it. Only the user's own actions write examples: setting an event's area(s) by
hand, or answering a "Which area?" question (including ✕, which records "no area"). Orbit never
learns from its own guesses, so a wrong guess can't lock itself in. (Claude's call.) The newest
answer for a title wins.

**How Orbit guesses**, in order, for an Orbit or Google event whose area the user hasn't set:
1. **An exact example:** the same normalized title as one the user sorted. Use its area(s).
   Confident. This beats the calendar's default area, so a correction on a calendar with a default
   still teaches Orbit. (Claude's call.)
2. **The calendar's default area** (existing). It's the primary; steps 3–4 may still add an "also"
   area, but can't replace it.
3. **People:** a person's name in the title (6a's whole-word `nameMatches`) adds that person's area,
   as primary if nothing else matched, else as "also". Confident.
4. **Meaning:** the title's vector against every example's vector and each active area's name. Take
   the best area; if a second, different area also scores high and close to the best, it becomes
   "also". Confident when the best score is above a high bar; unsure when it's between a low and a
   high bar; nothing (no area) below the low bar.
5. **The keyword list** (existing `KEYWORD_KINDS`) only when the user has no examples yet, as a
   starting point.

Thresholds and the "close to the best" margin are config values tuned by tests (left to the
builder, e.g. a high bar of 0.6 and a low bar of 0.4 for a MiniLM-class model).

**The model.** A small sentence-embedding model (MiniLM-class, about 25–30 MB quantized) behind an
embeddings port (`TextEmbedder`), never in the browser. Where it runs (Claude's call, settled by the
first task's spike):
- **First choice: in-process in the Next server**, with the model files packaged with the app (not
  downloaded at request time). The spike measures the deployed function size against Vercel's limit
  and the cold-start load time; acceptable is under the limit and about 2 s or less to load.
- **Fallback if that doesn't fit: Supabase's built-in embedding model (gte-small) in a Supabase Edge
  Function.** Titles already live in Supabase, so no new party sees them.
- Either way: if the embedder is unavailable, guessing falls back to steps 1–3 and 5, and an error
  code is logged once.

**Batches.** Guessing embeds titles in batches. The daily Google sync and the one-time backfill embed
only titles that have no stored guess yet, so a sync run embeds just what's new.

**Imports and answers.** Setting or answering an event's area doesn't count as an edit of an
imported event (the Stage 3 "auto area is not an edit" rule extends to the user's area choices), so
the event keeps updating from Google. When a re-import replaces the row, the exact example (step 1)
puts the user's areas back. (Claude's call.)

**Vectors are stored, not recomputed.** Each example's vector is stored with the example, and each
event's computed guess is stored on the event (`life_area_id`, `also_life_area_id`,
`area_set_by_user = false`, plus `area_guess: confident | unsure | none`). Guessing runs when an
event is created or its title changes (add bar, editor, Google sync), and once as a backfill for
existing events the user never sorted. When the user sorts an example, the other unsorted events
with the same normalized title are updated too; a full re-guess of everything else is not needed.

**"Which area?" (unsure guesses).** Today's side column gets a section, shown only when there are
unsure events in the past 7 days or next 7 days: at most 3 rows, newest first. Each row has the
title, Orbit's best guess as a button ("Career?"), "Other" (opens the area picker), and ✕ ("Leave
unsorted", which saves "no area" as the answer). Answering is one tap, teaches Orbit, and hides the
row. The event sheet shows the same question while its guess is unsure. An unsure event keeps its
best guess as its primary area until answered, so hours aren't lost.

**Counting two areas.** 6a's spans carry both areas. Areas pages (hours, average, Coming up, status
lines, habits' matching events) count the full span under each area. Me (bars, trends, heatmap,
patterns' hours) counts half the span under each. Slipping and People are unaffected (they match
titles and names, not areas).

**Settings.** The existing default-area setting per calendar stays. No new settings for sorting.

### Ask Orbit

**Where.** The existing "Ask Orbit" button in the top bar opens a side sheet (bottom sheet on
mobile) with: a thread of questions and answers for this visit only, suggestion chips, and an input
("Ask about your time"). The add bar sends questions here: text it reads as a question (as the
prototype's `isQuestion`) opens the sheet with that question instead of adding it. Look follows
the prototype's `#ask` sheet and free-time picker.

**What it can answer.** Each is a planner in a new `assistant` domain module: pure functions over
the user's calendar, tasks, basics, habits, people and Slipping, returning an answer (a few
templated sentences of reasons, each from the user's data) and actions (each a preview the user
taps to apply, using the existing editor actions, with Undo).

| Intent | Example | Answer and actions |
| --- | --- | --- |
| `free_time` | "What should I do with my free time?" | The prototype's picker: a slot (next free one by default, or the one asked about) and a mood (Anything, Focused, Low energy, Social). Three ideas that fit, from: Slipping habits and people, open tasks by due date, Inbox items, and rest or a walk. Each says why. Plus what doesn't fit and why. Action: add the idea in that slot. |
| `should_i` | "Can I go to the party Saturday?" "Should I skip gym?" | A verdict (go, go with limits, or skip) with reasons: what's before and after it, sleep before an early start, deadlines within a day, travel, meals it moves, and Slipping (e.g. "You haven't seen friends in 19 days"). Actions: "Go from 9 to 11pm" (adds or edits the event, bounded), "Skip it" (see below). |
| `fit_new` | "Could I start bouldering twice a week?" | When it would fit, from the free windows of the last 6 weeks, and what it would cost. Actions: "Try 3 <weekday>s at <time>" (adds 3 events), "Make it a habit" (creates the habit in the matching area). |
| `plan_day` | "Plan my day" "Plan tomorrow" | Places that day's unscheduled tasks (Inbox and due soon, earliest due first) into its free time with the existing scheduler, around meals and walks. The blocks preview on the calendar. Actions: "Add all", or each one alone. Lists what didn't fit. |
| `week_recap` | "How is my week going?" | 6a's Me lead and up to three facts (hours vs usual, habits kept, what's slipping). Action: "Open Me". |

"Skip it" cancels the event if the user made it in Orbit (with Undo), or leaves an imported event
alone; either way it adds an Inbox task "Follow up: <event title>" (no AI involved). Anything Orbit can't answer gets: "I can't answer that yet. Try one of
these:" with the chips.

**How a question becomes an intent.**
- **Rules (always available):** patterns per intent, as the prototype's `replies` and `moodOf`, plus
  the add bar's existing date and time parsing for "Saturday", "tomorrow 9pm" and so on. Event
  references ("the party", "gym") are matched locally against the user's events in the time asked
  about: by title word overlap first, then by the embedding model.
- **AI (key and switch on):** the model gets the question and returns a Zod-validated
  `{ intent, when?, mood?, activity?, timesPerWeek?, minutes?, eventRef? }`. Orbit then does
  everything else locally, exactly as with the rules. If the call fails, times out (e.g. 6 s), or
  the reply doesn't validate, the rules path runs; the user just sees the answer.

**The answer's wording is Orbit's own** (templates), with or without AI.

### AI connection and privacy

- **Port:** `LanguageModel.parseRequest(question, context) → AssistantRequest | null` in the
  `assistant` application layer. **Adapter:** OpenAI-compatible chat completions with JSON output,
  in `src/infrastructure/ai/`, plain `fetch` (no SDK). The reply is Zod-validated whatever the
  provider.
- **Config (server-only, never `NEXT_PUBLIC_`):** `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL`, and
  `AI_PROVIDER_NAME` (shown to the user, e.g. "Google Gemini"). `AI_NO_TRAINING=true` is set only
  when the provider account doesn't use the text for training (for Gemini: billing on, which the
  developer confirmed). AI is available only when base URL, key and model are all set. The developer
  adds them to `.env.local`; `.env.example` gets the empty names and a commented Gemini example
  (`https://generativelanguage.googleapis.com/v1beta/openai/`).
- **Switch:** a new profile preference `askOrbitAi` (default off) in Settings → Data and privacy:
  "Use AI for Ask Orbit". On: "To understand your question, Orbit sends it to <AI_PROVIDER_NAME>
  with today's date and your area names. Nothing else from your calendar is sent." plus "It isn't
  used to train models." only when `AI_NO_TRAINING` is true. Off: "Ask Orbit still answers the
  questions it knows, without AI." With no AI configured, the row says "AI isn't set up" and the
  switch is disabled.
- **What is sent:** the question text, the local date, weekday, time and time zone, and the user's
  area names. Never event titles, notes, attendees, emails, people's names, tasks or the calendar.
  (Stricter than parent §7.4's "busy slots": references to events are resolved locally.)
- **What is logged:** intent kind, latency, provider error codes. Never the question or the reply.
- **Cost guard:** at most a configurable number of AI calls per user per day (e.g. 50); past it, rules
  only.

### Routine suggestions ("Orbit noticed")

- **What:** when, in at least 4 of the user's last 6 days with that meal, they moved it (Stage 5
  basics overrides) to times within 30 minutes of each other, and that time differs from their usual
  time by at least 30 minutes, Orbit offers: "You eat lunch around 1:30. Make that your usual?"
  (time rounded to 15 minutes; meal name and times from the user's routine). Same rule for
  breakfast and dinner. Skipped meals don't count as moves.
- **Where:** Settings → Routine, under "Orbit noticed", and once as a Today notice (Stage 5's
  notices: "Make it usual" / "Not now").
- **Answers:** "Make it usual" updates the routine. "Not now" hides that suggestion until the
  pattern shifts by 30 minutes or more. Both are logged as `routine` in the suggestion log (no
  titles).

### Leftovers from 6a

- **Never-seen people:** a person with no sighting and no hand-set date shows "No <name> in N days"
  (N from when the person was added), not "N days since <name>" (6a rulings 15, M9).
- **Coming up horizon:** due tasks follow the same 15-day horizon as events (6a ruling 14).
- **Today doesn't wait for Slipping or "Which area?":** both stream in after the timeline (React
  Suspense), each with a quiet placeholder.
- **Loading placeholders:** Today, Week, Areas, Me and Inbox show a skeleton instantly on navigation.

### Data, privacy, deletion

- **New table `area_examples`:** `owner_id … on delete cascade`, normalized title, primary area, also
  area (nullable), vector, `created_at`, `updated_at`; unique per owner and title. RLS `to
  authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid())`. Area references
  point to the same owner's areas. Archiving an area leaves its examples, but they stop matching.
- **Events:** new `also_life_area_id` (same-owner check like `life_area_id`) and `area_guess`.
- **Profile:** `askOrbitAi` preference.
- **Suggestion log:** new kinds `routine` and `ask` (intent and outcome only).
- Export includes `area_examples` (without vectors) and the new event fields. Delete account
  removes them (cascade). Two-user RLS integration test for `area_examples`.
- The model runs in-process; titles never leave the server for sorting.

## 5. Left to the builder

- The exact embedding package and model (MiniLM-class, runs in Node, license allows it), where model
  files are cached, and the threshold values.
- Whether vectors are stored with pgvector or a float array (a user has hundreds of examples, so
  in-memory cosine is fine).
- The timeout and daily cap values, and the JSON-output mode used (JSON schema where the provider supports it, else JSON mode plus Zod).
- Intent patterns and template wording beyond the examples, idea scoring in `free_time`, and how
  `should_i` weighs its reasons.
- Sheet layout on desktop and mobile within the prototype's look.

## 6. Testing

- **Unit (fixed clock, fake embedder with hand-set vectors):** each guessing step and its order;
  exact-example, people, meaning and keyword cases; unsure and none bars; "also" only when close;
  newest answer wins; archived areas never match; two-area spans counted full on Areas and half in
  Me. Each planner with its reasons and actions, including "nothing fits"; intent rules and moods;
  date phrases; event references; the routine suggestion rule (4 of 6, 30-minute spread, skipped
  meals, "Not now" until it shifts).
- **Unit (AI):** the adapter maps a valid reply to a request; invalid JSON, a timeout, a provider
  error and the daily cap each give `null` (rules run); the request body contains only the allowed
  fields (no titles or names).
- **Integration:** `area_examples` two-user RLS; same-owner area checks on both event area fields;
  export and delete account; the real embedder ranks "deadlift session" closest to an area named
  "Gym" (one smoke test, skipped if the model can't load).
- **Component:** "Which area?" rows answer, hide and stay hidden; the Ask Orbit sheet renders
  answers and actions and applies one; the free-time picker's slot and mood; the Data and privacy
  switch copy.
- **E2E:** sort an event once, then a new event with the same title lands in that area; an unsure
  event asks on Today and answering it moves the hours; "Plan my day" previews and "Add all" puts
  the tasks on the timeline, and Undo takes them back; a should-I question answers from seeded events
  with AI off; axe on Today with the new sections and on the Ask Orbit sheet. No E2E calls a real
  AI.

## 7. Amendments to the parent spec

- §5 Areas and the event model: an event can have one "also" area; areas are guessed from the
  user's own sorted events, People and a local embedding model; unsure guesses ask on Today.
  Hours count fully on Areas pages and half per area in Me.
- §5 Add bar + Ask Orbit: Ask Orbit answers `free_time`, `should_i`, `fit_new`, `plan_day` and
  `week_recap`; AI only turns text into a request.
- §7.4 AI: the `LanguageModel` port is provider-neutral; its adapter speaks the OpenAI-compatible
  format (`AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL`, `AI_PROVIDER_NAME`, `AI_NO_TRAINING`); Gemini is
  the first provider configured. Context sent is the question, local date and time, zone and
  area names only; no busy slots or titles. LLM rewording of status text is dropped from v1.
- §5 Settings: "Orbit noticed" routine suggestions cover meal times (Stage 6b).
- §8 Stage 6b: Ask Orbit, the AI adapter, smarter areas, routine suggestions, and 6a's leftovers.
