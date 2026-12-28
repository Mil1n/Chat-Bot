import { changes } from "./state.js";
import { chunks } from "./documents.js";

export function initialState(storage) {
  function old(name, fallback) {
    try {
      return JSON.parse(storage.getItem("chatBot." + name)) ?? fallback;
    } catch {
      return fallback;
    }
  }
  const ratings = old("ratings", []);
  const messages = old("messages", []).filter((m) => m.text && m.text !== "Печатаю ответ…")
    .map((m) => ({ ...m, rating: ratings.findLast((r) => r.messageId === m.id)?.rating }));
  const custom = old("customPersona", "");
  const selected = old("persona", "friendly");
  const chat = { id: crypto.randomUUID(), title: "Прежний диалог", messages };
  return {
    active: messages.length ? chat.id : null,
    chats: messages.length ? [chat] : [],
    settings: {
      name: old("userProfile", {}).name || "", interests: "", preferences: "",
      theme: old("theme", "light"), accent: "orange", debate: old("debate", false),
      persona: selected === "custom" && !custom ? "friendly" : selected,
      provider: "local", disabled: [], share: false, speak: false, autoRoute: false, longContext: false, research: false, verifyAnswers: true, workspace: "general",
    },
    personas: custom ? [{ id: "custom", name: "Свой", instruction: custom, intro: "" }] : [],
    facts: old("customFaq", []).map((f) => ({
      id: crypto.randomUUID(), question: f.topic, keywords: f.keywords, answer: f.answer,
    })),
    documents: old("customKnowledge", []).map((d) => ({
      id: crypto.randomUUID(), title: d.title, parts: chunks(d.content),
    })),
    notes: [],
  };
}

async function browserStore() {
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open("milo", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("workspaces");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const state = await new Promise((resolve, reject) => {
    const req = db.transaction("workspaces").objectStore("workspaces").get("current");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return {
    state, models: {}, mode: "IndexedDB",
    write(value) {
      return new Promise((resolve, reject) => {
        const tx = db.transaction("workspaces", "readwrite");
        tx.objectStore("workspaces").put(value, "current");
        tx.oncomplete = resolve;
        tx.onabort = () => reject(new Error("Не удалось сохранить данные в браузере."));
      });
    },
  };
}

export async function connect() {
  const response = await fetch("api/state");
  if (response.status === 404 || response.ok && !response.headers.get("content-type")?.includes("application/json")) {
    return browserStore();
  }
  if (response.status === 401) return null;
  if (!response.ok) throw new Error("Сервер не смог загрузить данные.");
  let { state, version, models, account, semantic, research, usage } = await response.json();
  let previous = state && changes(state).snapshot;
  return {
    state, models, account, semantic, research: research || {}, usage, mode: "SQLite",
    async write(value) {
      const { snapshot, patch } = changes(value, previous || undefined);
      if (!Object.keys(patch).length) return;
      const result = await fetch("api/state", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ patch, version, account }),
      });
      const data = await result.json();
      if (!result.ok) throw new Error(data.error);
      version = data.version;
      previous = snapshot;
    },
  };
}

// Coalesce fast updates and send only one revision at a time.
export function trackChanges(store, state, report) {
  let pending = false;
  let writing = false;
  let unsafe = false;
  window.addEventListener("beforeunload", (event) => {
    if (writing || unsafe) {
      event.preventDefault();
      event.returnValue = true;
    }
  });
  return async () => {
    pending = true;
    if (writing) return;
    writing = true;
    try {
      while (pending) {
        pending = false;
        await store.write(state);
      }
      unsafe = false;
      report("");
    } catch (error) {
      unsafe = true;
      report("Изменения не сохранены. " + error.message);
    } finally {
      writing = false;
    }
  };
}
