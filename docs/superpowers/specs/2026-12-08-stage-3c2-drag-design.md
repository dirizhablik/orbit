# Stage 3c-2: Drag to create, move and resize (design)

Approved parent: `2026-12-07-stage-3b-orbit-calendar-design.md` §2 3c. The split comes from `2026-12-08-stage-3c1-editing-design.md` §2, which lists 3c-2 as drag create, move and resize, with 15-minute snaps, Undo after each, and re-plan motion. Visual and behavioural reference: `docs/design/prototype.html`, section "calendar editing, like Google Calendar" (the `pointerdown`/`pointermove`/`pointerup` handlers and `snap`).

## 1. Intent

3c-1 made every event editable through a card. 3c-2 makes the calendar feel like a calendar:
- drag on empty time to make an event exactly as long as you drag;
- drag a block to a new time (or a new day on Week);
- drag its bottom edge to change when it ends.

This should work with a mouse and with a finger, because the developer moves and creates events on their phone too.

**Success:** the developer can block "gym 5–6:30" by dragging once, push a meeting to Thursday by dragging it across, and stretch a study block by 45 minutes. This works on the laptop and on the phone, and every move can be undone.

## 2. Goals, non-goals, anti-goals

**Goals**

- **Create by dragging.**
  - Press on empty time on the Today or Week timeline and drag.
  - A ghost block follows in 15-minute steps, labelled with its times ("2:00 to 3:15"). Dragging upward works: start and end swap.
  - The minimum length is 15 minutes.
  - On release, the 3c-1 card opens for that time range, with the title focused, and the area comes from the title rules.
  - From there, 3c-1 rules apply: closing with an empty title discards it, otherwise "Event added · Undo".
  - A press that doesn't move (a click) keeps the 3c-1 behaviour: a 1-hour event at the half hour.
  - Create stays within one day's column.
- **Move by dragging.**
  - Drag a block; it keeps its length and snaps to 15 minutes. While dragging, its label shows the new times.
  - On Week it can be dropped on another day.
  - On release it saves at once, with no card, and a toast: "Moved Gym to 3:15pm", or "Moved Gym to Thu 3:15pm" when the day changed, with Undo.
  - If it lands on another event, the toast adds ". It overlaps Databases." (the first overlapping event by start; which events count is in §4).
- **Resize by dragging the bottom edge.**
  - The end snaps to 15 minutes, and an event is at least 15 minutes long.
  - On release it saves, with the toast "Databases now ends at 4pm" and Undo, plus the same overlap suffix as a move.
