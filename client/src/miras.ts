// Miras de las armas zodiacales. La cruz es la misma para todas: solo cambia el color, que es el del signo.
//  · `cruz`: sin apuntar (caja -60..60; cada brazo se abre con la dispersión real).
//  · `mira`: apuntando (caja -100..100, donde 100 es el borde de la lente). Los francotiradores llevan la cruz
//    completa; rifles y escopetas, la fina, con la misma estrella en el centro.
// Todo se dibuja una vez y se repite girado o reflejado, así que la simetría es exacta. El aparato de la mira es
// una foto con transparencia de cada arma vista desde el ojo, con la luz del mapa.
import { SIGNOS } from "./zodiaco";

const l = (d: string, c = "") => `<path class="l ${c}" d="${d}"/>`, f = (d: string) => `<path class="f" d="${d}"/>`;
const xy = (r: number, g: number) => { const a = (g * Math.PI) / 180; return `${(Math.cos(a) * r).toFixed(2)} ${(Math.sin(a) * r).toFixed(2)}`; };
const arco = (r: number, a: number, b: number) => `M${xy(r, a)} A${r} ${r} 0 0 1 ${xy(r, b)}`;
const gira = (s: string) => [0, 90, 180, 270].map((g) => `<g transform="rotate(${g})">${s}</g>`).join("");
const espejo = (s: string) => `${s}<g transform="scale(1 -1)">${s}</g>`;
const cuartos = (s: string) => [[1, 1], [-1, 1], [1, -1], [-1, -1]].map(([x, y]) => `<g transform="scale(${x} ${y})">${s}</g>`).join("");
/** Estrella de cuatro puntas hueca: el blanco se ve por el centro. */
const estrella = (r: number, h: number) => `<path class="star" fill-rule="evenodd" d="M${r} 0 Q${r * 0.2} ${r * 0.2} 0 ${r} Q${-r * 0.2} ${r * 0.2} ${-r} 0 Q${-r * 0.2} ${-r * 0.2} 0 ${-r} Q${r * 0.2} ${-r * 0.2} ${r} 0 Z M${h} 0 Q${h * 0.3} ${h * 0.3} 0 ${h} Q${-h * 0.3} ${h * 0.3} ${-h} 0 Q${-h * 0.3} ${-h * 0.3} 0 ${-h} Q${h * 0.3} ${-h * 0.3} ${h} 0 Z"/>`;
/** Trazo que se afina en las dos puntas, sobre el eje horizontal. */
const huso = (a: number, b: number, w: number, m = (a + b) / 2) => f(`M${a} 0 L${m} ${-w} L${b} 0 L${m} ${w} Z`);
const barra = (a: number, b: number, w: number) => f(`M${a} ${-w} H${b} V${w} H${a} Z`);
/** Arco grueso que se afina: de `a` (ancho w) a `b` (punta). */
const guadana = (r: number, a: number, b: number, w: number) => {
  const n = 18, o: string[] = [], i: string[] = [];
  for (let k = 0; k <= n; k++) { const t = k / n, g = a + (b - a) * t, e = (w / 2) * Math.pow(1 - t, 0.8); o.push(xy(r + e, g)); i.unshift(xy(r - e, g)); }
  return f(`M${o.join(" L")} L${i.join(" L")} Z`);
};
/** Punta de oro con gema: media figura y su reflejo. */
const PUNTA = espejo(
  `<path class="hondo" d="M84 0 C77 -1.6 72.6 -4.4 69.4 -8.4 C67.4 -5.2 63 -2.6 57 -1.4 V0 Z"/>` +
  `<path class="oro1" d="M85.4 0 C78 -2.8 72.6 -6.4 70 -10.4 C68.6 -13.6 67.6 -17.2 66.8 -21.6 C66.4 -16.6 66.6 -12.6 67.4 -9.4 L69.2 -7.6 C71.6 -4.4 76 -1.6 81.4 0 Z"/>` +
  `<path class="oro2" d="M66.8 -21.6 C65.4 -16.4 64.8 -12.4 65 -8.8 C63 -5.6 60.2 -3.4 56.4 -2.2 C61.4 -2.8 66.2 -4.6 69.2 -7.6 L67.4 -9.4 C66.6 -12.6 66.4 -16.6 66.8 -21.6 Z"/>`);
const GEMA = `<path class="g2" d="M78.6 0 L68.6 -4 L58 -0.8 V0.8 L68.6 4 Z"/><path class="g1" d="M75.6 0 L68.6 -2 L61 0 L68.6 2 Z"/>` + huso(83.4, 98, 1.5, 85);
const BRAZO = `<g transform="translate(70 0) scale(1.14) translate(-70 0)">${PUNTA}</g>` + GEMA + barra(54.6, 58.4, 0.8) + barra(51.4, 52.9, 1.9) + barra(30.2, 49.4, 0.85) + huso(13.6, 25, 0.85, 20);
const SECTOR = cuartos(l(arco(56.6, 6.4, 25.4), "t") + l(arco(56.6, 31, 78.4), "u") + guadana(65.4, 22.4, 67.6, 4.6) + f(`M${xy(66.6, 35.8)} L${xy(80, 39)} L${xy(66.6, 42.2)} Z`) +
  l(arco(74.6, 10, 35), "u") + l(arco(76.2, 48.6, 78), "v") + l(arco(72.2, 50.6, 66.6), "u"));
