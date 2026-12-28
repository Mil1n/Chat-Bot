import { logout } from "./session.js";
import { transferPanel } from "./transfer.js";
import { $, btn, el, icon, show, closePanel, toast } from "./ui.js";
import { providers, personas } from "./assistant.js";
import { plugins } from "./plugins.js";
import { exportChat } from "./messages.js";
import { normalize, search } from "./search.js";
import { branchLinks, branchTitle, findChats } from "./conversations.js";
import { showDocument } from "./reader.js";
import { versionHistory, version } from "./releases.js";
import { memoryCategories, memoryNote, memoryProposal, findMemories, forgetCandidates, inferMemoryCategory } from "./intelligence-memory.js";
import { researchCommands } from "./intelligence-research.js";
import { workspaces, workspaceId, workspaceName, workspaceChats } from "./workspaces.js";

function field(label, key, value = "", options = {}) {
  const { rows, placeholder = "", max = 120, focus = false, required = true } = options;
  const input = el(rows ? "textarea" : "input");
  if (rows) input.rows = rows;
  Object.assign(input, { name: key, value, maxLength: max, required, placeholder, autofocus: focus });
  return el("label", "", label, input);
}

function form(fields, label, submit) {
  const save = el("button", "primary", label);
  const node = el("form", "", ...fields, save);
  node.onsubmit = (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(node));
    for (const [key, value] of Object.entries(data)) {
      data[key] = value.trim();
      if (!data[key] && node.elements.namedItem(key).required) return toast("Заполни обязательные поля.");
    }
    submit(data);
  };
  return node;
}

function toggle(label, checked, change) {
  const box = el("input");
  box.type = "checkbox";
  box.checked = checked;
  box.onchange = () => change(box.checked);
  return el("label", "toggle", box, label);
}

function menuEntry(title, subtitle, glyph, click, selected = false) {
  const details = el("div", "wide", title);
  if (subtitle) details.append(el("small", "", subtitle));
  const entry = btn("", glyph, click, selected ? "selected" : "");
  entry.append(details);
  if (selected) entry.append(icon("Check"));
  return entry;
}

function confirmRemoval(title, description, back, action) {
  show(title, [el("p", "", description), btn("Удалить", "Trash2", action, "danger outline")], back);
}

function upsert(list, value, previous) {
  if (previous?.id) Object.assign(previous, value);
  else list.unshift({ ...value, id: crypto.randomUUID() });
}

const hint = (text) => el("p", "hint", text);
const listOf = (...items) => el("div", "list", ...items);

