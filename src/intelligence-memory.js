// Local, deterministic memory helpers. These functions only propose/read records;
// the caller owns confirmation, persistence, and the explicit sharing preference.
import { canonical, normalize } from "./search.js";

export const memoryCategories = ["Личное", "Работа", "Обучение", "Проекты", "Предпочтения", "Прочее"];
const STOP = new Set("а и или я мы ты вы он она они мне меня мой моя мое мои наш нас про о об от у в на к с по для из это что как когда где ли кто почему какой какие который чем хочу надо можно нужно пожалуйста найди найти покажи расскажи память помнишь помни запомни забудь забыл поиск подробности еще подробнее значит дальше факт заметк заметки заметка".split(" "));
const string = (v, max = 6000) => typeof v === "string" ? v.trim().slice(0, max) : "";
const tokens = (s) => [...new Set(normalize(string(s)).split(" ").filter((w) => w.length >= 2 && !STOP.has(w)).map(canonical))];
const exact = (a, b) => normalize(a || "") === normalize(b || "");
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const validDate = (v) => typeof v === "string" && ISO.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;

function date(value) {
  const d = value === undefined ? new Date() : new Date(value);
  return Number.isFinite(d.getTime()) ? d.toISOString() : new Date().toISOString();
}

// Deliberately conservative: do not infer a conflict for hobbies, language
// learning, projects, or other facts that can legitimately coexist.
function topicOf(value) {
  const n = normalize(string(value));
  if (/^(?:меня зовут|мое имя|мой ник|мой псевдоним)\s+\S/.test(n)) {
    return /^(мой ник|мой псевдоним)/.test(n) ? "nickname" : "name";
  }
  if (/^(?:я живу|я проживаю)\s+(?:в|на)\s+\S|^мой город(?: проживания)?\s+\S/.test(n)) return "residence";
  if (/^мне\s+\d+\s+(?:лет|год|года)$|^мой возраст\s+\d+\b/.test(n)) return "age";
  if (/^мой основной язык программирования\s+\S/.test(n)) return "main-language";
  if (/^мой основной язык общения\s+\S/.test(n)) return "preferred-language";
  if (/^мой основной (?:компьютер|ноутбук)\s+\S/.test(n)) return "main-device";
  return "";
}

export function inferMemoryCategory(value) {
  const n = normalize(string(value));
  if (/(?:работаю|работа|должность|работодатель|компания|коллег|зарплат|офис)/.test(n)) return "Работа";
  if (/(?:учусь|я учу|изуч|обучени|урок|университет|школ|курсы?|экзамен|студент)/.test(n)) return "Обучение";
  if (/(?:репозитори|github|проект|релиз|mil1n|код|программ|сервер)/.test(n)) return "Проекты";
  if (/(?:предпочитаю|нравится|люблю|не люблю|любим|удобнее|предпочтени)/.test(n)) return "Предпочтения";
  if (topicOf(n) || /(?:семья|день рождения|дома|живу|имя|возраст|хобби)/.test(n)) return "Личное";
  return "Прочее";
}

