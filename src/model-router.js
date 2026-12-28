const remoteProviders = new Set(["openai", "gemini", "ollama"]);

// A small denylist, not a secret scanner or a guarantee. Never send text merely
// because it passed this heuristic; the selected model and auto opt-in must agree.
export function containsSecretLike(value) {
  if (typeof value !== "string") return false;
  return /-----BEGIN [^-\r\n]*PRIVATE KEY-----|\bBearer\s+[A-Za-z0-9._~+\/=-]{8,}|(?:api[_ -]?key|password|passphrase|access[_ -]?token|refresh[_ -]?token|client[_ -]?secret|secret|пароль|токен|секретный ключ)\s*[:=]\s*["']?\S{4,}|\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{15,}|AKIA[A-Z0-9]{16})\b|\bhttps?:\/\/[^\s/:@]+:[^\s/@]+@/iu.test(value);
}

function privateIntent(question) {
  const value = typeof question === "string" ? question.trim().replace(/ё/gi, "е") : "";
  return /^запомни(?:[,:\s]|$)|(?:^|\s)(?:обо мне|про меня)(?=$|[\s.,!?])|^(?:что|какие|какой|какая|где)\s+(?:ты\s+)?(?:помнишь|записал|запомнил)[\s.,!?]*$|(?:^|\s)(?:мо[ийеяю]|мо[еи][хм]|моего|моему|моей|наши[хм]?|наш[аеую]?)\s+(?:личн[а-яе]*\s+)?(?:заметк[а-яе]*|сохраненн[а-яе]*\s+данн[а-яе]*|памят[а-яе]*|документ[а-яе]*|файл[а-яе]*|парол[а-яе]*|личн[а-яе]*\s+данн[а-яе]*)(?=$|[\s.,!?])|\b(?:my|our)\s+(?:personal\s+)?(?:notes|saved data|memory|documents|files)\b|\b(?:remember|know|saved)\s+about me\b/iu.test(value);
}

function privateEvidence(local) {
  return !!(local?.personal || local?.excerpt || local?.citations?.length ||
    /^(?:Память|Мои заметки|База знаний ·|Поиск по файл|Поиск по документ)/u.test(local?.source ?? ""));
}

export function chooseModel({
  settings = {}, available = {}, question = "", local, fileId,
  explicitSnippet = false, usage,
} = {}) {
  const selected = remoteProviders.has(settings.provider) ? settings.provider : "local";
  const result = (provider, reason) => ({ provider, reason });
  if (fileId) return result("local", "file-only");
  if (typeof question === "string" && /^\s*\//u.test(question)) return result("local", "local-command");
  if (selected === "local") return result("local", "local-selected");

  // A reviewed excerpt is an explicit, one-message scope. The caller must omit
  // all context/history and still refuse secret-like input (including retries).
  if (explicitSnippet && containsSecretLike(question)) return result("local", "sensitive");

  // Preserve explicit/manual model selection in older saved profiles and tests.
  // Auto mode has its own consent and never picks a different remote provider.
  if (settings.autoRoute !== true) return result(selected, "manual");

  if (containsSecretLike(question)) return result("local", "sensitive");
  if (!explicitSnippet) {
    if (privateEvidence(local) || privateIntent(question)) return result("local", "privacy");
    // A successful local lookup costs nothing. Ambiguous or unknown topics may
    // use the single selected model even when memory sharing is turned off.
    if (!local?.unknown && !local?.choices?.length && typeof local?.text === "string" && local.text.trim()) {
      return result("local", "local-match");
    }
  }

  if (!Object.hasOwn(available ?? {}, selected) || !available[selected]) return result("local", "unavailable");
  if (selected !== "ollama") {
    if (usage?.allowed === false) return result("local", "permission");
    if (typeof usage?.remaining === "number" && usage.remaining <= 0) return result("local", "limit");
  }
  return result(selected, explicitSnippet ? "approved-excerpt" : "model-needed");
}
