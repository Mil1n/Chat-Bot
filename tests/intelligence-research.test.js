import { test } from "node:test";
import assert from "node:assert/strict";
import { researchCapabilities, createResearchLimiter, runResearch } from "../backend/intelligence-research.js";
import { parseResearchCommand, researchReply, researchCommands } from "../src/intelligence-research.js";

const env = { MILO_RESEARCH: "on" };
const mock = (respond) => {
  const calls = [];
  return {
    calls,
    request: async (url, init) => {
      const parsed = new URL(url);
      assert.equal(init.method, "GET");
      assert.equal(init.redirect, "error");
      assert.equal(init.credentials, "omit");
      assert.equal(init.referrerPolicy, "no-referrer");
      assert.equal(init.body, undefined);
      assert.ok(init.signal instanceof AbortSignal);
      calls.push({ url: parsed, headers: init.headers });
      return respond(parsed, init);
    },
  };
};
const notCalled = () => assert.fail("Network must not be used");
const statusIs = status => e => e.status === status;

test("network tools are off by default; Brave requires explicit configuration and per-tool overrides work", () => {
  assert.deepEqual(researchCapabilities({ BRAVE_SEARCH_API_KEY: "demo" }),
    { github: false, web: false, weather: false, currency: false });
  assert.deepEqual(researchCapabilities(env), { github: true, web: false, weather: true, currency: true });
  assert.deepEqual(researchCapabilities({ ...env, BRAVE_SEARCH_API_KEY: "demo", MILO_RESEARCH_WEATHER: "off" }),
    { github: true, web: true, weather: false, currency: true });
  assert.equal(researchCapabilities({ ...env, BRAVE_SEARCH_API_KEY: " " }).web, false);
  assert.equal(researchCapabilities({ ...env, BRAVE_SEARCH_API_KEY: "private-token" }).web, true);
  assert.doesNotMatch(JSON.stringify(researchCapabilities({ ...env, BRAVE_SEARCH_API_KEY: "private-token" })), /private-token/);
});

test("backend accepts only whitelisted command shape and refuses secret-like text before any request", async () => {
  for (const payload of [
    null, [], {}, { tool: "fetch", query: "https://example.com" },
    { tool: "github", query: "x/y", history: [] },
    { tool: "web", query: "password=not-for-provider" },
    { tool: "web", query: "https://user:password@evil.example/" },
    { tool: "web", query: "x".repeat(301) },
    { tool: "web", query: "x\ny" }, { tool: "web", query: "" },
    { tool: "github", query: "https://github.com/x/y" },
    { tool: "github", query: "x/.." }, { tool: "github", query: "x/%2F..%2F" },
    { tool: "github", query: "x/y?redirect=http://local" },
    { tool: "weather", query: "https://127.0.0.1" },
    { tool: "currency", query: "1 USD EUR /foo" },
  ]) await assert.rejects(runResearch(payload, { ...env, BRAVE_SEARCH_API_KEY: "demo" }, notCalled), statusIs(400));
  await assert.rejects(runResearch({ tool: "github", query: "x/y" }, {}, notCalled), statusIs(503));
  await assert.rejects(runResearch({ tool: "web", query: "hello" }, env, notCalled), statusIs(503));
});

test("public GitHub info, stable release, and exact latest workflow branch use only read-only GitHub endpoints", async () => {
  const { calls, request } = mock(url => {
    assert.equal(url.hostname, "api.github.com");
    if (url.pathname === "/repos/demo/Project") return Response.json({
      full_name: "demo/Project", private: false, visibility: "public", language: "JavaScript",
      default_branch: "master", stargazers_count: 7, forks_count: 2, open_issues_count: 4,
      description: "Useful <script>alert(1)</script> [link](javascript:bad)",
      pushed_at: "2026-12-28T15:00:00Z",
    });
    if (url.pathname === "/repos/demo/Project/releases/latest") return Response.json({
      tag_name: "v2.3", published_at: "2026-12-15T00:00:00Z", draft: false, prerelease: false,
      html_url: "http://localhost/private",
    });
    assert.equal(url.pathname, "/repos/demo/Project/actions/runs");
    assert.equal(url.searchParams.get("branch"), "master");
    assert.equal(url.searchParams.get("per_page"), "1");
    return Response.json({ workflow_runs: [{ name: "CI", id: 45, status: "completed", conclusion: "success",
      created_at: "2026-12-28T15:01:00Z", html_url: "https://evil.example/ignored" }] });
  });
  const reply = await runResearch({ tool: "github", query: "demo/Project" }, env, request);
  assert.equal(calls.length, 3);
  assert.ok(calls.every(call => !Object.hasOwn(call.headers, "Authorization")));
  assert.match(reply.text, /demo\/Project/);
  assert.match(reply.text, /успеш|success/);
  assert.match(reply.text, /v2\\\.3/);
  assert.match(reply.text, /https:\/\/github.com\/demo\/Project\/actions\/runs\/45/);
  assert.doesNotMatch(reply.text, /localhost|evil\.example|<script>/);
});

