import { test, expect } from "@playwright/test";

const click = (page, name) => page.getByRole("button", { name, exact: true }).last().click();
const ask = async (page, text) => {
  await page.locator("#userInput").fill(text);
  await page.locator("#send").click();
};
const reply = (page) => page.locator(".message.bot .prose").last();
const loaded = async (page) => {
  await page.goto("/");
  await expect(page.locator("#profileLabel")).toBeVisible();
  await expect(page.locator("body")).toHaveAttribute("data-theme", /light|dark/);
};
const saved = async (page) => {
  await page.waitForLoadState("networkidle");
  await expect(page.locator("#warning")).toBeHidden();
};

test.beforeEach(({ page }) => {
  page.on("pageerror", (error) => { throw error; });
});

test("teach, confirm, recall in a new chat, edit and forget", async ({ page }) => {
  await loaded(page);
  await ask(page, "Кто создал тебя?");
  await expect(reply(page)).toContainText("Пока не знаю");
  await click(page, "Научить");
  await ask(page, "Меня создал Mil1n.");
  await expect(page.locator("#content textarea")).toHaveValue("Меня создал Mil1n.");
  await click(page, "Подтвердить и запомнить");
  await expect(reply(page)).toContainText("Запомнил");
  await click(page, "Новый чат");
  await ask(page, "Кто твой автор?");
  await expect(reply(page)).toHaveText("Меня создал Mil1n.");
  await click(page, "Почему");
  await expect(page.locator(".explain").last()).toContainText("База знаний");
  await click(page, "База знаний");
  await click(page, "Изменить");
  await page.locator("#content textarea").fill("Mil1n **и команда**");
  await click(page, "Сохранить");
  await click(page, "Закрыть");
  await click(page, "Ответить ещё раз");
  await expect(page.locator("strong")).toHaveText("и команда");
  await saved(page);
  await page.reload();
  await expect(page.locator("strong")).toHaveText("и команда");
  await click(page, "База знаний");
  await click(page, "Удалить");
  await click(page, "Удалить");
  await click(page, "Закрыть");
  await ask(page, "Кто создал тебя?");
  await expect(reply(page)).toContainText("Пока не знаю");
});

test("persistent profile, notes, character, plugins, search, rename, export and delete", async ({ page }) => {
  await loaded(page);
  await click(page, "Память");
  await page.locator("[name=name]").fill("Мария");
  await page.locator("[name=interests]").fill("Горы");
  await click(page, "Сохранить профиль");
  await expect(page.locator("h1")).toHaveText("Привет, Мария!");
  await ask(page, "Запомни, что я учу испанский");
  await click(page, "Запомнить");
  await click(page, "Новый чат");
  await ask(page, "Что ты обо мне помнишь?");
  await expect(reply(page)).toContainText("учу испанский");
  await expect(reply(page)).toContainText("Горы");
  await click(page, "Персонажи");
  await click(page, "Создать персонажа");
  await page.locator("[name=name]").fill("Штурман");
  await page.locator("[name=instruction]").fill("Морские аналогии");
  await page.locator("[name=intro]").fill("Свистать всех наверх!");
  await click(page, "Сохранить и выбрать");
  await ask(page, "Привет! Сколько стоит бот?");
  await expect(reply(page)).toContainText("Свистать всех наверх!");
  await click(page, "Полезно");
  await ask(page, "/calc 128 * 4");
  await expect(reply(page)).toContainText("512");
  await page.locator("#settings").click();
  await page.locator("select").selectOption("violet");
  await page.getByLabel("Тёмная тема").check();
  await page.getByLabel(/Калькулятор/).uncheck();
  await click(page, "Закрыть");
  await ask(page, "/calc 2 + 5");
  await expect(reply(page)).toContainText("Доступные команды");
  await page.locator("#chatMenu").click();
  await click(page, "Переименовать");
  await page.locator("[name=title]").fill("Личный чат");
  await click(page, "Сохранить");
  await saved(page);
  await page.reload();
  await expect(page.locator("body")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator("#personaLabel")).toHaveText("Штурман");
  await page.keyboard.press("Control+k");
  await page.locator("[name=query]").fill("128");
  await page.getByText("Личный чат", { exact: false }).last().click();
  await page.locator("#chatMenu").click();
  const result = page.waitForEvent("download");
  await click(page, "Экспорт в Markdown");
  expect((await result).suggestedFilename()).toBe("Личный чат.md");
  await page.locator("#chatMenu").click();
  await click(page, "Удалить чат");
  await click(page, "Удалить");
  await expect(page.locator("#history .row")).toHaveCount(1);
});

