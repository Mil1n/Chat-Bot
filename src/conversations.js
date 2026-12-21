export function orderedChats(chats) {
  return [...chats.filter((c) => c.pinned), ...chats.filter((c) => !c.pinned)];
}

export const fold = (text) => text.toLowerCase().replaceAll("ё", "е");

export function* findChats(chats, query) {
  const term = fold(query.trim());
  for (const chat of orderedChats(chats)) {
    let found = false;
    if (term) {
      for (let index = chat.messages.length - 1; index >= 0; index--) {
        const { text, sender } = chat.messages[index];
        const at = fold(text).indexOf(term);
        if (at < 0) continue;
        found = true;
        const end = at + term.length;
        yield {
          chat, index, sender, term,
          before: (at > 42 ? "…" : "") + text.slice(Math.max(0, at - 42), at),
          match: text.slice(at, end),
          after: text.slice(end, end + 50) + (text.length > end + 50 ? "…" : ""),
        };
      }
    }
    if (!found && fold(chat.title).includes(term)) yield { chat };
  }
}

// Drafts stay out of the synced state and ZIP archives. Storage can be disabled or full.
export function draftStorage(account) {
  const prefix = "milo.draft:" + JSON.stringify(account ?? null) + ":";
  const key = (id) => prefix + JSON.stringify(id);
  const memory = new Map();
  function read(id) {
    if (memory.has(id)) return memory.get(id);
    try {
      const draft = JSON.parse(sessionStorage.getItem(key(id)));
      if (typeof draft?.text === "string" && draft.text.length <= 6000 &&
          (draft.fileId == null || typeof draft.fileId === "string") &&
          (draft.learning == null || typeof draft.learning === "string")) return draft;
    } catch { /* No accessible draft. */ }
    return {};
  }
  function forget(id) {
    memory.delete(id);
    try { sessionStorage.removeItem(key(id)); } catch { /* Memory only. */ }
  }
  function write(id, draft) {
    if (!draft.text && !draft.fileId && !draft.learning) return forget(id);
    memory.set(id, draft);
    try { sessionStorage.setItem(key(id), JSON.stringify(draft)); } catch { /* Memory only. */ }
  }
  function clear() {
    memory.clear();
    try {
      for (const name of Object.keys(sessionStorage)) {
        if (name.startsWith(prefix)) sessionStorage.removeItem(name);
      }
    } catch { /* Memory only. */ }
  }
  return { read, write, forget, clear };
}
