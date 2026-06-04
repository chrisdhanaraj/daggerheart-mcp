import { z } from 'zod';
import { getDb } from '../db.js';

export const listEntriesSchema = {
  category: z.string().describe(
    'Category to list. Valid values: abilities, adversaries, ancestries, armor, beastforms, classes, communities, consumables, creatures, domains, environments, items, rules, subclasses, weapons'
  ),
};

export async function listEntries({ category }: { category: string }) {
  const db = getDb();
  const rows = db.prepare(`
    SELECT DISTINCT name FROM documents
    WHERE category = ? AND chunk_index = 0
    ORDER BY name COLLATE NOCASE
  `).all(category) as { name: string }[];

  if (rows.length === 0) {
    return {
      content: [{ type: 'text' as const, text: `No entries found in category: ${category}` }],
    };
  }

  const list = rows.map(r => `- ${r.name}`).join('\n');
  return {
    content: [{ type: 'text' as const, text: `**${category}** (${rows.length} entries):\n${list}` }],
  };
}
