// Lo que se ve en el centro de la pantalla: la cruz al disparar desde la cadera, igual para las doce armas y con el
// color de su signo, que se abre con la dispersión real; la vista por la mira de cada una al apuntar (miras.ts); y,
// con la hoja, un punto entre dos arcos.
import { abertura, colores, cruzSvg, type Mira } from "./miras";

export class Reticles {
  /** Arma en la mano ("hoja": la hoja). */
  private id = "";

  constructor(private hip: HTMLElement, private mira: Mira) {
    hip.innerHTML = '<i class="arcos"></i><i class="punto"></i>';
  }

  /** Cambia la cruz y la mira según el arma en la mano (null: la hoja). */
  setWeapon(id: string | null) {
    if ((id ?? "hoja") === this.id) return;
    this.id = id ?? "hoja";
    this.hip.className = id ? "signo" : "hoja";
    if (!id) return;
    this.hip.querySelector("svg")?.remove();
    this.hip.insertAdjacentHTML("beforeend", cruzSvg(id));
    colores(this.hip, id); this.mira.pon(id);
  }

  /** Estado de cada cuadro: `gap` apertura de la cruz (px), `range` distancia al punto apuntado (m), `zoom` aumentos y `kick` retroceso del arma. */
  update(s: { gap: number; aiming: boolean; range: number | null; zoom: number; kick: number }) {
    this.hip.classList.toggle("off", s.aiming);
    this.hip.style.setProperty("--g", abertura(s.gap, window.innerHeight).toFixed(2));
    this.mira.update(s.aiming, s.kick, s.range, s.zoom);
  }
}
