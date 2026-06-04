# Daggerheart AI MCP Server Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

## As-built adjustments (executed 2026-06-03)

This plan was executed end-to-end. The original text below is preserved; the
following deviations were made during implementation and are reflected in the
committed code (see git history for per-task commits):

1. **Netflix GenAI SDK instead of OpenAI.** Embeddings go through
   `@netflix-internal/nflx-genai`'s `Client` (which extends the OpenAI client)
   against the `subtext` GenAI project. **No `OPENAI_API_KEY`** — auth is
   Metatron mTLS via the local Model Gateway proxy; only a registered
   `projectId` is needed. Requires an `.npmrc` with the Netflix registries +
   `legacy-peer-deps=true`, and `openai` pinned to **exactly `6.22.0`** (6.42.0's
   stricter `validateHeaders` breaks the SDK's v5-era auth override). Affects
   `package.json`, `.npmrc`, `.env.example` (`GENAI_PROJECT_ID`), `src/embed.ts`,
   and the `.mcp.json` env block.

2. **sqlite-vec `vec0` primary key must be bound as a `BigInt`.** The indexer
   wraps `lastInsertRowid` in `BigInt(...)`; a plain JS number is rejected with
   "Only integers are allowed for primary key values".

3. **`query_monsters` expanded** beyond tier/role/keyword/source: added `family`
   (27 thematic bundles), `min_difficulty`/`max_difficulty`, `attack_range`, and
   `include_environments`. The bestiary's `entries` mix **188 creatures + 24
   environments**; environments are excluded from monster results by default.
   The indexer now stores `family`/`difficulty`/`attack_range`/`type` for
   bestiary creatures and parses difficulty + attack range from SRD adversary
   stat blocks (130/130 coverage).

4. **`search_srd` fixes.** The non-category KNN path was missing its `k`
   parameter (silently fell back to brute-force) — fixed. The brute-force
   fallback reconstructs `Float32Array`s honoring the Buffer's `byteOffset`.

5. **Verification.** `tsc --noEmit` replaces the plan's `tsx --check` (tsx does
   not type-check). Task 10 used a programmatic MCP stdio client rather than the
   browser inspector. Indexed corpus is **1016 docs** (not "1200+") — most SRD
   files are under the 100-line chunk threshold, so they aren't split.

6. **Greenfield repo on `main`** — no feature branch.

**Goal:** Build a TypeScript MCP server at `~/projects/daggerheart-ai/` that indexes the Daggerheart SRD (~790 markdown files + 212 JSON creatures) into a local SQLite vector database, then exposes 4 search tools to Claude Code during DnD session prep.

**Architecture:** stdio MCP server using `@modelcontextprotocol/sdk@1.29.0`. Content is indexed once via an offline script using OpenAI `text-embedding-3-small` embeddings stored in `sqlite-vec`. Four tools handle semantic search, direct lookup, structured monster filtering, and category listing. Registered in the vault's `.mcp.json` so Claude Code can call tools during DnD sessions.

**Tech Stack:** TypeScript, Node.js 18+, `@modelcontextprotocol/sdk@^1.29.0`, `better-sqlite3@^12`, `sqlite-vec@0.1.9`, `openai@^6`, `zod@^3.25`

**Key constraints from research:**
- MCP SDK `1.29.0` uses raw Zod shape objects for `inputSchema` (NOT `z.object({...})`). v2 is alpha-only — ignore.
- **Never write to stdout** in the MCP server — it's the JSON-RPC channel. All logging goes to stderr.
- `sqlite-vec` must load via `sqliteVec.load(db)` from `better-sqlite3` — do NOT use Node's built-in `node:sqlite` (compiled without extension support on macOS).
- sqlite-vec is pre-v1 (pinned to `0.1.9`). Brute-force cosine fallback included for reliability.

---

## Task 1: Initialize Project

