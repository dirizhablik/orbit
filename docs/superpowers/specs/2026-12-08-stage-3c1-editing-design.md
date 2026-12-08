# Stage 3c-1: Editing events (design)

Approved parent: `2026-12-07-stage-3b-orbit-calendar-design.md` §2 3c. This document gives the detail for the first half of 3c and amends one line of the parent (see §7).

## 1. Intent

Since 3b, every event belongs to Orbit, so edits stick: sync never overwrites or brings back what the developer changes. 3c-1 is the part that makes Orbit usable as the only calendar:

- open any event and change it;
- make new events;
- delete events.

All of this happens in Orbit, and nothing is written to Google or Canvas.

**Success:** the developer can fix a class's room, add a meeting link to an imported meeting, block an hour for gym, or remove a cancelled lecture. All of it happens from Today or Week, without leaving the screen.

## 2. Split

3c ships in two branches, as the developer chose:

- **3c-1 (this design):**
  - the editing card and the editable side panel, with every field;
  - click to create;
  - delete;
  - Undo;
  - "this event only" for repeating events.
- **3c-2 (later):**
  - drag on empty space to create;
  - drag a block to move it, across days on Week;
  - drag the bottom edge to resize;
  - 15-minute snaps, with Undo after each;
  - FLIP re-plan motion.

## 3. Goals, non-goals, anti-goals

**Goals**

