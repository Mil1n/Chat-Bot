import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { mkdirSync } from "node:fs";
import { dirname, extname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { ApiError, chat, models } from "./backend/providers.js";
import { accounts } from "./backend/accounts.js";
import { semanticSearch } from "./backend/search.js";
import { openStore } from "./backend/store.js";
import { researchCapabilities, createResearchLimiter, runResearch } from "./backend/intelligence-research.js";

const mime = {
  ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript",
  ".svg": "image/svg+xml", ".json": "application/json", ".woff2": "font/woff2", ".txt": "text/plain", ".gz": "application/octet-stream",
};

function json(res, status, value) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(value));
}

async function body(req, limit) {
  if (req.headers["content-type"]?.split(";")[0] !== "application/json") {
    throw new ApiError(415, "Ожидается JSON.");
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new ApiError(413, "Слишком много данных.");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) ?? {};
  } catch {
    throw new ApiError(400, "Не удалось разобрать JSON.");
  }
}

export function createApp({ env = process.env, request } = {}) {
  const filename = env.DB_PATH || "data/milo.sqlite";
  mkdirSync(dirname(filename), { recursive: true });
  const store = openStore(filename);
  const auth = accounts(store.db, env);
  const semantic = semanticSearch(env);
  const limitResearch = createResearchLimiter();
  const server = createServer(async (req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; connect-src 'self' blob:; worker-src 'self' blob:; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'");
    try {
      const path = new URL(req.url, "http://localhost").pathname;
      if (path.startsWith("/api/")) {
        if (req.headers["sec-fetch-site"] === "cross-site" ||
            (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host)) {
          throw new ApiError(403, "Недопустимый источник.");
        }
        const guest = req.headers.cookie?.match(/(?:^|;\s*)milo=([\w-]+)/)?.[1] || "";
        const token = req.headers.cookie?.match(/(?:^|;\s*)milo_session=([\w-]+)/)?.[1] || "";
        if (path === "/api/login" && req.method === "POST") {
          await auth.login(await body(req, 2048), req.socket.remoteAddress, res);
          return json(res, 200, { ok: true });
        }
        if (path === "/api/logout" && req.method === "POST") {
          auth.logout(token, res);
          return json(res, 200, { ok: true });
        }
        const user = auth.identity(token, guest);
        const id = user.workspace;
        if (path === "/api/state" && req.method === "GET") {
          const available = models(env);
          if (!user.cloud) available.openai = available.gemini = null;
          return json(res, 200, {
            ...store.read(id, res), models: available, account: user.name, semantic: semantic.available,
            research: { ...researchCapabilities(env), web: user.cloud && researchCapabilities(env).web }, usage: auth.usage(user),
          });
        }
        if (path === "/api/state" && ["PUT", "PATCH"].includes(req.method)) {
          const data = await body(req, 16 * 1024 * 1024);
          if ((data.account ?? null) !== user.name) throw new ApiError(409, "Аккаунт изменился. Обнови страницу.");
          return json(res, 200, store.write(id, data));
        }
        const controller = new AbortController();
        res.once("close", () => { if (!res.writableEnded) controller.abort(); });
        if (path === "/api/search" && req.method === "POST") {
          const { question } = await body(req, 32000);
          const state = store.read(id, res).state;
          return json(res, 200, { hits: await semantic.run(question, state, controller.signal) });
        }
        if (path === "/api/research" && req.method === "POST") {
          const data = await body(req, 4096);
          const state = store.read(id, res).state;
          if (!state?.settings?.research || state.settings.disabled?.includes(data.tool)) {
            throw new ApiError(403, "Включи внешние инструменты в настройках.");
          }
          if (data.tool === "web" && !user.cloud) throw new ApiError(403, "Нет доступа к платному поиску.");
          limitResearch(id || "personal");
          const result = await runResearch(data, env, request || fetch, controller.signal, () => auth.reserve(user));
          return json(res, 200, { ...result, usage: auth.usage(user) });
        }
        if (path === "/api/chat" && req.method === "POST") {
          const data = await body(req, 256 * 1024);
          const answer = await chat(data, env, request, controller.signal, () => auth.reserve(user));
          return json(res, 200, { ...answer, usage: auth.usage(user) });
        }
        throw new ApiError(404, "Метод не найден.");
      }
      const file = path === "/" ? "index.html" : path.slice(1);
      const type = mime[extname(file)];
      if (req.method !== "GET" || !type || !/^[\w-]+(?:\.traineddata)?\.[\w]+$/.test(file)) {
        throw new ApiError(404, "Страница не найдена.");
      }
      const data = await readFile(new URL(`./dist/${file}`, import.meta.url));
      res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-cache" });
      res.end(data);
    } catch (error) {
      const status = error instanceof ApiError ? error.status : error.code === "ENOENT" ? 404 : 500;
      if (status === 500) console.error("Server error", error.code || error.name);
      json(res, status, { error: error instanceof ApiError ? error.message : "Запрос не выполнен." });
    }
  });
  server.on("close", () => { semantic.close(); store.close(); });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || "127.0.0.1";
  createApp().listen(port, host, () => console.log(`Milo • http://${host}:${port}`));
}
