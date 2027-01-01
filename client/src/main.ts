import * as THREE from "three";
import "@fontsource/saira-condensed/500.css";
import "@fontsource/saira-condensed/700.css";
import "@fontsource/saira-condensed/800.css";
import { Client, type Room } from "colyseus.js";
import { AIR_MAX, DT, EYE_HEIGHT, KEY, MAX_HP, MAX_PITCH, SLIDE_EYE_HEIGHT, SPRINT_SPEED, STAMINA_MAX, STAMINA_MIN, SWITCH_TICKS, WEAPON_KEYS, wantedSlot } from "../../shared/src/constants";
import {
  BLOOM_RECOVERY, Combo, DEFAULT_PRIMARY, GOLPES, HOJA_ID, HOJA_SLOT, SLOT_COUNT, effectiveSpread, hojaName, moveKeysFor, slotStatsOf, validLoadout, weaponModel,
  type Loadout, type WeaponStats,
} from "../../shared/src/weapons";
import { aimDirection, eyeHeight, rayMap, rayMapHit, staminaFrac, stepMove, type InputCmd, type MoveState } from "../../shared/src/physics";
import type {
  DamagedMsg, HitMsg, KillMsg, OtherSnapshot, PickedMsg, PickupsMsg, RosterEntry, RosterMsg,
  ShotMsg, SnapshotMsg, SwingMsg, WelcomeMsg, ZonaMsg, ZonasMsg,
} from "../../shared/src/protocol";
import { World, loadQuality, type Quality } from "./world";
import { AutoResolution } from "./autores";
import { EQUIPOS, cupo, modoDe, modoEn } from "../../shared/src/modos";
import type { Equipo } from "../../shared/src/map";
import { DEFAULT_MAP, MAPS, PLAYABLE_MAPS, mapById } from "../../shared/src/maps";
import { PAD_RADIUS } from "../../shared/src/hipercubo";
import { sfx, type Ataque } from "./audio";
import { weaponFx } from "./fx";
import { validLook, type Look } from "../../shared/src/gear";
import { createMenu, loadState, type Settings } from "./menu";
import { music } from "./music";
import { Mira } from "./miras";
import { Reticles } from "./reticles";
import { setRagdollWorld } from "./ragdoll";
import { SERVER_URL, sessionToken } from "./enlinea";
import { createRadar } from "./radar";
import { TONO, TONO_CLARO, createZonas } from "./zonas";

const INTERP_DELAY_MS = 100; // igual que CLIENT_INTERP_MS en el servidor
const MOUSE_SENS = 0.0022;

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
/** Miras (cruz, holográfica y telescópica) y dirección reutilizada para medir la distancia al apuntar. */
const scopeDir = new THREE.Vector3();
const canvas = $<HTMLCanvasElement>("game");
const quality = loadQuality();
// Mapa: el de la URL (?map=...) o el predeterminado. Si el servidor usa otro, se recarga con ese.
let savedMap: string | null = null;
try { savedMap = localStorage.getItem("arena.map"); } catch { /* sin storage */ }
const urlParams = new URLSearchParams(location.search);
const mapDef = mapById(urlParams.get("map") ?? savedMap ?? DEFAULT_MAP);
// Enlaces del juego en línea: ?unirse=ID (entrar a esa partida al cargar) y ?sala=CÓDIGO (sala privada).
// Se quitan de la dirección para que recargar la página (F5) no vuelva a entrar.
const joinOnLoad = urlParams.get("unirse");
const codeOnLoad = urlParams.get("sala");
/** Se pulsó JUGAR con un mapa que no era el cargado (?jugar=1): se entra a jugar al terminar de cargarlo. */
const playOnLoad = urlParams.has("jugar");
if (joinOnLoad || codeOnLoad || playOnLoad || urlParams.has("map")) {
  const clean = new URL(location.href);
  // el mapa queda guardado, no en la dirección: así F5 carga el último que se eligió en el menú
  for (const k of ["unirse", "sala", "jugar", ...(PLAYABLE_MAPS.includes(mapDef.id) ? ["map"] : [])]) clean.searchParams.delete(k);
  history.replaceState(null, "", clean.toString());
}
if (PLAYABLE_MAPS.includes(mapDef.id)) rememberMap(mapDef.id);
function rememberMap(id: string) {
  try { localStorage.setItem("arena.map", id); } catch { /* sin storage */ }
}
const boxes = mapDef.boxes;
const mira = new Mira($("mira"), mapDef.id, quality !== "low");
const reticles = new Reticles($("crosshair"), mira);
setRagdollWorld(boxes);

// ---------- Pantalla de carga (está en index.html para verse al instante) ----------
// Aquí solo se le dice qué mapa es y cuánto falta: archivos descargados, compilación de gráficos y fin.
interface BootScreen { map(name: string, sub: string, img?: string): void; stage(s: "assets" | "compile"): void; files(loaded: number, total: number): void; done(): void }
const boot = (window as unknown as { __boot?: BootScreen }).__boot;
const menuState = loadState();
menuState.modo = modoEn(menuState.modo, mapDef).id; // el guardado puede no jugarse en este mapa
boot?.map(mapDef.name, `${modoDe(menuState.modo).nombre} · ${cupo(modoDe(menuState.modo), mapDef) === 1 ? "1 jugador" : `hasta ${cupo(modoDe(menuState.modo), mapDef)} jugadores`}`,
  PLAYABLE_MAPS.includes(mapDef.id) ? `${import.meta.env.BASE_URL}assets/ui/load_${mapDef.id}.jpg` : undefined);
boot?.stage("assets");
THREE.DefaultLoadingManager.onProgress = (_url, loaded, total) => boot?.files(loaded, total);

const world = new World(canvas, quality, mapDef);
const radar = createRadar($("radar"), mapDef);
/** Dominio de Zonas: zonas del marcador, marcas del mapa y avisos (solo en los mapas con zonas). */
const zonas = mapDef.zonas ? createZonas($("hud"), $("score-zonas"), mapDef.zonas) : null;
$("hud").classList.toggle("con-zonas", !!zonas);
const autoRes = new AutoResolution((s) => world.setRenderScale(s));
const worldReady = world.load(() => boot?.stage("compile"));
// Mientras carga no se dibuja el mapa (lo tapa la pantalla de carga): así el navegador descarga y
// compila sin dibujar la escena entera a cada cuadro. Al terminar se dibujan dos cuadros, aún tapados,
// y entonces se quita la pantalla.
let booting = true;
const bootEnd = () => { booting = false; requestAnimationFrame(() => requestAnimationFrame(() => boot?.done())); };
void worldReady.then(bootEnd, bootEnd);
// Grabaciones de los disparos y eco del mapa (el audio en sí arranca con el primer clic)
void sfx.preload(import.meta.env.BASE_URL);
sfx.setEnvironment(mapDef.id);

// ---------- Estado local ----------
let room: Room | null = null;
let myId = 0;
let yaw = 0, pitch = 0;
let lookDX = 0, lookDY = 0;
let seq = 0;
const keysDown = new Set<string>();
let mouseDown = false;
let pendingWeapon = -1; // tecla 1/2 pulsada: se envía en el siguiente tick aunque se suelte enseguida

/** Estado predicho: lo que creemos que dirá el servidor. */
const pred: MoveState = { x: 0, y: 0, z: 0, vy: 0, onGround: true, vx: 0, vz: 0 };
/** Copia de `pred` adelantada hasta este mismo fotograma (la cámara no espera al siguiente tick). */
const vis: MoveState = { x: 0, y: 0, z: 0, vy: 0, onGround: true, vx: 0, vz: 0 };
const correction = new THREE.Vector3(); // suaviza los ajustes del servidor
/** Arma en la mano según los inputs ya enviados (el servidor la confirma después): fija la velocidad. */
let predWeapon = 0;
/** Altura de la cámara: sigue al cuerpo con un poco de retraso al subir o bajar escalones. */
let camY = 0, camYReady = false;
/** Diferencia entre el reloj local y el del servidor (ms) para colocar a los rivales en su línea de tiempo. */
let clockOffset: number | null = null;
let frameDt = 1 / 60;
let fpsAvg = 60, lowFpsFor = 0, lowFpsHinted = false;
let pending: (InputCmd & { k: number })[] = [];
let accumulator = 0;
let horizSpeed = 0;
let sprinting = false;
/** Se pulsó la tecla de deslizarse desde el último tick (un toque corto no se pierde entre ticks). */
let slideTap = false;
/** Cámara agachada al deslizarse (0..1, suavizada). */
let slideCam = 0;
let stepTimer = 0;
let wasOnGround = true;
let wasSwimming = false;
/** La cámara estaba bajo el agua (para apagar el sonido al sumergirse). */
let wasUnderwater = false;

