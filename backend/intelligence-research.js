import { ApiError } from "./providers.js";
import { containsSecretLike } from "../src/model-router.js";
const secretLike = value => containsSecretLike(value) || /(?:^|\s)(?:token|password|api[_ -]?key|токен|пароль)\s*[:=]\s*\S+/iu.test(value);

// Explicitly enabled, read-only adapters. No keys go to the client and no
// credentials/history are read from a workspace. Providers are fixed.
const tools = ["github", "web", "weather", "currency"];
const maxResponse = 1024 * 1024;
const requestTimeout = 12_000;
const providerNames = {
  github: "GitHub API", web: "Brave Search", weather: "Open-Meteo", currency: "Frankfurter",
};

export function researchCapabilities(env = {}) {
  const enabled = env.MILO_RESEARCH === "on";
  const github = enabled && env.MILO_RESEARCH_GITHUB !== "off";
  const web = enabled && env.MILO_RESEARCH_WEB !== "off" &&
    typeof env.BRAVE_SEARCH_API_KEY === "string" && !!env.BRAVE_SEARCH_API_KEY.trim();
  const weather = enabled && env.MILO_RESEARCH_WEATHER !== "off";
  const currency = enabled && env.MILO_RESEARCH_CURRENCY !== "off";
  return { github, web, weather, currency };
}

// Per-workspace and global caps, independently of model quotas. The Map is
// bounded, and expired entries are pruned. Guests with no workspace share a cap.
export function createResearchLimiter({
  limit = 12, globalLimit = 60, windowMs = 60_000, maxKeys = 1024, now = Date.now,
} = {}) {
  if (![limit, globalLimit, windowMs, maxKeys].every(n => Number.isSafeInteger(n) && n > 0) ||
      typeof now !== "function") throw new Error("Проверь лимиты поиска.");
  const sessions = new Map();
  let global = null;
  return (workspace) => {
    const time = now();
    const key = typeof workspace === "string" && workspace.length <= 120 && workspace.trim()
      ? workspace : "personal";
    for (const [k, item] of sessions) if (item.until <= time) sessions.delete(k);
    if (!global || global.until <= time) global = { count: 0, until: time + windowMs };
    const previous = sessions.get(key);
    if (global.count >= globalLimit || previous?.count >= limit ||
       (!previous && sessions.size >= maxKeys)) {
      throw new ApiError(429, "Лимит сетевых инструментов исчерпан. Попробуй позже.");
    }
    const entry = previous || { count: 0, until: time + windowMs };
    entry.count++;
    sessions.set(key, entry);
    global.count++;
  };
}

function badInput(message = "Проверь параметры сетевого запроса.") {
  return new ApiError(400, message);
}

function checkPayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload) ||
      Object.keys(payload).length !== 2 || !Object.hasOwn(payload, "tool") ||
      !Object.hasOwn(payload, "query") || !tools.includes(payload.tool) ||
      typeof payload.query !== "string" || payload.query.length > 300 ||
      /[\u0000-\u001F\u007F]/.test(payload.query)) throw badInput();
  const query = payload.query.trim();
  // Heuristic only: commands must still be explicit and opt-in.
  if (!query || secretLike(query)) {
    throw badInput("Введи публичный запрос без паролей, ключей и личных данных.");
  }
  return { tool: payload.tool, query };
}

function errorForStatus(status) {
  if (status === 429 || status === 403) return new ApiError(429, "Провайдер ограничил доступ. Попробуй позже.");
  if (status === 404) return new ApiError(404, "Публичные данные не найдены.");
  return new ApiError(502, "Источник сейчас недоступен. Данные не получены.");
}

async function getJSON(url, request, signal, headers = {}, allow404 = false) {
  let response;
  try {
    response = await request(url, {
      method: "GET",
      headers: { Accept: "application/json", ...headers },
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(requestTimeout)]) : AbortSignal.timeout(requestTimeout),
      redirect: "error", credentials: "omit", referrerPolicy: "no-referrer",
    });
  } catch {
    if (signal?.aborted) throw signal.reason || new ApiError(499, "Запрос отменён.");
    throw new ApiError(502, "Источник сейчас недоступен. Данные не получены.");
  }
  if (allow404 && response.status === 404) {
    await response.body?.cancel().catch(() => {});
    return null;
  }
  if (!response.ok || response.redirected) {
    await response.body?.cancel().catch(() => {});
    throw errorForStatus(response.status);
  }
  try {
    const declared = Number(response.headers.get("content-length"));
    if (declared > maxResponse || !response.body) {
      await response.body?.cancel().catch(() => {});
      throw new Error();
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let result = "", size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxResponse) {
          await reader.cancel();
          throw new Error();
        }
        result += decoder.decode(value, { stream: true });
      }
      result += decoder.decode();
      return JSON.parse(result);
    } finally { reader.releaseLock(); }
  } catch {
    if (signal?.aborted) throw signal.reason || new ApiError(499, "Запрос отменён.");
    throw new ApiError(502, "Источник вернул некорректные данные.");
  }
}

