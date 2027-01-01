// Juego en línea en el menú: inicio de sesión, partidas activas, salas privadas con código, perfil,
// ranking y amigos, más los avisos de invitación (también en plena partida). Habla con la API del
// servidor (/colyseus/api/…) y, para la sala de espera, con una sala de Colyseus.
import { Client, type Room } from "colyseus.js";
import { MAPS, PLAYABLE_MAPS } from "../../shared/src/maps";
import { MODOS, modoDe, textoModo, topeBots, type Modo, type ModoId } from "../../shared/src/modos";
import { statName } from "../../shared/src/weapons";
import {
  PASS_MIN, ROOM_CODE_RE, ROOM_MINUTES, USER_RE, normCode,
  type Amigo, type Amigos, type Destino, type EmpezarSala, type Estado, type EstadoSala, type Invitacion,
  type Partidas, type Perfil, type Ranking, type Registro, type Sesion, type Yo,
} from "../../shared/src/online";
import { icono } from "./iconos";

// Dirección del servidor de juego. En producción se puede fijar con VITE_SERVER_URL; si no, se usa la
// misma dirección de la página bajo /colyseus (Caddy, o Vite al programar, la reenvía al puerto 2567).
export const SERVER_URL: string =
  import.meta.env.VITE_SERVER_URL ?? `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/colyseus`;
const API_URL = SERVER_URL.replace(/^ws/, "http");
const BASE = import.meta.env.BASE_URL;

export type OnlineTab = "partidas" | "sala" | "perfil" | "ranking" | "amigos";
export const ONLINE_TABS: OnlineTab[] = ["partidas", "sala", "perfil", "ranking", "amigos"];

const local = {
  get: (k: string) => { try { return localStorage.getItem(`arena.${k}`); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(`arena.${k}`, v); } catch { /* sin almacenamiento */ } },
  del: (k: string) => { try { localStorage.removeItem(`arena.${k}`); } catch { /* sin almacenamiento */ } },
};
const session = {
  get: (k: string) => { try { return sessionStorage.getItem(`arena.${k}`); } catch { return null; } },
  set: (k: string, v: string) => { try { sessionStorage.setItem(`arena.${k}`, v); } catch { /* sin almacenamiento */ } },
};

// ---------- API ----------

export class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

let token: string | null = local.get("token");
let me: Yo | null = (() => { try { return JSON.parse(local.get("cuenta") ?? "null") as Yo | null; } catch { return null; } })();
if (!token) me = null;

/** Token de la sesión (para entrar a las partidas con la cuenta). */
export const sessionToken = () => token;
export const account = () => me;

async function api<T>(path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}/api/${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "No se pudo conectar con el servidor.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string }).error ?? "Algo salió mal.");
  return data as T;
}

function setSession(s: Sesion | null) {
  token = s?.token ?? null;
  me = s ? { name: s.name, level: s.level } : null;
  if (s) { local.set("token", s.token); local.set("cuenta", JSON.stringify(me)); }
  else { local.del("token"); local.del("cuenta"); }
}

/** Id de esta pestaña (cuenta los jugadores en línea, también invitados). */
const clientId = (() => {
  let id = session.get("cid");
  if (!id) { id = Math.random().toString(36).slice(2, 12); session.set("cid", id); }
  return id;
})();

