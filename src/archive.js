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
  for (const key of Object.keys(categories)) {
    const byId = new Map(current[key].map((item) => [item.id, item]));
    const byName = new Map(current[key].map((item) => [identity(item), item]));
    for (const item of incoming[key]) {
      const match = byId.get(item.id) || (key !== "chats" && byName.get(identity(item)));
      if (!match) additions.push({ key, item });
      else if (same(match, { ...item, id: match.id })) skipped.push(item);
      else conflicts.push({ key, item, match, title: categories[key] + " · " + label(item).slice(0, 100) });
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
        result[key][position] = { ...item, id: match.id };
      });
      if (!result.active && result.chats.some((c) => c.id === incoming.active)) result.active = incoming.active;
      validateState(result);
      return result;
    },
  };
}
