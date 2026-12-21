import { $, el, show, toast } from "./ui.js";

export function login() {
  const panel = $("#panel");
  const name = el("input");
  name.autocomplete = "username";
  name.required = true;
  name.autofocus = true;
  const password = el("input");
  password.type = "password";
  password.required = true;
  password.autocomplete = "current-password";
  const submit = el("button", "primary", "Войти");
  const error = el("p", "danger");
  error.setAttribute("role", "alert");
  const form = el("form", "", el("label", "", "Логин", name), el("label", "", "Пароль", password), error, submit);
  form.onsubmit = async (e) => {
    e.preventDefault();
    submit.disabled = true;
    try {
      const response = await fetch("api/login", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.value, password: password.value }),
      });
      if (response.ok) return location.reload();
      error.textContent = (await response.json()).error;
    } catch { error.textContent = "Сервер недоступен."; }
    password.value = "";
    submit.disabled = false;
  };
  $("#close").hidden = true;
  panel.oncancel = (e) => e.preventDefault();
  panel.onclose = () => panel.showModal();
  show("Вход в Мило", [form, el("small", "", "Для доступа обратись к владельцу сервера.")]);
}

export async function logout(drafts) {
  try {
    const result = await fetch("api/logout", { method: "POST" });
    if (result.ok) {
      drafts.clear();
      location.reload();
      return;
    }
  } catch { /* Handled below. */ }
  toast("Не удалось выйти. Проверь подключение.");
}
