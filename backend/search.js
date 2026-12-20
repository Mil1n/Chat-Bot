import { existsSync } from "node:fs";
import { ApiError } from "./providers.js";

export function semanticSearch(env) {
  const available = env.MILO_SEARCH !== "off" &&
    existsSync(new URL("../semantic/node_modules/dsh-plugin-discover-model/model_quantized.onnx", import.meta.url));
  let engine;
  let running = 0;
  return {
    available,
    async run(question, state, signal) {
      if (!available) throw new ApiError(503, "Модель поиска не установлена.");
      if (typeof question !== "string" || !question.trim() || question.length > 6000) throw new ApiError(400, "Проверь вопрос.");
      if (running >= 2) throw new ApiError(429, "Поиск занят.");
      running++;
      try {
        engine ??= import("../semantic/search.js").then(({ createSearch }) => createSearch());
        return await (await engine).rank(question, state, signal);
      } finally {
        running--;
      }
    },
    close() { engine?.then((model) => model.close()).catch(() => {}); },
  };
}