// Equipamiento elegido en el menú (el servidor lo vuelve a validar)
let loadout: Loadout = [...menuState.loadout];
let look: Look = validLook(undefined);
try {
  look = validLook({ skin: localStorage.getItem("arena.skin") });
} catch { /* sin storage */ }
let slotStats: WeaponStats[] = slotStatsOf(loadout);
let aiming = false;
// Retroceso real: cada disparo sube (y desvía un poco) la mira; se recupera sola al dejar de disparar
let recoilPitch = 0, recoilYaw = 0;
/** Apertura de la mira por disparos seguidos (0..1); el servidor lleva su propia cuenta. */
let bloom = 0;
// Cámara: balanceo al caminar, hundimiento al aterrizar, inclinación al moverse de lado y sacudida
let bobPhase = 0, landDip = 0, strafeRoll = 0, shake = 0, lastVy = 0;
const aimYaw = () => yaw + recoilYaw;
const aimPitch = () => Math.max(-MAX_PITCH, Math.min(MAX_PITCH, pitch + recoilPitch));

let me = {
  alive: true, hp: MAX_HP, maxHp: MAX_HP, ammo: slotStats[0].magazine, weapon: 0, switching: false, reloading: false, respawnIn: 0, ping: 0,
};
let prevFireHeld = false;
let localFireCooldown = 0;
/** Secuencia de golpes con la hoja, igual que la lleva el servidor. */
const combo = new Combo();
/** Lo que suena de mi último ataque con la hoja y del de cada rival. */
let miAtaque: Ataque | null = null;
const susAtaques = new Map<number, Ataque | null>();
/** Munición de cada arma, según lo último que dijo el servidor: al cambiar se enseña enseguida la que toca. */
let cargas: number[] = [];
let snapshotsReceived = 0;
/** Ajustes del servidor a la predicción (solo para depurar). */
const corrStats = { n: 0, big: 0, sum: 0, max: 0 };

const roster = new Map<number, RosterEntry>();
let rosterInfo: RosterMsg | null = null;
let lastKiller: string | null = null;

/** Buffer de snapshots de los demás para interpolar. */
const remoteBuffer: { t: number; others: Map<number, OtherSnapshot> }[] = [];

// ---------- Menú y conexión ----------
loadout = menuState.loadout;
look = menuState.look;
slotStats = slotStatsOf(loadout);
let mouseSens = MOUSE_SENS * menuState.settings.sens;
function applySettings(st: Settings) {
  mouseSens = MOUSE_SENS * st.sens;
  sfx.setVolume(st.volume);
  music.setVolume(st.music);
}
applySettings(menuState.settings);
/** Salida pedida por el jugador (no es un error de conexión). */
let leaving = false;

const menu = createMenu($("menu"), {
  mapId: mapDef.id,
  quality,
  gpu: { name: world.gpuName, software: world.softwareGpu, integrated: world.integratedGpu },
  state: menuState,
  onMap(id) {
    const url = new URL(location.href);
    url.searchParams.set("map", id);
    url.searchParams.set("jugar", "1");
    leaving = true; // que no pregunte «¿salir del sitio?»
    location.href = url.toString();
  },
  onMapChosen: rememberMap,
  onQuality(q) {
    try {
      localStorage.setItem("arena.quality", q as Quality);
      sessionStorage.setItem("arena.pantalla", "ajustes"); // al recargar se vuelve a la misma pantalla
    } catch { /* sin storage */ }
    leaving = true;
    location.reload();
  },
  onSettings: applySettings,
  onJoinRoom(roomId, map) { void goToRoom(roomId, map); },
  inGame: () => room !== null,
  async leaveGame() { if (room) { leaving = true; await room.leave(); } },
  async onPlay(st, roomId) {
    loadout = validLoadout(...st.loadout);
    look = { ...st.look };
    slotStats = slotStatsOf(loadout);
    sfx.unlock();
    await worldReady;
    menu.setBusy("Preparando armas…");
    mira.prepara(loadout);
    await world.equip(loadout, look.skin);
    await world.prewarm(); // armas en primera persona: listas antes del primer cambio de arma
    menu.setBusy("Conectando…");
    await connect(st.name.trim() || "Jugador", roomId);
    // los rivales y sus armas se preparan (y se compilan) aún con el menú a la vista, no ya jugando
    menu.setBusy("Preparando rivales…");
    await Promise.race([rosterSeen.then(() => warming), new Promise((r) => setTimeout(r, 5000))]);
    menu.hide();
    music.setMode("game");
    $("hud").classList.remove("hidden");
    requestLock();
  },
});
menu.setBusy("Cargando…");
menu.show();
music.setMode("menu");
void worldReady.then(() => {
  menu.setBusy(null);
  if (joinOnLoad) void menu.play(joinOnLoad);
  else if (playOnLoad) void menu.play();
  setTimeout(menu.precarga, 1500);
});
if (codeOnLoad) menu.online.openCode(codeOnLoad);
else if (!joinOnLoad && !playOnLoad) menu.online.maybeAskLogin();
try {
  if (sessionStorage.getItem("arena.pantalla") === "ajustes") menu.abre("ajustes");
  sessionStorage.removeItem("arena.pantalla");
} catch { /* sin storage */ }

/** Va a una partida concreta: si es de otro mapa se recarga la página con ese mapa y entra al cargar. */
async function goToRoom(roomId: string, map: string) {
  if (map !== mapDef.id) {
    const url = new URL(location.href);
    url.searchParams.set("map", map);
    url.searchParams.set("unirse", roomId);
    leaving = true;
    location.href = url.toString();
    return;
  }
  if (room) { leaving = true; await room.leave(); }
  await menu.play(roomId);
}

// ---------- Pausa (Esc) ----------
const pause = $("pause");
function bindRange(id: string, key: keyof Settings, fmt: (v: number) => string) {
  const input = $<HTMLInputElement>(id), out = $(`${id}-out`);
  const sync = () => { input.value = String(menuState.settings[key]); out.textContent = fmt(menuState.settings[key]); };
  input.addEventListener("input", () => {
    menuState.settings[key] = parseFloat(input.value);
    out.textContent = fmt(menuState.settings[key]);
    try { localStorage.setItem(`arena.${key}`, input.value); } catch { /* sin storage */ }
    applySettings(menuState.settings);
  });
  return sync;
}
const pct = (v: number) => `${Math.round(v * 100)} %`;
const syncPause = [bindRange("pause-sens", "sens", (v) => `${v.toFixed(2)}×`), bindRange("pause-volume", "volume", pct), bindRange("pause-music", "music", pct)];
function showPause(on: boolean) {
  if (on) syncPause.forEach((f) => f());
  pause.classList.toggle("hidden", !on);
}
$("pause-resume").addEventListener("click", () => { showPause(false); requestLock(); });
/** Código de la partida privada (se ve en la pausa para pasárselo a los amigos). */
let roomCode: string | null = null;
function showRoomCode() {
  const box = $("pause-code");
  box.classList.toggle("hidden", !roomCode);
  if (roomCode) $("pause-code-value").textContent = roomCode;
}
$("pause-code-copy").addEventListener("click", () => {
  if (!roomCode) return;
  const url = `${location.origin}${location.pathname}?sala=${roomCode}`;
  const b = $("pause-code-copy");
  void navigator.clipboard?.writeText(url).then(() => { b.textContent = "Enlace copiado"; setTimeout(() => (b.textContent = "Copiar enlace"), 2000); }, () => {});
});
$("pause-exit").addEventListener("click", () => {
  leaving = true;
  showPause(false);
  void room?.leave();
});

async function connect(name: string, roomId?: string) {
  const client = new Client(SERVER_URL);
  const options = { name, token: sessionToken(), primary: loadout[0], primary2: loadout[1], ...look, map: mapDef.id, modo: menuState.modo, bots: menuState.settings.bots };
  room = roomId ? await client.joinById(roomId, options) : await client.joinOrCreate("arena", options);

  room.onMessage("welcome", (m: WelcomeMsg) => {
    myId = m.id;
    roomCode = m.code ?? null;
    showRoomCode();
    if (m.map && m.map !== mapDef.id) {
      // La sala usa otro mapa: recargamos con ese
      const url = new URL(location.href);
      url.searchParams.set("map", m.map);
      leaving = true;
      location.href = url.toString();
    }
  });
  room.onMessage("ping", (m) => room?.send("pong", m));
  room.onMessage("snap", onSnapshot);
  room.onMessage("roster", onRoster);
  room.onMessage("shot", onRemoteShot);
  room.onMessage("swing", onRemoteSwing);
  room.onMessage("kill", onKill);
  room.onMessage("hit", onHit);
  room.onMessage("damaged", onDamaged);
  room.onMessage("pickups", (m: PickupsMsg) => { world.setPickups(m.active); radar.setPickups(m.active); });
  room.onMessage("zonas", (m: ZonasMsg) => { zonas?.set(m); radar.setZonas(m.z); world.setZonas(m.z); });
  room.onMessage("zona", (m: ZonaMsg) => { if (zonas) sfx.zona(zonas.cambio(m, miEquipo())); });
  room.onMessage("picked", (m: PickedMsg) => {
    sfx.pickup();
    toast(`+${m.amount} VIDA`);
  });
  room.onLeave((code) => {
    if (!leaving) console.warn(`[red] conexión cerrada (código ${code})`);
    room = null;
    snapshotsReceived = 0;
    pending = [];
    remoteBuffer.length = 0;
    clockOffset = null;
    radar.reset();
    rosterSeen = new Promise<void>((r) => (rosterSeenResolve = r));
    for (const id of world.avatarIds()) world.removeAvatar(id);
    document.exitPointerLock?.();
    showPause(false);
    hideMatchEnd();
    $("click-to-play").classList.add("hidden");
    $("hud").classList.add("hidden");
    roomCode = null;
    showRoomCode();
    menu.show();
    music.setMode("menu");
    menu.setError(leaving ? "" : code === 4001
      ? "Has sido expulsado por comportamiento sospechoso."
      : "Se perdió la conexión con el servidor.");
    leaving = false;
  });
}

