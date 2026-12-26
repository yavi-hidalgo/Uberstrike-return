// Menú principal "vestíbulo": el personaje en 3D sosteniendo su arma a la derecha, tu nombre, equipo y
// bots a la izquierda, y abajo tres fichas grandes (Jugar, Arsenal, Ajustes). Todo se guarda en el navegador.
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import {
  CATEGORY_NAMES, MELEE_STYLES, SLOT_MELEE, SLOT_PRIMARY, SLOT_PRIMARY2, WEAPON_MODELS, validLoadout, weaponModel, weaponStats, type Category, type Loadout, type WeaponStats,
} from "../../shared/src/weapons";
import { SKINS, validLook, type Look } from "../../shared/src/gear";
import { MAX_HP } from "../../shared/src/constants";
import { MAPS, PLAYABLE_MAPS } from "../../shared/src/maps";
import { buildCharacter, loadSkin, type Character } from "./dioses";
import { weaponObject } from "./weaponmodels";
import { initKTX2 } from "./ktx";
import { ONLINE_TABS, account, createOnline, type OnlineTab } from "./enlinea";

export interface Settings { sens: number; volume: number; music: number; bots: number }
export interface MenuState { name: string; loadout: Loadout; look: Look; settings: Settings }

const store = {
  get: (k: string) => { try { return localStorage.getItem(`arena.${k}`); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(`arena.${k}`, v); } catch { /* sin almacenamiento */ } },
};
const num = (k: string, d: number) => { const v = parseFloat(store.get(k) ?? ""); return Number.isFinite(v) ? v : d; };

export function loadState(): MenuState {
  return {
    name: store.get("name") ?? "",
    loadout: validLoadout(store.get("primary"), store.get("primary2"), store.get("secondary"), store.get("melee")),
    look: validLook({ skin: store.get("skin") }),
    settings: { sens: num("sens", 1), volume: num("volume", 0.8), music: num("music", 0.5), bots: num("bots", 3) },
  };
}

function saveState(s: MenuState) {
  store.set("name", s.name);
  store.set("primary", s.loadout[0]); store.set("primary2", s.loadout[1]); store.set("secondary", s.loadout[2]); store.set("melee", s.loadout[3]);
  store.set("skin", s.look.skin);
  store.set("sens", String(s.settings.sens)); store.set("volume", String(s.settings.volume)); store.set("music", String(s.settings.music)); store.set("bots", String(s.settings.bots));
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: (Node | string | null)[]) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (k === "class") n.className = v; else n.setAttribute(k, v); }
  for (const c of kids) if (c != null) n.append(c);
  return n;
};

// ---------- Estadísticas en barras ----------
function bars(st: WeaponStats): [string, number][] {
  const dmg = st.projectile ? st.projectile.splash + st.damage * 0.3 : st.damage * st.pellets;
  const reach = st.meleeRange > 0 ? st.meleeRange / 3.2 * 0.12 : Math.min(1, (st.falloffMin >= 0.9 ? st.range : st.falloffEnd) / 220);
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
  if (st.meleeRange > 0) return `Arma blanca ${m.melee === "light" ? "ligera" : m.melee === "heavy" ? "pesada" : "media"}${m.meleeStyle ? `: ataca con ${MELEE_STYLES[m.meleeStyle].name}` : ""}. Daño ${st.damage}, ${rate} golpes por segundo, alcance ${st.meleeRange} m. Corres un ${Math.round((st.speedK - 1) * 100)} % más rápido con ella en la mano.`;
  if (st.projectile) return `Cañón de ${m.cannon === "plasma" ? "plasma" : "cohetes"}. Impacto directo ${st.damage}; la explosión hace hasta ${st.projectile.splash} en ${st.projectile.radius} m (también a ti). Cargador ${st.magazine}.`;
  if (m.cannon === "minigun") return `Minigun. Daño ${st.damage} por bala, ${rate} disparos por segundo, cargador ${st.magazine}. Te vuelve un ${Math.round((1 - st.speedK) * 100)} % más lento.`;
  if (m.cannon === "rail") return `Cañón de riel. Rayo instantáneo de ${st.damage} de daño (${st.headshotDamage} a la cabeza). Cargador ${st.magazine}, recarga lenta.`;
  const dmg = st.pellets > 1 ? `${st.pellets}×${st.damage}` : `${st.damage}`;
  const reach = st.energy ? "De energía: casi no pierde daño con la distancia y tiene poco retroceso."
    : st.falloffMin >= 1 ? "Daño completo a cualquier distancia." : `Daño completo hasta ${st.falloffStart} m; baja al ${Math.round(st.falloffMin * 100)} % desde ${st.falloffEnd} m.`;
  return `${CATEGORY_NAMES[m.category]}. Daño ${dmg}, ${rate} disparos por segundo, cargador ${st.magazine}. ${reach}${st.scope ? " Mira telescópica." : ""}`;
}

