// Dominio de Zonas en pantalla: las cinco zonas junto al marcador (con el color de su dueño y lo que llevan tomadas),
// una marca sobre cada zona del mapa con la distancia, la barra de la zona que estás pisando y los avisos.
import * as THREE from "three";
import type { Equipo, Zona } from "../../shared/src/map";
import { EQUIPOS, ZONA_ALTO } from "../../shared/src/modos";
import type { ZonaMsg, ZonasMsg } from "../../shared/src/protocol";

/** Color de cada equipo en la pantalla (rojo, azul), y uno claro para las letras. */
export const TONO = ["#ff4a3d", "#3d8bff"] as const;
export const TONO_CLARO = ["#ff9a90", "#9cc6ff"] as const;
const NADIE = "#dfe8f4", DISPUTA = "#ffcf5c";

const div = (clase: string, ...kids: (Node | string)[]) => { const d = document.createElement("div"); d.className = clase; d.append(...kids); return d; };

/** Rombo con la letra; alrededor, cuánto hay tomado. */
function rombo(letra: string) {
  const d = div("zr");
  // el contorno mide 96: con eso se dibuja la parte tomada
  d.innerHTML = `<svg viewBox="0 0 40 40" aria-hidden="true"><path class="zr-fondo" d="M20 3L37 20L20 37L3 20Z"/><path class="zr-pista" d="M20 3L37 20L20 37L3 20Z"/><path class="zr-avance" d="M20 3L37 20L20 37L3 20Z" pathLength="100"/></svg><b>${letra}</b>`;
  const avance = d.querySelector<SVGPathElement>(".zr-avance")!;
  let visto = "";
  return {
    el: d,
    pinta([dueno, v, r, a]: ZonasMsg["z"][number]) {
      const k = `${dueno}|${v}|${r && a ? 1 : 0}`;
      if (k === visto) return;
      visto = k;
      d.style.setProperty("--dueno", dueno < 0 ? NADIE : TONO[dueno]);
      d.style.setProperty("--toma", Math.abs(v) < 0.01 ? "transparent" : TONO[v < 0 ? 0 : 1]);
      d.classList.toggle("libre", dueno < 0);
      d.classList.toggle("disputa", !!(r && a));
      avance.style.strokeDasharray = `${Math.round(Math.abs(v) * 100)} 200`;
    },
  };
}

