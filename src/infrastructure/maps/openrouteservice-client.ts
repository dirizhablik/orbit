import "server-only";
import { z } from "zod";
import type { LatLng, MapService } from "@/modules/basics/application/ports";

const API = "https://api.openrouteservice.org";
const TIMEOUT_MS = 5_000;

const GeocodeSchema = z.object({
  features: z.array(
    z.object({ geometry: z.object({ coordinates: z.tuple([z.number(), z.number()]) }) }),
  ),
});
const MatrixSchema = z.object({ durations: z.array(z.array(z.number().nullable())) });

/**
 * OpenRouteService over fetch. Every failure (network, status, shape, timeout) is null: errors
 * could carry the key or a place, so none are thrown or logged from here.
 */
export class OpenRouteServiceClient implements MapService {
  constructor(
    private readonly apiKey: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private async call<T>(
    schema: z.ZodType<T>,
    url: string,
    init: RequestInit = {},
  ): Promise<T | null> {
    try {
      const res = await this.fetchImpl(url, {
        ...init,
        headers: { ...init.headers, Authorization: this.apiKey },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (res.status !== 200) return null;
      const parsed = schema.safeParse(await res.json());
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  async geocode(text: string, near: LatLng | null): Promise<LatLng | null> {
    const q = new URLSearchParams({ text, size: "1" });
    if (near) {
      q.set("focus.point.lat", String(near.lat));
      q.set("focus.point.lon", String(near.lng));
    }
    const body = await this.call(GeocodeSchema, `${API}/geocode/search?${q}`);
    const at = body?.features[0]?.geometry.coordinates;
    return at ? { lat: at[1], lng: at[0] } : null;
  }

  async walkingMinutes(pairs: Array<{ from: LatLng; to: LatLng }>): Promise<Array<number | null>> {
    const nones = pairs.map(() => null);
    if (pairs.length === 0) return nones;
    const index = new Map<string, number>();
    const locations: Array<[number, number]> = [];
    const at = (p: LatLng) => {
      const k = `${p.lng},${p.lat}`;
      if (!index.has(k)) index.set(k, locations.push([p.lng, p.lat]) - 1);
      return index.get(k)!;
    };
    const ij = pairs.map((p) => [at(p.from), at(p.to)] as const);
    const body = await this.call(MatrixSchema, `${API}/v2/matrix/foot-walking`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ locations, metrics: ["duration"] }),
    });
    if (!body) return nones;
    return ij.map(([i, j]) => {
      const seconds = body.durations[i]?.[j];
      return seconds === undefined || seconds === null
        ? null
        : Math.min(180, Math.max(1, Math.ceil(seconds / 60)));
    });
  }
}
