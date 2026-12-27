// API HTTP del juego en línea, en el mismo puerto que las partidas. En el VPS se llega por
// https://…/colyseus/api/… (Caddy quita «/colyseus»); al programar, Vite reenvía igual.
// Todo lo que devuelve sale de lo que guarda el servidor: el cliente no puede inventarse estadísticas.
import type { IncomingMessage, ServerResponse } from "node:http";
import { matchMaker } from "@colyseus/core";
import { MAPS } from "../../shared/src/maps";
import { modoDe } from "../../shared/src/modos";
import { ROOM_CODE_RE, normCode, type Amigo, type Amigos, type Estado, type Partida, type Partidas } from "../../shared/src/online";
import { AuthError, cuentas, type Account } from "./cuentas";
import { invitaciones, presencia, salas } from "./online";

const MAX_BODY = 8 * 1024;

class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

/**
 * Límite de intentos (por dirección IP o por cuenta): ventana deslizante en memoria. `check` frena si ya
 * se llegó al máximo; `hit` cuenta un intento (en las contraseñas solo se cuentan los fallidos).
 */
class Limiter {
  private hits = new Map<string, number[]>();
  constructor(private max: number, private windowMs: number, private message: string) {}
  private list(key: string) {
    const now = Date.now();
    const l = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    this.hits.set(key, l);
    return l;
  }
  check(key: string) {
    if (this.list(key).length >= this.max) throw new HttpError(429, this.message);
  }
  hit(key: string) {
    this.list(key).push(Date.now());
    if (this.hits.size > 5000) for (const k of [...this.hits.keys()]) if (!this.list(k).length) this.hits.delete(k);
  }
  take(key: string) { this.check(key); this.hit(key); }
}
const loginLimit = new Limiter(10, 10 * 60_000, "Demasiados intentos fallidos. Espera unos minutos.");
const registerLimit = new Limiter(10, 60 * 60_000, "Demasiadas cuentas nuevas desde tu conexión. Prueba más tarde.");
const friendLimit = new Limiter(30, 10 * 60_000, "Demasiadas solicitudes seguidas. Espera un poco.");
const inviteLimit = new Limiter(30, 5 * 60_000, "Demasiadas invitaciones seguidas. Espera un poco.");

/** Cuenta el intento como fallido si la contraseña o el código no valían. */
async function guarded<T>(ip: string, f: () => Promise<T>): Promise<T> {
  loginLimit.check(ip);
  try { return await f(); }
  catch (e) { if (e instanceof AuthError) loginLimit.hit(ip); throw e; }
}

/** IP de quien llama: detrás de Caddy (conexión local) es la de X-Forwarded-For. */
function clientIp(req: IncomingMessage): string {
  const direct = req.socket.remoteAddress ?? "";
  const local = direct === "127.0.0.1" || direct === "::1" || direct === "::ffff:127.0.0.1";
  const fwd = req.headers["x-forwarded-for"];
  if (local && typeof fwd === "string" && fwd) return fwd.split(",")[0].trim();
  return direct;
}

function bearer(req: IncomingMessage): string | null {
  const h = req.headers.authorization;
  return typeof h === "string" && h.startsWith("Bearer ") ? h.slice(7).trim() : null;
}

