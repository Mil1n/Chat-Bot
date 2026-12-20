const operations = {
  "+": (a, b) => a + b,
  "-": (a, b) => a - b,
  "*": (a, b) => a * b,
  "/": (a, b) => a / b,
};

export const plugins = [
  {
    command: "calc", title: "Калькулятор", example: "/calc 128 * 4",
    run(input) {
      const parts = input.replaceAll(",", ".").match(/^(-?\d+(?:\.\d+)?)\s*([-+*/])\s*(-?\d+(?:\.\d+)?)$/);
      if (!parts) return "Введи два числа и знак +, -, * или /. Например, `/calc 128 * 4`.";
      const [, left, operation, right] = parts;
      const result = operations[operation](Number(left), Number(right));
      return Number.isFinite(result) ? `${input} = **${Number(result.toPrecision(14))}**` : "Результат не определён.";
    },
  },
  {
    command: "time", title: "Местное время", example: "/time",
    run() {
      return new Date().toLocaleString("ru-RU", { dateStyle: "long", timeStyle: "short" });
    },
  },
  {
    command: "pick", title: "Случайный выбор", example: "/pick чай, кофе, сок",
    run(input) {
      const items = input.split(",").map((s) => s.trim()).filter(Boolean);
      return items.length < 2 ? "Перечисли варианты через запятую." : `Выбираю **${items[Math.floor(Math.random() * items.length)]}**.`;
    },
  },
];

export function runPlugin(question, disabled) {
  if (!question.startsWith("/")) return null;
  const [name, ...args] = question.slice(1).split(/\s+/);
  const active = plugins.filter((p) => !disabled.includes(p.command));
  const plugin = active.find((p) => p.command === name);
  if (!plugin) {
    return {
      source: "Команды",
      text: active.length ? "Доступные команды" : "Включи команды в настройках.",
      choices: active.map((p) => p.example),
    };
  }
  return { source: `Команда /${name}`, text: plugin.run(args.join(" ")) };
}