- **Repeating events:** dragging one date moves or resizes that date only, through the same occurrence-to-exception path the card uses. Moving an occurrence to another day keeps its original-start link.
- **Imported events** drag like any other.
- **Touch (developer's pick, §3):** on a touchscreen, every drag starts with press and hold.
  - Hold a finger still for about half a second, then drag. This applies on a block (move), on its bottom edge (resize) or on empty time (create).
  - The held block lifts visibly (shadow, slight scale), and the time label shows at once, because iPhone Safari has no vibration.
  - A finger that moves before the hold completes scrolls, as now.
  - A quick tap on empty time on a touchscreen only closes an open editor. It no longer creates an event, so a stray tap while scrolling never makes one. The "New event" button stays as the tap-to-create path.
  - A tap on a block still opens it.
  - A hold that completes and is released without dragging:
    - on empty time, it makes the 1-hour event at the half hour and opens the card, as a mouse click does. This is the touch way to create without dragging.
    - on a block, it drops the lift and does nothing.
- **Motion:** after a drop, an Undo or a refresh, blocks whose position changed slide from their old place to the new one (FLIP) instead of jumping. With `prefers-reduced-motion`, they jump.
- **Cancel:** Escape or a system pointer cancel during a drag puts everything back. Nothing is saved.
- **Fix carried from 3c-1:** a resize (end-only change) never moves the start. That includes an event starting in the repeated 1 a.m. hour on the fall-back day. This removes the `shortcut:` in `draft.ts` `timingOf`.

**Non-goals (3c-2)**

- Dragging in the all-day row, on Month, or between the all-day row and the timeline.
- Dragging the top edge.
- Dragging due items (Canvas tasks).
- Creating across days by dragging sideways.
- Moving a whole series ("this and following / all" is 3d).
- Keyboard dragging. Keyboard users change times in the card, which already exists.
- Writing anything to Google or Canvas.

**Anti-goals**

- A swipe meant to scroll that moves or creates an event.
- A drop that saves something other than what the label showed.
- An edit lost silently: drags use the 3c-1 save path, with its pending overlay, Retry and Undo.
- Jank: the dragged block must follow the pointer without re-rendering the calendar on every move.

## 3. Approaches

**Touch (developer picked 1)**

1. **Press and hold, then drag.** Chosen. It is one rule ("on a touchscreen, hold first"), matches Google Calendar and Apple Calendar on phones, and keeps scrolling safe. The cost: it needs a visible lift because there is no haptic feedback on iPhone, and the tap-to-create path on phones moves to the "New event" button.
2. **Tap to select, then drag handles.** Tap already opens the editor in 3c-1, so tap would need a second meaning, and creating on empty time isn't covered.
3. **Drag on desktop only.** Rejected: the developer expects to drag with a finger.

**Implementation (designer's call)**

- **In-house Pointer Events, as the prototype does.** Chosen. One pointer model covers mouse, pen and touch. It needs no dependency, and the prototype already pins the behaviour.
- **A drag library (dnd-kit).** Rejected: it adds a dependency and is built for list and sortable drag-and-drop, not time-grid geometry with snapping. It doesn't remove the hold, snap or zone logic Orbit needs anyway.

## 4. Decided

- **Thresholds:**
  - Mouse: a drag starts after 5 px of movement; less is a click.
  - Touch: the hold is 500 ms. More than 10 px of movement before then cancels the hold, and the gesture scrolls.
  - While a touch drag is active, the page doesn't scroll (`touch-action` and `preventDefault` on the active pointer only).
- **Snapping:** 15 minutes, in the profile zone's wall time (what the timeline draws).
  - Week uses its own pixels per minute (0.6), Today uses 1.
  - Move keeps the start within the visible day: from the timeline's first minute to 23:45. The duration never changes, so the end may pass midnight.
  - Resize keeps the end within the segment's day (24:00 at most), and at least 15 minutes after the start.
- **Saving:**
  - A move or resize is one `update` with a timing patch, through the 3c-1 editor provider: pending overlay, failure toast with Retry, and Undo with the server-made undo payload.
  - No server or database change is expected. `updateEvent` already takes timing patches for one-offs, exceptions and occurrences.
  - A timed event keeps its own `time_zone`; wall times convert with `wallTimeToInstant` in the profile zone, as the card does.
- **DST:** a snapped time that falls in the spring-forward gap moves forward (as `wallTimeToInstant` does).
  - Resize keeps the stored start instant untouched.
  - Move recomputes the start from the dropped wall time and keeps the duration in absolute minutes.
- **What can be dragged:**
  - Timed event blocks whose start is on the day being shown.
  - A block continued from the previous day (clipped at the top), such as the morning of a sleep block, moves the whole event by the drag's distance. A block continued from further back can't be moved; a press on it opens the card. (Changed after testing: the morning is the part people grab.)
  - The resize handle appears only on the segment that holds the end. For an overnight event that is the continued segment.
  - A block still being created (a pending create) can't be dragged.
- **Editor interplay:** starting a drag closes and saves any open card or panel first, as opening another event does.
  - A drag-create opens the card when released.
  - A drag that moves less than the threshold is a click, so 3c-1 behaviour holds.
- **Auto-scroll:** while dragging near the top or bottom edge of the scrolling area, it scrolls so the whole day is reachable.
- **Copy (verbatim):**
  - "Moved <title> to <time>".
  - "Moved <title> to <Ddd> <time>" when the day changed.
  - "<title> now ends at <time>".
  - Overlap suffix ". It overlaps <title>."
  - An untitled event reads "it" / "It".
  - Times follow the profile's time format.
  - The ghost label reads "<start> to <end>".
- **Overlap:** a move or resize reports the first other timed, busy, not-cancelled event on the drop day whose time range overlaps (half-open), by start. All-day events, free events and due items don't count.
- **Undo:** one Undo per drag, the last operation only, as in 3c-1.
- **Accessibility:** dragging is a pointer enhancement. The result is announced through the existing `aria-live` toast. Blocks stay buttons, the resize handle is not a separate tab stop, and the card remains the keyboard path.

### Settled after the builder check (designer's calls)

- **Overnight events:** a move keeps the duration and lets the end pass midnight (start clamped to 23:45 at most). The continued segment on the next day can be resized and moved; a move up stops while 15 minutes still show on that day.
- **Touch hold then release:** on empty time, it creates the 1-hour event and opens the card. On a block, it does nothing.
- **Overlap suffix:** on moves and resizes alike. Only timed, busy, not-cancelled events on the drop day count.
- **Touch detection:** per gesture, by `pointerType`, so a laptop with a touchscreen still drags immediately with a mouse.
- **Scroll lock on iPhone:** once a hold completes, scrolling is stopped with a non-passive `touchmove` listener as well as `touch-action`, and this is checked on a real phone, not only in the emulator.

## 5. Left to the builder

- Lift, ghost and handle styling, following the prototype (`.rz`, `.ghost`, `.lifted`, the `caldrag` cursor).
- The touch handle's hit size.
- Auto-scroll speed.
- FLIP timing.
- File names, and how the provider exposes "save this timing" (for example a `reschedule(item, timing)`).

## 6. Testing

- **Unit:**
  - Snapping, and the pixel → minute → instant conversion at 1 and 0.6 px/min.
  - Clamping at 00:00, at 24:00 and at the timeline start.
  - Create with start and end swapped when dragging up; the 15-minute minimum.
  - Move across days on Week.
  - DST: the spring-forward gap, and a fall-back repeated-hour start kept on resize.
  - A profile zone different from the machine zone.
- **Component:**
  - The mouse threshold: a click still creates 1 hour or opens the card.
  - Touch: a hold under 500 ms or a move over 10 px does nothing; a hold then drag moves.
  - A drop saves once with the right patch, and the toast copy matches, including the overlap and other-day forms.
  - Undo restores.
  - Escape cancels with no save.
  - A drag-create release opens the card with that range.
  - A clipped block can't be dragged.
  - A pending create can't be dragged.
  - Reduced motion: no animation.
- **E2E (Playwright, mouse and a touch-emulated phone):**
  - Drag to create, type a title, close, reload: it's there with the dragged length.
  - Move a block to another day on Week, then Undo.
  - Resize, then reload: the end is kept.
  - On the phone: a swipe scrolls without changing anything; hold and drag moves.
