# daggerheart-ai

MCP server for semantic search over the Daggerheart SRD (~790 markdown files +
212 bestiary creatures), exposed to Claude Code during DnD session prep.

## Tools

- **search_srd** — semantic search across all rules, abilities, classes, equipment, and lore.
- **get_entry** — fetch a named entry by category + name (exact or partial match).
- **query_monsters** — filter adversaries + creatures by tier, role, thematic
  `family`, difficulty range, attack range, keyword, and source. Bestiary
  environments are excluded by default (`include_environments` to add them).
- **list_entries** — list every entry in a category.

## How it works

Content is indexed once into a local SQLite database (`srd.db`) with
`text-embedding-3-small` embeddings (1536-dim) stored in `sqlite-vec`. Searches
use sqlite-vec KNN with a brute-force cosine fallback.

Embeddings run through the **Netflix GenAI Platform** via
`@netflix-internal/nflx-genai` — **no API key**. Auth is Metatron mTLS through
your local Model Gateway proxy; only a registered `projectId` is required.

## Setup

Prerequisites: Node 18+, a running local Model Gateway proxy + Metatron
(see `go/modelgateway`), and a registered GenAI project ID.

```bash
npm install                 # uses .npmrc: Netflix registry + legacy-peer-deps
cp .env.example .env        # GENAI_PROJECT_ID (defaults to "subtext")
```

### SRD content

The `srd/` folder is git-ignored. Populate it from your vault copy, then index:

```bash
rsync -a --exclude='.git' --exclude='.build' --exclude='.github' \
  '/path/to/daggerheart-srd/' srd/

GENAI_PROJECT_ID=subtext npm run index   # one-time; clears + rebuilds the index
npm run build
```

Re-run `npm run index` after any SRD change.

## Register with Claude Code

Add to the relevant project/vault `.mcp.json`:

```json
"daggerheart": {
  "type": "stdio",
  "command": "node",
  "args": ["/Users/chrisdhanaraj/projects/daggerheart-ai/dist/index.js"],
  "env": { "GENAI_PROJECT_ID": "subtext" }
}
```

Restart Claude Code, then `/mcp` should show `daggerheart` connected with 4 tools.

## Scripts

| Script | Purpose |
|--------|---------|
| `npm run index` | Embed the SRD into `srd.db` (one-time / after SRD updates) |
| `npm run build` | Compile `src/` → `dist/` |
| `npm run dev`   | Run the server from source via tsx |
| `npm start`     | Run the built server (`dist/index.js`) |

## Notes

- **Never write to stdout** in the server — it is the JSON-RPC channel. Logs go to stderr.
- `openai` is pinned to **6.22.0** for nflx-genai SDK auth compatibility (6.42.0 breaks it).
- sqlite-vec `vec0` primary keys must be bound as `BigInt` in better-sqlite3.
- Rebuild (`npm run build`) after any change under `src/`.