// ---------- Mensajes del servidor ----------
function onSnapshot(s: SnapshotMsg) {
  snapshotsReceived++;
  const y = s.you;
  const wasAlive = me.alive;
  me = {
    alive: y.alive, hp: y.hp, maxHp: y.maxHp ?? MAX_HP, ammo: y.ammo, weapon: y.weapon, switching: y.switching,
    reloading: y.reloading, respawnIn: y.respawnIn, ping: y.ping,
  };
  if (!wasAlive || !cargas.length) { cargas = slotStats.map((w) => w.magazine); combo.corta(); }
  cargas[y.weapon] = y.ammo;

  // Reconciliación: partimos del estado oficial y repetimos los inputs que el
  // servidor aún no ha procesado. Si alguien hace trampa en su navegador,
  // aquí es donde el servidor lo "devuelve" a la posición real.
  const before = new THREE.Vector3(pred.x, pred.y, pred.z);
  Object.assign(pred, { x: y.x, y: y.y, z: y.z, vy: y.vy, onGround: y.g, vx: y.vx ?? 0, vz: y.vz ?? 0, slide: y.sl ?? 0, slideCd: y.sc ?? 0, slideKey: !!y.sk, stamina: y.st ?? STAMINA_MAX, staminaCd: y.stc ?? 0, sprinting: !!y.sp, sprintLock: !!y.spl, pad: y.pd ?? 0, air: y.ai ?? AIR_MAX, climb: y.cl ?? 0 });
  pending = pending.filter((c) => c.seq > y.seq);
  if (y.alive) {
    // se repiten los inputs pendientes con el arma que el servidor tendrá en cada uno
    let w = y.weapon;
    for (const c of pending) { c.k = speedK(w); stepMove(pred, moveKeysFor(c.keys, w), c.yaw, DT, boxes, c.k, c.pitch); w = weaponAfter(c.keys, w); }
    predWeapon = w;
  } else {
    pending = [];
    predWeapon = y.weapon;
  }
  // el arma en la mano es la que tendrá el servidor cuando procese lo que falta: así no parpadea la de antes al cambiar
  if (predWeapon !== y.weapon) { me.weapon = predWeapon; me.switching = true; me.reloading = false; me.ammo = cargas[predWeapon]; }
  world.weapon.setWeapon(me.weapon);
  const after = new THREE.Vector3(pred.x, pred.y, pred.z);
  const err = before.sub(after);
  corrStats.n++;
  if (err.length() > 0.01) { corrStats.big++; corrStats.sum += err.length(); corrStats.max = Math.max(corrStats.max, err.length()); }
  if (!wasAlive || !y.alive || err.length() > 3) {
    correction.set(0, 0, 0);
    camYReady = false;
  } else {
    // El ajuste se reparte en varios frames (la corrección se desvanece) para que no se note.
    correction.add(err);
  }
  // Reloj del servidor: el retraso más bajo visto (y sube despacio si la red empeora de verdad)
  const serverMs = s.tick * DT * 1000;
  const off = performance.now() - serverMs;
  if (clockOffset === null || snapshotsReceived === 1 || off < clockOffset) clockOffset = off;
  else clockOffset += (off - clockOffset) * 0.01;
  if ((!wasAlive || snapshotsReceived === 1) && y.alive) {
    yaw = y.yaw;
    pitch = 0;
    recoilPitch = recoilYaw = bloom = 0;
    lastKiller = null;
  }

  // Otros lanzados por un trampolín: estaban en el suelo junto a uno y de golpe suben muy rápido
  const prevSnap = remoteBuffer[remoteBuffer.length - 1];
  if (mapDef.pads && prevSnap) {
    for (const o of s.others) {
      const q = prevSnap.others.get(o[0]);
      if (!q || q[8] !== 1 || o[8] === 1 || o[2] < q[2] + 0.6) continue;
      const i = mapDef.pads.findIndex((p) => Math.abs(q[2] - p.y) < 0.1 && Math.hypot(q[1] - p.x, q[3] - p.z) < PAD_RADIUS + 0.7);
      if (i >= 0) { world.padPulse(i); sfx.jumpPad(soundAt(o[1], o[3])); }
    }
  }

  remoteBuffer.push({ t: serverMs, others: new Map(s.others.map((o) => [o[0], o])) });
  while (remoteBuffer.length > 30) remoteBuffer.shift();
}

/** Momento (performance.now) en que se acaba el tiempo de la partida (0: sin límite). */
let timeLeftAt = 0;
function onRoster(r: RosterMsg) {
  rosterInfo = r;
  timeLeftAt = r.timeLeft ? performance.now() + r.timeLeft : 0;
  roster.clear();
  for (const p of r.players) roster.set(p.id, p);
  for (const id of world.avatarIds()) if (!roster.has(id)) world.removeAvatar(id);
  renderScoreboard();
  if (r.winner && r.intermission > 0) showMatchEnd(r);
  else if (matchEndShown) hideMatchEnd();
  prepareRivals();
  rosterSeenResolve();
}

/**
 * Arma de antemano (ocultos) a los demás jugadores y las armas que pueden sacar, y compila sus shaders:
 * así no hay un tirón la primera vez que aparece un bot o cambia de arma.
 */
let warming: Promise<void> | null = null;
let rosterSeenResolve: () => void = () => {};
/** Se cumple con la primera lista de jugadores de la partida. */
let rosterSeen = new Promise<void>((r) => (rosterSeenResolve = r));
function prepareRivals() {
  const fresh: Promise<void>[] = [];
  for (const p of roster.values()) {
    if (p.id === myId || world.getAvatar(p.id)) continue;
    const av = world.upsertAvatar(p.id, p.name, p.look, true);
    av.setTeam(esCompanero(p.id), p.equipo);
    fresh.push(av.ready);
    if (p.loadout) void world.setAvatarWeapon(p.id, p.loadout[0]);
  }
  const weapons = [...roster.values()].flatMap((p) => p.loadout ?? []);
  // solo si hay algo nuevo (la lista también llega con cada baja, y recompilar todo cuesta)
  const newWeapons = world.warmWeapons(weapons);
  const newBlades = world.warmBlades([...roster.values()].filter((p) => p.id !== myId).map((p) => validLook(p.look).skin));
  if (!fresh.length && !newWeapons && !newBlades) return;
  const job = Promise.all([...fresh, newWeapons ?? Promise.resolve(), newBlades ?? Promise.resolve()]).then(() => world.prewarm());
  warming = (warming ?? Promise.resolve()).then(() => job).catch(() => {});
}

/** Distancia y dirección (izquierda/derecha) de un sonido respecto a donde miro. */
function soundAt(x: number, z: number) {
  const dx = x - pred.x, dz = z - pred.z;
  const distance = Math.hypot(dx, dz);
  // derecha de la mirada = (cos yaw, -sin yaw) en el plano XZ
  const pan = distance > 0.5 ? (dx * Math.cos(yaw) - dz * Math.sin(yaw)) / distance : 0;
  return { distance, pan };
}

function onRemoteShot(s: ShotMsg) {
  const from = new THREE.Vector3(...s.from), to = new THREE.Vector3(...s.to);
  const dir = to.clone().sub(from);
  const dist = dir.length();
  dir.normalize();
  const hit = rayMapHit(from.x, from.y, from.z, dir.x, dir.y, dir.z, dist + 0.05, boxes);
  const hitWall = hit.t < dist + 0.04 && hit.t > dist - 0.1;
  const fx = weaponFx(roster.get(s.id)?.loadout?.[s.slot ?? 0] ?? DEFAULT_PRIMARY);
  world.remoteShot(from, to, hitWall ? new THREE.Vector3(...hit.normal) : null, hitWall ? hit.kind : null, fx);
  world.getAvatar(s.id)?.aimPulse();
  const d = Math.hypot(s.from[0] - pred.x, s.from[2] - pred.z);
  // Varios perdigones llegan en el mismo instante: el sonido se oye una sola vez
  const now = performance.now();
  if (lastShotSound.get(s.id) !== undefined && now - lastShotSound.get(s.id)! < 25) return;
  lastShotSound.set(s.id, now);
  sfx.weapon(fx, soundAt(s.from[0], s.from[2]));
  music.bump(d < 40 ? 0.12 : 0.04);
  // Zumbido si el disparo pasa cerca de la cabeza
  const eye = new THREE.Vector3(pred.x, pred.y + eyeHeight(pred), pred.z);
  const along = Math.max(0, Math.min(dist, eye.clone().sub(from).dot(dir)));
  const miss = from.clone().addScaledVector(dir, along).distanceTo(eye);
  if (miss < 1.6 && along > 3 && along < dist - 0.5) sfx.zap(0.8);
}

