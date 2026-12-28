import manifest from "../package.json" with { type: "json" };
import { el, icon, show } from "./ui.js";

export const version = manifest.version;

const releases = [
  ["2.4.1", "Локальный разговор", "Повседневные реплики по-русски и по-английски, короткие продолжения и опечатки."],
  ["2.4.0", "Milo Intelligence", "Умный маршрут, память, рабочие пространства, анализ документов и инструменты."],
  ["2.3.0", "Ветки диалогов", "Продолжай разговор с выбранного ответа или меняй вопрос в отдельном чате."],
  ["2.2.0", "Источники и навигация", "Переход к странице PDF, поиск в одном файле, закрепления и черновики."],
  ["2.1.0", "Документы и общий сервер", "Распознавание сканов, поиск по смыслу, аккаунты и перенос данных в ZIP."],
  ["2.0.0", "Появление Мило", "Новый интерфейс, несколько чатов, обучение, память и подключение моделей."],
  ["1.0.0", "Первый чат-бот", "Ответы по ключевым словам, режим дискуссии и история в браузере."],
];

export function versionHistory(back) {
  const list = el("div", "releases");
  for (const [number, title, summary] of releases) {
    const link = el("a", "release", el("b", "", number),
      el("div", "wide", el("h3", "", title), el("small", "", summary)), icon("ArrowUpRight"));
    link.href = "https://github.com/Mil1n/Chat-Bot/tree/versions/" + number;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    list.append(link);
  }
  show("История версий", [el("p", "", `У тебя Мило ${version}. Выбери версию, чтобы открыть её код на GitHub.`), list], back);
}
