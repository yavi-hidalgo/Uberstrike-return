// Catálogo de armas. Lo usan el servidor (reglas) y el cliente (modelos y menú): las doce armas zodiacales, de las
// que cada jugador elige dos, y la hoja de energía de su dios, que la llevan todos. Todas son diseño propio.

import { KEY } from "./constants";
import { SKINS } from "./gear";

export type Category = "rifle" | "shotgun" | "sniper";

export interface WeaponModel {
  id: string;
  name: string;
  lema: string;
  category: Category;
  /** Lo que cambia respecto a las reglas de su tipo. */
  reglas: Partial<WeaponStats>;
}

export interface WeaponStats {
  damage: number;
  headshotDamage: number;
  fireIntervalTicks: number;
  semiAuto: boolean; // hay que soltar el gatillo entre disparos
  range: number;
  magazine: number;
  reloadTicks: number;
  pellets: number; // perdigones por disparo (escopetas)
  spread: number; // dispersión apuntando y quieto (radianes)
  hipK: number; // multiplicador de dispersión sin apuntar
  bloom: number; // cuánto se abre la mira con cada disparo (0..1)
  bloomK: number; // dispersión extra con la mira totalmente abierta (multiplicador)
  moveSpread: number; // dispersión extra corriendo a toda velocidad (radianes)
  zoomFov: number; // campo de visión al apuntar (clic derecho)
  scope: boolean; // mira telescópica a pantalla completa
  falloffStart: number; // hasta esta distancia hace el daño completo (m)
  falloffEnd: number; // desde esta distancia hace el daño mínimo (m)
  falloffMin: number; // fracción del daño a larga distancia
  /** Multiplicador de velocidad al llevarla en la mano. */
  speedK: number;
  /** Hoja de energía: coseno del medio ángulo del golpe (0.76 ≈ 40° a cada lado). No gasta munición; cada ataque está en `GOLPES`. */
  melee: { cone: number } | null;
}

const base = (o: Partial<WeaponStats> & Pick<WeaponStats, "damage" | "headshotDamage" | "fireIntervalTicks" | "range" | "magazine" | "reloadTicks">): WeaponStats => ({
  semiAuto: false, pellets: 1, spread: 0.005, hipK: 2, bloom: 0.1, bloomK: 2, moveSpread: 0.01, zoomFov: 55, scope: false,
  falloffStart: 30, falloffEnd: 80, falloffMin: 0.9, speedK: 1, melee: null, ...o,
});
/** Reglas de cada tipo de arma. Son de energía: con la distancia casi no pierden daño. */
export const CATEGORY_STATS: Record<Category, WeaponStats> = {
  // Rifle: preciso apuntando, se descontrola en ráfagas largas
  rifle: base({ damage: 21, headshotDamage: 42, fireIntervalTicks: 4, range: 120, magazine: 26, reloadTicks: 45, spread: 0.004, hipK: 2.5, bloom: 0.11, bloomK: 3, moveSpread: 0.012, zoomFov: 50, falloffStart: 35, falloffEnd: 90 }),
  // Escopeta: devastadora de cerca; de lejos los perdigones se abren
  shotgun: base({ damage: 13, headshotDamage: 18, fireIntervalTicks: 22, semiAuto: true, range: 45, magazine: 5, reloadTicks: 60, pellets: 8, spread: 0.065, hipK: 1.15, bloom: 0, bloomK: 0, moveSpread: 0.004, zoomFov: 62, falloffStart: 7, falloffEnd: 26 }),
  // Francotirador: un tiro certero con la mira; sin mira casi no acierta
  sniper: base({ damage: 92, headshotDamage: 162, fireIntervalTicks: 40, semiAuto: true, range: 250, magazine: 4, reloadTicks: 70, spread: 0.0006, hipK: 70, bloom: 1, bloomK: 0, moveSpread: 0.03, zoomFov: 18, scope: true, falloffStart: 250, falloffEnd: 251, falloffMin: 1 }),
};