const lastShotSound = new Map<number, number>();

/** Otro jugador empieza un ataque con la hoja: se le ve y se le oye venir, y el estallido cae cuando corta. */
function onRemoteSwing(s: SwingMsg) {
  const av = world.getAvatar(s.id), golpe = GOLPES[s.n];
  if (!av || !golpe) return;
  // el arma en su mano llega con un poco de retraso: si aún no la tiene, la saca ya
  void world.setAvatarWeapon(s.id, HOJA_ID);
  av.swing(s.n);
  susAtaques.get(s.id)?.baja(); susAtaques.delete(s.id);
  if (!av.dyingUntil && av.group.visible) {
    const donde = () => soundAt(av.group.position.x, av.group.position.z), suena = sfx.swing(av.skin, s.n, donde());
    susAtaques.set(s.id, suena);
    if (suena) for (const c of golpe.cortes) setTimeout(() => suena.mueve(donde()), c * DT * 1000 - 60);
  }
  music.bump(0.06);
}

function onKill(k: KillMsg) {
  const killer = roster.get(k.killer)?.name ?? "?";
  const victim = roster.get(k.victim)?.name ?? "?";
  susAtaques.get(k.victim)?.calla(); susAtaques.delete(k.victim);
  if (k.victim === myId) { miAtaque?.calla(); lastKiller = killer; radar.killed(k.killer, performance.now()); }
  // las fotos guardadas para interpolar aún lo tienen vivo: se quita para que no "resucite" un instante
  for (const s of remoteBuffer) s.others.delete(k.victim);
  world.getAvatar(k.victim)?.die(k.push ? { push: new THREE.Vector3(...k.push), at: k.at } : undefined);
  const el = document.createElement("div");
  el.className = "kill-entry";
  const span = (txt: string, mine: boolean, equipo?: Equipo) => {
    const s = document.createElement("span");
    s.textContent = txt;
    if (mine) s.className = "me";
    else if (equipo !== undefined) s.style.color = TONO_CLARO[equipo];
    return s;
  };
  el.append(span(killer, k.killer === myId, roster.get(k.killer)?.equipo));
  const mid = document.createElement("span");
  mid.className = "weapon-icon" + (k.headshot ? " hs" : "");
  mid.textContent = k.headshot ? "⌖" : "▸";
  el.append(mid, span(victim, k.victim === myId, roster.get(k.victim)?.equipo));
  const feed = $("killfeed");
  feed.prepend(el);
  while (feed.children.length > 5) feed.lastChild?.remove();
  setTimeout(() => el.remove(), 6000);
}

function onHit(h: HitMsg) {
  const hm = $("hitmarker");
  hm.classList.toggle("head", h.headshot);
  flash("hitmarker", 110);
  if (me.weapon === HOJA_SLOT) sfx.slashHit(look.skin);
  if (h.kill) sfx.kill();
  else sfx.hit(h.headshot, h.damage);
  world.damageNumber(h.victim, h.damage, h.headshot, h.kill);
  music.bump(0.25);
}

function onDamaged(m: DamagedMsg) {
  flash("damage-flash", 280);
  sfx.hurt();
  // con la hoja y de cerca: se oye también el impacto de su elemento
  const rival = m.by !== undefined && m.from ? world.getAvatar(m.by) : undefined;
  if (rival?.weaponId === HOJA_ID) { const d = soundAt(m.from![0], m.from![2]); if (d.distance < 5) sfx.slashHit(rival.skin, d); }
  music.bump(0.35);
  shake = Math.min(0.05, shake + 0.022);
  // Indicador de dirección: ángulo del atacante relativo a hacia dónde miro.
  // fromAngle = atan2(dx, dz); mi frente es (-sin(yaw), -cos(yaw)) => atan2 = yaw + PI
  const rel = m.fromAngle - (yaw + Math.PI);
  const ind = document.createElement("div");
  ind.className = "dmg-dir";
  ind.style.transform = `rotate(${-rel}rad)`;
  $("hud").append(ind);
  setTimeout(() => ind.remove(), 900);
  // el radar marca 3 s desde dónde te disparó
  if (m.by !== undefined && m.from) radar.hit(m.by, m.from, performance.now());
}

function flash(id: string, ms: number) {
  const el = $(id);
  el.classList.add("show");
  setTimeout(() => el.classList.remove("show"), ms);
}

function toast(text: string) {
  const t = $("toast");
  t.textContent = text;
  t.classList.remove("show");
  void t.offsetWidth;
  t.classList.add("show");
}

// ---------- Entrada (teclado y ratón) ----------
function requestLock() {
  // Movimiento crudo del ratón (sin la aceleración del sistema), si el navegador lo permite
  const plain = () => { try { canvas.requestPointerLock?.()?.catch?.(() => {}); } catch { /* sin bloqueo */ } };
  try {
    const p = (canvas.requestPointerLock as (o?: { unadjustedMovement?: boolean }) => Promise<void> | undefined)({ unadjustedMovement: true });
    if (p && typeof p.catch === "function") p.catch(plain);
  } catch { plain(); }
}
canvas.addEventListener("click", () => {
  if (room && document.pointerLockElement !== canvas) requestLock();
});
// sin un clic de por medio (al entrar solo tras recargar la página) el navegador no deja capturar el ratón
document.addEventListener("pointerlockerror", () => {
  if (room && !matchEndShown && $("pause").classList.contains("hidden")) $("click-to-play").classList.remove("hidden");
});
document.addEventListener("pointerlockchange", () => {
  // Al soltar el ratón (Esc) durante la partida se abre la pausa
  const locked = document.pointerLockElement === canvas;
  $("click-to-play").classList.add("hidden");
  if (room) showPause(!locked && !matchEndShown);
  if (document.pointerLockElement !== canvas) mouseDown = false;
});
document.addEventListener("mousemove", (e) => {
  if (document.pointerLockElement !== canvas) return;
  // con zoom la mira gira más despacio, en proporción al aumento: se siente igual en la pantalla
  const zk = Math.min(1, Math.tan((world.camera.fov * Math.PI) / 360) / Math.tan((world.baseFov * Math.PI) / 360));
  yaw -= e.movementX * mouseSens * zk;
  pitch -= e.movementY * mouseSens * zk;
  pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, pitch));
  lookDX += e.movementX;
  lookDY += e.movementY;
});
document.addEventListener("mousedown", (e) => {
  if (e.button === 0 && document.pointerLockElement === canvas) mouseDown = true;
  if (e.button === 2 && document.pointerLockElement === canvas) aiming = true;
});
document.addEventListener("contextmenu", (e) => { if (room) e.preventDefault(); });
document.addEventListener("mouseup", (e) => {
  if (e.button === 2) aiming = false;
  if (e.button === 0) mouseDown = false;
});
window.addEventListener("keydown", (e) => {
  if (!room || matchEndShown) return; // en la pantalla final las teclas no mueven al personaje
  if (e.code === "Tab") {
    e.preventDefault();
    $("scoreboard").classList.remove("hidden");
  }
  const slot = SLOT_KEYS.findIndex((c) => c.includes(e.code));
  if (slot >= 0) pendingWeapon = slot;
  if (SLIDE_KEYS.includes(e.code) && !e.repeat) slideTap = true;
  // con Ctrl pulsado (deslizarse), que las teclas del juego no abran atajos del navegador (guardar, marcador...)
  if (e.ctrlKey && document.pointerLockElement === canvas) e.preventDefault();
  keysDown.add(e.code);
});
// Ctrl+W cierra la pestaña y el navegador no deja impedirlo: en partida, al menos pregunta antes de salir
window.addEventListener("beforeunload", (e) => {
  if (room && !leaving) { e.preventDefault(); e.returnValue = ""; }
});
// Rueda del ratón: cambia de arma
let lastWheel = 0;
document.addEventListener("wheel", (e) => {
  if (!room || document.pointerLockElement !== canvas || e.deltaY === 0) return;
  e.preventDefault();
  const now = performance.now();
  if (now - lastWheel < 110) return; // una muesca por cambio, aunque el ratón mande varios eventos
  lastWheel = now;
  const from = pendingWeapon >= 0 ? pendingWeapon : me.weapon;
  pendingWeapon = (from + (e.deltaY > 0 ? 1 : SLOT_COUNT - 1)) % SLOT_COUNT;
}, { passive: false });
window.addEventListener("keyup", (e) => {
  if (e.code === "Tab") $("scoreboard").classList.add("hidden");
  keysDown.delete(e.code);
});
window.addEventListener("blur", () => {
  keysDown.clear();
  mouseDown = false;
});

