export function chunks(text, page = null) {
  const clean = text.replace(/\r/g, "").trim();
  const result = [];
  let start = 0;
  while (start < clean.length) {
    let end = Math.min(start + 900, clean.length);
    if (end < clean.length) {
      const split = clean.lastIndexOf(" ", end);
      if (split > start + 650) end = split;
    }
    result.push({ text: clean.slice(start, end).trim(), page });
    if (end === clean.length) break;
    start = end - 120;
  }
  return result;
}

export const maxChars = 1_500_000;
export const docSize = (doc) => doc.parts.reduce((n, p) => n + p.text.length, 0);

async function extractPdf(file) {
  const pdf = await import("pdfjs-dist");
  pdf.GlobalWorkerOptions.workerSrc = new URL("pdf-worker.mjs", document.baseURI).href;
  const task = pdf.getDocument({
    data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false, useWasm: false,
  });
  task.onPassword = () => task.destroy();
  const parts = [];
  try {
    const source = await task.promise;
    if (source.numPages > 500) throw new Error("Слишком много страниц. Максимум 500.");
    let length = 0;
    for (let i = 1; i <= source.numPages; i++) {
      const page = await source.getPage(i);
      const { items } = await page.getTextContent();
      const content = items.map((item) => item.str || "").join(" ");
      length += content.length;
      if (length > maxChars) throw new Error("Слишком много текста в PDF.");
      parts.push(...chunks(content, i));
      page.cleanup();
    }
  } finally {
    await task.destroy();
  }
  return parts;
}

export async function readDocument(file) {
  if (!/\.(txt|md|pdf)$/i.test(file.name)) throw new Error("Подойдут файлы TXT, MD или PDF.");
  if (file.size > 12 * 1024 * 1024) throw new Error("Размер файла превышает 12 МБ.");
  const parts = /\.pdf$/i.test(file.name) ? await extractPdf(file) : chunks(await file.text());
  if (!parts.length) throw new Error("Не найден текст. Для сканов сначала нужно распознавание.");
  return { id: crypto.randomUUID(), title: file.name, parts };
}
