import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { OpenRouteServiceClient } from "@/infrastructure/maps/openrouteservice-client";

const fixture = (name: string) =>
  readFileSync(`tests/fixtures/openrouteservice/${name}.json`, "utf8");
const KEY = "test-key-do-not-leak";
const A = { lat: 40.75, lng: -73.98 };
const B = { lat: 40.76, lng: -73.97 };
const C = { lat: 40.77, lng: -73.96 };

function client(respond: () => Response | Error) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl = async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const r = respond();
    if (r instanceof Error) throw r;
    return r;
  };
  return { calls, maps: new OpenRouteServiceClient(KEY, fetchImpl as typeof fetch) };
}
const ok = (body: string) => () => new Response(body, { status: 200 });

describe("OpenRouteServiceClient", () => {
  it("geocodes to lat/lng (the API sends lon first) with the focus point and key header", async () => {
    const { maps, calls } = client(ok(fixture("geocode-search")));
    expect(await maps.geocode("Some Hall", A)).toEqual({ lat: 40.7484, lng: -73.9857 });
    const url = new URL(calls[0]!.url);
    expect(url.pathname).toBe("/geocode/search");
    expect(url.searchParams.get("focus.point.lat")).toBe("40.75");
    expect(url.searchParams.get("focus.point.lon")).toBe("-73.98");
    expect(url.searchParams.get("size")).toBe("1");
    expect(new Headers(calls[0]!.init.headers).get("authorization")).toBe(KEY);
    expect(calls[0]!.url).not.toContain(KEY);
  });

  it("omits the focus point without near, and returns null for no match", async () => {
    const { maps, calls } = client(ok(fixture("geocode-empty")));
    expect(await maps.geocode("Nowhere", null)).toBeNull();
    expect(new URL(calls[0]!.url).searchParams.has("focus.point.lat")).toBe(false);
  });

  it("turns the matrix into minutes rounded up, null where unknown", async () => {
    const { maps, calls } = client(ok(fixture("matrix-three-locations")));
    const minutes = await maps.walkingMinutes([
      { from: A, to: B }, // 601 s -> 11
      { from: B, to: C }, // null
      { from: C, to: A }, // 1490 s -> 25
    ]);
    expect(minutes).toEqual([11, null, 25]);
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({
      locations: [
        [-73.98, 40.75],
        [-73.97, 40.76],
        [-73.96, 40.77],
      ],
      metrics: ["duration"],
    });
    expect(calls[0]!.url).toBe("https://api.openrouteservice.org/v2/matrix/foot-walking");
  });

  it("clamps to 1 to 180 minutes", async () => {
    const { maps } = client(
      ok(
        JSON.stringify({
          durations: [
            [0, 1, 99999],
            [0, 0, 0],
            [0, 0, 0],
          ],
        }),
      ),
    );
    expect(
      await maps.walkingMinutes([
        { from: A, to: B },
        { from: A, to: C },
      ]),
    ).toEqual([1, 180]);
  });

  it("returns null or nulls on non-200, bad shape, and network errors, without the key", async () => {
    for (const respond of [
      () => new Response("{}", { status: 403 }),
      () => new Response('{"nope":1}', { status: 200 }),
      () => new Error(`connect failed with ${KEY} Some Hall`),
    ]) {
      const { maps } = client(respond);
      expect(await maps.geocode("Some Hall", null)).toBeNull();
      expect(await maps.walkingMinutes([{ from: A, to: B }])).toEqual([null]);
    }
  });
});
