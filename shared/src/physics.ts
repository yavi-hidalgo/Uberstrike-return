// Física determinista compartida. El servidor la usa como autoridad y el cliente
// la usa para "predecir" su propio movimiento sin esperar al servidor.

import {
  AIM_SPEED_K, AIR_ACCEL, EYE_HEIGHT, GRAVITY, GROUND_ACCEL, GROUND_FRICTION, JUMP_VELOCITY, KEY, MOVE_SPEED, SPRINT_SPEED,
  PLAYER_HEIGHT, PLAYER_RADIUS, SLIDE_COOLDOWN, SLIDE_EYE_HEIGHT, SLIDE_FRICTION, SLIDE_HEIGHT, SLIDE_SPEED, SLIDE_TIME,
  SLIDE_STAMINA, STAMINA_DELAY, STAMINA_MAX, STAMINA_MIN, STAMINA_RECHARGE,
} from "./constants";
import {
  AIR_MAX, AIR_REFILL, FLOAT_DEPTH, SWIM_DEPTH, SWIM_DRAG, SWIM_RISE, SWIM_SPEED, WADE_K,
} from "./constants";
import type { Box, Terrain } from "./map";
import { MAPS, DEFAULT_MAP } from "./maps";
import { PAD_RADIUS, type Pad } from "./hipercubo";
import { golpe, muevePrismas, rayPrisma, sueloPrismas } from "./prismas";
const MAP_BOXES: Box[] = MAPS[DEFAULT_MAP].boxes;
/** Trampolines de cada mapa, por su lista de cajas (stepMove solo recibe las cajas). */
const padsOf = new WeakMap<Box[], Pad[]>();
for (const m of Object.values(MAPS)) if (m.pads?.length) padsOf.set(m.boxes, m.pads);
/** Relieve (con agua y túneles) de cada mapa, por su lista de cajas. Sin relieve el suelo es y = 0. */
const terrainOf = new WeakMap<Box[], Terrain>();
for (const m of Object.values(MAPS)) if (m.terrain) terrainOf.set(m.boxes, m.terrain);
/** Mapas suspendidos en el vacío (Orbital Frontier): sin suelo en y = 0. */
const vacios = new WeakSet<Box[]>();
for (const m of Object.values(MAPS)) if (m.vacio) vacios.add(m.boxes);
/** ¿Es un mapa sin suelo por debajo? */
export function sinSuelo(boxes: Box[]): boolean { return vacios.has(boxes); }
/** Relieve del mapa de estas cajas (o nada). */
export function terrainFor(boxes: Box[]): Terrain | undefined { return terrainOf.get(boxes); }

export interface MoveState {
  x: number;
  y: number; // pies
  z: number;
  vy: number;
  onGround: boolean;
  /** Velocidad horizontal (m/s). Si falta se toma como 0. */
  vx?: number;
  vz?: number;
  /** Segundos de deslizamiento que quedan (0 o ausente: no se desliza). */
  slide?: number;
  /** Segundos hasta poder deslizarse otra vez. */
  slideCd?: number;
  /** La tecla de deslizarse estaba pulsada el tick anterior (se desliza al pulsarla, no al mantenerla). */
  slideKey?: boolean;
  /** Energía para correr, en segundos de carrera (ausente: llena). */
  stamina?: number;
  /** Segundos hasta que la energía empiece a recargarse. */
  staminaCd?: number;
  /** Corría el tick anterior (sigue corriendo hasta gastar toda la energía). */
  sprinting?: boolean;
  /** Se quedó sin energía corriendo: no vuelve a correr hasta soltar la tecla (evita tirones a ratos). */
  sprintLock?: boolean;
  /** Vuela lanzado por un trampolín (número del trampolín + 1; 0 o ausente: no). Las teclas no lo desvían hasta aterrizar. */
  pad?: number;
  /** Segundos de aire que le quedan bajo el agua (ausente: lleno). */
  air?: number;
  /** Nada (tiene el pecho bajo el agua). */
  swim?: boolean;
  /** Trepa desde el agua a un borde a esta altura: sube recto y, al pasarla, avanza (0 o ausente: no). */
  climb?: number;
}

/** Aire que le queda (0..1). */
export function airFrac(s: MoveState): number {
  return Math.max(0, Math.min(1, (s.air ?? AIR_MAX) / AIR_MAX));
}

/** ¿Tiene los ojos bajo el agua? */
export function eyesUnderwater(s: MoveState, boxes: Box[]): boolean {
  const T = terrainOf.get(boxes);
  return !!T && s.y + eyeHeight(s) < T.water;
}

