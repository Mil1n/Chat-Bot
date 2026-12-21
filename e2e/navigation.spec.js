import { test, expect } from "@playwright/test";

const click = (page, name) => page.getByRole("button", { name, exact: true }).last().click();
const ask = async (page, text) => {
  await page.locator("#userInput").fill(text);
  await page.locator("#send").click();
  await expect(page.locator(".bot:last-child .prose")).toBeVisible();
};
const reload = async (page) => {
  await page.waitForLoadState("networkidle");
  await expect(page.locator("#warning")).toBeHidden();
  await page.reload();
  await expect(page.locator("body")).toHaveAttribute("data-theme", /light|dark/);
};

test.beforeEach(({ page }) => {
  page.on("pageerror", (e) => { throw e; });
});

test("два PDF с одинаковым именем открываются на нужной странице, поиск учитывает ё", async ({ page, context }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/");
  await expect(page.locator("body")).toHaveAttribute("data-theme", "light");
  const source = await context.newPage();
  for (const city of ["Север", "Юг"]) {
    await source.setContent(`<p style="break-after:page">Полёт. Введение.</p>
      <p style="break-after:page">Расписание ${city}. Полёт в 11 утра.</p><p>Обратный рейс</p>`);
    await page.locator("#knowledgeUpload").setInputFiles({
      name: "Тур.pdf", mimeType: "application/pdf", buffer: await source.pdf(),
    });
    await expect(page.locator("#toast")).toContainText("добавлен");
  }
  await source.close();
  await ask(page, "Расписание");
  await expect(page.locator(".citation")).toHaveCount(2);
  await reload(page);
  await click(page, "Тур.pdf · стр. 2 · №1");
  await expect(page.locator(".passage")).toContainText("Юг");
  await expect(page.locator(".passage mark")).toHaveText("Расписание");
  await click(page, "Следующий фрагмент");
  await expect(page.locator(".passage")).toHaveText("Обратный рейс");
  await expect(page.getByTitle("Следующий фрагмент")).toBeDisabled();
  await click(page, "Закрыть");
  await click(page, "Тур.pdf · стр. 2 · №2");
  await expect(page.locator(".passage")).toContainText("Север");
  const search = page.getByLabel("Найти в документе");
  await search.fill("ПОЛЕТ");
  await expect(page.locator(".passage")).toContainText("Введение");
  await search.press("Enter");
  await expect(page.locator(".passage")).toContainText("Север");
  await expect(page.locator(".passage mark")).toHaveText("Полёт");
  await search.fill("Самолёт");
  await expect(page.locator("#panel")).toContainText("Нет совпадений");
  await search.clear();
  await expect(page.locator(".passage")).toContainText("Север");
  expect(await page.locator("#panel").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await click(page, "Спросить по файлу");
  await ask(page, "Расписание");
  await expect(page.locator(".bot").last()).toContainText("Север");
  await expect(page.locator(".bot").last()).not.toContainText("Юг");
});

test("поиск только в одном файле, удаление и повтор запроса не вызывают облачную модель", async ({ page }) => {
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
    await route.fulfill({ json: { model: "mock-provider", answer: "Ответ модели" } });
  });
  await page.goto("/");
  await page.locator("#model").click();
  await page.getByLabel(/Передавать модели/).check();
  await page.getByText("mock-provider").click();
  await page.locator("#knowledgeUpload").setInputFiles({
    name: "Тест.txt", mimeType: "text/plain", buffer: Buffer.from("Расписание <img src=x> Север"),
  });
  await expect(page.locator("#toast")).toContainText("добавлен");
  await click(page, "База знаний");
  await page.getByRole("button", { name: /Тест.txt/ }).click();
  await expect(page.locator(".passage img")).toHaveCount(0);
  await expect(page.locator(".passage")).toContainText("<img src=x>");
  await click(page, "Спросить по файлу");
  await expect(page.locator("#modelLabel")).toHaveText("Локальный режим");
  await ask(page, "Расписание");
  await expect(page.locator(".prose")).toContainText("Север");
  await reload(page);
  await expect(page.locator("#fileScope")).toContainText("Тест.txt");
  await click(page, "Снять ограничение по файлу");
  await expect(page.locator("#modelLabel")).toHaveText("Gemini");
  await click(page, "Ответить ещё раз");
  await expect(page.locator(".prose")).toContainText("Север");
  await page.locator(".citation").click();
  await click(page, "Спросить по файлу");
  await click(page, "База знаний");
  await click(page, "Удалить");
  await click(page, "Удалить");
  await click(page, "Закрыть");
  await expect(page.locator("#fileScope")).toContainText("Файл удалён");
  await ask(page, "А сколько стоит?");
  await expect(page.locator(".prose").last()).toContainText("Файл больше не доступен");
  await page.locator(".citation").click();
  await expect(page.locator("#toast")).toContainText("фрагмент больше не доступен");
  expect(calls).toEqual([]);
  await click(page, "Снять ограничение по файлу");
  await ask(page, "Снова в чате");
  await expect(page.locator(".prose").last()).toHaveText("Ответ модели");
  expect(calls).toHaveLength(1);
  expect(calls[0].history).toEqual([]);
});

