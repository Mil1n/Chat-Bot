import { test } from "node:test";
import assert from "node:assert/strict";
import { chooseModel, containsSecretLike } from "../src/model-router.js";
import { accounts } from "../backend/accounts.js";
import { openStore } from "../backend/store.js";
import { chat, tokenUsage } from "../backend/providers.js";

const available = { openai: "configured", gemini: "configured", ollama: "configured" };
const unknown = { text: "Не знаю", unknown: true };
const auto = { provider: "openai", autoRoute: true, share: false };
const input = { settings: auto, available, question: "Как устроена фотометрия?", local: unknown };
const choose = (overrides = {}) => chooseModel({ ...input, ...overrides });

test("legacy manual provider selection doesn't require auto consent or capability map", () => {
  assert.deepEqual(choose({ settings: { provider: "gemini" }, available: {} }), { provider: "gemini", reason: "manual" });
  assert.equal(choose({ settings: { provider: "anything" } }).provider, "local");
  assert.equal(choose({ settings: { provider: "local", autoRoute: true } }).provider, "local");
});

test("auto keeps successful lookups, commands, file-only, personal or document evidence local", () => {
  assert.equal(choose({ local: { text: "Ответ найден", source: "faq.json / история" } }).reason, "local-match");
  assert.equal(choose({ question: " /calc 1 + 1" }).reason, "local-command");
  assert.equal(choose({ fileId: "doc", explicitSnippet: true }).reason, "file-only");
  for (const local of [
    { text: "Фрагмент", excerpt: true }, { ...unknown, personal: true },
    { ...unknown, citations: [{ fileId: "a", index: 0 }] },
    { ...unknown, source: "База знаний · личная запись" },
  ]) assert.equal(choose({ local }).reason, "privacy");
  for (const question of ["Запомни что я учусь", "Что ты знаешь обо мне?", "В моих документах что записано?", "Что в моём файле?", "Мой пароль", "Where are my notes?"]) {
    assert.equal(choose({ question }).reason, "privacy", question);
  }
});

test("auto chooses exactly the explicitly selected configured model, not the next provider", () => {
  const noShare = choose();
  assert.deepEqual(noShare, { provider: "openai", reason: "model-needed" });
  assert.equal(choose({ question: "Что ты знаешь о фотометрии?" }).provider, "openai");
  assert.equal(choose({ local: { text: "Уточни", choices: ["одно", "другое"] } }).provider, "openai");
  assert.equal(choose({ available: { gemini: "configured" } }).reason, "unavailable");
  assert.equal(choose({ usage: { allowed: false, remaining: 2 } }).reason, "permission");
  assert.equal(choose({ usage: { allowed: true, remaining: 0 } }).reason, "limit");
  assert.equal(choose({ settings: { ...auto, provider: "ollama" }, usage: { allowed: false, remaining: 0 } }).provider, "ollama");
});

test("secret-like questions stay local automatically; reviewed excerpt never overrides secret block", () => {
  for (const question of [
    "API_KEY=example-fake-test-key", "пароль: dummy-value", "Bearer mock-token-123", "ghp_dummyfixturetestcredentials000",
    "-----BEGIN TEST PRIVATE KEY-----", "https://example:fakepass@example.test", "sk-fake-token-for-unit-test",
  ]) {
    assert.equal(containsSecretLike(question), true, question);
    assert.equal(choose({ question }).reason, "sensitive");
    assert.equal(choose({ question, settings: { provider: "openai" }, explicitSnippet: true }).provider, "local");
  }
  assert.equal(containsSecretLike("Как установить API key?"), false);
  assert.equal(choose({ explicitSnippet: true, local: { text: "Документ", personal: true } }).reason, "approved-excerpt");
});

test("request count is read-only, scoped to a user and omits global shared usage", () => {
  const store = openStore(":memory:");
  try {
    const auth = accounts(store.db, { CLOUD_DAILY_LIMIT: 10, CLOUD_USER_DAILY_LIMIT: 3 });
    const first = { name: "first", workspace: "first-workspace", cloud: true };
    const second = { name: "second", workspace: "second-workspace", cloud: true };
    const denied = { name: "denied", workspace: "denied-workspace", cloud: false };
    const day = new Date().toISOString().slice(0, 10);
    assert.deepEqual(auth.usage(first), { day, allowed: true, requests: 0, limit: 3, remaining: 3 });
    assert.equal(auth.usage(first).requests, 0);
    auth.reserve(first); auth.reserve(first);
    assert.deepEqual(auth.usage(first), { day, allowed: true, requests: 2, limit: 3, remaining: 1 });
    assert.deepEqual(auth.usage(second), { day, allowed: true, requests: 0, limit: 3, remaining: 3 });
    assert.deepEqual(auth.usage(denied), { day, allowed: false, requests: 0, limit: 0, remaining: 0 });
    auth.reserve(first);
    assert.throws(() => auth.reserve(first), {status: 429});
    assert.equal(auth.usage(first).remaining, 0);
    // New UTC day should not include an old row; no need to change the clock.
    store.db.prepare("INSERT INTO usage(day,workspace,requests) VALUES (?,?,?)").run("2000-01-01", "second-workspace", 999);
    assert.equal(auth.usage(second).requests, 0);
  } finally { store.close(); }
});

test("anonymous personal usage reflects the shared daily request ceiling", () => {
  const store = openStore(":memory:");
  try {
    const auth = accounts(store.db, { CLOUD_DAILY_LIMIT: 1 });
    const browser = auth.identity("", "");
    auth.reserve(browser);
    assert.equal(auth.usage(auth.identity("", "another-browser")).requests, 1);
    assert.equal(auth.usage(browser).remaining, 0);
    assert.throws(() => auth.reserve(browser), {status: 429});
  } finally { store.close(); }
});

test("provider reply preserves only counters explicitly reported by each API", async () => {
  const cases = [
    ["openai", { OPENAI_API_KEY: "test" }, { output_text: "Ответ", usage: { input_tokens: 12, output_tokens: 8, total_tokens: 20 } }, { inputTokens: 12, outputTokens: 8, totalTokens: 20 }],
    ["gemini", { GEMINI_API_KEY: "test" }, { candidates: [{ content: { parts: [{ text: "Ответ" }] } }], usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 9, totalTokenCount: 16 } }, { inputTokens: 7, outputTokens: 9, totalTokens: 16 }],
    ["ollama", { OLLAMA_MODEL: "demo" }, { message: { content: "Ответ" }, prompt_eval_count: 7, eval_count: 0 }, { inputTokens: 7, outputTokens: 0 }],
  ];
  for (const [provider, env, response, expected] of cases) {
    const result = await chat({ provider, message: "Тест" }, env, async () => Response.json(response));
    assert.deepEqual(result.tokenUsage, expected);
  }
  assert.equal(tokenUsage("openai", { usage: { total_tokens: -1, input_tokens: "5", output_tokens: Infinity } }), undefined);
  assert.deepEqual(tokenUsage("gemini", { usageMetadata: { totalTokenCount: 14, secret: "ignore" } }), { totalTokens: 14 });
  const reply = await chat({ message: "Тест" }, { OPENAI_API_KEY: "test" }, async () => Response.json({output_text: "Ответ"}));
  assert.equal(Object.hasOwn(reply, "tokenUsage"), false);
});
