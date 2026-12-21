import { zipSync, unzipSync, strFromU8, strToU8 } from "fflate";
import { maxBytes, validateState } from "./state.js";

const filename = "milo.json";
export const categories = {
  chats: "Чаты", documents: "Файлы", facts: "Ответы", personas: "Персонажи", notes: "Заметки",
};

export function archive(state) {
  validateState(state);
  const bytes = strToU8(JSON.stringify({ format: "milo", version: 1, state }));
  return zipSync({ [filename]: bytes }, { level: 4 });
}

export function unpack(bytes) {
  if (bytes.length > maxBytes + 65536) throw new Error("Слишком большой архив.");
  let count = 0;
  const files = unzipSync(bytes, {
    filter(entry) {
      if (++count > 1 || entry.name !== filename || entry.originalSize > maxBytes) {
        throw new Error("Нужен архив Мило с одним файлом milo.json.");
      }
      return true;
    },
  });
  const result = JSON.parse(strFromU8(files[filename]));
  if (result?.format !== "milo" || result.version !== 1) throw new Error("Неподдерживаемая версия архива.");
  validateState(result.state);
  return result.state;
}

function label(item) {
  return item.title || item.name || item.question || item.text || "Без названия";
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const identity = (item) => label(item).toLowerCase().trim();

function linkDocuments(chat, ids) {
  if (!ids.size) return chat;
  const copy = structuredClone(chat);
  for (const message of copy.messages) {
    if (ids.has(message.fileId)) message.fileId = ids.get(message.fileId);
    for (const ref of message.citations || []) {
      if (ids.has(ref.fileId)) ref.fileId = ids.get(ref.fileId);
    }
  }
  return copy;
}

// Match chats by ID only. Two different conversations can share a title.
export function planImport(current, incoming) {
  const conflicts = [];
  const additions = [];
  const skipped = [];
  const profile = ["name", "preferences", "interests"];
  const applyProfile = profile.some((key) => current.settings[key] !== incoming.settings[key]);
  if (applyProfile && profile.some((key) => current.settings[key])) {
    conflicts.push({ key: "profile", title: "Имя, интересы и предпочтения" });
  }
  // Resolve previously uploaded copies before comparing the chats that cite them.
  const fileIds = new Map();
  const reserved = new Set(incoming.documents.map((doc) => doc.id));
  for (const key of ["documents", ...Object.keys(categories).filter((key) => key !== "documents")]) {
    const byId = new Map(current[key].map((item) => [item.id, item]));
    const byName = new Map(current[key].map((item) => [identity(item), item]));
    for (const record of incoming[key]) {
      const item = key === "chats" ? linkDocuments(record, fileIds) : record;
      const named = key !== "chats" && byName.get(identity(item));
      const match = byId.get(item.id) || (key === "documents" && reserved.has(named?.id) ? null : named);
      if (key === "documents" && match) reserved.add(match.id);
      if (!match) additions.push({ key, item });
      else if (same(match, { ...item, id: match.id })) {
        skipped.push(item);
        if (key === "documents" && match.id !== item.id) fileIds.set(item.id, match.id);
      } else conflicts.push({ key, item, match, title: categories[key] + " · " + label(item).slice(0, 100) });
    }
  }
  return {
    conflicts, additions, skipped, applyProfile,
    merge(approved) {
      const result = structuredClone(current);
      const replaceProfile = !conflicts.some((c) => c.key === "profile") ||
        conflicts.some((c, i) => c.key === "profile" && approved.has(i));
      if (replaceProfile) {
        for (const key of profile) result.settings[key] = incoming.settings[key];
      }
      // Never enable a cloud provider, sharing, or automatic speech through a ZIP.
      if (Object.keys(categories).every((key) => !current[key].length) && replaceProfile) {
        Object.assign(result.settings, {
          theme: incoming.settings.theme, accent: incoming.settings.accent,
          persona: incoming.settings.persona, debate: incoming.settings.debate, disabled: incoming.settings.disabled,
        });
      }
      for (const { key, item } of additions) result[key].push(item);
      conflicts.forEach(({ key, match, item }, index) => {
        if (key === "profile" || !approved.has(index)) return;
        const position = result[key].findIndex((v) => v.id === match.id);
        // A different file with the same name must not inherit the old file's links.
        result[key][position] = key === "documents" ? item : { ...item, id: match.id };
      });
      if (!result.active && result.chats.some((c) => c.id === incoming.active)) result.active = incoming.active;
      validateState(result);
      return result;
    },
  };
}
