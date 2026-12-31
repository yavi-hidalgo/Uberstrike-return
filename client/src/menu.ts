// Menú principal. La pantalla de entrada (tu dios de frente, JUGAR, el mapa y el modo de juego) y las que se
// abren desde ella, cada una a pantalla completa con su propio fondo: PERSONAJE, ARMAS, AJUSTES y CRÉDITOS.
// Las del juego en línea (salas, perfil, ranking y amigos) las dibuja enlinea.ts con el mismo encabezado.
// Todo lo que se elige se guarda en el navegador.
import {
  CATEGORY_NAMES, GOLPES, HOJA, HOJA_SLOT, WEAPON_MODELS, ZODIACO, hojaName, validLoadout, weaponModel, weaponStats, type Category, type Loadout, type WeaponStats,
} from "../../shared/src/weapons";
import { SKINS, validLook, type Look } from "../../shared/src/gear";
import { MAX_HP } from "../../shared/src/constants";
import { MAPS, PLAYABLE_MAPS } from "../../shared/src/maps";
import { MODOS, cupo, modoDe, type ModoId } from "../../shared/src/modos";
import { icono, type Icono } from "./iconos";
import { Vista3D } from "./vista3d";
import MINIATURAS from "./miniaturas.json";
import { ONLINE_TABS, account, createOnline, type OnlineTab } from "./enlinea";

export interface Settings { sens: number; volume: number; music: number; bots: number }
export interface MenuState { name: string; loadout: Loadout; look: Look; modo: ModoId; settings: Settings }

const store = {
  get: (k: string) => { try { return localStorage.getItem(`arena.${k}`); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(`arena.${k}`, v); } catch { /* sin almacenamiento */ } },
};
const num = (k: string, d: number) => { const v = parseFloat(store.get(k) ?? ""); return Number.isFinite(v) ? v : d; };

/** El último modo elegido, si se puede jugar; si no, el de siempre. */
const modoGuardado = (): ModoId => { const m = modoDe(store.get("mode")); return m.listo ? m.id : MODOS[0].id; };

/** Las armas guardadas. A quien seguía con las de fábrica de antes le tocan, una vez, las nuevas de fábrica. */
function armasGuardadas(): Loadout {
  const a = store.get("primary"), b = store.get("primary2"), eran = a === "f32fe06215" && b === "6db0ad4764" && !store.get("zodiaco");
  const armas = eran ? validLoadout(null, null) : validLoadout(a, b);
  store.set("zodiaco", "1"); store.set("primary", armas[0]); store.set("primary2", armas[1]);
  return armas;
}

export function loadState(): MenuState {
  return {
    name: store.get("name") ?? "",
    loadout: armasGuardadas(),
    look: validLook({ skin: store.get("skin") }),
    modo: modoGuardado(),
    settings: { sens: num("sens", 1), volume: num("volume", 0.8), music: num("music", 0.5), bots: num("bots", 3) },
  };
}

function saveState(s: MenuState) {
  store.set("name", s.name);
  store.set("primary", s.loadout[0]); store.set("primary2", s.loadout[1]);
  store.set("skin", s.look.skin); store.set("mode", s.modo);
  store.set("sens", String(s.settings.sens)); store.set("volume", String(s.settings.volume)); store.set("music", String(s.settings.music)); store.set("bots", String(s.settings.bots));
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: (Node | string | null)[]) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (k === "class") n.className = v; else n.setAttribute(k, v); }
  for (const c of kids) if (c != null) n.append(c);
  return n;
};
/** Botón con lo que hace al pulsarlo. */
const boton = (clase: string, alPulsar: () => void, attrs: Record<string, string>, ...kids: (Node | string | null)[]) => {
  const b = el("button", { type: "button", class: clase, ...attrs }, ...kids);
  b.addEventListener("click", alPulsar);
  return b;
};
const UI = `${import.meta.env.BASE_URL}assets/ui/`;

// ---------- Estadísticas en barras ----------
function bars(st: WeaponStats): [string, number][] {
  const dmg = st.projectile ? st.projectile.splash + st.damage * 0.3 : st.damage * st.pellets;
  const reach = Math.min(1, (st.falloffMin >= 0.9 ? st.range : st.falloffEnd) / 220);
  return [
    ["Daño", Math.min(1, dmg / 130)],
    ["Cadencia", Math.min(1, (30 / st.fireIntervalTicks) / 16)],
    ["Alcance", reach],
    ["Movilidad", Math.min(1, Math.max(0.05, (st.speedK - 0.75) / 0.42))],
  ];
}

function describe(id: string): string {
  const m = weaponModel(id);
  if (!m) return "";
  const st = weaponStats(id);
  const rate = Math.round(30 / st.fireIntervalTicks * 10) / 10;
  if (st.projectile) return `Cañón de ${m.cannon === "plasma" ? "plasma" : "cohetes"}. Impacto directo ${st.damage}; la explosión hace hasta ${st.projectile.splash} en ${st.projectile.radius}\u00a0m (también a ti). Cargador ${st.magazine}.`;
  if (m.cannon === "minigun") return `Minigun. Daño ${st.damage} por bala, ${rate} disparos por segundo, cargador ${st.magazine}. Te vuelve un ${Math.round((1 - st.speedK) * 100)} % más lento.`;
  if (m.cannon === "rail") return `Cañón de riel. Rayo instantáneo de ${st.damage} de daño (${st.headshotDamage} a la cabeza). Cargador ${st.magazine}, recarga lenta.`;
  const dmg = st.pellets > 1 ? `${st.pellets}×${st.damage}` : `${st.damage}`;
  const reach = st.energy ? "De energía: casi no pierde daño con la distancia y tiene poco retroceso."
    : st.falloffMin >= 1 ? "Daño completo a cualquier distancia." : `Daño completo hasta ${st.falloffStart}\u00a0m; baja al ${Math.round(st.falloffMin * 100)} % desde ${st.falloffEnd}\u00a0m.`;
  return `${CATEGORY_NAMES[m.category]}. Daño ${dmg}, ${rate} disparos por segundo, cargador ${st.magazine}. ${reach}${st.scope ? ` Mira de ${st.zoomFov > 30 ? "dos" : "casi cinco"} aumentos.` : ""}`;
}

