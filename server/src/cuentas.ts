// Cuentas de jugador guardadas en el propio servidor, en un archivo JSON (sin base de datos ni servicios
// externos). Las contraseñas y los códigos de recuperación se guardan cifrados con scrypt; las sesiones,
// como huella SHA-256 del token (quien lea el archivo no puede entrar con ellas).
import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BOT_NAME_RE, PASS_MAX, PASS_MIN, POINTS_PER_KILL, POINTS_PER_WIN, USER_RE, XP_PER_GAME, XP_PER_KILL, XP_PER_WIN,
  levelOf, xpForLevel, type FilaRanking, type Perfil, type Reciente,
} from "../../shared/src/online";
import { statName } from "../../shared/src/weapons";

const SESSION_MS = 30 * 24 * 3600 * 1000;
const RECENT_MAX = 5;
/** Caracteres del código de recuperación (sin 0/O ni 1/I/L): XXXX-XXXX-XXXX */
const REC_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

interface Stats {
  /** bajas a personas y a bots */
  kills: number;
  botKills: number;
  deaths: number;
  /** muertes a manos de personas (para la relación del ranking) */
  humanDeaths: number;
  wins: number;
  games: number;
  timeMs: number;
  bestStreak: number;
  headshots: number;
  /** bajas por arma (la más usada es el «arma favorita») */
  weapons: Record<string, number>;
  points: number;
}
interface Week { id: string; points: number; wins: number; kills: number; humanDeaths: number; games: number }

export interface Account {
  id: string;
  name: string;
  /** nombre en minúsculas (para buscar sin distinguir mayúsculas) */
  key: string;
  pass: string;
  rec: string;
  created: number;
  seen: number;
  xp: number;
  stats: Stats;
  week: Week;
  recent: Reciente[];
  friends: string[];
  /** solicitudes de amistad recibidas (ids) */
  requests: string[];
}

interface Data { v: 1; accounts: Account[]; sessions: Record<string, { uid: string; exp: number }> }

/** Resultado de una partida para una cuenta (lo calcula la sala, nunca el cliente). */
export interface MatchResult {
  map: string;
  place: number;
  players: number;
  /** bajas a personas y a bots */
  kills: number;
  botKills: number;
  deaths: number;
  humanDeaths: number;
  headshots: number;
  bestStreak: number;
  won: boolean;
  /** ganó con al menos otra persona en la sala (solo así suma la victoria al ranking) */
  rankedWin: boolean;
  timeMs: number;
  weapons: Record<string, number>;
}

export class AuthError extends Error {}

function scrypt(pw: string, salt: Buffer): Promise<Buffer> {
  return new Promise((ok, fail) => scryptCb(pw, salt, 32, { N: 16384, r: 8, p: 1 }, (e, k) => (e ? fail(e) : ok(k))));
}

async function hashSecret(secret: string): Promise<string> {
  const salt = randomBytes(16);
  return `s1$${salt.toString("base64")}$${(await scrypt(secret, salt)).toString("base64")}`;
}

async function checkSecret(secret: string, stored: string): Promise<boolean> {
  const [tag, salt, hash] = stored.split("$");
  if (tag !== "s1" || !salt || !hash) return false;
  const want = Buffer.from(hash, "base64");
  const got = await scrypt(secret, Buffer.from(salt, "base64"));
  return want.length === got.length && timingSafeEqual(want, got);
}

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const blankStats = (): Stats => ({ kills: 0, botKills: 0, deaths: 0, humanDeaths: 0, wins: 0, games: 0, timeMs: 0, bestStreak: 0, headshots: 0, weapons: {}, points: 0 });

