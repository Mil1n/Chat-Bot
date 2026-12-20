import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { initialState } from "../src/storage.js";
import { localReply } from "../src/search.js";
import { noteRequest, respond } from "../src/assistant.js";
import { chunks, readDocument } from "../src/documents.js";
import { runPlugin } from "../src/plugins.js";

const base = {
  ...JSON.parse(readFileSync("faq.json")),
  knowledge: JSON.parse(readFileSync("knowledge.json")), facts: [], documents: [],
};
const fresh = () => initialState({ getItem: () => null });

for (const [question, source] of [
  ["Покажи историю", "faq.json / история"],
  ["Привет, сколько стоит бот?", "faq.json / цена"],
  ["Как подключить Telegram API?", "faq.json / telegram"],
  ["Как подключить настоящий AI API?", "knowledge.json / Подключение ИИ"],
  ["Что ты умеешь?", "faq.json / возможности"],
  ["Как тебя обучить?", "faq.json / старт"],
  ["Чем мне поможет JavaSript?", "faq.json / технологии"],
  ["Расскажи про телеграмм", "faq.json / telegram"],
  ["Поспорь со мной про Telegram", "Мнение · telegram"],
  ["Что ты думаешь про JS?", "Мнение · javascript"],
  ["Как посмотреть старые разговоры?", "faq.json / история"],
  ["Во сколько обойдётся использование?", "faq.json / цена"],
  ["Нужна ли подписка?", "faq.json / цена"],
  ["На чём ты написан?", "faq.json / технологии"],
  ["Что за RAG?", "knowledge.json / Поиск по документам"],
]) {
  test(question, () => assert.equal(localReply(question, base).source, source));
}

test("clarifies ambiguous topics, answers follow-ups and preserves unknowns", () => {
  const ask = localReply("Как подключить API?", base);
  assert.deepEqual(ask.choices, ["Telegram API", "API для ИИ"]);
  const answer = localReply(ask.choices[0], base);
  assert.match(answer.text, /BotFather/);
  const next = localReply("А подробнее?", base, [{ sender: "bot", ...answer }]);
  assert.match(next.text, /проще getUpdates/);
  assert.equal(localReply("Кто создал тебя?", base).unknown, true);
  assert.match(localReply("Пока!", base).text, /До встречи/);
  assert.match(localReply("Какой сегодня прогноз?", base).text, /Уточни/);
});

test("learned answers outrank bundled FAQ and are used for synonyms", () => {
  const library = { ...base, facts: [{ question: "Сколько стоит?", answer: "50 ₽", keywords: ["прайс"] }] };
  for (const q of ["Сколько стоит?", "ПРАЙС!", "Цена?"]) assert.equal(localReply(q, library).text, "50 ₽");
});

test("finds content after several chunks, preserves overlap and rejects unsupported formats", async () => {
  const text = "Снег ".repeat(600) + "Сапфир хранится в Сочи.";
  const doc = await readDocument(new File([text], "Список.md"));
  assert.ok(doc.parts.length > 3);
  assert.ok(doc.parts[1].text.startsWith(doc.parts[0].text.slice(-120).trim()));
  assert.match(localReply("Сапфир", { ...base, documents: [doc] }).text, /Сочи/);
  assert.equal(chunks("abc", 9)[0].page, 9);
  await assert.rejects(readDocument(new File(["x"], "notes.docx")), /TXT/);
  await assert.rejects(readDocument(new File(["\n"], "blank.txt")), /Не найден текст/);
});

test("only explicit notes request confirmation, both word orders recall personal memory", async () => {
  assert.equal(noteRequest("Запомни, что я учу испанский"), "я учу испанский");
  assert.equal(noteRequest("Что запомнить?"), null);
  const state = fresh();
  state.notes.push({ text: "Я люблю бегать" });
  for (const question of ["Что ты помнишь обо мне?", "Что ты обо мне помнишь?"]) {
    assert.match((await respond({ state, base, question })).text, /бегать/);
  }
});

test("plugins accept only supported inputs and respect disabled commands", () => {
  assert.equal(runPlugin("/calc 2,5 * 4", []).text, "2,5 * 4 = **10**");
  assert.match(runPlugin("/calc 5 / 0", []).text, /не определён/);
  assert.match(runPlugin("/calc new Function()", []).text, /два числа/);
  assert.deepEqual(runPlugin("/", ["calc"]).choices, ["/time", "/pick чай, кофе, сок"]);
  assert.ok(!runPlugin("/calc 2 + 5", ["calc"]).text.includes("7"));
});

test("local mode and memory don't send data, shared model context requires opt-in", async () => {
  const state = fresh();
  state.settings.name = "Анна";
  state.notes.push({ text: "Предпочитаю списки" });
  state.facts.push({ question: "Кто создал тебя?", answer: "Mil1n", keywords: [] });
  const calls = [];
  const options = {
    state, base, question: "Кто создал тебя?", history: [
      { sender: "user", text: "other", provider: "gemini" },
      { sender: "bot", text: "private", personal: true, provider: "openai" },
      { sender: "user", text: "same", provider: "openai" },
    ],
    request: async (_, init) => { calls.push(JSON.parse(init.body)); return new Response("", { status: 503 }); },
  };
  assert.equal((await respond(options)).text, "Mil1n");
  state.settings.provider = "openai";
  await respond({ ...options, question: "Что ты обо мне помнишь?" });
  assert.equal(calls.length, 0);
  assert.equal((await respond(options)).fallback, "OpenAI");
  assert.equal(calls[0].context, "");
  assert.deepEqual(calls[0].history, [{ sender: "user", text: "same" }]);
  state.settings.share = true;
  await respond(options);
  assert.match(calls[1].context, /Анна[\s\S]+списки[\s\S]+Mil1n/);
});

test("imports old localStorage keys without losing learned entries or ratings", () => {
  const legacy = {
    messages: [{ id: "1", text: "Привет", sender: "bot" }, { text: "Печатаю ответ…" }],
    ratings: [{ messageId: "1", rating: "up" }], theme: "dark",
    customKnowledge: [{ title: "Текст", content: "Тайна" }], customPersona: "Кратко", persona: "custom",
    customFaq: [{ topic: "Цены", keywords: ["прайс"], answer: "Нет данных" }],
  };
  const state = initialState({ getItem: (key) => JSON.stringify(legacy[key.slice(8)]) });
  assert.equal(state.chats[0].messages.length, 1);
  assert.equal(state.chats[0].messages[0].rating, "up");
  assert.equal(state.settings.theme, "dark");
  assert.equal(state.personas[0].instruction, "Кратко");
  assert.equal(state.facts[0].question, "Цены");
  assert.equal(state.documents[0].parts[0].text, "Тайна");
});
