import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  use: {
    baseURL: "http://127.0.0.1:3188",
    launchOptions: { executablePath: process.env.CHROMIUM_PATH || undefined },
  },
  webServer: {
    command: "npm start",
    url: "http://127.0.0.1:3188",
    env: { HOST: "127.0.0.1", PORT: "3188", DB_PATH: ":memory:", OPENAI_API_KEY: "", GEMINI_API_KEY: "", OLLAMA_MODEL: "" },
  },
});
