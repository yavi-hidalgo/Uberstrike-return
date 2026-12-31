// Perfil de efectos de cada arma: cómo se ve y suena su disparo y cuánto patea. Sale del tipo de arma y, el color,
// de su signo; el tono y la grabación cambian un poco en cada una para que dos del mismo tipo no suenen iguales.
import { SIGNOS } from "./zodiaco";
import { weaponModel, type Category } from "../../shared/src/weapons";

export type TracerStyle = "bolt" | "beam" | "rail";

export interface WeaponFx {
  category: Category;
  /** Color del fogonazo, la trazadora y las chispas. */
  color: number;
  flashSize: number;
  flashLight: number;
  flashTime: number;
  tracer: TracerStyle;
  /** Grosor de la trazadora (m). */
  width: number;
  /** Tamaño del impacto (1 = normal). */
  impact: number;
  /** Retroceso real de la mira: subida por disparo y desvío lateral máximo (radianes). */
  recoilUp: number;
  recoilSide: number;
  /** Golpe visual del arma en pantalla (1 = normal). */
  kick: number;
  /** Sacudida de la cámara (radianes de balanceo). */
  shake: number;
  /** Tono del sonido (1 = normal). */
  pitch: number;
  /** Elige qué grabación de disparo usa este modelo (0..1), para que cada arma suene distinta. */
  soundVariant: number;
}

function hash(id: string, salt: number): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return ((h >>> 0) % 1000) / 1000;
}

const TIPO: Record<Category, Omit<WeaponFx, "category" | "color" | "pitch" | "soundVariant">> = {
  rifle: { flashSize: 0.9, flashLight: 26, flashTime: 0.07, tracer: "bolt", width: 0.05, impact: 1.2, recoilUp: 0.00605, recoilSide: 0.0025, kick: 0.7, shake: 0.0024 },
  shotgun: { flashSize: 1.7, flashLight: 45, flashTime: 0.1, tracer: "beam", width: 0.03, impact: 0.8, recoilUp: 0.0275, recoilSide: 0.006, kick: 1.54, shake: 0.012 },
  sniper: { flashSize: 1.6, flashLight: 40, flashTime: 0.12, tracer: "rail", width: 0.09, impact: 2.6, recoilUp: 0.0385, recoilSide: 0.005, kick: 1.82, shake: 0.0168 },
};

const cache = new Map<string, WeaponFx>();

export function weaponFx(id: string): WeaponFx {
  let fx = cache.get(id);
  if (fx) return fx;
  const category = weaponModel(id)?.category ?? "rifle";
  fx = {
    ...TIPO[category], category,
    color: parseInt((SIGNOS[id]?.color ?? "#4fd8ff").slice(1), 16),
    pitch: 0.88 + hash(id, 11) * 0.26, soundVariant: hash(id, 17),
  };
  cache.set(id, fx);
  return fx;
}
