import { btn, el, icon, show, toast } from "./ui.js";
import { fold } from "./conversations.js";
import { canonical } from "./search.js";

function markMatches(text, term, matched) {
  const content = document.createDocumentFragment();
  const normalized = fold(text);
  let start = 0;
  function highlight(at, length) {
    content.append(text.slice(start, at), el("mark", "", text.slice(at, at + length)));
    start = at + length;
  }
  if (term) {
    let at;
    while ((at = normalized.indexOf(term, start)) >= 0) highlight(at, term.length);
  } else if (matched.length) {
    for (const word of normalized.matchAll(/[\p{L}\d]+/gu)) {
      if (matched.includes(canonical(word[0]))) highlight(word.index, word[0].length);
    }
  }
  content.append(text.slice(start));
  return content;
}

export function showDocument(doc, { index = 0, matched = [], back, ask }) {
  if (!doc?.parts[index]) return toast("Этот фрагмент больше не доступен в базе знаний.");
  const search = el("input");
  search.type = "search";
  search.placeholder = "Найти в документе";
  search.setAttribute("aria-label", search.placeholder);
  const counter = el("small");
  const place = el("h3");
  const status = el("div", "wide", place, counter);
  status.setAttribute("aria-live", "polite");
  const prev = btn("Предыдущий фрагмент", "ChevronLeft", () => move(-1), "icon outline");
  const next = btn("Следующий фрагмент", "ChevronRight", () => move(1), "icon outline");
  const passage = el("div", "passage");
  passage.tabIndex = 0;
  const all = doc.parts.map((_, i) => i);
  let results = all;
  let position = index;
  let term = "";

  function render() {
    const current = results[position];
    const part = doc.parts[current];
    prev.disabled = position <= 0;
    next.disabled = position >= results.length - 1;
    if (!part) {
      place.textContent = "Нет совпадений";
      counter.textContent = "";
      passage.replaceChildren(el("span", "muted", "Проверь написание или сократи запрос."));
      return;
    }
    place.textContent = part.page ? "Страница " + part.page : "Фрагмент " + (current + 1);
    counter.textContent = (term ? "Найденные фрагменты" : "Фрагменты") + ` · ${position + 1} из ${results.length}`;
    passage.replaceChildren(markMatches(part.text, term, matched));
    passage.scrollTop = 0;
    const mark = passage.querySelector("mark");
    if (mark) passage.scrollTop = mark.offsetTop - passage.clientHeight / 3;
  }

  function move(delta) {
    const target = position + delta;
    if (target >= 0 && target < results.length) {
      position = target;
      render();
    }
  }
  search.oninput = () => {
    term = fold(search.value.trim());
    results = term ? all.filter((i) => fold(doc.parts[i].text).includes(term)) : all;
    position = term ? 0 : index;
    render();
  };
  search.onkeydown = (event) => {
    if (event.key === "Enter" && !event.isComposing) move(event.shiftKey ? -1 : 1);
  };

  show("Документ", [el("div", "reader",
    el("div", "fileTitle", icon("FileText", 21), doc.title),
    search, el("div", "row", status, prev, next), passage,
    btn("Спросить по файлу", "MessageSquare", () => ask(doc.id), "primary"),
    el("small", "", "Поиск только в этом файле, без обращений к модели."),
  )], back);
  render();
}