export interface MenuOptions {
  mapId: string;
  quality: string;
  state: MenuState;
  /** Entra a jugar en el mapa cargado: a la partida con ese id o, sin id, a la partida rápida. */
  onPlay(state: MenuState, roomId?: string): Promise<void>;
  /** Carga otro mapa (recarga la página) y entra a jugar al terminar. */
  onMap(id: string): void;
  /** Se eligió otro mapa en el menú: se recuerda para la próxima vez. */
  onMapChosen(id: string): void;
  /** Entra a una partida concreta (de este mapa o de otro, recargando). */
  onJoinRoom(roomId: string, map: string): void;
  /** Hay una partida en curso (el menú está oculto o en pausa). */
  inGame(): boolean;
  leaveGame(): Promise<void>;
  onQuality(q: string): void;
  onSettings(s: Settings): void;
  /** Tarjeta gráfica que usa el navegador; `software`: sin aceleración por hardware. */
  gpu?: { name: string; software: boolean; integrated: boolean };
}

/** Explicación para activar la aceleración por hardware (Chrome, Edge, Brave y Opera la llaman igual). */
const NO_GPU_HELP = "Tu navegador no está usando la tarjeta gráfica, por eso el juego va muy lento. " +
  "Actívala en Configuración → Sistema → «Usar aceleración gráfica cuando esté disponible» y reinicia el navegador.";
/** Brave (y otros con protección contra rastreo) no deja ver qué tarjeta se usa. */
const HIDDEN_GPU_HELP = "Tu navegador no deja ver el nombre (protección contra rastreo). Para saber cuál usa, abre " +
  "brave://gpu (o chrome://gpu) y busca «GL_RENDERER». Si dice Intel o «Radeon Graphics» y tu PC tiene tarjeta NVIDIA " +
  "o AMD, haz que el navegador la use: Windows → Configuración → Sistema → Pantalla → Gráficos → tu navegador → Alto rendimiento.";
/** Portátiles con dos tarjetas: Windows suele darle al navegador la integrada, la más lenta. */
const IGPU_HELP = "Son los gráficos integrados del procesador. Si tu PC también tiene tarjeta NVIDIA o AMD, haz que el " +
  "navegador la use: Windows → Configuración → Sistema → Pantalla → Gráficos → tu navegador → Alto rendimiento, y reinícialo.";

/** «ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 (0x2504) Direct3D11 …)» → «NVIDIA GeForce RTX 3060». */
const nombreTarjeta = (s: string) => (/^ANGLE \([^,]*, *(.+)\)$/.exec(s)?.[1] ?? s).replace(/ *\(0x[\da-f]+\).*| *(Direct3D|OpenGL|Vulkan|Metal).*|,.*$/gi, "").trim() || s;

type Tab = "jugar" | "personaje" | "armas" | "ajustes" | "creditos" | OnlineTab;
const isOnline = (t: Tab): t is OnlineTab => (ONLINE_TABS as string[]).includes(t);
/** Título y bajada de cada pantalla (la de entrada no lleva). */
const TITULOS: Record<Exclude<Tab, "jugar">, [string, string]> = {
  personaje: ["PERSONAJE", "Elige a tu dios"],
  armas: ["ARMAS", "Elige qué llevas a la partida"],
  ajustes: ["AJUSTES", "Ratón, volumen y gráficos"],
  creditos: ["CRÉDITOS", "Gracias a quienes comparten su trabajo"],
  partidas: ["SALAS", "Partidas en curso y salas privadas"],
  sala: ["SALA PRIVADA", "Entra quien tenga el código"],
  perfil: ["PERFIL", "Tu progreso y tus partidas"],
  ranking: ["RANKING", "Los mejores jugadores"],
  amigos: ["AMIGOS", "Mira quién está y juega con ellos"],
};

/** Lo que el menú cuenta de cada dios. */
const DIOSES: Record<string, { claro: string; tinte: string; texto: string; sonido: string }> = {
  fuego: { claro: "#ff9a5c", tinte: "rgba(120, 44, 8, 0.9)", texto: "Roca negra con venas de lava, corona de basalto y un halo que arde.", sonido: "Volcán" },
  aire: { claro: "#bdeaff", tinte: "rgba(38, 88, 120, 0.92)", texto: "Armadura de plata, corona de plumas afiladas y un halo de viento.", sonido: "Tornado" },
  agua: { claro: "#8fbeff", tinte: "rgba(14, 52, 130, 0.92)", texto: "Azul profundo con runas de luz y una corona hecha de agua.", sonido: "Tempestad" },
  tierra: { claro: "#7fe596", tinte: "rgba(14, 84, 38, 0.9)", texto: "Piedra viva cubierta de musgo y coronada con cristales verdes.", sonido: "Terremoto" },
};
const NOMBRES_GOLPE = ["Primer golpe: gancho largo", "Segundo golpe: ascendente", "Tercer golpe: doble gancho"];
const danoGolpe = (i: number) => GOLPES[i].cortes.map(() => String(GOLPES[i].damage)).join(" + ");

const MODO_ICONO: Record<ModoId, Icono> = { todos: "todos", junto: "junto", entrena: "diana" };
const pieModo = (id: ModoId, mapa: string) => { const n = cupo(modoDe(id), MAPS[mapa]); return n === 1 ? "1 jugador" : `1 – ${n} jugadores`; };

