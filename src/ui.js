import {
  createElement, PanelLeft, Plus, Search, BookOpen, Brain, Smile, Settings,
  Sun, Moon, Ellipsis, ChevronDown, ChevronLeft, ChevronRight, Paperclip, Mic, ArrowUp, Pin, PinOff,
  Sparkles, GraduationCap, FileText, MessagesSquare, Cpu, MessageSquare, Pencil,
  Trash2, Download, Eraser, X, Upload, Copy, RotateCw, Volume2, ThumbsUp, ThumbsDown,
  Check, Info, Puzzle, UserRound, Database, Square, Terminal, Loader, BookOpenText, GitBranch, History, ArrowUpRight,
} from "lucide";

const icons = {
  PanelLeft, Plus, Search, BookOpen, Brain, Smile, Settings, Sun, Moon, Ellipsis,
  ChevronDown, ChevronLeft, ChevronRight, Paperclip, Mic, ArrowUp, Pin, PinOff, Sparkles, GraduationCap,
  FileText, MessagesSquare, Cpu, MessageSquare, Pencil, Trash2, Download, Eraser,
  X, Upload, Copy, RotateCw, Volume2, ThumbsUp, ThumbsDown, Check, Info, Puzzle,
  UserRound, Database, Square, Terminal, Loader, BookOpenText, GitBranch, History, ArrowUpRight,
};

export const $ = (selector) => document.querySelector(selector);
export const panel = $("#panel");
export const closePanel = () => panel.close();

export function el(tag, className = "", ...children) {
  const node = document.createElement(tag);
  node.className = className;
  node.append(...children);
  return node;
}

export function icon(name, size = 19) {
  return createElement(icons[name], {
    "aria-hidden": "true", width: size, height: size, "stroke-width": 1.8,
  });
}

export function btn(label, name, onClick, className = "") {
  const node = el("button", className);
  node.type = "button";
  if (name) node.append(icon(name));
  if (node.classList.contains("icon")) {
    node.title = label;
    node.setAttribute("aria-label", label);
  } else node.append(label);
  node.addEventListener("click", onClick);
  return node;
}

export function show(title, children, back) {
  $("#panelTitle").textContent = title;
  $("#content").replaceChildren(...children);
  $("#back").hidden = !back;
  $("#back").onclick = back || null;
  if (!panel.open) panel.showModal();
  panel.scrollTop = 0;
  panel.querySelector("[autofocus]")?.focus();
}

let timer;
export function toast(text) {
  const notice = $("#toast");
  (panel.open ? panel : document.body).append(notice);
  notice.textContent = text;
  notice.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => { notice.hidden = true; }, 3800);
}

export function initUI() {
  document.querySelectorAll("[data-icon]").forEach((node) => {
    node.prepend(icon(node.dataset.icon));
    if (node.title) node.setAttribute("aria-label", node.title);
  });
  $("#close").onclick = closePanel;
  panel.addEventListener("click", (event) => {
    const rect = panel.getBoundingClientRect();
    if (event.target === panel && (event.clientX < rect.left || event.clientX > rect.right ||
      event.clientY < rect.top || event.clientY > rect.bottom)) closePanel();
  });
}

export function speech(text) {
  if (!window.speechSynthesis) return toast("Озвучка недоступна в этом браузере.");
  const wasSpeaking = speechSynthesis.speaking;
  speechSynthesis.cancel();
  if (wasSpeaking) return;
  const audio = new SpeechSynthesisUtterance(text.replace(/[*_`#]/g, ""));
  audio.lang = "ru-RU";
  audio.onerror = (error) => {
    if (!["interrupted", "canceled"].includes(error.error)) toast("Не удалось озвучить ответ.");
  };
  speechSynthesis.speak(audio);
}

export function voiceInput(input) {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) return toast("Браузер не поддерживает голосовой ввод.");
  const button = $("#voiceInput");
  const recognition = new Recognition();
  recognition.lang = "ru-RU";
  recognition.onresult = (event) => {
    input.value = (input.value + " " + event.results[0][0].transcript).trim().slice(0, input.maxLength);
    input.dispatchEvent(new Event("input"));
    input.focus();
  };
  recognition.onerror = () => toast("Не удалось распознать речь. Проверь доступ к микрофону.");
  recognition.onend = () => {
    button.classList.remove("listening");
    button.disabled = false;
  };
  button.disabled = true;
  button.classList.add("listening");
  recognition.start();
}
