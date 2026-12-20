import { performance } from "node:perf_hooks";
import { readFileSync } from "node:fs";
import { search } from "../src/search.js";
import { createSearch } from "./search.js";

const read = (name) => JSON.parse(readFileSync(new URL("../" + name, import.meta.url)));
const data = { ...read("faq.json"), knowledge: read("knowledge.json"), facts: [], documents: [] };
const cases = [
  ["возможности", "Привет, чем ты можешь помочь?"],
  ["возможности", "Какие задачи ты способен решать?"],
  ["старт", "Как начать обучение?"],
  ["старт", "Как объяснить боту, что ему отвечать?"],
  ["цена", "Нужна ли подписка?"],
  ["цена", "Во сколько обойдётся использование?"],
  ["telegram", "Как подключить Telegram API?"],
  ["telegram", "Как получать уведомления от BotFather?"],
  ["браузер", "В каком браузере открыть сайт?"],
  ["браузер", "Можно ли запустить эту штуку в Chrome?"],
  ["поддержка", "Как связаться с поддержкой?"],
  ["поддержка", "Куда сообщить о поломке?"],
  ["история", "Где мои прошлые диалоги?"],
  ["история", "Как скачать нашу беседу?"],
  ["технологии", "На чём ты написан?"],
  ["технологии", "Какой программный стек используется?"],
  ["Подключение ИИ", "Где указать ключ Gemini?"],
  ["Подключение ИИ", "Хочу подключиться к большой языковой модели"],
  ["Память бота", "Как работает память?"],
  ["Память бота", "Можешь запомнить, что я обожаю музыку?"],
  ["Поиск по документам", "Как загрузить PDF?"],
  ["Поиск по документам", "Откуда взята эта цитата из книги?"],
];

const start = performance.now();
const engine = await createSearch();
await engine.rank("Разогрев");
search("Разогрев", data);
console.log("Загрузка модели, индексация и прогрев, мс", Math.round(performance.now() - start));
try {
  for (const [label, run] of [["Правила", (q) => search(q, data)], ["E5", (q) => engine.rank(q)]]) {
    let hits = 0;
    let elapsed = 0;
    for (const [expected, question] of cases) {
      const before = performance.now();
      const [best, second] = await run(question);
      elapsed += performance.now() - before;
      if (best?.topic === expected) hits++;
      console.log(question, "→", best?.topic || "—", best?.score.toFixed(3), second?.score.toFixed(3));
    }
    console.log(`${label} · top-1 ${hits}/${cases.length} · среднее ${(elapsed / cases.length).toFixed(2)} мс`);
  }
} finally {
  await engine.close();
}