// ---------- Vista 3D (personaje o arma) ----------
class Preview {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(32, 1, 0.05, 50);
  private pivot = new THREE.Group();
  private char: Character | null = null;
  private charSkin = "";
  private weaponOnly = new THREE.Group();
  private spin = 0.5;
  private dragging = false;
  private token = 0;
  private mode: "character" | "weapon" = "character";
  private last = performance.now();
  running = false;

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    initKTX2(this.renderer);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.toneMappingExposure = 1.05;
    // sombras suaves del personaje sobre la plataforma
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    const pm = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.55;
    pm.dispose();
    // Iluminación de estudio: luz principal cálida arriba a la izquierda (con sombra), relleno frío
    // tenue al frente y dos luces de contorno detrás que separan la silueta del fondo
    const key = new THREE.DirectionalLight(0xfff1e0, 3.0); key.position.set(-1.6, 3.2, 2.6);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    Object.assign(key.shadow.camera, { left: -1.3, right: 1.3, top: 2.4, bottom: -0.3, near: 0.5, far: 8 });
    key.shadow.bias = -0.0004; key.shadow.normalBias = 0.02;
    const fill = new THREE.DirectionalLight(0xbcd2ff, 0.55); fill.position.set(2.4, 1.1, 2.6);
    const rimL = new THREE.DirectionalLight(0x8fd8ff, 1.9); rimL.position.set(-2.6, 2.2, -2.4);
    const rimR = new THREE.DirectionalLight(0xa8cfff, 1.7); rimR.position.set(2.6, 2.6, -2.2);
    this.scene.add(key, key.target, fill, rimL, rimR, new THREE.HemisphereLight(0x8fa8c8, 0x0c1220, 0.35));
    // plataforma
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.78, 0.05, 48), new THREE.MeshStandardMaterial({ color: 0x0f1c30, roughness: 0.55, metalness: 0.5 }));
    disc.position.y = -0.03;
    disc.receiveShadow = true;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.73, 0.01, 8, 64), new THREE.MeshBasicMaterial({ color: 0x3cc4ff }));
    ring.rotation.x = Math.PI / 2; ring.position.y = 0.005;
    this.pivot.add(disc, ring);
    this.scene.add(this.pivot, this.weaponOnly);
    canvas.addEventListener("pointerdown", (e) => { this.dragging = true; canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener("pointerup", () => { this.dragging = false; });
    canvas.addEventListener("pointermove", (e) => { if (this.dragging) this.spin += e.movementX * 0.01; });
  }

  async setCharacter(look: Look, weaponId: string) {
    const token = ++this.token;
    if (this.charSkin !== look.skin) {
      await loadSkin(look.skin);
      if (token !== this.token) return;
      if (this.char) this.pivot.remove(this.char.body);
      this.char = buildCharacter(look.skin);
      this.charSkin = look.skin;
      if (this.char) {
        this.char.body.rotation.y = Math.PI; // de frente a la cámara
        this.pivot.add(this.char.body);
      }
    }
    const w = await weaponObject(weaponId);
    if (token !== this.token) return;
    const cat = weaponModel(weaponId)?.category;
    this.char?.holdWeapon(w, cat === "melee" ? "melee" : cat === "pistol" ? "pistol" : "rifle");
  }

  async setWeapon(id: string) {
    const token = ++this.token;
    const w = await weaponObject(id);
    if (token !== this.token || !w) return;
    this.weaponOnly.clear();
    const size = new THREE.Box3().setFromObject(w).getSize(new THREE.Vector3());
    const k = 1.7 / Math.max(size.z, size.y * 2.2, 0.3);
    // el modelo va dentro de un soporte: así el giro "de lado" no se mezcla con los giros propios del modelo
    const holder = new THREE.Group();
    holder.add(w);
    holder.scale.setScalar(k);
    holder.rotation.y = Math.PI / 2;
    this.weaponOnly.add(holder);
  }

  setMode(mode: "character" | "weapon") { this.mode = mode; }

  private frame = () => {
    if (!this.running) return;
    const now = performance.now(), dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (w > 0 && h > 0) {
      if (this.canvas.width !== Math.round(w * this.renderer.getPixelRatio()) || this.canvas.height !== Math.round(h * this.renderer.getPixelRatio())) {
        this.renderer.setSize(w, h, false);
        this.camera.aspect = w / h;
        this.camera.updateProjectionMatrix();
      }
      const char = this.mode === "character";
      if (!this.dragging) {
        // el personaje se balancea de tres cuartos mirando a la cámara; el arma gira entera
        if (char) this.spin += (0.45 + Math.sin(now / 2600) * 0.3 - this.spin) * Math.min(1, dt * 1.5);
        else this.spin += dt * 0.35;
      }
      this.pivot.visible = char;
      this.weaponOnly.visible = !char;
      // la cámara se aleja si la vista es estrecha, para que el personaje o el arma quepan a lo ancho
      const halfW = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * this.camera.aspect;
      if (char) {
        this.pivot.rotation.y = this.spin;
        this.char?.update(dt, { speed: 0 });
        // entero en el cuadro: de la plataforma a la punta de la corona o el halo
        const d = Math.max(1.07 / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)), 0.95 / halfW) + 0.08;
        this.camera.position.set(0, 1.35, d);
        this.camera.lookAt(0, 0.89, 0);
      } else {
        this.weaponOnly.rotation.y = this.spin;
        // lo más cerca posible sin que el arma (1,7 m de largo al girar) se salga por los lados ni por arriba
        const d = Math.max(2.1, 1.0 / halfW, 0.62 / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)));
        this.camera.position.set(0, 0.35 * d / 3.2, d);
        this.camera.lookAt(0, 0, 0);
      }
      this.renderer.render(this.scene, this.camera);
    }
    requestAnimationFrame(this.frame);
  };

  start() { if (this.running) return; this.running = true; this.last = performance.now(); requestAnimationFrame(this.frame); }
  stop() { this.running = false; }
}