export function createZonas(hud: HTMLElement, tira: HTMLElement, defs: Zona[]) {
  const arriba = defs.map((z) => rombo(z.id));
  tira.replaceChildren(...arriba.map((r) => r.el));

  const capa = div("zonas-marcas");
  capa.setAttribute("aria-hidden", "true");
  hud.prepend(capa);
  const marcas = defs.map((z) => {
    const r = rombo(z.id), m = document.createElement("span"), el = div("zona-marca", r.el, m);
    capa.append(el);
    return { el, r, m, x: 0, y: 0, d: 0, visible: false, metros: -1, opaca: -1 };
  });
  const porCerca = [...marcas];

  const titulo = document.createElement("b"), lleno = document.createElement("i"), panel = div("zona-panel hidden", titulo, div("zona-barra", lleno));
  const aviso = div("zona-aviso");
  aviso.setAttribute("role", "status");
  const pila = div("zonas-pila", panel, aviso);
  hud.append(pila);

  let estado: ZonasMsg["z"] = defs.map((z) => [z.inicio ?? -1, z.inicio === null ? 0 : z.inicio ? 1 : -1, 0, 0]);
  let puntos: [number, number] = [0, 0], textoPanel = "";
  const v = new THREE.Vector3();
  const pinta = () => estado.forEach((z, i) => { arriba[i].pinta(z); marcas[i].r.pinta(z); });
  pinta();

  return {
    get puntos() { return puntos; },
    set(m: ZonasMsg) { estado = m.z; puntos = m.p; pinta(); },
    /** Una zona cambió de manos. Devuelve si es buena noticia para `mio`. */
    cambio(m: ZonaMsg, mio: Equipo | undefined): "buena" | "mala" | "nada" {
      const id = defs[m.zona]?.id ?? "?", d = m.dueno, rival = mio === undefined ? undefined : 1 - mio;
      const [texto, tono, que]: [string, string, "buena" | "mala" | "nada"] = d === 0 || d === 1
        ? d === mio ? [`Tu equipo tomó la zona ${id}`, TONO_CLARO[d], "buena"]
          : [`El equipo ${EQUIPOS[d]} tomó la zona ${id}`, TONO_CLARO[d], rival === d ? "mala" : "nada"]
        : m.antes === mio ? [`Tu equipo perdió la zona ${id}`, DISPUTA, "mala"] : [`La zona ${id} quedó libre`, NADIE, "nada"];
      aviso.textContent = texto;
      aviso.style.color = tono;
      aviso.classList.remove("show");
      void aviso.offsetWidth;
      aviso.classList.add("show");
      return que;
    },
    /** Coloca las marcas y la barra de la zona que se pisa. `pies`: dónde estás. */
    update(camara: THREE.PerspectiveCamera, pies: { x: number; y: number; z: number }, vivo: boolean) {
      const W = innerWidth, H = innerHeight, arribaY = Math.max(150, H * 0.18), abajoY = H - 140;
      camara.updateMatrixWorld();
      let pisa = -1;
      defs.forEach((z, i) => {
        const m = marcas[i], plano = Math.hypot(z.x - pies.x, z.z - pies.z);
        m.d = Math.hypot(plano, z.y - pies.y);
        if (vivo && plano < z.r && Math.abs(z.y - pies.y) < ZONA_ALTO) pisa = i;
        v.set(z.x, z.y + 4.5, z.z).project(camara);
        m.x = (v.x * 0.5 + 0.5) * W; m.y = (-v.y * 0.5 + 0.5) * H;
        m.visible = v.z < 1 && m.x > 30 && m.x < W - 30 && m.y > arribaY && m.y < abajoY;
      });
      if (pisa >= 0) marcas[pisa].visible = false;
      // la más cercana manda: si otra cae encima, sube hasta quedar libre
      porCerca.sort((a, b) => a.d - b.d);
      porCerca.forEach((m, i) => {
        for (let j = 0; j < i; j++) { const o = porCerca[j]; if (m.visible && o.visible && Math.abs(o.x - m.x) < 46 && Math.abs(o.y - m.y) < 58) m.y = o.y - 58; }
        if (m.y < arribaY) m.visible = false;
        // cerca del centro casi se borra: ahí se apunta
        const c = Math.hypot(m.x - W / 2, m.y - H / 2), op = m.visible ? (c < 90 ? 0.35 : 0.95) : 0;
        if (op !== m.opaca) { m.opaca = op; m.el.style.opacity = String(op); }
        if (!m.visible) return;
        m.el.style.transform = `translate(${m.x.toFixed(1)}px, ${m.y.toFixed(1)}px)`;
        const metros = Math.round(m.d);
        if (metros !== m.metros) { m.metros = metros; m.m.textContent = `${metros} m`; }
      });
      panel.classList.toggle("hidden", pisa < 0);
      if (pisa < 0) return;
      const [dueno, t, r, a] = estado[pisa], id = defs[pisa].id, e = r ? 0 : 1;
      const texto = r && a ? `Zona ${id} en disputa`
        : !r && !a ? `Zona ${id}`
        : dueno === e && Math.abs(t) > 0.99 ? `Zona ${id} asegurada`
        : (e ? t < 0 : t > 0) ? `Quitando la zona ${id}` : dueno === e ? `Recuperando la zona ${id}` : `Tomando la zona ${id}`;
      if (texto !== textoPanel) { textoPanel = texto; titulo.textContent = texto; }
      panel.classList.toggle("disputa", !!(r && a));
      lleno.style.width = `${Math.round(Math.abs(t) * 100)}%`;
      lleno.style.background = TONO[t < 0 ? 0 : 1];
    },
  };
}