/** Semana ISO ("2026-W51"): el ranking semanal empieza de cero cada lunes (hora UTC). */
export function weekId(t = Date.now()): string {
  const d = new Date(t);
  const day = (d.getUTCDay() + 6) % 7; // lunes = 0
  const thu = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day + 3));
  const jan4 = new Date(Date.UTC(thu.getUTCFullYear(), 0, 4));
  const week = 1 + Math.round(((thu.getTime() - jan4.getTime()) / 86400000 - 3 + ((jan4.getUTCDay() + 6) % 7)) / 7);
  return `${thu.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

function recoveryCode(): string {
  const b = randomBytes(12);
  let s = "";
  for (let i = 0; i < 12; i++) s += REC_CHARS[b[i] % REC_CHARS.length] + (i === 3 || i === 7 ? "-" : "");
  return s;
}
const normRec = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** Carpeta de datos: DATA_DIR, o ~/datos en el VPS, o server/datos al programar. */
export function defaultDataDir(): string {
  if (process.env.DATA_DIR) return process.env.DATA_DIR;
  if (process.env.NODE_ENV === "production") return join(homedir(), "datos");
  return join(dirname(fileURLToPath(import.meta.url)), "..", "datos");
}

export class Cuentas {
  private accounts = new Map<string, Account>();
  private byKey = new Map<string, Account>();
  private sessions = new Map<string, { uid: string; exp: number }>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  readonly file: string;

  constructor(readonly dir: string) {
    this.file = join(dir, "cuentas.json");
    if (!existsSync(this.file)) return;
    const data = JSON.parse(readFileSync(this.file, "utf8")) as Data;
    const now = Date.now();
    for (const a of data.accounts ?? []) {
      a.stats = { ...blankStats(), ...a.stats };
      this.accounts.set(a.id, a);
      this.byKey.set(a.key, a);
    }
    for (const [h, s] of Object.entries(data.sessions ?? {})) if (s.exp > now && this.accounts.has(s.uid)) this.sessions.set(h, s);
  }

  // ---------- Guardado ----------

  /** Guarda en 2 s (agrupa varios cambios seguidos en una sola escritura). */
  private dirty() {
    if (!this.saveTimer) this.saveTimer = setTimeout(() => this.flush(), 2000);
  }

  /** Escribe ya: archivo temporal y cambio de nombre (un corte de luz nunca deja el archivo a medias). */
  flush() {
    if (this.saveTimer) { clearTimeout(this.saveTimer); this.saveTimer = null; }
    const data: Data = { v: 1, accounts: [...this.accounts.values()], sessions: Object.fromEntries(this.sessions) };
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    // copia de seguridad cada 6 h (por si algo sale mal, se puede volver a la anterior)
    const bak = `${this.file}.bak`;
    try {
      if (existsSync(this.file) && (!existsSync(bak) || Date.now() - statSync(bak).mtimeMs > 6 * 3600 * 1000)) copyFileSync(this.file, bak);
    } catch { /* la copia no es imprescindible */ }
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
    renameSync(tmp, this.file);
  }

  // ---------- Cuentas y sesiones ----------

  byName(name: string): Account | undefined {
    return this.byKey.get(name.trim().toLowerCase());
  }

  byId(id: string): Account | undefined {
    return this.accounts.get(id);
  }

  /** ¿Hay una cuenta con ese nombre? (un invitado no puede hacerse pasar por ella) */
  nameTaken(name: string): boolean {
    return this.byKey.has(name.trim().toLowerCase());
  }

  get size() { return this.accounts.size; }

  private newSession(a: Account): string {
    const token = randomBytes(32).toString("base64url");
    this.sessions.set(sha(token), { uid: a.id, exp: Date.now() + SESSION_MS });
    a.seen = Date.now();
    this.dirty();
    return token;
  }

  async register(nameRaw: unknown, passRaw: unknown): Promise<{ account: Account; token: string; code: string }> {
    const name = typeof nameRaw === "string" ? nameRaw.trim() : "";
    const pass = typeof passRaw === "string" ? passRaw : "";
    if (!USER_RE.test(name)) throw new AuthError("El usuario debe tener de 3 a 16 letras, números o _ (sin espacios ni tildes).");
    if (pass.length < PASS_MIN) throw new AuthError(`La contraseña debe tener al menos ${PASS_MIN} caracteres.`);
    if (pass.length > PASS_MAX) throw new AuthError("La contraseña es demasiado larga.");
    if (BOT_NAME_RE.test(name)) throw new AuthError("Ese nombre está reservado para los bots.");
    if (this.nameTaken(name)) throw new AuthError("Ese usuario ya existe. Prueba con otro.");
    const code = recoveryCode();
    const [passHash, recHash] = await Promise.all([hashSecret(pass), hashSecret(normRec(code))]);
    if (this.nameTaken(name)) throw new AuthError("Ese usuario ya existe. Prueba con otro.");
    const now = Date.now();
    const account: Account = {
      id: randomBytes(9).toString("base64url"), name, key: name.toLowerCase(), pass: passHash, rec: recHash,
      created: now, seen: now, xp: 0, stats: blankStats(), week: { id: weekId(now), points: 0, wins: 0, kills: 0, humanDeaths: 0, games: 0 },
      recent: [], friends: [], requests: [],
    };
    this.accounts.set(account.id, account);
    this.byKey.set(account.key, account);
    return { account, token: this.newSession(account), code };
  }

  async login(nameRaw: unknown, passRaw: unknown): Promise<{ account: Account; token: string }> {
    const a = typeof nameRaw === "string" ? this.byName(nameRaw) : undefined;
    const pass = typeof passRaw === "string" ? passRaw.slice(0, PASS_MAX) : "";
    // con un usuario que no existe se tarda lo mismo (no se puede adivinar quién tiene cuenta por el tiempo)
    const ok = await checkSecret(pass, a?.pass ?? DUMMY_HASH);
    if (!a || !ok) throw new AuthError("Usuario o contraseña incorrectos.");
    return { account: a, token: this.newSession(a) };
  }

  /** Nueva contraseña con el código de recuperación; da un código nuevo (el anterior deja de valer). */
  async recover(nameRaw: unknown, codeRaw: unknown, passRaw: unknown): Promise<{ account: Account; token: string; code: string }> {
    const a = typeof nameRaw === "string" ? this.byName(nameRaw) : undefined;
    const code = typeof codeRaw === "string" ? normRec(codeRaw).slice(0, 32) : "";
    const pass = typeof passRaw === "string" ? passRaw : "";
    if (pass.length < PASS_MIN) throw new AuthError(`La contraseña nueva debe tener al menos ${PASS_MIN} caracteres.`);
    if (pass.length > PASS_MAX) throw new AuthError("La contraseña es demasiado larga.");
    const ok = await checkSecret(code, a?.rec ?? DUMMY_HASH);
    if (!a || !ok) throw new AuthError("Usuario o código de recuperación incorrectos.");
    const next = recoveryCode();
    [a.pass, a.rec] = await Promise.all([hashSecret(pass), hashSecret(normRec(next))]);
    // cerrar las demás sesiones: quien tuviera la contraseña vieja queda fuera
    for (const [h, s] of this.sessions) if (s.uid === a.id) this.sessions.delete(h);
    return { account: a, token: this.newSession(a), code: next };
  }

  /** Cuenta de un token de sesión (o null si no vale o caducó). Usarla la renueva por 30 días más. */
  session(token: unknown): Account | null {
    if (typeof token !== "string" || token.length < 20 || token.length > 100) return null;
    const h = sha(token);
    const s = this.sessions.get(h);
    const now = Date.now();
    if (!s) return null;
    if (s.exp <= now) { this.sessions.delete(h); this.dirty(); return null; }
    const a = this.accounts.get(s.uid);
    if (!a) return null;
    if (s.exp - now < SESSION_MS - 24 * 3600 * 1000) { s.exp = now + SESSION_MS; this.dirty(); }
    return a;
  }

  logout(token: unknown) {
    if (typeof token === "string" && this.sessions.delete(sha(token))) this.dirty();
  }

  touch(a: Account) {
    const now = Date.now();
    // la última conexión se guarda como mucho una vez cada 10 minutos
    if (now - a.seen > 10 * 60 * 1000) { a.seen = now; this.dirty(); }
    else a.seen = Math.max(a.seen, now - 1);
  }

  // ---------- Estadísticas ----------

  /** Suma una partida a la cuenta. Devuelve la experiencia ganada. */
  recordMatch(uid: string, r: MatchResult): number {
    const a = this.accounts.get(uid);
    if (!a) return 0;
    const humanKills = r.kills - r.botKills;
    const xp = XP_PER_GAME + XP_PER_KILL * r.kills + (r.won ? XP_PER_WIN : 0);
    const points = POINTS_PER_KILL * humanKills + (r.rankedWin ? POINTS_PER_WIN : 0);
    const s = a.stats;
    s.kills += r.kills; s.botKills += r.botKills; s.deaths += r.deaths; s.humanDeaths += r.humanDeaths;
    s.headshots += r.headshots; s.games++; s.timeMs += Math.max(0, r.timeMs); s.points += points;
    if (r.won) s.wins++;
    s.bestStreak = Math.max(s.bestStreak, r.bestStreak);
    for (const [w, n] of Object.entries(r.weapons)) s.weapons[w] = (s.weapons[w] ?? 0) + n;
    const wk = weekId();
    if (a.week.id !== wk) a.week = { id: wk, points: 0, wins: 0, kills: 0, humanDeaths: 0, games: 0 };
    a.week.points += points; a.week.kills += humanKills; a.week.humanDeaths += r.humanDeaths; a.week.games++;
    if (r.rankedWin) a.week.wins++;
    a.xp += xp;
    a.recent.unshift({ map: r.map, place: r.place, players: r.players, kills: r.kills, deaths: r.deaths, xp, won: r.won, at: Date.now() });
    a.recent.length = Math.min(a.recent.length, RECENT_MAX);
    this.dirty();
    return xp;
  }

  level(a: Account): number { return levelOf(a.xp); }
  /** Experiencia ganada dentro del nivel actual y la que pide el nivel entero (para la barra del menú). */
  avance(a: Account): { xp: number; xpMax: number } {
    const n = levelOf(a.xp), base = xpForLevel(n);
    return { xp: a.xp - base, xpMax: xpForLevel(n + 1) - base };
  }

  profile(a: Account): Perfil {
    const level = levelOf(a.xp);
    // solo cuentan las armas que siguen en el juego
    const fav = Object.entries(a.stats.weapons).filter(([id]) => statName(id)).sort((x, y) => y[1] - x[1])[0];
    return {
      name: a.name, level, xp: a.xp, xpLevel: xpForLevel(level), xpNext: xpForLevel(level + 1),
      kills: a.stats.kills, deaths: a.stats.deaths, wins: a.stats.wins, games: a.stats.games, timeMs: a.stats.timeMs,
      bestStreak: a.stats.bestStreak, favWeapon: fav ? fav[0] : null, recent: a.recent,
    };
  }

  /** Ranking por puntos (esta semana o desde siempre): los 50 primeros y tu fila aunque no estés entre ellos. */
  ranking(period: "semana" | "siempre", me: Account | null): { rows: FilaRanking[]; me: FilaRanking | null } {
    const wk = weekId();
    const list = [...this.accounts.values()]
      .map((a) => {
        const w = period === "semana";
        if (w && (a.week.id !== wk || a.week.games === 0)) return null;
        if (!w && a.stats.games === 0) return null;
        const kills = w ? a.week.kills : a.stats.kills - a.stats.botKills;
        const deaths = w ? a.week.humanDeaths : a.stats.humanDeaths;
        return { a, points: w ? a.week.points : a.stats.points, wins: w ? a.week.wins : a.stats.wins, kills, kd: Math.round((kills / Math.max(1, deaths)) * 100) / 100 };
      })
      .filter((x) => x !== null)
      .sort((x, y) => y.points - x.points || y.wins - x.wins || y.kills - x.kills || x.a.name.localeCompare(y.a.name));
    const row = (x: (typeof list)[number], i: number): FilaRanking => ({ pos: i + 1, name: x.a.name, level: levelOf(x.a.xp), points: x.points, wins: x.wins, kills: x.kills, kd: x.kd });
    const rows = list.slice(0, 50).map(row);
    const mine = me ? list.findIndex((x) => x.a === me) : -1;
    return { rows, me: mine >= 0 ? row(list[mine], mine) : null };
  }

  // ---------- Amigos ----------

  /** Envía una solicitud de amistad; si esa persona ya te la había enviado, quedan como amigos. */
  requestFriend(a: Account, nameRaw: unknown): "enviada" | "amigos" {
    const b = typeof nameRaw === "string" ? this.byName(nameRaw) : undefined;
    if (!b) throw new AuthError("No hay ningún jugador con ese usuario.");
    if (b === a) throw new AuthError("Ese eres tú.");
    if (a.friends.includes(b.id)) throw new AuthError(`${b.name} ya es tu amigo.`);
    if (a.requests.includes(b.id)) { this.accept(a, b.name); return "amigos"; }
    if (!b.requests.includes(a.id)) {
      b.requests.push(a.id);
      if (b.requests.length > 50) b.requests.shift();
      this.dirty();
    }
    return "enviada";
  }

  accept(a: Account, nameRaw: unknown) {
    const b = typeof nameRaw === "string" ? this.byName(nameRaw) : undefined;
    if (!b || !a.requests.includes(b.id)) throw new AuthError("Esa solicitud ya no existe.");
    a.requests = a.requests.filter((id) => id !== b.id);
    b.requests = b.requests.filter((id) => id !== a.id);
    if (!a.friends.includes(b.id)) a.friends.push(b.id);
    if (!b.friends.includes(a.id)) b.friends.push(a.id);
    this.dirty();
  }

  decline(a: Account, nameRaw: unknown) {
    const b = typeof nameRaw === "string" ? this.byName(nameRaw) : undefined;
    if (!b) return;
    a.requests = a.requests.filter((id) => id !== b.id);
    this.dirty();
  }

  unfriend(a: Account, nameRaw: unknown) {
    const b = typeof nameRaw === "string" ? this.byName(nameRaw) : undefined;
    if (!b) return;
    a.friends = a.friends.filter((id) => id !== b.id);
    b.friends = b.friends.filter((id) => id !== a.id);
    this.dirty();
  }

  /** Solicitudes que enviaste y aún no aceptan. */
  sentRequests(a: Account): Account[] {
    return [...this.accounts.values()].filter((b) => b.requests.includes(a.id));
  }
}

// Hash de relleno para comparar cuando el usuario no existe (mismo coste que uno de verdad)
const DUMMY_HASH = `s1$${Buffer.alloc(16).toString("base64")}$${Buffer.alloc(32).toString("base64")}`;

let shared: Cuentas | null = null;
/** Las cuentas del servidor (se cargan la primera vez que se piden). */
export function cuentas(): Cuentas {
  if (!shared) shared = new Cuentas(defaultDataDir());
  return shared;
}
/** Para las pruebas: usar otra carpeta de datos. */
export function usarCuentas(c: Cuentas) {
  shared = c;
}