**Files:**
- Create: `~/projects/daggerheart-ai/package.json`
- Create: `~/projects/daggerheart-ai/tsconfig.json`
- Create: `~/projects/daggerheart-ai/.gitignore`
- Create: `~/projects/daggerheart-ai/.env.example`

**Step 1: Create directory and initialize git**

```bash
mkdir -p ~/projects/daggerheart-ai
cd ~/projects/daggerheart-ai
git init
```

**Step 2: Create package.json**

```json
{
  "name": "daggerheart-ai",
  "version": "1.0.0",
  "description": "MCP server for Daggerheart SRD semantic search",
  "type": "module",
  "main": "dist/index.js",
  "scripts": {
    "build": "tsc",
    "start": "node dist/index.js",
    "dev": "tsx src/index.ts",
    "index": "tsx src/indexer.ts"
  },
  "dependencies": {
    "@modelcontextprotocol/sdk": "^1.29.0",
    "better-sqlite3": "^12.6.2",
    "openai": "^6.22.0",
    "sqlite-vec": "0.1.9",
    "zod": "^3.25.0"
  },
  "devDependencies": {
    "@types/better-sqlite3": "^7.6.13",
    "@types/node": "^20.0.0",
    "tsx": "^4.19.0",
    "typescript": "^5.6.0"
  }
}
```

**Step 3: Create tsconfig.json**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "outDir": "dist",
    "rootDir": "src",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true
  },
  "include": ["src/**/*"],
  "exclude": ["node_modules", "dist"]
}
```

**Step 4: Create .gitignore**

```
node_modules/
dist/
srd/
srd.db
.env
```

**Step 5: Create .env.example**

```
OPENAI_API_KEY=your-key-here
```

**Step 6: Install dependencies**

```bash
npm install
```

Expected: `node_modules/` created, no errors.

**Step 7: Commit**

```bash
git add .
git commit -m "chore: initialize daggerheart-ai project"
```

---

## Task 2: Copy SRD Content

**Files:**
- Create: `~/projects/daggerheart-ai/srd/` (copied from vault, git-ignored)

**Step 1: Copy SRD files excluding internal build/git folders**

```bash
rsync -av --exclude='.git' --exclude='.build' --exclude='.github' \
  '/Users/chrisdhanaraj/Documents/Grand Central/DnD/To the Skies Redux/daggerheart-srd/' \
  ~/projects/daggerheart-ai/srd/
```

**Step 2: Verify copy**

```bash
find ~/projects/daggerheart-ai/srd -name "*.md" | wc -l
# Expected: ~790
cat ~/projects/daggerheart-ai/srd/creatures/bestiary.json | python3 -c "import json,sys; d=json.load(sys.stdin); print(f'{d[\"total_entries\"]} entries')"
# Expected: 212 entries
```

**Step 3: Commit (only the .gitignore change is tracked)**

```bash
git status
# srd/ should not appear — it's gitignored
git commit --allow-empty -m "chore: srd content copied locally (gitignored)"
```

---

## Task 3: Database Setup Module

**Files:**
- Create: `~/projects/daggerheart-ai/src/db.ts`

**Step 1: Create src/db.ts**

```typescript
import Database from 'better-sqlite3';
import * as sqliteVec from 'sqlite-vec';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = path.join(__dirname, '..', 'srd.db');

let _db: Database.Database | null = null;

export function getDb(): Database.Database {
  if (_db) return _db;
  _db = new Database(DB_PATH);
  sqliteVec.load(_db);
  _db.pragma('journal_mode = WAL');
  return _db;
}

export function initSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      path TEXT NOT NULL,
      category TEXT NOT NULL,
      name TEXT NOT NULL,
      content TEXT NOT NULL,
      chunk_index INTEGER NOT NULL DEFAULT 0,
      metadata TEXT NOT NULL DEFAULT '{}'
    );

    CREATE INDEX IF NOT EXISTS idx_category ON documents(category);
    CREATE INDEX IF NOT EXISTS idx_name ON documents(name COLLATE NOCASE);

    CREATE VIRTUAL TABLE IF NOT EXISTS vec_documents USING vec0(
      document_id INTEGER PRIMARY KEY,
      contents_embedding FLOAT[1536] distance_metric=cosine
    );
  `);
}

export type Document = {
  id: number;
  path: string;
  category: string;
  name: string;
  content: string;
  chunk_index: number;
  metadata: string;
};
```