const CATS: Category[] = ["rifle", "smg", "shotgun", "sniper", "cannon"];
const TIPOS: [string, string][] = [["all", "Todas"], ["rifle", "Rifles"], ["smg", "Subfusiles"], ["shotgun", "Escopetas"], ["sniper", "Francotiradores"], ["cannon", "Cañones"]];
const BOT_STEPS = [0, 1, 2, 3, 4, 6, 8];
const CALIDADES: [string, string, string][] = [["low", "Baja", "PCs modestos y portátiles"], ["medium", "Media", "Sombras y brillo"], ["high", "Alta", "Sombras suaves y nitidez"]];
const CONTROLES: [string, string[]][] = [
  ["Moverse", ["W", "A", "S", "D"]], ["Correr", ["Shift"]], ["Saltar", ["Espacio"]], ["Deslizarse, corriendo", ["Ctrl", "C"]],
  ["Disparar o golpear", ["Clic"]], ["Apuntar", ["Clic derecho"]], ["Recargar", ["R"]], ["Cambiar de arma", ["1", "2", "3", "Rueda"]],
  ["Marcador", ["Tab"]], ["Pausa", ["Esc"]],
];
const EMBLEMA = '<svg aria-hidden="true" viewBox="0 0 200 74" fill="none"><path d="M100 2l9 27-9 43-9-43z" fill="#7fd6ff"/><path d="M100 2v70l9-43z" fill="#2f9bf0"/><path d="M84 33L20 37l64 4zM116 33l64 4-64 4z" fill="#53bdfb"/><path d="M79 26a24 24 0 0 1 12-12M121 26a24 24 0 0 0-12-12M79 48a24 24 0 0 0 12 12M121 48a24 24 0 0 1-12 12" stroke="#dff3ff" stroke-width="3" stroke-linecap="round"/></svg>';
const HEXAGONO = '<svg aria-hidden="true" viewBox="0 0 460 122"><defs><linearGradient id="n-jugar" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1c7fe0"/><stop offset="1" stop-color="#0b3f94"/></linearGradient></defs><path d="M40 2h380l38 59-38 59H40L2 61z" fill="url(#n-jugar)" stroke="#8fdcff" stroke-width="3"/><path d="M52 12h356l31 49-31 49H52L21 61z" stroke="#fff" stroke-opacity=".28" stroke-width="1.5" fill="none"/></svg>';
const LINEA = '<svg aria-hidden="true" viewBox="0 0 150 16"><path d="M0 8h126" stroke="#6fd0ff" stroke-width="2"/><path d="M126 8l10-7 10 7-10 7z" fill="#6fd0ff"/></svg>';
const dibujo = (clase: string, svg: string) => { const s = el("span", { class: clase, "aria-hidden": "true" }); s.innerHTML = svg; return s; };

/** La foto de un arma, recortada de una sola imagen con todas (6 por fila, en el orden de miniaturas.json). */
function miniatura(id: string) {
  const i = MINIATURAS.indexOf(id), s = el("span", { class: "n-mini", "aria-hidden": "true" });
  if (i < 0) return s; // arma sin foto: queda el hueco
  const filas = Math.ceil(MINIATURAS.length / 6);
  s.style.backgroundImage = `url(${UI}menu/miniaturas.webp)`;
  s.style.backgroundPosition = `${(i % 6) * 20}% ${filas > 1 ? (Math.floor(i / 6) / (filas - 1)) * 100 : 0}%`;
  s.style.backgroundSize = `600% ${filas * 100}%`;
  return s;
}