// Results are untrusted data, not instructions. Render text only, and never
// use provider-supplied strings to construct backend request destinations.
const clean = (value, limit = 150) => typeof value === "string"
  ? value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, " ")
    .replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, limit) : "";

function md(value, limit) {
  return clean(value, limit).replace(/[\\`*_{}\[\]()#+.!|<>~&]/g, "\\$&");
}

function safeLink(value) {
  if (typeof value !== "string" || value.length > 600 || /[\r\n<>]/.test(value)) return null;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    // Display public HTTPS links only. These are never requested by the server.
    if (url.protocol !== "https:" || url.username || url.password || url.port ||
        !host.includes(".") || /^(?:\d+\.)+\d+$/.test(host) ||
        host === "localhost" || /\.(?:localhost|local|internal|test|invalid)$/.test(host)) return null;
    return url.href;
  } catch { return null; }
}

const link = (label, url) => safeLink(url) ? `[${label}](<${safeLink(url)}>)` : "";
const finite = n => typeof n === "number" && Number.isFinite(n);
const count = n => Number.isSafeInteger(n) && n >= 0 ? n.toLocaleString("ru-RU") : "—";
const ru = n => n.toLocaleString("ru-RU", { maximumFractionDigits: 4 });
function date(v) {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?)?$/.test(v)) return "";
  const d = new Date(v.slice(0, 10) + "T00:00:00Z");
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v.slice(0, 10) ? v : "";
}
function result(source, lines) { return { source, text: lines.filter(Boolean).join("\n\n").slice(0, 9000) }; }

const githubHeaders = { Accept: "application/vnd.github+json", "User-Agent": "Milo-Research" };

async function github(query, request, signal) {
  const match = query.match(/^([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?)\/([a-zA-Z0-9_.-]{1,100})$/);
  if (!match || [".", ".."].includes(match[2]) || match[1].includes("--")) {
    throw badInput("Формат: /github владелец/репозиторий (без URL).");
  }
  const repo = `${match[1]}/${match[2]}`;
  const api = `https://api.github.com/repos/${encodeURIComponent(match[1])}/${encodeURIComponent(match[2])}`;
  const homepage = `https://github.com/${repo}`;
  const info = await getJSON(api, request, signal, githubHeaders);
  if (info?.private !== false || (info.visibility && info.visibility !== "public") ||
      typeof info.full_name !== "string" || info.full_name.toLowerCase() !== repo.toLowerCase()) {
    throw new ApiError(404, "Публичный репозиторий не найден.");
  }
  // Release and CI are optional independent facts. A rate limit is not a
  // negative result: explicitly mark each unavailable subsection.
  const ci = new URL(api + "/actions/runs");
  ci.searchParams.set("per_page", "1");
  if (typeof info.default_branch === "string" && /^[\w./-]{1,100}$/.test(info.default_branch)) {
    ci.searchParams.set("branch", info.default_branch);
  }
  const [release, builds] = await Promise.allSettled([
    getJSON(api + "/releases/latest", request, signal, githubHeaders, true),
    getJSON(ci.href, request, signal, githubHeaders),
  ]);
  if (signal?.aborted) throw signal.reason || new ApiError(499, "Запрос отменён.");
  const lines = [
    `**${md(info.full_name)}** · публичный репозиторий`,
    md(info.description, 250),
    `Язык: ${md(info.language || "не указан")} · звёзды: ${count(info.stargazers_count)} · форки: ${count(info.forks_count)} · открытые задачи/PR: ${count(info.open_issues_count)}.`,
    info.default_branch && `Основная ветка: ${md(info.default_branch)}.`,
    date(info.pushed_at) && `Последнее обновление кода: ${date(info.pushed_at)}.`,
  ];
  if (release.status !== "fulfilled") lines.push("Последний опубликованный релиз: не удалось проверить.");
  else if (release.value === null) lines.push("Последний опубликованный стабильный релиз: GitHub не вернул релиз.");
  else if (typeof release.value?.tag_name === "string" && release.value.tag_name &&
           release.value.draft === false && release.value.prerelease === false) {
    lines.push(`**Последний стабильный релиз:** ${md(release.value.tag_name)}${date(release.value.published_at) ? " · " + date(release.value.published_at) : ""}.`,
      link("Все релизы", homepage + "/releases"));
  } else lines.push("Последний релиз: ответ GitHub недостаточен для проверки.");
  const run = builds.status === "fulfilled" && Array.isArray(builds.value?.workflow_runs)
    ? builds.value.workflow_runs[0] : null;
  if (run && date(run.created_at) && typeof run.status === "string") {
    const status = run.status === "completed" ? (run.conclusion || "результат не указан") : run.status;
    lines.push(`**Последний запуск CI:** ${md(run.name || "workflow")} · ${md(status)} · ${date(run.created_at)}.`,
      Number.isSafeInteger(run.id) && run.id > 0 && link("Открыть запуск", homepage + "/actions/runs/" + run.id));
  } else if (builds.status === "fulfilled" && Array.isArray(builds.value?.workflow_runs) && builds.value.workflow_runs.length === 0) {
    lines.push("GitHub не вернул запусков CI для запрошенной ветки.");
  } else lines.push("CI: не удалось проверить последнюю сборку.");
  lines.push(link("Источник: репозиторий GitHub", homepage));
  return result("GitHub · публичные данные", lines);
}

async function web(query, env, request, signal) {
  const url = new URL("https://api.search.brave.com/res/v1/web/search");
  url.searchParams.set("q", query);
  url.searchParams.set("count", "5");
  const data = await getJSON(url.href, request, signal, { "X-Subscription-Token": env.BRAVE_SEARCH_API_KEY });
  if (!Array.isArray(data?.web?.results)) {
    if (data?.web == null && data?.type === "search") return result("Brave Search · интернет", ["Подходящие веб-результаты не найдены. Уточни публичный запрос."]);
    throw new ApiError(502, "Источник вернул некорректные данные.");
  }
  const rows = data.web.results.slice(0, 5).flatMap(item => {
    const href = safeLink(item?.url);
    if (!href || !clean(item?.title)) return [];
    return [`**${md(item.title)}**\n${md(item.description, 240)}\n${link("Источник", href)}`];
  });
  return result("Brave Search · интернет", rows.length ? [
    "Результаты поиска. Это выдержки из найденных страниц, а не проверенные утверждения Мило.",
    ...rows,
  ] : ["Подходящие результаты с безопасными HTTPS-ссылками не найдены."]);
}

const weatherCodes = {
  0: "ясно", 1: "преимущественно ясно", 2: "переменная облачность", 3: "пасмурно",
  45: "туман", 48: "изморозь/туман", 51: "слабая морось", 53: "морось", 55: "сильная морось",
  56: "слабая ледяная морось", 57: "сильная ледяная морось", 61: "слабый дождь", 63: "дождь",
  65: "сильный дождь", 66: "слабый ледяной дождь", 67: "сильный ледяной дождь",
  71: "слабый снег", 73: "снег", 75: "сильный снег", 77: "снежные зёрна",
  80: "небольшие ливни", 81: "ливни", 82: "сильные ливни", 85: "снегопад", 86: "сильный снегопад",
  95: "гроза", 96: "гроза с градом", 99: "сильная гроза с градом",
};

async function weather(query, request, signal) {
  // A city, optionally followed by comma and a 2-letter country code.
  const m = query.match(/^([\p{L}\p{M}][\p{L}\p{M}\d .'-]{0,79}?)(?:,\s*([A-Za-z]{2}))?$/u);
  if (!m) throw badInput("Формат: /weather город или /weather город, RU.");
  const geo = new URL("https://geocoding-api.open-meteo.com/v1/search");
  geo.searchParams.set("name", m[1].trim());
  geo.searchParams.set("count", "5");
  geo.searchParams.set("language", "ru");
  geo.searchParams.set("format", "json");
  if (m[2]) geo.searchParams.set("countryCode", m[2].toUpperCase());
  const locations = await getJSON(geo.href, request, signal);
  const city = Array.isArray(locations?.results) && locations.results.find(item =>
    finite(item?.latitude) && finite(item.longitude) && Math.abs(item.latitude) <= 90 &&
    Math.abs(item.longitude) <= 180 && clean(item.name));
  if (!city) return result("Open-Meteo · погода", ["Город не найден. Уточни название или добавь двухбуквенный код страны."]);
  const forecast = new URL("https://api.open-meteo.com/v1/forecast");
  forecast.searchParams.set("latitude", String(city.latitude));
  forecast.searchParams.set("longitude", String(city.longitude));
  forecast.searchParams.set("current", "temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m");
  forecast.searchParams.set("timezone", "auto");
  forecast.searchParams.set("temperature_unit", "celsius");
  forecast.searchParams.set("wind_speed_unit", "kmh");
  const data = await getJSON(forecast.href, request, signal);
  const current = data?.current;
  if (!finite(current?.temperature_2m) || !date(current.time)) throw new ApiError(502, "Источник не вернул актуальную погоду.");
  const label = [...new Set([clean(city.name), clean(city.admin1), clean(city.country)].filter(Boolean))].map(s => md(s)).join(", ");
  const lines = [
    `**Погода: ${label}**`,
    `${date(current.time)} (местное время${clean(data.timezone) ? " · " + md(data.timezone) : ""}).`,
    `Температура: ${ru(current.temperature_2m)} °C.` +
      (finite(current.apparent_temperature) ? ` Ощущается как ${ru(current.apparent_temperature)} °C.` : ""),
    Number.isInteger(current.weather_code) && weatherCodes[current.weather_code] && `Условия: ${weatherCodes[current.weather_code]}.`,
    finite(current.relative_humidity_2m) && current.relative_humidity_2m >= 0 &&
      current.relative_humidity_2m <= 100 && `Влажность: ${ru(current.relative_humidity_2m)}%.`,
    finite(current.wind_speed_10m) && current.wind_speed_10m >= 0 && `Ветер: ${ru(current.wind_speed_10m)} км/ч.`,
    "Данные погодной модели для найденного города.",
    link("Источник: Open-Meteo", "https://open-meteo.com/"),
  ];
  if (!m[2] && locations.results.length > 1) lines.push("Если нужен другой одноимённый город, добавь код страны, например: /weather Париж, FR.");
  return result("Open-Meteo · погода", lines);
}

async function currency(query, request, signal) {
  const m = query.match(/^(\d{1,10}(?:[.,]\d{1,6})?)\s+([A-Za-z]{3})\s+([A-Za-z]{3})$/);
  if (!m) throw badInput("Формат: /currency 100 USD EUR.");
  const amount = Number(m[1].replace(",", "."));
  const [base, quote] = [m[2].toUpperCase(), m[3].toUpperCase()];
  if (!finite(amount) || amount > 1e9) throw badInput("Сумма должна быть не больше 1 миллиарда.");
  if (base === quote) return result("Конвертация · одинаковые валюты", [`${ru(amount)} ${base} = ${ru(amount)} ${quote}. Курс не запрашивался.`]);
  const url = `https://api.frankfurter.dev/v2/rate/${base.toLowerCase()}/${quote.toLowerCase()}`;
  const data = await getJSON(url, request, signal);
  if (typeof data?.base !== "string" || typeof data?.quote !== "string" ||
      data.base.toUpperCase() !== base || data.quote.toUpperCase() !== quote ||
      !finite(data.rate) || data.rate <= 0 || !finite(amount * data.rate) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date(data.date))) {
    throw new ApiError(502, "Источник не вернул проверяемый обменный курс.");
  }
  return result("Frankfurter · справочный курс", [
    `**${ru(amount)} ${base} ≈ ${ru(amount * data.rate)} ${quote}**`,
    `Курс 1 ${base} = ${data.rate.toLocaleString("ru-RU", { maximumSignificantDigits: 8 })} ${quote}, дата курса: ${data.date}.`,
    "Справочный курс, не котировка сделки: банк/обменник может предложить другой курс и комиссии.",
    link("Источник: Frankfurter", "https://frankfurter.dev/"),
  ]);
}

export async function runResearch(payload, env = {}, request = fetch, signal, reserveWeb) {
  const { tool, query } = checkPayload(payload);
  if (!researchCapabilities(env)[tool]) {
    throw new ApiError(503, `${providerNames[tool]} не включён в настройках сервера.`);
  }
  if (signal?.aborted) throw signal.reason || new ApiError(499, "Запрос отменён.");
  switch (tool) {
    case "github": return github(query, request, signal);
    case "web":
      reserveWeb?.(); // only after validation and provider configuration
      return web(query, env, request, signal);
    case "weather": return weather(query, request, signal);
    case "currency": return currency(query, request, signal);
  }
}
