import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { archive, planImport, unpack } from "../src/archive.js";
import { respond } from "../src/assistant.js";
import { draftStorage, findChats, orderedChats } from "../src/conversations.js";
import { localReply } from "../src/search.js";
import { initialState } from "../src/storage.js";
import { validChanges } from "../src/state.js";

const base = {
  ...JSON.parse(readFileSync("faq.json")), knowledge: JSON.parse(readFileSync("knowledge.json")),
  facts: [], documents: [],
};

const schedule = (id, name) => ({
  id, title: "Тур.pdf", parts: [
    { text: "Вступление", page: 1 },
    { text: "Расписание " + name, page: 2 },
    { text: "Зимнее расписание " + name, page: 2 },
    { text: "Летнее расписание " + name, page: 3 },
  ],
});
const bot = (answer) => ({ sender: "bot", ...answer });

test("price questions about tickets do not return the bot's subscription terms", () => {
  for (const question of ["Сколько стоит билет на поезд?", "Мило, цена аренды?", "Нужна ли подписка на журнал?"]) {
    const reply = localReply(question, base);
    assert.deepEqual(reply.choices, ["Цена Мило"]);
    assert.doesNotMatch(reply.text, /бесплатн/);
    assert.match(localReply(reply.choices[0], base).text, /бесплатн/);
  }
  for (const question of ["Без оплаты?", "Во что мне это встанет?", "Что у вас по ценам?", "Сколько с меня?"]) {
    assert.equal(localReply(question, base).source, "faq.json / цена");
  }
  const doc = { id: "ticket", title: "Прайс", parts: [{ text: "Цена билета 350 ₽.", page: null }] };
  assert.match(localReply("Цена билета?", { ...base, documents: [doc] }).text, /350/);
});

test("specific phrases disambiguate training, support and history", () => {
  for (const question of ["Как добавить свой ответ?", "Как сохранить правильный ответ?", "Как объяснить боту, что ему отвечать?"]) {
    assert.equal(localReply(question, base).source, "faq.json / старт");
  }
  assert.equal(localReply("Куда написать о проблеме?", base).source, "faq.json / поддержка");
  assert.equal(localReply("Как скачать нашу беседу?", base).source, "faq.json / история");
  assert.equal(localReply("Как закрепить чат?", base).source, "faq.json / история");
});

test("ties retain the exact fragment in each file even if names and page numbers are identical", () => {
  const documents = [schedule("a", "Север"), schedule("b", "Юг")];
  const reply = localReply("Расписание", { ...base, documents });
  assert.equal(reply.choices, undefined);
  assert.deepEqual(reply.citations.map(({ fileId, index }) => [fileId, index]), [["a", 1], ["b", 1]]);
  assert.notEqual(reply.citations[0].label, reply.citations[1].label);
  assert.match(reply.citations[0].label, /стр. 2/);
  const many = Array.from({ length: 10 }, (_, i) => schedule(String(i), "Тур"));
  assert.equal(localReply("Расписание", { ...base, documents: many }).citations.length, 5);
});

test("follow-ups walk multiple matches on the same page and stop at the end of the document", () => {
  const library = { ...base, documents: [schedule("a", "Север"), schedule("b", "Юг")] };
  const history = [];
  for (const [i, question] of ["Расписание Север", "А подробнее?", "Дальше"].entries()) {
    const reply = localReply(question, library, history);
    assert.equal(reply.citations[0].index, i + 1);
    assert.equal(reply.citations[0].fileId, "a");
    history.push(bot(reply));
  }
  assert.match(localReply("Ещё", library, history).text, /Других совпадений/);
});

test("file-only mode stays local even with model sharing, semantic search or a deleted file", async () => {
  const state = initialState(null);
  Object.assign(state.settings, { provider: "gemini", semantic: true, share: true });
  state.documents = [schedule("north", "Север"), schedule("south", "Юг")];
  let calls = 0;
  const options = { state, base, fileId: "south", request: () => { calls++; throw Error(); } };
  const local = await respond({ ...options, question: "Расписание" });
  assert.match(local.text, /Юг/);
  assert.equal(local.citations[0].fileId, "south");
  for (const question of ["Север", "Как тебя обучить?", "/calc 1 + 1", "Что ты обо мне помнишь?"]) {
    assert.match((await respond({ ...options, question })).text, /не нашёл/);
  }
  state.documents.pop();
  assert.match((await respond({ ...options, question: "Расписание" })).text, /не доступен/);
  assert.equal(calls, 0);
});

