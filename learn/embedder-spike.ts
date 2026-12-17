// Throwaway spike (not committed): cold load time and similarity sanity for candidate models.
// Run: node learn/embedder-spike.ts <model-id> [dtype]
import { env, pipeline } from "@huggingface/transformers";

const model = process.argv[2] ?? "Xenova/all-MiniLM-L6-v2";
const dtype = (process.argv[3] ?? "q8") as "q8";
env.cacheDir = new URL("../models/", import.meta.url).pathname;
env.localModelPath = env.cacheDir;
env.allowRemoteModels = process.env.ALLOW_REMOTE === "1";

const t0 = performance.now();
const extract = await pipeline("feature-extraction", model, { dtype });
const loadMs = performance.now() - t0;

const texts = [
  "deadlift session",
  "Gym",
  "School",
  "problem set 6",
  "Friends",
  "problem set 5",
  "dinner with Sam",
  "Family",
  "Work",
  "team standup",
  "Health",
  "dentist",
];
const t1 = performance.now();
const out = await extract(texts, { pooling: "mean", normalize: true });
const embedMs = performance.now() - t1;
const v = out.tolist() as number[][];
const idx = (t: string) => texts.indexOf(t);
const cos = (a: string, b: string) => v[idx(a)]!.reduce((s, x, i) => s + x * v[idx(b)]![i]!, 0);
const pairs: Array<[string, string]> = [
  ["deadlift session", "Gym"],
  ["deadlift session", "School"],
  ["problem set 6", "School"],
  ["problem set 6", "Friends"],
  ["problem set 6", "problem set 5"],
  ["problem set 6", "deadlift session"],
  ["dinner with Sam", "Friends"],
  ["dinner with Sam", "Family"],
  ["team standup", "Work"],
  ["dentist", "Health"],
];
console.log(JSON.stringify({ model, dtype, dims: v[0]!.length, loadMs: Math.round(loadMs), embedMs: Math.round(embedMs) }));
for (const [a, b] of pairs) console.log(`${cos(a, b).toFixed(3)}  ${a} ~ ${b}`);
