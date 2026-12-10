"use client";

import { useState } from "react";
import {
  renamePlaceAction,
  setHomeAction,
  setWalkMinutesAction,
} from "@/app/(app)/settings/places-action";
import { walkBetween, type Place, type PlaceWalk } from "@/modules/basics/domain";
import type { PlaceId } from "@/modules/shared/domain";

const field =
  "h-8 rounded-md border bg-card px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";
const SOURCE_LABEL = { estimate: "estimate", maps: "from maps", you: "yours" } as const;

function WalkRow({
  a,
  b,
  walks,
  names,
  onResult,
}: {
  a: PlaceId;
  b: PlaceId;
  walks: PlaceWalk[];
  names: Map<PlaceId, string>;
  onResult: (ok: boolean) => void;
}) {
  const walk = walkBetween(a, b, walks);
  const [value, setValue] = useState(String(walk.minutes));
  const label = `${names.get(a)} to ${names.get(b)}`;

  async function commit() {
    const minutes = Number(value);
    if (minutes === walk.minutes) return; // tabbing past must not turn an estimate into "yours"
    const ok =
      Number.isInteger(minutes) &&
      minutes >= 1 &&
      minutes <= 180 &&
      (await setWalkMinutesAction({ a, b, minutes })).ok;
    if (!ok) setValue(String(walk.minutes)); // back to the saved minutes
    onResult(ok);
  }

  return (
    <li
      data-testid="walk-row"
      className="grid grid-cols-[minmax(0,1fr)_auto_5rem] items-center gap-3 border-t px-4 py-3 first:border-t-0"
    >
      <label htmlFor={`walk-${a}-${b}`} className="text-sm">
        {label}
      </label>
      <input
        id={`walk-${a}-${b}`}
        aria-label={label}
        type="number"
        min={1}
        max={180}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={() => void commit()}
        className={`${field} w-16 tabular-nums`}
      />
      <span className="text-xs text-muted-foreground">{SOURCE_LABEL[walk.source]}</span>
    </li>
  );
}

function PlaceRow({ place, onResult }: { place: Place; onResult: (ok: boolean) => void }) {
  const [name, setName] = useState(place.name);
  async function commit() {
    const next = name.trim();
    if (next === place.name) return;
    const { ok } = await renamePlaceAction({ id: place.id, name: next });
    if (!ok) setName(place.name); // back to the saved name
    onResult(ok);
  }
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-t px-4 py-3 first:border-t-0">
      <input
        aria-label={place.isHome ? "Home" : `Name of ${place.name}`}
        value={name}
        maxLength={200}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => void commit()}
        className={field}
      />
      <span className="text-xs text-muted-foreground">
        {place.isHome ? (place.address ?? "Home") : ""}
      </span>
    </li>
  );
}

export function PlacesPanel({
  places,
  walks,
  pairs,
}: {
  places: Place[];
  walks: PlaceWalk[];
  pairs: Array<[PlaceId, PlaceId]>;
}) {
  const home = places.find((p) => p.isHome);
  const [homeName, setHomeName] = useState(home?.name ?? "");
  const [address, setAddress] = useState(home?.address ?? "");
  const [notice, setNotice] = useState("");
  const report = (ok: boolean) => setNotice(ok ? "Saved" : "Check your entries and try again.");

  const names = new Map(places.map((p) => [p.id, p.name]));
  const ordered = [...places].sort(
    (x, y) => Number(y.isHome) - Number(x.isHome) || x.name.localeCompare(y.name),
  );
  // Pairs in use plus stored ones, each once; a pair with a missing place can't be named.
  const seen = new Map<string, [PlaceId, PlaceId]>();
  for (const [a, b] of [...pairs, ...walks.map((w): [PlaceId, PlaceId] => [w.a, w.b])])
    if (names.has(a) && names.has(b)) seen.set(`${a}|${b}`, [a, b]);
  const rows = [...seen.values()].sort(([a1, b1], [a2, b2]) =>
    `${names.get(a1)} ${names.get(b1)}`.localeCompare(`${names.get(a2)} ${names.get(b2)}`),
  );

  return (
    <div>
      <h2 className="mb-1 text-xl font-semibold tracking-tight">Places</h2>
      <p className="mb-4 text-sm text-muted-foreground">
        Orbit adds the walk before anything that&apos;s somewhere else and tells you when to leave.
        Fix any time that&apos;s off.
      </p>
      <h3 className="mb-2 text-sm font-medium">Home</h3>
      <form
        className="mb-4 flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void setHomeAction({ name: homeName, address }).then((r) => report(r.ok));
        }}
      >
        <input
          aria-label="Home name"
          placeholder="Name"
          value={homeName}
          maxLength={200}
          onChange={(e) => setHomeName(e.target.value)}
          className={field}
        />
        <input
          aria-label="Home address"
          placeholder="Address"
          value={address}
          maxLength={200}
          onChange={(e) => setAddress(e.target.value)}
          className={`${field} min-w-64`}
        />
        <button type="submit" className="h-8 rounded-md border bg-card px-3 text-sm font-medium">
          Set Home
        </button>
      </form>
      {ordered.length > 0 && (
        <>
          <h3 className="mb-2 text-sm font-medium">Places Orbit has seen</h3>
          <ul className="mb-4 rounded-xl border bg-card">
            {ordered.map((p) => (
              <PlaceRow key={`${p.id}:${p.name}`} place={p} onResult={report} />
            ))}
          </ul>
        </>
      )}
      {rows.length > 0 && (
        <>
          <h3 className="mb-2 text-sm font-medium">Walking times</h3>
          <ul className="mb-4 rounded-xl border bg-card">
            {rows.map(([a, b]) => (
              <WalkRow
                key={`${a}|${b}:${walkBetween(a, b, walks).minutes}`}
                a={a}
                b={b}
                walks={walks}
                names={names}
                onResult={report}
              />
            ))}
          </ul>
        </>
      )}
      {walks.some((w) => w.source === "maps") && (
        <p className="mb-2 text-xs text-muted-foreground">
          Walking times © openrouteservice.org, map data © OpenStreetMap contributors
        </p>
      )}
      <p role="status" className="text-sm text-muted-foreground">
        {notice}
      </p>
    </div>
  );
}