const COMPLETA = SECTOR + gira(BRAZO) + estrella(11.4, 4.2);
const FINA = gira(l(arco(80, 5, 85), "t") + barra(19, 34, 1.3) + barra(36.6, 58, 1.3) + barra(60.6, 74, 1.3) + barra(40.6, 42.8, 4) + barra(52.6, 54.8, 5) + barra(72.8, 75, 6.6) + huso(76, 93, 2.8, 78.6)) + estrella(13, 4.6);
const PASO = barra(9.4, 19, 1.15) + barra(21, 22.7, 3.3);
const CRUZ = `<g class="e">${PASO}</g><g class="o"><g transform="scale(-1 1)">${PASO}</g></g><g class="s"><g transform="rotate(90)">${PASO}</g></g><g class="n"><g transform="rotate(-90)">${PASO}</g></g>` + estrella(6.6, 2.4);
/** Géminis: mitad izquierda azul, mitad derecha roja, con la misma figura. */
const mitades = (s: string, r: number) => `<svg x="${-r}" y="${-r}" width="${r}" height="${2 * r}" viewBox="${-r} ${-r} ${r} ${2 * r}">${s}</svg><svg class="c2" x="0" y="${-r}" width="${r}" height="${2 * r}" viewBox="0 ${-r} ${r} ${2 * r}">${s}</svg>`;
const pon = (id: string, s: string, r: number) => (SIGNOS[id].color2 ? mitades(s, r) : s);

const CRUZ_PX = 112, CRUZ_ALTO = 0.26, CRUZ_CAJA = 120;
/** Lo que se abren los brazos de la cruz (en su caja) para una dispersión de `gap` píxeles: en reposo quedan junto a la estrella. */
export const abertura = (gap: number, alto: number) => Math.hypot(14, (gap * CRUZ_CAJA) / Math.max(CRUZ_PX, alto * CRUZ_ALTO)) - 9.4;
export const cruzSvg = (id: string) => `<svg class="cruz" viewBox="-60 -60 120 120">${pon(id, CRUZ, 60)}</svg>`;
/** Pone en `e` los colores del signo. */
export function colores(e: HTMLElement, id: string) {
  const s = SIGNOS[id];
  for (const [k, v] of [["--c", s.color], ["--c2", s.color2 ?? s.color], ["--claro", s.claro], ["--r", String(s.r)]]) e.style.setProperty(k, v);
}

/** Con qué luz se hicieron las fotos que sirven para cada mapa: sol de castillo, sol de playa o interior. */
const LUZ: Record<string, string> = { castillo: "cas", islas: "isl" };

/** La vista por la mira: el aparato, lo de alrededor desenfocado (en los visores de aumento), la cruz y los datos. */
export class Mira {
  private fotos = new Map<string, HTMLImageElement>();
  private cruz = document.createElement("div");
  private aumentos = document.createElement("span");
  private metros = document.createElement("span");
  private id = "";
  private luz: string;
  private antes = "";

  /** `borroso`: desenfoca lo de alrededor en los visores (en calidad baja solo se oscurece). */
  constructor(private raiz: HTMLElement, mapa: string, borroso: boolean) {
    raiz.classList.toggle("nitida", !borroso);
    this.luz = LUZ[mapa] ?? "est";
    const e = (c: string, n: HTMLElement = document.createElement("div")) => { n.className = c; raiz.append(n); };
    e("m-fuera"); e("m-luz"); e("m-cruz", this.cruz); e("m-dato izq", this.aumentos); e("m-dato der", this.metros);
  }

  /** Carga las fotos de las armas que se llevan (así la primera vez que se apunta ya están). */
  prepara(ids: string[]) {
    const tuyas = ids.filter((id) => SIGNOS[id]);
    for (const [id, f] of this.fotos) if (!tuyas.includes(id)) { f.remove(); this.fotos.delete(id); }
    for (const id of tuyas) if (!this.fotos.has(id)) {
      const f = new Image();
      f.className = "m-aparato"; f.alt = ""; f.decoding = "async"; f.src = `${import.meta.env.BASE_URL}assets/ui/miras/${id}-${this.luz}.webp`;
      this.fotos.set(id, f); this.raiz.insertBefore(f, this.raiz.children[1]);
      f.decode().catch(() => { /* se verá al terminar de cargar */ });
      if (id === this.id) f.classList.add("mia");
    }
  }

  pon(id: string) {
    if (id === this.id) return;
    this.id = id;
    const s = SIGNOS[id];
    colores(this.raiz, id);
    this.raiz.classList.toggle("visor", !!s.visor);
    this.raiz.classList.toggle("dual", !!s.color2);
    this.cruz.innerHTML = `<svg viewBox="-100 -100 200 200">${pon(id, s.visor && id !== "libra" ? COMPLETA : FINA, 100)}</svg>`;
    for (const [k, f] of this.fotos) f.classList.toggle("mia", k === id);
  }

  /** `golpe`: retroceso del arma en este cuadro (0 = quieta). */
  update(activa: boolean, golpe: number, metros: number | null, aumentos: number) {
    this.raiz.classList.toggle("on", activa);
    if (!activa) return;
    const t = golpe.toFixed(2);
    if (t !== this.antes) { this.antes = t; this.raiz.style.setProperty("--t", t); }
    if (!SIGNOS[this.id]?.visor) return;
    this.aumentos.textContent = `×${aumentos.toFixed(1)}`;
    this.metros.textContent = metros == null ? "--- m" : `${Math.round(metros)} m`;
  }
}