// ---------- Miniaturas (se dibujan una a una cuando la ficha entra en pantalla) ----------
class Thumbs {
  private renderer: THREE.WebGLRenderer | null = null;
  private scene = new THREE.Scene();
  private cache = new Map<string, string>();
  private queue: { key: string; make: () => Promise<THREE.Object3D | null>; view: "side" | "front"; done: (url: string) => void }[] = [];
  private busy = false;
  private io = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) { this.io.unobserve(e.target); (e.target as HTMLElement & { _load?: () => void })._load?.(); }
  }, { rootMargin: "200px" });

  attach(img: HTMLImageElement, key: string, make: () => Promise<THREE.Object3D | null>, view: "side" | "front") {
    const hit = this.cache.get(key);
    if (hit) { img.src = hit; return; }
    (img as HTMLImageElement & { _load?: () => void })._load = () => {
      this.queue.push({ key, make, view, done: (url) => { img.src = url; } });
      void this.pump();
    };
    this.io.observe(img);
  }

  private async pump() {
    if (this.busy) return;
    this.busy = true;
    while (this.queue.length) {
      const job = this.queue.shift()!;
      let url = this.cache.get(job.key);
      if (!url) {
        try { url = await this.render(job); } catch { url = ""; }
        if (url) this.cache.set(job.key, url);
      }
      if (url) job.done(url);
      await new Promise((r) => setTimeout(r, 0)); // deja respirar a la página
    }
    this.busy = false;
  }

  private async render(job: { make: () => Promise<THREE.Object3D | null>; view: "side" | "front" }): Promise<string> {
    if (!this.renderer) {
      const c = document.createElement("canvas");
      c.width = 240; c.height = 150;
      this.renderer = new THREE.WebGLRenderer({ canvas: c, antialias: true, alpha: true, preserveDrawingBuffer: true });
      initKTX2(this.renderer);
      this.renderer.outputColorSpace = THREE.SRGBColorSpace;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      const pm = new THREE.PMREMGenerator(this.renderer);
      this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
      pm.dispose();
      const key = new THREE.DirectionalLight(0xffffff, 2.4); key.position.set(-1, 2, 2);
      this.scene.add(key);
    }
    const o = await job.make();
    if (!o) return "";
    const holder = new THREE.Group();
    holder.add(o);
    this.scene.add(holder);
    holder.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(holder), size = b.getSize(new THREE.Vector3()), ctr = b.getCenter(new THREE.Vector3());
    const dir = job.view === "side" ? new THREE.Vector3(1, 0.12, 0.25).normalize() : new THREE.Vector3(0.35, 0.15, 1).normalize();
    const span = job.view === "side" ? Math.max(size.z, size.y * 1.6) : Math.max(size.x * 1.6, size.y, size.z);
    const half = span * (job.view === "side" ? 0.35 : 0.56);
    const cam = new THREE.OrthographicCamera(-half * 1.6, half * 1.6, half, -half, 0.001, span * 40);
    cam.position.copy(ctr).addScaledVector(dir, span * 8);
    cam.lookAt(ctr);
    this.renderer.render(this.scene, cam);
    const url = this.renderer.domElement.toDataURL("image/webp", 0.85);
    this.scene.remove(holder);
    return url;
  }
}