/** Energía para correr que le queda (0..1). */
export function staminaFrac(s: MoveState): number {
  return Math.max(0, Math.min(1, (s.stamina ?? STAMINA_MAX) / STAMINA_MAX));
}

/** Altura de los ojos sobre los pies (más baja al deslizarse). */
export function eyeHeight(s: MoveState): number {
  return s.slide ? SLIDE_EYE_HEIGHT : EYE_HEIGHT;
}

export interface InputCmd {
  seq: number;
  keys: number;
  yaw: number;
  pitch: number;
}

export function forwardVector(yaw: number): [number, number] {
  return [-Math.sin(yaw), -Math.cos(yaw)];
}

export function aimDirection(yaw: number, pitch: number): [number, number, number] {
  const c = Math.cos(pitch);
  return [-Math.sin(yaw) * c, Math.sin(pitch), -Math.cos(yaw) * c];
}

function overlaps(s: MoveState, b: Box): boolean {
  return (
    s.x + PLAYER_RADIUS > b.min[0] && s.x - PLAYER_RADIUS < b.max[0] &&
    s.y + PLAYER_HEIGHT > b.min[1] && s.y < b.max[1] &&
    s.z + PLAYER_RADIUS > b.min[2] && s.z - PLAYER_RADIUS < b.max[2]
  );
}

const EPS = 1e-4;
/** Altura máxima que se sube caminando (escalones, bordillos). */
export const STEP_UP = 0.55;

// ---------- Rejilla espacial (XZ) para no revisar miles de cajas en cada consulta ----------
const CELL = 4;
interface Grid { cells: Map<number, number[]>; stamp: Uint32Array; mark: number }
const grids = new WeakMap<Box[], Grid>();
const key = (ix: number, iz: number) => (ix + 32768) * 65536 + (iz + 32768);

function gridFor(boxes: Box[]): Grid {
  let g = grids.get(boxes);
  if (g && g.stamp.length === boxes.length) return g;
  const cells = new Map<number, number[]>();
  boxes.forEach((b, i) => {
    const x0 = Math.floor(b.min[0] / CELL), x1 = Math.floor(b.max[0] / CELL);
    const z0 = Math.floor(b.min[2] / CELL), z1 = Math.floor(b.max[2] / CELL);
    for (let ix = x0; ix <= x1; ix++) for (let iz = z0; iz <= z1; iz++) {
      const k = key(ix, iz);
      let list = cells.get(k);
      if (!list) cells.set(k, (list = []));
      list.push(i);
    }
  });
  g = { cells, stamp: new Uint32Array(boxes.length), mark: 0 };
  grids.set(boxes, g);
  return g;
}

/** Cajas cuya huella XZ toca el rectángulo dado (sin repetidos). */
export function boxesNear(boxes: Box[], minX: number, maxX: number, minZ: number, maxZ: number, out: Box[] = []): Box[] {
  const g = gridFor(boxes);
  g.mark = (g.mark + 1) >>> 0 || 1;
  out.length = 0;
  for (let ix = Math.floor(minX / CELL); ix <= Math.floor(maxX / CELL); ix++) {
    for (let iz = Math.floor(minZ / CELL); iz <= Math.floor(maxZ / CELL); iz++) {
      const list = g.cells.get(key(ix, iz));
      if (!list) continue;
      for (const i of list) {
        if (g.stamp[i] === g.mark) continue;
        g.stamp[i] = g.mark;
        out.push(boxes[i]);
      }
    }
  }
  return out;
}

const near: Box[] = [];
const ledgeNear: Box[] = [];

// Muestras de la huella del jugador sobre el relieve: centro, esquinas y medios de cada lado
const FOOT: [number, number][] = [[0, 0], [1, 1], [1, -1], [-1, 1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]];
/** Suelo más alto bajo la huella del jugador. */
function footFloor(T: Terrain, x: number, z: number, y: number): number {
  let f = -Infinity;
  for (const [a, b] of FOOT) { const v = T.floor(x + a * PLAYER_RADIUS, z + b * PLAYER_RADIUS, y); if (v > f) f = v; }
  return f;
}
/** Techo más bajo sobre la huella del jugador. */
function footCeil(T: Terrain, x: number, z: number, y: number): number {
  let c = Infinity;
  for (const [a, b] of FOOT) { const v = T.ceil(x + a * PLAYER_RADIUS, z + b * PLAYER_RADIUS, y); if (v < c) c = v; }
  return c;
}
/** Pendiente más empinada que se sube caminando (altura por metro recorrido, ~51°). */
const MAX_SLOPE = 1.25;

