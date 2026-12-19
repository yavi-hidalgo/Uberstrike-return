// Ampliaciones de los mapas modelados: piezas colocadas por código sobre el escenario de Sketchfab.
//
// Cada pieza tiene un centro (x, z), una altura base (y), un giro en múltiplos de 90° y un tamaño
// (w a lo largo de X local, h alto, d a lo largo de Z local). De ese tamaño sale su caja de colisión,
// que usa el servidor; el cliente dibuja el modelo correspondiente encajado en esa caja.
// Todo es determinista (semilla fija) para que servidor y cliente vean exactamente lo mismo.
import type { Box, Material } from "./map";

export type PieceKind =
  // patio industrial
  | "container" | "containerOpen" | "stepbox" | "curb" | "car" | "barrier" | "barrier2" | "crate" | "milcrate" | "drums" | "tyres" | "trash"
  | "shed" | "dock" | "step" | "gantryLeg" | "gantryBeam" | "lightmast" | "pallet"
  // hangar
  | "hangarFloor" | "hangarWall" | "hangarCeiling" | "column" | "catwalk" | "railing" | "stairs"
  | "dropship" | "scicrate" | "scicrate2" | "forcefield" | "corridor";

export interface Piece {
  kind: PieceKind;
  x: number;
  z: number;
  y: number;
  /** Giro en cuartos de vuelta (0..3). */
  rot: number;
  w: number;
  h: number;
  d: number;
  /** Variante visual (color, modelo...). */
  v: number;
  /** Sin colisión (solo decorado). */
  ghost?: boolean;
}

/** Fachada de edificios de ladrillo a lo largo de una línea, mirando hacia `facing`. */
export interface FacadeRun {
  /** Punto inicial y final de la línea (en el plano de la fachada). */
  x0: number; z0: number; x1: number; z1: number;
  /** Dirección hacia la que mira la fachada (hacia el área de juego). */
  facing: "n" | "s" | "e" | "w";
  /** Edificios: cantidad de módulos de 3 m, pisos y tipo de ventana. */
  buildings: { modules: number; floors: number; style: number; ground: number }[];
}

export interface Expansion {
  pieces: Piece[];
  facades: FacadeRun[];
  /** Zonas de suelo nuevo: [x0, z0, x1, z1, material]. */
  grounds: [number, number, number, number, "asphalt" | "yard" | "hangar"][];
  /** Rejillas de desagüe sobre las uniones entre suelos distintos: [x0, z0, x1, z1]. */
  seams: [number, number, number, number][];
  /** Líneas pintadas en el suelo: [x0, z0, x1, z1, ancho, color 0 = blanco, 1 = amarillo]. */
  lines: [number, number, number, number, number, number][];
  /** Muros invisibles que cierran el área de juego. */
  walls: Box[];
  /** Luces: [x, y, z, tipo] (1 = foco de patio, 2 = tubo de hangar, 3 = farola). */
  lights: [number, number, number, number][];
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
}