test("GitHub refuses private repositories and handles empty/failed release and CI facts honestly", async () => {
  let n = 0;
  await assert.rejects(runResearch({ tool: "github", query: "demo/repo" }, env, async () => {
    n++;
    return Response.json({ full_name: "demo/repo", private: true, visibility: "private" });
  }), statusIs(404));
  assert.equal(n, 1);
  const { request } = mock(url => url.pathname.endsWith("/releases/latest")
    ? new Response("", { status: 404 })
    : url.pathname.endsWith("/actions/runs") ? new Response("", { status: 429 })
    : Response.json({ full_name: "demo/repo", private: false, default_branch: "master" }));
  const r = await runResearch({ tool: "github", query: "demo/repo" }, env, request);
  assert.match(r.text, /не вернул релиз/);
  assert.match(r.text, /не удалось проверить последнюю сборку/);
});

test("Brave search only uses explicit server key, bounds results, validates output URLs, never follows links", async () => {
  const config = { ...env, BRAVE_SEARCH_API_KEY: "server-demo-key" };
  const { calls, request } = mock((url, opts) => {
    assert.equal(url.origin + url.pathname, "https://api.search.brave.com/res/v1/web/search");
    assert.equal(url.searchParams.get("q"), "Node.js release");
    assert.equal(url.searchParams.get("count"), "5");
    assert.equal(opts.headers["X-Subscription-Token"], "server-demo-key");
    return Response.json({ web: {
      results: [
        { title: "Official <b>Node</b>", description: "Release details", url: "https://nodejs.org/en" },
        { title: "Rejected", description: "Local address", url: "https://localhost/demo" },
        { title: "Rejected", description: "Scheme", url: "javascript:alert(1)" },
        { title: "Rejected", description: "Userinfo", url: "https://test:secret@evil.example/" },
        { title: "Escaped ](bad)", description: "text", url: "https://docs.example.org/page(test)" },
        { title: "Unseen sixth", description: "too many", url: "https://docs.example.org/extra" },
      ],
    } });
  });
  let reserved = 0;
  const r = await runResearch({ tool: "web", query: "Node.js release" }, config, request, undefined, () => reserved++);
  assert.equal(reserved, 1);
  assert.equal(calls.length, 1);
  assert.match(r.text, /Node/);
  assert.match(r.text, /https:\/\/nodejs.org\/en/);
  assert.match(r.text, /https:\/\/docs.example.org\/page\(test\)/);
  assert.doesNotMatch(r.text, /server-demo-key|localhost|javascript:|test:secret|Unseen sixth|<b>/);
  await assert.rejects(runResearch({ tool: "web", query: "token=abcde" }, config, notCalled, undefined, () => reserved++), statusIs(400));
  assert.equal(reserved, 1);
});

