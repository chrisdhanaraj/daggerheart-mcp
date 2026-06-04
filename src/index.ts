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
    description: 'Filter adversaries and creatures by tier, role, thematic family (e.g. "Unseelie Fae", "Demons", "Subterranean"), Difficulty range, attack range (Melee/Close/Far), or keyword. Returns full stat blocks. Covers both the SRD adversaries folder and the Incredible Creatures bestiary. Bestiary environments are excluded by default (set include_environments to add them). Use for encounter building.',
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