**Step 2: Verify it compiles**

```bash
npx tsx --check src/db.ts
```

Expected: No output (no errors).

**Step 3: Commit**

```bash
git add src/db.ts
git commit -m "feat: add database setup module with sqlite-vec schema"
```

---

## Task 4: OpenAI Embedding Helper

**Files:**
- Create: `~/projects/daggerheart-ai/src/embed.ts`

**Step 1: Create src/embed.ts**

```typescript
import OpenAI from 'openai';

let _client: OpenAI | null = null;

function getClient(): OpenAI {
  if (_client) return _client;
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error('OPENAI_API_KEY environment variable is required');
  _client = new OpenAI({ apiKey });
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
```

**Step 2: Verify it compiles**

```bash
npx tsx --check src/embed.ts
```

**Step 3: Commit**

```bash
git add src/embed.ts
git commit -m "feat: add OpenAI embedding helper with batch support"
```

---

## Task 5: Indexer Script

**Files:**
- Create: `~/projects/daggerheart-ai/src/indexer.ts`

This is the one-time script. It reads all SRD markdown files + the bestiary JSON, chunks large files, embeds everything in batches, and stores results in SQLite. Run it once (or again after SRD updates).

**Step 1: Create src/indexer.ts**

```typescript
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getDb, initSchema } from './db.js';
import { embedBatch } from './embed.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRD_DIR = path.join(__dirname, '..', 'srd');

// Files over this many lines get split into overlapping chunks
const CHUNK_SIZE = 100;
const CHUNK_OVERLAP = 10;
// Embeddings per API batch call (OpenAI allows up to 2048)
const BATCH_SIZE = 50;

type RawDocument = {
  path: string;
  category: string;
  name: string;
  content: string;
  chunk_index: number;
  metadata: Record<string, unknown>;
};

function chunkLines(lines: string[], size: number, overlap: number): string[] {
  if (lines.length <= size) return [lines.join('\n')];
  const chunks: string[] = [];
  let start = 0;
  while (start < lines.length) {
    chunks.push(lines.slice(start, start + size).join('\n'));
    start += size - overlap;
  }
  return chunks;
}

// Adversary markdown first line looks like:
// "**_Tier 1 Skulk._** _A small moving mound..."
function parseAdversaryMeta(content: string): { tier: number | null; role: string | null } {
  const match = content.match(/Tier\s+(\d+)\s+([A-Za-z\s]+?)\./i);
  if (!match) return { tier: null, role: null };
  return { tier: parseInt(match[1]), role: match[2].trim() };
}

function collectMarkdownDocs(): RawDocument[] {
  const docs: RawDocument[] = [];

  // Index root README as 'rules' category
  const readmePath = path.join(SRD_DIR, 'README.md');
  const readmeLines = readFileSync(readmePath, 'utf-8').split('\n');
  chunkLines(readmeLines, CHUNK_SIZE, CHUNK_OVERLAP).forEach((chunk, i) => {
    docs.push({ path: 'srd/README.md', category: 'rules', name: 'Core Rules', content: chunk, chunk_index: i, metadata: { source: 'srd' } });
  });

  // Index each category folder (skip creatures — handled separately)
  const categories = readdirSync(SRD_DIR).filter(name => {
    const full = path.join(SRD_DIR, name);
    return statSync(full).isDirectory() && !name.startsWith('.') && name !== 'creatures';
  });

  for (const category of categories) {
    const catDir = path.join(SRD_DIR, category);
    const files = readdirSync(catDir).filter(f => f.endsWith('.md'));

    for (const file of files) {
      const filePath = path.join(catDir, file);
      const content = readFileSync(filePath, 'utf-8');
      const name = file.replace(/\.md$/, '');
      const lines = content.split('\n');
      const chunks = chunkLines(lines, CHUNK_SIZE, CHUNK_OVERLAP);

      const metadata: Record<string, unknown> = { source: 'srd' };
      if (category === 'adversaries') {
        const { tier, role } = parseAdversaryMeta(content);
        if (tier !== null) metadata.tier = tier;
        if (role !== null) metadata.role = role;
      }

      chunks.forEach((chunk, i) => {
        docs.push({ path: `srd/${category}/${file}`, category, name, content: chunk, chunk_index: i, metadata });
      });
    }
  }

  return docs;
}

function collectCreatureDocs(): RawDocument[] {
  const bestiaryPath = path.join(SRD_DIR, 'creatures', 'bestiary.json');
  const bestiary = JSON.parse(readFileSync(bestiaryPath, 'utf-8'));

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return bestiary.entries.map((entry: any) => {
    const parts = [
      `# ${entry.name}`,
      `Tier ${entry.tier} ${entry.role}`,
      entry.description ?? '',
      entry.motives ? `Motives: ${entry.motives}` : '',
      `Difficulty: ${entry.difficulty} | HP: ${entry.hp} | Stress: ${entry.stress}`,
      entry.attack ? `Attack: ${entry.attack.name} (${entry.attack.range}) ${entry.attack.damage}` : '',
      ...(entry.features ?? []).map((f: { name: string; type: string; description: string }) =>
        `${f.name} [${f.type}]: ${f.description}`
      ),
    ].filter(Boolean).join('\n');

    return {
      path: `srd/creatures/bestiary.json`,
      category: 'creatures',
      name: entry.name,
      content: parts,
      chunk_index: 0,
      metadata: { source: 'bestiary', tier: entry.tier, role: entry.role, type: entry.type },
    };
  });
}

