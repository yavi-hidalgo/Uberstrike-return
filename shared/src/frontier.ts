// Mapa «Orbital Frontier»: una estación de combate suspendida sobre un planeta, hecha para dos equipos de cinco.
// Cinco zonas: A (base roja, oeste), E (base azul, este), C (núcleo central, elevado), D (suroeste) y B (noreste).
// Dos plataformas de energía con grúa pórtico (noroeste y sureste), torre de control al norte, plataforma del frente al
// sur, dos puestos intermedios, dos nodos, puentes de metal y seis túneles.
//
// Los choques (maps/frontier.json) salen del mismo generador que dibuja el escenario (assets/frontier/mapa.glb), así lo
// que se ve y lo que choca coinciden: prismas convexos [material, solo paso, suelo, techo, x, z, x, z…], con el suelo y
// el techo como altura o como plano [a, b, c]. Las escaleras son rampas lisas por el medio de los escalones y los
// bordes llevan una barrera invisible que solo frena el paso: nadie se cae de las cubiertas.
//
// Medidas en metros. x: oeste (−) a este (+); z: norte (−) a sur (+). De oeste a este es un espejo: (x, z) → (−x, z);
// solo cambian de lado la zona y la plataforma de energía. El piso más bajo (zona D) queda en y = Y0.
import data from "./maps/frontier.json";
import type { Box, Equipo, Material, Pickup, SpawnPoint, Zona } from "./map";
import { prisma, type Altura } from "./prismas";

export const Y0 = 10;
/** Por debajo de esta altura solo queda el vacío. */
export const VACIO = 2;
export const BOUNDS = { minX: -152, maxX: 152, minZ: -114, maxZ: 76 };

const KINDS: Material[] = ["concrete", "rock", "wood", "metal", "crate", "invisible"];
export const BOXES: Box[] = (data.choques as (number | number[])[][]).map(([k, solo, lo, hi, ...v]) => prisma(v as number[], lo as Altura, hi as Altura, KINDS[k as number], solo === 1));

export const ZONAS: Zona[] = [
  { id: "A", x: -116, y: Y0 + 3.55, z: 0, r: 11.6, inicio: 0 },
  { id: "B", x: 67, y: Y0 + 5.5, z: -73, r: 9.6, inicio: null },
  { id: "C", x: 0, y: Y0 + 10, z: -22, r: 11.6, inicio: null },
  { id: "D", x: -45, y: Y0, z: 51, r: 9.6, inicio: null },
  { id: "E", x: 116, y: Y0 + 3.55, z: 0, r: 11.6, inicio: 1 },
];

/** Dentro del cuartel de cada equipo (oeste: rojo), mirando a la zona propia: [x, z] del lado oeste. */
const CUARTEL: [number, number][] = [[-143, 0], [-143, 3.2], [-143, -3.2], [-142.6, 6.2], [-142.6, -6.2], [-140.6, 4.6], [-140.6, -4.6], [-140.4, 0]];
export const SPAWNS: SpawnPoint[] = ([0, 1] as Equipo[]).flatMap((equipo) => CUARTEL.map(([x, z]) => ({ x: equipo ? -x : x, y: Y0 + 4, z, yaw: equipo ? Math.PI / 2 : -Math.PI / 2, equipo })));

/** Un punto dentro de algo girado: centro (x, z), giro y posición local (u, v), con v hacia fuera. */
const local = (x: number, y: number, giro: number, u: number, v: number): [number, number] => [x + u * Math.cos(giro) - v * Math.sin(giro), -(y + u * Math.sin(giro) + v * Math.cos(giro))];
const rad = (g: number) => (g * Math.PI) / 180;
const armeria = local(-116 + 20.3 * Math.cos(rad(104)), 20.3 * Math.sin(rad(104)), rad(14), 2.4, 0.9);
const puestoD = local(-45 + 16.6 * Math.cos(rad(195)), -51 + 16.6 * Math.sin(rad(195)), rad(105), -2.5, 1.1);
const puestoNO = local(-67 + 16.6 * Math.cos(rad(165)), 73 + 16.6 * Math.sin(rad(165)), rad(75), -2.5, 1.1); // su espejo es el de la zona B
/** Botiquines: [x, altura del diseño, z, vida]. Cada lado tiene los mismos, en sitios equivalentes. */
const KITS: [number, number, number, number][] = [
  [0, 9, -98.2, 50], [0, 0, 60.6, 30],
  [armeria[0], 4, armeria[1], 30], [-armeria[0], 4, armeria[1], 30],
  [-70, 5, -22 * 46 / 116, 30], [70, 5, -22 * 46 / 116, 30],
  [puestoD[0], 0, puestoD[1], 30], [-puestoNO[0], 5.5, puestoNO[1], 30],
  [-77, 5.5, -85, 30], [37, 0, 38.5, 30],
];
export const PICKUPS: Pickup[] = KITS.map(([x, y, z, amount], i) => ({ id: i + 1, type: "health" as const, x, y: Y0 + y, z, amount, respawnMs: amount === 50 ? 20000 : 15000 }));
