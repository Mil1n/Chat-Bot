// All utilities are deterministic local operations; no code execution or network.
const numberPattern = "[+-]?(?:\\d+(?:[.,]\\d+)?|[.,]\\d+)";
const numeric = (value) => Number(value.replaceAll(",", "."));
const display = (value) => Number.isFinite(value) ? String(Number(value.toPrecision(14))) : "не определён";
const MAX_EXPRESSION = 512;
const MAX_TOKENS = 128;

// A deliberately small recursive-descent grammar, rather than evaluating code.
// exponentiation is right-associative, and unary minus has lower precedence.
function calculate(expression) {
  const input = expression.replaceAll(",", ".").replaceAll("×", "*").replaceAll("÷", "/").replaceAll("−", "-");
  if (!input.trim() || input.length > MAX_EXPRESSION) throw SyntaxError();
  const tokens = [];
  for (let cursor = 0; cursor < input.length;) {
    const rest = input.slice(cursor);
    const match = rest.match(/^\s+/) || rest.match(/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/) || rest.match(/^[()+\-*/^]/);
    if (!match) throw SyntaxError();
    const value = match[0];
    cursor += value.length;
    if (value.trim()) tokens.push(value);
    if (tokens.length > MAX_TOKENS) throw SyntaxError();
  }
  let i = 0;
  const peek = () => tokens[i];
  const take = (token) => peek() === token && (++i, true);
  function atom() {
    if (take("(")) {
      const result = sum();
      if (!take(")")) throw SyntaxError();
      return result;
    }
    const token = tokens[i++];
    if (!token || !/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(token)) throw SyntaxError();
    return finite(Number(token));
  }
  function power() {
    const a = atom();
    return take("^") ? finite(a ** signed()) : a;
  }
  function signed() {
    if (take("+")) return signed();
    if (take("-")) return -signed();
    return power();
  }
  function product() {
    let value = signed();
    while (peek() === "*" || peek() === "/") {
      const op = tokens[i++];
      const right = signed();
      value = finite(op === "*" ? value * right : value / right);
    }
    return value;
  }
  function sum() {
    let value = product();
    while (peek() === "+" || peek() === "-") {
      const op = tokens[i++];
      const right = product();
      value = finite(op === "+" ? value + right : value - right);
    }
    return value;
  }
  const answer = sum();
  if (i !== tokens.length) throw SyntaxError();
  return finite(answer);
}

function finite(value) {
  if (!Number.isFinite(value)) throw RangeError();
  return value;
}

function calculator(input) {
  try { return `${input} = **${display(calculate(input))}**`; }
  catch (error) {
    return error instanceof RangeError ? "Результат не определён." :
      "Введи два числа или более, знаки +, -, *, /, ^ и скобки. Например, `/calc (128 + 12) * 4`.";
  }
}

