// Personajes: los dioses de los cuatro elementos (diseño y modelos propios). Todos miden lo mismo, tienen
// la misma vida y corren igual; solo cambia su aspecto.

export interface Skin { id: string; name: string; /** Color del elemento (para los botones del menú). */ color: string }

export const SKINS: Skin[] = [
  { id: "fuego", name: "Fuego", color: "#ff7a2e" },
  { id: "aire", name: "Aire", color: "#a9e4ff" },
  { id: "agua", name: "Agua", color: "#3f8cff" },
  { id: "tierra", name: "Tierra", color: "#4fd06a" },
];

const SKIN_IDS = new Set(SKINS.map((s) => s.id));

export const DEFAULT_SKIN = "fuego";

/** Aspecto de un jugador. */
export interface Look { skin: string }

/** Aspecto válido a partir de lo que pide el jugador (si no existe, el de siempre). */
export function validLook(o?: { skin?: unknown }): Look {
  return { skin: typeof o?.skin === "string" && SKIN_IDS.has(o.skin) ? o.skin : DEFAULT_SKIN };
}

/** Aspecto del jugador número `n` cuando nadie lo elige (los bots): se reparten los cuatro. */
export function lookFor(n: number): Look {
  return { skin: SKINS[((n % SKINS.length) + SKINS.length) % SKINS.length].id };
}