/**
 * Nadando en la superficie: ¿hay delante un borde al que subirse (muelle, cubierta, roca baja)?
 * Devuelve la altura del borde o null. Hace falta sitio libre encima de la cabeza hasta arriba del borde.
 */
function ledgeAhead(s: MoveState, fwdX: number, fwdZ: number, boxes: Box[], T: Terrain): number | null {
  const lo = T.water - 0.6, hi = T.water + 1.5;
  const px = s.x + fwdX * 0.75, pz = s.z + fwdZ * 0.75, q = 0.3;
  let top = -Infinity;
  const tf = T.floor(px, pz, hi);
  if (tf >= lo && tf <= hi) top = tf;
  for (const b of boxesNear(boxes, px - q, px + q, pz - q, pz + q, ledgeNear)) {
    if (b.kind === "invisible" || b.max[1] < lo || b.max[1] > hi || b.max[1] <= top) continue;
    if (px + q > b.min[0] && px - q < b.max[0] && pz + q > b.min[2] && pz - q < b.max[2]) top = b.max[1];
  }
  if (top === -Infinity || top <= s.y + 0.6) return null;
  const r = PLAYER_RADIUS;
  for (const b of boxesNear(boxes, s.x - r, s.x + r, s.z - r, s.z + r, ledgeNear)) {
    if (b.min[1] < s.y + PLAYER_HEIGHT - 0.05 || b.min[1] > top + PLAYER_HEIGHT) continue;
    if (s.x + r > b.min[0] && s.x - r < b.max[0] && s.z + r > b.min[2] && s.z - r < b.max[2]) return null;
  }
  if (footCeil(T, s.x, s.z, s.y) < top + PLAYER_HEIGHT) return null;
  return top;
}

