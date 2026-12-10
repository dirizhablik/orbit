# Stage 5: Autopilot and notices (design)

Parent spec: `docs/superpowers/specs/2026-12-04-orbit-v1-design.md` (§5 "Autopilot (basics)", §5
Settings, §6.2 data, §8 Stage 5). Follows Stage 4b (`2026-12-09-stage-4b-add-bar-design.md`).

## 1. Intent

Orbit puts the basics on the calendar by itself and moves them when plans change: three meals, the
walk to anything that's somewhere else (with "Leave 5:40"), and the hour before bed. When a plan
squeezes a basic out, a From Orbit notice says so and offers a one-tap fix.

**Why.** The developer's end goal is asking Orbit trade-off questions ("party Sunday 9pm, but a
final presentation and the gym") and getting a plan that accounts for travel and meals: "I'm not
going to teleport from the gym to the party, and I haven't eaten yet." Stage 5 makes meals and
travel real, computed things that Stage 6's Ask Orbit can plan around.

**For everyone, not one person (developer's direction).** Orbit must work for any student with no
setup, and without its rules being built around the developer's own life. Three principles:

1. **Code holds only what's true for everyone:** people eat, sleep, and get from place to place.
   No rule names an activity ("taekwondo") or a personal goal ("gain weight").
2. **A person's specifics are data, not code:** meal times, bedtime, home, places, walking minutes.
3. **Defaults so nobody has to set anything up;** Stage 6 later *learns* changes ("You eat lunch
   around 1:30 most days. Make that your usual?") instead of asking people to configure.

**Success:** the developer opens Today and sees lunch and dinner placed around their real classes,
"Leave 5:40, about 15 min" on the block after a change of building, and when they drag rehearsal
into dinner, dinner slides out of the way and says "Moved from 6:30pm", with no setup at all.

## 2. Goals, non-goals, anti-goals

**Goals**
- Meals (breakfast, lunch, dinner), late dinner as a fallback, walks and leave times, wind-down,
  on Today; meals on Week.
- Mark a meal eaten or skipped, or drag it, for that day, with Undo; past days too.
- Places grouped from event locations; walking minutes estimated without any key, real with a
  map-service key (OpenRouteService), and fixable by the student.
- From Orbit notices on Today with one-tap fixes and Undo.
- Schedule and the add bar's "first free time" avoid meals and walks.
- Settings → Routine and Settings → Places.
- `suggestion_log` starts recording what the student does with notice fixes.

**Non-goals (Stage 5)**
- Slipping and habits: moved to Stage 6 with the Areas screen, where habits are declared.
- "Orbit noticed…" suggestions in Routine, and learning usual times from history: Stage 6.
- Activity-specific rules (snack before practice, late dinner after practice). Replaced by the
  general behaviors in §4 (late dinner fallback; snack offer when a meal can't fit).
- Phone geolocation learning where events happen (post-v1 idea; keep place lookup behind a port).
- Walks on Week or Month (Today only, as in the prototype).
- Any LLM use.

**Anti-goals**
- Orbit silently moving the student's own events or tasks. Only basics move by themselves, and
  every move is visible ("Moved from 6:30pm"). Notice fixes change an event only on a tap, with Undo.
- Requiring setup, an API key, or an onboarding step before basics appear.
- Copy or rules that assume one person's life.
- Sending titles or notes to the map service, or logging any location text.

## 3. Approaches

**Where basics are computed (developer picked 2):**
1. Server only: simplest, but meals jump half a second after a drag instead of gliding.
2. **Server and browser, same pure function (picked).** `planBasics` has no I/O and no clock. The
   server runs it for the first render, for notices and for scheduling; the browser runs it again
   on every drag or edit from what is on screen, so basics glide immediately (the add bar's reader
   already runs in both places).
3. Stored basics kept in sync with every edit: ruled out by the parent spec ("computed, not
   stored") and a source of sync bugs.

**Walking minutes (developer: no typing, no setup now):** a map service behind a port that lights
up only when its key is set; without it, a labelled estimate. Google Maps was first proposed for its
building lookup, then changed to **OpenRouteService** after the builder check (Claude's call; the
developer left the provider open): as understood, Google's terms allow caching coordinates only for
a limited time (about 30 days) and restrict storing route results, while OpenRouteService
(OpenStreetMap data) can be stored with attribution, is free and needs no card. Its weaker lookup of
short building names is offset by steering every lookup toward Home. Either fits the port.

**Activity extras (developer agreed):** general behaviors instead of "practice" rules.

## 4. Decided

### Routine (Settings → Routine)

`routine_settings`, one row per user, JSON validated by Zod. No row means defaults; there is no
onboarding step.

| Setting | Default | Used for |
|---|---|---|
| Breakfast, Lunch, Dinner (usual time) | 8:30am, 12:30pm, 6:30pm | meal placement |
| Up at | 8:00am | breakfast never before this |
| In bed by | 12:00am | wind-down = the hour before; nothing placed after wind-down starts |
| No heavy work after | 10:00pm | slot finder's end; the "runs late" notice |
| Protect meals | on | the meal notices (off: meals still placed, no meal notices) |

Copy for each row is neutral (e.g. Protect meals: "Orbit tells you when a plan would push a meal
out."). Changing a setting re-plans at once (the page re-renders; the browser recomputes).

### Basics: `planBasics`

A pure function in a new `basics` domain module:

`planBasics({ date, zone, items, routine, places, walks, overrides, now }) → Basic[]`

- `items`: the day's timed, non-cancelled, busy events (Orbit-created, imported, task blocks), each
  with its resolved place or none. All-day events and events marked free (`busy: false`) are
  ignored, as in the 4a slot finder, so what Today shows matches what scheduling avoids.
- `now` only shapes flags, never placement: a meal or walk that ends at or before `now` gets
  `past: true`, and notices skip past basics. Placement is the same pure function of the day's
  items on any day, so editing a past day re-plans that day's meals (recording what happened).
- Works in wall-clock minutes of `date` in the profile zone (as the 4a slot finder does), converted
  to instants at the edge; DST days and a profile zone different from the browser's are tested.
- `Basic` is a discriminated union with a stable `key` (`<date>:<kind>[:<n>]`) used for overrides,
  dismissal ids and re-plan motion:
  - `meal`: `name` (breakfast | lunch | dinner), `start`, `end` (30 min), `usual`, `moved`
    (≥45 min from usual), `late` (dinner placed after its window), `state` (eaten | skipped),
    `pinned` (the student dragged it), or `missing: true` with no times.
  - `walk`: `from`, `to` (place ids), `start`, `end`, `minutes`, `estimated`, `before` (event id or
    null for the walk home), `tight` (the walk would have to start before the previous item ends).
  - `wind`: `start`, `end` (soft band; not busy for meals, not shown as a block).

**Order of work** (as the prototype): walks first, then meals into what's left, then wind-down.

**Walks.** Walk through the day's items in start order, tracking where the student is:
- The day starts at Home if Home is set; otherwise at the first item that has a place.
- An item with no place, or an online one, leaves the student where they were. Online means its
  location text is empty or is itself online (a URL, or "Zoom"/"Meet"/"Teams"/"online"). A meeting
  link alone does not make an item online when it has a real location (Google adds Meet links to
  in-person events).
- A change of place adds a walk ending at the item's start; `tight` if it starts before the previous
  item ends. After the last placed item, a walk home if Home is set and the student isn't there.
- Minutes: the student's own number if set, else the map service's if known, else the estimate
  (15 minutes, `estimated: true`).

**Meals.** Windows: breakfast 7:00–10:30, lunch 11:30–15:00, dinner 17:00–21:00 (breakfast's
start is clamped to "Up at"). Each meal takes the free 30 minutes, on a 15-minute grid, nearest its
usual time, avoiding items, walks and earlier meals.
- **Late dinner:** if dinner doesn't fit its window, take the first free 30 minutes after 21:00
  that ends by wind-down's start; label "Late dinner, after <the item that pushed it>".
- **Missing:** no fit at all → `missing`.
- **Overrides** (`basic_overrides`, by local date and meal): `skipped`, or a moved wall-clock
  minute (the student dragged it; `pinned`, placed there even if busy). An untouched meal counts as
  eaten; "Ate it" only clears a skip (it deletes the override) and stores no time. A moved override
  that no longer fits still shows where the student put it (they chose it).

**Wind-down:** from "In bed by" minus 60 minutes to bedtime, clipped to the day. A bedtime after
midnight (e.g. 12:30am) puts the band at 11:30pm–12am on the day.

### Places (Settings → Places)

- **Grouping (no key needed):** an event's location text is normalized into a place key: lowercase,
  room numbers and room words removed ("Room 310", "Rm 2", "#4", "310"), punctuation and repeated
  spaces collapsed, address tails after the first comma dropped. "Richards Hall 310" and
  "Richards Hall, Room 210" both become "richards hall". The first spelling seen becomes the
  place's display name; the student can rename it.
- `places`: owner, name, key (unique per owner), `is_home`, `lat`/`lng` (nullable), `source`
  (`seen` | `you`). Home is added in Settings by typing its address or a name; it is a place like
  any other (with no key it simply counts as a distinct place).
- `place_walks`: owner, two place ids (stored ordered), minutes, `source` (`maps` | `you`). The
  estimate is never stored; it is what's used when no row exists.
- **Pairs in use** are computed, not stored: the pairs of consecutive placed items (and Home) in the
  window from 7 days ago to 14 days ahead, read when Settings → Places or a calendar page loads.
  Settings lists those plus any pair with a stored row.
- Places are created from event locations when events are read for a page (server side, idempotent
  upsert by key), not during sync, so sync stays untouched.
- **Settings → Places** lists places (Home first), lets the student rename one, set Home, and see or
  change the walking minutes between each pair Orbit has used, each marked "estimate", "from maps"
  or "yours". Lede: "Orbit adds the walk before anything that's somewhere else and tells you when to
  leave. Fix any time that's off."

### Map service (optional)

- Port in the application layer: `geocode(text, near) → {lat, lng} | null` and
  `walkingMinutes(pairs) → minutes[]`. Adapter: OpenRouteService (geocode search with a focus point;
  matrix, profile foot-walking). A null adapter is used when `OPENROUTESERVICE_API_KEY` is unset.
- With a key **and Home set**: Home's address is geocoded first; each other place is geocoded once,
  steered toward Home (focus point, and a result more than 25 km from Home is rejected as a wrong
  match); minutes for a pair in use that has no row are fetched once and stored with `source: maps`.
  Without Home, no lookups run (estimates only), so a bare "Richards Hall" never resolves to another
  city. Lookups run on the server after a page's data is read and never block rendering; the next
  render uses them. Settings → Places credits OpenStreetMap when map data is shown.
- Only location text and Home's address leave Orbit, never titles or notes. Failures log an error
  code only. The key is server-only. Data and privacy says what is sent when the key is on.
- The student's own minutes always win over the service's.

### On the calendar

- **Today:** meals as short blocks in the prototype's "auto" style, labelled with the meal name
  (and "Moved from 6:30pm", "Late dinner, after Rehearsal" when relevant); walks are not blocks:
  the block after a walk shows "Leave 5:40, 12 min walk" (estimate: "Leave 5:40, about 15 min";
  tight: "Leave 5:40, you'd be late"), as the prototype's `.lv`. The Now strip gains "Leave at …"
  for the next walk that hasn't started. Wind-down is a faint band.
- **Week:** meals only, as the prototype.
- **Missing meals** are not drawn; the notice covers them.
- **Interaction:** tap a meal → a small card: "Ate it" / "Skipped" / "Back to Orbit's time" (when
  pinned). Drag a meal to move it (stored as a moved override for that day). Each change toasts
  with Undo. Same on past days, to record what happened. Basics can't be resized or deleted.
- **Live re-plan:** the browser recomputes basics from the editor's current view (including pending
  drags and edits), so meals and leave notes move immediately; basics keep their `key` across
  renders so the existing re-plan motion (FLIP) glides them, respecting reduced motion.

### Scheduling

The 4a slot finder's busy set (`busyRanges`) adds the day's meals (not missing or skipped) and
walks, so Schedule and the add bar's "first free time" avoid them. Its window ends at
min(22:00, "No heavy work after"). A typed exact time may land on a meal; the meal then moves.

### From Orbit notices

Rule generators in a new `notices` domain module, computed for the day shown on Today (today and
future days; none on past days):

| Notice | When | Fix (one tap, Undo) |
|---|---|---|
| "There's no time for <meal> today" | a meal is `missing`, its window hasn't ended, and Protect meals is on | if an Orbit-created event or task block ends inside the meal's window and ending it up to 30 min earlier would open 30 free minutes: "End <title> at <t>, eat at <t2>"; else "Add a snack at <t>" at the latest free 15 minutes before the next item of 90+ min, if any |
| "<Meal> moved to <t>" | `moved` or `late`, not skipped, Protect meals on | none ("Got it"); body names what runs through the usual time, and the next walk if one starts within an hour |
| "You skipped <meal>" | marked skipped, and an item of 90+ min starts later that day | "Add a snack at <t>" (latest free 15 min before it) |
| "You'd be late to <title>" | a `tight` walk that hasn't started | none ("Got it"); body: "The walk to <place> takes <n> minutes, and <title> starts at <t>." |
| "<title> runs past <cutoff>" | an event or task block in an academics, career or projects area ends after "No heavy work after" | Orbit-created event or task block: "End it at <cutoff>"; imported: none ("Got it") |

- **Fixes change only what the student made in Orbit** (events with no `origin`, and task blocks),
  one occurrence at a time. Imported Google and Canvas events are editable, but a class or a
  deadline doesn't really end earlier because Orbit's copy does, so they get no fix.
- Fix times are never in the past: a snack or "eat at" time must start after `now`, else the fix
  isn't offered.
- A snack the student adds is an ordinary Orbit event titled "Snack" (15 min, no area); after that
  it's theirs.
- Side column on Today, above Not scheduled yet, paged "1 of 3" with ‹ › buttons, as the
  prototype's `.sugg`; buttons: the fix, then "Not now" (or "Got it" with no fix).
- Dismissing stores `notice_dismissals` (notice id = basic key or event id + kind, local date); a
  dismissed notice stays gone for that day.
- Notices are rules, not AI: they show with Ask Orbit off.
- Copy is neutral and built only from times, places and titles on the calendar.

### Suggestion log

`suggestion_log` starts here (parent spec §6.2): one row per notice fix tapped (`accepted`) or
"Not now" (`dismissed`), with kind (`meal_fix`, `snack`, `end_late`), area, weekday, hour, date.
Never titles or location text.

### Data, privacy, deletion

New tables: `routine_settings`, `places`, `place_walks`, `basic_overrides`, `notice_dismissals`,
`suggestion_log`. Each is owner-scoped with RLS (`TO authenticated`, ownership predicate, `WITH
CHECK` on writes), deleted with the account, and included in the export. Application-layer
ownership checks on every action (override, dismiss, rename place, set walk minutes, set Home,
routine save, notice fix).

## 5. Left to the builder

- Module boundaries beyond `basics` and `notices` (where place grouping and the map port live).
- How the browser gets routine, places and walks (layout or page props), as long as the profile
  zone is used, never the browser's.
- Exact visual details not in the prototype (the meal card, the wind-down band), matching its look.
- When to run map lookups (after render, in a route, or with sync), as long as rendering never
  waits on them and failures are invisible except as estimates.
- Normalization edge cases for place keys beyond the examples, with tests.

## 6. Testing

- **Domain tables:** `planBasics` (meals nearest usual, windows, late dinner, missing, overrides,
  walks from Home, online and placeless items, tight walks, wind-down after midnight, DST days, zone
  ≠ browser), place-key normalization, every notice rule and its fix.
- **Integration:** RLS for each new table with two users; routine save; overrides; dismissals;
  places upsert idempotency; map adapter against recorded response fixtures (no live calls),
  including the 25 km rejection and no lookups without Home.
- **Component:** meals drawn on Today and Week; leave notes; live re-plan on a pending drag; the
  meal card actions; the notice pager.
- **E2E (browser Tokyo, profile New York):** lunch appears around a class with no setup; dragging an
  event over dinner moves dinner with "Moved from"; skipping a meal and Undo; a notice fix with Undo;
  a leave note between two buildings.

## 7. Amendments to the parent spec

- §8 Stage 5: Slipping moves to Stage 6 (with habits on Areas).
- §5 Autopilot: "snack before practice" and "late dinner after practice" become general behaviors
  (late dinner when dinner can't fit; a snack offered when a meal can't fit or is skipped).
- §5 Settings → Routine: "Orbit noticed" suggestions move to Stage 6.
- §5 Settings → Places: walking minutes come from a map service (OpenRouteService) when a key is
  set and Home is set, otherwise an estimate; the student can fix any.
- §5 Today: From Orbit notices show with Ask Orbit off (they are rules).
