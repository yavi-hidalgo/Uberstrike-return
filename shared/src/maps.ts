// Registro de mapas. Cada sala del servidor usa uno; el cliente carga el que le indica el servidor.
import type { Box, Pickup, SpawnPoint, Terrain } from "./map";
import * as IS from "./islas";
import factoryData from "./maps/factory.json";
import { expansionBoxes, factoryExpansion, type Expansion } from "./layout";
import * as HC from "./hipercubo";
import * as CA from "./castillo";
import * as ES from "./estacion";
import * as FR from "./frontier";
import * as SE from "./selva";
import type { Zona } from "./map";
import type { ModoId } from "./modos";

export interface MapDef {
  id: string;
  name: string;
  boxes: Box[];
  spawns: SpawnPoint[];
  pickups: Pickup[];
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** Luces del escenario: [x, y, z, tipo] (1 = farola, 0 = foco). */
  lights?: [number, number, number, number][];
  /** Escenario modelado (glTF). Si no hay, el cliente construye el mapa por código. */
  model?: { file: string; scale: number; groundOffset: number; credit: string; source: string; hide?: string[] };
  /** Ampliación construida por código alrededor del escenario modelado. */
  expansion?: Expansion;
  /** Sala cerrada construida por código (Hipercubo): sin cielo. */
  cubeRoom?: boolean;
  /** Trampolines que lanzan por el aire. */
  pads?: HC.Pad[];
  /** Relieve con agua y túneles (Tres Islas): el cliente dibuja las islas y el mar. */
  terrain?: Terrain;
  /** Jugadores por partida (si falta, MAX_PLAYERS). */
  maxPlayers?: number;
  /** El Castillo: el cliente dibuja la fortaleza, el valle y las montañas. */
  castle?: boolean;
  /** Estación orbital: el cliente dibuja la estación, la Tierra y las estrellas. */
  orbital?: boolean;
  /** Orbital Frontier: el cliente dibuja la estación de combate, el planeta y los asteroides. */
  frontier?: boolean;
  /** Selva Profunda: el cliente dibuja la selva, los ríos y las ruinas. */
  selva?: boolean;
  /** Lo que hay que cargar antes de usar el mapa (su relieve y sus choques). */
  carga?: () => Promise<void>;
  /** Suspendido en el vacío: no hay suelo en y = 0 y quien cae por debajo de esta altura muere. */
  vacio?: number;
  /** Zonas que se capturan en Dominio de Zonas. */
  zonas?: Zona[];
  /** Modos que se juegan en este mapa (si falta, los que no necesitan zonas). */
  modos?: ModoId[];
}

/** ¿El punto (x, z) tiene espacio libre para un jugador? */
function clear(boxes: Box[], x: number, z: number, r: number): boolean {
  for (const b of boxes) {
    if (b.min[1] > 2.2 || b.max[1] < 0.05) continue;
    if (x > b.min[0] - r && x < b.max[0] + r && z > b.min[2] - r && z < b.max[2] + r) return false;
  }
  return true;
}

/**
 * Elige `count` puntos libres dentro de las zonas dadas, lo más separados posible entre sí
 * y de los puntos ya existentes (muestreo del punto más lejano, determinista).
 */
function spreadPoints(boxes: Box[], zones: [number, number, number, number][], count: number, existing: [number, number][], r = 1.2): [number, number][] {
  const cand: [number, number][] = [];
  for (const [x0, z0, x1, z1] of zones) {
    for (let x = x0 + 1.5; x <= x1 - 1.5; x += 1.5) for (let z = z0 + 1.5; z <= z1 - 1.5; z += 1.5) if (clear(boxes, x, z, r)) cand.push([x, z]);
  }
  const chosen: [number, number][] = [];
  const all = [...existing];
  for (let i = 0; i < count && cand.length; i++) {
    let best = -1, bestD = -1;
    for (let j = 0; j < cand.length; j++) {
      let d = Infinity;
      for (const [px, pz] of all) d = Math.min(d, (cand[j][0] - px) ** 2 + (cand[j][1] - pz) ** 2);
      if (all.length === 0) d = -j;
      if (d > bestD) { bestD = d; best = j; }
    }
    const p = cand.splice(best, 1)[0];
    chosen.push(p); all.push(p);
  }
  return chosen;
}

