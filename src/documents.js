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

async function extractPdf(file, progress) {
  const pdf = await import("pdfjs-dist");
  pdf.GlobalWorkerOptions.workerSrc = new URL("pdf-worker.mjs", document.baseURI).href;
  const task = pdf.getDocument({
    data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false, useWasm: false,
  });
  task.onPassword = () => task.destroy();
  const pages = [];
  let reader;
  try {
    const source = await task.promise;
    if (source.numPages > 500) throw new Error("Слишком много страниц. Максимум 500.");
    let length = 0;
    for (let i = 1; i <= source.numPages; i++) {
      const page = await source.getPage(i);
      const { items } = await page.getTextContent();
      let content = items.map((item) => item.str || "").join(" ").trim();
      const scan = !content;
      if (scan) {
        progress("Распознаю скан · " + i + " из " + source.numPages);
        reader ??= await (await import("./ocr.js")).createReader();
        content = await reader.read(page);
      }
      length += content.length;
      if (length > maxChars) throw new Error("Слишком много текста в PDF.");
      pages.push({ text: content, number: i, scan });
      page.cleanup();
    }
  } finally {
    await reader?.close();
    await task.destroy();
  }
  if (reader) {
    const { previewScans } = await import("./ocr.js");
    if (!await previewScans(file.name, pages)) return null;
  }
  return pages.flatMap((page) => chunks(page.text, page.number));
}

export async function readDocument(file, progress = () => {}) {
  if (!/\.(txt|md|pdf)$/i.test(file.name)) throw new Error("Подойдут файлы TXT, MD или PDF.");
  if (file.size > 12 * 1024 * 1024) throw new Error("Размер файла превышает 12 МБ.");
  const parts = /\.pdf$/i.test(file.name) ? await extractPdf(file, progress) : chunks(await file.text());
  if (!parts) return null;
  if (!parts.length) throw new Error("Не найден текст. Проверь содержимое файла.");
  return { id: crypto.randomUUID(), title: file.name, parts };
}
