import { test } from "node:test";
import assert from "node:assert/strict";
import { plugins, runPlugin, runSmartPlugin } from "../src/plugins.js";

const answer = (command) => runPlugin(command, []).text;
const smart = (question, disabled = []) => runSmartPlugin(question, disabled);

test("legacy commands and quick menu remain compatible", () => {
  assert.equal(answer("/calc 2,5 * 4"), "2,5 * 4 = **10**");
  assert.match(answer("/calc 5 / 0"), /не определён/);
  assert.match(answer("/calc new Function()"), /два числа/);
  assert.deepEqual(runPlugin("/", ["calc"]).choices, ["/time", "/pick чай, кофе, сок"]);
  assert.ok(!runPlugin("/calc 2 + 5", ["calc"]).text.includes("7"));
  assert.match(answer("/help"), /Конвертер величин/);
  assert.doesNotMatch(runPlugin("/help", ["convert"]).text, /Конвертер величин/);
  assert.equal(plugins.map(({ command }) => command).length, new Set(plugins.map(({ command }) => command)).size);
});

test("arithmetic precedence, unary signs, exponentiation and decimal separators", () => {
  for (const [expression, expected] of [
    ["2 + 3 * 4", 14], ["(2 + 3) * 4", 20], ["-2^2", -4], ["(-2)^2", 4],
    ["2^3^2", 512], ["2^-2", .25], ["1,5 × (2 + 4)", 9], ["0.1 + 0.2", .3],
    ["2e3 ÷ 4", 500], ["(1 + 2) / -3", -1], ["5 - -2", 7],
  ]) assert.equal(answer(`/calc ${expression}`), `${expression} = **${expected}**`);
});

test("calculator rejects injection, malformed syntax, unbounded and undefined operations", () => {
  for (const expression of ["eval('2+2')", "1; globalThis.pwned=1", "Math.sqrt(4)", "1 +", "1 2", "(1+2", "2**3", "[]", "2x3", "1".repeat(513), "-".repeat(130) + "1"]) {
    assert.match(answer(`/calc ${expression}`), /Введи два числа/);
  }
  assert.equal(globalThis.pwned, undefined);
  for (const expression of ["1/0", "0/0", "0^-1", "1e999", "2^1024", "(-1)^0.5"]) assert.match(answer(`/calc ${expression}`), /не определён/);
});

test("converts compatible dimensions and temperatures; distinguishes SI bytes from IEC", () => {
  const examples = [
    ["/convert 12 км в м", "12000 м"], ["/convert 1 inch to cm", "2.54 см"],
    ["/convert 1 kg to g", "1000 г"], ["/convert 90 min to h", "1.5 ч"],
    ["/convert 2 га в м²", "20000 м²"], ["/convert 1 м³ в л", "1000 л"],
    ["/convert 68 °F в °C", "20 °C"], ["/convert -40 °C в °F", "-40 °F"],
    ["/convert 0 K to °C", "-273.15 °C"], ["/convert 1 KB to B", "1000 Б"], ["/convert 1 KiB to B", "1024 Б"], ["/convert 8 b to B", "1 Б"], ["/convert 1 MB to Mb", "8 Mbit"],
  ];
  for (const [q, expected] of examples) assert.ok(answer(q).includes(`**${expected}**`), `${q} returned ${answer(q)}`);
  assert.match(answer("/convert 1 кг в км"), /разным величинам/);
  assert.match(answer("/convert -1 K to °C"), /абсолютного нуля/);
  assert.match(answer("/convert 10 rub to usd"), /Длина, масса/);
});

test("percentages cover portions, increase, decrease, and ratios without divide by zero", () => {
  for (const [q, expected] of [["15% от 200", "30"], ["200 + 15%", "230"], ["уменьши 250 на 20%", "200"], ["increase 40 by 10%", "44"], ["30 из 120", "25%"]]) {
    assert.match(answer(`/percent ${q}`), new RegExp(`\\*\\*${expected}\\*\\*`));
  }
  assert.match(answer("/percent 30 из 0"), /не определён/);
});

test("date arithmetic validates dates and handles leap days/calendar boundaries", () => {
  assert.match(answer("/date 2024-02-28 + 1 день"), /\*\*2024-02-29\*\*/);
  assert.match(answer("/date 2026-12-28 + 14 дней"), /\*\*2027-01-11\*\*/);
  assert.match(answer("/date 2027-01-01 - 1 week"), /\*\*2026-12-25\*\*/);
  assert.match(answer("/date между 2026-12-28 и 2027-01-03"), /\*\*6 дн\.\*\*/);
  assert.match(answer("/date 2025-02-29 + 1 день"), /Некорректная/);
  assert.match(answer("/date 9999-12-31 + 1 день"), /диапазон/);
});

test("plans are explicit templates or checklists and text statistics preserve line breaks", () => {
  assert.match(answer("/plan Подготовить доклад"), /локальный шаблон/);
  assert.match(answer("/plan Собрать данные; Сделать график; Проверить выводы"), /☐ Проверить выводы/);
  assert.match(answer("/stats Два слова.\n\nЕщё два."), /Слова: 4\n.*\n.*\n- Абзацы: 2/);
  assert.match(answer("/stats " + "a".repeat(20001)), /20 000 символов/);
});

test("natural language intercepts only clear local intents and respects disabled plugins", () => {
  for (const [q, source, expected] of [
    ["Сколько будет (10 + 3) * 2?", "calc", "26"], ["2 + 3 * 4", "calc", "14"],
    ["Переведи 5 км в метрах", "convert", "5000 м"],
    ["Сколько будет 15% от 200?", "percent", "30"], ["Сколько процентов 30 от 120?", "percent", "25%"],
    ["Сколько дней между 2026-12-28 и 2027-01-03?", "date", "6 дн."],
    ["Сделай чек-лист: найти файл; прочитать файл", "plan", "прочитать файл"],
    ["Статистика текста: Первый текст", "stats", "Слова: 2"],
  ]) {
    assert.ok(smart(q)?.source.endsWith(`/${source}`), q);
    assert.ok(smart(q).text.includes(expected), q);
    assert.equal(smart(q, [source]), null, q);
  }
  for (const q of ["Что ты думаешь?", "Как посчитать процент роста?", "Переведи на английский этот абзац", "2026-12-28", "+7-123-456-7890", "Составь план развития компании", "Проверь код: 2 + 5", "/calc 1+2", "30 из 120", "Посчитай сколько автомобилей по дороге", "2 + * 3"]) assert.equal(smart(q), null, q);
});
