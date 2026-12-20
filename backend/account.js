import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { openStore } from "./store.js";
import { accounts } from "./accounts.js";

const [name, ...options] = process.argv.slice(2);
if (!name || options.some((flag) => !["--cloud", "--reset"].includes(flag))) {
  console.error("npm run account -- LOGIN [--cloud] [--reset]");
  process.exit(1);
}
const path = process.env.DB_PATH || "data/milo.sqlite";
mkdirSync(dirname(path), { recursive: true });
const store = openStore(path);
const io = createInterface({
  input: process.stdin, terminal: !!process.stdin.isTTY,
  output: new Writable({ write(_chunk, _encoding, done) { done(); } }),
});
try {
  process.stderr.write("Пароль (12–256 символов, ввод скрыт)\n");
  const password = await io.question("");
  if (process.stdin.isTTY) {
    process.stderr.write("Повтори пароль\n");
    if (password !== await io.question("")) throw new Error("Пароли не совпадают.");
  }
  await accounts(store.db, process.env).provision(name, password, options.includes("--cloud"), options.includes("--reset"));
  console.log("Аккаунт сохранён. Теперь сервер требует вход.");
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  io.close();
  store.close();
}
