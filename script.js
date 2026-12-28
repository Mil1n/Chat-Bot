import { login } from "./src/session.js";
import { $, btn, el, icon, initUI, closePanel, speech, toast, voiceInput } from "./src/ui.js";
import { initialState, connect, trackChanges } from "./src/storage.js";
import { character, correction, providers, respond } from "./src/assistant.js";
import { readDocument, docSize, maxChars } from "./src/documents.js";
import { createPanels } from "./src/panels.js";
import { renderMessage, revealMessage, waiting } from "./src/messages.js";
import { draftStorage, forkChat, orderedChats } from "./src/conversations.js";
import { showDocument } from "./src/reader.js";
import { memoryIntent } from "./src/intelligence-memory.js";
import { parseResearchCommand } from "./src/intelligence-research.js";
import { parseDocumentIntent } from "./src/intelligence-documents.js";
import { workspaceId, workspaceChats, workspaceName } from "./src/workspaces.js";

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
  settings.workspace = workspaceId(state.active ? state.chats.find(c => c.id === state.active)?.workspace : settings.workspace);
  const save = trackChanges(store, state, report);
  const current = () => state.chats.find((c) => c.id === state.active);
  const jobs = new Map();
  const drafts = draftStorage(store.account);
  let fileId = null;
  let learning = null;
  const panels = createPanels({
    state, store, change, pickChat, upload, remember, drafts, selectFile, createBranch, askSnippet, selectWorkspace, prepareQuestion, isBusy: () => jobs.size > 0,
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

  function draftKey() { return state.active || (workspaceId(settings.workspace) === "general" ? null : "workspace:" + settings.workspace); }

  function saveDraft() {
    drafts.write(draftKey(), { text: input.value, fileId, learning });
  }

  function restoreDraft() {
    const draft = drafts.read(draftKey());
    input.value = draft.text || "";
    learning = draft.learning || null;
    fileId = draft.fileId || null;
  }

  function prepareQuestion(question) {
    closePanel();
    input.value = question;
    saveDraft(); updateInput(); input.focus();
  }

  function selectWorkspace(id) {
    settings.workspace = workspaceId(id);
    pickChat(null);
  }

  function selectFile(id) {
    closePanel();
    fileId = id;
    saveDraft();
    refresh();
    updateInput();
    input.focus();
  }

  function openCitation(citation, matched) {
    const doc = state.documents.find((d) => d.id === citation.fileId);
    showDocument(doc, { index: citation.index, matched, ask: selectFile });
  }

  function refresh() {
    document.body.dataset.theme = settings.theme;
    document.body.dataset.accent = settings.accent;
    $("#themeToggle").replaceChildren(icon(settings.theme === "dark" ? "Sun" : "Moon"));
    const file = state.documents.find((doc) => doc.id === fileId);
    $("#fileScope").hidden = !fileId;
    $("#fileScope span").textContent = file ? "Только в файле · " + file.title : "Файл удалён";
    $("#fileScope .wide").disabled = !file;
    $("#suggestions").hidden = !!fileId;
    $("#model").disabled = !!fileId;
    if (fileId || settings.provider === "local") {
      $("#modelLabel").replaceChildren("Локальный", el("span", "", " режим"));
    } else $("#modelLabel").textContent = (settings.autoRoute ? "Авто · " : "") + providers[settings.provider];
    $("#workspaceLabel").textContent = workspaceName(settings.workspace);
    $("#personaLabel").textContent = character(state).name;
    $("#avatar").replaceChildren(settings.name ? [...settings.name][0].toUpperCase() : icon("UserRound"));
    $("#profileLabel").textContent = settings.name || store.account || "Мой профиль";
    $("#settings").title = "Настройки";
    $("#greeting").replaceChildren(settings.name ? "Привет, " : "Привет, я ", el("span", "", (settings.name || "Мило") + "!"));
    document.title = (current()?.title || "Персональный помощник") + " · Milo";
    const history = $("#history");
    history.replaceChildren();
    const chats = orderedChats(workspaceChats(state.chats, settings.workspace));
    if (chats[0]?.pinned) history.append(el("h2", "muted", "Закреплённые"));
    const recent = chats.find((chat) => !chat.pinned);
    if (!chats.length) history.append(el("h2", "muted", "Недавние"), el("p", "muted", "Здесь появятся твои чаты"));
    for (const chat of chats) {
      if (chat === recent) history.append(el("h2", "muted", "Недавние"));
      const open = btn("", chat.pinned ? "Pin" : chat.parent ? "GitBranch" : "MessageSquare", () => pickChat(chat.id));
      open.title = chat.title;
      const label = el("span", "chatLabel", el("span", "truncate", chat.title));
      if (chat.id !== state.active && drafts.read(chat.id).text) label.append(el("small", "draft", "Черновик"));
      open.append(label);
      history.append(el("div", chat.id === state.active ? "row selected" : "row", open,
        btn("Меню чата", "Ellipsis", () => panels.chat(chat), "icon")));
    }
    $("#chatMenu").hidden = !current();
    $("#branches").hidden = !current()?.parent && !chats.some((c) => c.parent?.chatId === state.active);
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
    input.placeholder = learning ? "Напиши правильный ответ…" : fileId ? "Задай вопрос по файлу…" : "Напиши сообщение…";
    $("#context").hidden = !learning;
    $("#context span").textContent = learning ? "Обучение · " + learning : "";
  }

  function learn(question) {
    learning = question;
    saveDraft();
    updateInput();
    input.focus();
  }

  function render(scroll = true) {
    const chat = current();
    const messages = chat?.messages || [];
    const busy = jobs.has(state.active);
    main.classList.toggle("empty", !messages.length && !busy);
    const nodes = messages.map((message, index) => {
      const previous = messages[index - 1];
      const last = index === messages.length - 1 && !busy;
      const question = previous?.sender === "user" && !message.receipt && previous.text;
      return renderMessage(message, {
        send, last, openCitation,
        fork: busy || (message.sender === "user" && message.personal && !message.fileId) ? null : () => panels.branchEditor(chat, index),
        vote: () => { save(); render(false); },
        retry: last && question && (!previous.personal || previous.fileId) ? () => send(question, { retry: true }) : null,
        teach: question && !busy ? () => learn(question) : null,
      });
    });
    if (busy) nodes.push(waiting());
    $("#chatMessages").replaceChildren(...nodes);
    updateInput();
    if (scroll) thread.scrollTop = thread.scrollHeight;
  }

  function createBranch(source, index, title) {
    let branch;
    try {
      branch = forkChat(state, source, index, title, fileId);
    } catch (error) {
      return toast(error.message);
    }
    state.chats.unshift(branch.chat);
    drafts.write(branch.chat.id, branch.draft);
    pickChat(branch.chat.id);
    if (branch.draft.text) {
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }
  }

  function pickChat(id, hit) {
    closePanel();
    document.body.classList.remove("drawer");
    window.speechSynthesis?.cancel();
    state.active = id;
    if (id) settings.workspace = workspaceId(state.chats.find(c => c.id === id)?.workspace);
    restoreDraft();
    change();
    render();
    if (hit?.index != null) revealMessage($("#chatMessages").children[hit.index], hit.term);
    else if (!mobile.matches) input.focus();
  }

  function ensureChat(question) {
    let chat = current();
    if (!chat) {
      chat = { id: crypto.randomUUID(), title: question.replace(/\s+/g, " ").slice(0, 52), messages: [], workspace: workspaceId(settings.workspace) };
      drafts.forget(draftKey());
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
    saveDraft();
    change();
    render();
  }

  function askSnippet(question, snippet, docId, provider) {
    if (provider === "local") {
      selectFile(docId);
      input.value = question;
      saveDraft();
      updateInput();
      return;
    }
    fileId = null;
    learning = null;
    send(question + "\n\nВыбранный фрагмент:\n" + snippet, { explicitSnippet: true, approvedProvider: provider });
  }

  async function send(text, { retry = false, submitted = false, skipCorrection = false, explicitSnippet = false, approvedProvider } = {}) {
    const question = text.trim();
    if (!question || jobs.has(state.active)) return;
    // Retrying a file question must never send it to a model after the filter is closed.
    const scope = fileId || (retry && current()?.messages.at(-2)?.fileId);
    const memory = submitted && !scope && !explicitSnippet && memoryIntent(question);
    if (memory?.action === "remember") return panels.noteEditor({ text: memory.text }, question);
    if (memory?.action === "forget") return panels.forgetMemory(memory.text, question);
    const lesson = !memory && learning ? { question: learning, answer: question } : !memory && !scope && correction(question, current()?.messages);
    if (submitted && !skipCorrection && lesson) {
      panels.factEditor(lesson, (prompt, answer) => {
        remember(answer, `Запомнил! Теперь я знаю, как ответить на вопрос «${prompt}».`);
      }, null, () => {
        learning = null;
        send(question, { submitted: true, skipCorrection: true });
      });
      return;
    }
    const chat = ensureChat(question);
    const provider = scope ? "local" : approvedProvider || settings.provider;
    const history = retry ? chat.messages.slice(0, -2) : chat.messages.slice();
    const controller = new AbortController();
    jobs.set(chat.id, controller);
    const localPersonal = !explicitSnippet && (memoryIntent(question) || parseResearchCommand(question) || parseDocumentIntent(question));
    const outgoing = message("user", question, scope ? { provider, fileId: scope, personal: true } :
      { provider: localPersonal ? "local" : provider, ...(localPersonal ? {personal:true} : {}), ...(explicitSnippet ? {personal:true,explicitSnippet:true} : {}) });
    if (!retry) {
      if (submitted) input.value = "";
      saveDraft();
      chat.messages.push(outgoing);
      change();
    }
    render();
    try {
      const replyState = explicitSnippet ? {...state, settings: {...settings, provider}} : state;
      const answer = await respond({ state: replyState, base, question, history, fileId: scope,
        signal: controller.signal, explicitSnippet, available: store.models, usage: store.usage, research: store.research || {} });
      if (answer.usage) store.usage = answer.usage;
      delete answer.usage;
      if (controller.signal.aborted) return;
      if (retry) chat.messages.splice(-2, 2, outgoing);
      const usedModel = !!answer.providerUsed;
      outgoing.provider = answer.providerUsed || "local";
      if (answer.personal && !answer.providerUsed && answer.citations?.length) outgoing.personal = true;
      chat.messages.push(message("bot", answer.text, {
        ...answer, ...(explicitSnippet ? {personal:true} : {}), provider: outgoing.provider, providerName: usedModel ? providers[answer.providerUsed] : "Локально",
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
  $("#fileScope .wide").onclick = () => openCitation({ fileId, index: 0 });
  $("#fileScope .icon").onclick = () => selectFile(null);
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
  input.oninput = () => { saveDraft(); updateInput(); };
  input.onkeydown = (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing && !mobile.matches) {
      event.preventDefault();
      if (!jobs.has(state.active)) form.requestSubmit();
    }
  };
  form.onsubmit = (event) => {
    event.preventDefault();
    if (!jobs.has(state.active)) send(input.value, { submitted: true });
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
  restoreDraft();
  refresh();
  render();
  if (!store.state) save();
}

start().catch((error) => {
  report("Не удалось загрузить чат. Обнови страницу. " + error.message);
  console.error(error);
});