/** Avanza un tick de simulación. Modifica `s` en el lugar. */
/** `speedK` multiplica la velocidad según el arma en la mano (con la hoja se corre más rápido). */
/** `pitch` (hacia dónde mira, arriba o abajo) solo cuenta nadando: se nada en la dirección de la mirada. */
export function stepMove(s: MoveState, keys: number, yaw: number, dt: number, boxes: Box[] = MAP_BOXES, speedK = 1, pitch = 0): void {
  const T = terrainOf.get(boxes);
  // con el pecho bajo el agua se nada (trepando a un borde, no)
  const swim = !!T && s.y + SWIM_DEPTH < T.water && !(s.climb && s.vy > 0);
  let fx = 0, fz = 0;
  if (keys & KEY.FORWARD) fz += 1;
  if (keys & KEY.BACK) fz -= 1;
  if (keys & KEY.RIGHT) fx += 1;
  if (keys & KEY.LEFT) fx -= 1;

  const [fwdX, fwdZ] = forwardVector(yaw);
  // derecha = adelante rotado -90° alrededor de Y
  const rightX = -fwdZ, rightZ = fwdX;
  let vx = fwdX * fz + rightX * fx;
  let vz = fwdZ * fz + rightZ * fx;
  const len = Math.hypot(vx, vz);
  const wasGround = s.onGround;

  if (swim) {
    // ---- Nadar: adelante según la mirada (también arriba o abajo), Espacio sube, Ctrl/C baja ----
    s.sprinting = false;
    if (!(keys & KEY.SPRINT)) s.sprintLock = false;
    if (s.staminaCd) s.staminaCd = Math.max(0, s.staminaCd - dt);
    else s.stamina = Math.min(STAMINA_MAX, (s.stamina ?? STAMINA_MAX) + dt * (STAMINA_MAX / STAMINA_RECHARGE));
    s.slide = 0;
    s.slideKey = (keys & KEY.SLIDE) !== 0;
    if (s.slideCd) s.slideCd = Math.max(0, s.slideCd - dt);
    s.pad = 0;
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const dx = fwdX * cp * fz + rightX * fx, dz = fwdZ * cp * fz + rightZ * fx;
    let dy = sp * fz;
    if (keys & KEY.JUMP) dy += 1;
    if (keys & KEY.SLIDE) dy -= 1;
    const dl = Math.hypot(dx, dy, dz), top = SWIM_SPEED * Math.min(1, speedK);
    let tx = 0, ty = 0, tz = 0;
    if (dl > 1e-6) { tx = dx / dl * top; ty = dy / dl * top; tz = dz / dl * top; }
    // sin nadar hacia arriba ni abajo, flota hacia la superficie; arriba se queda asomando la cabeza
    const floatY = T.water - FLOAT_DEPTH;
    if (Math.abs(ty) < 0.05) ty = Math.max(-2, Math.min(SWIM_RISE, (floatY - s.y) * 3));
    else if (ty > 0) ty = Math.min(ty, Math.max(0, (floatY - s.y) * 3));
    const k = 1 - Math.exp(-SWIM_DRAG * dt);
    const cvx = s.vx ?? 0, cvz = s.vz ?? 0;
    vx = cvx + (tx - cvx) * k;
    vz = cvz + (tz - cvz) * k;
    s.vy += (ty - s.vy) * k;
    // salir del agua: en la superficie, Espacio con un borde delante (muelle, cubierta) te sube a él
    if ((keys & KEY.JUMP) && s.y >= floatY - 0.3) {
      const ledge = ledgeAhead(s, fwdX, fwdZ, boxes, T);
      if (ledge !== null) {
        s.vy = Math.sqrt(2 * GRAVITY * Math.max(0.3, ledge + 0.35 - s.y));
        s.climb = ledge;
        vx = vz = 0;
      }
    }
  } else {
    // Velocidad deseada: correr solo hacia delante y sin apuntar; apuntando se va más lento
    const aiming = (keys & KEY.AIM) !== 0;
    // Correr gasta energía: para empezar hace falta un mínimo; ya corriendo, se sigue hasta vaciarla
    const wantsSprint = (keys & KEY.SPRINT) !== 0 && fz > 0 && !aiming && !(keys & KEY.FIRE);
    let stamina = s.stamina ?? STAMINA_MAX;
    if (!wantsSprint) s.sprintLock = false;
    const sprint = wantsSprint && !s.sprintLock && (s.sprinting ? stamina > 0 : stamina >= STAMINA_MIN);
    s.sprinting = sprint;
    if (sprint) {
      stamina = Math.max(0, stamina - dt);
      s.staminaCd = STAMINA_DELAY;
      if (stamina <= 0) s.sprintLock = true;
    } else if (s.staminaCd) {
      s.staminaCd = Math.max(0, s.staminaCd - dt);
    } else {
      stamina = Math.min(STAMINA_MAX, stamina + dt * (STAMINA_MAX / STAMINA_RECHARGE));
    }
    s.stamina = stamina;
    // con el agua por las rodillas se camina más lento
    const wade = T && s.y < (T.vado ? T.vado(s.x, s.z) : T.water) - 0.35 ? WADE_K : 1;
    const top = (sprint ? SPRINT_SPEED : aiming ? MOVE_SPEED * AIM_SPEED_K : MOVE_SPEED) * speedK * wade;
    const tx = len > 0 ? (vx / len) * top : 0, tz = len > 0 ? (vz / len) * top : 0;
    // Aceleración y fricción: la velocidad se acerca a la deseada en vez de saltar a ella
    const rate = (wasGround ? (len > 0 ? GROUND_ACCEL : GROUND_FRICTION) : AIR_ACCEL) * dt;
    let cvx = s.vx ?? 0, cvz = s.vz ?? 0;

    // ---- Deslizarse: corriendo hacia delante y pulsando la tecla, sale disparado y frena poco a poco ----
    const slideKey = (keys & KEY.SLIDE) !== 0;
    const slidePressed = slideKey && !s.slideKey;
    s.slideKey = slideKey;
    if (s.slideCd) s.slideCd = Math.max(0, s.slideCd - dt);
    if (!s.slide && slidePressed && wasGround && !s.slideCd && sprint) {
      const hs = Math.hypot(cvx, cvz);
      if (hs > (MOVE_SPEED + 0.8) * speedK) {
        s.slide = SLIDE_TIME;
        s.stamina = Math.max(0, s.stamina - SLIDE_STAMINA);
        const k = Math.max(hs, SLIDE_SPEED * speedK) / hs;
        cvx *= k; cvz *= k;
      }
    }
    let sliding = false;
    if (s.slide) {
      sliding = true;
      const sp = Math.hypot(cvx, cvz);
      // se acaba al saltar (conserva el impulso), al caer de un borde, al frenarse o al pasar el tiempo
      if (!wasGround || (keys & KEY.JUMP) || sp < 2.5 || s.slide <= dt + 1e-6) {
        s.slide = 0;
        s.slideCd = SLIDE_COOLDOWN;
        vx = cvx; vz = cvz;
      } else {
        s.slide -= dt;
        const k = Math.max(0, sp - SLIDE_FRICTION * dt) / sp;
        vx = cvx * k; vz = cvz * k;
      }
    }

    const dvx = tx - cvx, dvz = tz - cvz;
    const dv = Math.hypot(dvx, dvz);
    if (s.climb) {
      // trepando: recto hacia arriba hasta pasar el borde; ahí un empujón hacia delante lo deja encima
      if (s.y >= s.climb - 0.02) { s.climb = 0; vx = fwdX * 3; vz = fwdZ * 3; }
      else if (s.vy <= 0) { s.climb = 0; vx = cvx; vz = cvz; }
      else { vx = 0; vz = 0; }
    }
    else if (sliding) { /* la velocidad ya la decidió el deslizamiento */ }
    // lanzado por un trampolín: sigue la parábola hasta aterrizar
    else if (s.pad && !wasGround) { vx = cvx; vz = cvz; }
    // en el aire, sin teclas, se conserva el impulso
    else if (!wasGround && len === 0) { vx = cvx; vz = cvz; }
    else if (dv <= rate) { vx = tx; vz = tz; }
    else { vx = cvx + (dvx / dv) * rate; vz = cvz + (dvz / dv) * rate; }

    if ((keys & KEY.JUMP) && s.onGround) {
      s.vy = JUMP_VELOCITY;
    }
    s.vy -= GRAVITY * dt;
  }
  s.onGround = false;

  // Solo revisamos las cajas cercanas al recorrido de este tick
  const reach = PLAYER_RADIUS + Math.max(SPRINT_SPEED * 1.2, Math.hypot(vx, vz)) * dt + 0.2;
  const cand = boxesNear(boxes, s.x - reach, s.x + reach, s.z - reach, s.z + reach, near);

  // Si algo bloquea el paso pero es un escalón bajo y hay sitio encima, se sube.
  const tryStep = (b: Box): boolean => {
    if (!wasGround || s.vy > 0) return false;
    const top = b.max[1];
    if (top - s.y > STEP_UP || top <= s.y) return false;
    const oldY = s.y;
    s.y = top + EPS;
    for (const o of cand) if (overlaps(s, o)) { s.y = oldY; return false; }
    if (T && footCeil(T, s.x, s.z, s.y) < s.y + PLAYER_HEIGHT) { s.y = oldY; return false; }
    s.vy = 0;
    s.onGround = true;
    return true;
  };
  // Relieve: tras mover en un eje, ¿cabe ahí? Sube pendientes suaves; las empinadas y las paredes de roca frenan.
  const terrainFits = (moved: number): boolean => {
    if (!T) return true;
    const climb = wasGround && s.vy <= 0 ? Math.min(STEP_UP, 0.1 + moved * MAX_SLOPE) : swim ? 0.3 : 0.15;
    const f = footFloor(T, s.x, s.z, s.y);
    if (f - s.y > climb) return false;
    if (footCeil(T, s.x, s.z, s.y) < s.y + PLAYER_HEIGHT - EPS) return false;
    if (f > s.y) s.y = f;
    return true;
  };

  const posX = vx > 0, posZ = vz > 0;
  let bumped = false;
  if (T?.prismas || (cand.length && cand[0].poly)) {
    // mapa de prismas (Orbital Frontier, Selva Profunda): el jugador es un cilindro que resbala por las paredes en diagonal
    const q = muevePrismas(s, vx, vz, dt, wasGround, cand, STEP_UP, T);
    s.vx = q.vx;
    s.vz = q.vz;
    if (wasGround && !s.onGround && s.vy <= 0) {
      const f = sueloPrismas(s.x, s.y, s.z, cand, STEP_UP, T);
      if (f > -Infinity) { s.y = f; s.vy = 0; s.onGround = true; }
    }
    if (s.pad && (s.onGround || q.bumped)) s.pad = 0;
    return;
  }
  if (vacios.has(boxes)) { s.x += vx * dt; s.y += s.vy * dt; s.z += vz * dt; s.vx = vx; s.vz = vz; return; } // cae al vacío
  // Eje X
  const x0 = s.x, y0 = s.y;
  s.x += vx * dt;
  for (const b of cand) {
    if (overlaps(s, b) && !tryStep(b)) {
      s.x = posX ? b.min[0] - PLAYER_RADIUS - EPS : b.max[0] + PLAYER_RADIUS + EPS;
      vx = 0;
      bumped = true;
    }
  }
  if (s.x !== x0 && !terrainFits(Math.abs(s.x - x0))) { s.x = x0; s.y = y0; vx = 0; bumped = true; }
  // Eje Z
  const z0 = s.z, y1 = s.y;
  s.z += vz * dt;
  for (const b of cand) {
    if (overlaps(s, b) && !tryStep(b)) {
      s.z = posZ ? b.min[2] - PLAYER_RADIUS - EPS : b.max[2] + PLAYER_RADIUS + EPS;
      vz = 0;
      bumped = true;
    }
  }
  if (s.z !== z0 && !terrainFits(Math.abs(s.z - z0))) { s.z = z0; s.y = y1; vz = 0; bumped = true; }
  s.vx = vx;
  s.vz = vz;
  // Eje Y
  const vyMove = s.vy;
  s.y += s.vy * dt;
  for (const b of cand) {
    if (overlaps(s, b)) {
      if (s.vy <= 0) {
        s.y = b.max[1];
        s.onGround = true;
      } else {
        s.y = b.min[1] - PLAYER_HEIGHT - EPS;
        bumped = true;
      }
      s.vy = 0;
    }
  }
  if (T) {
    // suelo del relieve (si estaba muy por debajo, es una pared: eso lo frenan los ejes X y Z)
    const f = footFloor(T, s.x, s.z, s.y);
    if (s.y <= f && f - s.y <= STEP_UP + Math.max(0, -vyMove * dt) + 0.05) {
      s.y = f;
      if (s.vy < 0) s.vy = 0;
      s.onGround = true;
    }
    const c = footCeil(T, s.x, s.z, s.y);
    if (s.y + PLAYER_HEIGHT > c) {
      s.y = c - PLAYER_HEIGHT - EPS;
      if (s.vy > 0) s.vy = 0;
      bumped = true;
    }
  } else if (s.y <= 0) {
    s.y = 0;
    s.vy = 0;
    s.onGround = true;
  }
  // Bajar escalones y bordillos caminando, sin "caer": si al empezar el tick pisaba suelo, no saltó
  // y ahora no toca nada, se pega al suelo que haya justo debajo (hasta la altura de un escalón).
  // Más alto que eso (el techo de un contenedor) sí es una caída.
  if (wasGround && !s.onGround && s.vy <= 0 && !swim) {
    let floor = s.y - STEP_UP <= 0 ? 0 : -Infinity;
    if (T) {
      floor = footFloor(T, s.x, s.z, s.y);
      if (floor > s.y + EPS || floor < s.y - STEP_UP) floor = -Infinity;
    }
    for (const b of cand) {
      const top = b.max[1];
      if (top > s.y + EPS || top < s.y - STEP_UP || top <= floor) continue;
      if (s.x + PLAYER_RADIUS > b.min[0] && s.x - PLAYER_RADIUS < b.max[0] &&
          s.z + PLAYER_RADIUS > b.min[2] && s.z - PLAYER_RADIUS < b.max[2]) floor = top;
    }
    if (floor > -Infinity) {
      s.y = floor;
      s.vy = 0;
      s.onGround = true;
    }
  }
  // El vuelo del trampolín acaba al aterrizar o al chocar con algo; desde ahí, control normal.
  if (s.pad && (s.onGround || bumped)) s.pad = 0;
  // Trampolines: al pisar uno, sale lanzado hacia su destino (desde donde esté, para caer justo ahí).
  const pads = s.onGround ? padsOf.get(boxes) : undefined;
  if (pads) {
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i];
      if (Math.abs(s.y - p.y) > 0.05 || Math.hypot(s.x - p.x, s.z - p.z) > PAD_RADIUS) continue;
      const t = p.n * dt;
      s.vx = (p.tx - s.x) / t;
      s.vz = (p.tz - s.z) / t;
      s.vy = p.vy;
      s.onGround = false;
      s.slide = 0;
      s.pad = i + 1;
      break;
    }
  }
  // Aire: se gasta con los ojos bajo el agua y se llena enseguida al sacar la cabeza
  if (T) {
    const air = s.air ?? AIR_MAX;
    s.air = s.y + eyeHeight(s) < T.water ? Math.max(0, air - dt) : Math.min(AIR_MAX, air + dt * (AIR_MAX / AIR_REFILL));
    s.swim = s.y + SWIM_DEPTH < T.water;
  }
}

