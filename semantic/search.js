import { createEmbedder } from "dsh-plugin-discover-model";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const read = (file) => JSON.parse(readFileSync(new URL("../" + file, import.meta.url)));
const topics = [
  ...read("faq.json").faq.map((f) => ({
    topic: f.topic, source: `faq.json / ${f.topic}`, text: f.answer, keys: f.keywords,
  })),
  ...read("knowledge.json").map((k) => ({
    topic: k.title, source: `knowledge.json / ${k.title}`, text: k.content, keys: k.keywords,
  })),
];

function* passages(state) {
  yield* topics;
  for (const f of state?.facts ?? []) {
    yield { topic: f.question, text: f.answer, keys: f.keywords, source: "База знаний · " + f.question, personal: true };
  }
  for (const d of state?.documents ?? []) {
    for (const [i, part] of d.parts.entries()) {
      const ref = part.page ? "стр. " + part.page : "фрагмент " + (i + 1);
      yield { topic: d.title, source: d.title + " · " + ref, text: part.text, personal: true, excerpt: true, citation: { fileId: d.id, index: i } };
    }
  }
}

export async function createSearch() {
  const model = await createEmbedder({ sessionOptions: { intraOpNumThreads: 2, interOpNumThreads: 1 } });
  // Cache only vectors by content digest. Candidate text always comes from the current workspace.
  const vectors = new Map();
  async function vector(passage) {
    const key = createHash("sha256").update(passage).digest("hex");
    if (vectors.has(key)) return vectors.get(key);
    const result = await model.embedPassage(passage);
    if (vectors.size >= 4096) vectors.delete(vectors.keys().next().value);
    vectors.set(key, result);
    return result;
  }

  return {
    async rank(question, state, signal) {
      const query = await model.embedQuery(question);
      const hits = [];
      for (const { keys, ...entry } of passages(state)) {
        signal?.throwIfAborted();
        const words = [entry.topic, keys?.join(", "), entry.text].filter(Boolean).join(". ");
        const embedding = await vector(words);
        const score = embedding.reduce((sum, v, i) => sum + v * query[i], 0);
        hits.push({ ...entry, score });
      }
      return hits.sort((a, b) => b.score - a.score).slice(0, 3);
    },
    close: () => model.dispose(),
  };
}
