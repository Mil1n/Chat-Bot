import { dialogueReply, clarificationFollowup } from "./local-dialogue.js";

export function normalize(value) {
  return value.toLowerCase().replace(/ё/g, "е").match(/[\p{L}\d]+/gu)?.join(" ") || "";
}

const aliases = new Map();
for (const group of [
  "цена цены цену цене ценам ценах ценник стоимость стоимости подписка подписку подписки стоит стоить стоят почем расценки платить заплатить платный бесплатный обойдется обойдутся дорогой прайс",
  "умеешь умеет умеете возможности способен можешь функционал",
  "история историю истории переписку переписка диалог диалоги сообщения чаты чат чата чате беседа беседы беседу беседах разговоры разговоров переписки диалогов",
  "старый старые старых прошлые предыдущие недавние",
  "запоминаешь память памяти запоминать запоминание",
  "обучение обучения обучению учиться учеба учебу уроки учить",
  "старт запустить запуск старта начинать начать приступить",
  "научить обучить научу",
  "телеграм телега телеграмм тг tg telegram",
  "ии ai нейросеть нейросети нейронка gpt интеллект интеллекта",
  "javascript js джаваскрипт жаваскрипт",
  "документы документ документа файлы файл файла документах файлах",
  "создал создатель автор разработал написал придумал",
  "поддержка поддержкой поддержку саппорт",
  "ошибка ошибки ошибке неполадка неполадках неисправность сбой сбое баг баге поломка поломке проблема проблеме",
  "браузер браузере браузерах chrome хром хроме firefox safari",
  "источник источники источника первоисточник цитата цитаты цитату",
  "технологии технологиях технологиями стек стеке",
  "мнение думаешь считаешь думаете скажешь взгляд позиция",
  "спор поспорь возрази дискуссия поспорим",
]) {
  const values = group.split(" ");
  for (const word of values) aliases.set(word, values[0]);
}

const stop = new Set(("а и или я ты он мы вы его она ее с у в во по за об о для на из от до под про " +
  "как чем зачем почему что чей кто где какой какая какие сколько когда это есть ли мне меня тебе тебя мой " +
  "моя твой твоя можно будет бы то бот бота мило вас пожалуйста расскажи подскажи дай привет найди найти посмотреть куда здравствуй " +
  "добрый день утро вечер покажи хочешь хочу узнать еще давай ну так свое твое").split(" "));

export function canonical(word) {
  return aliases.get(word) ?? word.replace(/^([а-я]{5,}?)(иями|ами|ях|ов|ах|ая|ой|ом|ые|ый|ую|ия|а|у|е|ы|и|я)$/u, "$1");
}

// Recognise common paraphrases that have no single useful keyword.
const intents = [
  ["цена", /во что .*встанет|нужна ли подписка|за деньги|сколько с меня|без оплаты/],
  ["история", /где (мы )?остановились|о чем мы (говорили|общались)|вернуться к (беседе|диалогу)/],
  ["ветка", /(?:создать|новая|новую|открыть) ветк|ветк[иау] (?:чата|диалога)|изменить (?:старый )?вопрос|продолжить с (?:ответа|сообщения)/],
  ["релиз", /истори[яю] версий|(?:прошлые|старые) версии|верси[яиюй] (?:мило|бота|проекта)|что нового в мило/],
  ["умеешь", /чем (ты )?(полезен|поможешь)|что (с тобой|здесь) (можно )?делать/],
  ["научить", /(?:добавить|сохранить|исправить|изменить|дать) (?:свой |собственный |правильный )?ответ|(?:обучить|научить|объяснить) (?:бота|боту|мило|тебе) .*(?:отвечать|ответ)/],
  ["поддержка", /(?:сообщить|написать|нашел|нашла|нашли|чинить|пожаловаться).*?(?:ошиб|неполад|полом|сбо|проблем|баг)|не работает сайт/],
  ["старт", /с чего (мне )?(лучше )?начинать|что делать в первую очередь/],
  ["технологии", /на чем (ты )?(написан|работаешь)|из чего (ты )?состоишь/],
];

function terms(input) {
  return [...new Set(normalize(input).split(" ").filter((w) => w && !stop.has(w)).map(canonical))];
}

// A price word alone doesn't mean the user is asking about Milo.
const pricing = new Set(terms("нужна нужно нужен требуется здесь сейчас использование пользоваться пользование сервис приложение " +
  "столько вообще деньги без встанет тариф модель платная версия бесплатно каждый месяц"));

