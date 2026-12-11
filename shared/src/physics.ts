// Física determinista compartida. El servidor la usa como autoridad y el cliente
// la usa para "predecir" su propio movimiento sin esperar al servidor.

import {
  AIM_SPEED_K, AIR_ACCEL, EYE_HEIGHT, GRAVITY, GROUND_ACCEL, GROUND_FRICTION, JUMP_VELOCITY, KEY, MOVE_SPEED, SPRINT_SPEED,
  PLAYER_HEIGHT, PLAYER_RADIUS, SLIDE_COOLDOWN, SLIDE_EYE_HEIGHT, SLIDE_FRICTION, SLIDE_HEIGHT, SLIDE_SPEED, SLIDE_TIME,
  SLIDE_STAMINA, STAMINA_DELAY, STAMINA_MAX, STAMINA_MIN, STAMINA_RECHARGE,
} from "./constants";
import type { Box } from "./map";
import { MAPS, DEFAULT_MAP } from "./maps";
import { PAD_RADIUS, type Pad } from "./hipercubo";
const MAP_BOXES: Box[] = MAPS[DEFAULT_MAP].boxes;
/** Trampolines de cada mapa, por su lista de cajas (stepMove solo recibe las cajas). */
const padsOf = new WeakMap<Box[], Pad[]>();
for (const m of Object.values(MAPS)) if (m.pads?.length) padsOf.set(m.boxes, m.pads);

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

/** Avanza un tick de simulación. Modifica `s` en el lugar. */
/** `speedK` multiplica la velocidad según el arma en la mano (arma blanca: más rápido; minigun: más lento). */
export function stepMove(s: MoveState, keys: number, yaw: number, dt: number, boxes: Box[] = MAP_BOXES, speedK = 1): void {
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
  const top = (sprint ? SPRINT_SPEED : aiming ? MOVE_SPEED * AIM_SPEED_K : MOVE_SPEED) * speedK;
  const tx = len > 0 ? (vx / len) * top : 0, tz = len > 0 ? (vz / len) * top : 0;
  // Aceleración y fricción: la velocidad se acerca a la deseada en vez de saltar a ella
  const wasGround = s.onGround;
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
  if (sliding) { /* la velocidad ya la decidió el deslizamiento */ }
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
    s.vy = 0;
    s.onGround = true;
    return true;
  };

  // Eje X
  const posX = vx > 0, posZ = vz > 0;
  let bumped = false;
  s.x += vx * dt;
  for (const b of cand) {
    if (overlaps(s, b) && !tryStep(b)) {
      s.x = posX ? b.min[0] - PLAYER_RADIUS - EPS : b.max[0] + PLAYER_RADIUS + EPS;
      vx = 0;
      bumped = true;
    }
  }
  // Eje Z
  s.z += vz * dt;
  for (const b of cand) {
    if (overlaps(s, b) && !tryStep(b)) {
      s.z = posZ ? b.min[2] - PLAYER_RADIUS - EPS : b.max[2] + PLAYER_RADIUS + EPS;
      vz = 0;
      bumped = true;
    }
  }
  s.vx = vx;
  s.vz = vz;
  // Eje Y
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
  if (s.y <= 0) {
    s.y = 0;
    s.vy = 0;
    s.onGround = true;
  }
  // Bajar escalones y bordillos caminando, sin "caer": si al empezar el tick pisaba suelo, no saltó
  // y ahora no toca nada, se pega al suelo que haya justo debajo (hasta la altura de un escalón).
  // Más alto que eso (el techo de un contenedor) sí es una caída.
  if (wasGround && !s.onGround && s.vy <= 0) {
    let floor = s.y - STEP_UP <= 0 ? 0 : -Infinity;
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
    const t = rayBox(ox, oy, oz, dx, dy, dz, b.min, b.max);
    if (t < best) best = t;
  });
  // suelo
  if (dy < 0) {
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
  traverse(boxes, ox, oz, dx, dz, () => best, (b) => {
    if (b.kind === "invisible") return;
    const t = rayBox(ox, oy, oz, dx, dy, dz, b.min, b.max);
    if (t < best) { best = t; found = b; }
  });
  let hitBox = found as Box | null;
  let normal: [number, number, number] = [0, 0, 0];
  let kind: string | null = hitBox ? hitBox.kind : null;
  if (dy < 0) {
    const t = -oy / dy;
    if (t >= 0 && t < best) { best = t; hitBox = null; normal = [0, 1, 0]; kind = "ground"; }
  }
  if (hitBox) {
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