const factoryExp = factoryExpansion();
const factoryBounds = factoryExp.bounds;
const fcx = (factoryBounds.minX + factoryBounds.maxX) / 2, fcz = (factoryBounds.minZ + factoryBounds.maxZ) / 2;
const factoryBoxes: Box[] = [
  ...factoryData.boxes.map(([a, b, c, d, e, f]): Box => ({ min: [a, b, c], max: [d, e, f], kind: "concrete", hidden: true })),
  ...expansionBoxes(factoryExp),
];
const factorySpawns: [number, number][] = [
  ...(factoryData.spawns as [number, number][]),
  ...spreadPoints(factoryBoxes, [[27, -37, 76, 86], [-34, 37, 27, 86]], 12, factoryData.spawns as [number, number][]),
];
const factoryPickups: [number, number][] = [
  ...(factoryData.pickups as [number, number][]),
  ...spreadPoints(factoryBoxes, [[27, -37, 76, 86], [-34, 37, 27, 86]], 5, [...factorySpawns, ...(factoryData.pickups as [number, number][])], 1.0),
];

const factory: MapDef = {
  id: "factory",
  name: "Fábrica abandonada",
  boxes: factoryBoxes,
  // Cada punto de aparición mira hacia el centro del mapa
  spawns: factorySpawns.map(([x, z]) => ({ x, z, yaw: Math.atan2(x - fcx, z - fcz) })),
  pickups: factoryPickups.map(([x, z], i) => ({
    id: i + 1, type: "health" as const, x, y: 0, z, amount: i === 0 ? 50 : 30, respawnMs: i === 0 ? 20000 : 15000,
  })),
  bounds: factoryBounds,
  lights: ((factoryData as { lights?: number[][] }).lights ?? []).map((l) => [l[0], l[1], l[2], l[3]] as [number, number, number, number]),
  model: {
    file: "factory.glb", scale: factoryData.scale, groundOffset: factoryData.groundOffset,
    credit: "Abandoned factory de Pasha", source: "https://sketchfab.com/3d-models/none-c08537c06acd46bba24ad8251bcdf941",
  },
  expansion: factoryExp,
};

const station: MapDef = {
  id: "station",
  name: "Estación orbital",
  boxes: ES.BOXES,
  spawns: ES.SPAWNS,
  pickups: ES.PICKUPS,
  bounds: ES.BOUNDS,
  orbital: true,
  maxPlayers: 16,
};

const hipercubo: MapDef = {
  id: "hipercubo",
  name: "Hipercubo",
  boxes: HC.BOXES,
  spawns: HC.SPAWNS,
  pickups: HC.PICKUPS,
  bounds: { minX: -HC.HALF, maxX: HC.HALF, minZ: -HC.HALF, maxZ: HC.HALF },
  cubeRoom: true,
  pads: HC.PADS,
};

const islas: MapDef = {
  id: "islas",
  name: "Tres Islas",
  boxes: IS.BOXES,
  spawns: IS.SPAWNS,
  pickups: IS.PICKUPS,
  bounds: { minX: -IS.HX, maxX: IS.HX, minZ: -IS.HZ, maxZ: IS.HZ },
  pads: IS.PADS,
  terrain: IS.TERRAIN,
  maxPlayers: 16,
};

const castillo: MapDef = {
  id: "castillo",
  name: "El Castillo",
  boxes: CA.BOXES,
  spawns: CA.SPAWNS,
  pickups: CA.PICKUPS,
  bounds: CA.BOUNDS,
  castle: true,
  maxPlayers: 16,
};

const frontier: MapDef = {
  id: "frontier",
  name: "Orbital Frontier",
  boxes: FR.BOXES,
  spawns: FR.SPAWNS,
  pickups: FR.PICKUPS,
  bounds: FR.BOUNDS,
  frontier: true,
  vacio: FR.VACIO,
  zonas: FR.ZONAS,
  modos: ["zonas"],
  maxPlayers: 10,
};

const selva: MapDef = {
  id: "selva",
  name: "Selva Profunda",
  boxes: SE.BOXES,
  spawns: SE.SPAWNS,
  pickups: SE.PICKUPS,
  bounds: SE.BOUNDS,
  terrain: SE.RELIEVE,
  selva: true,
  carga: SE.carga,
  zonas: SE.ZONAS,
  modos: ["zonas"],
  maxPlayers: 12,
};

export const MAPS: Record<string, MapDef> = { factory, station, hipercubo, islas, castillo, frontier, selva };
/** Mapas que se pueden elegir en el menú. */
export const PLAYABLE_MAPS = Object.keys(MAPS);
export const DEFAULT_MAP = "factory";

export function mapById(id: unknown): MapDef {
  return (typeof id === "string" && MAPS[id]) || MAPS[DEFAULT_MAP];
}