// One insertion, deletion, substitution or adjacent transposition.
function similar(a, b) {
  if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1 || /\d/.test(a + b)) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length !== b.length) {
    return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
  }
  return a.slice(i + 1) === b.slice(i + 1) ||
    (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
}

const vocabulary = new WeakMap();
function index(part) {
  if (!vocabulary.has(part)) vocabulary.set(part, terms(part.text));
  return vocabulary.get(part);
}

export function search(question, library, opinion = false) {
  const query = terms(question).filter((t) => t !== "мнение" && t !== "спор").slice(0, 20);
  const normalized = normalize(question);
  const hits = [];
  const phrases = intents.filter(([, pattern]) => pattern.test(normalized)).map(([intent]) => intent);
  for (const intent of phrases) if (!query.includes(intent)) query.push(intent);
  function match(entry, words, boost, exact = false) {
    let score = exact ? 100 : 0;
    const matched = [];
    for (const term of query) {
      const weight = words.includes(term) ? 1 : words.some((word) => similar(term, word)) ? 0.72 : 0;
      if (weight) {
        score += weight;
        matched.push(term);
      }
    }
    if (score) {
      // Prefer a concrete topic over an introductory verb, e.g. «Можешь запомнить…».
      const generic = matched.length === 1 && query.length > 1 && ["умеешь", "старт"].includes(matched[0]);
      const phrase = matched.some((term) => phrases.includes(term));
      const priority = phrase ? 0.25 : generic ? -0.2 : 0;
      hits.push({ ...entry, matched, score: score + boost + priority, exact, phrase, coverage: matched.length / (query.length || 1) });
    }
  }
  if (opinion) {
    for (const item of library.opinions) {
      match({ ...item, source: `Мнение · ${item.topic}` }, terms([item.topic, ...item.keywords].join(" ")), 0.32);
    }
  }
  for (const item of library.faq) {
    match({ ...item, source: `faq.json / ${item.topic}` }, terms([item.topic, ...item.keywords].join(" ")), 0);
  }
  for (const item of library.knowledge) {
    match({ ...item, topic: item.title, answer: item.content, source: `knowledge.json / ${item.title}` },
      terms([item.title, ...item.keywords].join(" ")), 0);
  }
  for (const fact of library.facts) {
    const keys = [fact.question, ...fact.keywords];
    match({ topic: fact.question, source: "База знаний · " + fact.question, answer: fact.answer, personal: true },
      terms(keys.join(" ")), 0.4, keys.some((k) => normalize(k) === normalized));
  }
  for (const file of library.documents) {
    for (const [i, part] of file.parts.entries()) {
      const ref = part.page ? `стр. ${part.page}` : `фрагмент ${i + 1}`;
      match({
        topic: file.title, source: `${file.title} · ${ref}`,
        answer: part.text, excerpt: true, personal: true, citation: { fileId: file.id, index: i },
      }, index(part), 0.14, i === 0 && normalized === normalize(file.title));
    }
  }
  return hits.sort((a, b) => b.score - a.score);
}

export function citations(hits) {
  const files = hits.filter((hit) => hit.citation);
  return files.map((hit) => {
    const duplicates = files.filter((other) => other.source === hit.source);
    const suffix = duplicates.length > 1 ? " · №" + (duplicates.indexOf(hit) + 1) : "";
    return { ...hit.citation, label: hit.source + suffix };
  });
}

function excerpt(hit, subject) {
  return {
    text: hit.answer, excerpt: true, personal: true, source: hit.source, subject,
    matched: hit.matched, confidence: hit.exact ? "Название файла" : "Фрагмент документа",
    citations: citations([hit]),
  };
}

const followup = /^(?:(?:а )?(?:еще|дальше|продолжай|расскажи подробнее|подробнее|как|как именно|и что дальше|что еще|почему|объясни|поясни|давай подробнее|можешь пояснить|объясни еще раз|не понял|не поняла|как это сделать|расскажи об этом|расскажи о нем|об этом|что это значит)|tell me more|can you explain|explain more|what do you mean|i don t get it|go on|continue|and then|why|more)$/;
const unknown = {
  text: "Пока не знаю точного ответа в локальной базе. Уточни вопрос, добавь материал или нажми «Научить», чтобы сохранить правильный ответ.",
  source: "Локальный поиск", confidence: "Нет совпадений", unknown: true,
};

