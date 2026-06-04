import { z } from 'zod';
import { getDb } from '../db.js';

export const queryMonstersSchema = {
  tier: z.number().int().min(1).max(4).optional().describe('Filter by tier (1–4). Omit to include all tiers.'),
  role: z.string().optional().describe('Filter by role. Partial, case-insensitive. Common values: Bruiser, Skulk, Minion, Leader, Solo, Support, Ranged, Standard, Horde.'),
  family: z.string().optional().describe('Filter by thematic family/bundle (bestiary creatures only). Partial, case-insensitive. Examples: "Unseelie Fae", "Demons", "Subterranean", "Snow & Ice", "Forest", "Arid/Desert".'),
  attack_range: z.string().optional().describe('Filter by attack reach. Partial, case-insensitive. Values: Melee, Very Close, Close, Far, Very Far.'),
  min_difficulty: z.number().int().optional().describe('Minimum Difficulty (the target number to hit the adversary). Typical range 10–21.'),
  max_difficulty: z.number().int().optional().describe('Maximum Difficulty.'),
  keyword: z.string().optional().describe('Keyword to search in name or full stat block text. Case-insensitive.'),
  source: z.enum(['srd', 'bestiary', 'both']).default('both').describe('"srd" = adversaries/*.md only, "bestiary" = Incredible Creatures JSON only, "both" = all sources'),
  include_environments: z.boolean().default(false).describe('The bestiary mixes 24 environment entries (e.g. Laboratory, Dread Mire) in with its creatures. They are excluded by default; set true to include them.'),
  limit: z.number().int().min(1).max(30).default(10).describe('Max results to return'),
};

export async function queryMonsters({
  tier,
  role,
  family,
  attack_range,
  min_difficulty,
  max_difficulty,
  keyword,
  source = 'both',
  include_environments = false,
  limit = 10,
}: {
  tier?: number;
  role?: string;
  family?: string;
  attack_range?: string;
  min_difficulty?: number;
  max_difficulty?: number;
  keyword?: string;
  source?: 'srd' | 'bestiary' | 'both';
  include_environments?: boolean;
  limit?: number;
}) {
  const db = getDb();

  const categories =
    source === 'srd' ? ['adversaries'] :
    source === 'bestiary' ? ['creatures'] :
    ['adversaries', 'creatures'];

  const catPlaceholders = categories.map(() => '?').join(', ');
  const conditions: string[] = [`category IN (${catPlaceholders})`, 'chunk_index = 0'];
  const params: (string | number)[] = [...categories];

  if (tier !== undefined) {
    conditions.push(`json_extract(metadata, '$.tier') = ?`);
    params.push(tier);
  }
  if (role) {
    conditions.push(`LOWER(json_extract(metadata, '$.role')) LIKE ?`);
    params.push(`%${role.toLowerCase()}%`);
  }
  if (family) {
    conditions.push(`LOWER(json_extract(metadata, '$.family')) LIKE ?`);
    params.push(`%${family.toLowerCase()}%`);
  }
  if (attack_range) {
    conditions.push(`LOWER(json_extract(metadata, '$.attack_range')) LIKE ?`);
    params.push(`%${attack_range.toLowerCase()}%`);
  }
  if (min_difficulty !== undefined) {
    conditions.push(`json_extract(metadata, '$.difficulty') >= ?`);
    params.push(min_difficulty);
  }
  if (max_difficulty !== undefined) {
    conditions.push(`json_extract(metadata, '$.difficulty') <= ?`);
    params.push(max_difficulty);
  }
  if (keyword) {
    conditions.push(`(LOWER(name) LIKE ? OR LOWER(content) LIKE ?)`);
    params.push(`%${keyword.toLowerCase()}%`, `%${keyword.toLowerCase()}%`);
  }
  if (!include_environments) {
    // Every monster doc carries type='creature'; bestiary environments are
    // type='environment'. (IS NULL guard keeps the query robust.)
    conditions.push(`(json_extract(metadata, '$.type') IS NULL OR json_extract(metadata, '$.type') != 'environment')`);
  }
  params.push(limit);

  const sql = `
    SELECT name, category, content, metadata FROM documents
    WHERE ${conditions.join(' AND ')}
    ORDER BY json_extract(metadata, '$.tier'), name COLLATE NOCASE
    LIMIT ?
  `;

  const rows = db.prepare(sql).all(...params) as Array<{
    name: string; category: string; content: string; metadata: string;
  }>;

  if (rows.length === 0) {
    return {
      content: [{ type: 'text' as const, text: 'No monsters found matching your filters.' }],
    };
  }

  const text = rows.map(r => {
    const meta = JSON.parse(r.metadata) as {
      tier?: number; role?: string; source?: string; type?: string;
      family?: string; difficulty?: number; attack_range?: string;
    };
    const tags = [
      meta.family ? `family: ${meta.family}` : null,
      meta.difficulty != null ? `difficulty: ${meta.difficulty}` : null,
      meta.attack_range ? `range: ${meta.attack_range}` : null,
      `source: ${meta.source}${meta.type === 'environment' ? '/environment' : ''}`,
    ].filter(Boolean).join(' | ');
    return `## ${r.name} — Tier ${meta.tier ?? '?'} ${meta.role ?? '?'}\n${tags}\n\n${r.content}`;
  }).join('\n\n---\n\n');

  return {
    content: [{ type: 'text' as const, text }],
  };
}