/** Dispersión real de un disparo según cómo se esté moviendo y disparando el jugador. */
export function effectiveSpread(w: WeaponStats, o: { aiming: boolean; bloom: number; speed: number; onGround: boolean }): number {
  const move = Math.min(1, o.speed / 8.8) * w.moveSpread + (o.onGround ? 0 : w.moveSpread * 1.5);
  return w.spread * (o.aiming ? 1 : w.hipK) * (1 + o.bloom * w.bloomK) + move * (o.aiming ? 0.6 : 1);
}

/** Fracción del daño a una distancia dada. */
export function damageFalloff(w: WeaponStats, dist: number): number {
  if (dist <= w.falloffStart) return 1;
  if (dist >= w.falloffEnd) return w.falloffMin;
  return 1 - (1 - w.falloffMin) * ((dist - w.falloffStart) / (w.falloffEnd - w.falloffStart));
}

/** Cuánto se cierra la mira en cada tick sin disparar. */
export const BLOOM_RECOVERY = 0.045;

export const CATEGORY_NAMES: Record<Category, string> = { rifle: "Rifle de asalto", shotgun: "Escopeta", sniper: "Francotirador" };

const signo = (id: string, name: string, lema: string, category: Category, reglas: Partial<WeaponStats> = {}): WeaponModel => ({ id, name, lema, category, reglas });
/**
 * Colección zodiacal: doce armas propias, una por signo, cada una con su mira. Las de un mismo tipo pegan parecido
 * por segundo: la que hace más daño por disparo tira más despacio.
 */
export const ZODIACO: WeaponModel[] = [
  signo("aries", "Aries", "Furia del Carnero", "rifle", { damage: 20, headshotDamage: 41 }),
  signo("tauro", "Tauro", "Fuerza del Toro", "shotgun", { damage: 14, headshotDamage: 19, fireIntervalTicks: 24 }),
  signo("geminis", "Géminis", "Dualidad Eterna", "sniper"),
  signo("cancer", "Cáncer", "Fortaleza Abismal", "rifle"),
  signo("leo", "Leo", "Dominio Solar", "rifle"),
  signo("virgo", "Virgo", "Orden y Equilibrio", "rifle"),
  // Libra es un rifle con mira de dos aumentos
  signo("libra", "Libra", "Equilibrio Perfecto", "rifle", { damage: 24, headshotDamage: 47, fireIntervalTicks: 5, scope: true, zoomFov: 40 }),
  signo("escorpion", "Escorpión", "Transformación Total", "sniper", { damage: 87, headshotDamage: 154, fireIntervalTicks: 37 }),
  signo("sagitario", "Sagitario", "Libertad Sin Límites", "sniper", { damage: 96, headshotDamage: 170, fireIntervalTicks: 42 }),
  signo("capricornio", "Capricornio", "Disciplina Eterna", "shotgun"),
  signo("acuario", "Acuario", "Flujo Infinito", "rifle", { damage: 24, headshotDamage: 47, fireIntervalTicks: 5 }),
  signo("piscis", "Piscis", "Unión Eterna", "shotgun", { fireIntervalTicks: 23 }),
];

const BY_ID = new Map(ZODIACO.map((w) => [w.id, w]));

export function weaponModel(id: string): WeaponModel | undefined {
  return BY_ID.get(id);
}

export function weaponStats(id: string): WeaponStats {
  const m = BY_ID.get(id) ?? BY_ID.get(DEFAULT_PRIMARY)!;
  return { ...CATEGORY_STATS[m.category], ...m.reglas };
}

export const DEFAULT_PRIMARY = "aries";
export const DEFAULT_PRIMARY2 = "tauro";

/** Ranuras en partida: las dos armas del equipo (teclas 1 y 2) y la hoja del dios (tecla 3). */
export const SLOT_COUNT = 3;
export type Loadout = [string, string];

/** Valida una elección del cliente: lo que no sea válido se cambia por el arma predeterminada. */
export function validLoadout(primary: unknown, primary2: unknown): Loadout {
  const get = (v: unknown) => (typeof v === "string" ? BY_ID.get(v)?.id : undefined);
  const a = get(primary) ?? DEFAULT_PRIMARY;
  // Las dos no pueden ser la misma arma
  let b = get(primary2) ?? DEFAULT_PRIMARY2;
  if (b === a) b = a === DEFAULT_PRIMARY2 ? DEFAULT_PRIMARY : DEFAULT_PRIMARY2;
  return [a, b];
}