/**
 * Recorre las celdas de la rejilla que atraviesa un rayo (en el plano XZ), en orden,
 * y llama a `visit` con las cajas de cada celda. Se detiene cuando `visit` devuelve true
 * o cuando la celda empieza más lejos que `maxDist`.
 */
function traverse(boxes: Box[], ox: number, oz: number, dx: number, dz: number, maxDist: () => number, visit: (b: Box) => void) {
  const g = gridFor(boxes);
  g.mark = (g.mark + 1) >>> 0 || 1;
  let ix = Math.floor(ox / CELL), iz = Math.floor(oz / CELL);
  const stepX = dx > 0 ? 1 : -1, stepZ = dz > 0 ? 1 : -1;
  const tDeltaX = Math.abs(dx) > 1e-9 ? CELL / Math.abs(dx) : Infinity;
  const tDeltaZ = Math.abs(dz) > 1e-9 ? CELL / Math.abs(dz) : Infinity;
  let tMaxX = Math.abs(dx) > 1e-9 ? ((dx > 0 ? (ix + 1) * CELL - ox : ox - ix * CELL) / Math.abs(dx)) : Infinity;
  let tMaxZ = Math.abs(dz) > 1e-9 ? ((dz > 0 ? (iz + 1) * CELL - oz : oz - iz * CELL) / Math.abs(dz)) : Infinity;
  let tEnter = 0;
  for (let guard = 0; guard < 4096 && tEnter <= maxDist(); guard++) {
    const list = g.cells.get(key(ix, iz));
    if (list) for (const i of list) {
      if (g.stamp[i] === g.mark) continue;
      g.stamp[i] = g.mark;
      visit(boxes[i]);
    }
    if (tMaxX < tMaxZ) { tEnter = tMaxX; tMaxX += tDeltaX; ix += stepX; }
    else { tEnter = tMaxZ; tMaxZ += tDeltaZ; iz += stepZ; }
  }
}