// ---------- Utilidades ----------

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: (Node | string | null | false)[]) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (k === "class") n.className = v; else n.setAttribute(k, v); }
  for (const c of kids) if (c != null && c !== false) n.append(c);
  return n;
};
const btn = (label: string | Node, cls: string, onClick: (b: HTMLButtonElement) => void, attrs: Record<string, string> = {}) => {
  const b = el("button", { type: "button", class: cls, ...attrs }, label);
  b.addEventListener("click", () => onClick(b));
  return b;
};
const mapName = (id: string) => MAPS[id]?.name ?? id;
const thumb = (id: string) => `${BASE}assets/ui/map_${id}.jpg`;
const num = (n: number) => n.toLocaleString("es");
const dec = (n: number) => n.toLocaleString("es", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
function ago(t: number): string {
  const m = Math.max(0, (Date.now() - t) / 60000);
  if (m < 2) return "Hace un momento";
  if (m < 60) return `Hace ${Math.round(m)} min`;
  const h = m / 60;
  if (h < 24) return `Hace ${Math.round(h)} h`;
  if (h < 48) return "Ayer";
  return `Hace ${Math.round(h / 24)} días`;
}
function hours(ms: number): string {
  const min = ms / 60000;
  return min < 60 ? `${Math.round(min)} min` : `${num(Math.round(min / 60))} h`;
}
const minutesLabel = (m: number) => (m ? `${m} min` : "Sin límite");
const dot = (state: "play" | "on" | "off") => el("span", { class: `o-dot ${state}` });
function stepper(value: string, onStep: ((d: number) => void) | null, label: string) {
  const out = el("output", {}, value);
  const minus = btn("−", "o-stepbtn", () => onStep?.(-1), { "aria-label": `Menos ${label}` });
  const plus = btn("+", "o-stepbtn", () => onStep?.(1), { "aria-label": `Más ${label}` });
  if (!onStep) { minus.disabled = true; plus.disabled = true; }
  return el("span", { class: "o-step" }, minus, out, plus);
}
const BOT_STEPS = [0, 1, 2, 3, 4, 6, 8];
function nextBots(cur: number, d: number, steps = BOT_STEPS) {
  const i = steps.findIndex((n) => n >= cur);
  return steps[Math.max(0, Math.min(steps.length - 1, (i < 0 ? steps.length - 1 : i) + d))];
}

// ---------- Menú en línea ----------

export interface OnlineCtx {
  /** #menu (las ventanas y los avisos se dibujan dentro) */
  root: HTMLElement;
  /** Marco de la pantalla en curso: las de aquí se dibujan dentro. */
  pantalla: HTMLElement;
  /** Mapa y modo de juego elegidos en el menú. */
  mapa(): string;
  modo(): ModoId;
  /** nombre de invitado y bots elegidos en el menú */
  guestName(): string;
  bots(): number;
  setBots(n: number): void;
  /** Cambia de pantalla del menú (las de aquí o "jugar"). */
  go(tab: string): void;
  tab(): string;
  /** Entra a jugar: a la partida con ese id o, sin id, con el mapa y el modo elegidos. */
  play(roomId?: string): Promise<void>;
  /** Entra a una partida concreta (recarga la página si es de otro mapa; sale de la partida actual). */
  joinRoom(roomId: string, map: string): void;
  inGame(): boolean;
  leaveGame(): Promise<void>;
  /** La sesión cambió (se vuelve a dibujar el nombre del vestíbulo). */
  onAccount(): void;
}

export function createOnline(ctx: OnlineCtx) {
  let estado: Estado | null = null;
  let busy: string | null = null;
  let pollTimer: ReturnType<typeof setTimeout> | null = null;
  let screenTimer: ReturnType<typeof setInterval> | null = null;
  const shownInvites = new Set<string>();

  // ----- Sala de espera (conexión con el servidor) -----
  let lobby: Room | null = null;
  let lobbyState: EstadoSala | null = null;
  let lobbyMsg = "";
  let lobbyLeaving = false;
  let lobbyConnecting = false;
  /** La sala empezó y se está entrando a la partida. */
  let lobbyStarting = false;
  /** Invitar a esta persona en cuanto la sala esté lista (se pulsó «Invitar» sin tener sala). */
  let pendingInvite: string | null = null;

  const screen = el("section", { class: "o-screen hidden", "aria-live": "polite" });
  const modalWrap = el("div", { class: "o-modal-wrap hidden" });
  ctx.root.append(modalWrap);

  // ----- Tu nivel, jugadores en línea, amigos y sala (arriba y a la derecha en el menú) -----
  const cuenta = () => (me ? ctx.go("perfil") : openLogin());
  const nivel = () => el("span", { class: "n-nivel" }, me ? String(me.level) : icono("gente", 2));
  const marcoCuenta = btn("", "n-marco n-cuenta", cuenta);
  const enLinea = el("div", { class: "n-marco n-dato-linea", title: "Jugadores con el juego abierto ahora mismo" });
  const amigos = btn("", "n-marco n-dato-linea", () => (me ? ctx.go("amigos") : openLogin()));
  /** Barra de arriba a la derecha en la pantalla de entrada. */
  const barra = el("div", { class: "n-barra-cuenta" }, marcoCuenta, enLinea, amigos);
  /** Tu nivel y tu nombre, en el encabezado de las demás pantallas. */
  const ficha = btn("", "n-marco n-ficha-cuenta", cuenta);
  /** Botón de las salas: con una sala abierta, lleva a ella y muestra su código. */
  const salas = btn("", "n-circulo", () => ctx.go(lobbyState ? "sala" : "partidas"));

  function refreshChips() {
    const max = Math.max(1, me?.xpMax ?? 1), xp = me?.xp ?? 0;
    const lleno = el("i", {});
    lleno.style.width = `${Math.min(100, (xp / max) * 100)}%`;
    marcoCuenta.replaceChildren(nivel(), me
      ? el("span", { class: "n-cuenta-texto" }, el("span", {}, el("b", {}, me.name), me.xpMax ? el("small", {}, `${num(xp)} / ${num(max)} EXP`) : null), el("span", { class: "n-exp" }, lleno))
      : el("span", { class: "n-cuenta-texto" }, el("b", {}, "Iniciar sesión"), el("small", {}, "Guarda tu nivel y tus amigos")));
    ficha.replaceChildren(nivel(), el("b", {}, me ? me.name : "Entrar"));
    marcoCuenta.title = ficha.title = me ? "Tu perfil" : "Entrar o crear una cuenta";
    enLinea.replaceChildren(dot("on"), `${estado ? num(estado.online) : "—"} en línea`);
    amigos.replaceChildren(icono("gente"), `Amigos ${me && estado ? estado.amigos : "—"}`);
    if (me && estado?.solicitudes) amigos.append(el("span", { class: "o-badge", title: "Solicitudes de amistad" }, String(estado.solicitudes)));
    amigos.title = me ? "Amigos conectados" : "Inicia sesión para tener amigos";
    salas.replaceChildren(el("span", { class: "n-redondo" }, icono("salas")), lobbyState ? `Sala ${lobbyState.code}` : "Salas");
    salas.classList.toggle("activa", !!lobbyState);
  }

  // ----- Estado (cada 15 s; en partida cada 20 s) -----
  async function poll() {
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = null;
    try {
      const st = await api<Estado>(`estado?c=${clientId}`);
      estado = st;
      if (token && !st.me) { setSession(null); ctx.onAccount(); }
      else if (st.me && me) {
        const otro = st.me.name !== me.name;
        me = st.me; local.set("cuenta", JSON.stringify(me));
        if (otro) ctx.onAccount();
      }
      for (const inv of st.invitaciones) if (!shownInvites.has(inv.id)) { shownInvites.add(inv.id); showInvite(inv); }
    } catch { /* sin conexión: se reintenta */ }
    refreshChips();
    pollTimer = setTimeout(poll, ctx.inGame() ? 20000 : 15000);
  }

  // ----- Avisos de invitación -----
  // En el menú, una ventana centrada; en partida, una línea bajo el marcador y la invitación dentro de la pausa.
  let pendingInv: Invitacion | null = null;
  let invTimer: ReturnType<typeof setTimeout> | null = null;
  const inviteWrap = el("div", { class: "o-modal-wrap hidden" });
  ctx.root.append(inviteWrap);
  const hudHint = el("div", { class: "o-hint hidden", role: "status" });
  document.getElementById("hud")?.append(hudHint);
  const pauseInvite = el("div", { class: "pause-invite hidden" });
  document.getElementById("pause-code")?.after(pauseInvite);

  const invText = (inv: Invitacion) => [el("b", {}, inv.from), ` te invitó a ${inv.code ? "su sala" : "su partida"} · ${mapName(inv.map)}`];
  function dropInvite(dismiss: boolean) {
    const inv = pendingInv;
    pendingInv = null;
    if (invTimer) { clearTimeout(invTimer); invTimer = null; }
    placeInvite();
    if (dismiss && inv) void api("invitaciones/descartar", { id: inv.id }).catch(() => {});
  }
  function acceptInvite() {
    const inv = pendingInv;
    if (!inv) return;
    dropInvite(true);
    void follow(inv.code ? { code: inv.code } : { roomId: inv.roomId, map: inv.map });
  }
  function showInvite(inv: Invitacion) {
    pendingInv = inv;
    if (invTimer) clearTimeout(invTimer);
    invTimer = setTimeout(() => dropInvite(false), 170000); // el servidor la olvida a los 3 min
    hudHint.replaceChildren(...invText(inv), el("span", { class: "o-hint-key" }, " — pulsa Esc para unirte"));
    pauseInvite.replaceChildren(
      el("span", { class: "pause-invite-text" }, ...invText(inv)),
      el("span", { class: "pause-invite-btns" }, btn("Unirse", "", acceptInvite), btn("Ahora no", "ghost", () => dropInvite(true))),
    );
    placeInvite();
  }
  /** Pone la invitación pendiente donde toca (o la quita): ventana en el menú; aviso y pausa en partida. */
  function placeInvite() {
    const inv = pendingInv;
    const playing = ctx.inGame();
    hudHint.classList.toggle("hidden", !inv || !playing);
    pauseInvite.classList.toggle("hidden", !inv || !playing);
    // con la ventana de la cuenta abierta espera a que se cierre
    if (!inv || playing || !modalWrap.classList.contains("hidden")) { inviteWrap.classList.add("hidden"); inviteWrap.replaceChildren(); return; }
    if (!inviteWrap.classList.contains("hidden") && inviteWrap.dataset.id === inv.id) return;
    const modal = el("div", { class: "o-modal o-invite", role: "dialog", "aria-modal": "true", "aria-label": "Invitación" },
      el("div", { class: "o-label" }, "Invitación"),
      el("p", { class: "o-invite-text" }, ...invText(inv)),
      el("div", { class: "o-invite-btns" }, btn("Unirse", "o-btn", acceptInvite), btn("Ahora no", "o-btn ghost", () => dropInvite(true))),
    );
    inviteWrap.dataset.id = inv.id;
    inviteWrap.replaceChildren(modal);
    inviteWrap.classList.remove("hidden");
    inviteWrap.onclick = (e) => { if (e.target === inviteWrap) dropInvite(true); };
    modal.addEventListener("keydown", (e) => { if (e.key === "Escape") dropInvite(true); });
    modal.querySelector("button")?.focus();
  }

  /** Va a una sala (por código) o a una partida (por id). */
  async function follow(dest: { code?: string; roomId?: string; map?: string }) {
    try {
      let d: Destino | null = null;
      if (dest.code) d = await api<Destino>(`codigo/${encodeURIComponent(dest.code)}`);
      else if (dest.roomId && dest.map) d = { tipo: "partida", roomId: dest.roomId, map: dest.map };
      if (!d) return;
      if (d.tipo === "sala") {
        if (ctx.inGame()) await ctx.leaveGame();
        await joinLobby(d.roomId);
      } else ctx.joinRoom(d.roomId, d.map);
    } catch (e) {
      showError(e instanceof Error ? e.message : "No se pudo entrar.");
    }
  }

  let errorTimer: ReturnType<typeof setTimeout> | null = null;
  const errorBox = el("div", { class: "o-error hidden", role: "alert" });
  ctx.root.append(errorBox);
  function showError(msg: string) {
    errorBox.textContent = msg;
    errorBox.classList.remove("hidden");
    if (errorTimer) clearTimeout(errorTimer);
    errorTimer = setTimeout(() => errorBox.classList.add("hidden"), 6000);
  }

  // ----- Sala de espera -----
  async function createLobby() {
    if (lobby || lobbyConnecting) { ctx.go("sala"); return; }
    lobbyConnecting = true;
    lobbyMsg = "";
    ctx.go("sala");
    try {
      const room = await new Client(SERVER_URL).create("sala", { token, name: ctx.guestName(), map: ctx.mapa(), bots: ctx.bots(), modo: ctx.modo() });
      attachLobby(room);
    } catch {
      lobbyMsg = "No se pudo crear la sala. ¿Está encendido el servidor?";
    }
    lobbyConnecting = false;
    render();
  }

  async function joinLobby(roomId: string) {
    if (lobby?.roomId === roomId) { ctx.go("sala"); return; }
    if (lobby) await leaveLobby();
    lobbyConnecting = true;
    lobbyMsg = "";
    ctx.go("sala");
    try {
      attachLobby(await new Client(SERVER_URL).joinById(roomId, { token, name: ctx.guestName() }));
    } catch {
      lobbyMsg = "No se pudo entrar a la sala: está llena o ya empezó.";
    }
    lobbyConnecting = false;
    render();
  }

  function attachLobby(room: Room) {
    lobby = room;
    lobbyLeaving = false;
    room.onMessage("estado", (st: EstadoSala) => {
      if (lobby !== room) return; // llegó después de salir (por ejemplo, justo al empezar)
      lobbyState = st;
      if (pendingInvite && me) { const who = pendingInvite; pendingInvite = null; void invite(who); }
      refreshChips();
      if (ctx.tab() === "sala") render();
    });
    room.onMessage("empezar", (m: EmpezarSala) => {
      if (lobby !== room) return;
      lobbyLeaving = true;
      void room.leave();
      lobby = null; lobbyState = null;
      lobbyStarting = true;
      refreshChips();
      if (ctx.tab() === "sala") render();
      ctx.joinRoom(m.roomId, m.map);
    });
    room.onMessage("error", (msg: string) => { if (lobby !== room) return; lobbyMsg = msg; if (ctx.tab() === "sala") render(); });
    room.onLeave(() => {
      if (lobby !== room) return;
      lobby = null; lobbyState = null;
      if (!lobbyLeaving) lobbyMsg = "Se perdió la conexión con la sala.";
      refreshChips();
      if (ctx.tab() === "sala") render();
    });
  }

  async function leaveLobby() {
    const room = lobby;
    lobby = null; lobbyState = null; lobbyMsg = "";
    lobbyLeaving = true;
    refreshChips();
    if (room) await room.leave().catch(() => {});
  }

  async function invite(name: string): Promise<boolean> {
    try { await api("invitar", { usuario: name }); return true; }
    catch (e) { showError(e instanceof Error ? e.message : "No se pudo invitar."); return false; }
  }

  // ----- Ventana de inicio de sesión -----
  function openLogin(mode: "in" | "new" = "in") {
    modalWrap.classList.remove("hidden");
    placeInvite();
    const msg = el("p", { class: "o-form-msg", role: "alert" });
    const seg = el("div", { class: "o-seg", role: "group", "aria-label": "Entrar o crear cuenta" });
    const body = el("div", {});
    const field = (label: string, input: HTMLInputElement, hint?: string) =>
      el("label", { class: "o-field" }, label, input, hint ? el("small", {}, hint) : null);
    const input = (attrs: Record<string, string>) => el("input", { spellcheck: "false", autocapitalize: "off", ...attrs }) as HTMLInputElement;
    const submitting = async (form: HTMLFormElement, f: () => Promise<void>) => {
      const sb = form.querySelector<HTMLButtonElement>("button[type=submit]");
      if (sb) sb.disabled = true;
      msg.textContent = "";
      try { await f(); } catch (e) { msg.textContent = e instanceof Error ? e.message : "Algo salió mal."; }
      if (sb) sb.disabled = false;
    };
    const done = (s: Sesion) => {
      setSession(s);
      session.set("invitado", "");
      ctx.onAccount();
      void poll();
    };
    const showCode = (title: string, code: string, s: Sesion) => {
      seg.classList.add("hidden");
      body.replaceChildren(
        el("div", { class: "o-title small" }, title),
        el("p", { class: "o-note" }, "Guarda este código. Si olvidas la contraseña, con él pones una nueva (no usamos correo)."),
        el("div", { class: "o-code" }, code),
        btn("Copiar código", "o-btn ghost wide", (b) => { void navigator.clipboard?.writeText(code).then(() => { b.textContent = "Código copiado"; }).catch(() => {}); }),
        btn("Ya lo guardé", "o-btn wide", () => { done(s); close(); }),
      );
      guest.classList.add("hidden");
    };

    function show(m: "in" | "new" | "rec") {
      for (const b of seg.querySelectorAll("button")) b.setAttribute("aria-pressed", String(b.dataset.m === m));
      msg.textContent = "";
      if (m === "in") {
        const u = input({ autocomplete: "username", maxlength: "16", value: local.get("ultimo") ?? "" });
        const p = input({ type: "password", autocomplete: "current-password", maxlength: "128" });
        const form = el("form", {}, field("Usuario", u), field("Contraseña", p), el("button", { type: "submit", class: "o-btn wide" }, "Entrar"), msg,
          el("p", { class: "o-note" }, "¿Olvidaste la contraseña? ", btn("Usa tu código de recuperación", "o-link", () => show("rec"))));
        form.addEventListener("submit", (e) => {
          e.preventDefault();
          void submitting(form, async () => {
            const s = await api<Sesion>("entrar", { usuario: u.value.trim(), clave: p.value });
            local.set("ultimo", s.name);
            done(s); close();
          });
        });
        body.replaceChildren(form);
        (u.value ? p : u).focus();
      } else if (m === "new") {
        const u = input({ autocomplete: "username", maxlength: "16", placeholder: "Rayo", value: USER_RE.test(ctx.guestName()) ? ctx.guestName() : "" });
        const p = input({ type: "password", autocomplete: "new-password", maxlength: "128", placeholder: `mínimo ${PASS_MIN} caracteres` });
        const form = el("form", {}, field("Usuario", u, "3 a 16 letras, números o _ · es tu nombre en las partidas"), field("Contraseña", p),
          el("button", { type: "submit", class: "o-btn wide" }, "Crear cuenta"), msg);
        form.addEventListener("submit", (e) => {
          e.preventDefault();
          void submitting(form, async () => {
            if (!USER_RE.test(u.value.trim())) throw new Error("El usuario debe tener de 3 a 16 letras, números o _ (sin espacios ni tildes).");
            if (p.value.length < PASS_MIN) throw new Error(`La contraseña debe tener al menos ${PASS_MIN} caracteres.`);
            const r = await api<Registro>("registro", { usuario: u.value.trim(), clave: p.value });
            local.set("ultimo", r.name);
            showCode("¡Cuenta creada!", r.codigo, r);
          });
        });
        body.replaceChildren(form);
        u.focus();
      } else {
        const u = input({ autocomplete: "username", maxlength: "16", value: local.get("ultimo") ?? "" });
        const c = input({ autocomplete: "off", maxlength: "20", placeholder: "XXXX-XXXX-XXXX" });
        const p = input({ type: "password", autocomplete: "new-password", maxlength: "128", placeholder: `mínimo ${PASS_MIN} caracteres` });
        const form = el("form", {}, field("Usuario", u), field("Código de recuperación", c), field("Contraseña nueva", p),
          el("button", { type: "submit", class: "o-btn wide" }, "Poner contraseña nueva"), msg,
          el("p", { class: "o-note" }, btn("Volver a entrar", "o-link", () => show("in"))));
        form.addEventListener("submit", (e) => {
          e.preventDefault();
          void submitting(form, async () => {
            const r = await api<Registro>("recuperar", { usuario: u.value.trim(), codigo: c.value, clave: p.value });
            showCode("Contraseña cambiada", r.codigo, r);
          });
        });
        body.replaceChildren(form);
        (u.value ? c : u).focus();
      }
    }

    for (const [m, label] of [["in", "Entrar"], ["new", "Crear cuenta"]] as const) {
      const b = btn(label, "", () => show(m), { "data-m": m, "aria-pressed": "false" });
      seg.append(b);
    }
    const close = () => { modalWrap.classList.add("hidden"); modalWrap.replaceChildren(); placeInvite(); };
    const guest = el("div", {},
      el("div", { class: "o-or" }, "o"),
      btn("Seguir como invitado", "o-btn ghost wide", () => { session.set("invitado", "1"); close(); }),
      el("p", { class: "o-note" }, "Como invitado se juega igual, pero no se guardan estadísticas ni amigos. Tu equipo y tus ajustes pasan a la cuenta cuando la creas."));
    const modal = el("div", { class: "o-modal", role: "dialog", "aria-modal": "true", "aria-label": "Tu cuenta" },
      el("div", { class: "o-label" }, "Tu cuenta"), seg, body, guest);
    modalWrap.replaceChildren(modal);
    modalWrap.onclick = (e) => { if (e.target === modalWrap) { session.set("invitado", "1"); close(); } };
    modal.addEventListener("keydown", (e) => { if (e.key === "Escape") { session.set("invitado", "1"); close(); } });
    show(mode);
  }

  /** Aviso de un modo de juego que todavía no se puede elegir. */
  function enDesarrollo(m: Modo) {
    const antes = document.activeElement as HTMLElement | null;
    const close = () => { modalWrap.classList.add("hidden"); modalWrap.replaceChildren(); placeInvite(); antes?.focus(); };
    const ok = btn("Entendido", "o-btn wide", close);
    const modal = el("div", { class: `o-modal o-desarrollo modo-${m.id}`, role: "dialog", "aria-modal": "true", "aria-label": `${m.nombre}: en desarrollo` },
      icono(m.id === "junto" ? "junto" : m.id === "entrena" ? "diana" : "todos", 1.5),
      el("b", {}, m.nombre), el("span", {}, "En desarrollo"),
      el("p", { class: "o-note" }, "Este modo estará disponible más adelante. Por ahora puedes jugar Todos contra todos y Dominio de Zonas."), ok);
    modalWrap.classList.remove("hidden");
    modalWrap.replaceChildren(modal);
    modalWrap.onclick = (e) => { if (e.target === modalWrap) close(); };
    modal.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } });
    ok.focus();
  }

  async function logout() {
    await api("salir", {}).catch(() => {});
    setSession(null);
    ctx.onAccount();
    refreshChips();
    ctx.go("jugar");
  }

  // ----- Pantallas -----
  const head = (title: string | Node, ...right: (Node | null)[]) =>
    el("div", { class: "o-head" }, el("div", { class: "o-title" }, title), el("div", { class: "o-head-r" }, ...right));
  const box = (cls: string, ...kids: (Node | string | null | false)[]) => el("div", { class: `o-box ${cls}` }, ...kids);
  const needAccount = (what: string) => box("o-grow o-center",
    el("p", { class: "o-note big" }, `Inicia sesión o crea una cuenta para ver ${what}. Como invitado se juega igual, pero no se guarda nada.`),
    btn("Entrar o crear cuenta", "o-btn", () => openLogin()));

  // Partidas
  let partidas: Partidas | null = null;
  let partidasMs = 0;
  let partidasError = "";
  async function loadPartidas() {
    const t = performance.now();
    try { partidas = await api<Partidas>("partidas"); partidasError = ""; const ms = Math.round(performance.now() - t); partidasMs = partidasMs ? Math.min(partidasMs, ms) : ms; }
    catch (e) { partidasError = e instanceof Error ? e.message : "Error"; }
    if (ctx.tab() === "partidas") drawMatches();
  }
  const matchList = el("div", { class: "o-rows" });
  const matchCount = el("span", { class: "o-chip" });
  function drawMatches() {
    matchCount.replaceChildren(el("b", {}, String(partidas?.rooms.length ?? 0)), " partidas · ", el("b", {}, String(partidas?.playing ?? 0)), " jugando");
    if (!partidas) { matchList.replaceChildren(el("p", { class: "o-note" }, partidasError || "Buscando partidas…")); return; }
    if (!partidas.rooms.length) {
      matchList.replaceChildren(box("o-center o-grow", el("p", { class: "o-note big" }, "No hay partidas públicas ahora mismo."),
        el("p", { class: "o-note" }, "Empieza una con JUGAR y tus amigos la verán aquí.")));
      return;
    }
    matchList.replaceChildren(...partidas.rooms.map((r) => {
      const full = r.players >= r.max;
      const state = r.state === "fin" ? "Fin de partida" : `En juego · ${clock(r.elapsed)}`;
      const join = btn(full ? "Llena" : "Unirse", `o-btn small w${full ? " ghost" : ""}`, () => ctx.joinRoom(r.roomId, r.map));
      join.disabled = full || busy !== null;
      return el("div", { class: `o-match${full ? " full" : ""}` },
        el("img", { src: thumb(r.map), alt: "", loading: "lazy" }),
        el("div", {},
          el("h4", {}, mapName(r.map), el("span", { class: `o-modo modo-${r.modo}` }, modoDe(r.modo).nombre)),
          el("div", { class: "o-meta" },
            el("span", {}, el("b", {}, `${r.players}/${r.max}`), " jugadores"),
            el("span", {}, r.bots ? `${r.bots} bots` : "sin bots"),
            el("span", {}, state),
            partidasMs ? el("span", {}, `${partidasMs} ms`) : null),
          el("div", { class: "o-bar" }, el("i", { style: `width:${Math.min(100, (r.players / r.max) * 100)}%` }))),
        join);
    }));
  }
  const quickBtn = btn("", "o-btn o-quick", () => { void ctx.play(); });
  function renderPartidas() {
    const codeIn = el("input", { class: "o-input code", maxlength: "7", placeholder: "CÓDIGO", "aria-label": "Código de sala", spellcheck: "false", autocomplete: "off" }) as HTMLInputElement;
    const codeMsg = el("p", { class: "o-form-msg", role: "alert" });
    const goCode = async () => {
      const code = normCode(codeIn.value);
      if (!ROOM_CODE_RE.test(code)) { codeMsg.textContent = "El código tiene 6 letras y números."; return; }
      codeMsg.textContent = "";
      await follow({ code });
    };
    codeIn.addEventListener("keydown", (e) => { if (e.key === "Enter") void goCode(); });
    const botsRow = modoDe(ctx.modo()).zonas ? el("p", { class: "o-note" }, "Los bots completan los dos equipos.") : el("div", { class: "o-row" }, el("span", { class: "o-label" }, "Bots"),
      stepper(String(ctx.bots()), (d) => { ctx.setBots(nextBots(ctx.bots(), d)); render(); }, "bots"));
    quickBtn.replaceChildren(el("span", {}, busy ?? "JUGAR"), el("small", {}, `${modoDe(ctx.modo()).nombre} · ${mapName(ctx.mapa())}`));
    quickBtn.disabled = busy !== null;
    const create = btn(lobbyState ? `Volver a tu sala ${lobbyState.code}` : "Crear sala", "o-btn ghost", () => (lobbyState ? ctx.go("sala") : void createLobby()));
    screen.append(
      head("Partidas activas", matchCount),
      el("div", { class: "o-grid2" },
        el("div", { class: "o-col" }, matchList),
        el("div", { class: "o-col" },
          quickBtn,
          box("o-grow",
            el("div", { class: "o-label" }, "Sala privada"),
            el("p", { class: "o-note" }, "Juega solo con tus amigos: entra quien tenga el código."),
            create,
            el("div", { class: "o-or push" }, "o entra con un código"),
            el("div", { class: "o-joinrow" }, codeIn, btn("Unirse", "o-btn small w", () => void goCode())),
            codeMsg),
          box("", botsRow, el("p", { class: "o-note" }, "Rivales que pone el juego en la partida que empieces.")))));
    drawMatches();
    void loadPartidas();
    screenTimer = setInterval(() => void loadPartidas(), 5000);
  }

  // Sala privada
  let friendsCache: Amigos | null = null;
  async function loadFriends() {
    if (!me) return;
    try { friendsCache = await api<Amigos>("amigos"); } catch { /* se reintenta */ }
    if (ctx.tab() === "amigos" || ctx.tab() === "sala") drawFriends();
  }
  const inviteList = el("div", { class: "o-list" });
  const invited = new Set<string>();
  function drawInvite() {
    if (!me) { inviteList.replaceChildren(el("p", { class: "o-note" }, "Inicia sesión para invitar a tus amigos, o compárteles el código.")); return; }
    const inRoom = new Set(lobbyState?.members.map((m) => m.name.toLowerCase()) ?? []);
    const list = (friendsCache?.friends ?? []).filter((f) => !inRoom.has(f.name.toLowerCase()));
    if (!list.length) { inviteList.replaceChildren(el("p", { class: "o-note" }, friendsCache ? "Comparte el código con tus amigos para que entren." : "Cargando amigos…")); return; }
    inviteList.replaceChildren(...list.map((f) => {
      const b = f.state === "off" ? null : btn(invited.has(f.name) ? "Invitado" : "Invitar", "o-btn ghost small w", async (bb) => {
        bb.disabled = true;
        if (await invite(f.name)) { invited.add(f.name); bb.textContent = "Invitado"; } else bb.disabled = false;
      });
      if (b && invited.has(f.name)) b.disabled = true;
      return el("div", { class: "o-item" }, dot(f.state), el("b", {}, f.name), el("span", { class: "o-sub" }, where(f)), el("span", { class: "o-r" }, b));
    }));
  }
  function renderSala() {
    if (!lobbyState && lobbyStarting) {
      screen.append(head("¡Empieza la partida!"),
        box("o-grow o-center", el("p", { class: "o-note big" }, busy ?? "Entrando a la partida…")));
      return;
    }
    if (!lobbyState) {
      screen.append(head(lobbyConnecting ? "Conectando…" : "Sin sala"),
        box("o-grow o-center",
          el("p", { class: "o-note big" }, lobbyConnecting ? "Entrando a la sala…" : lobbyMsg || "No estás en ninguna sala."),
          lobbyConnecting ? null : btn("Crear sala", "o-btn", () => void createLobby())));
      return;
    }
    const st = lobbyState;
    const host = lobby?.sessionId === st.host;
    const hostName = st.members.find((m) => m.sid === st.host)?.name ?? "—";
    const modo = modoDe(st.modo);
    const send = (m: Partial<{ map: string; bots: number; minutes: number; modo: ModoId }>) => lobby?.send("ajustes", m);
    const copy = btn("Copiar enlace", "o-btn ghost small", (b) => {
      const url = `${location.origin}${location.pathname}?sala=${st.code}`;
      void navigator.clipboard?.writeText(url).then(() => { b.textContent = "Enlace copiado"; }, () => { b.textContent = url; });
    });
    const leave = btn("Salir de la sala", "o-btn ghost small", () => { void leaveLobby().then(() => ctx.go("partidas")); });
    const maps = el("div", { class: "o-maps", role: "group", "aria-label": "Mapa de la sala" }, ...PLAYABLE_MAPS.map((id) => {
      const b = btn(el("span", {}, mapName(id)), "", () => send({ map: id }), { "aria-pressed": String(id === st.map) });
      b.prepend(el("img", { src: thumb(id), alt: "" }));
      if (!host) b.disabled = true;
      return b;
    }));
    // Entrenamiento es para una persona: en una sala no se ofrece
    const modos = el("div", { class: "o-seg modos", role: "group", "aria-label": "Modo de juego" }, ...MODOS.filter((m) => m.id !== "entrena").map((m) => {
      const b = btn(m.nombre, "", () => { if (!m.listo) { enDesarrollo(m); return; } lobbyMsg = ""; send({ modo: m.id }); }, { "aria-pressed": String(m.id === modo.id), title: m.texto });
      if (!host) b.disabled = true;
      return b;
    }));
    const slots = el("div", { class: `o-slots${st.max > 12 ? " s16" : st.max === 10 ? " s10" : ""}` });
    for (let i = 0; i < st.max; i++) {
      const m = st.members[i];
      slots.append(m
        ? el("div", { class: `o-slot${m.sid === st.host ? " lead" : ""}${m.sid === lobby?.sessionId ? " me" : ""}` }, dot("on"),
          el("span", { class: "o-who" }, el("b", {}, m.name), el("small", {}, m.level ? `Nivel ${m.level}` : "Invitado")))
        : el("div", { class: "o-slot empty" }, "Libre"));
    }
    const minuteIdx = Math.max(0, ROOM_MINUTES.indexOf(st.minutes));
    const start = btn(host ? "EMPEZAR" : `Esperando a ${hostName}`, "o-btn o-start", () => { lobby?.send("empezar"); start.disabled = true; });
    if (!host || busy !== null) start.disabled = true;
    screen.append(
      head(el("span", {}, "Código ", el("span", { class: "o-accent o-spaced" }, st.code)), copy, leave),
      el("div", { class: "o-grid2" },
        el("div", { class: "o-col" },
          box("", el("div", { class: "o-label" }, host ? "Mapa" : "Mapa (lo elige el anfitrión)"), maps),
          box("o-grow",
            el("div", { class: "o-label" }, `Jugadores · ${st.members.length} de ${st.max} · `, el("span", { class: "o-gold" }, `anfitrión: ${hostName}`)),
            slots)),
        el("div", { class: "o-col" },
          box("",
            el("div", { class: "o-label" }, host ? "Modo de juego" : "Modo de juego (lo elige el anfitrión)"), modos,
            el("p", { class: "o-note" }, `${textoModo(modo, MAPS[st.map])} · hasta ${st.max} jugadores.`)),
          box("",
            el("div", { class: "o-row" }, el("span", {}, "Bots"),
              stepper(String(st.bots), host ? (d) => send({ bots: Math.max(modo.minBots, Math.min(topeBots(modo, MAPS[st.map]), modo.zonas ? st.bots + d : nextBots(st.bots, d))) }) : null, "bots")),
            el("div", { class: "o-row" }, el("span", {}, "Duración"),
              stepper(minutesLabel(st.minutes), host ? (d) => send({ minutes: ROOM_MINUTES[Math.max(0, Math.min(ROOM_MINUTES.length - 1, minuteIdx + d))] }) : null, "minutos"))),
          box("o-grow", el("div", { class: "o-label" }, "Invitar amigos"), inviteList),
          lobbyMsg ? el("p", { class: "o-form-msg" }, lobbyMsg) : null,
          start)));
    drawInvite();
    void loadFriends();
    screenTimer = setInterval(() => void loadFriends(), 10000);
  }

  // Perfil
  function renderPerfil() {
    if (!me) { screen.append(head("Invitado"), needAccount("tu perfil")); return; }
    const wrap = el("div", { class: "o-grid2" }, el("p", { class: "o-note" }, "Cargando…"));
    screen.append(head(me.name, btn("Cerrar sesión", "o-btn ghost small", () => void logout())), wrap);
    api<Perfil>("perfil").then((p) => {
      if (!wrap.isConnected) return;
      const span = Math.max(1, p.xpNext - p.xpLevel), into = p.xp - p.xpLevel;
      const stat = (v: string, label: string, hi = false) => el("div", { class: `o-stat${hi ? " hi" : ""}` }, el("b", {}, v), el("span", {}, label));
      const kd = p.kills / Math.max(1, p.deaths);
      const fav = p.favWeapon ? statName(p.favWeapon) ?? p.favWeapon : "—";
      wrap.replaceChildren(
        el("div", { class: "o-col" },
          box("",
            el("div", { class: "o-row tight" }, el("span", { class: "o-label" }, `Nivel ${p.level}`), el("span", { class: "o-note" }, `${num(into)} / ${num(span)} EXP`)),
            el("div", { class: "o-xp" }, el("i", { style: `width:${Math.min(100, (into / span) * 100)}%` }))),
          el("div", { class: "o-stats o-grow" },
            stat(num(p.kills), "Bajas", true), stat(num(p.deaths), "Muertes"), stat(dec(kd), "Bajas por muerte", true), stat(num(p.wins), "Victorias", true),
            stat(num(p.games), "Partidas"), stat(hours(p.timeMs), "Tiempo jugado"), stat(num(p.bestStreak), "Mejor racha"), stat(fav, "Arma favorita"))),
        el("div", { class: "o-col" },
          box("o-grow", el("div", { class: "o-label" }, "Últimas partidas"),
            p.recent.length
              ? el("div", { class: "o-list" }, ...p.recent.map((r) => el("div", { class: "o-item" },
                el("span", { class: "o-place" }, `${r.place}º`),
                el("span", { class: "o-sub ink" }, mapName(r.map)),
                el("span", { class: "o-r wide" }, el("span", {}, `${r.kills} / ${r.deaths}`), el("b", { class: "o-accent o-xpgain" }, `+${r.xp} EXP`)))))
              : el("p", { class: "o-note" }, "Aún no has jugado con tu cuenta. Las partidas aparecen aquí al terminar."))));
    }).catch((e) => { if (wrap.isConnected) wrap.replaceChildren(el("p", { class: "o-form-msg" }, e instanceof Error ? e.message : "Error")); });
  }

  // Ranking
  let rankPeriod: "semana" | "siempre" = "semana";
  function renderRanking() {
    const seg = el("div", { class: "o-seg inline", role: "group", "aria-label": "Periodo" });
    const tbody = el("tbody", {});
    const table = el("div", { class: "o-tablewrap" }, el("table", {},
      el("thead", {}, el("tr", {}, ...["#", "Jugador", "Nivel", "Puntos", "Victorias", "Bajas", "B/M"].map((h) => el("th", {}, h)))), tbody));
    const note = el("p", { class: "o-note" }, "Puntos: 10 por baja y 50 por victoria con al menos otra persona en la partida. Las bajas a bots no cuentan para el ranking.");
    const load = () => {
      for (const b of seg.querySelectorAll("button")) b.setAttribute("aria-pressed", String(b.dataset.p === rankPeriod));
      tbody.replaceChildren(el("tr", {}, el("td", { colspan: "7", class: "o-muted" }, "Cargando…")));
      api<Ranking>(`ranking?periodo=${rankPeriod}`).then((r) => {
        const row = (f: Ranking["rows"][number]) => el("tr", { class: me && f.name === me.name ? "me" : "" },
          el("td", { class: `n${f.pos <= 3 ? " medal" : ""}` }, String(f.pos)), el("td", {}, el("b", {}, f.name)), el("td", { class: "n" }, String(f.level)),
          el("td", { class: "n" }, el("b", {}, num(f.points))), el("td", { class: "n" }, num(f.wins)), el("td", { class: "n" }, num(f.kills)), el("td", { class: "n" }, dec(f.kd)));
        const rows = r.rows.map(row);
        if (r.me && !r.rows.some((f) => f.name === r.me!.name)) rows.push(el("tr", { class: "gap" }, el("td", { colspan: "7" }, "…")), row(r.me));
        tbody.replaceChildren(...(rows.length ? rows : [el("tr", {}, el("td", { colspan: "7", class: "o-muted" },
          rankPeriod === "semana" ? "Nadie ha jugado con cuenta esta semana. ¡Sé el primero!" : "Todavía no hay partidas con cuenta."))]));
      }).catch((e) => tbody.replaceChildren(el("tr", {}, el("td", { colspan: "7", class: "o-muted" }, e instanceof Error ? e.message : "Error"))));
    };
    for (const [p, label] of [["semana", "Esta semana"], ["siempre", "Siempre"]] as const) {
      seg.append(btn(label, "", () => { rankPeriod = p; load(); }, { "data-p": p, "aria-pressed": "false" }));
    }
    screen.append(head("Mejores jugadores", seg), table, note);
    load();
  }

  // Amigos
  function where(f: Amigo): string {
    if (f.state === "play") return f.sala ? `En una sala privada · ${mapName(f.map ?? "")}` : `En partida · ${mapName(f.map ?? "")}`;
    if (f.state === "on") return "En el menú";
    return ago(f.seen);
  }
  const friendList = el("div", { class: "o-list" });
  const reqList = el("div", { class: "o-list" });
  const friendsTitle = el("span", {});
  const friendsChip = el("span", { class: "o-chip" });
  function drawFriends() {
    if (ctx.tab() === "sala") { drawInvite(); return; }
    const fr = friendsCache;
    const on = fr ? fr.friends.filter((f) => f.state !== "off").length : 0;
    friendsTitle.textContent = fr ? `${on} ${on === 1 ? "conectado" : "conectados"}` : "Amigos";
    friendsChip.replaceChildren(el("b", {}, String(fr?.friends.length ?? 0)), " amigos");
    if (!fr) { friendList.replaceChildren(el("p", { class: "o-note" }, "Cargando…")); return; }
    friendList.replaceChildren(...(fr.friends.length ? fr.friends.map((f) => {
      let action: HTMLButtonElement | null = null;
      if (f.state === "play" && f.join) action = btn("Unirse", "o-btn small w", () => void follow({ ...f.join, map: f.map }));
      else if (f.state === "on") action = btn(invited.has(f.name) && lobbyState ? "Invitado" : "Invitar", "o-btn ghost small w", async (b) => {
        if (!lobbyState) { pendingInvite = f.name; invited.add(f.name); void createLobby(); return; }
        b.disabled = true;
        if (await invite(f.name)) { invited.add(f.name); b.textContent = "Invitado"; } else b.disabled = false;
      });
      const rm = btn("✕", "o-btn ghost small o-rm", async () => {
        if (!confirm(`¿Quitar a ${f.name} de tus amigos?`)) return;
        await api("amigos/quitar", { usuario: f.name }).catch(() => {});
        void loadFriends();
      }, { "aria-label": `Quitar a ${f.name}`, title: "Quitar de amigos" });
      return el("div", { class: "o-item" }, dot(f.state), el("b", {}, f.name), el("span", { class: "o-sub" }, where(f)), el("span", { class: "o-r" }, action, rm));
    }) : [el("p", { class: "o-note" }, "Todavía no tienes amigos. Agrégalos por su nombre de usuario.")]));
    const reqs = fr.requests.map((name) => el("div", { class: "o-req" },
      el("span", {}, el("b", {}, name), el("span", { class: "o-muted" }, " quiere ser tu amigo")),
      el("div", { class: "o-pair" },
        btn("Aceptar", "o-btn ok small", async () => { await api("amigos/aceptar", { usuario: name }).catch((e) => showError(e.message)); void loadFriends(); void poll(); }),
        btn("Rechazar", "o-btn ghost small", async () => { await api("amigos/rechazar", { usuario: name }).catch(() => {}); void loadFriends(); void poll(); }))));
    reqList.replaceChildren(...(reqs.length ? reqs : [el("p", { class: "o-note" }, "No tienes solicitudes.")]),
      ...(fr.sent.length ? [el("p", { class: "o-note" }, `Enviadas: ${fr.sent.join(", ")}`)] : []));
  }
  function renderAmigos() {
    if (!me) { screen.append(head("Tus amigos"), needAccount("tus amigos")); return; }
    const input = el("input", { class: "o-input", placeholder: "Nombre de usuario", maxlength: "16", "aria-label": "Nombre de usuario", spellcheck: "false", autocomplete: "off" }) as HTMLInputElement;
    const msg = el("p", { class: "o-note" });
    const form = el("form", { class: "o-joinrow" }, input, el("button", { type: "submit", class: "o-btn small w" }, "Enviar"));
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = input.value.trim();
      if (!name) { msg.textContent = "Escribe un nombre de usuario."; return; }
      try {
        const r = await api<{ result: string }>("amigos/solicitar", { usuario: name });
        msg.textContent = r.result === "amigos" ? `${name} y tú ya son amigos.` : `Solicitud enviada a ${name}. Aparecerá en tu lista cuando acepte.`;
        input.value = "";
        void loadFriends();
      } catch (err) { msg.textContent = err instanceof Error ? err.message : "No se pudo enviar."; }
    });
    screen.append(
      head(friendsTitle, friendsChip),
      el("div", { class: "o-grid2" },
        el("div", { class: "o-col" }, box("o-grow", el("div", { class: "o-label" }, "Tu lista"), friendList)),
        el("div", { class: "o-col" },
          box("", el("div", { class: "o-label" }, "Agregar amigo"), form, msg),
          box("o-grow", el("div", { class: "o-label" }, "Solicitudes"), reqList))));
    drawFriends();
    void loadFriends();
    screenTimer = setInterval(() => void loadFriends(), 10000);
  }

  function render() {
    if (screenTimer) { clearInterval(screenTimer); screenTimer = null; }
    const tab = ctx.tab() as OnlineTab;
    const on = ONLINE_TABS.includes(tab);
    screen.classList.toggle("hidden", !on);
    screen.replaceChildren();
    refreshChips();
    if (!on) return;
    ctx.pantalla.append(screen);
    screen.dataset.screen = tab;
    if (tab === "partidas") renderPartidas();
    else if (tab === "sala") renderSala();
    else if (tab === "perfil") renderPerfil();
    else if (tab === "ranking") renderRanking();
    else renderAmigos();
  }

  refreshChips();
  void poll();

  return {
    barra, ficha, salas,
    render,
    openLogin: () => openLogin(),
    logout,
    enDesarrollo,
    /** Al abrir el juego: la ventana de la cuenta si no hay sesión (salvo si ya eligió invitado en esta pestaña). */
    maybeAskLogin() { if (!token && session.get("invitado") !== "1") openLogin(); },
    setBusy(text: string | null) {
      busy = text;
      if (ctx.tab() === "partidas") { quickBtn.disabled = text !== null; quickBtn.firstElementChild!.textContent = text ?? "JUGAR"; drawMatches(); }
      if (ctx.tab() === "sala" && lobbyStarting) render();
    },
    /** De vuelta en el menú tras una partida: la sala que la empezó ya no existe. */
    backToMenu() {
      lobbyStarting = false;
      placeInvite();
      if (ctx.tab() === "sala" && !lobbyState && !lobbyConnecting) ctx.go("jugar");
      void poll();
    },
    /** Al empezar la partida: la invitación pendiente pasa del menú al marcador y la pausa. */
    gameStarted: placeInvite,
    /** Enlace ?sala=CÓDIGO: entra a esa sala o partida. */
    openCode(code: string) { void follow({ code: normCode(code) }); },
  };
}

export type Online = ReturnType<typeof createOnline>;