test("TXT beyond the first 700 characters and PDF page 2", async ({ page, context }) => {
  await loaded(page);
  const files = page.locator("#knowledgeUpload");
  await files.setInputFiles({
    name: "список.txt", mimeType: "text/plain", buffer: Buffer.from("Длинный текст ".repeat(120) + "Сапфир хранится в Сочи."),
  });
  await expect(page.locator("#toast")).toContainText("добавлен");
  await ask(page, "Где сапфир?");
  await expect(reply(page)).toContainText("Сочи");
  const source = await context.newPage();
  await source.setContent('<p style="break-after:page">First page</p><p>Almanac: Neptune</p>');
  const buffer = await source.pdf();
  await source.close();
  await files.setInputFiles({ name: "ideas.pdf", mimeType: "application/pdf", buffer });
  await expect(page.locator("#toast")).toContainText("ideas.pdf добавлен");
  await ask(page, "Almanac?");
  await expect(reply(page)).toContainText("Neptune");
  await expect(page.locator(".bot").last()).toContainText("ideas.pdf · стр. 2");
  await saved(page);
  await page.reload();
  await ask(page, "Almanac?");
  await expect(reply(page)).toContainText("Neptune");
});

test("mobile navigation, choices, code and safe Markdown", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.route("**/api/state", (route) => route.fulfill({ status: 404 }));
  await page.goto("/");
  await expect(page.locator("#greeting")).toBeVisible();
  await page.locator("#showNav").click();
  await click(page, "База знаний");
  await click(page, "Научить");
  await page.locator("[name=question]").fill("Фисташка");
  await page.locator("[name=answer]").fill('**Привет** <img src=x onerror=alert(1)> [link](javascript:alert(1))');
  await click(page, "Подтвердить и запомнить");
  await click(page, "Закрыть");
  await ask(page, "Фисташка");
  await expect(reply(page).locator("strong")).toHaveText("Привет");
  await expect(reply(page).locator("img, a[href]")).toHaveCount(0);
  await ask(page, "Как подключить API?");
  await click(page, "Telegram API");
  await expect(reply(page)).toContainText("BotFather");
  await ask(page, "JavaScript");
  await expect(page.locator("code .hljs-keyword").first()).toHaveText("const");
  await saved(page);
  await page.reload();
  await expect(page.locator(".message.bot")).toHaveCount(4);
  expect(await page.locator("main").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test("model selected explicitly, local fallback and no placeholder in history", async ({ page }) => {
  await page.route("**/api/state", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch();
    const data = await response.json();
    data.models.gemini = "test-model";
    await route.fulfill({ response, json: data });
  });
  const calls = [];
  await page.route("**/api/chat", (route) => {
    calls.push(route.request().postDataJSON());
    if (calls.length > 1) return route.fulfill({ status: 503 });
    return route.fulfill({ json: { model: "test-model", answer: "Тест модели" } });
  });
  await loaded(page);
  await ask(page, "Покажи историю");
  await expect(reply(page)).toContainText("История доступна");
  await page.locator("#model").click();
  await page.getByText("test-model").click();
  await ask(page, "Сколько будет два плюс два?");
  await expect(reply(page)).toContainText("Тест модели");
  await ask(page, "Как подключить Telegram API?");
  await expect(reply(page)).toContainText("BotFather");
  await expect(page.locator(".bot").last()).toContainText("Gemini недоступен");
  expect(calls[0].history).toEqual([]);
  expect(calls[1].history.map((m) => m.text)).toEqual(["Сколько будет два плюс два?", "Тест модели"]);
});

test("conversational teaching never persists without confirmation", async ({ page }) => {
  await loaded(page);
  await ask(page, "Кто создал тебя?");
  await ask(page, "Тебя создал Mil1n.");
  await expect(page.locator("#content textarea")).toHaveValue("Тебя создал Mil1n.");
  await click(page, "Закрыть");
  await click(page, "База знаний");
  await expect(page.locator("#content")).toContainText("Мои ответы · 0");
  await click(page, "Закрыть");
  await ask(page, "Ответ: Меня создал Mil1n.");
  await click(page, "Подтвердить и запомнить");
  await click(page, "Новый чат");
  await ask(page, "Кто создал тебя?");
  await expect(reply(page)).toHaveText("Меня создал Mil1n.");
});

test("voice controls use browser recognition and synthesis when available", async ({ page }) => {
  await page.addInitScript(() => {
    window.SpeechRecognition = class {
      start() {
        this.onresult({ results: [[{ transcript: "Привет" }]] });
        this.onend();
      }
    };
    Object.defineProperty(window, "speechSynthesis", {
      value: { speak(utterance) { window.spoken = utterance.text; }, cancel() {} },
    });
  });
  await loaded(page);
  await click(page, "Голосовой ввод");
  await expect(page.locator("#userInput")).toHaveValue("Привет");
  await click(page, "Отправить");
  await click(page, "Озвучить или остановить");
  expect(await page.evaluate(() => window.spoken)).toContain("Чем займёмся");
});

test("скан PDF распознаётся локально и сохраняется только после проверки", async ({ page, context }) => {
  test.setTimeout(90000);
  await loaded(page);
  const original = await context.newPage();
  await original.setContent('<canvas width="1200" height="210" style="width:650px"></canvas>');
  await original.evaluate(() => {
    const brush = document.querySelector("canvas").getContext("2d");
    brush.fillStyle = "white";
    brush.fillRect(0, 0, 1200, 210);
    brush.fillStyle = "black";
    brush.font = "64px Arial";
    brush.fillText("СЕВЕРНЫЙ МАЯК", 100, 120);
  });
  const pdf = await original.pdf();
  await original.close();
  const upload = () => page.locator("#knowledgeUpload").setInputFiles({
    name: "маяк.pdf", mimeType: "application/pdf", buffer: pdf,
  });
  await upload();
  const area = page.getByLabel("Распознанный текст");
  await expect(area).toHaveValue(/СЕВЕРНЫЙ/i, { timeout: 45000 });
  await click(page, "Отменить импорт");
  await click(page, "База знаний");
  await expect(page.locator("#content")).toContainText("Файлы · 0");
  await click(page, "Закрыть");
  await upload();
  await expect(area).toHaveValue(/СЕВЕРНЫЙ/i, { timeout: 30000 });
  await area.fill("Северный маяк в Архангельске.");
  await click(page, "Добавить в базу");
  await expect(page.locator("#toast")).toContainText("добавлен");
  await ask(page, "Где маяк?");
  await expect(reply(page)).toContainText("Архангельске");
  await expect(page.locator(".bot").last()).toContainText("маяк.pdf · стр. 1");
});

test("export, preview conflicts, keep or replace an entry in an archive", async ({ page }) => {
  await loaded(page);
  await ask(page, "Запомни, что я учу испанский");
  await click(page, "Запомнить");
  const transfer = async () => { await page.locator("#settings").click(); await click(page, "Перенос данных"); };
  await transfer();
  const output = page.waitForEvent("download");
  await click(page, "Скачать архив");
  const path = await (await output).path();
  await click(page, "Закрыть");
  await click(page, "Память");
  await click(page, "Изменить");
  await page.locator("[name=text]").fill("Я учу английский");
  await click(page, "Запомнить");
  await click(page, "Закрыть");
  await transfer();
  await page.locator('#panel input[type=file]').setInputFiles(path);
  await expect(page.locator("#content")).toContainText("Конфликты · 1");
  await click(page, "Подтвердить импорт");
  await ask(page, "Что ты обо мне помнишь?");
  await expect(reply(page)).toContainText("английский");
  await transfer();
  await page.locator('#panel input[type=file]').setInputFiles(path);
  await page.getByLabel(/Заметки ·/).check();
  await click(page, "Подтвердить импорт");
  await ask(page, "Что ты обо мне помнишь?");
  await expect(reply(page)).toContainText("испанский");
  await saved(page);
});
