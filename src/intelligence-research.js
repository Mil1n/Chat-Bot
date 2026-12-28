import { containsSecretLike } from "./model-router.js";
const secretLike = value => containsSecretLike(value) || /(?:^|\s)(?:token|password|api[_ -]?key|токен|пароль)\s*[:=]\s*\S+/iu.test(value);

// External research is opt-in. Unlike the language-model path, only the
// explicitly typed command query is sent, never history, notes or documents.
export const researchCommands = Object.freeze([
  { command: "github", title: "Публичный GitHub", example: "/github Mil1n/Chat-Bot", usage: "/github владелец/репозиторий", source: "GitHub" },
  { command: "web", title: "Веб-поиск Brave", example: "/web текущая версия Node.js", usage: "/web публичный запрос", source: "Brave Search" },
  { command: "weather", title: "Погода", example: "/weather Пенза, RU", usage: "/weather город, RU", source: "Open-Meteo" },
  { command: "currency", title: "Курсы валют", example: "/currency 100 USD EUR", usage: "/currency сумма USD EUR", source: "Frankfurter" },
]);

export function parseResearchCommand(question) {
  if (typeof question !== "string") return null;
  const match = question.match(/^\/(github|web|weather|currency)(?:\s+([\s\S]*))?$/i);
  if (!match) return null;
  return { tool: match[1].toLowerCase(), query: (match[2] || "").trim() };
}

function safeUsage(value) {
  if (!value || typeof value.allowed !== "boolean" || typeof value.day !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(value.day) ||
      ![value.requests, value.limit, value.remaining].every(v => Number.isSafeInteger(v) && v >= 0) ||
      value.remaining !== Math.max(0, value.limit - value.requests)) return null;
  const { day, allowed, requests, limit, remaining } = value;
  return { day, allowed, requests, limit, remaining };
}
function answer(text) {
  return { source: "Сетевые инструменты", text, personal: true };
}

export async function researchReply(question, {
  enabled = false, disabled = [], capabilities = {}, request = fetch, signal,
} = {}) {
  const cmd = parseResearchCommand(question);
  if (!cmd) return null;
  const def = researchCommands.find(x => x.command === cmd.tool);
  if (enabled !== true) return answer("Сетевые инструменты выключены. Включи их в настройках, если разрешаешь отправлять только текст явно выбранного запроса внешнему публичному сервису. Не включай личные данные, пароли и ключи.");
  if (Array.isArray(disabled) && disabled.includes(cmd.tool)) return answer(`Команда /${cmd.tool} выключена. Включи её в настройках инструментов.`);
  if (capabilities?.[cmd.tool] !== true) return answer(`Сервис ${def.source} не настроен на сервере или недоступен в статическом режиме. Данные не получены.`);
  if (!cmd.query) return answer(`Формат: ${def.usage}. Не вводи личные данные и секреты.`);
  if (cmd.query.length > 300 || /[\u0000-\u001f\u007f]/.test(cmd.query)) return answer("Введи публичный запрос в одну строку (до 300 символов). Данные не отправлены.");
  if (secretLike(cmd.query)) return answer("Запрос похож на пароль или токен. Удали секретные данные; запрос не отправлен.");
  if (signal?.aborted) throw signal.reason || new Error("Запрос отменён.");

  try {
    const response = await request("api/research", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(cmd),
      credentials: "same-origin",
      redirect: "error",
      signal,
    });
    if (response.status === 429) return answer("Лимит сетевых запросов исчерпан. Попробуй позже. Данные не получены.");
    if (response.status === 400) {
      // Only safe, known, local phrasing is displayed; never arbitrary error bodies.
      return answer(`Проверь формат: ${def.usage}. Не вводи пароли, ключи или другие личные данные. Данные не получены.`);
    }
    if (response.status === 404) return answer("Публичные данные не найдены.");
    if (!response.ok) return answer("Сетевой источник недоступен. Данные не получены.");
    if (!response.headers.get("content-type")?.includes("application/json")) return answer("Сетевой инструмент недоступен в статическом режиме. Данные не получены.");
    const data = await response.json();
    if (typeof data?.text !== "string" || !data.text.trim() || data.text.length > 9000 ||
        typeof data.source !== "string" || !data.source.trim() || data.source.length > 120) {
      return answer("Сетевой источник вернул некорректные данные.");
    }
    // Treat model/provider output as untrusted display-only data. Mark
    // personal so it cannot become cross-provider model history implicitly.
    const usage = safeUsage(data.usage);
    return { text: data.text, source: data.source, personal: true, ...(usage ? { usage } : {}) };
  } catch (error) {
    if (signal?.aborted) throw error;
    return answer("Сетевой источник недоступен. Данные не получены.");
  }
}