// Formats of common credential values. This is only defence in depth, never
// a guarantee that arbitrary text contains no private information.
export function isSensitiveMemoryText(value) {
  return /-----BEGIN [^-]*PRIVATE KEY-----|\bBearer\s+[A-Za-z0-9._~+\/=-]{8,}|\b(?:sk-(?:proj-)?[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|AKIA[A-Z0-9]{16})\b|(?:api[_ -]?key|password|passphrase|access[_ -]?token|secret|пароль|токен|секрет|ключ api)\s*[:=]\s*["']?\S{4,}|\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/i.test(string(value));
}

function cleanTags(value, text) {
  const list = typeof value === "string" ? value.split(",") : Array.isArray(value) ? value : tokens(text).filter((t) => t.length >= 4).slice(0, 5);
  return [...new Set(list.map((t) => string(t, 30).toLocaleLowerCase("ru-RU")).filter(Boolean))].slice(0, 8);
}

/** A new or edited note, without an id. The caller must explicitly confirm. */
export function memoryNote(value, { previous, category, tags, now } = {}) {
  const text = string(value);
  const when = date(now);
  const createdAt = validDate(previous?.createdAt) ? previous.createdAt : when;
  const selected = memoryCategories.includes(category) ? category : memoryCategories.includes(previous?.category) ? previous.category : inferMemoryCategory(text);
  const topic = topicOf(text);
  return {
    text, category: selected, tags: cleanTags(tags, text), topic,
    createdAt,
    updatedAt: [when, createdAt, validDate(previous?.updatedAt) ? previous.updatedAt : when].sort().at(-1),
  };
}

/** Optional fields only. Older `{id,text}` records remain valid. */
export function validMemoryMetadata(note) {
  if (!note || typeof note !== "object") return false;
  return (note.category == null || memoryCategories.includes(note.category)) &&
    (note.tags == null || Array.isArray(note.tags) && note.tags.length <= 8 && note.tags.every((t) => typeof t === "string" && t.length > 0 && t.length <= 30)) &&
    (note.topic == null || typeof note.topic === "string" && note.topic.length <= 80) &&
    (note.createdAt == null || validDate(note.createdAt)) &&
    (note.updatedAt == null || validDate(note.updatedAt)) &&
    (!note.createdAt || !note.updatedAt || note.createdAt <= note.updatedAt);
}

/** Explicit user requests, not autonomous extraction from normal chat. */
export function memoryIntent(question) {
  const q = string(question);
  const remember = q.match(/^(?:\/remember|запомни)(?:[,:]\s*|\s+)(?:что\s+)?([\s\S]+)$/i);
  if (remember?.[1].trim()) return { action: "remember", text: remember[1].trim() };
  const forget = q.match(/^(?:\/forget|забудь|удали из памяти)(?:[,:]\s*|\s+)(?:что\s+)?([\s\S]+)$/i);
  if (forget?.[1].trim()) return { action: "forget", text: forget[1].trim() };
  const query = q.match(/^(?:\/memory|(?:найди|поищи|покажи)\s+в\s+памяти|что\s+(?:ты\s+)?(?:помнишь|запомнил)\s+(?:про|о|об))(?:[,:]\s*|\s+)([\s\S]+)$/i);
  if (query?.[1].trim()) return { action: "search", text: query[1].trim().replace(/[?？!]+$/, "").trim() };
  if (/^\/memory\s*$/i.test(q)) return { action: "search", text: "" };
  return null;
}

export function memoryProposal(notes, value, options = {}) {
  const note = memoryNote(value, options);
  const list = (Array.isArray(notes) ? notes : []).filter((n) => n && typeof n.text === "string" && n.id !== options.previous?.id);
  const duplicates = list.filter((n) => exact(n.text, note.text));
  if (duplicates.length) return { kind: "duplicate", note, matches: duplicates };
  const conflicts = note.topic ? list.filter((n) => topicOf(n.text) === note.topic) : [];
  return { kind: conflicts.length ? "conflict" : "new", note, matches: conflicts };
}

/** Stable relevance ranking; no positive match for unrelated notes. */
export function findMemories(notes, query, { category, limit = 5 } = {}) {
  const q = tokens(query), nq = normalize(string(query));
  const max = Number.isSafeInteger(limit) ? Math.min(20, Math.max(0, limit)) : 5;
  const records = (Array.isArray(notes) ? notes : []).filter((n) => n && string(n.text));
  const rows = [];
  for (const [index, note] of records.entries()) {
    const group = memoryCategories.includes(note.category) ? note.category : inferMemoryCategory(note.text);
    if (category && category !== group) continue;
    const textWords = new Set(tokens(note.text));
    const metadataWords = new Set(tokens([group, ...(Array.isArray(note.tags) ? note.tags.filter((t) => typeof t === "string") : [])].join(" ")));
    const textMatches = q.filter((w) => textWords.has(w)).length;
    const metadataMatches = q.filter((w) => !textWords.has(w) && metadataWords.has(w)).length;
    const textNorm = normalize(note.text);
    const phrase = nq.length >= 3 && textNorm.includes(nq);
    const identical = nq.length > 0 && textNorm === nq;
    if (nq && !textMatches && !metadataMatches && !phrase && !identical) continue;
    const score = identical ? 100 : (phrase ? 5 : 0) + textMatches * 2 + metadataMatches;
    rows.push({ note, score, index, recent: validDate(note.updatedAt) ? Date.parse(note.updatedAt) : 0 });
  }
  return rows.sort((a, b) => b.score - a.score || b.recent - a.recent || a.index - b.index).slice(0, max).map(({ note }) => note);
}

/** Candidates for a delete-confirmation UI. No automatic deletion or mutation. */
export function forgetCandidates(notes, query) {
  const q = string(query);
  if (!q) return [];
  const list = (Array.isArray(notes) ? notes : []).filter((n) => n && typeof n.text === "string");
  const duplicates = list.filter((n) => exact(n.text, q));
  if (duplicates.length) return duplicates.slice(0, 20);
  const topic = topicOf(q);
  const topicMatches = topic ? list.filter((n) => topicOf(n.text) === topic) : [];
  return topicMatches.length ? topicMatches.slice(0, 20) : findMemories(list, q, { limit: 6 });
}

function label(note) {
  const category = memoryCategories.includes(note.category) ? note.category : inferMemoryCategory(note.text);
  const iso = validDate(note.updatedAt) ? note.updatedAt.slice(0, 10) : "без даты";
  return `${category} · ${iso}`;
}

/** Explicit memory lookup only; output remains personal and local. */
export function memoryReply(question, state) {
  const intent = memoryIntent(question);
  if (intent?.action !== "search") return null;
  // The longstanding general profile recall (incl. name/interests/preferences)
  // must still win for «что ты помнишь обо мне» and similar stock questions.
  if (/^(?:мне|меня|себе)$/.test(normalize(intent.text))) return null;
  const notes = findMemories(state?.notes, intent.text, { limit: 7 });
  return {
    source: "Память", personal: true,
    text: notes.length ? "Нашёл в твоих сохранённых заметках:\n\n" + notes.map((n) => `• ${n.text} (${label(n)})`).join("\n") :
      "Подходящих заметок нет. Я могу поискать по другой теме или предложить сохранить новый факт.",
    confidence: "Сохранённые тобой факты",
  };
}

/** Only use this text after the existing explicit profile-sharing opt-in. */
export function relevantMemoryText(notes, question, { limit = 4, maxChars = 1000 } = {}) {
  const bound = Number.isSafeInteger(maxChars) ? Math.min(1500, Math.max(0, maxChars)) : 1000;
  if (!tokens(question).length || bound < 1) return "";
  const eligible = findMemories((Array.isArray(notes) ? notes : []).filter((n) => n && !isSensitiveMemoryText(n.text)), question, { limit });
  const items = [];
  let length = 0;
  for (const note of eligible) {
    const line = `[${label(note)}] ${note.text.replace(/\s+/g, " ")}`;
    if (length + line.length + 1 > bound) continue;
    items.push(line);
    length += line.length + 1;
  }
  return items.join("\n");
}

const PROVIDERS = new Set(["openai", "gemini", "ollama"]);
function shareable(m, provider) {
  return !!m && m.provider === provider && !m.personal && !m.fileId && !m.excerpt && !m.explicitSnippet && !m.receipt &&
    !m.citation && !m.citations?.length && typeof m.text === "string" && m.text.trim() &&
    !/выбранный фрагмент\s*:|^Печатаю ответ…$/i.test(m.text) && !/^(?:память|поиск по файлу|база знаний)/i.test(m.source || "") &&
    !isSensitiveMemoryText(m.text);
}

function clip(text, max) {
  const flat = string(text).replace(/\s+/g, " ");
  if (flat.length <= max) return flat;
  const last = flat.lastIndexOf(" ", max - 1);
  return flat.slice(0, last > max * 0.65 ? last : max - 1) + "…";
}

/**
 * Keep only already-shared, complete, same-provider exchanges. A personal/file
 * turn excludes its whole pair, not just one message (whose partner may repeat
 * that information). Old context is extractive verbatim quotes, not an LLM
 * summary; it is bounded and enabled only by the caller's explicit setting.
 */
// Legacy/default recent history preserves a trailing already-routed user turn,
// but never echoes a personal/file pair. Older-context retrieval remains stricter.
export function recentProviderHistory(history, provider) {
  if (!PROVIDERS.has(provider) || !Array.isArray(history)) return [];
  const recent = [];
  for (let i = 0; i < history.length; i++) {
    const user = history[i], bot = history[i + 1];
    if (user?.sender !== "user") continue;
    if (bot?.sender === "bot") {
      if (shareable(user, provider) && shareable(bot, provider)) recent.push(user, bot);
      i++;
    } else if (i === history.length - 1 && shareable(user, provider)) recent.push(user);
  }
  const result = recent.slice(-12).map(({sender, text}) => ({sender, text: text.slice(0, 3000)}));
  // Slicing an odd-length set must not start with the answer to an omitted question.
  if (result[0]?.sender === "bot") result.shift();
  return result;
}

export function splitProviderHistory(history, provider, question, { longContext = false } = {}) {
  if (!PROVIDERS.has(provider) || !Array.isArray(history)) return { history: [], olderContext: "", olderCount: 0 };
  const pairs = [];
  for (let i = 0; i + 1 < history.length; i++) {
    const u = history[i], a = history[i + 1];
    if (u?.sender !== "user" || a?.sender !== "bot") continue;
    if (shareable(u, provider) && shareable(a, provider)) pairs.push({ user: u, bot: a, index: i });
    i++;
  }
  const recent = pairs.slice(-6);
  const recentMessages = recent.flatMap(({ user, bot }) => [user, bot].map(({ sender, text }) => ({ sender, text: text.slice(0, 3000) })));
  if (!longContext || pairs.length <= 6 || isSensitiveMemoryText(question)) return { history: recentMessages, olderContext: "", olderCount: 0 };
  let q = tokens(question);
  if (!q.length && recent.length) q = tokens(recent.at(-1).user.text);
  if (!q.length) return { history: recentMessages, olderContext: "", olderCount: 0 };
  const older = pairs.slice(0, -6).map((pair) => {
    const user = new Set(tokens(pair.user.text)), bot = new Set(tokens(pair.bot.text));
    const matched = q.filter((term) => user.has(term) || bot.has(term)).length;
    return { ...pair, matched, score: q.reduce((n, term) => n + (user.has(term) ? 2 : bot.has(term) ? 1 : 0), 0) };
  }).filter((p) => p.matched >= (q.length > 4 ? 2 : 1)).sort((a, b) => b.score - a.score || b.index - a.index).slice(0, 3).sort((a, b) => a.index - b.index);
  const quotes = older.map(({ user, bot }) => `Вы: «${clip(user.text, 170)}»\nМило: «${clip(bot.text, 250)}»`);
  const prefix = "Ранее в этом же диалоге (цитаты уже отправленных реплик; не новые факты):\n";
  const olderContext = quotes.length ? (prefix + quotes.join("\n\n")).slice(0, 1500) : "";
  return { history: recentMessages, olderContext, olderCount: quotes.length };
}