/** Generador pseudoaleatorio con semilla (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const KIND_MATERIAL: Partial<Record<PieceKind, Material>> = {
  container: "metal", containerOpen: "metal", stepbox: "wood", curb: "concrete", car: "metal", barrier: "concrete", barrier2: "concrete", crate: "wood", milcrate: "wood",
  drums: "metal", tyres: "rock", trash: "metal", shed: "metal", dock: "concrete", step: "concrete",
  gantryLeg: "metal", lightmast: "metal", pallet: "wood", hangarWall: "metal", column: "metal", catwalk: "metal",
  railing: "metal", stairs: "metal", dropship: "metal", scicrate: "metal", scicrate2: "metal", forcefield: "invisible",
  corridor: "metal",
};

/** Caja en coordenadas locales de una pieza (x a lo ancho, z a lo largo), llevada al mundo. */
function localBox(p: Piece, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Box {
  // giro de rot cuartos de vuelta alrededor de Y (igual que makeRotationY en el cliente)
  const turn = (x: number, z: number): [number, number] =>
    p.rot % 4 === 0 ? [x, z] : p.rot % 4 === 1 ? [z, -x] : p.rot % 4 === 2 ? [-x, -z] : [-z, x];
  const [ax, az] = turn(x0, z0), [bx, bz] = turn(x1, z1);
  return {
    min: [p.x + Math.min(ax, bx), p.y + y0, p.z + Math.min(az, bz)],
    max: [p.x + Math.max(ax, bx), p.y + y1, p.z + Math.max(az, bz)],
    kind: KIND_MATERIAL[p.kind] ?? "concrete",
    hidden: true,
  };
}

/** Cajas de colisión de una pieza (en el mundo). Casi todas son una sola caja. */
export function pieceBoxes(p: Piece): Box[] {
  if (p.kind === "containerOpen") {
    // Contenedor hueco: se puede entrar por la hoja abierta (mitad +x del extremo -z)
    const w = p.w / 2, d = p.d / 2, t = 0.14;
    return [
      localBox(p, -w, 0, -d, -w + t, p.h, d),            // pared izquierda
      localBox(p, w - t, 0, -d, w, p.h, d),              // pared derecha
      localBox(p, -w, 0, d - t, w, p.h, d),              // fondo
      localBox(p, -w, p.h - t, -d, w, p.h, d),           // techo
      localBox(p, -w, 0, -d, w, 0.16, d),                // piso (se sube como un escalón)
      localBox(p, -w, 0, -d, 0, p.h, -d + 0.1),          // hoja cerrada
      localBox(p, w - 0.05, 0, -d - 1.15, w + 0.05, p.h, -d), // hoja abierta
    ];
  }
  return [localBox(p, -p.w / 2, 0, -p.d / 2, p.w / 2, p.h, p.d / 2)];
}

/** Caja envolvente de una pieza. */
export function pieceBox(p: Piece): Box {
  return localBox(p, -p.w / 2, 0, -p.d / 2, p.w / 2, p.h, p.d / 2);
}

function wall(x0: number, z0: number, x1: number, z1: number, h = 30): Box {
  return { min: [Math.min(x0, x1), 0, Math.min(z0, z1)], max: [Math.max(x0, x1), h, Math.max(z0, z1)], kind: "invisible", hidden: true };
}

const CONT = { w: 2.44, h: 2.59, d: 6.06 };

// ---------------------------------------------------------------------------------------------
/**
 * Autos del estacionamiento: ancho, alto y largo de la carrocería en metros (sedán, sedán, auto chocado,
 * camioneta oxidada, camioneta chocada y auto chico). El índice es la variante del modelo.
 */
export const CAR_SIZES: [number, number, number][] = [
  [1.9, 1.42, 4.95], [1.9, 1.38, 4.95], [1.85, 1.6, 4.5], [2.05, 1.9, 5.35], [2.05, 1.6, 5.05], [1.64, 1.36, 4.0],
];

// Fábrica: patio de contenedores al este y estacionamiento con muelle de carga al sur.
// La fábrica original ocupa x ∈ [-34, 27], z ∈ [-25, 37].
// ---------------------------------------------------------------------------------------------
export function factoryExpansion(): Expansion {
  const r = rng(7331);
  const pieces: Piece[] = [];
  const add = (kind: PieceKind, x: number, z: number, w: number, h: number, d: number, rot = 0, v = 0, y = 0, ghost = false) =>
    pieces.push({ kind, x, z, y, rot, w, h, d, v, ghost });

  // --- Patio de contenedores (x 27..76, z -37..86) ---
  // Dos bloques de 5 columnas; tramos de 2 contenedores en fila separados por pasillos de 6 m.
  const blocks = [38.6, 58.4];
  const segStarts = [-33, -14.6, 3.8, 22.3, 40.7, 59.1];
  const ground: { x: number; z0: number; height: number; open: boolean; row: number; seg: number; block: number; stair?: boolean }[] = [];
  for (const [block, bx] of blocks.entries()) {
    for (const [seg, sz] of segStarts.entries()) {
      for (let c = 0; c < 5; c++) {
        for (let row = 0; row < 2; row++) {
          const roll = r();
          // 0 = hueco (pasillo interno), luego pilas de 1, 2 o 3
          const height = roll < 0.16 ? 0 : roll < 0.5 ? 1 : roll < 0.86 ? 2 : 3;
          const x = bx + c * (CONT.w + 0.28) + CONT.w / 2;
          const z = sz + row * (CONT.d + 0.3) + CONT.d / 2;
          // Algunos contenedores a ras del suelo están abiertos hacia el pasillo: se puede entrar
          const open = height > 0 && r() < 0.3;
          ground.push({ x, z0: sz + row * (CONT.d + 0.3), height, open, row, seg, block });
          for (let k = 0; k < height; k++) {
            // las cajas de arriba se desalinean un poco: se ve más real
            const jx = k ? (r() - 0.5) * 0.12 : 0, jz = k ? (r() - 0.5) * 0.3 : 0;
            const v = Math.floor(r() * 6);
            // la puerta de los cerrados queda hacia el contenedor vecino; la de los abiertos, hacia el pasillo
            // Todos son huecos (el modelo tiene una hoja abierta): a los de arriba se entra desde la pila vecina
            if (k === 0 && open) add("containerOpen", x, z, CONT.w, CONT.h, CONT.d, row ? 2 : 0, v, 0);
            else add("containerOpen", x + jx, z + jz, CONT.w, CONT.h, CONT.d, row ? 0 : 2, v, k * CONT.h);
          }
        }
      }
    }
  }
  // Escaleras de cajas para subir a los contenedores: se apoyan en el pasillo contra un contenedor
  // suelto (sin otro encima) y cerrado. Cada peldaño mide 0.52 m.
  let stairs = 0;
  for (const g of ground) {
    if (stairs >= 5 || g.height !== 1 || g.open || g.row !== 0 || g.seg === 0 || (g.seg + g.block) % 2 === 0) continue;
    if (ground.some((o) => o !== g && o.stair && o.seg === g.seg && o.block === g.block)) continue;
    g.stair = true;
    stairs++;
    for (let i = 0; i < 4; i++) add("stepbox", g.x, g.z0 - 0.6 - (3 - i) * 0.95, 1.1, 0.52 * (i + 1), 1.1, 0, i);
  }
  // Grúa pórtico sobre los dos bloques, en el pasillo z 34.7..40.7
  for (const lx of [36.6, 55.2, 73.8]) for (const lz of [35.6, 39.8]) add("gantryLeg", lx, lz, 0.9, 16, 0.9);
  for (const lz of [35.6, 39.8]) add("gantryBeam", 55.2, lz, 38.6, 1.4, 1, 0, 0, 16, true);
  // Torres de iluminación
  for (const [x, z] of [[55.2, -17.6], [55.2, 0.8], [55.2, 56], [32, -30], [32, 18], [32, 64]] as const) add("lightmast", x, z, 0.5, 12, 0.5);
  // Galpón de chapa al fondo del patio
  add("shed", 52, 80, 26, 7, 10, 0, 0);
  // Barreras y bidones sueltos por el patio
  for (const [x, z, rot] of [[33, -8, 1], [33, -6.4, 1], [31, 30, 0], [44, 76, 0], [45.6, 76, 0], [64, 76.2, 0]] as const) add("barrier", x, z, 1.55, 0.83, 0.64, rot);
  add("drums", 34.5, 9, 1.4, 0.95, 1.4, 0, 0);
  add("drums", 70, 75, 1.4, 0.95, 1.4, 0, 1);
  add("pallet", 30.5, 46, 1.2, 1.1, 1.2, 0, 0);
  add("pallet", 30.2, 48, 1.2, 0.6, 1.2, 1, 1);

  // --- Estacionamiento y muelle de carga (x -34..27, z 37..86) ---
  // Dos filas de autos abandonados de tamaño real (algunos lugares vacíos). La caja es la carrocería.
  for (const [rowZ, start] of [[57.5, -29], [70, -27.6]] as const) {
    for (let i = 0; i < 10; i++) {
      if (r() < 0.25) continue;
      const x = start + i * 2.9 + (r() - 0.5) * 0.3;
      const z = rowZ + (r() - 0.5) * 0.4, rot = r() < 0.5 ? 0 : 2, v = Math.floor(r() * CAR_SIZES.length);
      const [w, h, d] = CAR_SIZES[v];
      add("car", x, z, w, h, d, rot, v);
    }
  }
  // Barreras de concreto en zigzag (cobertura para cruzar el patio)
  const barrierRuns: [number, number, number, number][] = [
    [6, 50, 5, 1], [16, 56, 4, 0], [9, 64, 3, 1], [19, 70, 5, 1], [-6, 46, 3, 1], [22, 44, 3, 0],
  ];
  for (const [x, z, n, dir] of barrierRuns) {
    for (let i = 0; i < n; i++) {
      const kind = r() < 0.5 ? "barrier" : "barrier2";
      const len = kind === "barrier" ? 1.55 : 1.57;
      const h = kind === "barrier" ? 0.83 : 1.11, d = kind === "barrier" ? 0.64 : 0.44;
      if (dir) add(kind, x + i * (len + 0.05), z, len, h, d, 0);
      else add(kind, x, z + i * (len + 0.05), len, h, d, 1);
    }
  }
  // Muelle de carga contra la fachada sur, con un escalón para subir
  add("dock", 2, 83.25, 24, 1.0, 5.5);
  add("step", 2, 80.0, 24, 0.5, 1.0);
  // Cajas y bidones sobre el muelle
  add("crate", -6, 83.5, 1.17, 0.9, 1.06, 1, 0, 1.0);
  add("milcrate", -3, 84.4, 1.24, 0.46, 0.52, 0, 0, 1.0);
  add("milcrate", -3, 84.4, 1.24, 0.46, 0.52, 0, 1, 1.46);
  add("pallet", 4, 84, 1.2, 1.1, 1.2, 0, 0, 1.0);
  add("drums", 9, 84.2, 1.4, 0.95, 1.4, 0, 0, 1.0);
  add("crate", 12, 82.6, 1.17, 0.9, 1.06, 0, 1, 1.0);
  // Garita de chapa
  add("shed", 20.5, 79, 8, 4, 6, 0, 1);
  // Basureros y neumáticos junto a los muros
  for (const [x, z] of [[-32.5, 44], [-32.5, 46], [-32.5, 77], [25.5, 47], [-20, 84.6], [-18.6, 84.6]] as const) add("trash", x, z, 0.62, 0.92, 0.56, 0, Math.floor(r() * 2));
  for (const [x, z] of [[-31.5, 62], [-30.6, 63.4], [24, 60]] as const) add("tyres", x, z, 1.2, 0.7, 1.2, 0, 0);
  // Farolas a lo largo del camino
  for (const x of [-26, -10, 8]) add("lightmast", x, 47.5, 0.4, 8, 0.4, 0, 1);

  // --- Fachadas que cierran el área ---
  const B = (modules: number, floors: number, style: number, ground: number) => ({ modules, floors, style, ground });
  const facades: FacadeRun[] = [
    { x0: 27, z0: -37.3, x1: 76.3, z1: -37.3, facing: "s", buildings: [B(6, 5, 0, 0), B(5, 4, 1, 1), B(6, 6, 2, 0)] },
    { x0: 76.3, z0: -37.3, x1: 76.3, z1: 86.3, facing: "w", buildings: [B(9, 5, 3, 1), B(8, 4, 0, 0), B(9, 6, 1, 2), B(7, 4, 2, 0), B(9, 5, 0, 1)] },
    { x0: 76.3, z0: 86.3, x1: -34.3, z1: 86.3, facing: "n", buildings: [B(8, 4, 2, 0), B(9, 5, 0, 1), B(10, 4, 1, 2), B(11, 6, 3, 0)] },
    { x0: -34.3, z0: 86.3, x1: -34.3, z1: 37, facing: "e", buildings: [B(8, 5, 1, 0), B(9, 4, 2, 1)] },
    { x0: 26.7, z0: -25, x1: 26.7, z1: -37.3, facing: "e", buildings: [B(4, 5, 0, 0)] },
    // Cierre de la fábrica original al norte y al oeste: tapa el vacío que se veía entre sus edificios
    { x0: -37.6, z0: -25.6, x1: 27, z1: -25.6, facing: "s", buildings: [B(7, 6, 1, 0), B(7, 7, 3, 0), B(8, 6, 0, 0)] },
    { x0: -34.6, z0: 37, x1: -34.6, z1: -25.6, facing: "e", buildings: [B(7, 7, 2, 0), B(7, 6, 0, 0), B(7, 7, 1, 0)] },
  ];
  // Vereda al pie de las fachadas del patio: tapa la unión entre el suelo y la pared
  add("curb", 51.5, -36.5, 49, 0.16, 1.0);
  add("curb", 75.5, 24.5, 1.0, 0.16, 121);
  add("curb", 20.5, 85.5, 109, 0.16, 1.0);
  add("curb", -33.5, 61.5, 1.0, 0.16, 47);
  add("curb", 27.5, -31, 1.0, 0.16, 11);

  const grounds: Expansion["grounds"] = [
    [27, -37, 76, 86, "yard"],
    [-34, 37, 27, 86, "asphalt"],
  ];
  const lines: Expansion["lines"] = [];
  // Líneas de estacionamiento
  for (const [rowZ, start] of [[57.5, -29], [70, -27.6]] as const) {
    for (let i = 0; i <= 10; i++) lines.push([start - 1.45 + i * 2.9, rowZ - 2.6, start - 1.45 + i * 2.9, rowZ + 2.6, 0.12, 0]);
  }
  // Carriles amarillos del patio de contenedores
  lines.push([35.2, -35, 35.2, 84, 0.18, 1], [54.8, -35, 54.8, 84, 0.18, 1], [74.6, -35, 74.6, 84, 0.18, 1]);
  lines.push([-30, 49.5, 25, 49.5, 0.15, 1], [-30, 76, 25, 76, 0.15, 1]);

  const walls: Box[] = [
    wall(-35, -26, 27, -25),         // norte de la fábrica (sin cambios)
    wall(-35, -25, -34, 37),         // oeste de la fábrica (sin cambios)
    wall(26, -38, 27, -25),          // corte entre la fábrica y el patio, al norte
    wall(27, -38, 77, -37),          // norte del patio
    wall(76, -37, 77, 87),           // este
    wall(-35, 86, 77, 87),           // sur
    wall(-35, 37, -34, 86),          // oeste del estacionamiento
  ];
  const lights: Expansion["lights"] = [];
  for (const p of pieces) if (p.kind === "lightmast") lights.push([p.x, p.h - 0.6, p.z, p.v ? 3 : 1]);
  const seams: Expansion["seams"] = [[26.7, -25, 27.3, 37], [-34, 36.7, 27.3, 37.3]];
  return { pieces, facades, grounds, seams, lines, walls, lights, bounds: { minX: -34, maxX: 76, minZ: -37, maxZ: 86 } };
}

export function expansionBoxes(e: Expansion): Box[] {
  return [...e.pieces.filter((p) => !p.ghost).flatMap(pieceBoxes), ...e.walls];
}
