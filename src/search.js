export function normalize(value) {
  return value.toLowerCase().replace(/ё/g, "е").match(/[\p{L}\d]+/gu)?.join(" ") || "";
}

const aliases = new Map();
for (const group of [
  "цена цены цену цене ценник стоимость стоит стоить стоят почем расценки платить заплатить платный бесплатный обойдется обойдутся дорогой прайс",
  "умеешь умеет умеете возможности способен можешь функционал",
  "история историю истории переписку переписка диалоги сообщения чаты чат беседы разговоры разговоров переписки диалогов",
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
  "технологии технологиях технологиями стек стеке",
  "мнение думаешь считаешь думаете скажешь взгляд позиция",
  "спор поспорь возрази дискуссия поспорим",
]) {
  const values = group.split(" ");
  for (const word of values) aliases.set(word, values[0]);
}

const stop = new Set(("а и или я ты он мы вы его она ее с у в во по за об о для на из от до под про " +
  "как чем зачем почему что чей кто где какой какая какие сколько когда это есть ли мне меня тебе тебя мой " +
  "моя твой твоя можно будет бы то бот бота мило пожалуйста расскажи подскажи дай привет найди найти посмотреть здравствуй " +
  "добрый день утро вечер покажи хочешь хочу узнать еще давай ну так свое твое").split(" "));

function canonical(word) {
  return aliases.get(word) ?? word.replace(/^([а-я]{5,}?)(иями|ами|ях|ов|ах|ая|ой|ом|ые|ый|ую|ия|а|у|е|ы|и|я)$/u, "$1");
}

// Recognise common paraphrases that have no single useful keyword.
const intents = [
  ["цена", /во что .*встанет|нужна ли подписка|за деньги|сколько с меня|без оплаты/],
  ["история", /где (мы )?остановились|о чем мы (говорили|общались)|вернуться к (беседе|диалогу)/],
  ["умеешь", /чем (ты )?(полезен|поможешь)|что (с тобой|здесь) (можно )?делать/],
  ["старт", /с чего (мне )?(лучше )?начинать|что делать в первую очередь/],
  ["технологии", /на чем (ты )?(написан|работаешь)|из чего (ты )?состоишь/],
];

function terms(input) {
  return [...new Set(normalize(input).split(" ").filter((w) => w && !stop.has(w)).map(canonical))];
}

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
  for (const [intent, pattern] of intents) {
    if (pattern.test(normalized) && !query.includes(intent)) query.push(intent);
  }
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
    if (score) hits.push({ ...entry, matched, score: score + boost, exact, coverage: matched.length / (query.length || 1) });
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
        answer: part.text, excerpt: true, personal: true,
      }, index(part), 0.14, i === 0 && normalized === normalize(file.title));
    }
  }
  return hits.sort((a, b) => b.score - a.score);
}

const followup = /^(а )?(еще|дальше|продолжай|расскажи подробнее|подробнее|как|как именно|и что дальше|что еще|почему|объясни|поясни|давай подробнее|как это сделать|расскажи об этом|расскажи о нем|об этом|что это значит)$/;
const hello = /^(привет|приветик|здравствуй|здравствуйте|добрый день|доброе утро|добрый вечер|hello|hi)$/;
const bye = /^(пока|до свидания|выход|стоп|до встречи|спасибо пока)$/;
const unknown = {
  text: "Пока не знаю ответа. Уточни вопрос или научи меня. Нажми «Научить» и напиши правильный ответ.",
  source: "Локальный поиск", confidence: "Нет совпадений", unknown: true,
};

export function localReply(question, library, history = [], debate = false) {
  const normalized = normalize(question);
  const prior = history.findLast((m) => m.sender === "bot");
  const continuation = prior?.subject && followup.test(normalized);
  const subject = continuation ? prior.subject : question;
  const tokens = terms(subject);
  const argue = debate || tokens.includes("спор") || normalized.includes("не согласен");
  const opinion = argue || tokens.includes("мнение") || /как лучше|что выбрать/.test(normalized);
  const hits = search(subject, library, opinion);
  const best = hits[0];
  const local = { source: "Диалог", confidence: "Точное совпадение" };
  if (!best?.exact) {
    if (hello.test(normalized)) return { ...local, text: "Привет! Чем займёмся сегодня?" };
    if (bye.test(normalized)) return { ...local, text: "До встречи! Диалог останется в истории." };
    if (/^(спасибо|благодарю|спасибо большое)$/.test(normalized)) return { ...local, text: "Всегда пожалуйста!" };
    if (normalized === "api" || normalized === "как подключить api") {
      return { text: "Какой API тебя интересует?", choices: ["Telegram API", "API для ИИ"], source: "Уточнение" };
    }
  }
  if (!best) {
    if (opinion) return { text: "Что обсудим?", choices: ["Мнение про JavaScript", "Мнение про обучение", "Мнение про ИИ"], source: "Уточнение" };
    return { ...unknown };
  }
  const tied = hits.filter((h) => h.score === best.score && h.topic !== best.topic);
  if (!best.exact && tied.length) {
    const choices = [...new Set([best, ...tied].map((h) => h.topic))].slice(0, 3);
    return { text: "Нашёл несколько подходящих тем. Какая тебе нужна?", choices, source: "Уточнение" };
  }
  if (!best.exact && !best.personal && best.coverage < 1 / 3 && !opinion) {
    return { text: "Не уверен, что правильно понял вопрос. Ты об этом?", choices: [best.topic], source: "Уточнение", unknown: true };
  }
  let text = best.answer;
  let source = best.source;
  if (continuation) {
    const next = hits.find((h) => h.topic === best.topic && h.source !== prior.source && h.excerpt);
    if (best.detail) text = best.detail;
    else if (next) {
      text = next.answer;
      source = next.source;
    } else {
      text = `По теме «${best.topic}» у меня пока только один ответ. Что именно хочешь уточнить?`;
    }
  }
  if (argue && !best.excerpt) {
    text += "\n\n**Другой взгляд.** " + (best.counter || "Какой пример мог бы опровергнуть этот вывод? Давай проверим его вместе.");
  }
  return {
    text, source, subject, matched: best.matched, excerpt: best.excerpt, personal: best.personal,
    confidence: best.exact ? "Точное совпадение" : best.score >= 1.7 ? "Высокая" : "Частичное совпадение",
  };
}
