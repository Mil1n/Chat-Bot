import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { ApiError } from "./providers.js";

// A cookie is a bearer token. Only accept IDs issued by this server.
export function openStore(filename) {
  const db = new DatabaseSync(filename);
  db.exec(`CREATE TABLE IF NOT EXISTS workspaces (
    id TEXT PRIMARY KEY, version INTEGER NOT NULL DEFAULT 0, content TEXT
  )`);
  const get = db.prepare("SELECT version, content FROM workspaces WHERE id = ?");
  const create = db.prepare("INSERT INTO workspaces(id) VALUES (?)");
  const update = db.prepare("UPDATE workspaces SET version = version + 1, content = ? WHERE id = ? AND version = ?");
  return {
    read(id, res) {
      const row = get.get(id);
      if (row) return { version: row.version, state: JSON.parse(row.content) };
      const token = randomUUID();
      create.run(token);
      res.setHeader("Set-Cookie", `milo=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000`);
      return { version: 0, state: null };
    },
    write(id, { state, version }) {
      if (!Number.isSafeInteger(version) || !Array.isArray(state?.chats) || !Array.isArray(state.documents) ||
          !Array.isArray(state.facts) || !Array.isArray(state.personas) || !state.settings) {
        throw new ApiError(400, "Неверный формат данных.");
      }
      if (!update.run(JSON.stringify(state), id, version).changes) {
        throw new ApiError(409, "Данные изменились в другой вкладке. Обновите страницу.");
      }
      return { version: version + 1 };
    },
    close: () => db.close(),
  };
}
