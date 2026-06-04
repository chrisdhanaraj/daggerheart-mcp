import { z } from 'zod';
import { getDb } from '../db.js';
import { embed, dotProduct } from '../embed.js';

export const searchSrdSchema = {
  query: z.string().describe('Natural language query. Examples: "how does stress work", "ability that lets me heal an ally", "what happens when a character dies", "rules for downtime".'),
  category: z.string().optional().describe('Optional: limit search to one category (abilities, classes, adversaries, rules, etc.)'),
  limit: z.number().int().min(1).max(20).default(5).describe('Max results to return'),
};

export async function searchSrd({
  query,
  category,
  limit = 5,
}: {
  query: string;
  category?: string;
  limit?: number;
}) {
  const db = getDb();
  const queryVec = await embed(query);

  type ResultRow = { id: number; name: string; category: string; content: string; distance: number };
  let rows: ResultRow[];

  try {
    // sqlite-vec fast path: request more than needed when filtering by category (post-filter)
    const k = category ? limit * 4 : limit;
    const knnSql = `
      WITH knn AS (
        SELECT document_id, distance
        FROM vec_documents
        WHERE contents_embedding MATCH ? AND k = ?
      )
      SELECT d.id, d.name, d.category, d.content, knn.distance
      FROM knn JOIN documents d ON d.id = knn.document_id
      ${category ? 'WHERE d.category = ?' : ''}
      ORDER BY knn.distance
      LIMIT ?
    `;
    const params = category ? [queryVec, k, category, limit] : [queryVec, k, limit];
    rows = db.prepare(knnSql).all(...params) as ResultRow[];
  } catch {
    process.stderr.write('sqlite-vec unavailable, falling back to brute-force cosine\n');

    // Brute-force: load all embeddings, compute dot product in JS
    // At ~1000 docs × 1536 dims this takes <50ms
    const allSql = category
      ? 'SELECT d.id, d.name, d.category, d.content, v.contents_embedding FROM documents d JOIN vec_documents v ON d.id = v.document_id WHERE d.category = ?'
      : 'SELECT d.id, d.name, d.category, d.content, v.contents_embedding FROM documents d JOIN vec_documents v ON d.id = v.document_id';
    const allDocs = db.prepare(allSql).all(...(category ? [category] : [])) as Array<ResultRow & { contents_embedding: Buffer }>;

    rows = allDocs
      .map(doc => {
        // Reconstruct the Float32Array honoring the Buffer's byteOffset — Node
        // pools small buffers, so `.buffer` alone can read neighboring data.
        const buf = doc.contents_embedding;
        const vec = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
        return { ...doc, distance: 1 - dotProduct(queryVec, vec) };
      })
      .sort((a, b) => a.distance - b.distance)
      .slice(0, limit);
  }

  if (rows.length === 0) {
    return { content: [{ type: 'text' as const, text: 'No results found.' }] };
  }

  const text = rows.map((r, i) => {
    const similarity = (1 - r.distance).toFixed(3);
    return `### ${i + 1}. ${r.name} (${r.category}) — score: ${similarity}\n\n${r.content}`;
  }).join('\n\n---\n\n');

  return { content: [{ type: 'text' as const, text }] };
}