test("E5 retains local citations but models do not receive documents without explicit excerpt approval", async () => {
  const state = initialState(null);
  state.settings.semantic = true;
  const hit = { text: "Север", source: "Тур.pdf · стр. 2", topic: "Тур.pdf", excerpt: true,
    citation: { fileId: "north", index: 1 }, score: .88, personal: true };
  const hits = [hit];
  const calls = [];
  const request = async (path, init) => {
    calls.push({ path, payload: JSON.parse(init.body) });
    return Response.json(path === "api/search" ? { hits } : { answer: "Да", model: "test" });
  };
  const options = { state, base, history: [], question: "Неизвестный термин", request };
  assert.equal((await respond(options)).citations[0].index, 1);
  hits.push({ topic: "старт", score: .879 });
  const uncertain = await respond(options);
  assert.deepEqual(uncertain.choices, ["старт"]);
  assert.equal(uncertain.citations[0].fileId, "north");
  state.documents.push(schedule("north", "Север"));
  state.settings.provider = "openai";
  const ask = () => respond({ ...options, question: "Зимнее расписание" });
  assert.deepEqual((await ask()).citations, []);
  state.settings.share = true;
  const shared = await ask();
  assert.deepEqual(shared.citations, []);
  assert.ok(shared.references.every((source) => !source.includes("Тур.pdf")));
  assert.ok(!JSON.stringify(calls.at(-1).payload).includes("Тур.pdf"));
  assert.ok(!JSON.stringify(calls.at(-1).payload).includes("Зимнее расписание Север"));

  // Even a high-scoring E5 document result is local evidence, not a model source.
  hits.pop();
  const semanticCloud = await respond(options);
  assert.equal(semanticCloud.source, "OpenAI · test");
  assert.deepEqual(semanticCloud.citations, []);
  assert.ok(semanticCloud.references.every((source) => !source.includes("Тур.pdf")));
  assert.ok(!JSON.stringify(calls.at(-1).payload).includes("Тур.pdf"));
  assert.ok(!JSON.stringify(calls.at(-1).payload).includes("Север"));

  // A manually reviewed excerpt may be sent as message text, but no other
  // document, profile information, old private message or recent history follows it.
  state.notes.push({ id: "private-note", text: "Личная заметка с секретным контекстом" });
  const explicit = "Что сказано?\n\nВыбранный фрагмент:\nЗимнее расписание Север";
  const prior = [{ sender: "user", provider: "openai", text: "Старая реплика" },
    { sender: "bot", provider: "openai", personal: true, text: "Другой частный фрагмент" }];
  const before = calls.length;
  const approved = await respond({ ...options, question: explicit, history: prior, explicitSnippet: true });
  assert.equal(calls.length, before + 1);
  assert.equal(calls.at(-1).path, "api/chat");
  const sent = calls.at(-1).payload;
  assert.equal(sent.message, explicit);
  assert.equal(sent.context, "");
  assert.deepEqual(sent.history, []);
  assert.deepEqual(approved.citations, []);
  assert.deepEqual(approved.references, []);
});

test("pins preserve recency in both groups, message search returns specific positions with context", () => {
  const chats = [
    { id: "1", title: "Ёлка дома", messages: [] },
    { id: "2", title: "Парк", pinned: true, messages: [
      { sender: "bot", text: "А".repeat(150) + "Ёлка зимой" }, { sender: "user", text: "Елка в парке" },
    ] },
    { id: "3", title: "Чат", pinned: true, messages: [] },
  ];
  assert.deepEqual(orderedChats(chats).map((chat) => chat.id), ["2", "3", "1"]);
  assert.equal(chats[0].id, "1");
  const results = [...findChats(chats, "  елка ")];
  assert.deepEqual(results.map((hit) => hit.index), [1, 0, undefined]);
  assert.equal(results[1].match, "Ёлка");
  assert.equal(results[1].before, "…" + "А".repeat(42));
  assert.equal(results[1].after, " зимой");
  assert.equal([...findChats(chats, " ")].length, chats.length);
});

test("drafts work in memory when sessionStorage is unavailable", () => {
  const drafts = draftStorage("alex");
  drafts.write(null, { text: "Новый" });
  drafts.write("null", { text: "Другой", fileId: "id" });
  drafts.write(null, { text: "" });
  assert.deepEqual(drafts.read(null), {});
  assert.equal(drafts.read("null").text, "Другой");
  drafts.clear();
  assert.deepEqual(drafts.read("null"), {});
});

test("import relinks citations to identical uploads and keeps unrelated replacements distinct", () => {
  const state = initialState(null);
  state.documents = [schedule("original", "Север")];
  state.chats = [{ id: "c", title: "Чат", pinned: true, messages: [
    { sender: "user", fileId: "original", text: "Расписание" },
    bot(localReply("Расписание", { ...base, documents: state.documents })),
  ] }];
  const incoming = unpack(archive(state));
  const local = initialState(null);
  local.documents = [schedule("copy", "Север")];
  const merged = planImport(local, incoming).merge(new Set());
  const [user, answer] = merged.chats[0].messages;
  assert.equal(merged.chats[0].pinned, true);
  assert.equal(user.fileId, "copy");
  assert.equal(answer.citations[0].fileId, "copy");
  assert.equal(planImport(merged, incoming).conflicts.length, 0);
  assert.equal(incoming.chats[0].messages[0].fileId, "original");
  local.documents = [schedule("other", "Юг")];
  const plan = planImport(local, incoming);
  assert.equal(plan.merge(new Set()).documents[0].id, "other");
  assert.equal(plan.merge(new Set([0])).documents[0].id, "original");
  answer.citations[0].index = -1;
  assert.equal(validChanges(merged.chats, []), false);
  assert.equal(validChanges([{ ...merged.chats[0], pinned: "yes", messages: [] }], []), false);
});

test("import never uses a single document twice when merging several namesakes", () => {
  const local = initialState(null);
  local.documents = [schedule("old", "Запад")];
  const incoming = initialState(null);
  incoming.documents = [schedule("a", "Север"), schedule("b", "Юг")];
  const plan = planImport(local, incoming);
  assert.equal(plan.conflicts.length, 1);
  assert.deepEqual(plan.merge(new Set([0])).documents.map((doc) => doc.id), ["a", "b"]);
  incoming.documents.push(local.documents[0]);
  const result = planImport(local, incoming).merge(new Set());
  assert.deepEqual(result.documents.map((doc) => doc.id), ["old", "a", "b"]);
});
