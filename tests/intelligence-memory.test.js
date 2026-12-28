import { test } from "node:test";
import assert from "node:assert/strict";
import {
  memoryCategories, inferMemoryCategory, isSensitiveMemoryText, memoryNote, validMemoryMetadata,
  memoryIntent, memoryProposal, findMemories, forgetCandidates, memoryReply,
  relevantMemoryText, recentProviderHistory, splitProviderHistory,
} from "../src/intelligence-memory.js";

const now = "2026-12-28T15:00:00.000Z";
const later = "2027-01-02T18:20:00.000Z";
const note = (id, text, options = {}) => ({ id, ...memoryNote(text, { now, ...options }) });

// Compatibility with the original memory schema and explicit commands.
test("legacy notes remain valid and editable with optional metadata", () => {
  const old = { id: "old", text: "Я учу TypeScript" };
  assert.equal(validMemoryMetadata(old), true);
  assert.deepEqual(findMemories([old], "typescript"), [old]);
  const enriched = memoryNote(old.text, { previous: old, now });
  assert.equal(enriched.createdAt, now);
  assert.equal(enriched.updatedAt, now);
  assert.ok(memoryCategories.includes(enriched.category));
  assert.equal(validMemoryMetadata(enriched), true);
});

test("edits preserve creation date and selected category, refresh update date", () => {
  const before = note("old", "Я учу Python", { category: "Обучение", tags: ["Python", "python", "СЕРВЕР"] });
  assert.deepEqual(before.tags, ["python", "сервер"]);
  const after = memoryNote("Я учу TypeScript", { previous: before, tags: "TS, Web", now: later });
  assert.equal(after.category, "Обучение");
  assert.equal(after.createdAt, now);
  assert.equal(after.updatedAt, later);
  assert.deepEqual(after.tags, ["ts", "web"]);
  assert.equal(validMemoryMetadata(after), true);
});

test("metadata validation rejects malformed dates and huge or invalid tag inputs", () => {
  assert.equal(validMemoryMetadata({ text: "x", category: "wrong" }), false);
  assert.equal(validMemoryMetadata({ text: "x", tags: [1] }), false);
  assert.equal(validMemoryMetadata({ text: "x", tags: ["x".repeat(31)] }), false);
  assert.equal(validMemoryMetadata({ text: "x", createdAt: "2026-02-31T12:00:00.000Z" }), false);
  assert.equal(validMemoryMetadata({ text: "x", createdAt: later, updatedAt: now }), false);
  assert.equal(memoryNote("x", { tags: Array.from({length: 20}, (_, i) => "tag" + i), now }).tags.length, 8);
});

test("categories are explainable and deterministic", () => {
  assert.equal(inferMemoryCategory("Я работаю программистом"), "Работа");
  assert.equal(inferMemoryCategory("Я учусь в университете"), "Обучение");
  assert.equal(inferMemoryCategory("Я пишу проект на GitHub"), "Проекты");
  assert.equal(inferMemoryCategory("Предпочитаю короткие ответы"), "Предпочтения");
  assert.equal(inferMemoryCategory("Я живу в Казани"), "Личное");
  assert.equal(inferMemoryCategory("Заметка о факте"), "Прочее");
});

test("explicit remembering, searching and forgetting never infer an action from normal dialogue", () => {
  assert.deepEqual(memoryIntent("Запомни, что я учу испанский"), { action: "remember", text: "я учу испанский" });
  assert.deepEqual(memoryIntent("/remember Мой проект"), { action: "remember", text: "Мой проект" });
  assert.deepEqual(memoryIntent("Забудь, что я живу в Москве"), { action: "forget", text: "я живу в Москве" });
  assert.deepEqual(memoryIntent("что ты помнишь про Raspberry Pi?"), { action: "search", text: "Raspberry Pi" });
  assert.deepEqual(memoryIntent("/memory"), { action: "search", text: "" });
  assert.equal(memoryIntent("Я учу испанский"), null);
  assert.equal(memoryIntent("Я хочу запомнить, как он работает"), null);
});

test("same normalized fact proposes duplicate; no automatic insert or mutation", () => {
  const old = { id: "old", text: "Я живу в Москве!" };
  const notes = Object.freeze([Object.freeze(old)]);
  const result = memoryProposal(notes, "я живу в Москве", { now });
  assert.equal(result.kind, "duplicate");
  assert.deepEqual(result.matches, notes);
  assert.equal(notes.length, 1);
  assert.equal(old.text, "Я живу в Москве!");
});