function currentKeys(): number {
  const k = (c: string) => keysDown.has(c);
  let keys = 0;
  if (k("KeyW") || k("ArrowUp")) keys |= KEY.FORWARD;
  if (k("KeyS") || k("ArrowDown")) keys |= KEY.BACK;
  if (k("KeyA") || k("ArrowLeft")) keys |= KEY.LEFT;
  if (k("KeyD") || k("ArrowRight")) keys |= KEY.RIGHT;
  if (k("Space")) keys |= KEY.JUMP;
  if (k("KeyR")) keys |= KEY.RELOAD;
  if (mouseDown) keys |= KEY.FIRE;
  if (k("ShiftLeft") || k("ShiftRight")) keys |= KEY.SPRINT;
  if (slideTap || SLIDE_KEYS.some(k)) keys |= KEY.SLIDE;
  slideTap = false;
  if (aiming && !me.reloading && !me.switching && slotStats[me.weapon].zoomFov > 0) keys |= KEY.AIM;
  const slot = pendingWeapon >= 0 ? pendingWeapon : SLOT_KEYS.findIndex((c) => c.some(k));
  if (slot >= 0) keys |= WEAPON_KEYS[slot];
  pendingWeapon = -1;
  return keys;
}

/** Deslizarse (corriendo): Ctrl o C. */
const SLIDE_KEYS = ["ControlLeft", "ControlRight", "KeyC"];

/** Teclas 1, 2 y 3 (fila de números o teclado numérico), una por ranura. */
const SLOT_KEYS = [1, 2, 3].map((n) => [`Digit${n}`, `Numpad${n}`]);

/** Arma tras procesar un input, como hace el servidor (las teclas 1, 2 y 3 la cambian). */
const weaponAfter = wantedSlot;
const speedK = (w: number) => slotStats[w]?.speedK ?? 1;

/** Teclas de movimiento de este momento (sin consumir el cambio de arma pendiente). */
function moveKeys(): number {
  const k = (c: string) => keysDown.has(c);
  let keys = 0;
  if (k("KeyW") || k("ArrowUp")) keys |= KEY.FORWARD;
  if (k("KeyS") || k("ArrowDown")) keys |= KEY.BACK;
  if (k("KeyA") || k("ArrowLeft")) keys |= KEY.LEFT;
  if (k("KeyD") || k("ArrowRight")) keys |= KEY.RIGHT;
  if (k("Space")) keys |= KEY.JUMP;
  if (mouseDown) keys |= KEY.FIRE;
  if (k("ShiftLeft") || k("ShiftRight")) keys |= KEY.SPRINT;
  if (SLIDE_KEYS.some(k)) keys |= KEY.SLIDE;
  if (aiming && !me.reloading && !me.switching && slotStats[me.weapon].zoomFov > 0) keys |= KEY.AIM;
  return keys;
}

// ---------- Tick fijo: predicción + envío de inputs ----------
function fixedTick() {
  if (!room || snapshotsReceived === 0) return;
  const keys = currentKeys();
  // k = multiplicador de velocidad del arma en la mano en este tick (para repetir la predicción igual)
  // la velocidad es la del arma que el servidor tendrá en la mano al procesar este input
  const cmd = { seq: ++seq, keys, yaw: aimYaw(), pitch: aimPitch(), k: speedK(predWeapon) };
  room.send("input", { seq: cmd.seq, keys, yaw: cmd.yaw, pitch: cmd.pitch } satisfies InputCmd);

  if (me.alive) {
    const moveK = moveKeysFor(keys, predWeapon);
    predWeapon = weaponAfter(keys, predWeapon);
    pending.push(cmd);
    const bx = pred.x, bz = pred.z;
    lastVy = pred.vy;
    const wasSliding = !!pred.slide, padBefore = pred.pad ?? 0;
    stepMove(pred, moveK, cmd.yaw, DT, boxes, cmd.k, cmd.pitch);
    if (pred.slide && !wasSliding) sfx.slide();
    if (pred.pad && pred.pad !== padBefore) { sfx.jumpPad(); world.padPulse(pred.pad - 1); }
    // corre de verdad solo si le queda energía (ver stepMove)
    sprinting = !!pred.sprinting && pred.onGround && !pred.slide;
    bloom = Math.max(0, bloom - BLOOM_RECOVERY);
    horizSpeed = Math.hypot(pred.x - bx, pred.z - bz) / DT;
    predictLocalFire(keys);
    footsteps(keys);
  } else {
    horizSpeed = 0;
  }
}

function footsteps(keys: number) {
  const T = mapDef.terrain;
  if (T) {
    // al caer al agua, chapuzón (más fuerte cuanto más rápido cae); nadando, brazadas en vez de pasos
    const swim = !!pred.swim;
    if (swim && !wasSwimming) sfx.splash(0.35 + Math.max(0, -lastVy) / 9);
    else if (!swim && wasSwimming && pred.vy > 1) sfx.splash(0.45);
    wasSwimming = swim;
    if (swim) {
      wasOnGround = pred.onGround;
      const moving = (keys & (KEY.FORWARD | KEY.BACK | KEY.LEFT | KEY.RIGHT | KEY.JUMP | KEY.SLIDE)) !== 0;
      stepTimer -= DT;
      if (moving && stepTimer <= 0) { sfx.stroke(); stepTimer = 0.75; }
      return;
    }
  }
  if (pred.onGround && !wasOnGround) { sfx.land(); landDip = Math.min(0.16, Math.max(0.03, -lastVy * 0.012)); }
  if ((keys & KEY.JUMP) && wasOnGround && !pred.onGround) sfx.jump();
  wasOnGround = pred.onGround;
  if (pred.onGround && horizSpeed > 1) {
    stepTimer -= DT;
    if (stepTimer <= 0) {
      // en la arena de Tres Islas y en la tierra de la selva la pisada es blanda; en el agua por las rodillas, chapoteo; en los demás mapas, suelo duro
      if (T && pred.y < (T.vado ? T.vado(pred.x, pred.z) : T.water) - 0.2) sfx.stroke();
      else sfx.step(!!T && (T.camino ? !T.camino(pred.x, pred.z) : pred.y < 7.6) && Math.abs(pred.y - T.floor(pred.x, pred.z, pred.y)) < 0.05);
      stepTimer = sprinting ? 0.27 : 0.36;
    }
  } else {
    stepTimer = 0.1;
  }
}

/** Efecto visual inmediato del disparo propio. El daño real lo decide el servidor. */
function predictLocalFire(keys: number) {
  // Cambio de arma inmediato en pantalla (el servidor lo confirma en el siguiente snapshot)
  const want = wantedSlot(keys, me.weapon);
  if (want !== me.weapon) {
    me.weapon = want;
    me.switching = true; me.reloading = false; me.ammo = cargas[want] ?? 0;
    world.weapon.setWeapon(want);
    combo.corta(); miAtaque?.calla();
    if (want === HOJA_SLOT) sfx.bladeOut(); else sfx.switchWeapon();
    localFireCooldown = Math.max(localFireCooldown, SWITCH_TICKS + 1); // cuenta desde el siguiente tick, como el servidor
  }
  const w = slotStats[me.weapon];
  if (localFireCooldown > 0) localFireCooldown--;
  const held = (keys & KEY.FIRE) !== 0;
  const trigger = w.semiAuto ? held && !prevFireHeld : held;
  prevFireHeld = held;
  // La hoja: los tiempos son los del servidor, así que el corte se ve justo cuando él lo cuenta
  if (w.melee) {
    if (combo.tick()) { shake = Math.min(0.03, shake + 0.012); music.bump(0.05); }
    if (trigger && localFireCooldown === 0) { const n = combo.ataca(); localFireCooldown = GOLPES[n].ticks; world.weapon.swing(n); miAtaque?.baja(); miAtaque = sfx.swing(look.skin, n); }
    return;
  }
  if ((keys & KEY.RELOAD) && me.ammo < w.magazine && !me.reloading) sfx.reload(weaponFx(loadout[me.weapon]).category);
  // gatillo sin balas: clic seco
  if (trigger && me.ammo <= 0 && !me.reloading && !me.switching && localFireCooldown === 0) { sfx.empty(); localFireCooldown = 8; }
  if (!trigger || localFireCooldown > 0 || me.reloading || me.switching || me.ammo <= 0) return;
  localFireCooldown = w.fireIntervalTicks;
  const ox = pred.x, oy = pred.y + eyeHeight(pred), oz = pred.z;
  const fx = weaponFx(loadout[me.weapon]);
  // Los perdigones y la dispersión de aquí son solo visuales: el servidor tira los suyos
  const spread = currentSpread();
  const ay = aimYaw(), ap = aimPitch();
  const hits = [];
  for (let k = 0; k < w.pellets; k++) {
    const jy = (Math.random() * 2 - 1) * spread, jp = (Math.random() * 2 - 1) * spread;
    const [dx, dy, dz] = aimDirection(ay + jy, ap + jp);
    const hit = rayMapHit(ox, oy, oz, dx, dy, dz, w.range, boxes);
    const isWall = hit.t < w.range - 0.01;
    hits.push({ point: new THREE.Vector3(ox + dx * hit.t, oy + dy * hit.t, oz + dz * hit.t), normal: new THREE.Vector3(...hit.normal), kind: isWall ? hit.kind : null });
  }
  world.localShot(hits, fx);
  sfx.weapon(fx);
  music.bump(0.05);
  // Retroceso: la mira sube y se desvía; apuntando se controla mejor
  const control = (keys & KEY.AIM) ? 0.65 : 1;
  recoilPitch += fx.recoilUp * control * (0.85 + Math.random() * 0.3);
  recoilYaw += (Math.random() * 2 - 1) * fx.recoilSide * control;
  shake = Math.min(0.05, shake + fx.shake);
  bloom = Math.min(1, bloom + w.bloom);
  // Escopetas y francotiradores: al disparar se sale de la mira
  if (fx.category === "sniper" || fx.category === "shotgun") aiming = false;
}

