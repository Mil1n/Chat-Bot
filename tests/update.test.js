import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zipSync, strToU8 } from "fflate";
import { createApp } from "../server.js";
import { accounts } from "../backend/accounts.js";
import { openStore } from "../backend/store.js";
import { initialState } from "../src/storage.js";
import { changes } from "../src/state.js";
import { archive, planImport, unpack } from "../src/archive.js";
import { respond } from "../src/assistant.js";

function sample() {
  const state = initialState(null);
  state.chats = [{ id: "c1", title: "Test", messages: [{ sender: "bot", text: "OK" }] }];
  state.active = "c1";
  state.documents = [{ id: "d1", title: "Доклад", parts: [{ text: "ABC", page: 1 }, { text: "DEF", page: 2 }] }];
  return state;
}

async function database(t) {
  const dir = await mkdtemp(join(tmpdir(), "milo-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return join(dir, "test.sqlite");
}

test("v2.0 data migrates in place, an isolated vote sends just one chat, bad patches roll back", async (t) => {
  const filename = await database(t);
  const old = new DatabaseSync(filename);
  old.exec("CREATE TABLE workspaces(id TEXT PRIMARY KEY, version INTEGER NOT NULL DEFAULT 0, content TEXT)");
  const state = sample();
  state.chats.push({ id: "c2", title: "Two", messages: [] });
  old.prepare("INSERT INTO workspaces VALUES (?,?,?)").run("test", 4, JSON.stringify(state));
  old.close();
  const store = openStore(filename);
  t.after(store.close);
  assert.deepEqual(store.read("test"), { version: 4, state });
  assert.equal(store.db.prepare("SELECT count(*) n FROM fragments").get().n, 2);
  assert.equal(store.db.prepare("SELECT count(*) n FROM chats").get().n, 2);
  const { snapshot } = changes(state);
  state.chats[0].messages[0].rating = "up";
  const delta = changes(state, snapshot);
  assert.deepEqual(delta.patch, { chats: [state.chats[0]] });
  store.write("test", { version: 4, patch: delta.patch });
  assert.deepEqual(store.read("test"), { version: 5, state });
  const bad = { ...changes(state).patch.meta, documentIds: ["missing"] };
  assert.throws(() => store.write("test", { version: 5, patch: { meta: bad } }), { status: 400 });
  assert.deepEqual(store.read("test"), { version: 5, state });
  state.documents = [];
  store.write("test", { version: 5, patch: changes(state, delta.snapshot).patch });
  assert.equal(store.db.prepare("SELECT count(*) n FROM fragments").get().n, 0);
});

test("ZIP round trip, preview, selective merge and privacy defaults", () => {
  const current = sample();
  current.settings.name = "Миша";
  const incoming = sample();
  incoming.settings.name = "Катя";
  incoming.settings.provider = "openai";
  incoming.settings.share = true;
  incoming.chats[0].title = "Renamed";
  incoming.facts.push({ id: "f", question: "Test?", answer: "Hi", keywords: [] });
  const parsed = unpack(archive(incoming));
  assert.deepEqual(parsed, incoming);
  const plan = planImport(current, parsed);
  assert.deepEqual(plan.conflicts.map((c) => c.key), ["profile", "chats"]);
  assert.equal(plan.additions.length, 1);
  assert.equal(plan.skipped.length, 1);
  const result = plan.merge(new Set([1]));
  assert.equal(result.settings.name, "Миша");
  assert.equal(result.settings.provider, "local");
  assert.equal(result.settings.share, false);
  assert.equal(result.chats[0].title, "Renamed");
  assert.equal(result.facts.length, 1);
  assert.equal(current.chats[0].title, "Test");
  assert.equal(planImport(result, parsed).additions.length, 0);
});

test("rejects foreign ZIP entries, unsupported versions and broken records", () => {
  const build = (state, version = 1) => zipSync({ "milo.json": strToU8(JSON.stringify({ state, version, format: "milo" })) });
  assert.throws(() => unpack(zipSync({ "other.json": strToU8("{}") })));
  assert.throws(() => unpack(build(sample(), 999)));
  assert.throws(() => unpack(build({ ...sample(), documents: [{}] })));
  assert.throws(() => unpack(build({ ...sample(), chats: [null] })));
});

test("semantic fallback is opt-in and does not displace confident rules", async () => {
  const state = initialState(null);
  const base = { faq: [{ topic: "цена", keywords: ["цена"], answer: "Бесплатно" }], opinions: [], knowledge: [] };
  let calls = 0;
  const request = async (path) => {
    assert.equal(path, "api/search");
    calls++;
    return Response.json({ hits: [{ topic: "история", text: "Скачай чат", source: "FAQ", score: 0.87 }] });
  };
  const options = { state, base, history: [], question: "Как скачать нашу беседу?", request };
  assert.equal((await respond(options)).unknown, true);
  state.settings.semantic = true;
  assert.equal((await respond({ ...options, question: "Сколько стоит?" })).text, "Бесплатно");
  assert.equal((await respond(options)).text, "Скачай чат");
  assert.equal(calls, 1);
});

test("accounts isolate data, deny guests, enforce permissions and persist daily quotas", async (t) => {
  const path = await database(t);
  const env = { DB_PATH: path, OPENAI_API_KEY: "test", CLOUD_USER_DAILY_LIMIT: 1, CLOUD_DAILY_LIMIT: 2 };
  const store = openStore(path);
  const auth = accounts(store.db, env);
  const password = randomUUID();
  await auth.provision("first", password, true);
  await auth.provision("second", password);
  store.close();
  let calls = 0;
  const app = createApp({ env, request: async () => {
    calls++;
    return Response.json({ output_text: "Demo" });
  } });
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  t.after(() => new Promise((resolve) => app.close(resolve)));
  const api = (path, cookie = "", payload, method = payload ? "POST" : "GET") => fetch(
    `http://127.0.0.1:${app.address().port}/api/${path}`,
    { method, headers: { cookie, "Content-Type": "application/json" }, body: JSON.stringify(payload) });
  assert.equal((await api("state")).status, 401);
  assert.equal((await api("chat", "", { message: "Тест" })).status, 401);
  assert.equal((await api("login", "", { name: "first", password: "wrong" })).status, 401);
  async function login(name) {
    const res = await api("login", "", { name, password });
    assert.equal(res.status, 200);
    const cookie = res.headers.get("set-cookie");
    assert.match(cookie, /HttpOnly; SameSite=Strict/);
    return cookie.split(";")[0];
  }
  const first = await login("first");
  const second = await login("second");
  const data = { version: 0, account: "first", patch: changes(sample()).patch };
  assert.equal((await api("state", first, data, "PATCH")).status, 200);
  assert.equal((await api("state", second, data, "PATCH")).status, 409);
  assert.equal((await (await api("state", second)).json()).state, null);
  const message = { message: "Hello" };
  assert.equal((await api("chat", second, message)).status, 403);
  assert.equal((await api("chat", first, message)).status, 200);
  assert.equal((await api("chat", first, message)).status, 429);
  assert.equal((await api("logout", first, {})).status, 200);
  assert.equal((await api("state", first)).status, 401);
  const other = await login("first");
  assert.deepEqual((await (await api("state", other)).json()).state, sample());
  assert.equal((await api("chat", other, message)).status, 429);
  assert.equal(calls, 1);
});

test("server-wide limit cannot be reset with a new anonymous session", () => {
  const store = openStore(":memory:");
  try {
    const auth = accounts(store.db, { CLOUD_DAILY_LIMIT: "1" });
    auth.reserve(auth.identity("", randomUUID()));
    assert.throws(() => auth.reserve(auth.identity("", randomUUID())), { status: 429 });
  } finally { store.close(); }
});