const AXES: [number, number, number][] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

/**
 * Distancia hasta el relieve a lo largo del rayo (Infinity si no lo toca antes de `maxDist`).
 * Recorre una rejilla gruesa con la altura máxima de cada celda: las celdas por las que el rayo pasa
 * por encima se saltan enteras; en las demás se avanza a pasos de 25 cm y se afina el punto de impacto.
 */
function rayTerrain(T: Terrain, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDist: number): number {
  const c = T.coarse;
  if (T.solid(ox, oy, oz)) return 0;
  const lx = (ox - c.x0) / c.cell, lz = (oz - c.z0) / c.cell;
  const ddx = dx / c.cell, ddz = dz / c.cell;
  let ix = Math.floor(lx), iz = Math.floor(lz);
  const stepX = ddx > 0 ? 1 : -1, stepZ = ddz > 0 ? 1 : -1;
  const tDX = Math.abs(ddx) > 1e-12 ? 1 / Math.abs(ddx) : Infinity;
  const tDZ = Math.abs(ddz) > 1e-12 ? 1 / Math.abs(ddz) : Infinity;
  let tMX = Math.abs(ddx) > 1e-12 ? (ddx > 0 ? ix + 1 - lx : lx - ix) / Math.abs(ddx) : Infinity;
  let tMZ = Math.abs(ddz) > 1e-12 ? (ddz > 0 ? iz + 1 - lz : lz - iz) / Math.abs(ddz) : Infinity;
  let t0 = 0;
  for (let guard = 0; guard < 4096 && t0 < maxDist; guard++) {
    const t1 = Math.min(tMX, tMZ, maxDist);
    const m = c.max[Math.min(c.nz - 1, Math.max(0, iz)) * c.nx + Math.min(c.nx - 1, Math.max(0, ix))];
    if (Math.min(oy + dy * t0, oy + dy * t1) < m) {
      let prev = t0;
      for (let t = Math.min(t0 + 0.25, t1); ; t = Math.min(t + 0.25, t1)) {
        if (T.solid(ox + dx * t, oy + dy * t, oz + dz * t)) {
          let a = prev, b = t;
          for (let k = 0; k < 8; k++) {
            const mid = (a + b) / 2;
            if (T.solid(ox + dx * mid, oy + dy * mid, oz + dz * mid)) b = mid; else a = mid;
          }
          return b;
        }
        prev = t;
        if (t >= t1) break;
      }
    }
    if (t1 >= maxDist) break;
    t0 = t1;
    if (tMX < tMZ) { tMX += tDX; ix += stepX; } else { tMZ += tDZ; iz += stepZ; }
  }
  return Infinity;
}

