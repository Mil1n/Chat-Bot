import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { ApiError } from "./providers.js";
import { changes, validChanges, validMetadata, maxBytes } from "../src/state.js";
import { maxChars, docSize } from "../src/documents.js";

function requireValid(value) {
  if (!value) throw new ApiError(400, "Неверный формат данных.");
}

export function transaction(db, work) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function openStore(filename) {
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS workspaces (
      id TEXT PRIMARY KEY, version INTEGER NOT NULL DEFAULT 0, content TEXT
    );
    CREATE TABLE IF NOT EXISTS chats (
      owner TEXT REFERENCES workspaces(id), id TEXT, body TEXT NOT NULL, PRIMARY KEY(owner, id)
    );
    CREATE TABLE IF NOT EXISTS documents (
      owner TEXT REFERENCES workspaces(id), id TEXT, title TEXT NOT NULL, chars INTEGER, bytes INTEGER,
      PRIMARY KEY(owner, id)
    );
    CREATE TABLE IF NOT EXISTS fragments (
      owner TEXT, document TEXT, position INTEGER, page INTEGER, content TEXT NOT NULL,
      PRIMARY KEY(owner, document, position),
      FOREIGN KEY(owner, document) REFERENCES documents(owner, id) ON DELETE CASCADE
    );
  `);
  const get = db.prepare("SELECT version, content FROM workspaces WHERE id = ?");
  const create = db.prepare("INSERT INTO workspaces(id) VALUES (?)");
  const saveMeta = db.prepare("UPDATE workspaces SET version = ?, content = ? WHERE id = ?");
  const saveChat = db.prepare("INSERT OR REPLACE INTO chats VALUES (?,?,?)");
  const replaceFile = db.prepare("INSERT OR REPLACE INTO documents VALUES (?,?,?,?,?)");
  const addPart = db.prepare("INSERT INTO fragments VALUES (?,?,?,?,?)");
  const readChats = db.prepare("SELECT id, body FROM chats WHERE owner = ?");
  const readFiles = db.prepare("SELECT id, title FROM documents WHERE owner = ?");
  const readParts = db.prepare("SELECT document, page, content FROM fragments WHERE owner = ? ORDER BY document, position");
  const sizes = db.prepare(`SELECT
    (SELECT coalesce(sum(length(cast(body as blob))),0) FROM chats WHERE owner=?) +
    coalesce(sum(bytes),0) AS bytes, coalesce(sum(chars),0) AS chars FROM documents WHERE owner=?`);

  function reconcile(id, table, order, incoming, prior) {
    const keep = new Set(order);
    const known = new Set(prior);
    for (const item of incoming) {
      requireValid(keep.has(item.id));
      known.add(item.id);
    }
    const remove = db.prepare(`DELETE FROM ${table} WHERE owner=? AND id=?`);
    for (const key of known) if (!keep.has(key)) remove.run(id, key);
    requireValid(order.every((key) => known.has(key)));
  }

  function apply(id, version, previous, { meta = previous, chats = [], documents = [] }) {
    requireValid(validMetadata(meta) && validChanges(chats, documents));
    reconcile(id, "chats", meta.chatIds, chats, previous?.chatIds);
    reconcile(id, "documents", meta.documentIds, documents, previous?.documentIds);
    for (const c of chats) saveChat.run(id, c.id, JSON.stringify(c));
    for (const d of documents) {
      replaceFile.run(id, d.id, d.title, docSize(d), Buffer.byteLength(JSON.stringify(d)));
      d.parts.forEach((part, index) => addPart.run(id, d.id, index, part.page, part.text));
    }
    const json = JSON.stringify(meta);
    const size = sizes.get(id, id);
    if (size.chars > maxChars || size.bytes + Buffer.byteLength(json) > maxBytes) {
      throw new ApiError(413, "Слишком много данных для одного профиля.");
    }
    saveMeta.run(version, json, id);
  }

  // Convert v2.0 data on first access, preserving the cookie and revision.
  function unpack(id, row) {
    const old = JSON.parse(row.content);
    if (!old?.chats) return old;
    const { patch } = changes(old);
    apply(id, row.version, null, patch);
    return patch.meta;
  }
  function load(id) {
    const row = get.get(id);
    if (!row) return null;
    const meta = unpack(id, row);
    if (!meta) return { version: row.version, state: null };
    const { chatIds, documentIds, ...state } = meta;
    const chats = new Map(readChats.all(id).map((c) => [c.id, JSON.parse(c.body)]));
    const files = new Map(readFiles.all(id).map((f) => [f.id, { ...f, parts: [] }]));
    for (const part of readParts.iterate(id)) {
      files.get(part.document).parts.push({ text: part.content, page: part.page });
    }
    state.chats = chatIds.map((key) => chats.get(key));
    state.documents = documentIds.map((key) => files.get(key));
    return { version: row.version, state };
  }

  return {
    db,
    read(id, res) {
      return transaction(db, () => {
        const existing = load(id);
        if (existing) return existing;
        const token = randomUUID();
        create.run(token);
        res.setHeader("Set-Cookie", `milo=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000`);
        return { version: 0, state: null };
      });
    },
    write(id, { version, state, patch }) {
      return transaction(db, () => {
        const row = get.get(id);
        if (!row || row.version !== version) throw new ApiError(409, "Данные изменились в другой вкладке. Обновите страницу.");
        if (state) {
          requireValid(validChanges(state.chats, state.documents));
          patch = changes(state).patch;
        }
        requireValid(patch && typeof patch === "object");
        apply(id, version + 1, unpack(id, row), patch);
        return { version: version + 1 };
      });
    },
    close: () => db.close(),
  };
}
