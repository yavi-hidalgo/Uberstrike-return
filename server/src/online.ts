// Estado en memoria del juego en línea: quién está conectado y dónde, invitaciones pendientes y los
// códigos de las salas privadas. Nada de esto se guarda: al reiniciar el servidor se empieza de cero.
import { randomBytes } from "node:crypto";
import { ROOM_CODE_CHARS, ROOM_CODE_LEN, type Destino, type Invitacion } from "../../shared/src/online";

/** Se considera conectado a quien consultó el estado en los últimos 45 s. */
export const ONLINE_MS = 45_000;
const INVITE_MS = 3 * 60_000;

/** Dónde está una cuenta ahora mismo (si está en una partida o en una sala de espera). */
export interface Lugar { tipo: "partida" | "sala"; roomId: string; map: string; code?: string; privada: boolean; /** entrenamiento: nadie más puede entrar */ solo?: boolean }

const lugares = new Map<string, Lugar>();
const vistos = new Map<string, number>(); // cuenta -> última consulta
const clientes = new Map<string, number>(); // id de pestaña (también invitados) -> última consulta
const buzones = new Map<string, Invitacion[]>();
const codigos = new Map<string, Destino>();

export const presencia = {
  entrar(uid: string, lugar: Lugar) { lugares.set(uid, lugar); vistos.set(uid, Date.now()); },
  salir(uid: string, roomId: string) { if (lugares.get(uid)?.roomId === roomId) lugares.delete(uid); vistos.set(uid, Date.now()); },
  lugar(uid: string): Lugar | undefined { return lugares.get(uid); },
  visto(uid: string, clientId?: string) {
    const now = Date.now();
    vistos.set(uid, now);
    if (clientId) clientes.set(clientId, now);
  },
  cliente(clientId: string) { clientes.set(clientId, Date.now()); },
  conectado(uid: string): boolean { return lugares.has(uid) || Date.now() - (vistos.get(uid) ?? 0) < ONLINE_MS; },
  /** Pestañas abiertas en los últimos 45 s (cuentas e invitados). */
  enLinea(): number {
    const now = Date.now();
    let n = 0;
    for (const [id, t] of clientes) { if (now - t < ONLINE_MS) n++; else clientes.delete(id); }
    return n;
  },
};

export const invitaciones = {
  enviar(to: string, inv: Omit<Invitacion, "id" | "at">) {
    const now = Date.now();
    const list = (buzones.get(to) ?? []).filter((i) => now - i.at < INVITE_MS && i.from !== inv.from);
    list.push({ ...inv, id: randomBytes(6).toString("base64url"), at: now });
    buzones.set(to, list.slice(-10));
  },
  pendientes(uid: string): Invitacion[] {
    const now = Date.now();
    const list = (buzones.get(uid) ?? []).filter((i) => now - i.at < INVITE_MS);
    if (list.length) buzones.set(uid, list); else buzones.delete(uid);
    return list;
  },
  descartar(uid: string, id: string) {
    const list = buzones.get(uid);
    if (list) buzones.set(uid, list.filter((i) => i.id !== id));
  },
};

export const salas = {
  /** Un código libre de 6 caracteres para una sala nueva. */
  nuevoCodigo(): string {
    for (;;) {
      const b = randomBytes(ROOM_CODE_LEN);
      let c = "";
      for (let i = 0; i < ROOM_CODE_LEN; i++) c += ROOM_CODE_CHARS[b[i] % ROOM_CODE_CHARS.length];
      if (!codigos.has(c)) return c;
    }
  },
  poner(code: string, d: Destino) { codigos.set(code, d); },
  buscar(code: string): Destino | undefined { return codigos.get(code); },
  /** Libera el código, solo si sigue apuntando a esa sala (puede que ya apunte a la partida). */
  quitar(code: string, roomId: string) { if (codigos.get(code)?.roomId === roomId) codigos.delete(code); },
};

/**
 * Pase de un solo uso con el que la sala de espera crea su partida privada: así nadie puede crear una
 * partida «privada» con el código de otra sala llamando directamente al servidor.
 */
const pases = new Map<string, { code: string; host: string | null }>();
export const pasesSala = {
  crear(code: string, host: string | null): string {
    const k = randomBytes(18).toString("base64url");
    pases.set(k, { code, host });
    setTimeout(() => pases.delete(k), 60_000).unref?.();
    return k;
  },
  usar(k: unknown): { code: string; host: string | null } | null {
    if (typeof k !== "string") return null;
    const p = pases.get(k);
    pases.delete(k);
    return p ?? null;
  },
};