async function main() {
  const db = getDb();
  initSchema(db);

  db.exec('DELETE FROM documents; DELETE FROM vec_documents;');
  process.stderr.write('Cleared existing index\n');

  const allDocs = [...collectMarkdownDocs(), ...collectCreatureDocs()];
  process.stderr.write(`Indexing ${allDocs.length} documents...\n`);

  const insertDoc = db.prepare(`
    INSERT INTO documents (path, category, name, content, chunk_index, metadata)
    VALUES (@path, @category, @name, @content, @chunk_index, @metadata)
  `);
  const insertVec = db.prepare(`
    INSERT INTO vec_documents (document_id, contents_embedding) VALUES (?, ?)
  `);

  const insertBatch = db.transaction((batch: RawDocument[], embeddings: Float32Array[]) => {
    for (let i = 0; i < batch.length; i++) {
      const doc = batch[i];
      const result = insertDoc.run({ ...doc, metadata: JSON.stringify(doc.metadata) });
      insertVec.run(result.lastInsertRowid, embeddings[i]);
    }
  });

  for (let start = 0; start < allDocs.length; start += BATCH_SIZE) {
    const batch = allDocs.slice(start, start + BATCH_SIZE);
    // Prepend name + category to improve embedding quality
    const texts = batch.map(d => `${d.name}\n${d.category}\n${d.content}`);
    const embeddings = await embedBatch(texts);
    insertBatch(batch, embeddings);
    process.stderr.write(`Indexed ${Math.min(start + BATCH_SIZE, allDocs.length)}/${allDocs.length}\n`);
  }

  process.stderr.write('Indexing complete.\n');
  db.close();
}

