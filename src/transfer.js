import { el, btn, show, toast, closePanel } from "./ui.js";
import { archive, categories, planImport, unpack } from "./archive.js";
import { maxBytes } from "./state.js";

export function transferPanel(state, back, apply) {
  const input = el("input");
  input.type = "file";
  input.accept = ".zip";
  input.hidden = true;
  function download() {
    try {
      const a = el("a");
      a.download = "milo-" + new Date().toISOString().slice(0, 10) + ".zip";
      a.href = URL.createObjectURL(new Blob([archive(state)], { type: "application/zip" }));
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch (error) {
      toast(error.message);
    }
  }
  const main = () => show("Перенос данных", [
    el("p", "", "Сохрани профиль, диалоги, персонажей, заметки и базу знаний в одном ZIP-файле."),
    el("p", "hint", "Архив содержит личную переписку и текст документов без шифрования. Пароль аккаунта и ключи API в него не входят."),
    btn("Скачать архив", "Download", download, "primary"),
    input, btn("Открыть архив", "Upload", () => input.click(), "outline"),
  ], back);

  input.onchange = async () => {
    const file = input.files[0];
    input.value = "";
    if (!file) return;
    try {
      if (file.size > maxBytes + 65536) throw new Error("Слишком большой архив.");
      const incoming = unpack(new Uint8Array(await file.arrayBuffer()));
      const plan = planImport(state, incoming);
      const approved = new Set();
      const summary = Object.entries(categories).map(([key, title]) =>
        `${title} · ${plan.additions.filter((entry) => entry.key === key).length}`).join("\n");
      const replacements = plan.conflicts.map(({ title }, i) => {
        const checkbox = el("input");
        checkbox.type = "checkbox";
        checkbox.onchange = () => checkbox.checked ? approved.add(i) : approved.delete(i);
        return el("label", "toggle", checkbox, title);
      });
      show("Проверка архива", [
        el("h3", "", "Новые записи"), el("p", "hint", summary),
        el("small", "", `Совпадают и будут пропущены · ${plan.skipped.length}`),
        el("h3", "", `Конфликты · ${plan.conflicts.length}`),
        el("p", "", replacements.length ? "Отметь записи, которые хочешь заменить данными из архива. Остальные останутся как есть." :
          plan.applyProfile ? "Будет заполнен пустой профиль." : "Твои записи сохранятся."),
        ...replacements,
        btn("Подтвердить импорт", "Check", () => {
          try {
            const result = plan.merge(approved);
            closePanel();
            apply(result);
          } catch (error) { toast(error.message); }
        }, "primary"),
      ], main);
    } catch {
      toast("Не удалось прочитать архив Мило. Проверь формат, размер и версию.");
    }
  };
  main();
}