/** Dispersión actual del arma en mano (misma fórmula que el servidor). */
function currentSpread(): number {
  return effectiveSpread(slotStats[me.weapon], {
    aiming: aiming && !me.reloading && !me.switching, bloom, speed: Math.hypot(pred.vx ?? 0, pred.vz ?? 0), onGround: pred.onGround,
  });
}

// ---------- Render ----------
let lastRemoteFrame = performance.now();
/** Dominio de Zonas: tu equipo (0 rojo, 1 azul). */
function miEquipo(): Equipo | undefined { return roster.get(myId)?.equipo; }
/** En Colaborativo las demás personas de la partida son de tu equipo; en Dominio de Zonas, los de tu color. */
const esCompanero = (id: number) => {
  if (id === myId) return false;
  const mio = miEquipo();
  return mio !== undefined ? roster.get(id)?.equipo === mio : !!rosterInfo?.equipos && roster.get(id)?.bot === false;
};
/** Dónde están los compañeros a la vista (se marcan en el radar). */
const companeros: { x: number; y: number; z: number }[] = [];
function updateRemotes(now: number) {
  const dt = (now - lastRemoteFrame) / 1000;
  lastRemoteFrame = now;
  if (clockOffset === null) return;
  const renderT = now - clockOffset - INTERP_DELAY_MS;
  let a = remoteBuffer[0], b = remoteBuffer[remoteBuffer.length - 1];
  for (let i = remoteBuffer.length - 1; i > 0; i--) {
    if (remoteBuffer[i - 1].t <= renderT) {
      a = remoteBuffer[i - 1];
      b = remoteBuffer[i];
      break;
    }
  }
  if (!a || !b) return;
  const span = b.t - a.t;
  const alpha = span > 0 ? Math.min(1, Math.max(0, (renderT - a.t) / span)) : 1;

  companeros.length = 0;
  const seen = new Set<number>();
  for (const [id, sb] of b.others) {
    const sa = a.others.get(id) ?? sb;
    const name = roster.get(id)?.name ?? "?";
    const av = world.upsertAvatar(id, name, roster.get(id)?.look);
    if (av.dyingUntil) av.revive();
    av.group.visible = true;
    av.lastSeenAt = now;
    const ground = sb[8] === undefined ? undefined : sa[8] !== 0 && sb[8] !== 0;
    av.setPose(lerp(sa[1], sb[1], alpha), lerp(sa[2], sb[2], alpha), lerp(sa[3], sb[3], alpha), lerpAngle(sa[4], sb[4], alpha), dt, ground);
    const amigo = esCompanero(id);
    av.setTeam(amigo, roster.get(id)?.equipo);
    if (amigo) companeros.push({ x: av.group.position.x, y: av.group.position.y, z: av.group.position.z });
    av.setHp(sb[6]);
    av.setSliding(sb[9] === 1);
    av.setSwimming(sb[9] === 2);
    const lo = roster.get(id)?.loadout;
    if (lo) void world.setAvatarWeapon(id, sb[7] === HOJA_SLOT ? HOJA_ID : lo[sb[7] ?? 0] ?? lo[0]);
    seen.add(id);
  }
  // Los que no están en el último snapshot (muertos o fuera de la vista) se ocultan,
  // salvo durante la animación de muerte.
  for (const id of world.avatarIds()) {
    if (seen.has(id)) continue;
    const av = world.getAvatar(id)!;
    if (av.dyingUntil && now < av.dyingUntil) continue;
    // si deja de llegar solo un momento (borde de una cobertura, un paquete tarde) no parpadea
    if (av.group.visible && !av.dyingUntil && now - av.lastSeenAt < 450) continue;
    av.group.visible = false;
  }
}

let airOut = false;
/** Barra de aire (Tres Islas): se ve bajo el agua y mientras se vuelve a llenar. */
function updateAir() {
  const bar = $("air-bar");
  const air = pred.air ?? AIR_MAX;
  const show = !!mapDef.terrain && me.alive && (world.underwater || air < AIR_MAX - 0.01);
  bar.classList.toggle("hidden", !show);
  if (!show) return;
  $("air-fill").style.width = `${(air / AIR_MAX) * 100}%`;
  bar.classList.toggle("low", air < AIR_MAX * 0.3);
  bar.classList.toggle("out", air <= 0);
  if (air <= 0 && !airOut) sfx.gasp();
  airOut = air <= 0;
  $("air-txt").textContent = air <= 0 ? "Sin aire · −10 de vida por segundo" : `${Math.ceil(air)} s`;
}

function updateHud() {
  $("hp-value").textContent = String(me.hp);
  // energía para correr: brilla mientras se gasta, en rojo si no alcanza para empezar a correr
  const st = staminaFrac(pred);
  const sf = $("stamina-fill");
  sf.style.width = `${st * 100}%`;
  sf.classList.toggle("low", (pred.stamina ?? STAMINA_MAX) < STAMINA_MIN);
  $("stamina-bar").classList.toggle("full", st >= 1);
  $("stamina-bar").classList.toggle("using", !!pred.sprinting);
  updateAir();
  const fill = $("hp-fill");
  fill.style.width = `${Math.min(100, (me.hp / me.maxHp) * 100)}%`;
  fill.classList.toggle("low", me.hp <= 30);
  const w = slotStats[me.weapon];
  $("ammo").textContent = w.melee ? "∞" : String(me.ammo);
  $("ammo-max").textContent = w.melee ? "" : `/ ${w.magazine}`;
  $("weapon-name").textContent = (w.melee ? hojaName(look.skin) : weaponModel(loadout[me.weapon])?.name ?? "").toUpperCase();
  const zoomed = aiming && me.alive && !me.reloading && !me.switching && w.zoomFov > 0;
  // Al correr el campo de visión se abre un poco: da sensación de velocidad
  world.setZoom(zoomed ? w.zoomFov : 0, sprinting ? 5 : pred.slide ? 8 : 0, frameDt);
  // La cruz se abre con la dispersión real del arma (movimiento, saltos y ráfagas); al apuntar se ve por su mira,
  // y las de aumento dicen la distancia al objetivo
  const fovRad = (world.camera.fov * Math.PI) / 180;
  const gap = Math.max(3, Math.min(90, (Math.tan(currentSpread()) / Math.tan(fovRad / 2)) * (window.innerHeight / 2)));
  reticles.setWeapon(w.melee ? null : loadout[me.weapon]);
  let range: number | null = null;
  if (zoomed && w.scope) {
    const cam = world.camera, d = cam.getWorldDirection(scopeDir);
    const t = rayMap(cam.position.x, cam.position.y, cam.position.z, d.x, d.y, d.z, 400, boxes);
    range = t < 399 ? t : null;
  }
  reticles.update({ gap, aiming: zoomed, range, zoom: Math.tan((72 * Math.PI) / 360) / Math.tan(fovRad / 2), kick: world.weapon.golpe });
  for (let i = 0; i < SLOT_COUNT; i++) $(`slot-${i + 1}`).classList.toggle("active", me.weapon === i);
  $("reload").classList.toggle("hidden", !me.reloading);
  // FPS y ping a la vista: así se distingue si el "lag" es la red (ping alto) o el PC (pocos FPS)
  fpsAvg += (1 / Math.max(1e-3, frameDt) - fpsAvg) * Math.min(1, frameDt * 2);
  const ping = $("ping");
  ping.textContent = `${Math.round(fpsAvg)} FPS · ${me.ping} ms`;
  ping.classList.toggle("bad", fpsAvg < 30 || me.ping > 150);
  // un PC que no llega a 30 FPS durante un rato: se sugiere (una vez) bajar la calidad
  lowFpsFor = fpsAvg < 30 ? lowFpsFor + frameDt : 0;
  if (me.alive) autoRes.update(frameDt, fpsAvg, performance.now());
  if (lowFpsFor > 8 && !lowFpsHinted && (quality !== "low" || world.softwareGpu || world.integratedGpu)) {
    lowFpsHinted = true;
    toast(world.softwareGpu ? "Tu navegador no usa la tarjeta gráfica: activa la aceleración por hardware (Esc → Ajustes)"
      : quality !== "low" ? "Va lento en este PC: baja la calidad gráfica en Ajustes (Esc)"
      : "Va lento: el navegador usa los gráficos integrados (Esc → Ajustes)");
  }

  const mine = roster.get(myId);
  const others = [...roster.values()].filter((p) => p.id !== myId).sort((x, y) => y.kills - x.kills);
  const lead = others[0];
  // en Colaborativo se enfrentan los dos equipos; en Entrenamiento no hay rival: tus bajas y tus muertes
  const modo = modoDe(rosterInfo?.modo), eq = rosterInfo?.equipos, mio = zonas ? miEquipo() : undefined;
  const [izq, a, der, b] = zonas && mio !== undefined ? ["TU EQUIPO", zonas.puntos[mio]!, "RIVALES", zonas.puntos[mio ? 0 : 1]] : eq ? ["EQUIPO", eq.personas, "BOTS", eq.bots]
    : modo.id === "entrena" ? ["BAJAS", mine?.kills ?? 0, "MUERTES", mine?.deaths ?? 0]
    : ["TÚ", mine?.kills ?? 0, lead?.name ?? "—", lead?.kills ?? 0];
  $("score-me-name").textContent = izq;
  $("score-me").textContent = String(a);
  $("score-lead-name").textContent = der;
  $("score-lead").textContent = String(b);
  const limit = rosterInfo?.fragLimit ?? modo.limite;
  if (mio !== undefined) { $("scorebar").dataset.equipo = String(mio); }
  const left = zonas ? `A ${limit} puntos` : limit ? `Faltan ${Math.max(0, limit - Math.max(a, b))} bajas` : modo.nombre;
  const secs = timeLeftAt > 0 && !matchEndShown ? Math.max(0, Math.ceil((timeLeftAt - performance.now()) / 1000)) : -1;
  $("score-left").textContent = secs >= 0 ? `${left} · ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}` : left;

  const death = $("death");
  if (matchEndShown) {
    death.classList.add("hidden");
    $("scoreboard").classList.add("hidden");
    updateMatchEndStatus();
  } else if (!me.alive) {
    death.classList.remove("hidden");
    $("death-title").textContent = "Eliminado";
    $("death-sub").textContent =
      `${lastKiller ? `Te eliminó ${lastKiller}. ` : ""}Reapareces en ${Math.ceil(me.respawnIn / 1000)} s`;
  } else {
    death.classList.add("hidden");
    if (!keysDown.has("Tab")) $("scoreboard").classList.add("hidden");
  }
}

