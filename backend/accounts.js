import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { transaction } from "./store.js";
import { ApiError } from "./providers.js";

const derive = promisify(scrypt);
const hash = (password, salt) => derive(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
const digest = (token) => createHash("sha256").update(token).digest("hex");
const ttl = 7 * 86400;

export function accounts(db, env) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
      name TEXT PRIMARY KEY, workspace TEXT UNIQUE REFERENCES workspaces(id),
      salt TEXT NOT NULL, password BLOB NOT NULL, cloud INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY, name TEXT REFERENCES accounts(name), expires INTEGER
    );
    CREATE TABLE IF NOT EXISTS usage (
      day TEXT, workspace TEXT, requests INTEGER, PRIMARY KEY(day, workspace)
    );
  `);
  const all = db.prepare("SELECT count(*) AS n FROM accounts");
  const lookup = db.prepare("SELECT * FROM accounts WHERE name=?");
  const session = db.prepare(`SELECT name, workspace, cloud FROM accounts
    JOIN sessions USING(name) WHERE token=? AND expires>?`);
  const sum = db.prepare("SELECT coalesce(sum(requests),0) AS n FROM usage WHERE day=?");
  const used = db.prepare("SELECT requests FROM usage WHERE day=? AND workspace=?");
  const failures = new Map();
  const required = () => env.MILO_AUTH === "required" || all.get().n > 0;
  const maxDaily = Number(env.CLOUD_DAILY_LIMIT ?? 100);
  const maxUser = Number(env.CLOUD_USER_DAILY_LIMIT ?? 20);
  if (![maxDaily, maxUser].every((n) => Number.isSafeInteger(n) && n >= 0)) throw new Error("Проверь дневные лимиты.");
  const secure = env.SECURE_COOKIE === "1" ? "; Secure" : "";
  function cookie(res, token) {
    res.setHeader("Set-Cookie", `milo_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${token ? ttl : 0}${secure}`);
  }

  return {
    async provision(name, password, cloud = false, reset = false) {
      if (!/^[\p{L}\d_.-]{2,40}$/u.test(name) || typeof password !== "string" || password.length < 12 || password.length > 256) {
        throw new Error("Нужны имя от 2 до 40 символов и пароль от 12 до 256 символов.");
      }
      const salt = randomBytes(16).toString("hex");
      const passwordHash = await hash(password, salt);
      transaction(db, () => {
        if (reset) {
          if (!lookup.get(name)) throw new Error("Такого пользователя нет.");
          db.prepare("UPDATE accounts SET password=?, salt=?, cloud=? WHERE name=?").run(passwordHash, salt, +cloud, name);
          db.prepare("DELETE FROM sessions WHERE name=?").run(name);
        } else {
          if (lookup.get(name)) throw new Error("Имя уже используется.");
          const id = "user-" + randomUUID();
          db.prepare("INSERT INTO workspaces(id) VALUES (?)").run(id);
          db.prepare("INSERT INTO accounts VALUES (?,?,?,?,?)").run(name, id, salt, passwordHash, +cloud);
        }
      });
    },
    async login({ name, password }, address, res) {
      if (!required()) throw new ApiError(403, "Вход по паролю выключен.");
      const time = Date.now();
      for (const [ip, item] of failures) if (item.until < time) failures.delete(ip);
      const attempts = failures.get(address) || { count: 0, until: time + 600000 };
      if (attempts.count >= 8) throw new ApiError(429, "Слишком много попыток. Попробуй позже.");
      attempts.count++;
      failures.set(address, attempts);
      const account = typeof name === "string" && lookup.get(name.trim());
      const candidate = await hash(typeof password === "string" && password.length <= 256 ? password : "", account?.salt || "unknown");
      if (!account || !timingSafeEqual(candidate, account.password) || lookup.get(account.name)?.salt !== account.salt) {
        throw new ApiError(401, "Проверь логин и пароль.");
      }
      failures.delete(address);
      const token = randomBytes(32).toString("hex");
      db.prepare("DELETE FROM sessions WHERE expires<=?").run(time);
      db.prepare("INSERT INTO sessions VALUES (?,?,?)").run(digest(token), account.name, time + ttl * 1000);
      cookie(res, token);
    },
    logout(token, res) {
      db.prepare("DELETE FROM sessions WHERE token=?").run(digest(token));
      cookie(res, "");
    },
    identity(token, guest) {
      if (!required()) return { name: null, workspace: /^[a-f0-9-]{36}$/.test(guest) ? guest : "", cloud: true };
      const user = session.get(digest(token), Date.now());
      if (!user) throw new ApiError(401, "Войди в аккаунт.");
      return user;
    },
    // Counts requests reserved today, not successful replies or money. The
    // server-wide ceiling can stop a shared instance earlier; never expose
    // other account holders' usage totals.
    usage(user) {
      const day = new Date().toISOString().slice(0, 10);
      if (!user?.cloud) return { day, allowed: false, requests: 0, limit: 0, remaining: 0 };
      const owner = user.name ? user.workspace : "personal";
      const requests = used.get(day, owner)?.requests || 0;
      const limit = user.name ? Math.min(maxUser, maxDaily) : maxDaily;
      return { day, allowed: true, requests, limit, remaining: Math.max(0, limit - requests) };
    },
    reserve(user) {
      if (!user.cloud) throw new ApiError(403, "Нет доступа к облачным моделям.");
      const day = new Date().toISOString().slice(0, 10);
      transaction(db, () => {
        const owner = user.name ? user.workspace : "personal";
        const requests = used.get(day, owner)?.requests || 0;
        if (sum.get(day).n >= maxDaily || (user.name && requests >= maxUser)) {
          throw new ApiError(429, "Дневной лимит облачных запросов исчерпан.");
        }
        db.prepare(`INSERT INTO usage VALUES (?,?,1)
          ON CONFLICT(day,workspace) DO UPDATE SET requests=requests+1`).run(day, owner);
      });
    },
  };
}