main().catch(err => {
  process.stderr.write(`Indexer failed: ${err}\n`);
  process.exit(1);
});
```

**Step 2: Run the indexer**

```bash
OPENAI_API_KEY=sk-... npm run index
```

Expected output (stderr):
```
Cleared existing index
Indexing 1200+ documents...
Indexed 50/1200
...
Indexing complete.
```

Expected time: 5–10 minutes. Cost: ~$0.01 (well under a penny for ~100k tokens).

**Step 3: Verify the index**

```bash
npx tsx -e "
import { getDb } from './src/db.js';
const db = getDb();
console.log('Total docs:', db.prepare('SELECT COUNT(*) as n FROM documents').get());
console.log('Total vectors:', db.prepare('SELECT COUNT(*) as n FROM vec_documents').get());
console.log('By category:');
db.prepare('SELECT category, COUNT(*) as n FROM documents WHERE chunk_index=0 GROUP BY category ORDER BY n DESC').all().forEach(r => console.log(' ', r));
db.close();
"
```

Expected: ~1000+ total docs, categories including abilities (189), weapons (192), adversaries (130), creatures (212), etc.

**Step 4: Commit**

```bash
git add src/indexer.ts
git commit -m "feat: add SRD indexer with batch embedding and bestiary JSON support"
```

---

## Task 6: list_entries Tool

**Files:**
- Create: `~/projects/daggerheart-ai/src/tools/list.ts`

**Step 1: Create src/tools/list.ts**

```typescript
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
```

**Step 2: Verify it compiles**

```bash
npx tsx --check src/tools/list.ts
```

**Step 3: Commit**

```bash
git add src/tools/list.ts
git commit -m "feat: add list_entries tool"
```

---

## Task 7: get_entry Tool

**Files:**
- Create: `~/projects/daggerheart-ai/src/tools/entry.ts`

**Step 1: Create src/tools/entry.ts**

```typescript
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
```

**Step 2: Verify it compiles**

```bash
npx tsx --check src/tools/entry.ts
```

**Step 3: Commit**

```bash
git add src/tools/entry.ts
git commit -m "feat: add get_entry tool with exact and fuzzy name matching"
```

---

## Task 8: query_monsters Tool

**Files:**
- Create: `~/projects/daggerheart-ai/src/tools/monsters.ts`

**Step 1: Create src/tools/monsters.ts**

```typescript
import { z } from 'zod';
import { getDb } from '../db.js';

export const queryMonstersSchema = {
  tier: z.number().int().min(1).max(4).optional().describe('Filter by tier (1–4). Omit to include all tiers.'),
  role: z.string().optional().describe('Filter by role. Partial, case-insensitive. Common values: Bruiser, Skulk, Minion, Leader, Solo, Support, Ranged.'),
  keyword: z.string().optional().describe('Keyword to search in name or full stat block text. Case-insensitive.'),
  source: z.enum(['srd', 'bestiary', 'both']).default('both').describe('"srd" = adversaries/*.md only, "bestiary" = Incredible Creatures JSON only, "both" = all sources'),
  limit: z.number().int().min(1).max(30).default(10).describe('Max results to return'),
};

