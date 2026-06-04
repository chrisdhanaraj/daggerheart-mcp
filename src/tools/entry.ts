import { z } from 'zod';
import { getDb } from '../db.js';

export const getEntrySchema = {
  category: z.string().describe('Category folder (e.g. "classes", "abilities", "adversaries", "weapons")'),
  name: z.string().describe('Entry name. Case-insensitive. Partial matches work (e.g. "Battle" matches "Battle Cry").'),
};

export async function getEntry({ category, name }: { category: string; name: string }) {
  const db = getDb();

  // Exact match first, then LIKE fallback
  let rows = db.prepare(`
    SELECT name, category, content, chunk_index FROM documents
    WHERE category = ? AND name = ? COLLATE NOCASE
    ORDER BY chunk_index
  `).all(category, name) as Array<{ name: string; category: string; content: string; chunk_index: number }>;

  if (rows.length === 0) {
    rows = db.prepare(`
      SELECT name, category, content, chunk_index FROM documents
      WHERE category = ? AND name LIKE ?
      ORDER BY name COLLATE NOCASE, chunk_index
    `).all(category, `%${name}%`) as typeof rows;
  }

  if (rows.length === 0) {
    return {
      content: [{ type: 'text' as const, text: `No entry found for "${name}" in category "${category}".` }],
    };
  }

  // Group by name in case LIKE matched multiple entries
  const firstName = rows[0].name;
  const firstEntry = rows.filter(r => r.name === firstName);
  const fullContent = firstEntry.map(r => r.content).join('\n');

  return {
    content: [{ type: 'text' as const, text: `# ${firstName} (${firstName !== rows[0].category ? rows[0].category : category})\n\n${fullContent}` }],
  };
}