test("weather uses fixed geocoding and forecast APIs, country is explicit and invalid coordinates are never used", async () => {
  const { calls, request } = mock(url => {
    if (url.hostname === "geocoding-api.open-meteo.com") {
      assert.equal(url.pathname, "/v1/search");
      assert.equal(url.searchParams.get("name"), "Пенза");
      assert.equal(url.searchParams.get("countryCode"), "RU");
      return Response.json({ results: [
        { name: "Invalid", latitude: 200, longitude: 34 },
        { name: "Пенза", country: "Россия", latitude: 53.2, longitude: 45.0 },
      ] });
    }
    assert.equal(url.hostname, "api.open-meteo.com");
    assert.equal(url.pathname, "/v1/forecast");
    assert.equal(url.searchParams.get("latitude"), "53.2");
    assert.equal(url.searchParams.get("longitude"), "45");
    assert.equal(url.searchParams.get("temperature_unit"), "celsius");
    assert.equal(url.searchParams.get("timezone"), "auto");
    return Response.json({ timezone: "Europe/Moscow", current: {
      time: "2026-12-28T15:15", temperature_2m: -4.5, apparent_temperature: -7.2,
      relative_humidity_2m: 85, weather_code: 3, wind_speed_10m: 10,
    } });
  });
  const r = await runResearch({ tool: "weather", query: "Пенза, RU" }, env, request);
  assert.equal(calls.length, 2);
  assert.match(r.text, /Пенза, Россия/);
  assert.match(r.text, /-4,5 °C/);
  assert.match(r.text, /пасмурно/);
  assert.match(r.text, /2026-12-28T15:15/);
  assert.match(r.text, /open-meteo\.com/);
  let miss = 0;
  const noCity = await runResearch({ tool: "weather", query: "Неизвестный" }, env, async () => {
    miss++;
    return Response.json({ results: [{ name: "Invalid", latitude: 2000, longitude: 0 }] });
  });
  assert.equal(miss, 1);
  assert.match(noCity.text, /не найден/);
});

test("currency uses reference rate and explicit date, no network on same currency; invalid values rejected", async () => {
  const { calls, request } = mock(url => {
    assert.equal(url.href, "https://api.frankfurter.dev/v2/rate/usd/eur");
    return Response.json({ date: "2026-12-24", base: "USD", quote: "EUR", rate: 0.9 });
  });
  const r = await runResearch({ tool: "currency", query: "100,5 usd eur" }, env, request);
  assert.equal(calls.length, 1);
  assert.match(r.text, /100,5 USD ≈ 90,45 EUR/);
  assert.match(r.text, /2026-12-24/);
  assert.match(r.text, /не котировка сделки/);
  const same = await runResearch({ tool: "currency", query: "100 USD USD" }, env, notCalled);
  assert.match(same.text, /100 USD = 100 USD/);
  await assert.rejects(runResearch({ tool: "currency", query: "100 USD EUR" }, env,
    async () => Response.json({ date: "2026-12-24", base: 123, quote: "EUR", rate: 1 })), statusIs(502));
  await assert.rejects(runResearch({ tool: "currency", query: "100 USD EUR" }, env,
    async () => Response.json({ date: "2026-02-31", base: "USD", quote: "EUR", rate: 1 })), statusIs(502));
});

test("malformed, oversized and failed provider responses never forward provider error details", async () => {
  const payload = { tool: "currency", query: "100 USD EUR" };
  for (const [response, code] of [
    [new Response("SECRET_API_KEY", { status: 500 }), 502],
    [new Response("SECRET_API_KEY", { status: 429 }), 429],
    [new Response("not JSON"), 502],
    [new Response("x".repeat(1024 * 1024 + 1)), 502],
  ]) {
    await assert.rejects(runResearch(payload, env, async () => response), e =>
      e.status === code && !e.message.includes("SECRET_API_KEY"));
  }
  await assert.rejects(runResearch(payload, env, async () => { throw Error("secret response"); }),
    e => e.status === 502 && !e.message.includes("secret"));
});

test("limiter is bounded per workspace and globally, and expires windows", () => {
  let t = 0;
  const limit = createResearchLimiter({ limit: 2, globalLimit: 3, windowMs: 100, maxKeys: 2, now: () => t });
  limit("a");
  limit("a");
  assert.throws(() => limit("a"), statusIs(429));
  limit("b");
  assert.throws(() => limit("b"), statusIs(429));
  assert.throws(() => limit("c"), statusIs(429));
  t = 100;
  limit("c");
  limit("d");
  assert.throws(() => limit("e"), statusIs(429));
  t = 200;
  limit("e");
});

test("frontend never calls network without explicit slash, user permission and loaded capability", async () => {
  assert.equal(researchCommands.length, 4);
  assert.equal(parseResearchCommand("расскажи о /web новости"), null);
  assert.equal(parseResearchCommand("/weathering Paris"), null);
  assert.deepEqual(parseResearchCommand("/GITHUB demo/Project"), { tool: "github", query: "demo/Project" });
  assert.deepEqual(parseResearchCommand("/web"), { tool: "web", query: "" });
  assert.equal(await researchReply("новости", { request: notCalled }), null);
  for (const options of [
    { enabled: false, capabilities: { web: true } },
    { enabled: true, capabilities: { web: false } },
    { enabled: true, capabilities: { web: true }, disabled: ["web"] },
  ]) assert.match((await researchReply("/web public data", { ...options, request: notCalled })).text,
    /выключен|не настроен|недоступен/);
  const sensitive = await researchReply("/web api-key=do-not-send", {
    enabled: true, capabilities: { web: true }, request: notCalled,
  });
  assert.match(sensitive.text, /секретные данные/);
});