// ---------- Menú ----------
export interface MenuOptions {
  mapId: string;
  quality: string;
  state: MenuState;
  /** Entra a jugar en el mapa cargado: a la partida con ese id o, sin id, a la partida rápida. */
  onPlay(state: MenuState, roomId?: string): Promise<void>;
  onMap(id: string): void;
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

type Tab = "jugar" | "armas" | "ajustes" | "creditos" | OnlineTab;
const isOnline = (t: Tab): t is OnlineTab => (ONLINE_TABS as string[]).includes(t);
// Ranuras del equipo (teclas 1 a 4 en partida): dos principales, pistola y arma blanca
const SLOT_NAMES = ["Principal 1", "Principal 2", "Pistola", "Arma blanca"];
const PRIMARY_CATS: Category[] = ["rifle", "smg", "shotgun", "sniper", "cannon"];
const SLOT_CATS: Category[][] = [PRIMARY_CATS, PRIMARY_CATS, ["pistol"], ["melee"]];
/** La otra ranura principal (o -1 si la ranura no es principal). */
const otherPrimary = (i: number): number => (i === SLOT_PRIMARY ? SLOT_PRIMARY2 : i === SLOT_PRIMARY2 ? SLOT_PRIMARY : -1);
const CATEGORY_PLURAL: Record<Category, string> = {
  rifle: "Rifles", smg: "Subfusiles", shotgun: "Escopetas", sniper: "Francotiradores", pistol: "Pistolas", melee: "Armas blancas", cannon: "Cañones",
};
const MELEE_WEIGHT: Record<string, string> = { light: "Ligera", medium: "Media", heavy: "Pesada" };
const BOT_STEPS = [0, 1, 2, 3, 4, 6, 8];
const QUALITY_NAMES: Record<string, string> = { low: "Baja", medium: "Media", high: "Alta" };
const MAP_MODE = "Todos contra todos";

const icon = (paths: string, size = 22) => {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("width", String(size)); s.setAttribute("height", String(size));
  s.setAttribute("fill", "none"); s.setAttribute("stroke", "currentColor"); s.setAttribute("stroke-width", "1.8");
  s.setAttribute("aria-hidden", "true");
  s.innerHTML = paths;
  return s;
};
const GEAR_ICON = '<circle cx="12" cy="12" r="3"></circle><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2"></path>';

/** Símbolo de cada elemento. */
const ELEMENTO: Record<string, string> = {
  fuego: '<path d="M12 2.5c.6 3.6 5.6 5.7 5.6 11.1a5.6 5.6 0 0 1-11.2 0c0-2.3 1.1-3.8 2.3-5 .2 1.5.8 2.4 1.7 2.9-.4-3.4.3-6.700 1.600-9z"></path><path d="M12 19.200a2.400 2.400 0 0 0 2.400-2.500c0-1.500-1.300-2.200-2.400-3.700-1.100 1.500-2.400 2.200-2.400 3.700a2.400 2.400 0 0 0 2.400 2.500z"></path>',
  aire: '<path d="M3 9h11.500a2.750 2.750 0 1 0-2.700-3.300"></path><path d="M3 13h15.300a2.750 2.750 0 1 1-2.700 3.300"></path><path d="M3 17h7.500a2.100 2.100 0 1 1-2.050 2.500"></path>',
  agua: '<path d="M12 3c3.200 4.200 6 7.200 6 11a6 6 0 0 1-12 0c0-3.800 2.800-6.800 6-11z"></path><path d="M9 14.500a3 3 0 0 0 3 3"></path>',
  tierra: '<path d="M12 3l4 6v9l-4 3-4-3V9z"></path><path d="M8 9l4 2.500L16 9M12 11.500V21"></path><path d="M8 13l-4 2v3.500l4 .5M16 13l4 2v3.500l-4 .5"></path>',
};

/**
 * Menú "vestíbulo": a la izquierda tu nombre en grande, tu equipo y los bots; a la derecha el personaje
 * en 3D sosteniendo su arma; abajo tres fichas grandes (Jugar con el mapa, Arsenal y Ajustes).
 * Arsenal y Ajustes abren su panel a la izquierda sin salir del vestíbulo.
 */
export function createMenu(root: HTMLElement, opts: MenuOptions) {
  const state = opts.state;
  const thumbs = new Thumbs();
  let tab: Tab = "jugar";
  let slot = 0;
  let focusWeapon = state.loadout[0];
  // Arsenal: pestaña de tipo de arma y página que se está viendo (la lista va por páginas, sin barra de desplazamiento)
  let filter = "all";
  let page = 0;
  let perPage = 8;
  let pageCols = 4;
  let arsenal: { fill(dir: number): void; mark(): void; dispose(): void } | null = null;

  root.replaceChildren();
  const canvas = el("canvas", { id: "preview", "aria-label": "Vista 3D: arrastra para girar" });
  const preview = new Preview(canvas);
  const stage = el("div", { class: "m-stage" }, canvas);
  const stageInfo = el("div", { class: "m-stage-info" });
  stage.append(stageInfo);

  // los cuatro dioses, bajo el personaje: al elegir uno se ve al momento y queda guardado
  const dioses = el("div", { class: "m-dioses", role: "radiogroup", "aria-label": "Tu personaje" });
  const botones = SKINS.map((s) => {
    const b = el("button", { type: "button", role: "radio", class: "m-dios" }, icon(ELEMENTO[s.id] ?? "", 26), el("span", {}, s.name));
    b.style.setProperty("--elem", s.color);
    b.addEventListener("click", () => elige(s.id));
    b.addEventListener("keydown", (e) => {
      const d = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
      if (!d) return;
      e.preventDefault();
      const i = (SKINS.findIndex((x) => x.id === state.look.skin) + d + SKINS.length) % SKINS.length;
      elige(SKINS[i].id); botones[i].focus();
    });
    return b;
  });
  const marcaDios = () => botones.forEach((b, i) => {
    const on = SKINS[i].id === state.look.skin;
    b.classList.toggle("on", on); b.setAttribute("aria-checked", String(on)); b.tabIndex = on ? 0 : -1;
  });
  const elige = (id: string) => {
    if (state.look.skin === id) return;
    state.look = { skin: id };
    marcaDios(); saveState(state); refreshPreview();
  };
  dioses.append(...botones); marcaDios(); stage.append(dioses);

  // barra superior
  const qualityChip = el("button", { type: "button", class: "m-chipbtn" });
  const gearBtn = el("button", { type: "button", class: "m-iconbtn", "aria-label": "Ajustes" }, icon(GEAR_ICON, 20));
  const creditsBtn = el("button", { type: "button", class: "m-chipbtn" }, "Créditos");
  const top = el("header", { class: "m-top" },
    el("h1", { class: "m-logo" }, "NEON", el("span", {}, "STRIKE")),
    el("div", { class: "m-top-right" }, creditsBtn, qualityChip, gearBtn));
  let visible = false;

  // panel izquierdo (cambia según la sección)
  const left = el("section", { class: "m-left" });

  // fichas inferiores
  const error = el("div", { id: "menu-error", role: "alert" });
  const playBtn = el("button", { id: "join-btn", type: "button", class: "m-play" });
  const playLabel = el("span", { class: "m-play-label" }, "Jugar");
  const playMap = el("span", { class: "m-play-map" });
  playBtn.append(playLabel, playMap);
  const mapImg = el("img", { class: "m-tile-img", alt: "", src: `${import.meta.env.BASE_URL}assets/ui/map_${opts.mapId}.jpg` });
  mapImg.addEventListener("error", () => mapImg.remove());
  const mapBtn = el("button", { type: "button", class: "m-mapbtn", "aria-haspopup": "true" }, "Cambiar mapa");
  const mapMenu = el("div", { class: "m-mapmenu hidden", role: "menu" });
  for (const id of PLAYABLE_MAPS) {
    const b = el("button", { type: "button", role: "menuitem", class: id === opts.mapId ? "on" : "" },
      el("img", { alt: "", src: `${import.meta.env.BASE_URL}assets/ui/map_${id}.jpg` }), el("span", {}, MAPS[id].name));
    b.addEventListener("click", () => { mapMenu.classList.add("hidden"); if (id !== opts.mapId) opts.onMap(id); });
    mapMenu.append(b);
  }
  mapBtn.addEventListener("click", (e) => { e.stopPropagation(); mapMenu.classList.toggle("hidden"); });
  document.addEventListener("click", () => mapMenu.classList.add("hidden"));
  const playTile = el("div", { class: "m-tile m-tile-play" }, mapImg, playBtn, mapBtn, mapMenu);

  const armsImg = el("img", { class: "m-tile-weapon", alt: "", width: "240", height: "150" });
  const armsSub = el("span", { class: "m-tile-sub" });
  const armsTile = el("button", { type: "button", class: "m-tile m-tile-nav", "data-tab": "armas" },
    armsImg, el("span", { class: "m-tile-text" }, el("span", { class: "m-tile-title" }, "Arsenal"), armsSub));
  const setTile = el("button", { type: "button", class: "m-tile m-tile-nav", "data-tab": "ajustes" },
    el("span", { class: "m-tile-icon" }, icon(GEAR_ICON, 54)),
    el("span", { class: "m-tile-text" }, el("span", { class: "m-tile-title" }, "Ajustes"), el("span", { class: "m-tile-sub" }, "Ratón, volumen y gráficos")));
  const tiles = el("nav", { class: "m-tiles", "aria-label": "Menú principal" }, playTile, armsTile, setTile);

  root.append(stage, top, left, tiles, error);
  // sin aceleración por hardware el juego es injugable: se avisa a la vista, no solo en Ajustes
  if (opts.gpu?.software) top.after(el("div", { class: "m-gpu-banner", role: "alert" }, "⚠ " + NO_GPU_HELP));

  const go = (t: Tab) => { tab = tab === t && t !== "jugar" && !isOnline(t) ? "jugar" : t; render(); };
  armsTile.addEventListener("click", () => go("armas"));
  setTile.addEventListener("click", () => go("ajustes"));
  gearBtn.addEventListener("click", () => go("ajustes"));
  qualityChip.addEventListener("click", () => go("ajustes"));
  creditsBtn.addEventListener("click", () => go("creditos"));

  const refreshPreview = () => {
    if (tab === "armas") { preview.setMode("weapon"); void preview.setWeapon(focusWeapon); }
    else { preview.setMode("character"); void preview.setCharacter(state.look, state.loadout[slot] ?? state.loadout[0]); }
  };
  const refreshTiles = () => {
    playMap.textContent = `${MAPS[opts.mapId]?.name ?? ""} · ${MAP_MODE}`;
    thumbs.attach(armsImg, `w:${state.loadout[0]}`, () => weaponObject(state.loadout[0]), "side");
    armsSub.textContent = state.loadout.map((id) => weaponModel(id)?.name ?? "").join(" · ");
    qualityChip.replaceChildren("Calidad ", el("b", {}, QUALITY_NAMES[opts.quality] ?? opts.quality));
    tiles.querySelectorAll<HTMLElement>(".m-tile-nav").forEach((b) => {
      const on = b.dataset.tab === tab;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
  };
  const change = () => { saveState(state); refreshPreview(); refreshTiles(); };

  /** Barras de estadísticas; con `vs`, una marca blanca enseña dónde queda el arma que llevas equipada. */
  function statBars(id: string, vs?: string) {
    const box = el("div", { class: "m-bars" });
    const other = vs && vs !== id ? bars(weaponStats(vs)) : null;
    bars(weaponStats(id)).forEach(([label, v], i) => {
      const fill = el("i"); fill.style.width = `${Math.round(v * 100)}%`;
      const track = el("b", {}, fill);
      if (other) {
        const o = other[i][1];
        const mark = el("u"); mark.style.left = `${Math.round(o * 100)}%`;
        track.append(mark);
        if (Math.abs(v - o) > 0.02) fill.classList.add(v > o ? "up" : "down");
      }
      box.append(el("div", { class: "m-bar" }, el("span", {}, label), track));
    });
    return box;
  }

  const equip = (id: string) => {
    if (state.loadout[slot] === id) return;
    // las dos principales no pueden ser la misma: si ya va en la otra, se intercambian
    const o = otherPrimary(slot);
    if (o >= 0 && state.loadout[o] === id) state.loadout[o] = state.loadout[slot];
    state.loadout[slot] = id;
    focusWeapon = id;
    change();
    arsenal?.mark();
    showWeaponInfo();
  };
  /** Ver el arma en 3D y sus estadísticas (al hacer clic o con las flechas; pasar el ratón no basta). */
  const inspect = (id: string) => {
    if (focusWeapon === id) return;
    focusWeapon = id;
    void preview.setWeapon(id);
    arsenal?.mark();
    showWeaponInfo();
  };

  function weaponCard(id: string) {
    const m = weaponModel(id)!;
    const img = el("img", { alt: "", width: "240", height: "150", loading: "lazy" });
    thumbs.attach(img, `w:${id}`, () => weaponObject(id), "side");
    const tag = m.category === "melee" ? MELEE_WEIGHT[m.melee ?? "medium"] : CATEGORY_NAMES[m.category];
    const b = el("button", { type: "button", class: "m-card", "data-id": id, title: `${m.name}: clic para ver · doble clic para equipar` },
      img,
      el("span", { class: "m-card-badge" }, "Equipada"),
      m.futuristic ? el("span", { class: "m-card-fut", title: "Arma de energía" }, "⚡") : null,
      el("span", { class: "m-card-name" }, m.name),
      el("span", { class: "m-card-sub" }, tag));
    b.addEventListener("click", () => inspect(id));
    b.addEventListener("dblclick", () => equip(id));
    return b;
  }

  function showWeaponInfo() {
    const m = weaponModel(focusWeapon);
    stageInfo.replaceChildren();
    if (tab !== "armas" || !m) return;
    const equipped = state.loadout[slot] === focusWeapon;
    const cur = weaponModel(state.loadout[slot]);
    const action = equipped
      ? el("span", { class: "m-equipped" }, `✓ Equipada · ${SLOT_NAMES[slot]}`)
      : el("button", { type: "button", class: "m-equip" }, `Equipar · ${SLOT_NAMES[slot]}`);
    if (!equipped) action.addEventListener("click", () => equip(focusWeapon));
    const o = otherPrimary(slot);
    const swap = !equipped && o >= 0 && state.loadout[o] === focusWeapon;
    stageInfo.append(
      el("div", { class: "m-info-head" },
        el("div", {}, el("h2", {}, m.name),
          el("p", { class: "m-info-sub" }, `${CATEGORY_NAMES[m.category]}${m.futuristic ? " · energía" : ""}${m.author ? ` · modelo de ${m.author}` : ""}`)),
        action),
      statBars(focusWeapon, state.loadout[slot]),
      ...(!equipped && cur ? [el("p", { class: "m-info-vs" }, el("u"), `marca blanca: tu ${cur.name}`)] : []),
      ...(swap && cur ? [el("p", { class: "m-info-vs" }, `Ya la llevas de ${SLOT_NAMES[o].toLowerCase()}: al equiparla, la ${cur.name} pasa a esa ranura.`)] : []),
      el("p", { class: "m-info-text" }, describe(focusWeapon)),
    );
  }

  /** Armas que se ven en la pestaña actual del Arsenal, en orden: por tipo, primero las clásicas. */
  function arsenalList(): string[] {
    const out: string[] = [];
    for (const cat of SLOT_CATS[slot]) {
      for (const fut of [false, true]) {
        for (const w of WEAPON_MODELS) {
          if (w.category !== cat || w.futuristic !== fut) continue;
          if (filter !== "all" && (slot === SLOT_MELEE ? (w.melee ?? "medium") !== filter : w.category !== filter)) continue;
          out.push(w.id);
        }
      }
    }
    return out;
  }

  /** Pestañas de la ranura: tipos de arma para la principal y peso para las armas blancas. */
  function arsenalFilters(): [string, string][] {
    if (otherPrimary(slot) >= 0) return [["all", "Todas"], ...PRIMARY_CATS.map((c): [string, string] => [c, CATEGORY_PLURAL[c]])];
    if (slot === SLOT_MELEE) return [["all", "Todas"], ["light", "Ligeras"], ["medium", "Medias"], ["heavy", "Pesadas"]];
    return [];
  }

  const back = () => {
    const b = el("button", { type: "button", class: "m-back", title: "Volver" }, "←", el("span", {}, " Volver"));
    b.addEventListener("click", () => { tab = "jugar"; render(); });
    return b;
  };

  function renderLobby() {
    const acct = account();
    let name: HTMLElement;
    if (acct) {
      // con cuenta se juega con el nombre de la cuenta
      name = el("div", { class: "m-bigname m-acctname", title: "Tu nombre de cuenta" }, acct.name);
    } else {
      const input = el("input", { id: "name", class: "m-bigname", maxlength: "16", autocomplete: "nickname", placeholder: "Jugador", value: state.name, "aria-label": "Tu nombre" });
      input.addEventListener("input", () => { state.name = input.value; saveState(state); });
      name = input;
    }
    const chips = el("div", { class: "m-chips" }, el("span", { class: "m-chip" }, "Vida ", el("b", {}, String(MAX_HP))));
    state.loadout.forEach((id, i) => {
      const c = el("button", { type: "button", class: "m-chip m-chip-btn", title: `Cambiar ${SLOT_NAMES[i].toLowerCase()}` }, `${i + 1} · ${weaponModel(id)?.name ?? ""}`);
      c.addEventListener("click", () => setSlot(i));
      chips.append(c);
    });
    const count = el("output", { class: "m-bots-n" }, String(state.settings.bots));
    const step = (d: number) => {
      const i = BOT_STEPS.findIndex((n) => n >= state.settings.bots);
      const next = BOT_STEPS[Math.max(0, Math.min(BOT_STEPS.length - 1, (i < 0 ? BOT_STEPS.length - 1 : i) + d))];
      state.settings.bots = next; count.textContent = String(next); saveState(state);
    };
    const minus = el("button", { type: "button", class: "m-step", "aria-label": "Menos bots" }, "−");
    const plus = el("button", { type: "button", class: "m-step", "aria-label": "Más bots" }, "+");
    minus.addEventListener("click", () => step(-1));
    plus.addEventListener("click", () => step(1));
    left.append(
      el("p", { class: "m-eyebrow" }, acct ? `Nivel ${acct.level} · listo para combatir` : "Listo para combatir · invitado"),
      name,
      chips,
      el("div", { class: "m-bots" }, el("span", { class: "m-label" }, "Bots"), minus, count, plus,
        el("span", { class: "m-bots-hint" }, "rivales controlados por el juego")),
    );
  }

  function renderArsenal() {
    // Barra del equipo: una casilla por ranura con el arma que lleva (tecla 1 a 4 en partida)
    const slots = el("div", { class: "m-seg m-loadout" });
    SLOT_NAMES.forEach((n, i) => {
      const b = el("button", { type: "button", class: i === slot ? "on" : "" },
        el("small", {}, `${i + 1} · ${n.replace(/ \d$/, "")}`), el("span", {}));
      b.addEventListener("click", () => setSlot(i));
      slots.append(b);
    });
    const slotNames = () => [...slots.children].forEach((b, i) => {
      const name = weaponModel(state.loadout[i])?.name ?? "";
      b.lastElementChild!.textContent = name;
      b.setAttribute("title", `${SLOT_NAMES[i]}: ${name} (tecla ${i + 1} en partida)`);
    });
    const ids = arsenalList();
    const fl = arsenalFilters();
    const filters = el("div", { class: "m-tabs", role: "tablist" });
    for (const [key, label] of fl) {
      const n = key === "all" ? null : WEAPON_MODELS.filter((w) => slot === SLOT_MELEE ? w.category === "melee" && (w.melee ?? "medium") === key : w.category === key).length;
      const total = n ?? WEAPON_MODELS.filter((w) => SLOT_CATS[slot].includes(w.category)).length;
      const b = el("button", { type: "button", role: "tab", class: key === filter ? "on" : "", "aria-selected": key === filter ? "true" : "false", title: `${total} ${total === 1 ? "arma" : "armas"}` }, label);
      b.addEventListener("click", () => setFilter(key));
      filters.append(b);
    }
    const grid = el("div", { class: "m-grid" });
    const view = el("div", { class: "m-pageview" }, grid);
    const prev = el("button", { type: "button", class: "m-pagebtn", "aria-label": "Página anterior" }, icon('<path d="M15 5l-7 7 7 7"></path>', 18));
    const next = el("button", { type: "button", class: "m-pagebtn", "aria-label": "Página siguiente" }, icon('<path d="M9 5l7 7-7 7"></path>', 18));
    const dots = el("div", { class: "m-dots" });
    const hint = el("span", { class: "m-hint", title: "Clic: ver el arma · Rueda del ratón, ‹ › o las flechas: pasar · Q / E: cambiar de pestaña" },
      "Doble clic o ", el("kbd", {}, "Enter"), ": equipar");
    const pager = el("div", { class: "m-pager" }, prev, dots, next, hint);
    const pages = () => Math.max(1, Math.ceil(ids.length / perPage));

    const fill = (dir: number) => {
      page = Math.max(0, Math.min(pages() - 1, page));
      grid.replaceChildren(...ids.slice(page * perPage, page * perPage + perPage).map(weaponCard));
      grid.classList.remove("in-next", "in-prev");
      if (dir) { void grid.offsetWidth; grid.classList.add(dir > 0 ? "in-next" : "in-prev"); }
      dots.replaceChildren();
      for (let i = 0; i < pages(); i++) {
        const d = el("button", { type: "button", class: i === page ? "on" : "", "aria-label": `Página ${i + 1}` });
        d.addEventListener("click", () => turn(i - page));
        dots.append(d);
      }
      pager.classList.toggle("single", pages() < 2);
      prev.toggleAttribute("disabled", page === 0);
      next.toggleAttribute("disabled", page >= pages() - 1);
      mark();
    };
    const mark = () => {
      slotNames();
      grid.querySelectorAll<HTMLElement>(".m-card").forEach((c) => {
        const id = c.dataset.id!;
        c.classList.toggle("on", id === focusWeapon);
        const o = otherPrimary(slot);
        const other = o >= 0 && id === state.loadout[o];
        c.classList.toggle("equipped", id === state.loadout[slot] || other);
        c.classList.toggle("other", other);
        c.querySelector(".m-card-badge")!.textContent = other ? `En la ${o + 1}` : "Equipada";
        c.setAttribute("aria-pressed", id === focusWeapon ? "true" : "false");
      });
    };
    const turn = (d: number) => {
      const to = Math.max(0, Math.min(pages() - 1, page + d));
      if (to === page) return;
      page = to;
      fill(d);
    };
    prev.addEventListener("click", () => turn(-1));
    next.addEventListener("click", () => turn(1));

    // la rueda del ratón pasa páginas (una por gesto, también con touchpad)
    let acc = 0, lastTurn = 0;
    view.addEventListener("wheel", (e) => {
      e.preventDefault();
      acc += Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      const now = performance.now();
      if (Math.abs(acc) >= 40 && now - lastTurn > 320) { turn(Math.sign(acc)); acc = 0; lastTurn = now; }
      else if (now - lastTurn > 600) acc *= 0.5;
    }, { passive: false });
    // deslizar el dedo a los lados también pasa página
    let touchX = NaN;
    view.addEventListener("touchstart", (e) => { touchX = e.touches[0].clientX; }, { passive: true });
    view.addEventListener("touchend", (e) => {
      const dx = e.changedTouches[0].clientX - touchX;
      if (Math.abs(dx) > 60) turn(dx < 0 ? 1 : -1);
      touchX = NaN;
    });

    // cuántas tarjetas caben sin desplazar: se mide la vista y una tarjeta
    const narrow = window.matchMedia("(max-width: 900px), (max-aspect-ratio: 1/1)");
    const measure = () => {
      const cs = getComputedStyle(grid);
      const cols = Math.max(1, cs.gridTemplateColumns.split(" ").filter(Boolean).length);
      const card = grid.firstElementChild as HTMLElement | null;
      if (!card) return;
      const gap = parseFloat(cs.rowGap) || 0;
      const rows = narrow.matches ? 2 : Math.max(1, Math.floor((view.clientHeight + gap) / (card.offsetHeight + gap)));
      if (cols * rows === perPage && cols === pageCols) return;
      perPage = cols * rows; pageCols = cols;
      const i = ids.indexOf(focusWeapon);
      if (i >= 0) page = Math.floor(i / perPage);
      fill(0);
    };
    const ro = new ResizeObserver(() => measure());
    ro.observe(view);

    const i = ids.indexOf(focusWeapon);
    page = i >= 0 ? Math.floor(i / perPage) : 0;
    arsenal = { fill, mark, dispose: () => ro.disconnect() };
    left.append(el("div", { class: "m-panel-head" }, back(), slots));
    if (fl.length) left.append(filters);
    left.append(view, pager);
    fill(0);
  }

  const setSlot = (i: number) => {
    if (i === slot && tab === "armas") return;
    slot = i; filter = "all"; focusWeapon = state.loadout[i]; tab = "armas"; render();
  };
  const setFilter = (key: string) => {
    if (key === filter) return;
    filter = key;
    const ids = arsenalList();
    if (!ids.includes(focusWeapon) && ids.length) { focusWeapon = ids.includes(state.loadout[slot]) ? state.loadout[slot] : ids[0]; }
    render();
  };

  // teclado en el Arsenal: flechas para moverse, Enter para equipar, Q/E para cambiar de pestaña, 1-4 de ranura
  document.addEventListener("keydown", (e) => {
    if (tab !== "armas" || root.classList.contains("hidden") || e.altKey || e.ctrlKey || e.metaKey) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA")) return;
    const ids = arsenalList();
    const at = Math.max(0, ids.indexOf(focusWeapon));
    let to = -1;
    switch (e.key) {
      case "ArrowRight": to = at + 1; break;
      case "ArrowLeft": to = at - 1; break;
      case "ArrowDown": to = at + pageCols; break;
      case "ArrowUp": to = at - pageCols; break;
      case "PageDown": to = Math.min(ids.length - 1, (page + 1) * perPage); break;
      case "PageUp": to = Math.max(0, (page - 1) * perPage); break;
      case "Enter":
        if (t && t.tagName === "BUTTON" && !t.classList.contains("m-card")) return;
        e.preventDefault();
        equip(focusWeapon);
        return;
      case "q": case "Q": case "e": case "E": {
        const fl = arsenalFilters();
        if (!fl.length) return;
        const k = fl.findIndex(([key]) => key === filter);
        setFilter(fl[(k + (e.key.toLowerCase() === "e" ? 1 : -1) + fl.length) % fl.length][0]);
        return;
      }
      case "1": case "2": case "3": case "4": setSlot(Number(e.key) - 1); return;
      default: return;
    }
    e.preventDefault();
    // si la seleccionada está en otra página, las flechas empiezan por la página que se está viendo
    if (e.key.startsWith("Arrow") && Math.floor(at / perPage) !== page) to = Math.min(ids.length - 1, page * perPage);
    if (to < 0 || to >= ids.length || to === at) return;
    inspect(ids[to]);
    const p = Math.floor(to / perPage);
    if (p !== page) { const d = p - page; page = p; arsenal?.fill(d); }
    left.querySelector<HTMLElement>(`.m-card[data-id="${ids[to]}"]`)?.focus({ preventScroll: true });
  });

  function renderSettings() {
    const range = (label: string, key: "sens" | "volume" | "music", min: number, max: number, stepv: number, fmt: (v: number) => string) => {
      const input = el("input", { type: "range", min: String(min), max: String(max), step: String(stepv), value: String(state.settings[key]) });
      const out = el("output", {}, fmt(state.settings[key]));
      input.addEventListener("input", () => { state.settings[key] = parseFloat(input.value); out.textContent = fmt(state.settings[key]); saveState(state); opts.onSettings(state.settings); });
      return el("label", { class: "m-field" }, el("span", {}, label), el("div", { class: "m-range" }, input, out));
    };
    const pct = (v: number) => `${Math.round(v * 100)} %`;
    const q = el("select", { id: "quality" });
    q.append(new Option("Baja: PCs modestos y portátiles", "low"), new Option("Media: sombras y brillo", "medium"), new Option("Alta: sombras suaves y antialiasing", "high"));
    q.value = opts.quality;
    q.addEventListener("change", () => opts.onQuality(q.value));
    left.append(
      el("div", { class: "m-panel-head" }, back(), el("h2", {}, "Ajustes")),
      el("div", { class: "m-panel" },
        range("Sensibilidad del ratón", "sens", 0.3, 2.5, 0.05, (v) => `${v.toFixed(2)}×`),
        range("Volumen de efectos", "volume", 0, 1, 0.05, pct),
        range("Volumen de música", "music", 0, 1, 0.05, pct),
        el("label", { class: "m-field" }, el("span", {}, "Calidad gráfica"), q),
        opts.gpu ? el("div", { class: "m-gpu" + (opts.gpu.software ? " bad" : "") },
          el("span", {}, "Tarjeta gráfica: "), el("b", {}, opts.gpu.name || (opts.gpu.software ? "ninguna (dibuja el procesador)" : "oculta por el navegador")),
          !opts.gpu.name && !opts.gpu.software ? el("p", { class: "m-gpu-tip" }, HIDDEN_GPU_HELP) : null,
          opts.gpu.software ? el("p", {}, NO_GPU_HELP) : opts.gpu.integrated ? el("p", { class: "m-gpu-tip" }, IGPU_HELP) : null) : null,
        el("h3", {}, "Controles"),
        el("div", { class: "controls" },
          el("div", {}, "W A S D moverse · Shift correr · Espacio saltar"),
          el("div", {}, "Corriendo, Ctrl o C: deslizarse"),
          el("div", {}, "Clic disparar · Clic derecho apuntar · R recargar"),
          el("div", {}, "1 2 3 4 o rueda del ratón: cambiar de arma"),
          el("div", {}, "Tab marcador · Esc pausa")),
        el("p", { class: "m-note" }, "Estos ajustes también están en el menú de pausa (Esc) durante la partida."),
        creditsLink()),
    );
  }

  function creditsLink() {
    const b = el("button", { type: "button", class: "m-linkbtn" }, "Créditos y licencias de modelos, sonidos y música");
    b.addEventListener("click", () => go("creditos"));
    return b;
  }

  function renderCredits() {
    const panel = el("div", { class: "m-panel" },
      el("p", { class: "m-note" }, "Neonstrike usa modelos, sonidos y música que sus autores compartieron con licencias libres. Gracias a todos."));
    left.append(el("div", { class: "m-panel-head" }, back(), el("h2", {}, "Créditos")), panel);
    import("./credits")
      .then(({ creditsContent }) => { if (panel.isConnected) panel.append(creditsContent()); })
      .catch((e) => { console.error(e); panel.append(el("p", { class: "m-note" }, "No se pudieron cargar los créditos.")); });
  }

  function render() {
    root.dataset.tab = tab;
    root.toggleAttribute("data-online", isOnline(tab));
    arsenal?.dispose();
    arsenal = null;
    left.replaceChildren();
    online.render();
    // en las ventanas en línea el personaje no se ve: no se dibuja
    if (isOnline(tab)) { preview.stop(); refreshTiles(); return; }
    if (visible) preview.start();
    if (tab === "armas") renderArsenal();
    else if (tab === "ajustes") renderSettings();
    else if (tab === "creditos") renderCredits();
    else renderLobby();
    refreshPreview();
    refreshTiles();
    showWeaponInfo();
  }

  // «Jugar» abre la lista de partidas en línea (allí está la partida rápida)
  playBtn.addEventListener("click", () => go("partidas"));

  let playing = false;
  /** Entra a jugar (partida rápida o la de ese id) con el menú mostrando el progreso. */
  async function play(roomId?: string) {
    if (playing) return;
    playing = true;
    if (!state.name.trim()) state.name = "Jugador";
    saveState(state);
    error.textContent = "";
    playBtn.disabled = true;
    try { await opts.onPlay(state, roomId); }
    catch (e) {
      console.error(e);
      error.textContent = roomId ? "No se pudo entrar: la partida está llena o ya terminó." : "No se pudo conectar al servidor. ¿Está encendido?";
    }
    finally { playing = false; setBusy(null); }
  }

  function setBusy(text: string | null) {
    playBtn.disabled = text !== null;
    playLabel.textContent = text ?? "Jugar";
    online.setBusy(text);
  }

  const online = createOnline({
    root,
    mapId: opts.mapId,
    guestName: () => state.name.trim() || "Jugador",
    bots: () => state.settings.bots,
    setBots: (n) => { state.settings.bots = n; saveState(state); },
    go: (t) => go(t as Tab),
    tab: () => tab,
    play,
    joinRoom: opts.onJoinRoom,
    inGame: opts.inGame,
    leaveGame: opts.leaveGame,
    onAccount: () => { if (tab === "jugar") render(); },
  });
  top.querySelector(".m-top-right")!.prepend(online.chips);

  render();

  return {
    show() { visible = true; root.classList.remove("hidden"); if (!isOnline(tab)) preview.start(); online.backToMenu(); },
    hide() { visible = false; root.classList.add("hidden"); preview.stop(); online.gameStarted(); },
    setError(msg: string) { error.textContent = msg; },
    setBusy,
    start() { preview.start(); },
    play,
    online,
  };
}