/**
 * Intersección rayo-caja (método de slabs). Devuelve la distancia t >= 0 o Infinity.
 * `dir` debe estar normalizado.
 */
export function rayBox(
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  min: readonly number[], max: readonly number[],
): number {
  let tmin = 0, tmax = Infinity;
  const o = [ox, oy, oz], d = [dx, dy, dz];
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-9) {
      if (o[i] < min[i] || o[i] > max[i]) return Infinity;
    } else {
      let t1 = (min[i] - o[i]) / d[i];
      let t2 = (max[i] - o[i]) / d[i];
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return Infinity;
    }
  }
  return tmin;
}

/** Distancia hasta la primera pared del mapa a lo largo del rayo. */
export function rayMap(
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  maxDist: number, boxes: Box[] = MAP_BOXES,
): number {
  let best = maxDist;
  traverse(boxes, ox, oz, dx, dz, () => best, (b) => {
    if (b.walkOnly) return;
    const t = b.poly ? rayPrisma(ox, oy, oz, dx, dy, dz, b) : rayBox(ox, oy, oz, dx, dy, dz, b.min, b.max);
    if (t < best) best = t;
  });
  const T = terrainOf.get(boxes);
  if (T) {
    const t = rayTerrain(T, ox, oy, oz, dx, dy, dz, best);
    if (t < best) best = t;
  } else if (dy < 0 && !vacios.has(boxes)) {
    // suelo
    const t = -oy / dy;
    if (t >= 0 && t < best) best = t;
  }
  return best;
}

