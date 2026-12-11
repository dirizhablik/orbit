import { existsSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { createLocalEmbedder, LOCAL_EMBEDDER_MODEL_FILE } from "@/infrastructure/ai/local-embedder";

// The model arrives with `pnpm install` (scripts/fetch-embedder-model.mjs); a failed download skips.
const modelMissing = !existsSync(LOCAL_EMBEDDER_MODEL_FILE);
const cos = (a: number[], b: number[]) => a.reduce((sum, x, i) => sum + x * b[i]!, 0);

describe.skipIf(modelMissing)(
  "local embedder (skipped when the model files weren't fetched)",
  () => {
    const embedder = createLocalEmbedder();

    it("returns one unit-length vector per text, all the same length, in order", async () => {
      const texts = ["deadlift session", "Gym", "School"];
      const vectors = await embedder.embed(texts);
      expect(vectors).toHaveLength(3);
      for (const v of vectors) {
        expect(v).toHaveLength(vectors[0]!.length);
        expect(Math.sqrt(cos(v, v))).toBeCloseTo(1, 3);
      }
      const [alone] = await embedder.embed(["School"]);
      expect(cos(alone!, vectors[2]!)).toBeCloseTo(1, 3);
    });

    it('ranks "deadlift session" closer to Gym than to School', async () => {
      const [title, gym, school] = await embedder.embed(["deadlift session", "Gym", "School"]);
      expect(cos(title!, gym!)).toBeGreaterThan(cos(title!, school!));
    });

    // No candidate model put "problem set 6" nearer "School" than "Friends" (docs/decisions/2026-12-embedder.md),
    // so sorting leans on the user's examples: a sibling title must sit far closer than an unrelated one.
    it("puts a title next to its sibling example, far from an unrelated one", async () => {
      const [title, sibling, unrelated] = await embedder.embed([
        "problem set 6",
        "problem set 5",
        "deadlift session",
      ]);
      expect(cos(title!, sibling!)).toBeGreaterThan(0.8);
      expect(cos(title!, sibling!) - cos(title!, unrelated!)).toBeGreaterThan(0.4);
    });

    it("returns [] for no texts", async () => {
      expect(await embedder.embed([])).toEqual([]);
    });
  },
);

describe("local embedder without its model", () => {
  it("rejects every call as unavailable and logs only an error code, once", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const embedder = createLocalEmbedder({ modelsDir: "/nonexistent-orbit-models" });
    for (let i = 0; i < 2; i++) {
      await expect(embedder.embed(["anything"])).rejects.toMatchObject({
        name: "DomainError",
        code: "unavailable",
      });
    }
    expect(warn).toHaveBeenCalledOnce();
    expect(JSON.parse(String(warn.mock.calls[0]![0]))).toMatchObject({
      event: "ai.embedder_unavailable",
      code: "model_load_failed",
    });
  });
});