- **Open the card:** click an event block (or press Enter on a focused block) on Today, Week or Month. A card opens next to it, with every field editable in place.
- **Save on close (developer's pick, §4):** the card collects the changes and saves them all at once when it closes, however it closes: the ✕, Escape, a click outside it, opening another event, or leaving the page. A toast follows: "Event updated · Undo". Undo puts the event back exactly as it was when the card opened. Closing with no changes saves nothing and shows no toast.
- **Create:** click empty time on the Today or Week timeline. That makes a new 1-hour event starting at the half hour under the pointer (in the profile zone), opens the card with the title focused, and fills the area from the title rules if they match. Closing the card with an empty title discards the event. Otherwise it is saved, with the toast "Event added · Undo", where Undo deletes it.
- **Fields:**
  - title;
  - date, with start and end times, or all day (start and end dates);
  - area;
  - location;
  - meeting link (new);
  - notes;
  - busy or free.

  The repeat rule is shown as text ("Weekly on Monday") but is not editable until 3d.
- **Meeting link** is a new field:
  - The block and the card show a join button that opens the link in a new tab in one click.
  - Google imports fill it from the event's video-call link. This applies only to new imports: already-imported events are never changed.
- **Repeating events:** any change to an occurrence changes that date only. This includes deleting it.
- **Delete:** removes a one-off or exception, or just that date of a repeating event, with the toast "Event deleted · Undo".
- **Side panel:**
  - "Open details" on the card moves the same editor into the side panel: the right column on Today, a sheet on Week. The panel has more room for notes and shows "From …".
  - It saves the same way: when it closes or another event is opened.
- **Phone:** tapping an event opens the existing bottom sheet with the same editor. There is no floating card on a phone.
- **Imported events** are edited like any other.
- **Due items** (Canvas tasks) still open the read-only panel. Tasks become editable in Stage 4.

**Non-goals (3c-1)**

- Drag interactions (3c-2).
- Editing the repeat rule.
- "This and following / All events".
- Deleting a whole series (3d).
- Creating on Month or in the all-day row: click-create is on the Today and Week timelines only. Month cells open existing events.
- Writing anything to Google or Canvas.
- Changing which calendar an event belongs to.

**Anti-goals**

- An edit that a later sync overwrites or brings back.
- Edits lost silently. The only accepted loss is closing the browser tab while a card has unsaved changes.
- Any write to Google or Canvas.
- Personal content (titles, notes, links, locations) in logs.

## 4. Approaches (developer picked 2)

1. **Save each change as you make it.** Per-field server writes with optimistic UI; Undo restores the snapshot. Nothing is lost on a crash, but there are many small writes, and the calendar moves while the user is still typing.
2. **Collect changes in the card and save once on close. Chosen.** One write per edit session, and a simple mental model ("closing saves"). The cost is that closing the browser tab mid-edit loses that edit; every other way of closing saves.
3. **A client data library (TanStack Query).** It gives fine control over caching and retries, but it is a new dependency and a second data path beside Orbit's server-component loading. Nothing in 3c needs it.

## 5. Decided

- **Saving:** a server action per operation (create, update, delete, restore), following `settings/actions.ts`. After a successful save the calendar re-renders from the server (`revalidatePath` or `router.refresh`, the builder chooses). While a save is in flight, the block shows the saved values so it doesn't flicker back.
- **Save failure:** a save that fails keeps the user's values. A toast reads "Couldn't save · Retry", and Retry sends the same change again. Nothing is silently dropped.
- **Card:** built on the Radix popover already in `radix-ui`. It is a dialog with focus inside it. Escape closes it and saves; focus then returns to the block.
- **Toast:** a small in-house toast, one at a time, about 6 seconds, with an Undo or Retry button. It uses `aria-live="polite"` and adds no new library.
- **Data:**
  - **Meeting link:** a new migration adds `events.meeting_link text`. It must be `http://` or `https://`, at most 2,048 characters, and validated with Zod at the action boundary and with a check constraint.
  - **Area:** a user edit to the area sets `area_set_by_user = true`, so a calendar's default area no longer recolours that event.
  - **Edited events:** every user edit bumps `updated_at` through the existing trigger, so the event counts as edited. An edited Canvas copy is therefore never replaced by its Google twin.
- **An occurrence of a series:**
  - Editing it creates an exception row: `recurring_event_id` and `original_start` are set, with the edited fields. If an exception already exists, that row is updated.
  - Deleting it creates or updates a cancelled exception.
  - `CalendarItem` gains the ids this needs: the event id, the series id and the original start. The builder chooses the exact field names.
- **Deleting an imported event:** the `imports` row stays, with `event_id` set to null, so sync never brings the event back (3b rule). Undo restores the event with its original id and re-links its `imports` row. An undone delete must not look "unedited", so a restored Canvas copy is never replaced by its Google twin.
- **Validation:**
  - the end is after the start (all-day end date is exclusive);
  - title at most 500 characters (the existing constraint); location at most 500;
  - notes at most 10,000;
  - an empty title on an existing event reverts to the old title instead of saving an empty one.
- **Authorization:**
  - Every action resolves the actor and checks ownership in the application layer.
  - RLS (`TO authenticated`, owner predicate, `WITH CHECK`) enforces it again in the database.
- **Layers:**
  - A new `src/modules/events/application/` holds the editing use cases and the port they need. The port is either an `EventRepository` moved out of integrations or a new editing port, the builder chooses.
  - Components call server actions only.
  - The domain stays pure: ids and the clock are passed in.

### Settled after the builder check (designer's calls)

- **All-day on one date of a series:** "All day" can't be switched on a single occurrence. The database requires an exception to keep its series' kind (timed or all-day). The control is disabled on occurrences, with the hint "Change all events in 3d". It stays editable on one-offs.
- **Time zone:** the card shows and edits times in the profile zone, which is what the calendar shows. An edited event keeps its own `time_zone`, because series expand in it. New events get the profile zone. "Viewer zone" means the profile zone everywhere.
- **Deleting an exception:** this sets `cancelled = true` on it. Exceptions are never hard-deleted, because that would bring the original occurrence back. Undo sets `cancelled` back to false.
- **Meeting link on import:** Google's `hangoutLink`, or else the first `conferenceData.entryPoints` entry of type `video`. `import_events` is recreated in a new migration so the column is copied. An exception made from an occurrence copies every field of its series, the link included, then applies the edit.
- **Undo of a delete:** a restore that leaves the event counted as edited (`updated_at > created_at`), so a restored Canvas copy is never replaced by its Google twin. One `restore_event` RPC, or insert-then-touch; the builder chooses. Undo of an edit also leaves the event edited. That is accepted: the user touched it.
- **What a save sends:** only the changed fields, as a patch. Undo writes those same fields back to their values from when the card opened, and leaves other fields alone. The last write wins: with one user, two tabs editing the same event at once isn't worth a conflict state.
- **Where the editor lives:** the editor state and any save that is still pending live in a provider in the app layout, above the routes. A save started by a navigation or by opening another event therefore finishes, and its toast still shows.
- **Toasts:** one at a time; the newest replaces the old, and with it the old Undo. Undo covers the last operation only. A "Couldn't save · Retry" toast stays until it is retried or dismissed, and isn't replaced by a newer success toast.

## 6. Left to the builder

- The card's exact layout. It follows `docs/design/prototype.html` and the 3a/3b look; §3's field list is complete.
- Its placement: beside the block, flipping to the other side near an edge.
- Picker widgets for date and time.
- Action and file names.
- Whether create and update share one action.
- How the block shows the join button at small sizes.

## 7. Amendment to the parent spec

Parent §2 3c says "each change saves as you go". That changes to "changes save together when the card or panel closes".

## 8. Testing

- **Unit (domain/application):**
  - update of a one-off;
  - occurrence edit creates an exception, and a second edit updates it;
  - occurrence delete gives a cancelled exception;
  - restore after delete re-links the import;
  - area edit sets `area_set_by_user`;
  - validation errors;
  - another user's event is refused.
- **Integration:**
  - `meeting_link` check constraint;
  - owner B can't update or delete A's events;
  - delete then restore keeps the imports link;
  - an edited Canvas copy is not replaced by a later Google import.
- **Component:**
  - card opens with fields;
  - edits save once on close;
  - Escape and outside-click save;
  - empty new title discards;
  - Undo restores;
  - failure keeps values and offers Retry;
  - join button opens the link;
  - due items stay read-only.
- **E2E:**
  - click empty time, type a title, close, and see the event after reload;
  - edit an imported event, sync again, and the edit stays;
  - delete one date of a series and Undo.
- **Time:** create and edit across the DST change (2026-11-01), with a viewer zone different from the server zone.