export async function queryMonsters({
  tier,
  role,
  keyword,
  source = 'both',
  limit = 10,
}: {
  tier?: number;
  role?: string;
  keyword?: string;
  source?: 'srd' | 'bestiary' | 'both';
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
  if (keyword) {
    conditions.push(`(LOWER(name) LIKE ? OR LOWER(content) LIKE ?)`);
    params.push(`%${keyword.toLowerCase()}%`, `%${keyword.toLowerCase()}%`);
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
    const meta = JSON.parse(r.metadata) as { tier?: number; role?: string; source?: string };
    return `## ${r.name} — Tier ${meta.tier ?? '?'} ${meta.role ?? '?'} [${meta.source}]\n\n${r.content}`;
  }).join('\n\n---\n\n');

  return {
    content: [{ type: 'text' as const, text }],
  };
}
```

**Step 2: Verify it compiles**

```bash
npx tsx --check src/tools/monsters.ts
```

**Step 3: Commit**

```bash
git add src/tools/monsters.ts
git commit -m "feat: add query_monsters tool with tier/role/keyword/source filtering"
```

---

## Task 9: search_srd Tool (Semantic Search)

**Files:**
- Create: `~/projects/daggerheart-ai/src/tools/search.ts`

**Step 1: Create src/tools/search.ts**

```typescript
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
    const params = category ? [queryVec, k, category, limit] : [queryVec, limit];
    rows = db.prepare(knnSql).all(...params) as ResultRow[];
  } catch {
    process.stderr.write('sqlite-vec unavailable, falling back to brute-force cosine\n');

    // Brute-force: load all embeddings, compute dot product in JS
    // At ~1200 docs × 1536 dims this takes <50ms
    const allSql = category
      ? 'SELECT d.id, d.name, d.category, d.content, v.contents_embedding FROM documents d JOIN vec_documents v ON d.id = v.document_id WHERE d.category = ?'
      : 'SELECT d.id, d.name, d.category, d.content, v.contents_embedding FROM documents d JOIN vec_documents v ON d.id = v.document_id';
    const allDocs = db.prepare(allSql).all(...(category ? [category] : [])) as Array<ResultRow & { contents_embedding: Buffer }>;

    rows = allDocs
      .map(doc => ({
        ...doc,
        distance: 1 - dotProduct(queryVec, new Float32Array(doc.contents_embedding.buffer)),
      }))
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
```

**Step 2: Verify it compiles**

```bash
npx tsx --check src/tools/search.ts
```

**Step 3: Commit**

```bash
git add src/tools/search.ts
git commit -m "feat: add search_srd semantic search with sqlite-vec and brute-force fallback"
```

---

## Task 10: MCP Server Entry Point

**Files:**
- Create: `~/projects/daggerheart-ai/src/index.ts`

**Step 1: Create src/index.ts**

```typescript
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { searchSrdSchema, searchSrd } from './tools/search.js';
import { getEntrySchema, getEntry } from './tools/entry.js';
import { queryMonstersSchema, queryMonsters } from './tools/monsters.js';
import { listEntriesSchema, listEntries } from './tools/list.js';

const server = new McpServer({
  name: 'daggerheart',
  version: '1.0.0',
});

server.registerTool(
  'search_srd',
  {
    title: 'Search Daggerheart SRD',
    description: 'Semantic search across all Daggerheart rules, abilities, classes, equipment, and lore. Use for natural-language questions: "how does stress work", "find an ability that protects allies from area damage", "what are the death move rules".',
    inputSchema: searchSrdSchema,
  },
  searchSrd
);

server.registerTool(
  'get_entry',
  {
    title: 'Get SRD Entry',
    description: 'Retrieve a specific named entry by category and name. Use when you know exactly what you want: the Warrior class, the Battle Cry ability, or the Shambling Zombie stat block. Supports partial name matches.',
    inputSchema: getEntrySchema,
  },
  getEntry
);

server.registerTool(
  'query_monsters',
  {
    title: 'Query Monsters',
    description: 'Filter adversaries and creatures by tier, role, or keyword. Returns full stat blocks. Covers both the SRD adversaries folder and the Incredible Creatures bestiary. Use for encounter building.',
    inputSchema: queryMonstersSchema,
  },
  queryMonsters
);

server.registerTool(
  'list_entries',
  {
    title: 'List SRD Entries',
    description: 'List all entries in a category. Use for discovery: "what abilities exist in the Blade domain?", "show me all weapons", "what ancestries are available?".',
    inputSchema: listEntriesSchema,
  },
  listEntries
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  process.stderr.write('Daggerheart MCP server running\n');
}

main().catch(err => {
  process.stderr.write(`Fatal: ${err}\n`);
  process.exit(1);
});
```

**Step 2: Build**

```bash
npm run build
```

Expected: `dist/` created with no TypeScript errors.

**Step 3: Test with MCP Inspector**

```bash
npx @modelcontextprotocol/inspector node dist/index.js
```

Expected: Browser opens. Verify all 4 tools appear. Test each:
- `list_entries` with `category: "classes"` → 9 class names
- `get_entry` with `category: "classes", name: "Warrior"` → full Warrior stat block
- `query_monsters` with `tier: 1, source: "srd"` → Tier 1 adversaries
- `search_srd` with `query: "how does stress work"` → relevant rules passages

**Step 4: Commit**

```bash
git add src/index.ts
git commit -m "feat: wire MCP server with all four tools"
```

---

## Task 11: Register in Vault .mcp.json

**Files:**
- Modify: `/Users/chrisdhanaraj/Documents/Grand Central/.mcp.json`

**Step 1: Add daggerheart server entry**

Edit `.mcp.json`. Add the `daggerheart` entry alongside existing servers:

```json
{
  "mcpServers": {
    "obsidian": {
      "command": "npx",
      "args": [
        "@mauricio.wolff/mcp-obsidian@latest",
        "${OBSIDIAN_VAULT_PATH:-/Users/chrisdhanaraj/Documents/Grand Central}"
      ]
    },
    "google-calendar": {
      "command": "npx",
      "args": ["@cocal/google-calendar-mcp"],
      "env": {
        "GOOGLE_OAUTH_CREDENTIALS": "/Users/chrisdhanaraj/Documents/Grand Central/client_secret_224762309192-uvrirf2jfp7k6nov9pk3b5srq9aa6nh4.apps.googleusercontent.com.json"
      }
    },
    "google-workspace": {
      "command": "google-workspace-mcp"
    },
    "daggerheart": {
      "type": "stdio",
      "command": "node",
      "args": ["/Users/chrisdhanaraj/projects/daggerheart-ai/dist/index.js"],
      "env": {
        "OPENAI_API_KEY": "YOUR_KEY_HERE"
      }
    }
  }
}
```

Replace `YOUR_KEY_HERE` with your actual OpenAI API key.

**Step 2: Verify Claude Code picks it up**

Restart Claude Code, then run `/mcp` in the chat. Expected: `daggerheart` appears with status `connected` and 4 tools listed.

**Step 3: Commit vault config**

```bash
cd '/Users/chrisdhanaraj/Documents/Grand Central'
git add .mcp.json
git commit -m "chore: register daggerheart MCP server"
```

---

## Task 12: End-to-End Smoke Test

**Step 1: Test discovery**

Ask Claude Code:
> Use list_entries to show me all classes in Daggerheart

Expected: 9 class names (Bard, Druid, Guardian, Ranger, Rogue, Seraph, Sorcerer, Warrior, Wizard).

**Step 2: Test direct lookup**

> Use get_entry to get the full Warrior class

Expected: Full Warrior.md content including class features, hope feature, subclasses.

**Step 3: Test monster filter**

> Use query_monsters to find Tier 1 Bruiser monsters from both sources

Expected: Mix of SRD adversaries and bestiary creatures tagged tier=1 + role containing "Bruiser".

**Step 4: Test semantic search**

> Use search_srd to find the rules about spending Hope tokens

Expected: Top results from README.md and class files discussing Hope spending mechanics.

**Step 5: Test a real session prep task**

> I need a Tier 2 encounter for a crew of 4 players. Find me 2-3 interesting Tier 2 adversaries and look up what Fear token options are available for the GM

Expected: Claude calls `query_monsters` for Tier 2 entries and `search_srd` for Fear token rules — all in one turn.

---

## Notes

- **Re-indexing**: If you update the SRD files, re-run `npm run index`. It clears and rebuilds the full index.
- **Keeping SRD fresh**: The `srd/` folder is a manual copy. To update it, re-run the `rsync` from Task 2.
- **API key security**: The OPENAI_API_KEY in `.mcp.json` is plaintext. The vault `.mcp.json` is git-tracked — consider moving the key to an env var sourced from your shell profile instead, using `"env": {}` and relying on the inherited environment.
- **Cost**: Embedding the full corpus costs ~$0.01. Each search query costs ~$0.0001 (one embedding call).
