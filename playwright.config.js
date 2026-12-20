import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  timeout: 60000,
  expect: { timeout: 10000 },
  use: {
    baseURL: "http://127.0.0.1:3188",
    launchOptions: { executablePath: process.env.CHROMIUM_PATH || undefined },
  },
  webServer: {
    command: "node build.js && node server.js",
    timeout: 120000,
    url: "http://127.0.0.1:3188",
    env: { GOMAXPROCS: "2", MILO_AUTH: "", HOST: "127.0.0.1", PORT: "3188", DB_PATH: ":memory:", OPENAI_API_KEY: "", GEMINI_API_KEY: "", OLLAMA_MODEL: "" },
  },
});
