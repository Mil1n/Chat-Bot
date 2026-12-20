import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../server.js";
import { initialState } from "../src/storage.js";
import { chat } from "../backend/providers.js";

async function start(t, env = {}, request) {
  const app = createApp({ env: { DB_PATH: ":memory:", ...env }, request });
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  const stop = async () => {
    if (!app.listening) return;
    app.close();
    await once(app, "close");
  };
  t.after(stop);
  const origin = "http://127.0.0.1:" + app.address().port;
  return { get: (path, options) => fetch(origin + path, options), stop };
}

function json(method, data, cookie = "") {
  return { method, headers: { "content-type": "application/json", cookie }, body: JSON.stringify(data) };
}

test("SQLite separates browser sessions, prevents stale updates and survives restart", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "milo-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const env = { DB_PATH: join(root, "store.sqlite"), OPENAI_API_KEY: "test-key" };
  const { get, stop } = await start(t, env);
  const initial = await get("/api/state");
  const cookie = initial.headers.get("set-cookie").split(";")[0];
  const info = await initial.json();
  assert.ok(!JSON.stringify(info).includes(env.OPENAI_API_KEY));
  assert.equal(info.state, null);
  const state = initialState({ getItem: () => null });
  state.settings.name = "Анна";
  const update = json("PUT", { state, version: 0 }, cookie);
  assert.equal((await get("/api/state", update)).status, 200);
  assert.equal((await get("/api/state", update)).status, 409);
  assert.equal((await (await get("/api/state")).json()).state, null);
  await stop();
  const next = await start(t, env);
  const loaded = await (await next.get("/api/state", { headers: { cookie } })).json();
  assert.equal(loaded.version, 1);
  assert.deepEqual(loaded.state, state);
});

test("server returns controlled errors, rejects cross-site and keeps the checkout private", async (t) => {
  const { get } = await start(t);
  for (const path of ["/server.js", "/.env", "/data/milo.sqlite", "/.git/config", "/package.json"]) {
    assert.equal((await get(path)).status, 404);
  }
  assert.equal((await get("/api/state", { headers: { Origin: "https://example.com" } })).status, 403);
  assert.equal((await get("/api/chat", json("POST", { message: "Тест" }))).status, 503);
  assert.equal((await get("/api/chat", json("POST", { provider: "other", message: "Тест" }))).status, 400);
  assert.equal((await get("/api/chat", json("POST", {}))).status, 400);
  assert.equal((await get("/api/chat", json("POST", { message: "a".repeat(300000) }))).status, 413);
  assert.equal((await get("/api/chat", { ...json("POST", {}), body: "{" })).status, 400);
});

for (const [provider, env, host, response] of [
  ["openai", { OPENAI_API_KEY: "test" }, "api.openai.com", { output: [{ type: "message", content: [{ type: "output_text", text: "Ответ" }] }] }],
  ["gemini", { GEMINI_API_KEY: "test" }, "generativelanguage.googleapis.com", { candidates: [{ content: { parts: [{ text: "Ответ" }] } }] }],
  ["ollama", { OLLAMA_MODEL: "demo" }, "127.0.0.1", { message: { content: "Ответ" } }],
]) {
  test(provider + " request structure and response", async (t) => {
    let sent;
    const { get } = await start(t, env, async (url, init) => {
      sent = { url: new URL(url), body: JSON.parse(init.body), headers: init.headers };
      return Response.json(response);
    });
    const data = await (await get("/api/chat", json("POST", {
      provider, message: "Вопрос", history: [
        { sender: "user", text: "Здравствуйте" }, { sender: "bot", text: "Добрый день" },
        { sender: "bot", text: "Печатаю ответ…" },
      ],
    }))).json();
    assert.equal(data.answer, "Ответ");
    assert.equal(sent.url.hostname, host);
    const turns = sent.body.input || sent.body.contents || sent.body.messages.slice(1);
    assert.deepEqual(turns.map((m) => m.role), ["user", provider === "gemini" ? "model" : "assistant", "user"]);
    assert.equal(JSON.stringify(turns).match(/Вопрос/g).length, 1);
    assert.doesNotMatch(JSON.stringify(turns), /Печатаю/);
    if (provider === "openai") assert.equal(sent.headers.Authorization, "Bearer test");
    if (provider === "gemini") assert.equal(sent.headers["x-goog-api-key"], "test");
  });
}

test("provider failures are not forwarded verbatim", async () => {
  await assert.rejects(chat({ message: "вопрос" }, { OPENAI_API_KEY: "test" }, async () => {
    throw new Error("sensitive provider message");
  }), (error) => error.status === 502 && !error.message.includes("sensitive"));
});