test("закрепление, отдельные черновики без отправки на сервер и переход к сообщению", async ({ page }) => {
  const saves = [];
  page.on("request", (req) => {
    if (req.url().endsWith("/api/state") && req.method() === "PATCH") saves.push(req.postData());
  });
  await page.goto("/");
  await expect(page.locator("body")).toHaveAttribute("data-theme", "light");
  const input = page.locator("#userInput");
  await ask(page, "Рабочие задачи");
  await page.locator("#chatMenu").click();
  await click(page, "Закрепить чат");
  await ask(page, "Первая ёлка у входа");
  for (let i = 0; i < 6; i++) await ask(page, "/calc 5 + " + i);
  await ask(page, "Вторая елка на площади");
  await input.fill("Только во вкладке А");
  await click(page, "Новый чат");
  await expect(input).toHaveValue("");
  await input.fill("Только во вкладке Б");
  await click(page, "Что ты умеешь?");
  await expect(input).toHaveValue("Только во вкладке Б");
  await expect(page.locator("#history .row").first()).toContainText("Рабочие задачи");
  await expect(page.locator("#history .row").first()).toContainText("Черновик");
  await reload(page);
  await expect(input).toHaveValue("Только во вкладке Б");
  await page.keyboard.press("Control+k");
  await page.locator("[name=query]").fill("ЕЛКА");
  await expect(page.locator("#content mark")).toHaveCount(2);
  await page.getByRole("button", { name: /Первая ёлка/ }).click();
  await expect(page.locator(".message.found")).toHaveText("Первая ёлка у входа");
  await expect(page.locator(".found mark")).toBeInViewport();
  await expect(page.locator(".message").last()).not.toBeInViewport();
  await expect(input).toHaveValue("Только во вкладке А");
  await page.locator("#chatMenu").click();
  await click(page, "Открепить чат");
  await expect(page.locator("#history .row").first()).toContainText("Что ты умеешь?");
  await page.locator("#chatMenu").click();
  await click(page, "Очистить историю");
  await click(page, "Удалить");
  await expect(input).toHaveValue("");
  await expect(page.locator(".message")).toHaveCount(0);
  await page.locator("#history .row").first().locator("button").first().click();
  await expect(input).toHaveValue("Только во вкладке Б");
  expect(saves.length).toBeGreaterThan(0);
  expect(saves.join("")).not.toContain("Только во вкладке");
});

test("статический сайт сохраняет черновики обучения и обычного чата раздельно", async ({ page }) => {
  await page.route("**/api/state", (route) => route.fulfill({ status: 404 }));
  await page.goto("/");
  await expect(page.locator("body")).toHaveAttribute("data-theme", "light");
  await ask(page, "Кто создал тебя?");
  await click(page, "Научить");
  await page.fill("#userInput", "Меня создал Mil1n.");
  await click(page, "Новый чат");
  await page.fill("#userInput", "Есть ещё идея");
  await reload(page);
  await expect(page.locator("#userInput")).toHaveValue("Есть ещё идея");
  await expect(page.locator("#context")).toBeHidden();
  await page.locator("#history .row button").first().click();
  await expect(page.locator("#context")).toContainText("Кто создал тебя?");
  await expect(page.locator("#userInput")).toHaveValue("Меня создал Mil1n.");
  await click(page, "Отправить");
  await click(page, "Подтвердить и запомнить");
  await reload(page);
  await expect(page.locator("#context")).toBeHidden();
  await expect(page.locator("#userInput")).toHaveValue("");
  await click(page, "Новый чат");
  await expect(page.locator("#userInput")).toHaveValue("Есть ещё идея");
});