test("single-valued fact change proposes conflict but independent skills are not conflicts", () => {
  const notes = [
    note("1", "Я живу в Пензе"),
    note("2", "Я учу Python"),
    note("3", "Меня зовут Алексей"),
    note("4", "Мне 21 год"),
  ];
  assert.equal(memoryProposal(notes, "Я проживаю в Казани", { now }).kind, "conflict");
  assert.equal(memoryProposal(notes, "Моё имя Артём", { now }).matches[0].id, "3");
  assert.equal(memoryProposal(notes, "Мне 22 года", { now }).matches[0].id, "4");
  assert.equal(memoryProposal(notes, "Я учу TypeScript", { now }).kind, "new");
  assert.equal(memoryProposal(notes, "Я живу в Казани", { previous: notes[0], now }).kind, "new");
});

test("forget returns only review candidates, never edits or deletes even frozen memory", () => {
  const notes = Object.freeze([Object.freeze(note("1", "Я живу в Пензе")), Object.freeze(note("2", "Я учу Python"))]);
  assert.deepEqual(forgetCandidates(notes, "я живу в Пензе"), [notes[0]]);
  assert.deepEqual(forgetCandidates(notes, "я живу в Казани"), [notes[0]]);
  assert.deepEqual(forgetCandidates(notes, "Python"), [notes[1]]);
  assert.deepEqual(forgetCandidates(notes, "крокодил"), []);
  assert.deepEqual(forgetCandidates(notes, ""), []);
  assert.equal(notes.length, 2);
});

test("search favors exact and multiword content, then date as a tiebreaker; no unrelated records", () => {
  const a = note("a", "Я пишу проект на Python и Raspberry Pi");
  const b = note("b", "Работаю с Python", { now: later });
  const c = note("c", "Хочу изучить Go");
  const d = note("d", "Raspberry Pi", { now: later });
  assert.deepEqual(findMemories([a,b,c,d], "Raspberry Pi"), [d,a]);
  assert.deepEqual(findMemories([a,b,c,d], "Python"), [b,a]);
  assert.deepEqual(findMemories([a,b,c,d], "сахар"), []);
  assert.deepEqual(findMemories([a,b,c,d], "", { limit: 1 }), [b]);
  assert.deepEqual(findMemories([a,b,c,d], "Python", { category: "Работа" }), [b]);
});

test("memory replies are honest, source-labeled and private; general profile recall handled by existing assistant", () => {
  const state = { notes: [note("1", "Я учу Python")] };
  const answer = memoryReply("Что ты помнишь про Python?", state);
  assert.equal(answer.personal, true);
  assert.equal(answer.source, "Память");
  assert.match(answer.text, /Я учу Python/);
  assert.match(answer.text, /2026-12-28/);
  assert.match(memoryReply("/memory Kotlin", state).text, /Подходящих заметок нет/);
  assert.equal(memoryReply("Что ты помнишь обо мне?", state), null);
  assert.equal(memoryReply("Поговорим про Python", state), null);
  assert.equal(memoryReply("Что ты знаешь о Python?", state), null);
});

test("relevant cloud context only includes matching non-secret notes, bounded and source labeled", () => {
  const notes = [note("1", "Raspberry Pi установлен дома"), note("2", "Я учу испанский"), note("3", "Raspberry Pi password: mysecret")];
  const result = relevantMemoryText(notes, "Raspberry Pi", { maxChars: 200 });
  assert.match(result, /Raspberry Pi установлен дома/);
  assert.match(result, /2026-12-28/);
  assert.doesNotMatch(result, /испанский|mysecret/);
  assert.equal(relevantMemoryText(notes, "Raspberry Pi", { maxChars: 12 }), "");
  assert.equal(relevantMemoryText(notes, "что еще?"), "");
});

test("secret detector catches common credential shapes but not general discussion", () => {
  assert.equal(isSensitiveMemoryText("api_key: badsecret"), true);
  assert.equal(isSensitiveMemoryText("Bearer abcdefghijkl"), true);
  assert.equal(isSensitiveMemoryText("ghp_abcdefghijklmnopqrstuvwxyz0123"), true);
  assert.equal(isSensitiveMemoryText("-----BEGIN PRIVATE KEY-----"), true);
  assert.equal(isSensitiveMemoryText("Как хранить ключ API безопасно?"), false);
});

const turn = (question, answer, provider = "openai", userExtras = {}, botExtras = {}) => [
  { sender: "user", provider, text: question, ...userExtras },
  { sender: "bot", provider, source: "OpenAI", text: answer, ...botExtras },
];
const sixTurns = () => Array.from({ length: 6 }, (_, index) => turn(`обычный вопрос ${index}`, `обычный ответ ${index}`)).flat();

