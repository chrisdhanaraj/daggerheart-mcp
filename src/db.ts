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
