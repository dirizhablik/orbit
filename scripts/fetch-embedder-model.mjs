// Fetches the local embedder's model into models/ (gitignored) at install time, pinned to one
// Hugging Face revision and checked by SHA-256. See docs/decisions/2026-12-embedder.md.
// A wrong hash fails the install; no network only warns, since Orbit works without the embedder.
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

const MODEL = "Xenova/all-MiniLM-L6-v2";
const REVISION = "751bff37182d3f1213fa05d7196b954e230abad9";
const FILES = {
  "config.json": "7135149f7cffa1a573466c6e4d8423ed73b62fd2332c575bf738a0d033f70df7",
  "tokenizer.json": "da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0",
  "tokenizer_config.json": "9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3",
  "onnx/model_quantized.onnx": "afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1",
};

const dir = path.join(import.meta.dirname, "..", "models", MODEL);
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

for (const [file, hash] of Object.entries(FILES)) {
  const target = path.join(dir, file);
  const existing = await readFile(target).catch(() => null);
  if (existing && sha256(existing) === hash) continue;

  let bytes;
  try {
    const res = await fetch(`https://huggingface.co/${MODEL}/resolve/${REVISION}/${file}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    bytes = Buffer.from(await res.arrayBuffer());
  } catch (error) {
    console.warn(
      `embedder model: could not download ${file} (${error.message}); sorting by meaning is off.`,
    );
    process.exit(0);
  }
  if (sha256(bytes) !== hash) {
    console.error(`embedder model: ${file} does not match its pinned SHA-256; refusing it.`);
    process.exit(1);
  }
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(`${target}.tmp`, bytes);
  await rename(`${target}.tmp`, target);
}
