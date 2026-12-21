import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";

const click = (page, name) => page.getByRole("button", { name, exact: true }).last().click();
const ask = async (page, question) => {
  await page.locator("#userInput").fill(question);
  await click(page, "Отправить");
  await expect(page.locator(".bot:last-child .prose")).toBeVisible();
};
const load = async (page) => {
  await page.goto("/");
  await expect(page.locator("body")).toHaveAttribute("data-theme", "light");
};
const reload = async (page) => {
  await page.waitForLoadState("networkidle");
  await expect(page.locator("#warning")).toBeHidden();
  await page.reload();
  await expect(page.locator("body")).toHaveAttribute("data-theme", "light");
};

test.beforeEach(({ page }) => {
  page.on("pageerror", (error) => { throw error; });
});

test("ветка помнит контекст выбранного ответа, исходный чат и его черновик остаются на месте", async ({ page }) => {
  await load(page);
  await ask(page, "Как подключить Telegram API?");
  await click(page, "Полезно");
  await ask(page, "/calc 1 + 1");
  await page.locator("#userInput").fill("Оставь меня здесь");
  const fork = page.locator(".bot").first().getByRole("button", { name: "Новая ветка" });
  await fork.click();
  await click(page, "Закрыть");
  await expect(page.locator("#history .row")).toHaveCount(1);
  await fork.click();
  await page.getByLabel("Название ветки").fill("Настройка бота");
  await click(page, "Создать ветку");
  await expect(page.locator(".message")).toHaveCount(2);
  await expect(page.locator("#userInput")).toHaveValue("");
  await expect(page.getByRole("button", { name: "Полезно" })).toHaveAttribute("aria-pressed", "false");
  await ask(page, "А подробнее?");
  await expect(page.locator(".prose").last()).toContainText("getUpdates");
  await reload(page);
  await click(page, "Ветки чата");
  await page.locator("#content .list button").first().click();
  await expect(page.locator(".bot.found")).toContainText("BotFather");
  await expect(page.locator(".bot.found")).toBeInViewport();
  await expect(page.locator(".user").last()).toHaveText("/calc 1 + 1");
  await expect(page.locator("#userInput")).toHaveValue("Оставь меня здесь");
  await expect(page.getByRole("button", { name: "Полезно" }).first()).toHaveAttribute("aria-pressed", "true");
  await click(page, "Ветки чата");
  await expect(page.locator("#content .list")).toContainText("Настройка бота");
  await click(page, "Закрыть");
  await page.locator("#chatMenu").click();
  await click(page, "Удалить чат");
  await expect(page.locator("#content")).toContainText("Копии сообщений в других ветках сохранятся");
  await click(page, "Удалить");
  await click(page, "Настройка бота");
  await expect(page.locator(".message")).toHaveCount(4);
  await click(page, "Ветки чата");
  await expect(page.locator("#content")).toContainText("Исходный чат удалён");
});

test("правка вопроса не отправляет черновик модели и исключает последующие реплики из контекста", async ({ page }) => {
  const calls = [];
  await page.route("**/api/state", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch();
    const data = await response.json();
    data.models.gemini = "mock-provider";
    await route.fulfill({ response, json: data });
  });
  await page.route("**/api/chat", async (route) => {
    calls.push(route.request().postDataJSON());
    await route.fulfill({ json: { model: "test", answer: "Ответ " + calls.length } });
  });
  await load(page);
  await page.locator("#model").click();
  await page.getByText("mock-provider").click();
  await ask(page, "Задача");
  await ask(page, "Вариант А");
  await ask(page, "Ещё позже");
  await page.locator(".editQuestion").nth(1).click();
  await click(page, "Создать ветку");
  await expect(page.locator("#userInput")).toHaveValue("Вариант А");
  await expect(page.locator(".message")).toHaveCount(2);
  await reload(page);
  expect(calls).toHaveLength(3);
  await ask(page, "Вариант Б");
  expect(calls).toHaveLength(4);
  expect(calls[3].history.map((m) => m.text)).toEqual(["Задача", "Ответ 1"]);
  expect(calls[3].message).toBe("Вариант Б");
  await click(page, "Ветки чата");
  await page.locator("#content .list button").click();
  await expect(page.locator(".user.found")).toHaveText("Вариант А");
  await expect(page.locator(".message")).toHaveCount(6);
});

test("копия первого вопроса по файлу остаётся локальной и восстанавливается на телефоне", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.route("**/api/state", (route) => route.fulfill({ status: 404 }));
  await load(page);
  await page.locator("#knowledgeUpload").setInputFiles({
    name: "Расписание.txt", mimeType: "text/plain", buffer: Buffer.from("Экскурсия по заливу в 12 часов."),
  });
  await expect(page.locator("#toast")).toContainText("добавлен");
  await page.locator("#showNav").click();
  await click(page, "База знаний");
  await page.getByRole("button", { name: /Расписание.txt/ }).click();
  await click(page, "Спросить по файлу");
  await ask(page, "Экскурсия");
  await click(page, "Снять ограничение по файлу");
  await click(page, "Изменить в новой ветке");
  await click(page, "Создать ветку");
  await reload(page);
  await expect(page.locator("#fileScope")).toContainText("Расписание.txt");
  await expect(page.locator("#userInput")).toHaveValue("Экскурсия");
  await expect(page.locator(".message")).toHaveCount(0);
  await ask(page, "Когда экскурсия по заливу?");
  await expect(page.locator(".citation")).toContainText("Расписание.txt");
  await click(page, "Новая ветка");
  await click(page, "Создать ветку");
  await page.locator(".citation").click();
  await expect(page.locator(".passage")).toContainText("в 12 часов");
  await click(page, "Закрыть");
  expect(await page.locator("main").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test("история версий открывает отдельные ветки GitHub для каждого выпуска", async ({ page }) => {
  const { version } = JSON.parse(readFileSync("package.json"));
  await load(page);
  await page.locator("#settings").click();
  await click(page, "История версий · " + version);
  const links = page.locator("#content a");
  await expect(links.first().locator("b")).toHaveText(version);
  const versions = await links.locator("b").allTextContents();
  expect(new Set(versions).size).toBe(versions.length);
  expect(versions).toEqual(expect.arrayContaining(["1.0.0", "2.0.0", "2.1.0", "2.2.0", "2.3.0"]));
  for (const [i, number] of versions.entries()) {
    await expect(links.nth(i)).toHaveAttribute("href", "https://github.com/Mil1n/Chat-Bot/tree/versions/" + number);
    await expect(links.nth(i)).toHaveAttribute("rel", /noreferrer/);
  }
  await click(page, "Назад");
  await expect(page.locator("#panelTitle")).toHaveText("Настройки");
});
