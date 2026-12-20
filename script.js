import { login } from "./src/session.js";
import { $, btn, el, icon, initUI, closePanel, speech, toast, voiceInput } from "./src/ui.js";
import { initialState, connect, trackChanges } from "./src/storage.js";
import { character, correction, noteRequest, providers, respond } from "./src/assistant.js";
import { readDocument, docSize, maxChars } from "./src/documents.js";
import { createPanels } from "./src/panels.js";
import { renderMessage, waiting } from "./src/messages.js";

const input = $("#userInput");
const form = $("#chatForm");
const thread = $("#thread");
const main = $("main");
const mobile = matchMedia("(max-width: 800px)");

function report(message) {
  $("#warning").hidden = !message;
  $("#warning").textContent = message;
}

async function start() {
  initUI();
  const [store, faq, knowledge] = await Promise.all([
    connect(), fetch("faq.json").then((r) => r.json()), fetch("knowledge.json").then((r) => r.json()),
  ]);
  const base = { ...faq, knowledge };
  if (!store) return login();
  const state = store.state || initialState(store.account ? null : localStorage);
  const { settings } = state;
  if (!store.models[settings.provider]) settings.provider = "local";
  if (!store.semantic) settings.semantic = false;
  const save = trackChanges(store, state, report);
  const current = () => state.chats.find((c) => c.id === state.active);
  const jobs = new Map();
  let learning = null;
  const panels = createPanels({
    state, store, change, pickChat, upload, remember, isBusy: () => jobs.size > 0,
    restore(next) {
      Object.assign(settings, next.settings);
      Object.assign(state, next, { settings });
      pickChat(state.active);
      toast("Архив импортирован");
    },
  });

  function change() {
    refresh();
    save();
  }

  function refresh() {
    document.body.dataset.theme = settings.theme;
    document.body.dataset.accent = settings.accent;
    $("#themeToggle").replaceChildren(icon(settings.theme === "dark" ? "Sun" : "Moon"));
    $("#modelLabel").textContent = settings.provider === "local" ? "Локальный режим" : providers[settings.provider];
    $("#personaLabel").textContent = character(state).name;
    $("#avatar").replaceChildren(settings.name ? [...settings.name][0].toUpperCase() : icon("UserRound"));
    $("#profileLabel").textContent = settings.name || store.account || "Мой профиль";
    $("#settings").title = "Настройки";
    $("#greeting").replaceChildren(settings.name ? "Привет, " : "Привет, я ", el("span", "", (settings.name || "Мило") + "!"));
    document.title = (current()?.title || "Персональный помощник") + " · Milo";
    const history = $("#history");
    history.replaceChildren();
    if (!state.chats.length) history.append(el("p", "muted", "Здесь появятся твои чаты"));
    for (const chat of state.chats) {
      const open = btn("", "MessageSquare", () => pickChat(chat.id));
      open.title = chat.title;
      open.append(el("span", "truncate", chat.title));
      history.append(el("div", chat.id === state.active ? "row selected" : "row", open,
        btn("Меню чата", "Ellipsis", () => panels.chat(chat), "icon")));
    }
    $("#chatMenu").hidden = !current();
    $("#chatMenu").title = current()?.title || "Действия с чатом";
    $("#attach").title = state.documents.length ? `База знаний · ${state.documents.length} файлов. Добавить файл` : "Добавить файл";
  }

  function updateInput() {
    const busy = jobs.has(state.active);
    const sendButton = $("#send");
    sendButton.disabled = !busy && !input.value.trim();
    sendButton.title = busy ? "Остановить" : "Отправить";
    sendButton.setAttribute("aria-label", sendButton.title);
    sendButton.replaceChildren(icon(busy ? "Square" : "ArrowUp"));
    input.style.height = "auto";
    input.style.height = input.scrollHeight + "px";
    input.placeholder = learning ? "Напиши правильный ответ…" : "Напиши сообщение…";
    $("#context").hidden = !learning;
    $("#context span").textContent = learning ? "Обучение · " + learning : "";
  }

  function learn(question) {
    learning = question;
    updateInput();
    input.focus();
  }

  function render(scroll = true) {
    const messages = current()?.messages || [];
    const busy = jobs.has(state.active);
    main.classList.toggle("empty", !messages.length && !busy);
    const nodes = messages.map((message, index) => {
      const previous = messages[index - 1];
      const last = index === messages.length - 1 && !busy;
      const question = previous?.sender === "user" && !message.receipt && previous.text;
      return renderMessage(message, {
        send, last,
        vote: () => { save(); render(false); },
        retry: last && question ? () => send(question, true) : null,
        teach: question && !busy ? () => learn(question) : null,
      });
    });
    if (busy) nodes.push(waiting());
    $("#chatMessages").replaceChildren(...nodes);
    updateInput();
    if (scroll) thread.scrollTop = thread.scrollHeight;
  }

  function pickChat(id) {
    closePanel();
    document.body.classList.remove("drawer");
    window.speechSynthesis?.cancel();
    state.active = id;
    learning = null;
    input.value = "";
    change();
    render();
    if (!mobile.matches) input.focus();
  }

  function ensureChat(question) {
    let chat = current();
    if (!chat) {
      chat = { id: crypto.randomUUID(), title: question.replace(/\s+/g, " ").slice(0, 52), messages: [] };
      state.active = chat.id;
    }
    state.chats = [chat, ...state.chats.filter((c) => c !== chat)];
    return chat;
  }

  function message(sender, text, extras = {}) {
    return { id: crypto.randomUUID(), createdAt: new Date().toISOString(), sender, text, ...extras };
  }

  function remember(text, response) {
    const chat = ensureChat(text);
    chat.messages.push(message("user", text, { personal: true }),
      message("bot", response, { personal: true, source: "Память", receipt: true }));
    learning = null;
    input.value = "";
    change();
    render();
  }

  async function send(text, retry = false, skipCorrection = false) {
    const question = text.trim();
    if (!question || jobs.has(state.active)) return;
    const lesson = learning ? { question: learning, answer: question } : correction(question, current()?.messages);
    if (!skipCorrection && !retry && lesson) {
      panels.factEditor(lesson, (prompt, answer) => {
        remember(answer, `Запомнил! Теперь я знаю, как ответить на вопрос «${prompt}».`);
      }, null, () => {
        learning = null;
        send(question, false, true);
      });
      return;
    }
    const note = noteRequest(question);
    if (note) return panels.noteEditor({ text: note }, question);
    const chat = ensureChat(question);
    const provider = settings.provider;
    const history = retry ? chat.messages.slice(0, -2) : chat.messages.slice();
    const controller = new AbortController();
    jobs.set(chat.id, controller);
    const outgoing = message("user", question, { provider });
    if (!retry) {
      input.value = "";
      chat.messages.push(outgoing);
      change();
    }
    render();
    try {
      const answer = await respond({ state, base, question, history, signal: controller.signal });
      if (controller.signal.aborted) return;
      if (retry) chat.messages.splice(-2, 2, outgoing);
      const usedModel = provider !== "local" && !answer.fallback && !question.startsWith("/") && answer.source !== "Память";
      if (!usedModel) outgoing.provider = "local";
      chat.messages.push(message("bot", answer.text, {
        ...answer, provider: outgoing.provider, providerName: usedModel ? providers[provider] : "Локально",
      }));
      if (settings.speak && state.active === chat.id) {
        window.speechSynthesis?.cancel();
        speech(answer.text);
      }
    } catch (error) {
      if (!controller.signal.aborted) toast("Не удалось получить ответ. Попробуй ещё раз.");
    } finally {
      jobs.delete(chat.id);
      save();
      if (state.active === chat.id) {
        render();
        $("#chatMessages .bot:last-child")?.classList.add("arrival");
      }
    }
  }

  function upload() {
    closePanel();
    $("#knowledgeUpload").click();
  }
  $("#knowledgeUpload").onchange = async (event) => {
    const files = [...event.target.files];
    event.target.value = "";
    for (const file of files) {
      toast("Читаю " + file.name);
      try {
        const document = await readDocument(file, toast);
        if (!document) { toast("Импорт отменён"); continue; }
        const size = state.documents.reduce((n, d) => n + docSize(d), 0);
        if (docSize(document) + size > maxChars) throw new Error("База превысит 1,5 млн символов. Удали лишние документы.");
        state.documents.unshift(document);
        change();
        toast(`${file.name} добавлен в базу знаний`);
      } catch (error) {
        toast(`${file.name} — ${error.message}`);
        break;
      }
    }
  };

  document.querySelectorAll("[data-panel]").forEach((button) => {
    button.onclick = () => {
      document.body.classList.remove("drawer");
      panels[button.dataset.panel](current());
    };
  });
  document.querySelectorAll("[data-question]").forEach((button) => {
    button.onclick = () => send(button.dataset.question);
  });
  $("#attach").onclick = upload;
  $("#context button").onclick = () => learn(null);
  $("#newChat").onclick = () => pickChat(null);
  $("#showNav").onclick = () => {
    if (mobile.matches) document.body.classList.add("drawer");
    else document.body.classList.remove("collapsed");
  };
  $("#hideNav").onclick = $("#scrim").onclick = () => {
    document.body.classList.remove("drawer");
    if (!mobile.matches) document.body.classList.add("collapsed");
  };
  $("#themeToggle").onclick = () => {
    settings.theme = settings.theme === "dark" ? "light" : "dark";
    change();
  };
  $("#voiceInput").onclick = () => voiceInput(input);
  input.oninput = updateInput;
  input.onkeydown = (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing && !mobile.matches) {
      event.preventDefault();
      if (!jobs.has(state.active)) form.requestSubmit();
    }
  };
  form.onsubmit = (event) => {
    event.preventDefault();
    if (!jobs.has(state.active)) send(input.value);
  };
  $("#send").onclick = (event) => {
    if (jobs.has(state.active)) {
      event.preventDefault();
      jobs.get(state.active).abort();
    }
  };
  document.addEventListener("keydown", (event) => {
    if ($("#panel").open) return;
    if (event.key === "Escape") {
      document.body.classList.remove("drawer");
      if (learning) learn(null);
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      panels.search();
    }
  });
  refresh();
  render();
  if (!store.state) save();
}

start().catch((error) => {
  report("Не удалось загрузить чат. Обнови страницу. " + error.message);
  console.error(error);
});