/** Como rayMap, pero también devuelve la normal de la superficie golpeada (para efectos). */
export function rayMapHit(
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  maxDist: number, boxes: Box[] = MAP_BOXES,
): { t: number; normal: [number, number, number]; kind: string | null } {
  let best = maxDist;
  let found: Box | null = null;
  let normalPrisma: [number, number, number] = [0, 1, 0];
  traverse(boxes, ox, oz, dx, dz, () => best, (b) => {
    if (b.kind === "invisible") return;
    const t = b.poly ? rayPrisma(ox, oy, oz, dx, dy, dz, b) : rayBox(ox, oy, oz, dx, dy, dz, b.min, b.max);
    if (t < best) { best = t; found = b; if (b.poly) normalPrisma = [golpe[0], golpe[1], golpe[2]]; }
  });
  let hitBox = found as Box | null;
  let normal: [number, number, number] = [0, 0, 0];
  let kind: string | null = hitBox ? hitBox.kind : null;
  const T = terrainOf.get(boxes);
  if (T) {
    const t = rayTerrain(T, ox, oy, oz, dx, dy, dz, best);
    if (t < best) {
      best = t; hitBox = null;
      const x = ox + dx * t, y = oy + dy * t, z = oz + dz * t;
      if (y >= T.floor(x, z, y + 0.3) - 0.3) {
        // la superficie del relieve: arena cerca del agua y en las pendientes suaves, roca en las empinadas
        normal = T.normal(x, z);
        kind = normal[1] > 0.8 ? "ground" : "rock";
      } else {
        // pared o techo de un túnel: la normal es el lado libre que mira hacia el disparo
        let bestDot = Infinity;
        for (const n of AXES) {
          if (T.solid(x + n[0] * 0.2, y + n[1] * 0.2, z + n[2] * 0.2)) continue;
          const d = n[0] * dx + n[1] * dy + n[2] * dz;
          if (d < bestDot) { bestDot = d; normal = [n[0], n[1], n[2]]; }
        }
        kind = "rock";
      }
    }
  } else if (dy < 0 && !vacios.has(boxes)) {
    const t = -oy / dy;
    if (t >= 0 && t < best) { best = t; hitBox = null; normal = [0, 1, 0]; kind = "ground"; }
  }
  if (hitBox?.poly) normal = normalPrisma;
  else if (hitBox) {
    const p = [ox + dx * best, oy + dy * best, oz + dz * best];
    let bestD = Infinity;
    for (let i = 0; i < 3; i++) {
      const dMin = Math.abs(p[i] - hitBox.min[i]);
      const dMax = Math.abs(p[i] - hitBox.max[i]);
      if (dMin < bestD) { bestD = dMin; normal = [0, 0, 0]; normal[i] = -1; }
      if (dMax < bestD) { bestD = dMax; normal = [0, 0, 0]; normal[i] = 1; }
    }
  }
  return { t: best, normal, kind };
}

/** ¿Hay línea de visión directa entre dos puntos? */
export function lineOfSight(
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  boxes: Box[] = MAP_BOXES,
): boolean {
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const dist = Math.hypot(dx, dy, dz);
  if (dist < 1e-6) return true;
  const t = rayMap(ax, ay, az, dx / dist, dy / dist, dz / dist, dist, boxes);
  return t >= dist - 1e-3;
}

export const HEAD_SIZE = 0.3; // la cabeza ocupa los últimos 30 cm del cuerpo

/** Caja de impacto del cuerpo y la cabeza de un jugador con pies en (x, y, z). `low`: deslizándose (más bajo). */
export function hitboxes(x: number, y: number, z: number, low = false) {
  const r = PLAYER_RADIUS;
  const h = low ? SLIDE_HEIGHT : PLAYER_HEIGHT;
  return {
    body: { min: [x - r, y, z - r], max: [x + r, y + h - HEAD_SIZE, z + r] },
    head: {
      min: [x - r * 0.7, y + h - HEAD_SIZE, z - r * 0.7],
      max: [x + r * 0.7, y + h, z + r * 0.7],
    },
  };
}

export { EYE_HEIGHT };