// ---------- La hoja de energía ----------
/** Ranura de la hoja: la llevan todos, no se elige. */
export const HOJA_SLOT = 2;
/** Teclas para el movimiento: disparar frena la carrera, pero con la hoja se puede golpear corriendo. */
export const moveKeysFor = (keys: number, slot: number) => (slot === HOJA_SLOT ? keys & ~KEY.FIRE : keys);
/** Con qué nombre se guardan sus bajas en las estadísticas. */
export const HOJA_ID = "hoja";
/** Un ataque con la hoja. Todo en ticks desde el clic. */
export interface Golpe {
  id: string;
  /** Cuándo corta (uno o dos cortes) y cuándo se puede encadenar el siguiente ataque. */
  cortes: number[]; ticks: number;
  /** Daño de cada corte y hasta dónde llega (m). */
  damage: number; range: number;
}
/** Clic tras clic salen en este orden: gancho largo, ascendente y doble gancho, y vuelta a empezar. */
export const GOLPES: Golpe[] = [
  { id: "largo", cortes: [9], ticks: 18, damage: 65, range: 3 },
  { id: "menton", cortes: [8], ticks: 16, damage: 65, range: 2.6 },
  { id: "dos", cortes: [7, 15], ticks: 23, damage: 40, range: 2.6 },
];
/** Si se deja de atacar este tiempo después de terminar un golpe, la secuencia empieza de nuevo. */
export const COMBO_TICKS = 24;

/** Por dónde va la secuencia de golpes de un jugador. La llevan igual el servidor y el cliente que predice. */
export class Combo {
  /** Siguiente golpe, ticks que faltan para olvidar la secuencia y cortes pendientes. */
  private sigue = 0; private olvida = 0; private pendientes: { en: number; golpe: Golpe }[] = [];
  /** Empieza el siguiente golpe y dice cuál es (índice en `GOLPES`). */
  ataca(): number {
    const n = this.olvida > 0 ? this.sigue : 0, golpe = GOLPES[n];
    this.sigue = (n + 1) % GOLPES.length; this.olvida = golpe.ticks + COMBO_TICKS;
    this.pendientes = golpe.cortes.map((en) => ({ en, golpe }));
    return n;
  }
  /** Pasa un tick. Devuelve el golpe que corta justo ahora, si hay alguno. */
  tick(): Golpe | null {
    if (this.olvida > 0) this.olvida--;
    if (!this.pendientes.length) return null;
    for (const c of this.pendientes) c.en--;
    return this.pendientes[0].en <= 0 ? this.pendientes.shift()!.golpe : null;
  }
  /** Cambió de arma o cayó: el golpe a medias no llega a cortar. */
  corta() { this.sigue = this.olvida = 0; this.pendientes = []; }
}

/** Igual para los cuatro dioses (solo cambia su aspecto): dos golpes tumban a un rival y se corre algo más rápido. */
export const HOJA: WeaponStats = base({
  damage: 65, headshotDamage: 65, fireIntervalTicks: 18, range: 2.6, magazine: 0, reloadTicks: 0, spread: 0, hipK: 1,
  bloom: 0, bloomK: 0, moveSpread: 0, zoomFov: 0, falloffStart: 99, falloffEnd: 100, falloffMin: 1, speedK: 1.1,
  melee: { cone: 0.76 },
});
export const hojaName = (skin: string) => `Hoja de ${SKINS.find((s) => s.id === skin)?.name ?? "energía"}`;

/** Reglas de cada ranura en partida. */
export const slotStatsOf = (loadout: Loadout): WeaponStats[] => [...loadout.map(weaponStats), HOJA];
/** Nombre para las estadísticas: el del modelo o el de la hoja (null si ya no está en el juego). */
export const statName = (id: string): string | null => (id === HOJA_ID ? "Hoja de energía" : weaponModel(id)?.name ?? null);
