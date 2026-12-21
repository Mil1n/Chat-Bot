import { test, expect } from "@playwright/test";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openStore } from "../backend/store.js";
import { accounts } from "../backend/accounts.js";
import { createApp } from "../server.js";

test("вход, выход и восстановление чата в новом браузере", async ({ browser }) => {
  const dir = await mkdtemp(join(tmpdir(), "milo-login-"));
  const file = join(dir, "test.sqlite");
  const password = randomUUID();
  const store = openStore(file);
  await accounts(store.db, {}).provision("reader", password);
  store.close();
  const app = createApp({ env: { DB_PATH: file } });
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  try {
    for (let i = 0; i < 2; i++) {
      const page = await browser.newPage();
      await page.goto("http://127.0.0.1:" + app.address().port);
      await page.getByLabel("Логин").fill("reader");
      await page.getByLabel("Пароль").fill(password);
      await page.getByRole("button", { name: "Войти", exact: true }).click();
      await expect(page.locator("#profileLabel")).toHaveText("reader");
      if (!i) {
        await page.locator("#userInput").fill("Покажи историю");
        await page.locator("#send").click();
      }
      await expect(page.locator(".prose")).toContainText("История доступна");
      await page.waitForLoadState("networkidle");
      await page.locator("#userInput").fill("Личный черновик");
      expect(await page.evaluate(() => JSON.stringify(sessionStorage))).toContain("Личный черновик");
      await page.locator("#settings").click();
      await page.getByRole("button", { name: "Выйти · reader" }).click();
      await expect(page.getByLabel("Логин")).toBeVisible();
      expect(await page.evaluate(() => JSON.stringify(sessionStorage))).not.toContain("Личный черновик");
      await expect(page.locator(".message")).toHaveCount(0);
      await page.close();
    }
  } finally {
    await new Promise((resolve) => app.close(resolve));
    await rm(dir, { recursive: true, force: true });
  }
});
