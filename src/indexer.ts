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
      // sqlite-vec's vec0 primary key must be bound as a BigInt — a plain JS
      // number is rejected with "Only integers are allowed for primary key values".
      insertVec.run(BigInt(result.lastInsertRowid), embeddings[i]);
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
