import { marked } from "marked";
import DOMPurify from "dompurify";
import hljs from "highlight.js/lib/core";
import javascript from "highlight.js/lib/languages/javascript";
import python from "highlight.js/lib/languages/python";
import css from "highlight.js/lib/languages/css";
import xml from "highlight.js/lib/languages/xml";
import bash from "highlight.js/lib/languages/bash";
import json from "highlight.js/lib/languages/json";
import sql from "highlight.js/lib/languages/sql";
import typescript from "highlight.js/lib/languages/typescript";
import { el, btn, icon, toast, speech } from "./ui.js";
import { fold } from "./conversations.js";

for (const [name, syntax] of Object.entries({ javascript, python, css, xml, bash, json, sql, typescript })) {
  hljs.registerLanguage(name, syntax);
}

function markdown(text) {
  const node = el("div", "prose");
  const html = marked.parse(text, {
    breaks: true,
    renderer: Object.assign(new marked.Renderer(), {
      html: ({ text }) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;"),
      image: ({ text }) => text,
    }),
  });
  node.append(DOMPurify.sanitize(html, {
    RETURN_DOM_FRAGMENT: true,
    ALLOWED_TAGS: ["p", "a", "pre", "code", "br", "b", "strong", "em", "i", "s", "del", "hr", "ol",
      "ul", "li", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "table", "thead", "tbody", "tr", "th", "td"],
    ALLOWED_ATTR: ["href", "title", "class"],
    ALLOW_DATA_ATTR: false,
  }));
  for (const link of node.querySelectorAll("a")) {
    if (!/^https?:\/\//i.test(link.getAttribute("href") || "")) link.removeAttribute("href");
    link.target = "_blank";
    link.rel = "noopener noreferrer";
  }
  for (const code of node.querySelectorAll("pre code")) {
    const lang = code.className.replace("language-", "");
    if (hljs.getLanguage(lang)) hljs.highlightElement(code);
    else code.classList.add("hljs");
  }
  return node;
}

function heading(mood, label) {
  const image = new Image();
  image.src = "milo.svg#" + mood;
  image.alt = "";
  return el("div", "bubbleHead", image, "Мило", el("small", "", label));
}

export function waiting() {
  return el("article", "message bot waiting", heading("thinking", "Печатаю ответ…"));
}

const routeLabels = {
  manual: "Выбранная модель", "local-selected": "Локальный режим", "local-command": "Локальная команда",
  "file-only": "Только выбранный файл", privacy: "Локально для личных данных", sensitive: "Похожий на секрет текст оставлен локально",
  "local-match": "Найден локальный ответ", unavailable: "Модель недоступна", permission: "Нет доступа к модели",
  limit: "Лимит облачных запросов", "model-needed": "Авто · требуется выбранная модель", "approved-excerpt": "Явно выбранный фрагмент",
};
function explain(message) {
  const parts = [
    `Источник ответа — ${message.source || "Прежний диалог"}`,
    message.confidence && `Уверенность — ${message.confidence}`,
    message.matched?.length && `Совпадения с учётом синонимов — ${message.matched.join(", ")}`,
    message.references?.length && `Передано модели — ${message.references.join(", ")}`,
    message.routeReason && routeLabels[message.routeReason] && "Маршрут — " + routeLabels[message.routeReason],
    message.longContextCount > 0 && "Ранние релевантные пары — " + message.longContextCount,
    message.tokenUsage && ["inputTokens","outputTokens","totalTokens"].map((k,i)=>Number.isSafeInteger(message.tokenUsage[k]) ? ["Входные токены","Выходные токены","Всего токенов"][i] + " — " + message.tokenUsage[k] : "").filter(Boolean).join("\n"),
  ];
  const node = el("div", "explain", parts.filter(Boolean).join("\n"));
  node.hidden = true;
  return node;
}

export function renderMessage(message, actions) {
  if (message.sender === "user") {
    const node = el("article", "message user", message.text);
    if (actions.fork) node.append(btn("Изменить в новой ветке", "Pencil", actions.fork, "icon editQuestion"));
    return node;
  }
  const mood = message.unknown ? "unsure" : message.rating === "up" ? "happy" : "";
  const reply = el("article", "message bot", heading(mood, message.excerpt ? "" : message.providerName || ""));
  if (message.semantic) reply.append(el("small", "", "Поиск по смыслу · возможное совпадение"));
  if (message.semanticUnavailable) reply.append(el("small", "", "Смысловой поиск сейчас недоступен."));
  if (message.limitReached) reply.append(el("small", "", "Достигнут лимит запросов. Отвечаю локально."));
  else if (message.fallback) reply.append(el("small", "", `${message.fallback} недоступен. Отвечаю локально.`));
  if (message.excerpt) {
    reply.append(el("div", "prose", el("blockquote", "", message.text)));
    if (!message.citations?.length) reply.append(el("small", "", message.source));
  } else {
    try { reply.append(markdown(message.text)); }
    catch { reply.append(el("div", "prose", message.text)); }
  }
  if (message.citations?.length) {
    const sources = el("div", "citations");
    for (const citation of message.citations) {
      const open = btn(citation.label, "FileText", () => actions.openCitation(citation, message.matched || []), "citation");
      open.append(icon("ChevronRight", 15));
      sources.append(open);
    }
    reply.append(sources);
  }
  if (message.choices?.length && actions.last) {
    reply.append(el("div", "choices", ...message.choices.map((q) => btn(q, "", () => actions.send(q)))));
  }
  const details = explain(message);
  const row = el("div", "actions");
  function vote(value, name, title) {
    const selected = message.rating === value;
    const button = btn(title, name, () => {
      message.rating = selected ? null : value;
      actions.vote();
    }, "icon" + (selected ? " selected" : ""));
    button.setAttribute("aria-pressed", String(selected));
    return button;
  }
  const teach = btn("Научить", "GraduationCap", actions.teach, message.unknown ? "highlight" : "");
  if (actions.teach && message.unknown) row.append(teach);
  row.append(
    btn("Скопировать", "Copy", async () => {
      try {
        await navigator.clipboard.writeText(message.text);
        toast("Ответ скопирован");
      } catch {
        toast("Нет доступа к буферу обмена. Выдели текст вручную.");
      }
    }, "icon"),
    btn("Озвучить или остановить", "Volume2", () => speech(message.text), "icon"),
    vote("up", "ThumbsUp", "Полезно"), vote("down", "ThumbsDown", "Не помогло"),
  );
  if (actions.retry) row.append(btn("Ответить ещё раз", "RotateCw", actions.retry, "icon"));
  row.append(btn("Почему", "Info", () => {
    details.hidden = !details.hidden;
    if (!details.hidden) details.scrollIntoView({ block: "nearest" });
  }));
  if (actions.teach && !message.unknown) row.append(teach);
  if (actions.fork) row.append(btn("Новая ветка", "GitBranch", actions.fork));
  reply.append(row, details);
  return reply;
}

export function revealMessage(node, term) {
  if (!node) return;
  const content = node.querySelector(".prose") || node;
  const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
  let first;
  let text;
  while (term && (text = walker.nextNode())) {
    const at = fold(text.data).indexOf(term);
    if (at < 0) continue;
    first = el("mark", "", text.data.slice(at, at + term.length));
    text.replaceWith(text.data.slice(0, at), first, text.data.slice(at + term.length));
    break;
  }
  node.tabIndex = -1;
  node.classList.add("found");
  node.focus({ preventScroll: true });
  (first || node).scrollIntoView({ block: "center" });
}

export function exportChat(chat, format = "md") {
  if (format === "txt") {
    const text = chat.messages.map((m) => `${m.sender === "user" ? "Вы" : "Мило"}${m.source ? " · " + m.source : ""}\n${m.text}`).join("\n\n---\n\n");
    return saveTranscript(chat.title, `\uFEFF${chat.title}\n\n${text}\n`, "txt", "text/plain;charset=utf-8");
  }
  const text = chat.messages.map((m) =>
    `**${m.sender === "user" ? "Вы" : "Мило"}**\n\n${m.text}${m.source ? "\n\n_" + m.source + "_" : ""}`).join("\n\n---\n\n");
  saveTranscript(chat.title, `# ${chat.title}\n\n${text}\n`, "md", "text/markdown");
}

function saveTranscript(title, text, extension, type) {
  const file = new Blob([text], { type });
  const a = el("a");
  a.download = (title.replace(/[^\p{L}\d _-]/gu, "").trim().slice(0, 100) || "Milo-chat") + "." + extension;
  a.href = URL.createObjectURL(file);
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
