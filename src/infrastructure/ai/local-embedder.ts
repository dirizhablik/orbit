import "server-only";
import path from "node:path";
import type { FeatureExtractionPipeline } from "@huggingface/transformers";
import { logger } from "@/infrastructure/logging/server-logger";
import type { TextEmbedder } from "@/modules/area-guess/application/ports";
import { DomainError } from "@/modules/shared/domain";

// Pinned and fetched by scripts/fetch-embedder-model.mjs; why this model: docs/decisions/2026-12-embedder.md.
const MODEL = "Xenova/all-MiniLM-L6-v2";
const MODELS_DIR = path.join(process.cwd(), "models");
export const LOCAL_EMBEDDER_MODEL_FILE = path.join(
  MODELS_DIR,
  MODEL,
  "onnx",
  "model_quantized.onnx",
);

// One load per process (per models dir), shared by every embedder; a failed load stays failed.
const loads = new Map<string, Promise<FeatureExtractionPipeline>>();

function load(modelsDir: string): Promise<FeatureExtractionPipeline> {
  let loading = loads.get(modelsDir);
  if (!loading) {
    loading = (async () => {
      const { env, pipeline } = await import("@huggingface/transformers");
      env.allowRemoteModels = false; // never download at request time
      env.localModelPath = modelsDir;
      return pipeline("feature-extraction", MODEL, {
        dtype: "q8",
        // One thread: for one short title it's faster (442 vs 545 ms per 200) on a quarter of the
        // CPU, so embedding never starves the server's other requests.
        session_options: { intraOpNumThreads: 1 },
      });
    })().catch(() => {
      logger().warn("ai.embedder_unavailable", { code: "model_load_failed" });
      throw new DomainError("unavailable", "The text embedder could not load its model.");
    });
    loads.set(modelsDir, loading);
  }
  return loading;
}

/** Sentence embeddings from a local model that runs inside the Next server. */
export function createLocalEmbedder({ modelsDir = MODELS_DIR } = {}): TextEmbedder {
  return {
    async embed(texts) {
      if (texts.length === 0) return [];
      const extract = await load(modelsDir);
      const vectors: number[][] = [];
      // One text per run: the q8 model scales activations per batch, so batching shifts a
      // title's vector with its batch-mates (cos 0.986 to itself); alone, it's always the same.
      for (const text of texts) {
        const output = await extract(text, { pooling: "mean", normalize: true });
        vectors.push(Array.from(output.data as Float32Array));
      }
      return vectors;
    },
  };
}
