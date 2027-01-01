// Tipos comunes de los mapas. Lo que choca (para el servidor) son cajas simples alineadas a los ejes;
// lo que se ve lo dibuja el cliente encima. Sin relieve, el suelo es el plano y = 0.

export type Material = "concrete" | "rock" | "wood" | "metal" | "crate" | "invisible";

export interface Box {
  min: [number, number, number];
  max: [number, number, number];
  kind: Material;
  /** Choca, pero la dibuja otra cosa (el escenario modelado o una pieza del mapa). */
  hidden?: boolean;
  /** Solo frena el paso: los disparos, la vista y los cuerpos caídos la atraviesan (bordes de azoteas, barandas). */
  walkOnly?: boolean;
  /** Forma exacta cuando no es una caja (ver prismas.ts): `min` y `max` son su caja envolvente. */
  poly?: Poly;
}

/** Prisma vertical de planta convexa, con el techo y el suelo planos o inclinados. */
export interface Poly {
  /** Vértices de la planta: x, z, x, z… */
  v: Float64Array;
  /** Un lado cada tres números: normal hacia fuera (x, z) y distancia. */
  n: Float64Array;
  /** Techo inclinado: altura = a·x + b·z + c (si falta, `max[1]`). */
  hi?: [number, number, number];
  /** Suelo inclinado (si falta, `min[1]`). */
  lo?: [number, number, number];
  minHi?: number;
}

/**
 * Relieve que choca (Tres Islas): suelo con alturas, techos (túneles) y agua. Sin relieve, el suelo es y = 0.
 * `floor` y `ceil` dependen de la altura de los pies: dentro de un túnel el piso es el del túnel, no la isla de arriba.
 */
export interface Terrain {
  /** Nivel del agua (se nada por debajo). */
  water: number;
  floor(x: number, z: number, y: number): number;
  /** Techo sobre (x, z) para pies a la altura y (Infinity: cielo abierto). */
  ceil(x: number, z: number, y: number): number;
  /** ¿Hay roca o arena en el punto? (para los rayos). */
  solid(x: number, y: number, z: number): boolean;
  normal(x: number, z: number): [number, number, number];
  /** Relieve con prismas encima (Selva Profunda): el jugador es un cilindro que resbala por rocas, troncos y cuestas empinadas. */
  prismas?: boolean;
  /** Nivel del agua poco profunda en (x, z), o −Infinity: se cruza a pie, más despacio. */
  vado?(x: number, z: number): number;
  /** ¿Pasa por ahí un camino? (los bots los prefieren). */
  camino?(x: number, z: number): boolean;
  /** Rejilla gruesa con la altura máxima de cada celda (los rayos se saltan las celdas que pasan por encima). */
  coarse: { x0: number; z0: number; cell: number; nx: number; nz: number; max: Float32Array };
}

export interface SpawnPoint {
  x: number;
  /** Altura de los pies (ausente: el piso). */
  y?: number;
  z: number;
  yaw: number;
  /** Equipo que aparece aquí (mapas por equipos): 0 rojo, 1 azul. */
  equipo?: Equipo;
}

/** Equipo en los mapas por equipos: 0 rojo, 1 azul. */
export type Equipo = 0 | 1;

/** Zona que se captura (Dominio de Zonas): un disco en el piso. */
export interface Zona {
  /** Letra: A, B, C, D o E. */
  id: string;
  x: number;
  /** Altura del piso de la zona. */
  y: number;
  z: number;
  /** Radio dentro del que cuenta. */
  r: number;
  /** Equipo que la tiene al empezar (null: de nadie). */
  inicio: Equipo | null;
}

export interface Pickup {
  id: number;
  type: "health";
  x: number;
  y: number;
  z: number;
  amount: number;
  respawnMs: number;
}
