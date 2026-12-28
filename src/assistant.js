import { citations, localReply, normalize, search } from "./search.js";
import { classifyDialogue } from "./local-dialogue.js";
import { runPlugin, runSmartPlugin } from "./plugins.js";
import { memoryReply, splitProviderHistory, relevantMemoryText, isSensitiveMemoryText, recentProviderHistory } from "./intelligence-memory.js";
import { analyzeDocuments, hybridDocumentFallback } from "./intelligence-documents.js";
import { researchReply } from "./intelligence-research.js";
import { chooseModel } from "./model-router.js";

export const providers = { local: "Локальный", openai: "OpenAI", gemini: "Gemini", ollama: "Ollama" };
export const personas = [
  { id: "friendly", name: "Дружелюбный", intro: "", instruction: "Общайся тепло и просто, на ты." },
  { id: "expert", name: "Эксперт", intro: "Разберём по сути.", instruction: "Давай технически точные ответы с примерами." },
  { id: "strict", name: "Строгий", intro: "Коротко.", instruction: "Пиши кратко и прямо, без вступлений и эмодзи." },
  { id: "funny", name: "С юмором", intro: "Подключаю нейроны и щепотку юмора!", instruction: "Отвечай с лёгким юмором и уместными аналогиями." },
];

export function character(state) {
  return [...personas, ...state.personas].find((p) => p.id === state.settings.persona) || personas[0];
}

export function profile({ settings, notes }) {
  return [
    settings.name && "Имя — " + settings.name,
    settings.interests && "Интересы — " + settings.interests,
    settings.preferences && "Предпочтения — " + settings.preferences,
    ...notes.map((n) => n.text),
  ].filter(Boolean).join("\n");
}

export function noteRequest(question) {
  const match = question.match(/^запомни(?:[,:]\s*|\s+)(?:что\s+)?([\s\S]+)$/i);
  if (match?.[1].trim()) return match[1].trim();
  return null;
}

// Only offer a correction after a missed question. Saving still requires a click.
export function correction(text, messages) {
  const prior = messages?.at(-1);
  const question = messages?.at(-2);
  if (!prior?.unknown || question?.sender !== "user" || /[?？]$/.test(text)) return null;
  const explicit = text.match(/^(?:правильный )?ответ\s*[:—-]\s*(.+)$/is);
  if (explicit) return { question: question.text, answer: explicit[1] };
  if (classifyDialogue(text, messages)) return null;
  const words = new Set(normalize(text).split(" "));
  const shared = normalize(question.text).split(" ").some((word) =>
    word.length > 4 && words.has(word));
  if (shared && !/^(а |как |что |кто |где |почему |расскажи |покажи |запомни |\/)/i.test(text)) {
    return { question: question.text, answer: text };
  }
  return null;
}

function recall(question, state) {
  if (/^(что (ты )?((знаешь|помнишь) (обо мне|про меня)|(обо мне|про меня) (помнишь|знаешь))|как меня зовут|мои интересы|мои предпочтения|что я люблю|что ты запомнил)$/.test(normalize(question))) {
    return {
      source: "Память",
      text: profile(state) || "Здесь пока пусто. Открой «Память» или напиши «Запомни, что я учу испанский».",
      personal: true,
    };
  }
}

async function byMeaning(local, question, request, signal) {
  try {
    const response = await request("api/search", {
      method: "POST", headers: { "Content-Type": "application/json" }, signal,
      body: JSON.stringify({ question }),
    });
    if (response.ok) {
      const { hits } = await response.json();
      const [best, second] = hits;
      // Similarity scores are not probabilities. Only suggest a clear lead.
      if (best?.score >= 0.83 && best.score - (second?.score || 0) >= 0.01) {
        return {
          text: best.text, source: best.source, excerpt: best.excerpt, personal: best.personal,
          semantic: true, citations: citations([best]), confidence: "Похожая тема · E5", subject: best.topic,
        };
      }
      const options = hits.filter((hit) => hit.score >= 0.81).slice(0, 3);
      const choices = [...new Set(options.filter((hit) => !hit.citation).map((hit) => hit.topic))].slice(0, 2);
      return options.length ? {
        text: "Возможно, подойдёт один из этих вариантов?", source: "Поиск по смыслу · E5",
        choices, citations: citations(options), personal: options.some((hit) => hit.personal),
      } : local;
    }
  } catch (error) {
    if (signal?.aborted) throw error;
  }
  return { ...local, semanticUnavailable: true };
}