export function localReply(question, library, history = [], debate = false) {
  const normalized = normalize(question);
  const prior = history.findLast((m) => m.sender === "bot");
  const continuation = prior?.subject && followup.test(normalized) &&
    (!library.fileId || prior.citations?.[0]?.fileId === library.fileId);
  const subject = continuation ? prior.subject : question;
  const tokens = terms(subject);
  const argue = debate || tokens.includes("спор") || normalized.includes("не согласен");
  const opinion = argue || tokens.includes("мнение") || /как лучше|что выбрать/.test(normalized);
  const hits = search(subject, library, opinion);
  const best = hits[0];
  if (continuation && prior.excerpt && prior.citations?.length) {
    const { fileId, index } = prior.citations[0];
    const related = hits.filter((hit) => hit.citation?.fileId === fileId);
    const position = related.findIndex((hit) => hit.citation.index === index);
    if (position >= 0 && related[position + 1]) return excerpt(related[position + 1], subject);
    return { text: "Других совпадений по этому вопросу в файле нет. Попробуй другую формулировку.", source: "Поиск по файлу" };
  }
  if (library.fileId) {
    return best ? excerpt(best, subject) : {
      text: "В выбранном файле не нашёл ответа. Попробуй другие слова или сними ограничение по файлу.",
      source: "Поиск по файлу",
    };
  }
  if (!best?.exact) {
    const clarification = clarificationFollowup(question, prior);
    if (clarification?.topic) return localReply(clarification.topic, library, [], debate);
    if (clarification) return clarification;
    // Do not steal a genuine follow-up from the prior known topic. For a small
    // talk turn there is no subject and the conversation layer handles it.
    if (!continuation) {
      const social = dialogueReply(question, history);
      if (social) return social;
    }
    if (normalized === "api" || normalized === "как подключить api") {
      return { text: "Какой API тебя интересует?", choices: ["Telegram API", "API для ИИ"], source: "Уточнение" };
    }
  }
  if (!best) {
    if (opinion) return { text: "Что обсудим?", choices: ["Мнение про JavaScript", "Мнение про обучение", "Мнение про ИИ"], source: "Уточнение" };
    return /[a-z]/i.test(question) && !/[а-яё]/i.test(question) ? { ...unknown, text: "I don’t have a reliable local answer for that yet. Try specifying the topic, adding a source, or saving a correct answer using Teach." } : { ...unknown };
  }
  if (best.excerpt) {
    const files = new Map();
    for (const hit of hits) {
      if (hit.score !== best.score) break;
      if (hit.citation && !files.has(hit.citation.fileId)) files.set(hit.citation.fileId, hit);
    }
    if (files.size > 1) {
      const options = [...files.values()].slice(0, 5);
      return {
        text: "Нашёл совпадения в нескольких файлах. Открой нужный фрагмент.",
        source: "Поиск по документам", matched: [...new Set(options.flatMap((hit) => hit.matched))],
        personal: true, citations: citations(options),
      };
    }
    return excerpt(best, subject);
  }
  const tied = hits.filter((h) => h.score === best.score && h.topic !== best.topic);
  if (!best.exact && tied.length) {
    const choices = [...new Set([best, ...tied].map((h) => h.topic))].slice(0, 3);
    return { text: "Нашёл несколько подходящих тем. Какая тебе нужна?", choices, source: "Уточнение" };
  }
  if (best.source === "faq.json / цена" && tokens.some((t) => !best.matched.includes(t) && !pricing.has(t))) {
    return { text: "Я знаю стоимость самого Мило. Тебя интересует она?", choices: ["Цена Мило"], source: "Уточнение" };
  }
  if (!best.exact && !best.personal && !best.phrase && best.coverage < 1 / 3 && !opinion) {
    return { text: "Не уверен, что правильно понял вопрос. Ты об этом?", choices: [best.topic], source: "Уточнение", unknown: true };
  }
  let text = best.answer;
  if (continuation) {
    text = best.detail || `По теме «${best.topic}» у меня пока только один ответ. Что именно хочешь уточнить?`;
  }
  if (argue) {
    text += "\n\n**Другой взгляд.** " + (best.counter || "Какой пример мог бы опровергнуть этот вывод? Давай проверим его вместе.");
  }
  return {
    text, source: best.source, subject, matched: best.matched, personal: best.personal,
    confidence: best.exact ? "Точное совпадение" : best.score >= 1.7 ? "Высокая" : "Частичное совпадение",
  };
}
