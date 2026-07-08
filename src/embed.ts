import { FlagEmbedding, EmbeddingModel } from 'fastembed';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Local, on-device embeddings — no network, no proxy, no API key.
// BAAI/bge-small-en-v1.5 (384-dim, unit-normalized). The ONNX weights are
// downloaded once to CACHE_DIR on first use, then everything runs offline.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CACHE_DIR = path.join(__dirname, '..', '.fastembed_cache');

let _model: Promise<FlagEmbedding> | null = null;

// Lazily initialize once per process. Returns the in-flight promise so
// concurrent callers share a single model load rather than racing.
function getModel(): Promise<FlagEmbedding> {
  if (_model) return _model;
  _model = FlagEmbedding.init({
    model: EmbeddingModel.BGESmallENV15,
    cacheDir: CACHE_DIR,
  });
  return _model;
}

// Query side. BGE is asymmetric: search queries get an instruction prefix,
// which `queryEmbed` applies. Use this for the user's search text.
export async function embed(text: string): Promise<Float32Array> {
  const model = await getModel();
  const vec = await model.queryEmbed(text.slice(0, 8191));
  return Float32Array.from(vec);
}

// Passage side. Documents are embedded WITHOUT the query instruction.
// fastembed yields batches in input order, so results align with `texts`.
export async function embedBatch(texts: string[]): Promise<Float32Array[]> {
  const model = await getModel();
  const out: Float32Array[] = [];
  for await (const batch of model.embed(texts.map(t => t.slice(0, 8191)), 32)) {
    for (const v of batch) out.push(Float32Array.from(v));
  }
  return out;
}

// bge-small-en-v1.5 returns unit-normalized vectors,
// so dot product equals cosine similarity
export function dotProduct(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return dot;
}