export async function respond({ state, base, question, history = [], signal, fileId, explicitSnippet = false, request = fetch, available, usage, research = {} }) {
  const { facts, documents } = state;
  if (fileId) {
    const file = documents.find((doc) => doc.id === fileId);
    if (!file) return { text: "Файл больше не доступен.", source: "Поиск по файлу" };
    const library = { fileId, documents: [file], facts: [], faq: [], opinions: [], knowledge: [] };
    return analyzeDocuments(question, [file], { fileId }) || localReply(question, library, history);
  }
  const settings = { ...state.settings };
  if (explicitSnippet) { settings.share = false; settings.semantic = false; }
  if (!explicitSnippet) {
    // Network commands require an explicit command, capability and the user's own toggle.
    const researched = await researchReply(question, { enabled: settings.research === true,
      disabled: settings.disabled, capabilities: research, request, signal });
    if (researched) return { ...researched, personal: true };
    const documentsAnswer = analyzeDocuments(question, documents);
    if (documentsAnswer) return documentsAnswer;
    const immediate = recall(question, state) || memoryReply(question, state)
      || runPlugin(question, settings.disabled) || runSmartPlugin(question, settings.disabled);
    if (immediate) return immediate;
  }
  const persona = character(state);
  const library = { ...base, facts, documents };
  let local = localReply(question, library, history, settings.debate);
  const selectedProvider = settings.provider;
  if (!explicitSnippet && settings.semantic && local.unknown && !local.choices && (selectedProvider === "local" || settings.share)) {
    local = await byMeaning(local, question, request, signal);
  }
  if (!explicitSnippet && local.unknown && !local.choices && (selectedProvider === "local" || settings.autoRoute)) {
    local = hybridDocumentFallback(question, documents) || local;
  }
  const route = chooseModel({ settings, available, usage, question, local, explicitSnippet });
  const provider = route.provider;
  if (provider !== "local") {
    // Uploaded document fragments are never attached automatically. A user can still
    // explicitly submit a reviewed excerpt from the library as their own message.
    const sources = (!settings.share ? [] : local.semantic && !local.personal && !local.citations?.length ?
      [{ source: local.source, answer: local.text }] : search(local.subject || question, { ...library, documents: [] }).slice(0, 3))
      .filter(s => !isSensitiveMemoryText((s.source || "") + "\n" + (s.answer || "")));
    const safeProfile = profile({ settings: Object.fromEntries(Object.entries(settings)
      .filter(([k,v]) => !["name","interests","preferences"].includes(k) || !isSensitiveMemoryText(v))),
      notes: settings.autoRoute || settings.longContext ? [] : state.notes.filter(n => !isSensitiveMemoryText(n.text)) });
    const selective = settings.share && (settings.autoRoute || settings.longContext) ? relevantMemoryText(state.notes, question) : "";
    const baseContext = settings.share ? [[safeProfile, selective].filter(Boolean).join("\n").slice(0, 1200), ...sources.map((s) => `${s.source.slice(0, 120)}\n${s.answer.slice(0, 950)}`)].join("\n") : "";
    const long = !explicitSnippet && settings.longContext === true
      ? splitProviderHistory(history, provider, question, { longContext: true }) : null;
    const context = [baseContext.slice(0, long?.olderContext ? Math.max(0, 4498 - long.olderContext.length) : 4500), long?.olderContext].filter(Boolean).join("\n\n").slice(0,4500);
    try {
      const response = await request("api/chat", {
        method: "POST", headers: { "Content-Type": "application/json" }, signal,
        body: JSON.stringify({
          provider, message: question, debate: settings.debate, verify: settings.verifyAnswers !== false, persona: persona.instruction, context,
          history: explicitSnippet ? [] : (long?.history || recentProviderHistory(history, provider)),
        }),
      });
      if (response.status === 429) local.limitReached = true;
      if (response.ok) {
        const data = await response.json();
        if (data.answer) {
          return {
            text: data.answer, source: `${providers[provider]} · ${data.model}`, providerUsed: provider, routeReason: route.reason, usage: data.usage, tokenUsage: data.tokenUsage, longContextCount: long?.olderCount || 0,
            references: sources.map((s) => s.source), personal: settings.share,
            citations: citations(sources),
          };
        }
      }
    } catch (error) {
      if (signal?.aborted) throw error;
    }
    local.fallback = providers[provider];
  }
  if (explicitSnippet) return { text: "Не удалось получить ответ от выбранной модели. Фрагмент не будет повторно отправлен автоматически. Открой его заново для повторной отправки.", source: "Проверенный фрагмент", personal: true, fallback: local.fallback, routeReason: route.reason };
  if (!local.dialogueIntent && !local.unknown && !local.excerpt && !local.choices && !local.personal) {
    const prefix = persona.id === "friendly" ? settings.name && `${settings.name},` : persona.intro;
    if (prefix) local.text = persona.id === "friendly" ? `${prefix} ${local.text[0].toLowerCase()}${local.text.slice(1)}` : `${prefix} ${local.text}`;
    if (persona.id === "strict") local.text = local.text.split("\n\n")[0];
  }
  return { ...local, routeReason: route.reason };
}