// ---------- Fin de la partida ----------
let matchEndShown = false;
/** Momento (performance.now) en que empieza la siguiente partida. */
let matchEndAt = 0;
let rematchSent = false;

function showMatchEnd(r: RosterMsg) {
  matchEndAt = performance.now() + r.intermission;
  if (!matchEndShown) {
    matchEndShown = true;
    rematchSent = false;
    mouseDown = false;
    aiming = false;
    keysDown.clear();
    showPause(false);
    $("click-to-play").classList.add("hidden");
    $("matchend").classList.remove("hidden");
    document.exitPointerLock?.(); // el ratón vuelve a la pantalla para elegir
  }
  renderMatchEnd(r);
}

function hideMatchEnd() {
  matchEndShown = false;
  $("matchend").classList.add("hidden");
  // empieza la siguiente partida: un clic para volver a capturar el ratón
  if (room && document.pointerLockElement !== canvas) $("click-to-play").classList.remove("hidden");
}

function renderMatchEnd(r: RosterMsg) {
  // en Colaborativo, tu equipo primero y después los bots; en Dominio de Zonas, primero el equipo que ganó
  const gana = r.ganaEquipo, primero = gana === 0 || gana === 1 ? gana : miEquipo() ?? 0;
  const players = [...r.players].sort((a, b) => (r.equipos ? Number(a.bot) - Number(b.bot) : 0) || deEquipo(a, primero) - deEquipo(b, primero) || puntua(b) - puntua(a) || a.deaths - b.deaths || b.damage - a.damage);
  const pos = players.findIndex((p) => p.id === myId) + 1;
  const won = gana !== undefined ? gana === miEquipo() : r.gana ? r.gana === "personas" : r.winnerId === myId;
  const title = $("matchend-title");
  title.textContent = gana !== undefined ? (gana === -1 ? "Empate" : won ? "¡Tu equipo ganó la partida!" : `Gana el equipo ${EQUIPOS[gana]}`)
    : r.gana ? (won ? "¡Tu equipo ganó la partida!" : "Los bots ganan la partida") : won ? "¡Ganaste la partida!" : `${r.winner} gana la partida`;
  title.classList.toggle("won", won);
  const mine = players[pos - 1];
  $("matchend-sub").textContent = mine
    ? `${r.puntos ? `Rojo ${r.puntos[0]} – ${r.puntos[1]} Azul · ${mine.capturas ?? 0} ${mine.capturas === 1 ? "zona tomada" : "zonas tomadas"}` : r.equipos ? `Equipo ${r.equipos.personas} – ${r.equipos.bots} Bots` : `Quedaste ${pos}.º de ${players.length}`} · ${mine.kills} ${mine.kills === 1 ? "baja" : "bajas"} · ${mine.deaths} ${mine.deaths === 1 ? "muerte" : "muertes"}`
    : "";
  const body = $("matchend-body");
  body.replaceChildren();
  $("matchend").classList.toggle("con-zonas", !!r.puntos);
  let bando: Equipo | undefined;
  players.forEach((p, i) => {
    if (p.equipo !== undefined && p.equipo !== bando) { bando = p.equipo; body.append(filaEquipo(bando, r.puntos, 10)); }
    const tr = document.createElement("tr");
    if (p.id === r.winnerId) tr.classList.add("win");
    if (p.id === myId) tr.classList.add("me");
    const kd = p.deaths ? (p.kills / p.deaths).toFixed(2) : p.kills.toFixed(2);
    const acc = p.shots ? `${Math.round((p.hits / p.shots) * 100)} %` : "—";
    const cells = [String(i + 1), p.name, ...(r.puntos ? [String(p.capturas ?? 0)] : []), String(p.kills), String(p.deaths), kd, String(p.headshots), String(p.damage), acc, String(p.bestStreak)];
    cells.forEach((v, k) => {
      const td = document.createElement("td");
      td.textContent = v;
      if (k === 1) {
        const tag = (text: string, cls = "") => { const t = document.createElement("span"); t.className = `tag ${cls}`; t.textContent = text; td.append(t); };
        if (p.id === myId) tag("tú");
        if (p.bot) tag("bot");
        else if (p.rematch) tag("listo", "ready");
      }
      tr.append(td);
    });
    body.append(tr);
  });
  const again = $<HTMLButtonElement>("matchend-again");
  again.disabled = rematchSent;
  again.textContent = rematchSent ? "Listo ✓" : "Jugar otra vez";
  updateMatchEndStatus();
}

/** Cuenta atrás y cuántas personas ya pidieron jugar otra vez (se actualiza en cada fotograma). */
function updateMatchEndStatus() {
  const left = Math.max(0, Math.ceil((matchEndAt - performance.now()) / 1000));
  const humans = [...roster.values()].filter((p) => !p.bot);
  const ready = humans.filter((p) => p.rematch).length;
  const text = `La siguiente partida empieza en ${left} s` +
    (humans.length > 1 ? ` · ${ready} de ${humans.length} listos para jugar otra vez` : "");
  const st = $("matchend-status");
  if (st.textContent !== text) st.textContent = text;
}

$("matchend-again").addEventListener("click", () => {
  if (!room || rematchSent) return;
  rematchSent = true;
  room.send("rematch");
  if (rosterInfo) renderMatchEnd(rosterInfo);
});
$("matchend-menu").addEventListener("click", () => {
  leaving = true;
  hideMatchEnd();
  void room?.leave();
});

/** Para ordenar la tabla: primero los del equipo `primero` (0 si no hay equipos). */
const deEquipo = (p: RosterEntry, primero: Equipo) => (p.equipo === undefined || p.equipo === primero ? 0 : 1);
/** Dentro de cada equipo se ordena por bajas; una zona tomada vale como dos. */
const puntua = (p: RosterEntry) => p.kills + 2 * (p.capturas ?? 0);
/** Fila con el nombre del equipo y sus puntos. */
function filaEquipo(equipo: Equipo, puntos: [number, number] | undefined, columnas: number) {
  const tr = document.createElement("tr"), td = document.createElement("td"), b = document.createElement("b");
  tr.className = "fila-equipo";
  tr.style.setProperty("--equipo", TONO[equipo]);
  td.colSpan = columnas;
  b.textContent = puntos ? `${puntos[equipo]} puntos` : "";
  td.append(`Equipo ${EQUIPOS[equipo]}${equipo === miEquipo() ? " · el tuyo" : ""}`, b);
  tr.append(td);
  return tr;
}

