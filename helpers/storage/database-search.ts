import { query } from "../../src/utility/database/libsql/database.js";

export type DatabaseSearchKind = "archive" | "media" | "workshop" | "community";

export interface DatabaseSearchResult {
  document_id: string;
  kind: DatabaseSearchKind;
  title: string;
  snippet: string;
  rank: number;
}

const allowedKinds = new Set<DatabaseSearchKind>(["archive", "media", "workshop", "community"]);

export async function searchDatabaseContent(input: {
  guildId: string;
  queryText: string;
  kinds?: readonly DatabaseSearchKind[];
  limit?: number;
}): Promise<DatabaseSearchResult[]> {
  if (!/^\d{17,20}$/.test(input.guildId)) throw new Error("A valid guild context is required for database search.");
  const searchText = input.queryText.trim();
  if (!searchText || searchText.length > 160) return [];
  const kinds = input.kinds?.length ? [...new Set(input.kinds)] : [...allowedKinds];
  if (!kinds.length || kinds.some(kind => !allowedKinds.has(kind))) {
    throw new Error("The requested database search category is not supported.");
  }
  if (input.limit !== undefined && (!Number.isSafeInteger(input.limit) || input.limit < 1 || input.limit > 30)) throw new Error("Search result limit must be between 1 and 30.");
  const limit = input.limit ?? 15;
  const kindSql = kinds.map((_, index) => "$" + (index + 3)).join(",");
  try {
    return await query<DatabaseSearchResult>(
      "SELECT document_id,kind,title,snippet(database_search_fts,4,'[',']','…',18) AS snippet," +
      " bm25(database_search_fts) AS rank FROM database_search_fts" +
      " WHERE database_search_fts MATCH $1 AND (guild_id=$2 OR guild_id='0')" +
      " AND kind IN (" + kindSql + ") ORDER BY rank LIMIT $" + (kinds.length + 3),
      [searchText, input.guildId, ...kinds, limit],
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/fts5|syntax error|malformed match/i.test(message)) {
      throw new Error("The search query contains unsupported search syntax.");
    }
    throw error;
  }
}