// Alias tables use documented SI/IEC conventions. Each unit has a dimension
// and either a relative factor or temperature transforms to base kelvins.
const units = new Map();
function unit(dimension, label, factor, aliases, toBase, fromBase) {
  const record = { dimension, label, factor, toBase, fromBase };
  for (const name of aliases) units.set(name, record);
}
function unitName(value) {
  return value.toLowerCase().replaceAll("ё", "е").trim().replace(/\.$/, "").replace(/\s+/g, " ");
}
unit("length", "м", 1, ["m", "м", "метр", "метра", "метров", "метры", "метрах"]);
unit("length", "км", 1000, ["km", "км", "километр", "километра", "километров", "километры", "километрах"]);
unit("length", "см", .01, ["cm", "см", "сантиметр", "сантиметра", "сантиметров", "сантиметры", "сантиметрах"]);
unit("length", "мм", .001, ["mm", "мм", "миллиметр", "миллиметра", "миллиметров"]);
unit("length", "дюйм", .0254, ["in", "inch", "inches", "дюйм", "дюйма", "дюймов", "дюймы"]);
unit("length", "фут", .3048, ["ft", "foot", "feet", "фут", "фута", "футов", "футы"]);
unit("length", "ярд", .9144, ["yd", "yard", "yards", "ярд", "ярда", "ярдов"]);
unit("length", "миля", 1609.344, ["mi", "mile", "miles", "миля", "мили", "миль"]);
unit("mass", "кг", 1, ["kg", "кг", "килограмм", "килограмма", "килограммов", "килограммы"]);
unit("mass", "г", .001, ["g", "г", "грамм", "грамма", "граммов", "граммы"]);
unit("mass", "мг", .000001, ["mg", "мг", "миллиграмм", "миллиграмма", "миллиграммов"]);
unit("mass", "т", 1000, ["t", "т", "тонна", "тонны", "тонн"]);
unit("mass", "фунт", .45359237, ["lb", "lbs", "pound", "pounds", "фунт", "фунта", "фунтов"]);
unit("mass", "унция", .028349523125, ["oz", "ounce", "ounces", "унция", "унции", "унций"]);
unit("time", "с", 1, ["s", "sec", "second", "seconds", "с", "сек", "секунда", "секунды", "секунд"]);
unit("time", "мин", 60, ["min", "minute", "minutes", "мин", "минута", "минуты", "минут"]);
unit("time", "ч", 3600, ["h", "hr", "hour", "hours", "ч", "час", "часа", "часов", "часы"]);
unit("time", "дней", 86400, ["d", "day", "days", "д", "день", "дня", "дней", "дни", "сутки", "суток"]);
unit("time", "нед.", 604800, ["w", "week", "weeks", "нед", "неделя", "недели", "недель"]);
unit("area", "м²", 1, ["m2", "m²", "м2", "м²", "кв м"]);
unit("area", "км²", 1e6, ["km2", "km²", "км2", "км²", "кв км"]);
unit("area", "см²", .0001, ["cm2", "cm²", "см2", "см²", "кв см"]);
unit("area", "га", 10000, ["ha", "га", "гектар", "гектара", "гектаров"]);
unit("volume", "л", 1, ["l", "л", "литр", "литра", "литров", "литры"]);
unit("volume", "мл", .001, ["ml", "мл", "миллилитр", "миллилитра", "миллилитров"]);
unit("volume", "м³", 1000, ["m3", "m³", "м3", "м³", "куб м"]);
unit("temperature", "°C", 1, ["°c", "°с", "c", "celsius", "цельсий", "цельсия"], (n) => n + 273.15, (k) => k - 273.15);
unit("temperature", "°F", 1, ["°f", "f", "fahrenheit", "фаренгейт", "фаренгейта"], (n) => (n - 32) * 5 / 9 + 273.15, (k) => (k - 273.15) * 9 / 5 + 32);
unit("temperature", "K", 1, ["k", "к", "kelvin", "кельвин", "кельвина", "кельвинов"], (n) => n, (k) => k);
unit("data", "Б", 1, ["б", "byte", "bytes", "байт", "байта", "байтов"]);
unit("data", "бит", 1 / 8, ["bit", "bits", "бит", "бита", "битов"]);
const dataSymbols = new Map([["B", units.get("байт")], ["b", units.get("бит")]]);
for (const [prefix, ru, power] of [["k", "к", 1], ["m", "м", 2], ["g", "г", 3], ["t", "т", 4]]) {
  unit("data", `${prefix.toUpperCase()}B`, 1000 ** power, [prefix + "b", ru + "б"]);
  unit("data", `${prefix.toUpperCase()}iB`, 1024 ** power, [prefix + "ib", ru + "иб"]);
  const decimalBits = { dimension: "data", label: `${prefix.toUpperCase()}bit`, factor: 1000 ** power / 8 };
  const binaryBits = { dimension: "data", label: `${prefix.toUpperCase()}ibit`, factor: 1024 ** power / 8 };
  for (const p of [prefix, prefix.toUpperCase()]) {
    dataSymbols.set(p + "B", units.get(prefix + "b"));
    dataSymbols.set(p + "b", decimalBits);
    dataSymbols.set(p + "iB", units.get(prefix + "ib"));
    dataSymbols.set(p + "ib", binaryBits);
  }
  units.set(prefix + "bit", decimalBits);
  units.set(prefix + "ibit", binaryBits);
}
function resolveUnit(name) {
  return dataSymbols.get(name.trim().replace(/\.$/, "")) || units.get(unitName(name));
}

