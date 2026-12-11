# The embedder, and where it runs (Stage 6b, Task 1)

- **Date:** 2026-12-11
- **Decision:** `Xenova/all-MiniLM-L6-v2` (q8 ONNX, 384 dims, Apache-2.0) through
  `@huggingface/transformers` 4.3.2 (onnxruntime-node 1.30.0), **in-process in the Next server**.
  The Supabase `gte-small` fallback is not needed.
- **Code:** port `src/modules/area-guess/application/ports.ts` (`TextEmbedder`), adapter
  `src/infrastructure/ai/local-embedder.ts`, model fetch `scripts/fetch-embedder-model.mjs`,
  tracing in `next.config.ts`, test `tests/integration/local-embedder.test.ts`.

## Spike numbers

Measured on an Apple M2, Node 25, one fresh process per run (spike scripts in `learn/`, not committed).

| Model (q8)                     | Files | Cold `pipeline()` load | 12 short texts | deadlift~Gym / ~School | problem set 6~School / ~Friends | problem set 6~5 / ~deadlift |
| ------------------------------ | ----- | ---------------------- | -------------- | ---------------------- | ------------------------------- | --------------------------- |
| **Xenova/all-MiniLM-L6-v2**    | 23 MB | 158–164 ms             | 13–15 ms       | **0.444** / 0.183      | 0.158 / 0.216 ✗                 | **0.927** / 0.129           |
| Xenova/bge-small-en-v1.5       | 34 MB | 218–233 ms             | 17–18 ms       | 0.628 / 0.442          | 0.453 / 0.483 ✗                 | 0.850 / 0.503               |
| Xenova/gte-small               | 34 MB | 216–241 ms             | 17–21 ms       | 0.834 / 0.760          | 0.803 / 0.812 ✗                 | 0.931 / 0.796               |
| Xenova/paraphrase-MiniLM-L6-v2 | 23 MB | ~160 ms                | 16 ms          | 0.288 / -0.009         | -0.060 / 0.010 ✗                | 0.908 / 0.090               |

Importing `@huggingface/transformers` itself takes about 0.2 s more.

**Deployed size** (a real `next build`, Turbopack, with a temporary route that embeds one title, files
from the route's `.nft.json`, deduplicated by real path):

- Linux x64 (what Vercel builds and runs): onnxruntime-node binary 46.2 MB, model 23.7 MB,
  sharp + libvips 19.1 MB (transformers imports it; unused for text), transformers 7.5 MB,
  Next 1.5 MB, the rest under 1 MB: **about 99 MB unzipped**, against Vercel's 250 MB limit.
- Routes that don't use the embedder still carried the onnxruntime binary (about +47 MB, so about
  49 MB each) while the tracing include below was keyed to `/**`. Task 4 narrowed it (see below).