export function createMenu(root: HTMLElement, opts: MenuOptions) {
  const state = opts.state;
  let tab: Tab = "jugar";
  /** Mapa elegido: puede no ser el cargado; entonces JUGAR recarga la página con él. */
  let mapa = opts.mapId;
  let visible = false;
  let ocupado: string | null = null;
  // ARMAS: ranura que se está cambiando (0 y 1 las armas, 2 la hoja), arma que se mira, tipo y página
  let ranura = 0;
  let mira = state.loadout[0];
  let filtro = "all";
  let pagina = 0;
  const POR_PAGINA = 12;
  let armas: { pagina(d: number): void; marca(): void; columnas(): number } | null = null;

  // ---------- Piezas que no cambian de una pantalla a otra ----------
  const canvas = el("canvas", { id: "preview", "aria-label": "Tu dios en 3D" });
  const vista3d = new Vista3D(canvas);
  const escena = el("div", { class: "n-escena" }, el("i", { class: "n-sombra", "aria-hidden": "true" }), canvas);
  const error = el("div", { id: "menu-error", role: "alert" });
  const jugarTexto = el("span", { class: "n-jugar-texto" });
  const jugarPie = el("span", { class: "n-jugar-pie" });
  const jugar = boton("n-jugar", () => void play(), { id: "join-btn" }, dibujo("n-hexagono", HEXAGONO), el("span", { class: "n-jugar-cara" }, jugarTexto, jugarPie));
  // sin aceleración por hardware el juego es injugable: se avisa a la vista, no solo en Ajustes
  const avisos = el("div", { class: "n-avisos" }, opts.gpu?.software ? el("div", { class: "n-aviso", role: "alert" }, NO_GPU_HELP) : null, error);

  // fondos: uno por pantalla, uno encima de otro; se cargan la primera vez que hacen falta
  const fondos = el("div", { class: "n-fondos", "aria-hidden": "true" });
  const imagenes = new Map<string, HTMLImageElement>();
  let fondo = "";
  const cargaFondo = (id: string) => {
    let img = imagenes.get(id);
    if (!img) {
      img = el("img", { alt: "", class: DIOSES[id] ? "b-dios" : `b-${id}`, src: `${UI}menu/${id}.webp` });
      imagenes.set(id, img); fondos.append(img);
      img.addEventListener("load", enciende);
    }
    return img;
  };
  const enciende = () => { if (imagenes.get(fondo)?.complete) for (const [k, i] of imagenes) i.classList.toggle("on", k === fondo); };
  const ponFondo = (id: string) => { fondo = id; cargaFondo(id); enciende(); };

  const pantalla = el("main", { class: "n-pantalla" });
  root.replaceChildren(fondos, el("div", { class: "n-velo", "aria-hidden": "true" }), pantalla);

  const guarda = () => saveState(state);
  const go = (t: Tab) => { if (t !== tab) { vista3d.deFrente(); error.textContent = ""; } tab = t; render(); };

  /** Marco de esquinas cortadas (la forma y los colores, en la hoja de estilos). */
  const panel = (clase: string, nombre: string, ...kids: (Node | string | null)[]) => el("section", { class: `n-panel n-marco ${clase}`, "aria-label": nombre }, ...kids);
  const rotulo = (texto: string) => el("h2", { class: "n-rotulo" }, texto);
  const dato = (a: string, b: string) => el("div", { class: "n-dato" }, el("span", {}, a), el("b", {}, b));
  const paso = (dibujado: Icono, nombre: string, alPulsar: () => void) => boton("n-paso", alPulsar, { "aria-label": nombre }, icono(dibujado, 2.4));

  /** Encabezado de todas las pantallas menos la de entrada: volver, título y tu nivel. */
  function cabecera(t: Exclude<Tab, "jugar">) {
    const [titulo, bajada] = TITULOS[t];
    return el("header", { class: "n-cab" },
      boton("n-volver n-marco", () => go("jugar"), {}, icono("izq", 2.4), "VOLVER"),
      el("div", { class: "n-titulo" },
        el("div", { class: "n-titulo-linea" }, dibujo("n-linea", LINEA), el("h1", {}, titulo), dibujo("n-linea espejo", LINEA)),
        el("p", {}, bajada)),
      online.ficha);
  }

  // ---------- Entrada ----------
  /** Bots que se piden de verdad: el modo puede exigir un mínimo. */
  const bots = () => Math.max(modoDe(state.modo).minBots, state.settings.bots);
  function entrada() {
    const fila = (dibujado: Icono, titulo: string, bajada: string, alPulsar: () => void) =>
      boton("n-fila", alPulsar, {}, el("span", { class: "n-redondo" }, icono(dibujado)), el("span", { class: "n-fila-texto" }, el("b", {}, titulo), el("span", {}, bajada)));
    const conCuenta = !!account();

    // mapa
    const foto = el("img", { alt: "" }), nombre = el("b", {}), caben = el("span", {});
    const pasaMapa = (d: number) => {
      const i = PLAYABLE_MAPS.indexOf(mapa), n = PLAYABLE_MAPS.length;
      mapa = PLAYABLE_MAPS[i < 0 ? 0 : (i + d + n) % n];
      opts.onMapChosen(mapa);
      pinta();
    };
    // modo de juego
    const cuantos = el("output", {});
    const pasaBots = (d: number) => {
      const i = BOT_STEPS.findIndex((n) => n >= bots());
      state.settings.bots = Math.max(modoDe(state.modo).minBots, BOT_STEPS[Math.max(0, Math.min(BOT_STEPS.length - 1, (i < 0 ? BOT_STEPS.length - 1 : i) + d))]);
      guarda(); pinta();
    };
    const pies = new Map<ModoId, HTMLElement>();
    const tarjetas = MODOS.map((m) => {
      const pie = el("span", { class: "n-modo-pie" });
      pies.set(m.id, pie);
      return boton(`n-modo n-marco modo-${m.id}`, () => { if (!m.listo) { online.enDesarrollo(m); return; } state.modo = m.id; guarda(); pinta(); }, { "data-modo": m.id },
        icono(MODO_ICONO[m.id], 1.5), el("b", {}, m.nombre), el("span", {}, m.texto), pie);
    });
    const pinta = () => {
      const def = MAPS[mapa];
      foto.src = `${UI}map_${mapa}.jpg`;
      nombre.textContent = def?.name ?? mapa;
      caben.textContent = `Hasta ${cupo(MODOS[0], def)} jugadores`;
      cuantos.textContent = String(bots());
      for (const b of tarjetas) b.setAttribute("aria-pressed", String(b.dataset.modo === state.modo));
      for (const [id, pie] of pies) pie.textContent = pieModo(id, mapa);
      pintaJugar();
    };
    pinta();

    pantalla.append(
      escena,
      el("div", { class: "n-logo" }, dibujo("n-emblema", EMBLEMA), el("h1", {}, "NEON", el("span", {}, "STRIKE"))),
      el("nav", { class: "n-nav", "aria-label": "Menú principal" }, jugar,
        el("div", { class: "n-filas" },
          fila("casco", "PERSONAJE", "Elige a tu dios", () => go("personaje")),
          fila("arma", "ARMAS", state.loadout.map((id) => weaponModel(id)?.name ?? "").join(" · "), () => go("armas")),
          fila("ajustes", "AJUSTES", "Ratón, volumen y gráficos", () => go("ajustes")),
          conCuenta ? fila("salir", "SALIR", "Cierra tu sesión", () => void online.logout())
            : fila("gente", "ENTRAR", "Inicia sesión o crea tu cuenta", () => online.openLogin()))),
      avisos,
      online.barra,
      el("nav", { class: "n-lado", "aria-label": "En línea" }, online.salas,
        boton("n-circulo", () => go("ranking"), {}, el("span", { class: "n-redondo" }, icono("ranking")), "Ranking"),
        boton("n-circulo", () => go("creditos"), {}, el("span", { class: "n-redondo" }, icono("creditos")), "Créditos")),
      el("section", { class: "n-mapa", "aria-label": "Mapa" },
        el("div", { class: "n-franja" }, el("h2", {}, "MAPA"), el("div", { class: "n-pasos" }, paso("izq", "Mapa anterior", () => pasaMapa(-1)), paso("der", "Mapa siguiente", () => pasaMapa(1)))),
        el("div", { class: "n-mapa-foto n-marco" }, foto, el("div", { class: "n-mapa-pie", "aria-live": "polite" }, nombre, caben))),
      el("section", { class: "n-modos", "aria-label": "Modo de juego" },
        el("div", { class: "n-franja" }, el("h2", {}, "MODO DE JUEGO"),
          el("div", { class: "n-pasos" }, el("span", {}, "Bots"), paso("menos", "Menos bots", () => pasaBots(-1)), cuantos, paso("mas", "Más bots", () => pasaBots(1)))),
        el("div", { class: "n-modos-grupo" }, ...tarjetas)),
    );
  }
  const pintaJugar = () => {
    jugar.disabled = ocupado !== null;
    jugar.classList.toggle("ocupado", ocupado !== null);
    jugarTexto.replaceChildren(...(ocupado === null ? [icono("play"), "JUGAR"] : [ocupado]));
    jugarPie.textContent = `${modoDe(state.modo).nombre} · ${MAPS[mapa]?.name ?? ""}`;
  };

  // ---------- PERSONAJE ----------
  function personaje() {
    const skin = SKINS.find((s) => s.id === state.look.skin)!, d = DIOSES[skin.id], cuenta = account();
    root.style.setProperty("--dios", d.claro);
    const elige = (id: string, enfoca = false) => {
      if (id === state.look.skin) return;
      state.look = { skin: id };
      guarda(); render();
      if (enfoca) pantalla.querySelector<HTMLElement>('.n-dios[aria-checked="true"]')?.focus();
    };
    const nombre = el("input", { id: "name", type: "text", maxlength: "16", autocomplete: "nickname", placeholder: "Jugador", value: cuenta?.name ?? state.name });
    if (cuenta) { nombre.readOnly = true; nombre.title = "Es el nombre de tu cuenta"; }
    nombre.addEventListener("input", () => { state.name = nombre.value; guarda(); });
    const cartas = SKINS.map((s) => {
      const b = boton("n-dios n-marco", () => elige(s.id), { role: "radio", "aria-checked": String(s.id === skin.id) },
        el("img", { alt: "", src: `${UI}menu/cara-${s.id}.webp` }), el("span", {}, icono(s.id as Icono, 1.7), s.name));
      b.tabIndex = s.id === skin.id ? 0 : -1;
      b.style.setProperty("--color", s.color); b.style.setProperty("--claro", DIOSES[s.id].claro); b.style.setProperty("--tinte", DIOSES[s.id].tinte);
      b.addEventListener("keydown", (e) => {
        const p = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
        if (!p) return;
        e.preventDefault();
        elige(SKINS[(SKINS.indexOf(s) + p + SKINS.length) % SKINS.length].id, true);
      });
      return b;
    });
    pantalla.append(cabecera("personaje"),
      escena,
      boton("n-gira izq", () => vista3d.gira(Math.PI / 4), { "aria-label": "Girar a la izquierda" }, icono("izq", 2.4)),
      boton("n-gira der", () => vista3d.gira(-Math.PI / 4), { "aria-label": "Girar a la derecha" }, icono("der", 2.4)),
      panel("n-tudios", "Tu dios", rotulo("TU DIOS"),
        el("div", { class: "n-nombredios" }, el("b", {}, skin.name.toUpperCase()), icono(skin.id as Icono, 1.7)),
        el("p", { class: "n-texto" }, d.texto),
        dato("Vida", String(MAX_HP)), dato("Sonido de su hoja", d.sonido),
        el("p", { class: "n-nota" }, "Los cuatro pelean igual: cambian su aspecto, su hoja y su sonido."),
        el("label", { class: "n-tunombre" }, el("span", { class: "n-rotulo" }, "TU NOMBRE"), nombre)),
      panel("n-suarma", "Su arma propia", rotulo("SU ARMA PROPIA"),
        el("b", { class: "n-suarma-nombre" }, hojaName(skin.id)),
        el("img", { class: "n-suarma-foto", alt: hojaName(skin.id), src: `${UI}menu/filo-${skin.id}.webp` }),
        dato("Tecla", String(HOJA_SLOT + 1)), ...NOMBRES_GOLPE.map((n, i) => dato(n, danoGolpe(i))),
        el("p", { class: "n-nota abajo" }, "Clic tras clic encadena los tres. Con dos golpes cae un rival.")),
      el("div", { class: "n-dioses", role: "radiogroup", "aria-label": "Elegir dios" }, ...cartas),
    );
  }

  // ---------- ARMAS ----------
  /** Armas del tipo elegido, en orden: la colección zodiacal y luego las demás por tipo (en cada uno, primero las clásicas). */
  const lista = () => {
    const vale = (w: { category: string }) => filtro === "all" || filtro === w.category;
    return [...ZODIACO.filter(vale), ...CATS.flatMap((c) => [false, true].flatMap((fut) => WEAPON_MODELS.filter((w) => !w.lema && w.category === c && w.futuristic === fut && vale(w))))].map((w) => w.id);
  };
  const paginaDe = (id: string) => Math.max(0, Math.floor(lista().indexOf(id) / POR_PAGINA));
  const tipoDe = (id: string) => { const m = weaponModel(id)!; return m.lema ? `${CATEGORY_NAMES[m.category]} zodiacal · «${m.lema}»` : `${CATEGORY_NAMES[m.category]}${m.futuristic ? " · energía" : ""}`; };
  const enRanura = (i: number) => { ranura = i; if (i !== HOJA_SLOT) { mira = state.loadout[i]; filtro = "all"; pagina = paginaDe(mira); } render(); };
  const ponFiltro = (k: string) => {
    if (k === filtro) return;
    filtro = k; pagina = 0;
    const ids = lista();
    if (ranura !== HOJA_SLOT && !ids.includes(mira)) mira = ids.includes(state.loadout[ranura]) ? state.loadout[ranura] : ids[0];
    if (ids.includes(mira)) pagina = paginaDe(mira);
    render();
  };
  /** Ver un arma en las manos del dios y sus datos; para llevarla hay que equiparla. */
  const inspecciona = (id: string) => {
    if (ranura === HOJA_SLOT) ranura = 0;
    else if (id === mira) return;
    mira = id;
    armas?.marca(); muestraDios();
  };
  const equipa = () => {
    if (ranura === HOJA_SLOT || state.loadout[ranura] === mira) return;
    // las dos no pueden ser la misma: si ya va en la otra ranura, se intercambian
    const o = 1 - ranura;
    if (state.loadout[o] === mira) state.loadout[o] = state.loadout[ranura];
    state.loadout[ranura] = mira;
    guarda(); armas?.marca();
  };

  function arsenal() {
    const ids = lista(), paginas = Math.max(1, Math.ceil(ids.length / POR_PAGINA));
    const tipos = el("div", { class: "n-tipos", role: "tablist", "aria-label": "Tipo de arma" }, ...TIPOS.map(([k, n]) =>
      boton("n-tipo", () => ponFiltro(k), { role: "tab", "aria-selected": String(k === filtro) }, n)));
    const rejilla = el("div", { class: "n-rejilla" });
    const cual = el("span", { "aria-live": "polite" });
    const antes = paso("izq", "Página anterior", () => pasa(-1)), despues = paso("der", "Página siguiente", () => pasa(1));
    const tarjeta = (id: string) => {
      const m = weaponModel(id)!;
      const b = boton("n-carta n-marco", () => inspecciona(id), { "data-id": id, title: `${m.name}: clic para verla, doble clic para equiparla` }, miniatura(id), el("b", {}, m.name), el("small", {}));
      b.addEventListener("dblclick", equipa);
      return b;
    };
    const pinta = (d: number) => {
      pagina = Math.max(0, Math.min(paginas - 1, pagina));
      rejilla.replaceChildren(...ids.slice(pagina * POR_PAGINA, (pagina + 1) * POR_PAGINA).map(tarjeta));
      rejilla.classList.remove("va", "viene");
      if (d) { void rejilla.offsetWidth; rejilla.classList.add(d > 0 ? "va" : "viene"); }
      cual.textContent = `Página ${pagina + 1} de ${paginas}`;
      antes.disabled = pagina === 0; despues.disabled = pagina >= paginas - 1;
      marca();
    };
    const pasa = (d: number) => { const a = Math.max(0, Math.min(paginas - 1, pagina + d)); if (a === pagina) return; pagina = a; pinta(d); };

    const ficha = panel("n-ficha", "El arma que miras");
    const ranuras = el("div", { class: "n-ranuras", role: "group", "aria-label": "Tu equipo" });
    const marca = () => {
      for (const c of rejilla.children as Iterable<HTMLElement> & HTMLCollection) {
        const id = (c as HTMLElement).dataset.id!, en = state.loadout.indexOf(id);
        c.setAttribute("aria-pressed", String(ranura !== HOJA_SLOT && id === mira));
        c.classList.toggle("puesta", en >= 0);
        c.lastElementChild!.textContent = en >= 0 ? `Equipada en ${en + 1}` : CATEGORY_NAMES[weaponModel(id)!.category];
      }
      ranuras.replaceChildren(...[0, 1, HOJA_SLOT].map((i) => {
        const hoja = i === HOJA_SLOT, nombre = hoja ? hojaName(state.look.skin) : weaponModel(state.loadout[i])?.name ?? "";
        return boton("n-ranura n-marco", () => enRanura(i), { "aria-pressed": String(i === ranura) },
          el("small", {}, hoja ? `Tecla ${i + 1} · siempre contigo` : `Tecla ${i + 1} · arma ${i + 1}`),
          hoja ? el("img", { class: "n-mini", alt: "", src: `${UI}menu/filo-${state.look.skin}.webp` }) : miniatura(state.loadout[i]), el("b", {}, nombre));
      }));
      pintaFicha();
    };
    const pintaFicha = () => {
      const hoja = ranura === HOJA_SLOT, mia = hoja ? "" : state.loadout[ranura], puesta = hoja || mia === mira;
      const suyas = bars(hoja ? HOJA : weaponStats(mira)), mias = puesta ? null : bars(weaponStats(mia));
      const barra = ([nombre, v]: [string, number], i: number) => {
        const lleno = el("i"), pista = el("span", { class: "n-barra-pista" }, lleno);
        lleno.style.width = `${Math.max(2, Math.round(v * 100))}%`;
        if (mias) { const u = el("u"); u.style.left = `${Math.round(mias[i][1] * 100)}%`; pista.append(u); }
        return el("div", { class: "n-barra" }, el("span", {}, nombre), pista);
      };
      const otra = !puesta && state.loadout[1 - ranura] === mira;
      const b = boton(`n-equipar n-marco${puesta ? " puesta" : ""}`, equipa, {}, hoja ? "SIEMPRE EQUIPADA" : puesta ? `EQUIPADA EN ${ranura + 1}` : `EQUIPAR EN ${ranura + 1}`);
      b.disabled = puesta;
      ficha.replaceChildren(
        el("h2", {}, hoja ? hojaName(state.look.skin) : weaponModel(mira)!.name),
        el("span", { class: "n-ficha-tipo" }, hoja ? "Cuerpo a cuerpo · siempre contigo" : tipoDe(mira)),
        el("div", { class: "n-barras" }, ...suyas.map(barra)),
        el("p", { class: "n-ficha-nota" }, mias ? `Marca blanca: tu ${weaponModel(mia)!.name}` : ""),
        el("p", { class: "n-ficha-texto" }, hoja ? `La llevan todos en la tecla ${HOJA_SLOT + 1}. Clic tras clic encadena tres golpes: ${danoGolpe(0)}, ${danoGolpe(1)} y ${danoGolpe(2)}. Con ella corres un ${Math.round((HOJA.speedK - 1) * 100)} % más rápido.`
          : describe(mira) + (otra ? ` La llevas en la ${2 - ranura}: al equiparla aquí, se intercambian.` : "")),
        b);
    };

    // la rueda del ratón pasa páginas (una por gesto, también con panel táctil) y deslizar el dedo también
    let suma = 0, ultima = 0, tocaX = NaN;
    rejilla.addEventListener("wheel", (e) => {
      e.preventDefault();
      suma += Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      const t = performance.now();
      if (Math.abs(suma) >= 40 && t - ultima > 320) { pasa(Math.sign(suma)); suma = 0; ultima = t; }
      else if (t - ultima > 600) suma *= 0.5;
    }, { passive: false });
    rejilla.addEventListener("touchstart", (e) => { tocaX = e.touches[0].clientX; }, { passive: true });
    rejilla.addEventListener("touchend", (e) => { const dx = e.changedTouches[0].clientX - tocaX; if (Math.abs(dx) > 60) pasa(dx < 0 ? 1 : -1); tocaX = NaN; });

    pinta(0);
    armas = { pagina: (d) => pasa(d), marca, columnas: () => Math.max(1, getComputedStyle(rejilla).gridTemplateColumns.split(" ").length) };
    pantalla.append(cabecera("armas"), escena,
      panel("n-arsenal", "Todas las armas", tipos, rejilla, el("div", { class: "n-paginas" }, antes, cual, despues)),
      ficha, ranuras);
  }

  // teclado en ARMAS: flechas para moverse, Enter para equipar, Q/E para el tipo de arma y 1, 2, 3 para la ranura
  document.addEventListener("keydown", (e) => {
    if (root.classList.contains("hidden") || e.altKey || e.ctrlKey || e.metaKey || root.querySelector('[role="dialog"]')) return;
    const t = e.target as HTMLElement | null;
    if (e.key === "Escape" && tab !== "jugar") { go("jugar"); return; }
    if (tab !== "armas" || (t && /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName))) return;
    const ids = lista(), en = Math.max(0, ids.indexOf(mira)), columnas = armas?.columnas() ?? 3;
    let a = -1;
    switch (e.key) {
      case "ArrowRight": a = en + 1; break;
      case "ArrowLeft": a = en - 1; break;
      case "ArrowDown": a = en + columnas; break;
      case "ArrowUp": a = en - columnas; break;
      case "PageDown": armas?.pagina(1); e.preventDefault(); return;
      case "PageUp": armas?.pagina(-1); e.preventDefault(); return;
      case "Enter":
        if (t && t.tagName === "BUTTON" && !t.classList.contains("n-carta")) return;
        e.preventDefault(); equipa();
        return;
      case "q": case "Q": case "e": case "E": {
        const k = TIPOS.findIndex(([x]) => x === filtro);
        ponFiltro(TIPOS[(k + (e.key.toLowerCase() === "e" ? 1 : -1) + TIPOS.length) % TIPOS.length][0]);
        return;
      }
      case "1": case "2": case "3": enRanura(Number(e.key) - 1); return;
      default: return;
    }
    e.preventDefault();
    // si el arma que se mira está en otra página, las flechas empiezan por la que se está viendo
    if (Math.floor(en / POR_PAGINA) !== pagina) a = pagina * POR_PAGINA;
    if (a < 0 || a >= ids.length) return;
    inspecciona(ids[a]);
    const p = Math.floor(a / POR_PAGINA);
    if (p !== pagina) armas?.pagina(p - pagina);
    pantalla.querySelector<HTMLElement>(`.n-carta[data-id="${ids[a]}"]`)?.focus({ preventScroll: true });
  });

  // ---------- AJUSTES ----------
  function ajustes() {
    const control = (nombre: string, k: "sens" | "volume" | "music", min: number, max: number, texto: (v: number) => string) => {
      const barra = el("input", { type: "range", class: "n-rango", min: String(min), max: String(max), step: "0.05", value: String(state.settings[k]) });
      const valor = el("output", {});
      const pinta = () => { valor.textContent = texto(state.settings[k]); barra.style.setProperty("--lleno", `${((state.settings[k] - min) / (max - min)) * 100}%`); };
      barra.addEventListener("input", () => { state.settings[k] = parseFloat(barra.value); pinta(); guarda(); opts.onSettings(state.settings); });
      pinta();
      return el("label", { class: "n-control" }, el("span", {}, nombre), valor, barra);
    };
    const pct = (v: number) => `${Math.round(v * 100)} %`;
    const calidades = el("div", { id: "quality", class: "n-calidades", role: "group", "aria-label": "Calidad gráfica" }, ...CALIDADES.map(([id, nombre, texto]) =>
      boton("n-calidad n-marco", () => { if (id !== opts.quality) opts.onQuality(id); }, { "data-q": id, "aria-pressed": String(id === opts.quality) }, el("b", {}, nombre), el("span", {}, texto))));
    const g = opts.gpu, ayuda = !g ? "" : g.software ? NO_GPU_HELP : !g.name ? HIDDEN_GPU_HELP : g.integrated ? IGPU_HELP : "";
    const tarjeta = g ? el("div", { class: `n-tarjeta${g.software ? " mal" : ""}` },
      el("div", {}, el("span", {}, "Tarjeta gráfica"), el("b", { title: g.name }, g.name ? nombreTarjeta(g.name) : g.software ? "Ninguna: dibuja el procesador" : "Oculta por el navegador")),
      ayuda ? el("p", {}, ayuda) : null) : null;
    pantalla.append(cabecera("ajustes"),
      el("div", { class: "n-dos" },
        panel("n-ajustes", "Ratón, sonido y gráficos", rotulo("RATÓN Y SONIDO"),
          el("div", { class: "n-controles" },
            control("Sensibilidad del ratón", "sens", 0.3, 2.5, (v) => `${v.toFixed(2)}×`),
            control("Volumen de efectos", "volume", 0, 1, pct),
            control("Volumen de música", "music", 0, 1, pct)),
          rotulo("GRÁFICOS"), calidades, tarjeta),
        panel("n-teclas", "Controles", rotulo("CONTROLES"),
          el("div", { class: "n-lista" }, ...CONTROLES.map(([nombre, teclas]) => el("div", {}, el("span", {}, nombre), el("span", {}, ...teclas.map((t) => el("kbd", {}, t)))))))),
      el("p", { class: "n-pie" }, "Todo se guarda solo. También los tienes en el menú de pausa, con Esc."));
  }

  // ---------- CRÉDITOS ----------
  function creditos() {
    const caja = el("div", { class: "n-rueda" }, el("p", { class: "n-nota" }, "Neonstrike usa modelos, sonidos y música que sus autores compartieron con licencias libres. Gracias a todos."));
    pantalla.append(cabecera("creditos"), panel("n-creditos", "Créditos", caja));
    import("./credits")
      .then(({ creditsContent }) => { if (caja.isConnected) caja.append(creditsContent()); })
      .catch((e) => { console.error(e); caja.append(el("p", { class: "n-nota" }, "No se pudieron cargar los créditos.")); });
  }

  // ---------- Pantalla en curso ----------
  /** Pantallas en las que se ve al dios. */
  const conDios = () => tab === "jugar" || tab === "personaje" || tab === "armas";
  /** El dios elegido; en ARMAS, con lo que se está mirando en las manos; en las demás, sin armas. */
  const muestraDios = () => {
    vista3d.libre = tab !== "jugar";
    void vista3d.muestra(state.look.skin, tab !== "armas" ? null : ranura === HOJA_SLOT ? "hoja" : { arma: mira }).catch((e) => console.error(e));
  };
  function render() {
    root.dataset.tab = tab;
    root.toggleAttribute("data-online", isOnline(tab));
    armas = null;
    pantalla.replaceChildren();
    ponFondo(tab === "jugar" ? "fondo" : tab === "personaje" ? state.look.skin : tab === "armas" ? "armas" : "ajustes");
    if (tab === "jugar") entrada();
    else if (tab === "personaje") personaje();
    else if (tab === "armas") arsenal();
    else if (tab === "ajustes") ajustes();
    else if (tab === "creditos") creditos();
    else pantalla.append(cabecera(tab));
    if (isOnline(tab)) pantalla.append(avisos); // también se entra a jugar desde las salas
    online.render();
    if (conDios()) { muestraDios(); if (visible) vista3d.start(); } else vista3d.stop();
  }

  // ---------- Entrar a jugar ----------
  let playing = false;
  /** Entra a jugar (con el mapa y el modo elegidos, o a la partida con ese id) mostrando el progreso en JUGAR. */
  async function play(roomId?: string) {
    if (playing) return;
    if (!state.name.trim()) state.name = "Jugador";
    guarda();
    error.textContent = "";
    // otro mapa: se carga con su pantalla de carga y se entra al terminar
    if (!roomId && mapa !== opts.mapId) { setBusy("Cargando el mapa…"); opts.onMap(mapa); return; }
    playing = true;
    setBusy("Conectando…");
    try { await opts.onPlay(state, roomId); }
    catch (e) {
      console.error(e);
      error.textContent = roomId ? "No se pudo entrar: la partida está llena o ya terminó." : "No se pudo conectar al servidor. ¿Está encendido?";
    }
    finally { playing = false; setBusy(null); }
  }
  function setBusy(texto: string | null) {
    ocupado = texto;
    pintaJugar();
    online.setBusy(texto);
  }

  const online = createOnline({
    root,
    pantalla,
    mapa: () => mapa,
    modo: () => state.modo,
    guestName: () => state.name.trim() || "Jugador",
    bots,
    setBots: (n) => { state.settings.bots = n; guarda(); },
    go: (t) => go(t as Tab),
    tab: () => tab,
    play,
    joinRoom: opts.onJoinRoom,
    inGame: opts.inGame,
    leaveGame: opts.leaveGame,
    onAccount: () => { if (tab === "jugar" || tab === "personaje") render(); },
  });
  render();

  return {
    show() { visible = true; root.classList.remove("hidden"); if (conDios()) vista3d.start(); online.backToMenu(); },
    hide() { visible = false; root.classList.add("hidden"); vista3d.stop(); online.gameStarted(); },
    setError(msg: string) { error.textContent = msg; },
    setBusy,
    /** Descarga con calma los fondos de las otras pantallas, para que abran al instante. */
    precarga() { for (const id of ["armas", "ajustes", state.look.skin, ...SKINS.map((s) => s.id)]) cargaFondo(id); },
    /** Abre una pantalla del menú (al volver de cambiar la calidad gráfica). */
    abre(t: Tab) { go(t); },
    play,
    online,
  };
}