function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((ok, fail) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) { fail(new HttpError(413, "Petición demasiado grande.")); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => {
      if (!chunks.length) return ok({});
      try {
        const v = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        ok(v && typeof v === "object" && !Array.isArray(v) ? v : {});
      } catch { fail(new HttpError(400, "Petición con formato inválido.")); }
    });
    req.on("error", fail);
  });
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Max-Age": "600",
};

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { ...CORS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

function amigoDe(b: Account): Amigo {
  const lugar = presencia.lugar(b.id);
  const on = presencia.conectado(b.id);
  const a: Amigo = { name: b.name, level: cuentas().level(b), state: lugar ? "play" : on ? "on" : "off", seen: b.seen };
  if (lugar) {
    a.map = lugar.map;
    a.sala = lugar.tipo === "sala";
    if (!lugar.solo) a.join = lugar.code ? { code: lugar.code } : { roomId: lugar.roomId };
  }
  return a;
}

async function partidas(): Promise<Partidas> {
  const list = await matchMaker.query({ name: "arena" });
  const now = Date.now();
  let playing = 0;
  const rooms: Partida[] = [];
  for (const r of list) {
    playing += r.clients;
    const m = (r.metadata ?? {}) as { map?: string; modo?: string; bots?: number; inicio?: number; fin?: boolean; privada?: boolean };
    if (r.private || m.privada || !m.map || !MAPS[m.map]) continue;
    rooms.push({
      roomId: r.roomId, map: m.map, players: r.clients, max: r.maxClients, bots: m.bots ?? 0, modo: modoDe(m.modo).id,
      state: m.fin ? "fin" : "juego", elapsed: Math.max(0, Math.round((now - (m.inicio ?? now)) / 1000)),
    });
  }
  rooms.sort((a, b) => b.players - a.players || a.map.localeCompare(b.map));
  return { rooms, playing };
}

/**
 * Atiende /api/…; devuelve false si la ruta no es de la API (para que responda otro).
 */
export function apiHandler(req: IncomingMessage, res: ServerResponse): boolean {
  const url = new URL(req.url ?? "/", "http://x");
  if (!url.pathname.startsWith("/api/")) return false;
  if (req.method === "OPTIONS") { res.writeHead(204, CORS); res.end(); return true; }
  route(req, url)
    .then((body) => send(res, 200, body))
    .catch((e) => {
      if (e instanceof HttpError) send(res, e.status, { error: e.message });
      else if (e instanceof AuthError) send(res, 400, { error: e.message });
      else { console.error("[api]", e); send(res, 500, { error: "Error del servidor." }); }
    });
  return true;
}

async function route(req: IncomingMessage, url: URL): Promise<unknown> {
  const path = url.pathname.replace(/\/+$/, "");
  const db = cuentas();
  const ip = clientIp(req);
  const me = db.session(bearer(req));
  const post = req.method === "POST";
  const need = (): Account => { if (!me) throw new HttpError(401, "Inicia sesión para usar esto."); return me; };
  const body = post ? await readBody(req) : {};

  // ----- Estado (cada pocos segundos, también en plena partida) -----
  if (path === "/api/estado" && !post) {
    const cid = (url.searchParams.get("c") ?? "").slice(0, 40);
    if (me) { presencia.visto(me.id, cid || undefined); db.touch(me); }
    else if (cid) presencia.cliente(cid);
    const st: Estado = {
      online: presencia.enLinea(),
      me: me ? { name: me.name, level: db.level(me), ...db.avance(me) } : null,
      amigos: me ? me.friends.filter((id) => presencia.conectado(id)).length : 0,
      solicitudes: me ? me.requests.length : 0,
      invitaciones: me ? invitaciones.pendientes(me.id) : [],
    };
    return st;
  }

  // ----- Cuenta -----
  if (path === "/api/registro" && post) {
    registerLimit.check(ip);
    const { account, token, code } = await db.register(body.usuario, body.clave);
    registerLimit.hit(ip);
    return { token, name: account.name, level: db.level(account), codigo: code };
  }
  if (path === "/api/entrar" && post) {
    const { account, token } = await guarded(ip, () => db.login(body.usuario, body.clave));
    return { token, name: account.name, level: db.level(account) };
  }
  if (path === "/api/recuperar" && post) {
    const { account, token, code } = await guarded(ip, () => db.recover(body.usuario, body.codigo, body.clave));
    return { token, name: account.name, level: db.level(account), codigo: code };
  }
  if (path === "/api/salir" && post) {
    db.logout(bearer(req));
    return { ok: true };
  }
  if (path === "/api/perfil" && !post) return db.profile(need());

  // ----- Partidas y salas -----
  if (path === "/api/partidas" && !post) return partidas();
  if (path.startsWith("/api/codigo/") && !post) {
    const code = normCode(decodeURIComponent(path.slice("/api/codigo/".length)));
    const d = ROOM_CODE_RE.test(code) ? salas.buscar(code) : undefined;
    if (!d) throw new HttpError(404, "No hay ninguna sala con ese código (o ya terminó).");
    return d;
  }

  // ----- Ranking -----
  if (path === "/api/ranking" && !post) {
    return db.ranking(url.searchParams.get("periodo") === "siempre" ? "siempre" : "semana", me);
  }

  // ----- Amigos -----
  if (path === "/api/amigos" && !post) {
    const a = need();
    const friends = a.friends.map((id) => db.byId(id)).filter((b): b is Account => !!b).map(amigoDe)
      .sort((x, y) => "play on off".indexOf(x.state) - "play on off".indexOf(y.state) || y.seen - x.seen);
    const out: Amigos = {
      friends,
      requests: a.requests.map((id) => db.byId(id)?.name).filter((n): n is string => !!n),
      sent: db.sentRequests(a).map((b) => b.name),
    };
    return out;
  }
  if (path === "/api/amigos/solicitar" && post) {
    const a = need();
    friendLimit.take(a.id);
    return { result: db.requestFriend(a, body.usuario) };
  }
  if (path === "/api/amigos/aceptar" && post) { db.accept(need(), body.usuario); return { ok: true }; }
  if (path === "/api/amigos/rechazar" && post) { db.decline(need(), body.usuario); return { ok: true }; }
  if (path === "/api/amigos/quitar" && post) { db.unfriend(need(), body.usuario); return { ok: true }; }

  // ----- Invitaciones -----
  if (path === "/api/invitar" && post) {
    const a = need();
    inviteLimit.take(a.id);
    const b = typeof body.usuario === "string" ? db.byName(body.usuario) : undefined;
    if (!b || !a.friends.includes(b.id)) throw new HttpError(400, "Solo puedes invitar a tus amigos.");
    const lugar = presencia.lugar(a.id);
    if (!lugar || lugar.solo) throw new HttpError(400, "Entra a una sala o partida para invitar.");
    invitaciones.enviar(b.id, { from: a.name, map: lugar.map, ...(lugar.code ? { code: lugar.code } : { roomId: lugar.roomId }) });
    return { ok: true };
  }
  if (path === "/api/invitaciones/descartar" && post) {
    if (typeof body.id === "string") invitaciones.descartar(need().id, body.id);
    return { ok: true };
  }

  throw new HttpError(404, "No existe.");
}