const converters = "Длина, масса, время, площадь, объём, температура и данные (KB = 1000 B, KiB = 1024 B).";
function conversion(input) {
  if (input.length > 200) return null;
  const match = input.match(new RegExp(`^(${numberPattern})\\s*([^<>]+?)\\s+(?:в|to|→|->)\\s+([^<>]+)$`, "iu"));
  if (!match) return null;
  const [, value, fromName, toName] = match;
  const from = resolveUnit(fromName);
  const to = resolveUnit(toName);
  if (!from || !to) return null;
  if (from.dimension !== to.dimension) return "Эти единицы относятся к разным величинам.";
  const n = numeric(value);
  let base = from.toBase ? from.toBase(n) : n * from.factor;
  if (from.dimension === "temperature" && base < -1e-10) return "Температура ниже абсолютного нуля физически невозможна.";
  if (from.dimension === "temperature") base = Math.max(0, base);
  const converted = to.fromBase ? to.fromBase(base) : base / to.factor;
  if (!Number.isFinite(base) || !Number.isFinite(converted)) return "Результат не определён.";
  return `${value} ${from.label} = **${display(converted)} ${to.label}**${from.dimension === "data" ? "\n\nB — байт (8 бит), b — бит. KB = 1000 B, KiB = 1024 B." : ""}`;
}

function percentages(input) {
  const text = input.trim().replaceAll("−", "-");
  if (text.length > 200) return null;
  let match = text.match(new RegExp(`^(${numberPattern})\\s*%\\s*(?:от|of)\\s*(${numberPattern})$`, "iu"));
  if (match) {
    const [, p, base] = match;
    return `${p}% от ${base} = **${display(numeric(base) * numeric(p) / 100)}**`;
  }
  match = text.match(new RegExp(`^(${numberPattern})\\s*([+-])\\s*(${numberPattern})\\s*%$`, "iu")) ||
    text.match(new RegExp(`^(увеличить|увеличь|уменьшить|уменьши|increase|decrease)\\s+(${numberPattern})\\s+(?:на|by)\\s*(${numberPattern})\\s*%$`, "iu"));
  if (match) {
    let value, operation, rate;
    if (/^[+-]$/.test(match[2])) [, value, operation, rate] = match;
    else { value = match[2]; rate = match[3]; operation = /^(?:увелич|increase)/i.test(match[1]) ? "+" : "-"; }
    return `${value} ${operation} ${rate}% = **${display(numeric(value) * (1 + (operation === "+" ? 1 : -1) * numeric(rate) / 100))}**`;
  }
  match = text.match(new RegExp(`^(${numberPattern})\\s+(?:из|от|out of)\\s+(${numberPattern})(?:\\s+(?:в процентах|as a percentage))?$`, "iu"));
  if (match) {
    const [, part, whole] = match;
    const result = numeric(part) / numeric(whole) * 100;
    return Number.isFinite(result) ? `${part} из ${whole} = **${display(result)}%**` : "Результат не определён: целое равно нулю или число слишком велико.";
  }
  return null;
}

