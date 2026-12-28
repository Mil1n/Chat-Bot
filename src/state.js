import { maxChars, docSize } from "./documents.js";
import { validMemoryMetadata } from "./intelligence-memory.js";
import { validWorkspace } from "./workspaces.js";

const string = (s) => typeof s === "string";
const validId = (id) => string(id) && id.length > 0 && id.length <= 120;
const strings = (list) => Array.isArray(list) && list.every(string);
const ids = (list) => Array.isArray(list) && list.every(validId) && new Set(list).size === list.length;
export const maxBytes = 16 * 1024 * 1024;

function records(list, check) {
  return Array.isArray(list) && ids(list.map((item) => item?.id)) && list.every(check);
}

export function validMetadata(meta) {
  const s = meta?.settings;
  return !!s && [s.name, s.preferences, s.interests, s.persona].every(string) &&
    ["local", "openai", "gemini", "ollama"].includes(s.provider) &&
    ["dark", "light"].includes(s.theme) && ["orange", "violet", "mint", "ocean"].includes(s.accent) &&
    [s.share, s.debate, s.speak].every((v) => typeof v === "boolean") && strings(s.disabled) &&
    [s.autoRoute, s.longContext, s.research, s.verifyAnswers].every((v) => v == null || typeof v === "boolean") &&
    (s.workspace == null || validWorkspace(s.workspace)) &&
    ids(meta.chatIds) && ids(meta.documentIds) &&
    (meta.active === null || meta.chatIds.includes(meta.active)) &&
    records(meta.facts, (f) => string(f.question) && string(f.answer) && strings(f.keywords)) &&
    records(meta.personas, (p) => [p.name, p.instruction, p.intro].every(string)) &&
    records(meta.notes, (n) => string(n.text) && validMemoryMetadata(n));
}

function validParent(chat) {
  const link = chat.parent;
  return link == null || (validId(link.chatId) && link.chatId !== chat.id &&
    (link.messageId === null || validId(link.messageId)));
}

export function validChanges(chats, documents) {
  return records(chats, (c) => string(c.title) && validParent(c) && (c.workspace == null || validWorkspace(c.workspace)) && (c.pinned == null || typeof c.pinned === "boolean") && Array.isArray(c.messages) && c.messages.every((m) =>
    ["user", "bot"].includes(m?.sender) && string(m.text) &&
    (m.fileId == null || validId(m.fileId)) &&
    ["choices", "references", "matched"].every((key) => m[key] == null || strings(m[key])) &&
    (m.citations == null || (Array.isArray(m.citations) && m.citations.length <= 5 && m.citations.every((item) =>
      validId(item?.fileId) && Number.isSafeInteger(item.index) && item.index >= 0 && string(item.label)))) &&
    [m.subject, m.source, m.providerName].every((v) => v == null || string(v))
  )) && records(documents, (d) => string(d.title) && Array.isArray(d.parts) && d.parts.every((part) =>
    string(part?.text) && (part.page === null || Number.isSafeInteger(part.page))));
}

export function metadata({ settings, active, chats, documents, facts, personas, notes }) {
  return { settings, active, facts, personas, notes, chatIds: chats.map((c) => c.id), documentIds: documents.map((d) => d.id) };
}

export function validateState(state) {
  if (!validChanges(state?.chats, state?.documents) || !validMetadata(metadata(state))) {
    throw new Error("Повреждённые или несовместимые данные.");
  }
  if (state.documents.reduce((n, d) => n + docSize(d), 0) > maxChars ||
      new TextEncoder().encode(JSON.stringify(state)).length > maxBytes - 1024) {
    throw new Error("Слишком много данных для одного профиля.");
  }
}

// The client replaces documents as units. Chat messages and metadata are mutable.
export function changes(value, previous = {}) {
  const meta = metadata(value);
  const snapshot = {
    meta: JSON.stringify(meta),
    chats: new Map(value.chats.map((c) => [c.id, JSON.stringify(c)])),
    documents: new Map(value.documents.map((d) => [d.id, d])),
  };
  const patch = {};
  if (previous.meta !== snapshot.meta) patch.meta = meta;
  for (const key of ["chats", "documents"]) {
    const changed = value[key].filter(({ id }) => snapshot[key].get(id) !== previous[key]?.get(id));
    if (changed.length) patch[key] = changed;
  }
  return { snapshot, patch };
}
