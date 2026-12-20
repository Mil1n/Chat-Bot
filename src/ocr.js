import Tesseract from "tesseract.js";
import { btn, el, panel, show, closePanel } from "./ui.js";

export async function createReader() {
  const url = (name) => new URL(name, document.baseURI).href;
  const worker = await Tesseract.createWorker(["rus", "eng"], 1, {
    workerPath: url("ocr-worker.js"), corePath: url("ocr-core.js"),
    langPath: url("."), workerBlobURL: false, errorHandler: () => {},
  });
  return {
    async read(page) {
      const unit = page.getViewport({ scale: 1 });
      const scale = Math.min(3, 2500 / Math.max(unit.width, unit.height));
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      try {
        await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
        const { data } = await worker.recognize(canvas);
        return data.text.trim();
      } finally {
        canvas.width = canvas.height = 0;
      }
    },
    close: () => worker.terminate(),
  };
}

export function previewScans(filename, pages) {
  return new Promise((resolve) => {
    const scans = pages.filter((p) => p.scan);
    const select = el("select");
    for (const [i, page] of scans.entries()) select.add(new Option(`Страница ${page.number}`, i));
    const area = el("textarea");
    area.rows = 10;
    area.value = scans[0].text;
    area.placeholder = "Текст не найден. Можно добавить его вручную.";
    area.oninput = () => { scans[select.selectedIndex].text = area.value; };
    select.onchange = () => { area.value = scans[select.selectedIndex].text; };
    const close = () => { if (!panel.open) resolve(false); };
    panel.addEventListener("close", close, { once: true });
    show("Проверка сканов", [
      el("p", "", filename),
      el("p", "hint", `Распознано страниц · ${scans.length}. Проверь текст и исправь ошибки. Остальные страницы PDF сохранятся вместе со сканами.`),
      el("label", "", "Страница со сканом", select),
      el("label", "", "Распознанный текст", area),
      btn("Добавить в базу", "Check", () => { closePanel(); resolve(true); }, "primary"),
      btn("Отменить импорт", "X", closePanel),
    ]);
  });
}
