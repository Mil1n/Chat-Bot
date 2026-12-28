import { canonical, citations, normalize } from "./search.js";

const maxParts = 2400;
const maxPartLength = 1000;
const maxQueryTerms = 12;
const maxFiles = 5;
const stop = new Set(("а и или но я ты он мы вы его она ее с у в во по за об о для на из от до под про при " +
  "как чем зачем почему что чей кто где какой какая какие сколько когда это есть ли мне меня тебе тебя мой " +
  "моя твой можно будет бы то пожалуйста расскажи подскажи дай найди найти показать покажи " +
  "файл файла файлах файлы файле файлов документ документа документы документах документе документов " +
  "данные данных информацию информации сравни сопоставь исследуй проанализируй анализ отчет отчёт " +
  "сделай составь таблица таблицу таблицы извлеки выпиши выписать извлечь только несколько всеми всех двух").split(" "));

// A small, transparent vocabulary, not embedding similarity or factual inference.
const topicAliases = new Map();
for (const group of [
  "доставка доставку доставки доставкой доставить перевозка перевозки перевозку транспортировка транспортировки shipping delivery shipment",
  "срок сроки срокам сроков дедлайн дедлайны дата даты крайний окончательный deadline",
  "выручка выручки выручку оборот оборота доход доходы доходов revenue",
  "расход расхода расходы расходов расходам затраты затрат издержки expense expenses costs",
  "температура температуре температуры градусы temperature",
  "мощность мощности мощностью power",
  "длительность продолжительность время duration",
  "наличие остаток остатки запас запасы stock",
  "договор договора контракт контракта соглашение contract",
  "количество количеству объем объём объемы объёмы quantity amount",
  "адрес местоположение расположение location",
  "сотрудник сотрудники персонал работник работники",
  "площадь площади размер размеры",
  "лицензия лицензии разрешение разрешения",
  "результат результаты итог итоги",
  "цена цены стоимость стоимости ценник прайс price pricing",
  "бюджет бюджеты лимит лимиты budget",
  "версия версии выпуск релиз release",
  "гарантия гарантии warranty",
  "скидка скидки discount rebate",
  "март марта марте march",
  "январь января январе january",
  "февраль февраля феврале february",
  "апрель апреля апреле april",
]) {
  const values = normalize(group).split(" ");
  const key = canonical(values[0]);
  for (const word of values) topicAliases.set(word, key);
}
const term = (word) => topicAliases.get(word) ?? canonical(word);
const words = (value) => normalize(value).split(" ").filter(Boolean);
const tokens = (value) => [...new Set(words(value)
  .filter((w) => !stop.has(w) && (w.length >= 3 || /\d/.test(w)))
  .map(term))];
const queryTokens = (value) => tokens(String(value).slice(0, 360)).slice(0, maxQueryTerms);