const dayMs = 86400000;
const isoPattern = "\\d{4}-\\d{2}-\\d{2}";
function toDate(value) {
  if (!new RegExp(`^${isoPattern}$`).test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date : null;
}
function dateTools(input) {
  if (input.length > 160) return null;
  let match = input.match(new RegExp(`^(${isoPattern})\\s*([+-])\\s*(\\d{1,7})\\s+(д(?:ень|ня|ней|ни)|сут(?:ки|ок)|days?|нед(?:еля|ели|ель)?|weeks?)$`, "iu"));
  if (match) {
    const [, raw, op, count, kind] = match;
    const date = toDate(raw);
    if (!date) return "Некорректная календарная дата.";
    const days = Number(count) * (/^(?:нед|week)/i.test(kind) ? 7 : 1);
    const result = new Date(+date + (op === "+" ? 1 : -1) * days * dayMs);
    if (!Number.isFinite(+result) || result.getUTCFullYear() < 1 || result.getUTCFullYear() > 9999) return "Дата выходит за поддерживаемый диапазон 0001–9999.";
    return `${raw} ${op} ${count} ${kind} = **${result.toISOString().slice(0, 10)}**`;
  }
  match = input.match(new RegExp(`^(?:между\\s+|between\\s+)?(${isoPattern})\\s*(?:и|and|до|to|→|-)\\s*(${isoPattern})$`, "iu"));
  if (match) {
    const first = toDate(match[1]), second = toDate(match[2]);
    if (!first || !second) return "Некорректная календарная дата.";
    return `Между ${match[1]} и ${match[2]}: **${Math.abs(+second - +first) / dayMs} дн.** (без включения начальной даты).`;
  }
  return null;
}

function cleanText(input, limit) {
  return input.trim().slice(0, limit).replace(/[\x00-\x1f\x7f]/g, " ").replace(/([\\`*_{}\[\]<>])/g, "\\$1");
}
function plan(input) {
  if (!input.trim() || input.length > 1000) return "Укажи цель (до 1000 символов), например `/plan Подготовить доклад`, или перечисли задачи через точку с запятой.";
  const items = input.split(";").map((part) => part.trim()).filter(Boolean);
  if (items.length > 1) {
    return `**Локальный чек-лист**\n\n${items.slice(0, 15).map((part) => `- ☐ ${cleanText(part, 200)}`).join("\n")}${items.length > 15 ? "\n\nПоказаны первые 15 задач." : ""}`;
  }
  return `**Шаблон плана: ${cleanText(input, 180)}**\n\n1. Определи ожидаемый результат и критерии готовности.\n2. Разбей работу на 3–5 выполнимых задач.\n3. Оцени ресурсы, ограничения и сроки; назначь ближайший шаг.\n4. Выполни задачи по очереди, проверяя результат каждого этапа.\n5. Проверь критерии готовности и зафиксируй следующие улучшения.\n\nЭто локальный шаблон, а не сгенерированный моделью специализированный план.`;
}
function textStats(input) {
  if (!input.trim() || input.length > 20000) return "Добавь текст (до 20 000 символов), например `/stats Текст для анализа.`";
  const words = input.match(/[\p{L}\p{N}]+(?:[-’'][\p{L}\p{N}]+)*/gu)?.length || 0;
  const characters = [...input];
  const paragraphs = input.split(/\n\s*\n/).filter((part) => part.trim()).length;
  return `**Статистика текста**\n\n- Слова: ${words}\n- Символы: ${characters.length}\n- Без пробельных символов: ${characters.filter((c) => !/\s/u.test(c)).length}\n- Абзацы: ${paragraphs}\n- Примерное время чтения: ${words ? Math.max(1, Math.ceil(words / 200)) : 0} мин. (200 слов/мин.)`;
}

const core = [
  { command: "calc", title: "Калькулятор", example: "/calc 128 * 4", run: calculator },
  {
    command: "time", title: "Местное время", example: "/time",
    run() { return new Date().toLocaleString("ru-RU", { dateStyle: "long", timeStyle: "short" }); },
  },
  {
    command: "pick", title: "Случайный выбор", example: "/pick чай, кофе, сок",
    run(input) {
      const items = input.slice(0, 2000).split(",").map((s) => s.trim()).filter(Boolean).slice(0, 100);
      return items.length < 2 ? "Перечисли варианты через запятую." : `Выбираю **${cleanText(items[Math.floor(Math.random() * items.length)], 180)}**.`;
    },
  },
];

const extras = [
  { command: "convert", title: "Конвертер величин", example: "/convert 12 км в м", run: (input) => conversion(input) || `Напиши число и единицы, например \`/convert 12 км в м\` или \`/convert 68 °F в °C\`. ${converters}` },
  { command: "percent", title: "Проценты", example: "/percent 15% от 200", run: (input) => percentages(input) || "Примеры: `/percent 15% от 200`, `/percent 200 + 15%`, `/percent 30 из 120`." },
  { command: "date", title: "Календарь и сроки", example: "/date 2026-12-28 + 14 дней", run: (input) => dateTools(input) || "Используй даты ГГГГ-ММ-ДД: `/date 2026-12-28 + 14 дней` или `/date между 2026-12-28 и 2027-01-03`." },
  { command: "plan", title: "Планы и чек-листы", example: "/plan Подготовить доклад", run: plan },
  { command: "stats", title: "Статистика текста", example: "/stats Текст для анализа.", run: textStats },
];
export const plugins = [...core, ...extras];

const enabled = (disabled) => plugins.filter((p) => !disabled.includes(p.command));
function result(plugin, input, smart = false) {
  return { source: `${smart ? "Локальный инструмент" : "Команда"} /${plugin.command}`, text: plugin.run(input) };
}
export function runPlugin(question, disabled = []) {
  if (typeof question !== "string" || !question.startsWith("/")) return null;
  const [, name = "", input = ""] = question.match(/^\/([^\s]*)(?:\s+([\s\S]*))?$/u) || [];
  const active = enabled(disabled);
  if (name === "help") {
    return { source: "Команды", text: active.length ? "**Все доступные локальные инструменты**\n\n" + active.map((p) => `- ${p.title}: \`${p.example}\``).join("\n") : "Включи команды в настройках.", choices: active.map((p) => p.example) };
  }
  const plugin = active.find((p) => p.command === name);
  if (!plugin) {
    const quick = active.filter((p) => core.includes(p));
    return {
      source: "Команды",
      text: active.length ? "Доступные команды. Полный список — `/help`." : "Включи команды в настройках.",
      choices: (quick.length ? quick : active).map((p) => p.example),
    };
  }
  return result(plugin, input);
}

// Natural-language routing intentionally only recognizes unambiguous bounded
// formats. Other requests go to the usual knowledge/model flow unchanged.
export function runSmartPlugin(question, disabled = []) {
  if (typeof question !== "string" || question.startsWith("/") || question.length > 20000) return null;
  const text = question.trim().replace(/[?？]$/, "").trim();
  const invoke = (name, input) => {
    const plugin = enabled(disabled).find((p) => p.command === name);
    return plugin ? result(plugin, input, true) : null;
  };
  const pct = text.replace(/^(?:сколько\s+будет|посчитай|вычисли|what is|calculate)\s+/iu, "");
  const ratio = text.match(/^(?:сколько\s+процентов|какой\s+процент)\s+(.+)$/iu);
  if (ratio && percentages(ratio[1])) return invoke("percent", ratio[1]);
  if ((pct.includes("%") || /(?:в процентах|as a percentage)$/iu.test(pct)) && percentages(pct)) return invoke("percent", pct);
  const date = text.replace(/^(?:сколько\s+дней|рассчитай\s+дату|посчитай\s+дату|days)\s+/iu, "");
  if (dateTools(date)) return invoke("date", date);
  const converted = text.replace(/^(?:переведи|конвертируй|сколько\s+будет|convert)\s+/iu, "");
  if ((converted !== text || /^(?:[+-]?\d+[.,]?\d*)\s*\S+\s+(?:в|to|→|->)\s+/iu.test(text)) && conversion(converted)) return invoke("convert", converted);
  const expression = text.replace(/^(?:сколько\s+будет|посчитай|вычисли|calculate|what is)\s+/iu, "");
  const explicitlyMath = expression !== text;
  const looksMath = /^[\d.,eE()\s+\-*/^×÷−]+$/.test(expression) && /[+\-*/^×÷−]/.test(expression) &&
    !/^\d{4}-\d{2}-\d{2}$/.test(expression) &&
    (explicitlyMath || /[*/^×÷()]/.test(expression) || /\d\s*[+-]\s*\d/.test(expression) && !/^\+?\d+(?:-\d+){2,}$/.test(expression));
  if (looksMath) {
    try { calculate(expression); return invoke("calc", expression); }
    catch (error) { if (error instanceof RangeError) return invoke("calc", expression); }
  }
  if (/^(?:который час|сколько сейчас времени|какое сейчас время|what time is it)$/iu.test(text)) return invoke("time", "");
  const planMatch = text.match(/^(?:составь\s+шаблон\s+плана|сделай\s+чек[- ]?лист|make\s+a\s+checklist)\s*:\s*([\s\S]+)$/iu);
  if (planMatch) return invoke("plan", planMatch[1]);
  const statsMatch = question.match(/^(?:статистика текста|посчитай слова в тексте|text stats)\s*:\s*([\s\S]+)$/iu);
  if (statsMatch) return invoke("stats", statsMatch[1]);
  return null;
}
