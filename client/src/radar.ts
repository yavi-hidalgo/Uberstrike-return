// Radar (mini mapa) arriba a la izquierda: redondo, gira con la vista y abarca 30 m (60 m en Tres Islas
// y 45 m en Orbital Frontier, que además enseña las zonas con el color de su dueño).
// Muestra el trazado de la planta en la que estás, los botiquines activos de esa planta y, durante 3 s,
// de dónde te disparó cada rival que te hizo daño. A los rivales que no te dieron no los muestra nunca
// (el servidor tampoco manda a los que no se ven, para que no haya trampas).
import type { MapDef } from "../../shared/src/maps";
import type { ZonasMsg } from "../../shared/src/protocol";
import { TONO } from "./zonas";

/** Píxeles por metro de la imagen de cada planta. */
const PX = 4;
/** Cuánto dura en el radar la marca de quien te dio. */
const BLIP_MS = 3000;
/** Diferencia de altura a partir de la cual se marca si el rival está arriba o abajo. */
const HEIGHT_MARK = 3;

const ACCENT = "#3cc4ff", ON_ACCENT = "#04101c", DANGER = "#ff4058", GOOD = "#3ee08a", MUTED = "#8ea3c2";
const OUTLINE = "#1a0006";

/** Nombre de cada planta (altura de los pies) en los mapas de varios pisos. */
const LEVELS: Record<string, [number, string][]> = {
  castillo: [[0, "Bodega"], [4.5, "Planta baja"], [9.5, "Planta alta"]],
  station: [[0, "Cubierta inferior"], [4.5, "Cubierta"], [9.5, "Cubierta superior"]],
};

export interface RadarPose {
  x: number;
  /** Altura de los pies. */
  y: number;
  z: number;
  yaw: number;
  onGround: boolean;
  alive: boolean;
}

interface Mark { x: number; y: number; z: number; t: number }
interface Slice { img: HTMLCanvasElement; minX: number; minZ: number }

