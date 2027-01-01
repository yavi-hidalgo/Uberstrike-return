// Modos de juego. Los conocen igual el servidor (reglas) y el cliente (menú y marcador).
import { MAX_PLAYERS } from "./constants";
import type { MapDef } from "./maps";

export type ModoId = "todos" | "zonas" | "junto" | "entrena";

export interface Modo {
  id: ModoId;
  nombre: string;
  /** Una línea para la tarjeta del menú. */
  texto: string;
  /** Bajas que terminan la partida (0: no termina). En Colaborativo cuentan las del equipo entero; en Dominio de Zonas son puntos. */
  limite: number;
  /** Personas que caben, o 0 si son las que admita el mapa. */
  personas: number;
  /** Bots que hacen falta como mínimo. */
  minBots: number;
  /** Se puede elegir en el menú. Si no, al pulsarlo sale el aviso «En desarrollo» (el servidor ya sabe jugarlo). */
  listo: boolean;
  /** Dos equipos, rojo y azul, en mapas con zonas (y solo en esos). Los bots completan los equipos. */
  zonas?: boolean;
  /** Duración de la partida pública en minutos (si falta, sin límite de tiempo). */
  minutos?: number;
}

export const MODOS: Modo[] = [
  { id: "todos", nombre: "Todos contra todos", texto: "Cada quien por su cuenta", limite: 20, personas: 0, minBots: 0, listo: true },
  { id: "zonas", nombre: "Dominio de Zonas", texto: "Dos equipos: captura las zonas", limite: 500, personas: 0, minBots: 0, listo: true, zonas: true, minutos: 15 },
  // las personas forman un equipo contra los bots: entre compañeros no se hacen daño
  { id: "junto", nombre: "Colaborativo", texto: "Tu equipo contra los bots", limite: 30, personas: 4, minBots: 1, listo: false },
  // una persona sola, sin límite de bajas ni de tiempo, con bots que se mueven pero no atacan
  { id: "entrena", nombre: "Entrenamiento", texto: "Practica a tu ritmo", limite: 0, personas: 1, minBots: 0, listo: false },
];

/** El modo con ese id (si no existe, el de siempre). */
export function modoDe(id: unknown): Modo {
  return MODOS.find((m) => m.id === id) ?? MODOS[0];
}

/** Cuántas personas caben en una partida de ese modo en ese mapa. */
export function cupo(modo: Modo, map: Pick<MapDef, "maxPlayers"> | undefined): number {
  const n = map?.maxPlayers ?? MAX_PLAYERS;
  return modo.personas ? Math.min(modo.personas, n) : n;
}

/** ¿Se juega ese modo en ese mapa? */
export function seJuega(modo: Modo, map: Pick<MapDef, "modos"> | undefined): boolean {
  return map?.modos ? map.modos.includes(modo.id) : !modo.zonas;
}

/** El modo pedido o, si ese mapa no lo admite, el primero que admita. */
export function modoEn(id: unknown, map: Pick<MapDef, "modos"> | undefined): Modo {
  const m = modoDe(id);
  return seJuega(m, map) ? m : MODOS.find((q) => seJuega(q, map)) ?? m;
}

/** La línea de la tarjeta del menú; en los mapas por equipos dice cuántos son. */
export function textoModo(modo: Modo, map: Pick<MapDef, "maxPlayers"> | undefined): string {
  const n = cupo(modo, map) / 2;
  return modo.zonas ? `${n} contra ${n}: captura las zonas` : modo.texto;
}

/** Bots que se pueden pedir como mucho en ese modo (en los mapas por equipos, los que completan los dos). */
export function topeBots(modo: Modo, map: Pick<MapDef, "maxPlayers"> | undefined): number { return modo.zonas ? cupo(modo, map) - 1 : 8; }

// ---------- Dominio de Zonas ----------

/** Segundos que tarda una persona sola en tomar una zona de nadie. */
export const TOMAR_S = 8;
/** Segundos que tarda en quitársela antes al otro equipo. */
export const QUITAR_S = 5;
/** Segundos en volver a su dueño (o a nadie) una zona a medio tomar que se queda vacía. */
export const VOLVER_S = 14;
/** Cuánto acelera cada compañero de más, y cuántos cuentan. */
export const AYUDA = 0.5, AYUDA_MAX = 3;
/** Cada zona da un punto cada tantos segundos. */
export const PUNTO_S = 3;
/** Diferencia de altura con la zona a la que todavía cuenta (m). */
export const ZONA_ALTO = 4;
export const EQUIPOS = ["rojo", "azul"] as const;
