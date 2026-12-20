import { localReply, normalize, search } from "./search.js";
import { runPlugin } from "./plugins.js";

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

export async function respond({ state, base, question, history, signal, request = fetch }) {
  const { facts, documents } = state;
  const settings = { ...state.settings };
  const immediate = runPlugin(question, settings.disabled) || recall(question, state);
  if (immediate) return immediate;
  const persona = character(state);
  const library = { ...base, facts, documents };
  const local = localReply(question, library, history, settings.debate);
  const provider = settings.provider;
  if (provider !== "local") {
    const sources = settings.share ? search(local.subject || question, library).slice(0, 3) : [];
    const context = settings.share ? [profile(state).slice(0, 1200), ...sources.map((s) => `${s.source.slice(0, 120)}\n${s.answer.slice(0, 950)}`)].join("\n") : "";
    try {
      const response = await request("api/chat", {
        method: "POST", headers: { "Content-Type": "application/json" }, signal,
        body: JSON.stringify({
          provider, message: question, debate: settings.debate, persona: persona.instruction, context,
          history: history.filter((m) => m.provider === provider && (settings.share || !m.personal))
            .slice(-12).map(({ sender, text }) => ({ sender, text: text.slice(0, 3000) })),
        }),
      });
      if (response.ok) {
        const data = await response.json();
        if (data.answer) {
          return {
            text: data.answer, source: `${providers[provider]} · ${data.model}`,
            references: sources.map((s) => s.source), personal: settings.share,
          };
        }
      }
    } catch (error) {
      if (signal?.aborted) throw error;
    }
    local.fallback = providers[provider];
  }
  if (!local.unknown && !local.excerpt && !local.choices && !local.personal) {
    const prefix = persona.id === "friendly" ? settings.name && `${settings.name},` : persona.intro;
    if (prefix) local.text = persona.id === "friendly" ? `${prefix} ${local.text[0].toLowerCase()}${local.text.slice(1)}` : `${prefix} ${local.text}`;
    if (persona.id === "strict") local.text = local.text.split("\n\n")[0];
  }
  return local;
}