test("long chat includes at most 12 recent shared messages, older context is opt-in", () => {
  const history = [...turn("Настройка Raspberry Pi", "Включили SSH для Raspberry Pi"), ...sixTurns()];
  const off = splitProviderHistory(history, "openai", "Raspberry Pi");
  assert.equal(off.history.length, 12);
  assert.equal(off.olderCount, 0);
  assert.equal(off.olderContext, "");
  const on = splitProviderHistory(history, "openai", "Raspberry Pi", { longContext: true });
  assert.equal(on.olderCount, 1);
  assert.match(on.olderContext, /Вы: «Настройка Raspberry Pi»/);
  assert.match(on.olderContext, /Мило: «Включили SSH для Raspberry Pi»/);
  assert.match(on.olderContext, /цитаты уже отправленных реплик/);
  assert.equal(on.history.length, 12);
  assert.equal(splitProviderHistory(history, "openai", "крокодил", { longContext: true }).olderCount, 0);
});

test("history keeps only whole same-provider public exchanges; a private turn excludes both sides", () => {
  const history = [
    ...turn("wrong provider", "gemini answer", "gemini"),
    ...turn("private-user", "repeated private-user", "openai", { personal: true }),
    ...turn("private-bot echoed", "private-bot note", "openai", {}, { personal: true }),
    ...turn("file-question", "file-answer", "openai", { fileId: "doc" }),
    ...turn("attachment-question", "attachment-answer", "openai", {}, { citations: [{ id: "doc" }] }),
    ...turn("explicit text\nВыбранный фрагмент:\nprivate", "repeated private"),
    ...turn("token question", "api_key: myprivatekey"),
    ...turn("what I remember", "memory record", "openai", {}, { source: "Память" }),
    ...turn("explicitSnippet question", "repeat", "openai", { explicitSnippet: true }),
    { sender: "user", provider: "openai", text: "stray" },
    ...turn("missing provider", "ignore", undefined, {provider:undefined}, {provider:undefined}),
    ...turn("good question", "good answer"),
    {sender:"user", provider:"openai", text:"unanswered"},
  ];
  const result = splitProviderHistory(history, "openai", "question", { longContext: true });
  assert.deepEqual(result.history, [{ sender: "user", text: "good question" }, { sender: "bot", text: "good answer" }]);
  assert.equal(result.olderContext, "");
  assert.deepEqual(splitProviderHistory(history, "local", "question").history, []);
});

test("older same-provider relevance never includes private, other-provider or unrelated turns", () => {
  const history = [
    ...turn("про Pi", "earlier allowed answer"),
    ...turn("Pi secret", "PRIVATE" , "openai", { personal: true }),
    ...turn("Pi external", "gemini-only", "gemini"),
    ...turn("Pi docs", "secret-file", "openai", {}, { excerpt: true }),
    ...turn("снег зимой", "unrelated"),
    ...sixTurns(),
  ];
  const result = splitProviderHistory(history, "openai", "Pi", { longContext: true });
  assert.equal(result.olderCount, 1);
  assert.match(result.olderContext, /earlier allowed answer/);
  assert.doesNotMatch(result.olderContext, /PRIVATE|gemini-only|secret-file|unrelated/);
});

test("history quote count and length bounded, original history never changed", () => {
  const many = Array.from({length: 12}, (_, i) => turn(`Raspberry Pi ${i} ` + "word ".repeat(1000), "answer ".repeat(2000))).flat();
  const before = JSON.stringify(many);
  const result = splitProviderHistory(many, "openai", "Raspberry Pi", { longContext: true });
  assert.equal(result.olderCount, 3);
  assert.ok(result.olderContext.length <= 1500);
  assert.ok(result.history.every((m) => m.text.length <= 3000));
  assert.equal(JSON.stringify(many), before);
});


test("ordinary recent chat protects both halves of a private pair while keeping safe trailing user text", () => {
  const history = [
    {sender:"user", provider:"gemini", text:"other"},
    {sender:"bot", provider:"openai", text:"private", personal:true},
    ...turn("file question", "file answer", "openai", {fileId:"doc"}),
    ...turn("private question", "personal answer", "openai", {}, {personal:true}),
    ...turn("good Q", "good A"),
    {sender:"user", provider:"openai", text:"same"},
  ];
  assert.deepEqual(recentProviderHistory(history, "openai"), [
    {sender:"user", text:"good Q"}, {sender:"bot", text:"good A"}, {sender:"user", text:"same"},
  ]);
  const bound = recentProviderHistory([...sixTurns(), {sender:"user", provider:"openai", text:"last"}], "openai");
  assert.ok(bound.length <= 12);
  assert.equal(bound[0].sender, "user");
});
