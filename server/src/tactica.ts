// Qué hace cada bot en Dominio de Zonas: a qué zona va, por qué camino y cuándo se desvía a por un botiquín.
// Del combate (apuntar, disparar, esquivar) se sigue ocupando BotBrain.
import type { MapDef } from "../../shared/src/maps";
import type { Equipo } from "../../shared/src/map";
import { dentroDe, type Dominio } from "./dominio";
import { Rutas, VARIANTES } from "./rutas";

/** Lo que el bot tiene que hacer ahora. */
export interface Plan {
  /** Punto cercano hacia el que caminar (null: ya llegó, que espere donde está). */
  paso: { x: number; z: number } | null;
  /** Está dentro de la zona que quiere tomar o defender. */
  enZona: boolean;
}
interface Soldado { id: number; equipo: Equipo | null; alive: boolean; hp: number; move: { x: number; y: number; z: number } }
interface Orden { zona: number; hasta: number; variante: number; punto: { x: number; z: number } | null; puntoHasta: number; kit: number; vivo: boolean }

/** Rutas ya calculadas de cada mapa: se comparten entre salas. */
const hechas = new Map<string, Rutas>();
export function rutasDe(map: MapDef): Rutas {
  let r = hechas.get(map.id);
  if (!r) {
    r = new Rutas(map);
    r.prepara(map.zonas ?? [], VARIANTES);
    r.prepara(map.pickups, 1);
    hechas.set(map.id, r);
  }
  return r;
}

export class Tactica {
  private rutas: Rutas;
  private ordenes = new Map<number, Orden>();
  constructor(private map: MapDef, private dominio: Dominio) { this.rutas = rutasDe(map); }

  /** Un bot que se fue. */
  olvida(id: number) { this.ordenes.delete(id); }

  plan(p: Soldado, todos: Soldado[], kits: (id: number) => boolean, now: number): Plan {
    const e = p.equipo ?? 0, { x, z } = p.move, zonas = this.dominio.zonas;
    let o = this.ordenes.get(p.id);
    if (!o) this.ordenes.set(p.id, (o = { zona: -1, hasta: 0, variante: 0, punto: null, puntoHasta: 0, kit: -1, vivo: false }));
    if (!p.alive) { o.vivo = false; return { paso: null, enZona: false }; }
    const nacio = !o.vivo;
    o.vivo = true;
    const actual = zonas[o.zona], tomada = actual && actual.dueno === e && Math.abs(actual.v) > 0.99 && !actual.dentro[e ? 0 : 1];
    if (nacio || !actual || now > o.hasta || (tomada && now > o.hasta - 16_000)) {
      const yendo = zonas.map((_, i) => todos.filter((q) => q.id !== p.id && q.equipo === e && q.alive && this.ordenes.get(q.id)?.zona === i).length);
      const zona = this.dominio.objetivo(e, (d) => this.rutas.distancia(x, z, d.x, d.z), yendo);
      if (zona !== o.zona || nacio) { o.variante = Math.floor(Math.random() * VARIANTES); o.punto = null; }
      o.zona = zona;
      o.hasta = now + 20_000 + Math.random() * 8000;
    }
    // malherido: al botiquín más cercano que esté disponible
    if (p.hp < 45) {
      let mejor = -1, md = 45;
      for (const k of this.map.pickups) {
        if (!kits(k.id)) continue;
        const d = this.rutas.distancia(x, z, k.x, k.z);
        if (d < md) { md = d; mejor = k.id; }
      }
      o.kit = mejor;
    } else o.kit = -1;
    const kit = this.map.pickups.find((k) => k.id === o!.kit);
    if (kit) return { paso: this.rutas.siguiente(x, z, kit.x, kit.z) ?? { x: kit.x, z: kit.z }, enZona: false };

    const def = zonas[o.zona].def, enZona = dentroDe(def, p.move);
    if (enZona && Math.hypot(x - def.x, z - def.z) < def.r * 0.85) {
      // dentro: se mueve de un lado a otro sin salirse
      if (!o.punto || now > o.puntoHasta || Math.hypot(o.punto.x - x, o.punto.z - z) < 1) {
        const a = Math.random() * 7, r = Math.sqrt(Math.random()) * def.r * 0.75;
        o.punto = { x: def.x + Math.cos(a) * r, z: def.z + Math.sin(a) * r };
        o.puntoHasta = now + 1500 + Math.random() * 3500;
      }
      return { paso: o.punto, enZona };
    }
    o.punto = null;
    return { paso: this.rutas.siguiente(x, z, def.x, def.z, o.variante), enZona };
  }

  /** El bot se quedó atascado: que pruebe otro camino. */
  otroCamino(id: number) { const o = this.ordenes.get(id); if (o) { o.variante = (o.variante + 1) % VARIANTES; o.punto = null; } }
}
