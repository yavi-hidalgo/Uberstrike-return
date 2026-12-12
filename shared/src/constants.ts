// Constantes compartidas entre servidor y cliente.
// El servidor es la autoridad: si el cliente las cambia, solo se engaña a sí mismo.

export const TICK_RATE = 30; // simulaciones por segundo
export const DT = 1 / TICK_RATE; // segundos por tick

export const MOVE_SPEED = 6.4; // m/s caminando
export const SPRINT_SPEED = 8.8; // m/s corriendo (Shift, solo hacia delante)
// Deslizarse: corriendo, Ctrl o C. Sale con impulso, frena poco a poco y el cuerpo va agachado.
export const SLIDE_SPEED = 11; // m/s al empezar (si se iba más rápido, se conserva)
export const SLIDE_TIME = 0.8; // s que dura como mucho
export const SLIDE_FRICTION = 6.5; // m/s² de frenado mientras se desliza
export const SLIDE_COOLDOWN = 0.6; // s entre un deslizamiento y el siguiente
export const SLIDE_HEIGHT = 1.05; // alto del cuerpo deslizándose (para los impactos)
export const SLIDE_EYE_HEIGHT = 0.9; // altura de los ojos deslizándose
// Energía para correr (como en Halo): correr la gasta y se recarga sola al dejar de correr. No hace falta
// esperar a que se llene: se puede volver a correr con la que se haya acumulado.
export const STAMINA_MAX = 4; // s de carrera con la barra llena
export const STAMINA_RECHARGE = 5; // s que tarda en llenarse desde vacía
export const STAMINA_DELAY = 0.7; // s sin correr antes de que empiece a recargarse
export const STAMINA_MIN = 0.3; // energía mínima para empezar a correr (así no se corre a tirones con la barra vacía)
export const SLIDE_STAMINA = 0.5; // energía que gasta deslizarse
export const AIM_SPEED_K = 0.6; // apuntando se camina más lento
export const GROUND_ACCEL = 62; // m/s²: arranque casi inmediato, pero no instantáneo
export const GROUND_FRICTION = 48; // m/s²: frenado al soltar las teclas
export const AIR_ACCEL = 14; // m/s²: poco control en el aire
export const JUMP_VELOCITY = 8;
export const GRAVITY = 24;

// Agua (Tres Islas): con el pecho bajo el agua se nada en la dirección en que se mira; Espacio sube y
// Ctrl/C baja. Sin teclas se flota despacio hacia arriba hasta asomar la cabeza.
export const SWIM_DEPTH = 1.1; // m: con los pies a más de esto bajo la superficie se nada
export const FLOAT_DEPTH = 1.45; // m: pies bajo la superficie al flotar (los ojos asoman 15 cm)
export const SWIM_SPEED = 4.4; // m/s nadando
export const SWIM_RISE = 0.9; // m/s: sube solo hacia la superficie si no se nada hacia abajo
export const SWIM_DRAG = 3.5; // 1/s: el agua frena (la velocidad se acerca a la deseada con esta rapidez)
export const WADE_K = 0.78; // con el agua por las rodillas se camina más lento
export const AIR_MAX = 15; // s de aire bajo el agua
export const AIR_REFILL = 1.5; // s para llenar el aire al sacar la cabeza
export const DROWN_DAMAGE = 10; // vida por segundo sin aire

export const PLAYER_RADIUS = 0.4;
export const PLAYER_HEIGHT = 1.8;
export const EYE_HEIGHT = 1.6;

export const MAX_HP = 100;
export const RESPAWN_MS = 3000;
export const MAX_PLAYERS = 12;

export interface WeaponDef {
  id: "rifle" | "pistol";
  name: string;
  damage: number;
  headshotDamage: number;
  fireIntervalTicks: number;
  semiAuto: boolean; // hay que soltar el gatillo entre disparos
  range: number;
  magazine: number;
  reloadTicks: number;
}

export const WEAPONS: WeaponDef[] = [
  { id: "rifle", name: "Kestrel AR-7", damage: 20, headshotDamage: 40, fireIntervalTicks: 4, semiAuto: false, range: 120, magazine: 30, reloadTicks: 45 },
  { id: "pistol", name: "Pistola de servicio", damage: 26, headshotDamage: 52, fireIntervalTicks: 5, semiAuto: true, range: 80, magazine: 12, reloadTicks: 33 },
];
/** Tiempo para cambiar de arma (ticks). */
export const SWITCH_TICKS = 12;

/** Compatibilidad: el arma principal. */
export const WEAPON = WEAPONS[0];

// Bits del campo "keys" de cada input.
export const KEY = {
  FORWARD: 1,
  BACK: 2,
  LEFT: 4,
  RIGHT: 8,
  JUMP: 16,
  FIRE: 32,
  RELOAD: 64,
  WEAPON1: 128,
  WEAPON2: 256,
  SPRINT: 512,
  AIM: 1024,
  WEAPON3: 2048,
  SLIDE: 4096,
  WEAPON4: 8192,
} as const;
export const KEY_MASK = 16383;
/** Teclas de cambio de arma, en el orden de las ranuras. */
export const WEAPON_KEYS = [KEY.WEAPON1, KEY.WEAPON2, KEY.WEAPON3, KEY.WEAPON4] as const;

/** Ranura pedida por las teclas, o la actual si no se pulsa ninguna. */
export function wantedSlot(keys: number, current: number): number {
  const i = WEAPON_KEYS.findIndex((k) => keys & k);
  return i < 0 ? current : i;
}

export const MAX_PITCH = 1.5; // ~86 grados
export const NAME_MAX_LEN = 16;

// Anti-trampas
export const MAX_INPUT_CREDITS = 8; // ticks que un cliente puede "adelantar" tras un tirón de red (~270 ms)
export const MAX_QUEUED_INPUTS = 16; // inputs en cola por jugador; el resto se descarta
export const MAX_MESSAGES_PER_SECOND = 90; // ~3x lo normal; por encima se cuenta como abuso
export const MAX_ABUSE_STRIKES = 5; // segundos abusivos antes de expulsar
export const IDLE_INPUT_MS = 400; // sin inputs durante este tiempo => el servidor simula "quieto"
export const VISIBILITY_GRACE_MS = 700; // un enemigo que deja de verse se sigue enviando este tiempo (sin parpadeos al borde de una cobertura)