export function createPanels({ state, store, change, pickChat, upload, remember, isBusy, restore, drafts, selectFile, createBranch, askSnippet, selectWorkspace, prepareQuestion }) {
  const { settings } = state;

  function remove(collection, item, back, name) {
    confirmRemoval("Удалить запись?", name, back, () => {
      collection.splice(collection.indexOf(item), 1);
      if (item.id === settings.persona) settings.persona = "friendly";
      change();
      back();
    });
  }

  function tools(collection, item, back, edit, name) {
    const row = el("div", "row");
    if (edit) row.append(btn("Изменить", "Pencil", edit, "icon"));
    row.append(btn("Удалить", "Trash2", () => remove(collection, item, back, name), "icon danger"));
    return row;
  }

  function models() {
    const rows = listOf();
    const requirements = { openai: "OPENAI_API_KEY", gemini: "GEMINI_API_KEY", ollama: "OLLAMA_MODEL" };
    for (const [key, name] of Object.entries(providers)) {
      const active = key === "local" || store.models[key];
      const detail = key === "local" ? "FAQ, память и документы без ИИ" :
        store.models[key] || "На сервере нужен " + requirements[key];
      const button = menuEntry(name, detail, key === "local" ? "Database" : "Cpu", () => {
        settings.provider = key;
        change();
        closePanel();
      }, key === settings.provider);
      button.disabled = !active;
      rows.append(button);
    }
    show("Модель", [
      rows,
      hint("Выбранная модель получает новые сообщения, последние реплики этого чата в том же режиме и инструкции персонажа. Для облачных моделей возможна оплата по тарифу провайдера."),
      autoRouting(),
      sharing(),
      hint("В режиме Авто локальный ответ не расходует запрос, сложный вопрос отправляется только выбранной модели. История и память защищены настройками доступа."),
    ]);
  }

  function autoRouting() {
    return toggle("Авто · локальный ответ или выбранная модель", settings.autoRoute === true, (v) => {
      settings.autoRoute = v;
      change();
    });
  }

  function sharing() {
    return toggle("Передавать модели профиль, заметки и сохранённые ответы (не файлы)", settings.share, (v) => {
      settings.share = v;
      change();
    });
  }

  function factEditor(item = {}, after, back = library, skip) {
    show(item.id ? "Изменить ответ" : "Научить Мило", [
      form([
        field("Вопрос", "question", item.question, { max: 6000, focus: !item.question, placeholder: "Кто создал тебя?" }),
        field("Ответ", "answer", item.answer, { rows: 4, max: 6000, focus: !!item.question, placeholder: "Меня создал Mil1n." }),
        field("Другие формулировки через запятую", "aliases", item.keywords?.join(", "), { max: 600, required: false }),
        hint("После сохранения я смогу найти этот ответ в любом локальном чате. Исправить его можно в базе знаний."),
      ], item.id ? "Сохранить" : "Подтвердить и запомнить", ({ question, answer, aliases }) => {
        const previous = state.facts.find((f) => normalize(f.question) === normalize(question));
        if (previous && previous !== item) {
          return toast("Такой вопрос уже есть. Измени его в базе знаний.");
        }
        upsert(state.facts, { question, answer, keywords: aliases.split(",").map((s) => s.trim()).filter(Boolean) }, item);
        change();
        if (after) {
          closePanel();
          after(question, answer);
        } else back();
        toast("Ответ сохранён");
      }),
      ...(skip ? [btn("Отправить как сообщение", "MessageSquare", () => { closePanel(); skip(); })] : []),
    ], after ? null : back);
  }

  function library() {
    const facts = listOf();
    for (const item of state.facts) {
      facts.append(el("div", "item", el("div", "", item.question, el("small", "truncate", item.answer)),
        tools(state.facts, item, library, () => factEditor(item), item.question)));
    }
    const files = listOf();
    for (const item of state.documents) {
      files.append(el("div", "item",
        menuEntry(item.title, `Фрагментов — ${item.parts.length}`, "FileText",
          () => showDocument(item, { back: library, ask: selectFile })),
        tools(state.documents, item, library, null, item.title)));
    }
    show("База знаний", [
      el("div", "row", btn("Научить", "Plus", () => factEditor(), "primary"), btn("Добавить файлы", "Upload", upload, "outline")),
      hint("Прикрепляй PDF, TXT или MD до 12 МБ. Если в PDF есть сканы, я распознаю их в браузере и предложу проверить текст."),
      btn("Поиск по выбранным документам", "Search", documentSearch, "outline"),
      el("h3", "", `Мои ответы · ${state.facts.length}`),
      state.facts.length ? facts : el("small", "", "Здесь появятся ответы, которым ты меня научишь."),
      el("h3", "", `Файлы · ${state.documents.length}`),
      state.documents.length ? files : el("small", "", "Пока нет документов."),
    ]);
  }

  function documentSearch() {
    const picked = new Set();
    const results = listOf();
    const query = field("Текст для локального поиска", "query", "", {focus:true, required:false, max:600});
    const render = () => {
      results.replaceChildren();
      const q = query.lastChild.value.trim();
      if (!picked.size || !q) { results.append(hint("Отметь нужные документы и введи запрос.")); return; }
      const docs = state.documents.filter(d => picked.has(d.id));
      const hits = search(q, {documents:docs, facts:[], knowledge:[], faq:[], opinions:[]}).slice(0, 20);
      for (const hit of hits) {
        const card = el("div", "item", el("div", "wide", hit.source, el("small", "", hit.answer.slice(0, 180) + (hit.answer.length > 180 ? "…" : ""))));
        card.append(btn("Открыть", "FileText", () => {
          const doc = state.documents.find(d => d.id === hit.citation.fileId);
          showDocument(doc, {index:hit.citation.index, back:documentSearch, ask:selectFile});
        }), btn("Выбрать фрагмент", "Copy", () => snippetReview(hit, documentSearch)));
        results.append(card);
      }
      if (!hits.length) results.append(hint("Совпадений нет."));
    };
    query.oninput = render;
    const checks = listOf(...state.documents.map(doc => toggle(doc.title, false, value => {
      if (value) picked.add(doc.id); else picked.delete(doc.id);
      render();
    })));
    show("Локальный поиск документов", [hint("Ищем только в отмеченных файлах. Поисковый запрос и фрагменты не отправляются модели."),
      checks, query, results], library);
    render();
  }

  function snippetReview(hit, back) {
    const provider = settings.provider;
    const excerpt = field("Проверь и отредактируй выбранный фрагмент", "snippet", hit.answer, {rows:6,max:1000});
    const question = field("Вопрос к фрагменту", "question", "", {rows:2,max:2000,focus:true});
    show("Один фрагмент", [
      hint(provider === "local" ? "Локальный режим: внешние модели не используются." :
        "Только после нажатия «Отправить» текст ниже будет передан выбранной модели. Удали ключи, пароли и персональные данные."),
      form([excerpt, question], provider === "local" ? "Подготовить локальный вопрос" : "Разрешить отправку этого фрагмента", ({snippet, question}) => {
        if (settings.provider !== provider) return toast("Модель изменилась. Открой фрагмент заново.");
        if (/-----BEGIN [^-]*PRIVATE KEY-----|\bBearer\s+[A-Za-z0-9._~+\/=-]{8,}|(?:api[_ -]?key|password|passphrase|access[_ -]?token|secret|пароль)\s*[:=]\s*["']?\S{4,}/i.test(snippet + "\n" + question)) return toast("Похожий на секрет текст. Сначала убери его.");
        closePanel();
        askSnippet(question, snippet, hit.citation.fileId, provider);
      }),
    ], back);
  }

  function noteEditor(item = {}, question) {
    const category = el("select");
    category.name = "category";
    for (const name of memoryCategories) category.add(new Option(name, name));
    category.value = item.category || inferMemoryCategory(item.text || "");
    function finish(target, data) {
      const updated = memoryNote(data.text, { previous: target, category: data.category, tags: data.tags.split(",") });
      upsert(state.notes, updated, target);
      change();
      if (question) {
        closePanel();
        remember(question, "Запомнил! Факт можно изменить или удалить в разделе «Память».");
      } else memory();
    }
    function confirmProposal(data) {
      const proposal = memoryProposal(state.notes, data.text, { previous: item, category: data.category, tags: data.tags.split(",") });
      if (proposal.kind === "duplicate") {
        toast("Такая заметка уже есть.");
        if (question) { closePanel(); remember(question, "Этот факт уже есть в памяти."); }
        else memory();
        return;
      }
      if (!item.id && proposal.kind === "conflict") {
        show("Возможно, факт изменился", [
          hint("Найден похожий факт. Выбери, какой оставить. Ничего пока не изменено."),
          el("p", "branchHere", data.text),
          ...proposal.matches.map(old => el("div", "item",
            el("div", "wide", old.text, el("small", "", old.category || "Без категории")),
            btn("Заменить этим фактом", "Check", () => finish(old, data), "outline"))),
          btn("Сохранить отдельно", "Plus", () => finish({}, data), "primary"),
        ], () => noteEditor({ ...item, ...data, tags: data.tags.split(",") }, question));
        return;
      }
      finish(item, data);
    }
    show("Запомнить факт", [
      form([
        field("Заметка о тебе", "text", item.text, { rows: 3, max: 6000, focus: true, placeholder: "Я учу испанский" }),
        el("label", "", "Категория", category),
        field("Метки через запятую", "tags", item.tags?.join(", ") || "", { required: false, max: 240 }),
        hint("Факт сохранится только после подтверждения. Не записывай пароли и ключи в заметки."),
      ], "Запомнить", confirmProposal),
    ], question ? null : memory);
  }

  function forgetMemory(query, question) {
    const candidates = forgetCandidates(state.notes, query);
    if (!candidates.length) return remember(question, "Не нашёл подходящий факт. Ничего не удалено.");
    show("Что забыть?", [
      hint("Выбери конкретную запись. Удаление из памяти не удаляет старые сообщения в чатах."),
      ...candidates.map(item => el("div", "item", el("p", "wide", item.text),
        btn("Удалить", "Trash2", () => confirmRemoval("Забыть этот факт?", item.text, () => forgetMemory(query, question), () => {
          state.notes.splice(state.notes.indexOf(item), 1); change(); closePanel();
          remember(question, "Удалил выбранный факт из памяти.");
        }), "danger outline"))),
    ]);
  }

  function memory() {
    const results = listOf();
    const searchBox = field("Поиск по памяти", "memoryQuery", "", { required:false, max:200 });
    const category = el("select");
    category.add(new Option("Все категории", ""));
    for (const name of memoryCategories) category.add(new Option(name, name));
    function paintMemory() {
      const q = searchBox.lastChild.value;
      const all = !q.trim() && !category.value ? state.notes : findMemories(state.notes, q, { category: category.value || undefined, limit: 20 });
      results.replaceChildren(...all.map(item => el("div", "item",
        el("div", "wide", el("p", "", item.text),
          el("small", "", (item.category || inferMemoryCategory(item.text)) + " · " + (item.updatedAt?.slice(0,10) || "без даты") +
            (item.tags?.length ? " · " + item.tags.join(", ") : ""))),
        tools(state.notes, item, memory, () => noteEditor(item), item.text))));
      if (!all.length) results.append(hint("Подходящих заметок нет."));
    }
    searchBox.oninput = category.onchange = paintMemory;
    show("Память", [
      form([
        field("Как тебя зовут?", "name", settings.name, { required: false, max: 36 }),
        field("Интересы", "interests", settings.interests, { required: false, max: 250, placeholder: "Кино, Python, путешествия" }),
        field("Предпочтения", "preferences", settings.preferences, { required: false, rows: 2, max: 400, placeholder: "Люблю примеры и короткие списки" }),
      ], "Сохранить профиль", (values) => {
        Object.assign(settings, values); change(); closePanel(); toast("Профиль сохранён");
      }),
      el("div", "row", el("h3", "", "Заметки · " + state.notes.length), btn("Добавить", "Plus", () => noteEditor(), "push outline")),
      searchBox, el("label", "", "Категория", category), results,
      hint("«Запомни, что я учу испанский», «Найди в памяти испанский» или «Забудь испанский». Мило не меняет память без подтверждения."),
    ]);
    paintMemory();
  }

  function chooseWorkspacePanel(chat) {
    show("Рабочие пространства", [
      hint("Отдельные списки чатов. Память и база знаний принадлежат общему профилю; это не отдельные аккаунты."),
      listOf(...workspaces.map(w => menuEntry(w.name, w.detail + " · " + workspaceChats(state.chats,w.id).length + " чатов", w.icon,
        () => selectWorkspace(w.id), workspaceId(settings.workspace) === w.id))),
      ...(chat ? [el("h3", "", "Текущий чат"), ...workspaces.map(w => btn("Перенести в «" + w.name + "»", w.icon, () => {
        chat.workspace = w.id; change(); pickChat(chat.id); toast("Чат перенесён");
      }, "outline"))] : []),
    ]);
  }

  function intelligence() {
    const usage = store.usage;
    const available = store.research || {};
    const configured = Object.values(available).some(Boolean);
    const externalToggle = toggle("Разрешить явно вызванные сетевые инструменты", settings.research === true, v => {
      settings.research = v; change(); intelligence();
    });
    externalToggle.querySelector("input").disabled = !configured;
    const summary = el("div", "intelligenceSummary",
      el("div", "intelligenceMetric", el("small", "", "Модель"), el("strong", "", (settings.autoRoute ? "Авто · " : "") + providers[settings.provider])),
      el("div", "intelligenceMetric", el("small", "", "Облачных запросов сегодня"), el("strong", "", usage ? usage.requests + " / " + usage.limit : "—")),
      el("div", "intelligenceMetric", el("small", "", "Локальных заметок"), el("strong", "", String(state.notes.length))));
    const toolRows = researchCommands.map(t => {
      const enabled = available[t.command] === true;
      const box = toggle(t.title + (enabled ? " · доступно" : " · сервер не настроен"), !settings.disabled.includes(t.command), v => {
        settings.disabled = settings.disabled.filter(k=>k!==t.command);
        if (!v) settings.disabled.push(t.command);
        change(); intelligence();
      });
      box.querySelector("input").disabled = !enabled || !settings.research;
      const launch = btn(t.example,"ArrowUpRight",()=>prepareQuestion(t.example),"outline");
      launch.disabled = !enabled || !settings.research || settings.disabled.includes(t.command);
      return el("div", "intelligenceTool", box, launch);
    });
    show("Milo Intelligence", [
      el("div", "intelligenceHead", icon("Sparkles",26), el("div","wide",el("h3","","Интеллектуальное ядро"),el("small","","Локальные инструменты · память · исследования"))),
      summary, btn("Выбрать модель", "Cpu", models, "outline"), autoRouting(),
      toggle("Длинный контекст · релевантные ранние реплики", settings.longContext === true, v => { settings.longContext=v;change(); }),
      toggle("Самопроверка ответа · инструкция модели", settings.verifyAnswers !== false, v => { settings.verifyAnswers=v;change(); }),
      sharing(),
      hint("Длинный контекст использует только допустимые завершённые реплики той же модели в этом чате. Лимит сервера может быть исчерпан раньше личного. Сумма денег не оценивается без тарифа."),
      el("h3", "row", icon("BookOpen"), "Локальный анализ документов"),
      hint("Тексты остаются локальными. Фрагменты и страницы подтверждают выводы; недостающие данные не придумываются."),
      el("div","intelligenceActions",...["/research сроки","/compare стоимость","/report итоги","/table цены"].map(q=>btn(q,"FileText",()=>prepareQuestion(q),"outline"))),
      el("h3", "row", icon("Puzzle"), "Инструменты"),
      el("div","intelligenceActions",...["/calc (128 + 64) * 2","/convert 68 °F в °C","/percent 30 от 120","/plan Подготовить релиз; Проверить тесты"].map(q=>btn(q,"Terminal",()=>prepareQuestion(q),"outline"))),
      el("h3", "row", icon("Search"), "Публичное исследование"),
      externalToggle, hint(configured ? "Только явно введённая команда передаётся серверному источнику. История, память и документы не отправляются." : "В MIL1N OS без серверной части доступны локальные инструменты. Настрой MILO_RESEARCH и при необходимости ключ Brave на своём сервере."),
      ...toolRows, btn("Рабочие пространства", "MessageSquare", ()=>chooseWorkspacePanel(), "outline")
    ]);
  }

  function personaEditor(item = {}) {
    show("Свой персонаж", [
      form([
        field("Имя персонажа", "name", item.name, { max: 36, focus: true, placeholder: "Наставник" }),
        field("Стиль для модели", "instruction", item.instruction, { rows: 4, max: 550, placeholder: "Объясняй через примеры и задавай по одному вопросу." }),
        field("Начало локальных ответов", "intro", item.intro, { placeholder: "Давай разберёмся вместе.", required: false }),
      ], "Сохранить и выбрать", (values) => {
        upsert(state.personas, values, item);
        settings.persona = item.id || state.personas[0].id;
        change();
        closePanel();
      }),
    ], characters);
  }

  function characters() {
    const list = listOf();
    for (const p of [...personas, ...state.personas]) {
      const row = el("div", "item", menuEntry(p.name, p.instruction, "Smile", () => {
        settings.persona = p.id;
        change();
        closePanel();
      }, p.id === settings.persona));
      if (state.personas.includes(p)) row.append(tools(state.personas, p, characters, () => personaEditor(p), p.name));
      list.append(row);
    }
    show("Персонажи", [
      list, btn("Создать персонажа", "Plus", () => personaEditor(), "primary"),
      toggle("Режим дискуссии", settings.debate, (v) => { settings.debate = v; change(); }),
      hint("В локальном режиме персонаж меняет вступление или длину ответа. Подключённая модель также получает описание стиля."),
    ]);
  }

  function preferences() {
    const messages = state.chats.flatMap((chat) => chat.messages);
    const count = (rating) => messages.filter((m) => m.rating === rating).length;
    const accent = el("select");
    for (const [value, name] of Object.entries({ orange: "Мандарин", violet: "Сирень", ocean: "Океан", mint: "Мята" })) {
      accent.add(new Option(name, value));
    }
    accent.value = settings.accent;
    accent.onchange = () => { settings.accent = accent.value; change(); };
    show("Настройки", [
      ...(store.account ? [btn("Выйти · " + store.account, "UserRound", () => isBusy() ? toast("Дождись ответа") : logout(drafts), "outline")] : []),
      btn("Перенос данных", "Download", () => {
        if (isBusy()) return toast("Дождись ответа.");
        transferPanel(state, preferences, restore);
      }, "outline"),
      btn("Профиль и память", "UserRound", memory, "outline"),
      btn("Milo Intelligence", "Brain", intelligence, "outline"),
      btn("История версий · " + version, "History", () => versionHistory(preferences), "outline"),
      el("label", "", "Цвет интерфейса", accent),
      toggle("Тёмная тема", settings.theme === "dark", (value) => { settings.theme = value ? "dark" : "light"; change(); }),
      toggle("Озвучивать новые ответы", settings.speak, (value) => { settings.speak = value; change(); }),
      sharing(),
      ...(store.semantic ? [toggle("Поиск по смыслу · E5", !!settings.semantic, (v) => { settings.semantic = v; change(); }),
        hint("Если слова не совпали, Мило поищет похожие темы на своём сервере. Первый запрос может занять время.")] : []),
      el("h3", "row", icon("Puzzle"), "Плагины"),
      ...plugins.map((plugin) => toggle(`${plugin.example} · ${plugin.title}`, !settings.disabled.includes(plugin.command), (value) => {
        settings.disabled = settings.disabled.filter((key) => key !== plugin.command);
        if (!value) settings.disabled.push(plugin.command);
        change();
      })),
      el("h3", "", "Оценки в сохранённых чатах"),
      el("div", "row", icon("ThumbsUp"), `${count("up")}`, icon("ThumbsDown"), `${count("down")}`),
      hint(store.account ? "Профиль хранится в SQLite и доступен после входа в аккаунт." : store.mode === "SQLite" ? "Данные сохраняются на сервере в SQLite. Доступ привязан к cookie этого браузера." :
        "Данные сохраняются в IndexedDB этого браузера. Очистка данных сайта удалит их."),
    ]);
  }

  function searchChats() {
    const input = field("Название или текст сообщения", "query", "", { focus: true, required: false });
    const results = listOf();
    const search = () => {
      const matches = findChats(state.chats, input.lastChild.value);
      results.replaceChildren();
      const more = btn("Показать ещё", "ChevronDown", appendPage);
      let next = matches.next();
      function appendPage() {
        more.remove();
        for (let count = 0; count < 30 && !next.done; count++) {
          const hit = next.value;
          const { chat } = hit;
          const snippet = hit.match && el("span", "", hit.sender === "bot" ? "Мило · " : "Вы · ",
            hit.before, el("mark", "", hit.match), hit.after);
          results.append(menuEntry(chat.title, snippet, chat.pinned ? "Pin" : chat.parent ? "GitBranch" : "MessageSquare",
            () => pickChat(chat.id, hit)));
          next = matches.next();
        }
        if (!next.done) results.append(more);
      }
      appendPage();
      if (!results.childElementCount) results.append(el("small", "", "Диалоги не найдены"));
    };
    input.oninput = search;
    search();
    show("Поиск чатов", [input, results]);
  }

  function branchEditor(chat, index) {
    const message = chat.messages[index];
    const editing = message.sender === "user";
    const title = field("Название ветки", "title", branchTitle(state.chats, chat), { focus: true, max: 90 });
    show(editing ? "Изменить в новой ветке" : "Новая ветка", [
      el("div", "branchPreview", el("small", "truncate", chat.title),
        el("p", "", message.text.slice(0, 180) + (message.text.length > 180 ? "…" : ""))),
      form([title, hint(editing
        ? "Предыдущие сообщения останутся в новой ветке. Этот вопрос откроется как черновик. Отправь его после правки."
        : "Скопирую переписку до этого ответа включительно. Исходный чат останется без изменений.")],
      "Создать ветку", ({ title }) => createBranch(chat, index, title)),
    ]);
    title.lastChild.select();
  }

  function branches(chat) {
    const { parent, index, children } = branchLinks(state.chats, chat);
    const items = [];
    if (chat.parent) {
      items.push(el("h3", "", "Исходный чат"));
      if (parent) {
        const message = parent.messages[index];
        const preview = message ? message.text.slice(0, 100) + (message.text.length > 100 ? "…" : "") :
          "Открыть чат · исходное сообщение недоступно";
        items.push(listOf(menuEntry(parent.title, preview, "MessageSquare",
          () => pickChat(parent.id, index >= 0 ? { index } : undefined))));
      } else items.push(hint("Исходный чат удалён. История этой ветки сохранилась."));
    }
    items.push(el("div", "branchHere", icon("GitBranch"), el("div", "wide", el("small", "", "Текущий чат"), chat.title)));
    if (children.length) {
      const byId = new Map(chat.messages.filter((m) => m.id).map((m) => [m.id, m]));
      items.push(el("h3", "", "Ветки этого чата"), listOf(...children.map((child) => {
        const start = byId.get(child.parent.messageId);
        const detail = start ? (start.sender === "bot" ? "Мило" : "Вы") + " · " +
          start.text.slice(0, 80) + (start.text.length > 80 ? "…" : "") : "Сообщений · " + child.messages.length;
        return menuEntry(child.title, detail, "GitBranch", () => pickChat(child.id));
      })));
    }
    show("Ветки чата", items);
  }

  function chatMenu(chat) {
    if (!chat) return toast("Сначала напиши сообщение.");
    const back = () => chatMenu(chat);
    function deleteChat(clear) {
      if (isBusy()) return toast("Дождись ответа или останови генерацию.");
      const hasChildren = state.chats.some((c) => c.parent?.chatId === chat.id);
      const description = chat.title + (hasChildren ? "\nКопии сообщений в других ветках сохранятся." : "");
      confirmRemoval(clear ? "Очистить чат?" : "Удалить чат?", description, back, () => {
        drafts.forget(chat.id);
        if (clear) chat.messages = [];
        else state.chats.splice(state.chats.indexOf(chat), 1);
        pickChat(!clear && state.active === chat.id ? null : state.active);
      });
    }
    show("Действия с чатом", [
      el("p", "", chat.title),
      btn("Рабочее пространство · " + workspaceName(chat.workspace), "MessagesSquare", () => chooseWorkspacePanel(chat), "outline"),
      btn(chat.pinned ? "Открепить чат" : "Закрепить чат", chat.pinned ? "PinOff" : "Pin", () => {
        chat.pinned = !chat.pinned;
        change();
        closePanel();
      }),
      btn("Переименовать", "Pencil", () => show("Переименовать чат", [
        form([field("Название", "title", chat.title, { max: 90, focus: true })], "Сохранить", ({ title }) => {
          chat.title = title;
          change();
          closePanel();
        }),
      ], back)),
      hint(`Сообщений: ${chat.messages.length} · Вопросов: ${chat.messages.filter(m => m.sender === "user").length} · Ответов: ${chat.messages.filter(m => m.sender === "bot").length}`),
      btn("Экспорт в Markdown", "Download", () => { exportChat(chat); closePanel(); }),
      btn("Экспорт обычного текста (TXT)", "Download", () => { exportChat(chat, "txt"); closePanel(); }),
      btn("Очистить историю", "Eraser", () => deleteChat(true)),
      btn("Удалить чат", "Trash2", () => deleteChat(false), "danger"),
    ]);
  }

  return { models, library, personas: characters, memory, settings: preferences, chat: chatMenu, search: searchChats,
    noteEditor, forgetMemory, factEditor, branchEditor, branches, intelligence, workspaces: chooseWorkspacePanel };
}