- Without care the trace is **353 MB** (every platform's onnxruntime binary), over the limit.

**Cold start in the built app** (`output: "standalone"` with the outer `node_modules` hidden, server
on a spare port): first request to the embedding route, which pays route load, the transformers
import, the model load and one embed, took **0.30 s** (three fresh processes: 0.30, 0.30, 0.31 s).
The very first load of a freshly copied native library on macOS took 1.9 s once (the OS scanning a
new binary), and then not again. Pass bar (≤ about 2 s) met with room; Vercel's CPUs are slower than
an M2, so expect a few hundred ms more there.

## Why MiniLM-L6-v2

- Smallest of the candidates (23 MB) and fastest to load.
- Widest spread between a right and a wrong match. gte-small and bge-small squeeze every pair into
  a narrow band (gte-small: 0.76–0.93 for everything), which makes fixed thresholds brittle.
- Apache-2.0, a standard sentence-transformers model, ONNX export maintained by Xenova.

## What the model can't do, and what the test checks instead

The brief's check `cos("problem set 6", "School") > cos("problem set 6", "Friends")` **failed for all
four models**. A bare area name like "School" carries too little meaning for a short title to match
on. By the controller's ruling, the test checks the example signal instead: "problem set 6" sits
next to "problem set 5" (0.927) and far from "deadlift session" (0.129). It also keeps "deadlift
session" closer to "Gym" than to "School". Sorting by meaning works through the user's own examples,
and area names are a weak backup.

## Evidence for thresholds (Task 3 owns `GUESS_CONFIG`)

MiniLM-L6-v2, q8, one text per run:

- Title against a **sibling example** (same pattern, different number): 0.93. Well above
  `confident: 0.6`.
- Title against the **right area name**: 0.19–0.44 (deadlift~Gym 0.444, dentist~Health 0.266,
  dinner with Sam~Friends 0.259, team standup~Work 0.192). Against a **wrong area name**: 0.13–0.22.
- So with `{ confident: 0.6, unsure: 0.4 }`, area-name-only matches almost never reach "unsure", and
  most land on "none". If Task 3 wants area names to count, they need their own lower bars, about
  0.3 for unsure. Matches against the user's examples are well served by the current values.
- "dinner with Sam" scored 0.259 against both Friends and Family. Ties like this are what
  `alsoMargin` turns into an "also" area. That is fine for People-like titles, but step 3 (People)
  usually decides those first.

## How it runs

- **One text per model run.** The q8 model quantizes activations per batch, so a title's vector
  changed with its batch-mates. "School" alone compared with "School" in a batch of three gave cosine
  0.986, not 1. Run one at a time, a title always gets the same vector, which the stored-vector
  design needs. Cost: 200 titles take 284 ms one at a time, against 160 ms batched.
- **Loaded lazily, once per process.** The first `embed` call loads it, and every embedder shares
  that load. A failed load stays failed for the process: every call rejects with
  `DomainError("unavailable")`, and `ai.embedder_unavailable` with `code: "model_load_failed"` is
  logged once. No text is logged.
- **No network at request time.** `env.allowRemoteModels = false`. The model is read from
  `<cwd>/models/Xenova/all-MiniLM-L6-v2/`.

## Where the model files come from

- **Not committed.** That's 23 MB of binary in git history forever, and every model swap adds more.
  `/models/` is gitignored.
- **Fetched at install time.** `postinstall` runs `scripts/fetch-embedder-model.mjs`. It downloads
  four files from Hugging Face, pinned to revision `751bff37182d3f1213fa05d7196b954e230abad9`, and
  checks each one's SHA-256. Files already present with the right hash are skipped, so a repeat
  install makes no request.
  - A hash mismatch **fails the install** (supply-chain check).
  - No network **only warns**, and the app runs without the embedder, by design (spec §4: guessing
    falls back to steps 1–3 and 5). The integration test then skips, with the reason in its title.
- **Packaged with the app.** The tracer follows the adapter's `path.join(process.cwd(), "models")`,
  so `models/` lands in every function that imports the adapter. There's no config for it.

## The tracing fix in `next.config.ts`

`@huggingface/transformers` and `onnxruntime-node` are already in Next's default
`serverExternalPackages`, so that setting isn't needed. But transformers loads onnxruntime-node
through `createRequire(import.meta.url)`, which the tracer doesn't follow, so a deployed function
would lack the native runtime. `outputFileTracingIncludes` adds:

- onnxruntime-node's `package.json`, `dist/*.js` and **only the build machine's**
  `bin/napi-v6/<platform>/<arch>/`, through the transformers-side pnpm symlink, so the symlink ships
  too;
- onnxruntime-common's CJS build, which onnxruntime-node's `require` needs (the tracer only took
  the ESM build).

Turbopack ignores `outputFileTracingExcludes` for included files, so the include itself must name a
single platform. Excluding the other platforms afterwards did nothing in four pattern forms tried.
Vercel builds on Linux x64 for Linux x64, so `process.platform/process.arch` at build time is the
right binary.

**Narrowed in Task 4:** the include is keyed to `/(app)/**` and `/api/cron/sync`, the routes that
guess areas: every signed-in page (its server actions create, edit and answer events, and sync and
backfill on open) and the daily sync. Turbopack matches these keys against the route path with its
route group, so `/(app)/**` takes exactly the seven signed-in pages; checked in the `.nft.json` files
of a real build (sign-in, auth, health, export, the OAuth routes and the error pages carry no
onnxruntime binary). The model files still ride along wherever `data.ts` is imported (the export
and OAuth callback routes too), since the tracer follows the adapter's `models` path.

## Not done

- Not deployed to Vercel. Sizes come from the local Linux x64 trace (sharp's Linux libvips size
  taken from npm). The first real deployment should confirm the function size and check the logs
  for `ai.embedder_unavailable`.
- The fallback (Supabase `gte-small` in an Edge Function) wasn't built, because in-process passed.