export function createRadar(root: HTMLElement, map: MapDef) {
  const canvas = document.createElement("canvas");
  const label = document.createElement("div");
  label.className = "radar-level";
  label.hidden = true;
  root.append(canvas, label);
  const g = canvas.getContext("2d")!;
  const range = map.selva ? 50 : map.terrain ? 60 : map.frontier ? 45 : 30;
  const levels = LEVELS[map.id] ?? [];

  const slices = new Map<number, Slice>();
  // Orbital Frontier y Selva Profunda: sus pisos no se tapan, así que basta un plano de todo el mapa, ya dibujado (4 puntos por metro)
  const plano = map.frontier || map.selva ? new Image() : null;
  if (plano) plano.src = `${import.meta.env.BASE_URL}assets/${map.selva ? "selva" : "frontier"}/radar.webp`;
  let zonas: ZonasMsg["z"] | null = null;
  let level: number | null = null;
  let labelText = "";
  let active: Set<number> | null = null; // null: aún no llegó la lista, se dan todos por activos
  const blips = new Map<number, Mark>();
  let killMark: Mark | null = null;
  let wasAlive = true;
  let size = 0, dpr = 0;
  const measure = () => { size = 0; };
  addEventListener("resize", measure);

  /** Dibuja desde arriba lo que hay a la altura de los pies `ly`: pisos, coberturas bajas, muros y barandas. */
  function buildSlice(ly: number): Slice {
    const b = map.bounds;
    const c = document.createElement("canvas");
    c.width = Math.ceil((b.maxX - b.minX) * PX);
    c.height = Math.ceil((b.maxZ - b.minZ) * PX);
    const s = c.getContext("2d")!;
    const X = (x: number) => (x - b.minX) * PX, Z = (z: number) => (z - b.minZ) * PX;
    const t = map.terrain;
    if (t) {
      // relieve: más claro cuanto más alto; el mar casi transparente
      const step = 3;
      for (let z = b.minZ; z < b.maxZ; z += step) for (let x = b.minX; x < b.maxX; x += step) {
        const h = t.floor(x + step / 2, z + step / 2, 50) - t.water;
        s.fillStyle = h < -1 ? "rgba(20,70,110,0.35)" : h < 0.5 ? "rgba(60,150,190,0.30)" : h < 3 ? "rgba(120,170,150,0.42)" : h < 7 ? "rgba(140,190,165,0.55)" : "rgba(170,215,190,0.66)";
        s.fillRect(X(x), Z(z), step * PX + 1, step * PX + 1);
      }
    }
    const boxes = map.boxes.filter((o) => o.kind !== "invisible" && o.max[1] > 0.3);
    const rect = (o: (typeof boxes)[number], fill: string) => {
      s.fillStyle = fill;
      s.fillRect(X(o.min[0]), Z(o.min[2]), Math.max(1, (o.max[0] - o.min[0]) * PX), Math.max(1, (o.max[2] - o.min[2]) * PX));
    };
    // de abajo arriba: lo que corta el cuerpo tapa al piso
    for (const o of boxes) if (!o.walkOnly && o.max[1] > ly - 1 && o.max[1] <= ly + 1.2 && o.max[1] > 0.35) rect(o, "rgba(60,196,255,0.13)");
    for (const o of boxes) if (!o.walkOnly && o.max[1] > ly + 1.2 && o.max[1] <= ly + 2.2 && o.min[1] < ly + 1.2) rect(o, "rgba(142,163,194,0.5)");
    for (const o of boxes) if (!o.walkOnly && o.min[1] < ly + 1.2 && o.max[1] > ly + 2.2) rect(o, "rgba(205,228,250,0.88)");
    for (const o of boxes) if (o.walkOnly && o.min[1] < ly + 1.2 && o.max[1] > ly + 0.5) rect(o, "rgba(142,163,194,0.45)");
    return { img: c, minX: b.minX, minZ: b.minZ };
  }

  function sliceFor(ly: number) {
    let sl = slices.get(ly);
    if (!sl) { sl = buildSlice(ly); slices.set(ly, sl); }
    return sl;
  }

  /** Planta actual: solo cambia pisando suelo y con margen, para que no parpadee en escalones. */
  function updateLevel(p: RadarPose) {
    if (map.terrain) { level = 0; return; }
    if (plano) { level = p.y; return; }
    if (level === null || (p.onGround && Math.abs(p.y - level) > 0.75)) level = Math.round(p.y);
    const named = levels.find(([y]) => Math.abs(y - level!) < 2);
    const text = named ? named[1] : "";
    if (text !== labelText) {
      labelText = text;
      label.textContent = text;
      label.hidden = !text;
    }
  }

  function edgeChevron(x: number, y: number, lim: number, alpha: number) {
    const k = (lim - 1) / Math.hypot(x, y);
    g.save();
    g.globalAlpha = alpha;
    g.translate(x * k, y * k);
    g.rotate(Math.atan2(x, -y));
    g.beginPath();
    g.moveTo(0, -7); g.lineTo(8.5, 7); g.lineTo(0, 3); g.lineTo(-8.5, 7); g.closePath();
    g.fillStyle = DANGER; g.fill();
    g.lineWidth = 1; g.strokeStyle = OUTLINE; g.stroke();
    g.restore();
  }

  function heightMark(x: number, y: number, up: boolean) {
    g.beginPath();
    if (up) { g.moveTo(x + 12, y - 16.5); g.lineTo(x + 17.5, y - 7.5); g.lineTo(x + 6.5, y - 7.5); }
    else { g.moveTo(x + 6.5, y + 7.5); g.lineTo(x + 17.5, y + 7.5); g.lineTo(x + 12, y + 16.5); }
    g.closePath();
    g.fillStyle = "#ffffff"; g.fill();
    g.lineWidth = 1; g.strokeStyle = OUTLINE; g.stroke();
  }

  return {
    /** Te dio el jugador `by`, que disparó desde `from` (pies). */
    hit(by: number, from: [number, number, number], now: number) {
      blips.set(by, { x: from[0], y: from[1], z: from[2], t: now });
    },
    /** Te mató `killer`: queda una ✕ donde estaba hasta que vuelvas a aparecer. */
    killed(killer: number, now: number) {
      const b = blips.get(killer);
      if (!b) return;
      blips.delete(killer);
      killMark = { ...b, t: now };
    },
    setPickups(ids: number[]) { active = new Set(ids); },
    setZonas(z: ZonasMsg["z"]) { zonas = z; },
    reset() {
      blips.clear();
      killMark = null;
      active = null;
      level = null;
      wasAlive = true;
    },
    /** `companeros`: gente de tu equipo a la vista, con el color de su equipo (verde en Colaborativo). */
    draw(p: RadarPose, now: number, companeros: { x: number; y: number; z: number }[] = [], tono = GOOD) {
      if (p.alive && !wasAlive) killMark = null; // volviste a aparecer
      wasAlive = p.alive;
      if (killMark && now - killMark.t > 15000) killMark = null;
      updateLevel(p);

      if (!size || dpr !== devicePixelRatio) {
        size = canvas.clientWidth;
        dpr = devicePixelRatio || 1;
        if (!size) return; // aún oculto
        canvas.width = canvas.height = Math.round(size * dpr);
      }
      const half = size / 2, s = half / range, lim = half - 10;
      const co = Math.cos(p.yaw), si = Math.sin(p.yaw);
      // de metros a la pantalla del radar (centro = tú, arriba = hacia donde miras)
      const proj = (x: number, z: number): [number, number] => {
        const dx = x - p.x, dz = z - p.z;
        return [(dx * co - dz * si) * s, (dx * si + dz * co) * s];
      };

      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, size, size);
      g.save();
      g.beginPath();
      g.arc(half, half, half, 0, Math.PI * 2);
      g.clip();
      g.translate(half, half);

      // trazado de la planta
      const sl = plano ? { img: plano, minX: map.bounds.minX, minZ: map.bounds.minZ } : sliceFor(level ?? 0);
      g.save();
      g.rotate(p.yaw);
      g.scale(s, s);
      g.translate(-p.x, -p.z);
      g.imageSmoothingEnabled = true;
      if (!plano || plano.complete) g.drawImage(sl.img, sl.minX, sl.minZ, sl.img.width / PX, sl.img.height / PX);
      g.restore();

      // zonas: el círculo de cada una con el color de su dueño
      map.zonas?.forEach((z, i) => {
        const [x, y] = proj(z.x, z.z), dueno = zonas?.[i]?.[0] ?? z.inicio ?? -1;
        if (Math.hypot(x, y) - z.r * s > half) return;
        g.beginPath();
        g.arc(x, y, z.r * s, 0, Math.PI * 2);
        g.fillStyle = dueno < 0 ? "rgba(223,232,244,0.14)" : `${TONO[dueno]}4d`; g.fill();
        g.lineWidth = 1.5; g.strokeStyle = dueno < 0 ? "rgba(223,232,244,0.75)" : TONO[dueno]; g.stroke();
      });

      // anillo a media distancia
      g.beginPath();
      g.arc(0, 0, half / 2, 0, Math.PI * 2);
      g.setLineDash([3, 3]);
      g.lineWidth = 1;
      g.strokeStyle = "rgba(142,163,194,0.3)";
      g.stroke();
      g.setLineDash([]);

      // cono de visión (unos 62°)
      g.beginPath();
      g.moveTo(0, 0);
      g.arc(0, 0, half * 0.62, -Math.PI / 2 - 0.54, -Math.PI / 2 + 0.54);
      g.closePath();
      g.fillStyle = "rgba(60,196,255,0.17)";
      g.fill();

      // botiquines activos de esta planta (siempre derechos)
      g.globalAlpha = 0.9;
      g.fillStyle = GOOD;
      for (const k of map.pickups) {
        if (active && !active.has(k.id)) continue;
        if (!map.terrain && Math.abs(k.y - (level ?? 0)) > 2.5) continue;
        const [x, y] = proj(k.x, k.z);
        if (Math.hypot(x, y) > lim) continue;
        g.fillRect(x - 1.5, y - 5, 3, 10);
        g.fillRect(x - 5, y - 1.5, 10, 3);
      }
      g.globalAlpha = 1;

      // letra de cada zona; las que quedan lejos, en el borde
      const borde = half - 9, letras = (map.zonas ?? []).map((z, i) => {
        const [x, y] = proj(z.x, z.z), l = Math.hypot(x, y);
        return { z, i, x, y, l, lejos: l > borde, ang: Math.atan2(y, x) };
      });
      // en el borde las letras no se pisan: se separan a lo largo del círculo
      const fuera = letras.filter((o) => o.lejos).sort((a, b) => a.ang - b.ang), sep = 13 / borde;
      for (let k = 0; k < 6; k++) for (let j = 0; j < fuera.length && fuera.length > 1; j++) {
        const a = fuera[j], b = fuera[(j + 1) % fuera.length];
        let d = b.ang - a.ang; d = Math.atan2(Math.sin(d), Math.cos(d));
        if (Math.abs(d) < sep) { const m = (sep - Math.abs(d)) / 2, s2 = d < 0 ? -1 : 1; a.ang -= m * s2; b.ang += m * s2; }
      }
      letras.forEach(({ z, i, x, y, lejos, ang }) => {
        const dueno = zonas?.[i]?.[0] ?? z.inicio ?? -1;
        if (lejos) { x = Math.cos(ang) * borde; y = Math.sin(ang) * borde; }
        g.font = `800 ${lejos ? 11 : 15}px 'Saira Condensed', 'Arial Narrow', sans-serif`;
        g.textAlign = "center"; g.textBaseline = "middle";
        g.lineWidth = 3; g.lineJoin = "round"; g.strokeStyle = "rgba(4,9,20,0.9)"; g.strokeText(z.id, x, y + 0.5);
        g.fillStyle = dueno < 0 ? "#ffffff" : TONO[dueno]; g.fillText(z.id, x, y + 0.5);
        g.lineJoin = "miter";
      });

      // tu equipo; fuera del alcance, en el borde
      for (const c of companeros) {
        let [x, y] = proj(c.x, c.z);
        const lejos = Math.hypot(x, y), fuera = lejos > lim;
        if (fuera) { x *= lim / lejos; y *= lim / lejos; }
        g.beginPath();
        g.arc(x, y, fuera ? 3 : 4.25, 0, Math.PI * 2);
        g.fillStyle = tono; g.fill();
        g.lineWidth = 1.5; g.strokeStyle = map.zonas ? "#ffffff" : OUTLINE; g.stroke();
        const dy = c.y - p.y;
        if (!fuera && Math.abs(dy) > HEIGHT_MARK) heightMark(x, y, dy > 0);
      }

      // quien te dio: punto rojo donde estaba al disparar (con un pulso el primer segundo)
      for (const [id, b] of blips) {
        const age = Math.max(0, now - b.t) / 1000; // la hora del fotograma puede ser un poco anterior al aviso
        if (age * 1000 > BLIP_MS) { blips.delete(id); continue; }
        const alpha = Math.max(0.25, 1 - age * 0.25);
        const [x, y] = proj(b.x, b.z);
        if (Math.hypot(x, y) > lim) { edgeChevron(x, y, lim, alpha); continue; }
        g.globalAlpha = alpha;
        if (age < 1) {
          g.beginPath();
          g.arc(x, y, 6 + age * 9, 0, Math.PI * 2);
          g.lineWidth = 2;
          g.strokeStyle = `rgba(255,64,88,${(1 - age).toFixed(3)})`;
          g.stroke();
        }
        g.save();
        g.shadowColor = "rgba(255,64,88,0.8)";
        g.shadowBlur = 8;
        g.beginPath();
        g.arc(x, y, 4.25, 0, Math.PI * 2);
        g.fillStyle = DANGER;
        g.fill();
        g.restore();
        g.lineWidth = 1.5;
        g.strokeStyle = "rgba(255,230,235,0.9)";
        g.stroke();
        const dy = b.y - p.y;
        if (Math.abs(dy) > HEIGHT_MARK) heightMark(x, y, dy > 0);
        g.globalAlpha = 1;
      }

      // quien te mató
      if (killMark) {
        const [x, y] = proj(killMark.x, killMark.z);
        if (Math.hypot(x, y) > lim) edgeChevron(x, y, lim, 1);
        else {
          g.lineCap = "round";
          for (const [w, c] of [[5, OUTLINE], [2.6, DANGER]] as const) {
            g.beginPath();
            g.moveTo(x - 5, y - 5); g.lineTo(x + 5, y + 5);
            g.moveTo(x + 5, y - 5); g.lineTo(x - 5, y + 5);
            g.lineWidth = w; g.strokeStyle = c; g.stroke();
          }
          g.lineCap = "butt";
        }
      }

      // tú
      g.beginPath();
      g.moveTo(0, -9); g.lineTo(8, 9); g.lineTo(0, 4.5); g.lineTo(-8, 9); g.closePath();
      g.fillStyle = ACCENT; g.fill();
      g.lineJoin = "round"; g.lineWidth = 1.2; g.strokeStyle = ON_ACCENT; g.stroke();
      g.lineJoin = "miter";

      if (map.zonas) { g.restore(); return; } // aquí orientan las letras de las zonas
      // norte
      g.font = "700 12px 'Saira Condensed', 'Arial Narrow', sans-serif";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillStyle = MUTED;
      g.fillText("N", si * (half - 11), -co * (half - 11));
      g.restore();
    },
  };
}