function renderScoreboard() {
  const body = $("scoreboard-body");
  body.replaceChildren();
  const porEquipos = !!rosterInfo?.equipos, puntos = rosterInfo?.puntos, mio = miEquipo() ?? 0;
  const players = [...roster.values()].sort((a, b) => (porEquipos ? Number(a.bot) - Number(b.bot) : 0) || deEquipo(a, mio) - deEquipo(b, mio) || puntua(b) - puntua(a) || a.deaths - b.deaths);
  $("scoreboard").classList.toggle("con-zonas", !!puntos);
  let bando: Equipo | undefined;
  for (const p of players) {
    if (p.equipo !== undefined && p.equipo !== bando) { bando = p.equipo; body.append(filaEquipo(bando, puntos, 4)); }
    const tr = document.createElement("tr");
    if (p.id === myId) tr.classList.add("me");
    if (!p.alive) tr.classList.add("dead");
    for (const v of [p.name, ...(puntos ? [String(p.capturas ?? 0)] : []), String(p.kills), String(p.deaths)]) {
      const td = document.createElement("td");
      td.textContent = v;
      tr.append(td);
    }
    body.append(tr);
  }
  const modo = modoDe(rosterInfo?.modo), limit = rosterInfo?.fragLimit ?? modo.limite;
  $("scoreboard-title").textContent = modo.zonas ? `${modo.nombre} · primer equipo a ${limit} puntos` : modo.id === "todos" ? `Marcador · primero a ${limit} bajas`
    : `${modo.nombre} · ${limit ? `primer equipo a ${limit} bajas` : "sin límite de bajas"}`;
}

let lastFrame = performance.now();
/** Cuadros del mapa dibujados con el menú abierto. */
let menuFrames = 0;
function frame(now: number) {
  const dt = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;
  frameDt = dt;

  accumulator += dt;
  while (accumulator >= DT) {
    fixedTick();
    accumulator -= DT;
  }

  correction.multiplyScalar(Math.pow(0.001, dt));
  // El retroceso se recupera solo; la sacudida y el hundimiento al aterrizar se apagan
  const rec = Math.pow(0.004, dt);
  recoilPitch *= rec; recoilYaw *= rec;
  shake *= Math.pow(0.0005, dt);
  landDip *= Math.pow(0.0008, dt);
  if (room) {
    // La cámara va al estado predicho más el trozo de tick que ya pasó, con las teclas de ahora:
    // el movimiento responde en el mismo fotograma en vez de esperar al siguiente tick.
    Object.assign(vis, pred);
    if (me.alive && snapshotsReceived > 0) stepMove(vis, moveKeysFor(moveKeys(), predWeapon), aimYaw(), accumulator, boxes, speedK(predWeapon), aimPitch());
    const view = new THREE.Vector3(vis.x, vis.y, vis.z).add(correction);
    // Escalones y bordillos: la altura de la cámara los sigue con suavidad en vez de dar un salto
    if (!camYReady || Math.abs(view.y - camY) > 0.9) { camY = view.y; camYReady = true; }
    else camY += (view.y - camY) * (1 - Math.exp(-dt * (vis.onGround ? 16 : 60)));
    view.y = camY;
    // Balanceo de la cámara al caminar (muy leve; casi nada apuntando)
    const moving = me.alive && pred.onGround ? Math.min(1, horizSpeed / SPRINT_SPEED) : 0;
    bobPhase += dt * (7 + moving * 6) * (moving > 0.05 ? 1 : 0);
    const bobK = moving * (aiming ? 0.25 : 1);
    const bobY = Math.sin(bobPhase * 2) * 0.022 * bobK, bobRoll = Math.sin(bobPhase) * 0.004 * bobK;
    // Inclinación al moverse de lado
    const side = (pred.vx ?? 0) * Math.cos(yaw) - (pred.vz ?? 0) * Math.sin(yaw);
    strafeRoll += (-side * 0.0035 - strafeRoll) * Math.min(1, dt * 8);
    const sh = shake * Math.sin(now * 0.09);
    // al deslizarse la cámara baja y se inclina un poco
    slideCam += ((me.alive && vis.slide ? 1 : 0) - slideCam) * (1 - Math.exp(-dt * (vis.slide ? 14 : 8)));
    const low = slideCam * (EYE_HEIGHT - SLIDE_EYE_HEIGHT);
    world.setView(view.x, view.y, view.z, aimYaw() + sh * 0.3, aimPitch() + sh * 0.2, strafeRoll + bobRoll + sh + slideCam * 0.06, bobY - landDip - low);
    radar.draw({ x: view.x, y: pred.y, z: view.z, yaw, onGround: pred.onGround, alive: me.alive }, now, companeros, miEquipo() === undefined ? undefined : TONO[miEquipo()!]);
    zonas?.update(world.camera, { x: view.x, y: pred.y, z: view.z }, me.alive);
  } else {
    // Vista del menú: la cámara gira lentamente alrededor del mapa, por encima de los tejados.
    const a = now / 20000;
    const b = mapDef.bounds;
    const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
    const rad = Math.max(b.maxX - b.minX, b.maxZ - b.minZ) * (mapDef.model ? 0.55 : 0.37);
    const h = mapDef.model ? 18 : 4.5;
    // Estación orbital: desde afuera, girando alrededor de la estación con la Tierra debajo
    if (mapDef.orbital) world.setView(Math.sin(a) * 110, 58, 10 + Math.cos(a) * 110, a, -0.4);
    // Orbital Frontier: desde el espacio, girando alrededor de las plataformas
    else if (mapDef.frontier) world.setView(Math.sin(a) * 190, 100, -19 + Math.cos(a) * 190, a, -0.42);
    // Hipercubo: dentro de la sala, por encima de los cubos del piso, mirando hacia la espiral central
    else if (mapDef.cubeRoom) world.setView(Math.sin(a * 1.5) * 36, 24, Math.cos(a * 1.5) * 36, a * 1.5, -0.2);
    // Selva Profunda: entre los árboles, mirando de lado a lado la gran escalera del centro
    else if (mapDef.selva) world.setView(-3.2, 18.6, 9, Math.sin(a * 2) * 0.35, 0.12);
    // Tres Islas: desde el aire, girando alrededor de las tres islas
    else if (mapDef.terrain) world.setView(Math.sin(a) * 135, 52, Math.cos(a) * 135, a, -0.34);
    // El Castillo: desde el aire, girando alrededor de la fortaleza
    else if (mapDef.castle) world.setView(Math.sin(a) * 95, 48, 3 + Math.cos(a) * 95, a, -0.4);
    else world.setView(cx + Math.sin(a) * rad, h, cz + Math.cos(a) * rad, a, mapDef.model ? -0.38 : -0.12);
  }

  updateRemotes(now);
  if (room) updateHud();
  // con el menú abierto el mapa queda tapado por su fondo: solo se dibuja un momento, al terminar de cargar
  if (!booting && (room || menuFrames < 30)) menuFrames = room ? 0 : menuFrames + 1;
  else { lookDX = lookDY = 0; requestAnimationFrame(frame); return; }
  world.render(dt, {
    speed: horizSpeed, onGround: pred.onGround, lookDX, lookDY,
    reloading: me.reloading, alive: !!room && me.alive,
    aiming: aiming && slotStats[me.weapon].zoomFov > 0 && !me.reloading && !me.switching,
    sprinting,
    sliding: slideCam,
    reloadSeconds: slotStats[me.weapon].reloadTicks * DT,
  });
  lookDX = lookDY = 0;
  // bajo el agua todo suena apagado
  const uw = world.underwater;
  if (uw !== wasUnderwater) { wasUnderwater = uw; sfx.underwater(uw); }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}
function lerpAngle(a: number, b: number, t: number) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

// Solo en desarrollo: utilidades para depurar desde la consola del navegador.
if (import.meta.env.DEV || import.meta.env.VITE_DEBUG === "1") {
  Object.assign(window, {
    __game: {
      get pred() { return pred; }, get me() { return me; }, get myId() { return myId; }, get radar() { return radar; },
      get yaw() { return yaw; }, get pitch() { return pitch; }, get recoil() { return [recoilPitch, recoilYaw, bloom, shake, landDip]; }, get pending() { return pending.length; }, get seq() { return seq; },
      look(y: number, p: number) { yaw = y; pitch = p; },
      get others() { return remoteBuffer.length ? [...remoteBuffer[remoteBuffer.length - 1].others.values()] : []; },
      fire(on: boolean) { mouseDown = on; },
      get corr() { return corrStats; },
      get renderer() { return world.renderer; },
      get world() { return world; },
      music,
      get vis() { return vis; },
      key(code: string, on: boolean) { if (on) keysDown.add(code); else keysDown.delete(code); },
      aim(on: boolean) { aiming = on; },
      /** Distancia libre desde los ojos en la dirección dada (horizontal). */
      clear(y: number) { return Math.min(...[0.3, 1, EYE_HEIGHT].map((h) => rayMap(pred.x, pred.y + h, pred.z, -Math.sin(y), 0, -Math.cos(y), 30, boxes))); },
    },
  });
}