test("frontend sends only query and tool on same origin, sanitizes usage and rejects fake/static responses", async () => {
  const opt = { enabled: true, capabilities: { github: true } };
  const usage = { day: "2026-12-28", allowed: true, requests: 2, limit: 5, remaining: 3, secret: "hidden" };
  const answer = await researchReply("/github demo/Project", { ...opt, request: async (url, init) => {
    assert.equal(url, "api/research");
    assert.equal(init.credentials, "same-origin");
    assert.equal(init.redirect, "error");
    assert.deepEqual(JSON.parse(init.body), { tool: "github", query: "demo/Project" });
    return Response.json({ text: "Public result", source: "GitHub", usage });
  } });
  assert.deepEqual(answer, { text: "Public result", source: "GitHub", personal: true,
    usage: { day: usage.day, allowed: true, requests: 2, limit: 5, remaining: 3 } });
  const offline = await researchReply("/github demo/Project", {
    ...opt, request: async () => new Response("<html>", { headers: { "content-type": "text/html" } }),
  });
  assert.match(offline.text, /статическом режиме/);
  const bad = await researchReply("/github demo/Project", {
    ...opt, request: async () => new Response("sensitive provider error", { status: 502 }),
  });
  assert.doesNotMatch(bad.text, /sensitive/);
});

test("HTTP research entry point enforces persisted consent, plugin permissions, session separation and cloud usage", async (t) => {
  const { once } = await import("node:events");
  const { createApp } = await import("../server.js");
  const { initialState } = await import("../src/storage.js");
  const calls = [];
  const app = createApp({
    env: { ...env, DB_PATH: ":memory:", BRAVE_SEARCH_API_KEY: "server-demo-key", CLOUD_DAILY_LIMIT: "2" },
    request: async (url, opts) => {
      const parsed = new URL(url);
      assert.equal(parsed.hostname, "api.search.brave.com");
      assert.equal(opts.headers["X-Subscription-Token"], "server-demo-key");
      calls.push(parsed.href);
      return Response.json({ web: { results: [{ title: "Result", url: "https://nodejs.org/" }] } });
    },
  });
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  t.after(() => new Promise(resolve => app.close(resolve)));
  const origin = "http://127.0.0.1:" + app.address().port;
  const first = await fetch(origin + "/api/state");
  const cookie = first.headers.get("set-cookie").split(";")[0];
  const info = await first.json();
  assert.equal(info.research.web, true);
  assert.equal(info.usage.remaining, 2);
  assert.doesNotMatch(JSON.stringify(info), /server-demo-key/);
  const post = (payload, c = cookie) => fetch(origin + "/api/research", {
    method: "POST", headers: { "Content-Type": "application/json", cookie: c }, body: JSON.stringify(payload),
  });
  const put = (state, version) => fetch(origin + "/api/state", {
    method: "PUT", headers: { "Content-Type": "application/json", cookie }, body: JSON.stringify({ state, version }),
  });
  const command = { tool: "web", query: "Node.js release" };
  assert.equal((await post(command)).status, 403);
  const state = initialState({ getItem: () => null });
  state.settings.research = true;
  state.settings.disabled = ["web"];
  assert.equal((await put(state, 0)).status, 200);
  assert.equal((await post(command)).status, 403);
  state.settings.disabled = [];
  assert.equal((await put(state, 1)).status, 200);
  const independent = await fetch(origin + "/api/state");
  const otherCookie = independent.headers.get("set-cookie").split(";")[0];
  assert.equal((await post(command, otherCookie)).status, 403);
  assert.equal(calls.length, 0);
  // Same-origin command path dispatches only the query to Brave.
  const response = await post(command);
  assert.equal(response.status, 200);
  const returned = await response.json();
  assert.match(returned.text, /https:\/\/nodejs.org\//);
  assert.equal(returned.usage.requests, 1);
  assert.equal(returned.usage.remaining, 1);
  assert.equal(calls.length, 1);
  assert.equal(new URL(calls[0]).searchParams.get("q"), command.query);
  assert.doesNotMatch(JSON.stringify(returned), /server-demo-key/);
});
