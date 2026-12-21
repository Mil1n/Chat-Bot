import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { localReply } from "../src/search.js";
import { initialState } from "../src/storage.js";
import { branchLinks, branchTitle, forkChat } from "../src/conversations.js";
import { archive, planImport, unpack } from "../src/archive.js";
import { changes, maxBytes, validChanges } from "../src/state.js";

function sample() {
  const state = initialState(null);
  state.active = "root";
  state.chats.push({
    id: state.active, title: "Расписание", pinned: true,
    messages: [
      { id: "m1", sender: "user", text: "Во сколько отправление?", fileId: "doc", provider: "local", personal: true },
      { id: "m2", sender: "bot", text: "В 15:00", citations: [{ fileId: "doc", index: 0, label: "Расписание" }], rating: "up" },
      { id: "m3", sender: "user", text: "Сколько стоит билет?" },
      { id: "m4", sender: "bot", text: "Уточни вопрос" },
    ],
  });
  return state;
}

test("the built-in guide distinguishes chat branches, version history and conversation history", () => {
  const library = { ...JSON.parse(readFileSync("faq.json")), knowledge: JSON.parse(readFileSync("knowledge.json")), facts: [], documents: [] };
  assert.match(localReply("Как создать ветку чата?", library).text, /Создать ветку/);
  assert.match(localReply("Как изменить старый вопрос?", library).text, /карандаш/);
  assert.match(localReply("Покажи историю версий", library).text, /GitHub/);
  assert.match(localReply("Где мои старые диалоги?", library).text, /Ctrl\+K/);
});

test("a fork copies only the prefix, preserving sources and privacy without duplicating votes or pins", () => {
  const state = sample();
  const original = structuredClone(state);
  const { snapshot } = changes(state);
  const { chat, draft } = forkChat(state, state.chats[0], 1, "Новый план");
  assert.deepEqual(chat.parent, { chatId: "root", messageId: "m2" });
  assert.equal(chat.pinned, undefined);
  assert.equal(chat.messages.length, 2);
  assert.notEqual(chat.messages[1].id, "m2");
  assert.equal(chat.messages[1].rating, undefined);
  assert.equal(chat.messages[0].personal, true);
  assert.equal(chat.messages[1].citations[0].fileId, "doc");
  assert.deepEqual(draft, { text: "", fileId: "doc" });
  chat.messages[1].citations[0].index = 5;
  assert.deepEqual(state, original);
  state.chats.unshift(chat);
  assert.deepEqual(changes(state, snapshot).patch.chats, [chat]);
});

test("editing even the first question creates a draft, with the original file taking priority", () => {
  const state = sample();
  const first = forkChat(state, state.chats[0], 0, "Рейс", "another");
  assert.deepEqual(first.chat.messages, []);
  assert.deepEqual(first.draft, { text: "Во сколько отправление?", fileId: "doc" });
  const third = forkChat(state, state.chats[0], 2, "Цена", "another");
  assert.equal(third.chat.messages.length, 2);
  assert.equal(third.draft.text, "Сколько стоит билет?");
  assert.equal(third.draft.fileId, "another");
  assert.throws(() => forkChat(state, state.chats[0], 10, "Нет сообщения"));
});

test("links survive nested branches, ZIP import, parent rename, missing messages and deleted parents", () => {
  const state = sample();
  const root = state.chats[0];
  const { chat } = forkChat(state, root, 1, branchTitle(state.chats, root));
  state.chats.push(chat);
  const title = branchTitle(state.chats, chat);
  assert.equal(title, "Ветка 2 · Расписание");
  const child = forkChat(state, chat, 1, title).chat;
  state.chats.push(child);
  const imported = planImport(initialState(null), unpack(archive(state))).merge(new Set());
  const [a, b, c] = imported.chats;
  a.title = "Новое название";
  assert.deepEqual(branchLinks(imported.chats, b), { parent: a, children: [c], index: 1 });
  a.messages = [{ id: "new", sender: "bot", text: "Другой текст" }];
  assert.equal(branchLinks(imported.chats, b).index, -1);
  imported.chats.shift();
  assert.equal(branchLinks(imported.chats, b).parent, undefined);
  assert.equal(b.messages[1].text, "В 15:00");
});

test("invalid links are rejected, old messages without IDs can still branch", () => {
  const state = sample();
  const root = state.chats[0];
  delete root.messages[1].id;
  const { chat } = forkChat(state, root, 1, "Старая переписка");
  assert.equal(branchLinks(state.chats, chat).index, -1);
  for (const parent of [false, {}, { chatId: chat.id, messageId: "m" }, { chatId: root.id, messageId: 5 }]) {
    assert.equal(validChanges([{ ...chat, parent }], []), false);
  }
});

test("an oversized fork is rejected before the state is changed", () => {
  const state = sample();
  const source = state.chats[0];
  source.messages[1].text = "a".repeat(maxBytes / 2);
  assert.throws(() => forkChat(state, source, 1, "Копия"), /Слишком много данных/);
  assert.equal(state.chats.length, 1);
  assert.equal(state.active, source.id);
});
