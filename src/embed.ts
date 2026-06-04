import { Client, OpenAI } from '@netflix-internal/nflx-genai';

// `Client` is exported as a value (typeof OpenAI); the instance type is `OpenAI`.
let _client: OpenAI | null = null;

// Auth is handled by Metatron mTLS via the local Model Gateway proxy —
// no API key. Only a registered GenAI project ID is required.
function getClient(): OpenAI {
  if (_client) return _client;
  const projectId = process.env.GENAI_PROJECT_ID || 'subtext';
  _client = new Client({ projectId });
  return _client;
}

export async function embed(text: string): Promise<Float32Array> {
  const client = getClient();
  const response = await client.embeddings.create({
    model: 'text-embedding-3-small',
    input: text.slice(0, 8191),
    dimensions: 1536,
  });
  return new Float32Array(response.data[0].embedding);
}

export async function embedBatch(texts: string[]): Promise<Float32Array[]> {
  const client = getClient();
  const response = await client.embeddings.create({
    model: 'text-embedding-3-small',
    input: texts.map(t => t.slice(0, 8191)),
    dimensions: 1536,
  });
  return response.data
    .sort((a, b) => a.index - b.index)
    .map(d => new Float32Array(d.embedding));
}

// text-embedding-3-small returns unit-normalized vectors,
// so dot product equals cosine similarity
export function dotProduct(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return dot;
}
