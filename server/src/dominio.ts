// Dominio de Zonas: dos equipos (rojo 0 y azul 1) se disputan las zonas del mapa. Cada zona lleva un solo número,
// `v`: −1 es del equipo rojo, +1 del azul y 0 de nadie. Con gente de un solo equipo dentro se mueve hacia su lado (más
// rápido cuantos más sean); con los dos equipos dentro se queda quieta, y vacía vuelve poco a poco a su dueño.
// Cada zona con dueño suma puntos a su equipo.
import { AYUDA, AYUDA_MAX, PUNTO_S, QUITAR_S, TOMAR_S, VOLVER_S, ZONA_ALTO } from "../../shared/src/modos";
import type { Equipo, Zona } from "../../shared/src/map";
import type { ZonasMsg } from "../../shared/src/protocol";

/** Lo que hace falta saber de cada jugador. */
export interface EnZona { id: number; equipo: Equipo | null; alive: boolean; move: { x: number; y: number; z: number } }

interface Estado { def: Zona; v: number; dueno: Equipo | null; dentro: [number, number]; quien: number[] }
/** Una zona cambió de manos: `dueno` null si acaba de quedar sin dueño. */
export interface Cambio { zona: number; dueno: Equipo | null; antes: Equipo | null; quien: number[] }

const signo = (e: Equipo) => (e === 0 ? -1 : 1);

export function dentroDe(z: Zona, p: { x: number; y: number; z: number }): boolean {
  return Math.hypot(p.x - z.x, p.z - z.z) < z.r && Math.abs(p.y - z.y) < ZONA_ALTO;
}

export class Dominio {
  readonly zonas: Estado[];
  /** Puntos de cada equipo (con decimales; se enseñan enteros). */
  puntos: [number, number] = [0, 0];

  constructor(defs: Zona[]) {
    this.zonas = defs.map((def) => ({ def, v: def.inicio === null ? 0 : signo(def.inicio), dueno: def.inicio, dentro: [0, 0], quien: [] }));
  }

  reinicia() {
    this.puntos = [0, 0];
    for (const z of this.zonas) { z.dueno = z.def.inicio; z.v = z.dueno === null ? 0 : signo(z.dueno); z.dentro = [0, 0]; z.quien = []; }
  }

  /** Avanza `dt` segundos. Devuelve las zonas que cambiaron de manos. */
  avanza(dt: number, jugadores: Iterable<EnZona>): Cambio[] {
    const cambios: Cambio[] = [], gente = [...jugadores].filter((p) => p.alive && p.equipo !== null);
    this.zonas.forEach((z, i) => {
      const dentro = gente.filter((p) => dentroDe(z.def, p.move));
      z.dentro = [dentro.filter((p) => p.equipo === 0).length, dentro.filter((p) => p.equipo === 1).length];
      z.quien = dentro.map((p) => p.id);
      const [r, a] = z.dentro;
      if (r && a) return; // disputada: no avanza para nadie
      if (r || a) {
        const e: Equipo = r ? 0 : 1, s = signo(e), n = 1 + AYUDA * (Math.min(AYUDA_MAX, r || a) - 1);
        // del lado del rival se quita primero; en el propio se toma
        let t = dt * n;
        if (z.v * s < 0) {
          const falta = -z.v * s * QUITAR_S, uso = Math.min(t, falta);
          z.v += (s * uso) / QUITAR_S; t -= uso;
          if (uso === falta) z.v = 0;
        }
        if (t > 0) z.v = Math.max(-1, Math.min(1, z.v + (s * t) / TOMAR_S));
        if (z.dueno !== null && z.dueno !== e && z.v * s >= 0) { cambios.push({ zona: i, dueno: null, antes: z.dueno, quien: [...z.quien] }); z.dueno = null; }
        if (z.dueno !== e && z.v * s >= 1 - 1e-9) { cambios.push({ zona: i, dueno: e, antes: z.dueno, quien: [...z.quien] }); z.dueno = e; z.v = s; }
      } else {
        const meta = z.dueno === null ? 0 : signo(z.dueno), paso = dt / VOLVER_S;
        z.v = Math.abs(meta - z.v) <= paso ? meta : z.v + Math.sign(meta - z.v) * paso;
      }
    });
    for (const z of this.zonas) if (z.dueno !== null) this.puntos[z.dueno] += dt / PUNTO_S;
    return cambios;
  }

  get enteros(): [number, number] { return [Math.floor(this.puntos[0] + 1e-6), Math.floor(this.puntos[1] + 1e-6)]; }

  /** Equipo que va ganando: por puntos y, si empatan, por zonas (null: empate). */
  lider(): Equipo | null {
    const [r, a] = this.enteros, n = (e: Equipo) => this.zonas.filter((z) => z.dueno === e).length;
    const d = r - a || n(0) - n(1);
    return d === 0 ? null : d > 0 ? 0 : 1;
  }

  mensaje(): ZonasMsg {
    return { z: this.zonas.map((z) => [z.dueno ?? -1, Math.round(z.v * 100) / 100, z.dentro[0], z.dentro[1]]), p: this.enteros };
  }

  /**
   * Zona a la que va un bot: la que más falta le hace a su equipo, contando lo lejos que está y cuántos compañeros
   * van ya hacia ella.
   */
  objetivo(equipo: Equipo, lejos: (z: Zona) => number, yendo: number[]): number {
    let mejor = 0, mp = -Infinity;
    this.zonas.forEach((z, i) => {
      const rivales = z.dentro[equipo ? 0 : 1], propia = z.dueno === equipo, tocada = propia && Math.abs(z.v) < 0.99;
      let p = propia ? (rivales || tocada ? 75 : 0) : z.dueno === null ? 90 : 80;
      p -= Math.min(200, lejos(z.def)) * 0.42 + yendo[i] * 24 - Math.random() * 22;
      if (p > mp) { mp = p; mejor = i; }
    });
    return mejor;
  }
}