// Conservative typo matching used for ranking, never sufficient on its own.
function near(a, b) {
  if (a === b || Math.min(a.length, b.length) < 6 || Math.abs(a.length - b.length) > 1 || /\d/.test(a + b)) return false;
  let i = 0;
  while (a[i] === b[i] && i < a.length) i++;
  if (a.length !== b.length) return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
  return a.slice(i + 1) === b.slice(i + 1) ||
    (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
}

const labels = {
  research: "Исследование документов", compare: "Сравнение документов",
  report: "Отчёт по документам", table: "Числа и таблицы",
};

export function parseDocumentIntent(question) {
  if (typeof question !== "string") return null;
  const text = question.trim();
  const explicit = text.match(/^\/(research|compare|report|table)(?:\s+([\s\S]*))?$/i);
  if (explicit) return { mode: explicit[1].toLowerCase(), query: (explicit[2] || "").trim().slice(0, 360) };
  // No ordinary question, bare "report", or unrelated comparison is intercepted.
  const norm = text.replace(/ё/gi, "е");
  const nat = norm.match(/^(?:пожалуйста[, ]+)?(сравни(?:те)?|сопоставь(?:те)?|исследуй(?:те)?|проанализируй(?:те)?|(?:составь|подготовь|сделай)(?:те)?\s+отчет|(?:извлеки|выпиши|покажи)(?:те)?\s+(?:таблиц[уы]|числа|числовые данные))\s+([\s\S]+)$/i);
  // Unicode boundaries, not ASCII-only \b, for Russian file names.
  if (!nat || !/(?:^|[^\p{L}])(?:файл|документ)[а-я]*(?=$|[^\p{L}])|\b(?:files|documents)\b/iu.test(nat[2])) return null;
  const action = nat[1].toLowerCase();
  const mode = /^(сравни|сопоставь)/.test(action) ? "compare" :
    /отчет/.test(action) ? "report" : /^(извлеки|выпиши|покажи)/.test(action) ? "table" : "research";
  const query = nat[2]
    .replace(/(?:^|[^\p{L}])(?:файл|документ)[а-я]*(?=$|[^\p{L}])/giu, " ")
    .replace(/\b(?:files|documents)\b/gi, " ")
    .replace(/\s+/g, " ").trim();
  return { mode, query: query.slice(0, 360) };
}

function collect(documents, fileId) {
  const result = [];
  let truncated = false;
  for (const file of Array.isArray(documents) ? documents : []) {
    if (!file || typeof file.id !== "string" || typeof file.title !== "string" ||
        (fileId && file.id !== fileId) || !Array.isArray(file.parts)) continue;
    for (const [i, part] of file.parts.entries()) {
      if (!part || typeof part.text !== "string" || !part.text.trim()) continue;
      if (result.length >= maxParts) { truncated = true; break; }
      const text = part.text.slice(0, maxPartLength);
      const ref = part.page ? "стр. " + part.page : "фрагмент " + (i + 1);
      const title = file.title.slice(0, 180);
      result.push({ text, title, source: title + " · " + ref,
        citation: { fileId: file.id, index: i } });
    }
    if (truncated) break;
  }
  return { result, truncated };
}

function rate(parts, query, raw, fallback = false) {
  const frequencies = new Map(query.map((q) => [q, 0]));
  const indexed = parts.map((p) => {
    const terms = tokens(p.text);
    const exact = query.filter((q) => terms.includes(q));
    for (const q of exact) frequencies.set(q, frequencies.get(q) + 1);
    return { ...p, terms, exact };
  });
  const cleanPhrase = normalize(raw);
  const hits = [];
  for (const p of indexed) {
    const approximate = query.filter((q) => !p.exact.includes(q) && p.terms.some((t) => near(q, t)));
    const matched = [...p.exact, ...approximate];
    const coverage = matched.length / (query.length || 1);
    const exactRatio = p.exact.length / (query.length || 1);
    if (query.length && (!p.exact.length || coverage < 0.66 ||
        (query.length > 1 && matched.length < 2) || exactRatio < 0.5)) continue;
    if (fallback && (query.length < 2 || coverage !== 1 || p.exact.length < 2 || exactRatio < 0.75)) continue;
    const specific = p.exact.reduce((sum, q) =>
      sum + 1 + Math.log((indexed.length + 1) / ((frequencies.get(q) || 0) + 1)), 0);
    const phrase = cleanPhrase && normalize(p.text).includes(cleanPhrase) ? 0.5 : 0;
    hits.push({ ...p, matched, score: coverage * 4 + specific + approximate.length * 0.25 + phrase });
  }
  return hits.sort((a, b) => b.score - a.score);
}

function distinct(hits, max = maxFiles) {
  const ids = new Set();
  return hits.filter((p) => {
    if (ids.has(p.citation.fileId)) return false;
    ids.add(p.citation.fileId);
    return true;
  }).slice(0, max);
}

// Markdown syntax from uploaded documents is treated as literal text.
// The UI's existing DOMPurify layer is still responsible for HTML sanitization.
function literal(value) {
  return String(value).replace(/[\\`*_{}\[\]<>#!|~]/g, "\\$&")
    .replace(/\r/g, "").replace(/\u0000/g, "");
}

function excerpt(p, query) {
  const max = 410;
  if (p.text.length <= max) return p.text.trim();
  // Keep the matches in view rather than always selecting the start of a page.
  let start = 0;
  const found = [...p.text.matchAll(/[\p{L}\d]+/gu)]
    .find((match) => query.includes(term(normalize(match[0]))));
  if (found && found.index >= max / 2) {
    start = Math.max(0, found.index - 125);
    const space = p.text.indexOf(" ", start);
    if (space >= 0 && space - start < 35) start = space + 1;
  }
  const end = Math.min(p.text.length, start + max);
  return (start ? "… " : "") + p.text.slice(start, end).trim() + (end < p.text.length ? " …" : "");
}

function quote(value) {
  return literal(value).split("\n").map((line) => "> " + line).join("\n");
}

function evidenceReply(mode, selected, heading, query, { truncated = false, missing = "", anyone = false } = {}) {
  const refs = citations(selected);
  const blocks = selected.map((p, i) => {
    const label = refs[i].label.replace(/\s+/g, " ");
    const body = mode === "table" ? p.rows.join("\n") : excerpt(p, query);
    return "**" + literal(label) + "**\n\n" + quote(body);
  });
  const limitations = mode === "table"
    ? "Это строки из исходного текста. Я не вычисляю итоги, не восстанавливаю столбцы и не заполняю недостающие значения."
    : "Это выдержки из документов, а не новый вывод. Сами источники могут быть неполными или противоречить друг другу.";
  const notice = truncated ? " Просмотр ограничен первыми " + maxParts + " фрагментами." : "";
  return { text: [heading, ...blocks, missing, limitations + notice].filter(Boolean).join("\n\n"),
    source: labels[mode], personal: true, citations: refs,
    matched: [...new Set(selected.flatMap((p) => p.matched || []))],
    confidence: anyone ? "Предварительный обзор" : "Фрагменты документов" };
}

function missingReply(mode, text) {
  return { text, source: labels[mode], personal: true, citations: [],
    confidence: "Нет достаточных совпадений", unknown: true };
}

const number = /(?:^|[^\p{L}\d])[-+]?\d+(?:[.,]\d+)?(?=$|[^\p{L}\d])/u;
const shortRow = (line) => line.length > 200 ? line.slice(0, 200) + " …" : line;
function extractRows(part) {
  const lines = part.text.split("\n").map((s) => s.trim()).filter(Boolean).slice(0, 60);
  const rows = [];
  for (const [i, line] of lines.entries()) {
    if (!number.test(line)) continue;
    let header = lines[i - 1];
    if (header && /^[|:\- ]+$/.test(header)) header = lines[i - 2];
    // Preserve a real nearby table heading and original cells, if there is one.
    if (header && /[|;\t]/.test(header) && /[|;\t]/.test(line) &&
        !/^\s*[|:\- ]+\s*$/.test(header) && !rows.includes(shortRow(header))) rows.push(shortRow(header));
    rows.push(shortRow(line));
    if (rows.length >= 4) break;
  }
  return rows.slice(0, 4);
}

export function analyzeDocuments(question, documents, { fileId } = {}) {
  const intent = parseDocumentIntent(question);
  if (!intent) return null;
  const { mode, query: raw } = intent;
  const query = queryTokens(raw);
  const { result: parts, truncated } = collect(documents, fileId);
  if (!parts.length) return missingReply(mode, fileId
    ? "В выбранном файле нет доступного текста для анализа."
    : "Сначала добавь документы (PDF, TXT или MD), затем повтори запрос.");
  const fileCount = new Set(parts.map((p) => p.citation.fileId)).size;
  if (mode === "compare" && fileCount < 2) return missingReply(mode,
    "Для сравнения нужно не менее двух доступных документов. Добавь второй файл или сними ограничение по одному файлу.");
  if (!query.length && ["research", "compare"].includes(mode)) return missingReply(mode,
    mode === "compare"
      ? "Уточни, по какому критерию сравнивать документы. Например: `/compare сроки доставки`."
      : "Укажи, что найти в документах. Например: `/research условия договора`.");
  let hits = rate(parts, query, raw);
  if (mode === "table") {
    hits = hits.flatMap((p) => {
      const rows = extractRows(p);
      return rows.length ? [{ ...p, rows }] : [];
    });
  }
  const selected = distinct(hits);
  if (!selected.length) return missingReply(mode, mode === "table"
    ? "В доступном тексте не нашёл строк с числами по указанной теме. Я не буду восстанавливать отсутствующую таблицу."
    : "Не нашёл достаточно связанных фрагментов по этому запросу. Уточни тему или добавь другой документ.");
  if (mode === "compare" && selected.length < 2) {
    return evidenceReply(mode, selected, "Недостаточно данных для сравнения: совпадение найдено только в одном документе.",
      query, { truncated, missing: "В других просмотренных документах достаточных совпадений не найдено." });
  }
  const missing = mode === "compare" && selected.length < fileCount
    ? "Показано документов: " + selected.length + " из " + fileCount +
      ". Другие совпадения могут отсутствовать или не войти в ограничение вывода." : "";
  const headings = {
    research: "Нашёл связанные фрагменты:",
    compare: "Сопоставлю цитаты по указанной теме; различия и совпадения лучше проверять по оригиналам:",
    report: query.length ? "Отчёт по найденным фрагментам:" : "Предварительный обзор документов (без заданной темы):",
    table: "Найденные числовые строки и ячейки из исходного текста:",
  };
  return evidenceReply(mode, selected, headings[mode], query, { truncated, missing, anyone: !query.length });
}

// Only for an ordinary unanswered local question. Do not override a measured
// answer or a specific explicit tool, and never infer an answer from a weak hit.
export function hybridDocumentFallback(question, documents, { fileId } = {}) {
  if (typeof question !== "string" || question.trim().startsWith("/") || parseDocumentIntent(question)) return null;
  const query = queryTokens(question);
  if (query.length < 2) return null;
  const { result: parts, truncated } = collect(documents, fileId);
  const selected = distinct(rate(parts, query, question, true), 3);
  if (!selected.length) return null;
  return evidenceReply("research", selected,
    "Готового ответа не нашёл, но есть связанные выдержки из документов:", query, { truncated });
}
