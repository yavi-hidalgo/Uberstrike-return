// @ts-nocheck
// Escena de «Tres Islas»: el dibujo de la propuesta aprobada, pasado de three r128 a r181 casi tal cual.
// Todo lo que choca (relieve, cajas, trampolines) sale de shared/src/islas.ts: aquí solo se dibuja.
//
// Cambios respecto a la propuesta:
//  - colores: en r181 el hex ya es sRGB → lineal (lin() ya no convierte) y las texturas sRGB las
//    decodifica la tarjeta gráfica (sin pow(2.2) en los sombreadores);
//  - el final del sombreador estándar es <opaque_fragment> y el de color <colorspace_fragment>;
//  - las luces son físicas: la intensidad del sol y del cielo se multiplica por π para verse igual;
//  - sin cámara, interfaz ni posproceso propios: los pone el juego.
//
// Recursos: texturas fotográficas de Poly Haven (CC0), palmeras de Sketchfab (CC BY 4.0, ver créditos),
// helecho y roca de Poly Haven (CC0).
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import {
  WS, HX, HZ, clamp, lerp, smooth, sstep, mirror, hash2, vn, fbm, sn, ISLES, MESAS, RAMPS, TUN, WELLS, WELL, outD, outDrop, Hraw,
  GX, GZ, Hs, Ds, PARTS, TW, PLINTH, TB, BAL, GAL, HOUSE, TEMPLE, COLS, BRIDGES, PIER, POSTS, SHIP, hullHalf, BREACH, HATCH, DHOLE,
  DK0, STEPS_Q, STEPS_P, STEPS_F, MASTS, WHEEL, CAPSTAN, CANNONS, ARCH, PADS_V, SPAWN_LIST, PALMS,
} from "../../shared/src/islas";

export interface IslasAssets {
  tex: Record<string, THREE.Texture>;
  palms_a?: THREE.Object3D; palm_b?: THREE.Object3D; boulder?: THREE.Object3D; fern?: THREE.Object3D;
}

/** Carga las texturas fotográficas y los modelos (palmeras, helecho, roca). Lo que falle se dibuja con texturas generadas. */
export async function loadIslasAssets(base: string): Promise<IslasAssets> {
  const A = { tex: {} };
  const jobs = [];
  const tl = new THREE.TextureLoader();
  const tex = (file, srgb) => jobs.push(tl.loadAsync(base + file).then((t) => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    A.tex[file.replace(/\.\w+$/, "")] = t;
  }).catch((e) => console.warn("Tres Islas: falta", file, e)));
  for (const k of ["sand", "wsand", "grass", "forest", "path", "rock", "deck", "hull", "stone", "plaster", "roof"]) { tex(k + "_d.jpg", true); tex(k + "_n.jpg", false); }
  tex("sky_bg.jpg", true); tex("water_n.jpg", false);
  const gl = new GLTFLoader();
  for (const k of ["palms_a", "palm_b", "boulder", "fern"]) jobs.push(gl.loadAsync(base + k + ".glb").then((g) => { A[k] = g.scene; }).catch((e) => console.warn("Tres Islas: falta", k, e)));
  await Promise.all(jobs);
  return A;
}

export interface IslasVisuals {
  group: THREE.Group;
  /** Sol, cielo y exposición del día (los aplica el juego a sus propias luces). */
  light: { dir: THREE.Vector3; color: THREE.Color; intensity: number; hemiSky: THREE.Color; hemiGround: THREE.Color; hemiIntensity: number; exposure: number; env: THREE.Texture };
  /** Anima el agua, los peces y los trampolines; cambia la niebla y el color al meter la cámara bajo el agua. */
  update(time: number, dt: number, camera: THREE.Camera): void;
  /** Destello del trampolín `i` (al lanzar a alguien). */
  pulse(i: number): void;
  /** La cámara está bajo el agua. */
  readonly under: boolean;
}

export function buildIslas(renderer: THREE.WebGLRenderer, scene: THREE.Scene, quality: "low" | "medium" | "high", A: IslasAssets): IslasVisuals {
  const small = quality !== "high";
  const lin = (hex) => new THREE.Color(hex);
  const aniso = renderer.capabilities.getMaxAnisotropy();
  const TAU = Math.PI * 2;

  // ---- texturas generadas (ruido que se repite sin costuras, y dibujo en canvas) ----
  function fbmTex(N, seed, oct) {
    const out = new Float32Array(N * N); let amp = 1, tot = 0, s = seed;
    for (const P of oct) {
      const g = new Float32Array(P * P);
      for (let i = 0; i < g.length; i++) { s = s * 16807 % 2147483647; g[i] = s / 2147483647; }
      const c = N / P;
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        const fx = x / c, fy = y / c, ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
        const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty), i0 = ix % P, i1 = (ix + 1) % P, j0 = iy % P, j1 = (iy + 1) % P;
        out[y * N + x] += amp * ((g[j0 * P + i0] * (1 - sx) + g[j0 * P + i1] * sx) * (1 - sy) + (g[j1 * P + i0] * (1 - sx) + g[j1 * P + i1] * sx) * sy);
      }
      tot += amp; amp *= 0.55;
    }
    for (let i = 0; i < out.length; i++) out[i] /= tot;
    return out;
  }
  const toTex = (c, srgb = true, wrap = true) => { const t = new THREE.CanvasTexture(c); if (wrap) t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = aniso; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; };
  function pixTex(N, fill, srgb = true, M2 = N) {
    const c = document.createElement("canvas"); c.width = N; c.height = M2;
    const g = c.getContext("2d"), img = g.createImageData(N, M2);
    for (let y = 0; y < M2; y++) for (let x = 0; x < N; x++) { const [r, gg, b, a = 255] = fill(x, y); const i = (y * N + x) * 4; img.data[i] = r; img.data[i + 1] = gg; img.data[i + 2] = b; img.data[i + 3] = a; }
    g.putImageData(img, 0, 0);
    return toTex(c, srgb);
  }
  function drawTex(W, H, draw, srgb = true, wrap = true) { const c = document.createElement("canvas"); c.width = W; c.height = H; draw(c.getContext("2d"), W, H); return toTex(c, srgb, wrap); }
  const mix = (a, b, f) => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
  let ns = 11; const nr = () => (ns = ns * 16807 % 2147483647) / 2147483647;
  const N = 512, nA = fbmTex(N, 7, [4, 8, 16, 32, 64, 128]), nB = fbmTex(N, 99, [8, 16, 32, 64, 128, 256]), nC = fbmTex(N, 41, [4, 8, 16, 32]);
  const at = (arr, x, y) => arr[((y + N) % N) * N + ((x + N) % N)];
  const sandTex = pixTex(N, (x, y) => {
    const f = at(nA, x, y) * 0.55 + at(nB, x, y) * 0.45, rip = 1 + 0.035 * Math.sin((x / N) * TAU * 14 + at(nC, x, y) * 9);
    let c = mix([200, 178, 136], [242, 226, 190], f); const r = (nr() - 0.5) * 24, sp = nr();
    if (sp < 0.01) c = c.map((v) => v * 0.68); else if (sp < 0.03) c = c.map((v) => v + 22);
    return [(c[0] + r) * rip, (c[1] + r) * rip, (c[2] + r * 0.8) * rip];
  });
  const grassTex = drawTex(N, N, (g) => {
    const img = g.createImageData(N, N);
    for (let i = 0; i < N * N; i++) { const f = nA[i] * 0.7 + nB[i] * 0.3, c = mix([46, 66, 26], [94, 118, 46], f); img.data.set([c[0], c[1], c[2], 255], i * 4); }
    g.putImageData(img, 0, 0);
    for (let i = 0; i < 16000; i++) {
      const x = nr() * N, y = nr() * N, len = 4 + nr() * 10, a = -Math.PI / 2 + (nr() - 0.5) * 1.6, f = nA[(y | 0) * N + (x | 0)];
      const dry = nB[(y | 0) * N + (x | 0)] > 0.62 && nr() < 0.6;
      g.strokeStyle = dry ? `hsl(${50 + nr() * 12},${38 + nr() * 18}%,${40 + nr() * 16}%)` : `hsl(${78 + nr() * 30},${38 + nr() * 28}%,${18 + f * 24 + nr() * 14}%)`;
      g.lineWidth = 0.8 + nr() * 1.3;
      for (const ox of [0, x > N - 16 ? -N : x < 16 ? N : 0]) for (const oy of [0, y > N - 16 ? -N : y < 16 ? N : 0]) { g.beginPath(); g.moveTo(x + ox, y + oy); g.lineTo(x + ox + Math.cos(a) * len, y + oy + Math.sin(a) * len); g.stroke(); }
    }
  });
  const rockTex = pixTex(N, (x, y) => {
    const f = at(nA, x, y), w = at(nC, x, y), strata = 0.5 + 0.5 * Math.sin(y * 0.055 + w * 9 + f * 3);
    let c = mix([88, 82, 74], [176, 166, 150], Math.min(1, Math.max(0, 0.15 + f * 0.6 + strata * 0.35 - 0.1)));
    const cr = Math.abs(at(nB, x, y) - 0.5); if (cr < 0.012) c = c.map((v) => v * (0.78 + cr * 18));
    if (at(nB, x + 77, y + 31) > 0.66 && nr() < 0.55) c = mix(c, [162, 164, 120], 0.45);
    const r = (nr() - 0.5) * 16; return [c[0] + r, c[1] + r, c[2] + r];
  });
  const dirtTex = drawTex(N, N, (g) => {
    const img = g.createImageData(N, N);
    for (let i = 0; i < N * N; i++) { const f = nA[i] * 0.6 + nB[i] * 0.4, c = mix([104, 80, 54], [166, 132, 92], f), r = (nr() - 0.5) * 18; img.data.set([c[0] + r, c[1] + r, c[2] + r, 255], i * 4); }
    g.putImageData(img, 0, 0);
    for (let i = 0; i < 900; i++) { const x = nr() * N, y = nr() * N, r = 1 + nr() * 4, v = 90 + nr() * 90; g.fillStyle = `rgb(${v},${v * 0.92},${v * 0.82})`; g.beginPath(); g.ellipse(x, y, r, r * (0.6 + nr() * 0.4), nr() * 3, 0, TAU); g.fill(); g.fillStyle = "rgba(255,255,255,.18)"; g.beginPath(); g.ellipse(x - r * 0.3, y - r * 0.3, r * 0.4, r * 0.3, 0, 0, TAU); g.fill(); }
  });
  const macroTex = pixTex(256, (x, y) => { const v = fbmTex.cache ? 0 : 0; const f = at(nC, x * 2, y * 2); return [f * 255, f * 255, f * 255]; }, false);
  function planks(W, H, rows, tone, seed, weather) {
    let s = seed; const r = () => (s = s * 16807 % 2147483647) / 2147483647;
    return drawTex(W, H, (g) => {
      const rh = H / rows, img = g.createImageData(W, H);
      const joints = Array.from({ length: rows }, () => [r() * W, r() * W]), tones = Array.from({ length: rows * 3 }, () => 0.75 + r() * 0.4);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const row = Math.floor(y / rh), e = Math.min(y % rh, rh - 1 - (y % rh)), seg = (x > joints[row][0]) + (x > joints[row][1]);
        const t = tones[row * 3 + seg], gr = 0.5 + 0.5 * Math.sin(x * 0.07 + at(nA, x, y) * 14 + row * 5), wv = at(nB, x, y);
        let c = mix(tone[0], tone[1], gr * 0.55 + 0.2).map((v) => v * t);
        c = mix(c, [128, 124, 116], weather * Math.max(0, wv - 0.3));
        const jx = Math.min(Math.abs(x - joints[row][0]), Math.abs(x - joints[row][1]));
        if (e < 1.5 || jx < 1.2) c = c.map((v) => v * 0.42);
        else if ((jx > 4 && jx < 7) && (Math.abs(e - rh * 0.25) < 1.6 || Math.abs(e - rh * 0.75) < 1.6) && e > 3) c = c.map((v) => v * 0.55);
        const rr2 = (r() - 0.5) * 12; const i = (y * W + x) * 4; img.data[i] = c[0] + rr2; img.data[i + 1] = c[1] + rr2; img.data[i + 2] = c[2] + rr2; img.data[i + 3] = 255;
      }
      g.putImageData(img, 0, 0);
    });
  }
  const plankTex = planks(N, N, 8, [[96, 70, 46], [150, 112, 74]], 5, 0.7);
  const hullTex = planks(N, N, 14, [[84, 62, 42], [132, 98, 66]], 9, 0.9);
  const stoneTex = (() => {
    let s = 3; const r = () => (s = s * 16807 % 2147483647) / 2147483647;
    return drawTex(N, N, (g) => {
      const img = g.createImageData(N, N), rows = 6, rh = N / rows, blocks = [];
      for (let k = 0; k < rows; k++) { let x = r() * 40; const row = []; while (x < N + 40) { const w = 50 + r() * 70; row.push([x, w, 0.72 + r() * 0.35, r()]); x += w; } blocks.push(row); }
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        const k = Math.floor(y / rh), ey = Math.min(y % rh, rh - 1 - (y % rh));
        let bx = 0, ex = 99, tone = 1, hue = 0;
        for (const [x0, w, t, h] of blocks[k]) { const xx = ((x - x0) % N + N) % N; if (xx < w) { ex = Math.min(xx, w - xx); tone = t; hue = h; break; } }
        const f = at(nA, x, y), e = Math.min(ex, ey);
        let c = mix([150, 140, 122], [214, 204, 184], f * 0.7 + 0.15).map((v) => v * tone);
        c = mix(c, [180, 160, 130], hue * 0.25);
        if (e < 3) c = [92, 86, 76].map((v) => v * (0.8 + f * 0.4)); else if (e < 6) c = c.map((v) => v * (0.82 + e * 0.03));
        if (at(nB, x, y) > 0.7) c = c.map((v) => v * 0.8);
        const rr2 = (r() - 0.5) * 12, i = (y * N + x) * 4; img.data[i] = c[0] + rr2; img.data[i + 1] = c[1] + rr2; img.data[i + 2] = c[2] + rr2; img.data[i + 3] = 255;
      }
      g.putImageData(img, 0, 0);
    });
  })();
  const plasterTex = pixTex(256, (x, y) => { const st = at(nC, x * 2, 0) * 0.6 + at(nA, x * 2, y) * 0.4, v = 238 - 34 * Math.max(0, st - 0.45) * 2 - (nr() - 0.5) * 10 - (y > 200 ? (y - 200) * 0.5 : 0); return [v, v * 0.985, v * 0.955]; });
  const stripeTex = drawTex(64, 512, (g, W, H) => {
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x += 4) { const red = (y > 120 && y < 200) || (y > 300 && y < 380); const st = at(nC, x * 8, y), v = 0.86 + 0.14 * at(nA, x * 8, y) - Math.max(0, st - 0.5) * 0.4; g.fillStyle = red ? `rgb(${178 * v},${40 * v},${34 * v})` : `rgb(${240 * v},${236 * v},${226 * v})`; g.fillRect(x, y, 4, 1); }
  });
  const tileTex = drawTex(256, 256, (g, W, H) => {
    g.fillStyle = "#5a2a1a"; g.fillRect(0, 0, W, H);
    for (let row = 0; row < 8; row++) for (let i = -1; i < 9; i++) {
      const x = i * 32 + (row % 2) * 16, y = row * 32, t = 0.8 + nr() * 0.35;
      const gr = g.createLinearGradient(x, 0, x + 32, 0); gr.addColorStop(0, `rgb(${120 * t},${50 * t},${30 * t})`); gr.addColorStop(0.5, `rgb(${190 * t},${92 * t},${58 * t})`); gr.addColorStop(1, `rgb(${110 * t},${46 * t},${28 * t})`);
      g.fillStyle = gr; g.beginPath(); g.moveTo(x + 1, y); g.lineTo(x + 31, y); g.lineTo(x + 31, y + 30); g.quadraticCurveTo(x + 16, y + 36, x + 1, y + 30); g.fill();
    }
  });
  const slateTex = drawTex(256, 256, (g, W, H) => {
    g.fillStyle = "#26292c"; g.fillRect(0, 0, W, H);
    for (let row = 0; row < 10; row++) for (let i = -1; i < 9; i++) { const x = i * 32 + (row % 2) * 16, y = row * 25.6, v = 52 + nr() * 30; g.fillStyle = `rgb(${v},${v + 3},${v + 8})`; g.fillRect(x + 1, y + 1, 30, 24); }
  });
  const barkTex = drawTex(128, 256, (g, W, H) => {
    g.fillStyle = "#6e5a44"; g.fillRect(0, 0, W, H);
    for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) { const v = at(nA, x * 4, y * 2); g.fillStyle = `rgba(${40 + v * 120},${32 + v * 96},${24 + v * 70},.5)`; g.fillRect(x, y, 2, 2); }
    for (let k = 0; k < 16; k++) { const y = k * 16 + 8; g.strokeStyle = "rgba(38,28,18,.75)"; g.lineWidth = 3; g.beginPath(); for (let x = 0; x <= W; x += 8) g.lineTo(x, y + Math.sin(x * 0.1 + k) * 2); g.stroke(); g.strokeStyle = "rgba(190,170,140,.25)"; g.lineWidth = 2; g.beginPath(); for (let x = 0; x <= W; x += 8) g.lineTo(x, y + 4 + Math.sin(x * 0.1 + k) * 2); g.stroke(); }
    for (let i = 0; i < 160; i++) { g.strokeStyle = "rgba(60,46,32,.5)"; g.lineWidth = 1; const x = nr() * W, y = nr() * H; g.beginPath(); g.moveTo(x, y); g.lineTo(x + (nr() - 0.5) * 3, y + 6 + nr() * 6); g.stroke(); }
  });
  const frondTex = drawTex(512, 128, (g) => {
    g.lineCap = "round";
    for (let i = 0; i < 74; i++) {
      const x = 10 + i * 6.7, u = x / 512, len = 58 * Math.pow(Math.sin(Math.min(1, u * 1.08) * Math.PI), 0.55) + 4;
      for (const s of [-1, 1]) {
        const hue = 80 + nr() * 26, light = 24 + nr() * 14 + u * 6;
        const gr = g.createLinearGradient(x, 64, x + len * 0.5, 64 + s * len); gr.addColorStop(0, `hsl(${hue},48%,${light}%)`); gr.addColorStop(0.85, `hsl(${hue - 6},50%,${light + 8}%)`); gr.addColorStop(1, `hsl(${hue - 30},48%,${light + 18}%)`);
        g.strokeStyle = gr; g.lineWidth = 3.6 - u * 1.4; g.beginPath(); g.moveTo(x, 64); g.quadraticCurveTo(x + len * 0.15, 64 + s * len * 0.55, x + len * 0.5, 64 + s * len); g.stroke();
      }
    }
    g.strokeStyle = "#7b8a3c"; g.lineWidth = 4; g.beginPath(); g.moveTo(0, 64); g.lineTo(512, 64); g.stroke();
  }, true, false);
  const deadTex = drawTex(256, 64, (g) => { g.lineCap = "round"; for (let i = 0; i < 36; i++) { const x = 6 + i * 6.8, len = 26 * Math.sin(Math.min(1, x / 240) * Math.PI) ** 0.6 + 3; for (const s of [-1, 1]) { g.strokeStyle = `hsl(${30 + nr() * 10},${30 + nr() * 15}%,${28 + nr() * 14}%)`; g.lineWidth = 2.6; g.beginPath(); g.moveTo(x, 32); g.lineTo(x + 6, 32 + s * len); g.stroke(); } } g.strokeStyle = "#6a5236"; g.lineWidth = 3; g.beginPath(); g.moveTo(0, 32); g.lineTo(256, 32); g.stroke(); }, true, false);
  const leafTex = drawTex(256, 256, (g) => {
    for (let i = 0; i < 70; i++) {
      const x = 20 + nr() * 216, y = 20 + nr() * 216, a = nr() * TAU, L = 16 + nr() * 18, hue = 90 + nr() * 30, li = 18 + nr() * 18;
      g.save(); g.translate(x, y); g.rotate(a); g.fillStyle = `hsl(${hue},45%,${li}%)`; g.beginPath(); g.ellipse(0, 0, L, L * 0.42, 0, 0, TAU); g.fill();
      g.strokeStyle = `hsla(${hue},40%,${li + 14}%,.8)`; g.lineWidth = 1.2; g.beginPath(); g.moveTo(-L, 0); g.lineTo(L, 0); g.stroke(); g.restore();
    }
  }, true, false);
  const bladeTex = drawTex(128, 128, (g) => {
    for (let i = 0; i < 26; i++) {
      const x = 8 + nr() * 112, h = 70 + nr() * 56, bend = (nr() - 0.5) * 40, hue = 70 + nr() * 30, w = 3 + nr() * 3;
      const gr = g.createLinearGradient(0, 128, 0, 128 - h); gr.addColorStop(0, `hsl(${hue},45%,16%)`); gr.addColorStop(1, `hsl(${hue - 12},48%,${38 + nr() * 14}%)`);
      g.fillStyle = gr; g.beginPath(); g.moveTo(x - w, 128); g.quadraticCurveTo(x + bend * 0.4, 128 - h * 0.6, x + bend, 128 - h); g.quadraticCurveTo(x + bend * 0.4 + 1, 128 - h * 0.6, x + w, 128); g.fill();
    }
  }, true, false);
  const sailTex = pixTex(256, (x, y) => { const f = at(nA, x * 2, y * 2), h = at(nB, x * 2 + 50, y * 2), v = 214 - f * 50; const hole = h > 0.66 || (y > 220 && h > 0.5); return [v, v * 0.95, v * 0.84, hole ? 0 : 255]; });
  const fanTex = drawTex(256, 256, (g) => {
    g.lineCap = "round";
    const br = (x, y, a, len, w, d) => { if (d > 7 || len < 4) return; const x2 = x + Math.cos(a) * len, y2 = y + Math.sin(a) * len; g.strokeStyle = "#fff"; g.lineWidth = w; g.beginPath(); g.moveTo(x, y); g.lineTo(x2, y2); g.stroke(); br(x2, y2, a - 0.35 - nr() * 0.3, len * 0.8, w * 0.75, d + 1); br(x2, y2, a + 0.35 + nr() * 0.3, len * 0.8, w * 0.75, d + 1); };
    br(128, 256, -Math.PI / 2, 52, 7, 0);
    g.strokeStyle = "rgba(255,255,255,.75)"; g.lineWidth = 1;
    for (let i = 0; i < 380; i++) { const x = nr() * 256, y = nr() * 256, d = Math.hypot(x - 128, y - 256); if (d > 230 || y > 245) continue; g.beginPath(); g.moveTo(x, y); g.lineTo(x + (nr() - 0.5) * 12, y + (nr() - 0.5) * 12); g.stroke(); }
  }, false, false);
  const brainTex = pixTex(256, (x, y) => { const w = at(nA, x * 2, y * 2) * 22 + at(nC, x * 2, y * 2) * 8, v = Math.abs(Math.sin(w)), c = mix([90, 80, 50], [214, 196, 140], Math.pow(v, 0.6)); return c; });
  const tunnelTex = pixTex(256, (x, y) => { const f = at(nA, x * 2, y * 2), c = mix([60, 70, 72], [150, 158, 150], f); const r = (nr() - 0.5) * 16; return [c[0] + r, c[1] + r, c[2] + r]; });
  // olas: suma de senos con frecuencias enteras (se repite sin costuras) → mapa de normales
  const waveH = (x, y) => { const u = x / 256 * TAU, v = y / 256 * TAU; return Math.sin(u * 6 + v * 4) * 0.35 + Math.sin(u * 9 - v * 7 + 1.3) * 0.3 + Math.sin(-u * 13 + v * 11 + 0.4) * 0.2 + Math.sin(u * 21 + v * 17 + 2.1) * 0.1 + Math.sin(u * 3 - v * 10 + 0.7) * 0.22 + Math.sin(-u * 11 - v * 5 + 2.6) * 0.18 + Math.sin(u * 17 - v * 23 + 1.1) * 0.08 + Math.sin(u * 27 + v * 8 + 4.2) * 0.06; };
  const waveTex = pixTex(256, (x, y) => {
    const dx = waveH((x + 1) % 256, y) - waveH((x + 255) % 256, y), dy = waveH(x, (y + 1) % 256) - waveH(x, (y + 255) % 256);
    const nx = -dx * 2.2, ny = -dy * 2.2, l = Math.hypot(nx, ny, 1);
    return [128 + 127 * nx / l, 128 + 127 * ny / l, 128 + 127 / l];
  }, false);
  const surfTex = pixTex(256, (x, y) => { const h = waveH(x, y), v = 150 + 105 * Math.pow(Math.max(0, 1 - Math.abs(h) * 1.6), 3); return [v, v, v]; }, false);
  const foamTex = pixTex(256, (x, y) => { const f = at(nB, x * 2, y * 2) * 0.6 + at(nA, x * 2, y * 2) * 0.4, v = Math.max(0, Math.min(1, (f - 0.36) * 3.2)); return [255, 255, 255, v * 255]; }, false);
  const netTex = pixTex(64, (x, y) => { const on = x % 32 < 2 || y % 32 < 2; return [220, 214, 190, on ? 255 : 0]; });
  const gradTex = drawTex(4, 128, (g) => { const gr = g.createLinearGradient(0, 0, 0, 128); gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(1, "rgba(255,255,255,0)"); g.fillStyle = gr; g.fillRect(0, 0, 4, 128); }, false, false);
  const rep = (t, s, s2 = s) => { const q = t.clone(); q.needsUpdate = true; q.repeat.set(s, s2); return q; };
  const RT = (k, fb) => { const t = A.tex[k]; if (!t) return fb || null; t.anisotropy = aniso; return t; };
  const REAL = !!A.tex.sand_d;
  // tiras horizontales: tablas que corren a lo largo (la foto viene con las tablas verticales)
  const turn = (t) => { if (!t) return t; const q = t.clone(); q.needsUpdate = true; q.center.set(0.5, 0.5); q.rotation = Math.PI / 2; return q; };

  // ---- materiales: bajo el agua se tiñen de azul y reciben reflejos de luz (cáusticas); la piedra junta musgo arriba ----
  const CAU = { t: { value: 0 }, k: { value: new THREE.Color(1, 1, 1) } };
  const GLN = "float hsh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }\nfloat vnz(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hsh(i), hsh(i + vec2(1.0, 0.0)), f.x), mix(hsh(i + vec2(0.0, 1.0)), hsh(i + vec2(1.0, 1.0)), f.x), f.y); }\n";
  const CAUF = "float cau(vec2 p){ p *= 0.42; float t = uT * 0.6; vec2 a = mat2(0.8, -0.6, 0.6, 0.8) * p, b = mat2(0.36, 0.93, -0.93, 0.36) * p; float v = sin(a.x * 2.0 + sin(a.y * 1.7 + t) * 1.3 + t) + sin(b.x * 2.3 + sin(b.y * 1.3 - t * 0.8) * 1.5 - t * 0.7) + sin((p.x - p.y) * 1.6 + sin(p.x * 1.1 + p.y * 0.4 + t) * 1.2); return pow(clamp(1.0 - abs(v) * 0.55, 0.0, 1.0), 6.0); }\n";
  const f1 = (v) => v.toFixed(2);
  const UWF = `float dpt = ${f1(WS)} - vW.y;
if (dpt > 0.0) {
  vec2 sq = vW.xz * (vW.x < 0.0 ? 1.0 : -1.0);
  float inT = step(abs(vW.x), ${f1(TUN.x + 0.05)}) * step(abs(vW.z), ${f1(TUN.z)}) * step(vW.y, ${f1(TUN.h + 0.05)});
  float inS = step(abs(sq.x - (${f1(SHIP.x)})), ${f1(SHIP.L2 - 0.4)}) * step(abs(sq.y - ${f1(SHIP.z)}), ${f1(SHIP.B - 0.9)}) * step(vW.y, ${f1(SHIP.deck - 0.3)}) * step(0.3, vW.y);
  outgoingLight += diffuseColor.rgb * uCau * cau(vW.xz) * smoothstep(0.0, 0.5, dpt) * (1.0 - 0.92 * max(inT, inS));
  outgoingLight += diffuseColor.rgb * vec3(0.05, 0.09, 0.1) * smoothstep(0.0, 1.5, dpt);
  outgoingLight *= mix(vec3(1.0), vec3(0.3, 0.6, 0.72), smoothstep(0.0, 5.5, dpt));
}
#include <opaque_fragment>`;
  function caustify(mat, opt = {}) {
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uT = CAU.t; sh.uniforms.uCau = CAU.k;
      if (opt.pre) opt.pre(sh);
      sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vW; varying vec3 vNW;")
        .replace("#include <fog_vertex>", "#include <fog_vertex>\nvec4 wpC = vec4(transformed, 1.0); vec3 wnC = objectNormal;\n#ifdef USE_INSTANCING\nwpC = instanceMatrix * wpC; wnC = mat3(instanceMatrix) * wnC;\n#endif\nvW = (modelMatrix * wpC).xyz; vNW = normalize(mat3(modelMatrix) * wnC);");
      let fs = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vW; varying vec3 vNW; uniform float uT; uniform vec3 uCau;\n" + GLN + CAUF);
      if (opt.moss) fs = fs.replace("#include <map_fragment>", `#include <map_fragment>
{ float mo = smoothstep(0.45, 0.9, vNW.y) * smoothstep(0.42, 0.72, vnz(vW.xz * 0.9 + vW.y * 0.4) * 0.7 + vnz(vW.xz * 3.1) * 0.3);
  float dk = 1.0 - 0.35 * smoothstep(0.55, 0.8, vnz(vW.xy * 0.7 + vW.zy * 0.5));
  diffuseColor.rgb = mix(diffuseColor.rgb * dk, vec3(0.2, 0.27, 0.1) * (0.7 + 0.5 * vnz(vW.xz * 6.0)), mo * ${f1(opt.moss)}); }`);
      sh.fragmentShader = fs.replace("#include <opaque_fragment>", UWF);
      if (opt.post) opt.post(sh);
    };
    mat.customProgramCacheKey = () => "cau:" + (opt.key || "") + (opt.moss ? "m" + opt.moss : "");
    return mat;
  }
  const S = (o, opt) => caustify(new THREE.MeshStandardMaterial(o), opt);
  // triplanar (sin UV): color y relieve tomados de la foto en los tres ejes del mundo
  const TRI_N = `vec3 triN(sampler2D tn, float sc, vec3 Ng, vec3 bw) {
  vec3 tX = texture2D(tn, vW.zy * sc).xyz * 2.0 - 1.0, tY = texture2D(tn, vW.xz * sc).xyz * 2.0 - 1.0, tZ = texture2D(tn, vW.xy * sc).xyz * 2.0 - 1.0;
  tX = vec3(tX.xy + Ng.zy, abs(tX.z) * Ng.x); tY = vec3(tY.xy + Ng.xz, abs(tY.z) * Ng.y); tZ = vec3(tZ.xy + Ng.xy, abs(tZ.z) * Ng.z);
  return normalize(tX.zyx * bw.x + tY.xzy * bw.y + tZ.xyz * bw.z); }
vec3 triC(sampler2D tc, float sc, vec3 bw) { return texture2D(tc, vW.zy * sc).rgb * bw.x + texture2D(tc, vW.xz * sc).rgb * bw.y + texture2D(tc, vW.xy * sc).rgb * bw.z; }`;
  const triPre = (tc, tn, sc) => (sh) => {
    Object.assign(sh.uniforms, { tTC: { value: tc }, tTN: { value: tn }, uTS: { value: sc } });
  };
  const triPost = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace("uniform float uT; uniform vec3 uCau;", "uniform float uT; uniform vec3 uCau; uniform sampler2D tTC, tTN; uniform float uTS;\n" + TRI_N)
      .replace("#include <map_fragment>", "vec3 Ngw = normalize(vNW) * (gl_FrontFacing ? 1.0 : -1.0); vec3 tbw = pow(abs(Ngw), vec3(4.0)); tbw /= tbw.x + tbw.y + tbw.z;\ndiffuseColor.rgb *= triC(tTC, uTS, tbw) * 1.15;")
      .replace("#include <normal_fragment_maps>", "normal = normalize((viewMatrix * vec4(triN(tTN, uTS, Ngw, tbw), 0.0)).xyz);");
  };
  const tri3 = (m) => m;
  const M = {
    stone: S({ map: RT("stone_d", stoneTex), normalMap: RT("stone_n"), color: lin(REAL ? 0xf2ede4 : 0xe2d8c4), roughness: 0.9 }, { moss: 0.55 }),
    ruin: S({ map: RT("stone_d", stoneTex), normalMap: RT("stone_n"), color: lin(REAL ? 0xf6eee0 : 0xe8dcc0), roughness: 0.92 }, { moss: 0.8 }),
    plaster: S({ map: RT("plaster_d", plasterTex), normalMap: RT("plaster_n"), color: lin(REAL ? 0xf4efe6 : 0xffffff), roughness: 0.92 }, { moss: 0.25 }),
    plank: S({ map: RT("deck_d", plankTex), normalMap: RT("deck_n"), roughness: 0.86 }),
    wood: S({ map: RT("deck_d", plankTex), normalMap: RT("deck_n"), color: lin(REAL ? 0xe6dccb : 0xc8b8a4), roughness: 0.86 }),
    darkWood: S({ map: RT("deck_d", plankTex), normalMap: RT("deck_n"), color: lin(REAL ? 0x8a7866 : 0x6a5848), roughness: 0.88 }),
    hull: S({ map: REAL ? turn(RT("hull_d")) : hullTex, normalMap: REAL ? turn(RT("hull_n")) : null, vertexColors: true, roughness: 0.84, side: THREE.DoubleSide }),
    rope: S({ color: lin(REAL ? 0x5a4630 : 0x7a6446), roughness: 1, envMapIntensity: 0.5 }),
    iron: S({ color: lin(0x34363a), metalness: 0.55, roughness: 0.5 }),
    rust: S({ color: lin(0x5a4636), metalness: 0.3, roughness: 0.8 }),
    rock: REAL ? tri3(S({ color: lin(0xd8d2c8), roughness: 0.93 }, { moss: 0.2, key: "tri", pre: triPre(RT("rock_d"), RT("rock_n"), 0.16), post: triPost })) : S({ map: rockTex, color: lin(0xcac2b6), roughness: 0.93 }, { moss: 0.35 }),
    cave: REAL ? tri3(S({ color: lin(0x9aa29e), roughness: 0.95, side: THREE.DoubleSide }, { key: "tri", pre: triPre(RT("rock_d"), RT("rock_n"), 0.3), post: triPost })) : S({ map: tunnelTex, color: lin(0xb8c0bc), roughness: 0.95, side: THREE.DoubleSide }),
    tile: S({ map: RT("roof_d", tileTex), normalMap: RT("roof_n"), roughness: 0.75 }), slate: S({ map: slateTex, roughness: 0.55 }),
    bark: S({ map: barkTex, roughness: 0.95 }),
    frond: S({ map: frondTex, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.72 }),
    dead: S({ map: deadTex, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.9 }),
    leaf: S({ map: leafTex, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.75 }),
    blade: S({ map: bladeTex, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.85 }),
    white: S({ map: RT("plaster_d", plasterTex), normalMap: RT("plaster_n"), color: lin(0xfbf8f2), roughness: 0.6 }),
    redPaint: S({ color: lin(0xa82a22), roughness: 0.5, metalness: 0.2 }),
    patina: S({ color: lin(0x5c9a86), roughness: 0.55, metalness: 0.35 }),
    glass: new THREE.MeshStandardMaterial({ color: lin(0xcfe8ee), roughness: 0.05, metalness: 0.2, transparent: true, opacity: 0.32 }),
    darkGlass: S({ color: lin(0x1a2228), roughness: 0.15, metalness: 0.4 }),
    coconut: S({ color: lin(0x5e4a2a), roughness: 0.7 }),
    sail: new THREE.MeshStandardMaterial({ map: sailTex, color: lin(0xb8a888), alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.95 }),
    gold: S({ color: lin(0xd4a83a), metalness: 0.9, roughness: 0.3, emissive: lin(0x3a2a06) }),
  };

  // ---- ayudas de geometría ----
  function GB() {
    const p = [], n = [], u = [], i = [];
    const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), Nv = new THREE.Vector3();
    return {
      poly(P, nor, uvs) {
        A.set(P[1][0] - P[0][0], P[1][1] - P[0][1], P[1][2] - P[0][2]); B.set(P[2][0] - P[0][0], P[2][1] - P[0][1], P[2][2] - P[0][2]);
        let order = P.map((_, k) => k);
        if (C.crossVectors(A, B).dot(Nv.set(...nor)) < 0) order = order.reverse();
        const base = p.length / 3;
        for (const k of order) { p.push(...P[k]); n.push(...nor); u.push(...uvs[k]); }
        for (let k = 1; k < P.length - 1; k++) i.push(base, base + k, base + k + 1);
      },
      quad(P, nor, s) {
        const ax = Math.abs(nor[0]) > 0.5 ? 0 : Math.abs(nor[1]) > 0.5 ? 1 : 2;
        this.poly(P, nor, P.map((q) => (ax === 0 ? [q[2] / s, q[1] / s] : ax === 1 ? [q[0] / s, q[2] / s] : [q[0] / s, q[1] / s])));
      },
      box(a, b, s, skipBottom = true) {
        for (let ax = 0; ax < 3; ax++) for (const sg of [-1, 1]) {
          if (ax === 1 && sg < 0 && skipBottom) continue;
          const uA = (ax + 1) % 3, vA = (ax + 2) % 3, P = [];
          for (const [uu, vv] of [[0, 0], [1, 0], [1, 1], [0, 1]]) { const q = [0, 0, 0]; q[ax] = sg > 0 ? b[ax] : a[ax]; q[uA] = uu ? b[uA] : a[uA]; q[vA] = vv ? b[vA] : a[vA]; P.push(q); }
          const nor = [0, 0, 0]; nor[ax] = sg; this.quad(P, nor, s);
        }
      },
      empty() { return p.length === 0; },
      geo() { const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(n, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(u, 2)); g.setIndex(i); return g; },
    };
  }
  const mesh = (geo, mat, cast = true, recv = true) => { const m = new THREE.Mesh(geo, mat); m.castShadow = cast; m.receiveShadow = recv; return m; };
  function mergeAll(list) {
    list = list.map((g) => (g.index ? g : (() => { const q = g.clone(); q.setIndex([...Array(g.attributes.position.count).keys()]); return q; })()));
    const names = Object.keys(list[0].attributes), data = {}, I = []; let off = 0;
    for (const nm of names) data[nm] = [];
    for (const g of list) {
      for (const nm of names) { const a = g.attributes[nm]; if (!a) { for (let k = 0; k < g.attributes.position.count * list[0].attributes[nm].itemSize; k++) data[nm].push(nm === "color" ? 1 : 0); continue; } for (let k = 0; k < a.count; k++) for (let c = 0; c < a.itemSize; c++) data[nm].push(a.array[k * a.itemSize + c]); }
      for (let k = 0; k < g.index.count; k++) I.push(g.index.getX(k) + off);
      off += g.attributes.position.count;
    }
    const g = new THREE.BufferGeometry();
    for (const nm of names) g.setAttribute(nm, new THREE.Float32BufferAttribute(data[nm], list[0].attributes[nm].itemSize));
    g.setIndex(I); return g;
  }
  const xf = (g, x, y, z, ry = 0, sx = 1, sy = sx, sz = sx, rx = 0, rz = 0) => { const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, "YXZ")), new THREE.Vector3(sx, sy, sz)); g.applyMatrix4(m); return g; };
  const boxG = (a, b, s = 1) => { const gb = GB(); gb.box(a, b, s, false); return gb.geo(); };
  let sd = 3; const rr = () => (sd = sd * 16807 % 2147483647) / 2147483647;
  const world = new THREE.Group();
  const noAO = (o) => { o.userData.noAO = true; return o; };

  // ---- relieve: malla fina (0,5 m) en cada isla y gruesa (2 m) en el fondo; arena, pasto, roca y camino se mezclan en el sombreador ----
  const TERRAIN_GLSL = REAL ? `vec3 bw = pow(abs(normalize(vNW)), vec3(4.0)); bw /= (bw.x + bw.y + bw.z);
float mac = texture2D(tMacro, vW.xz * 0.011).r, mac2 = texture2D(tMacro, vW.xz * 0.043 + 0.37).r;
vec3 rockC = s2l(texture2D(tRock, vW.zy * 0.11).rgb) * bw.x + s2l(texture2D(tRock, vW.xz * 0.11).rgb) * bw.y + s2l(texture2D(tRock, vW.xy * 0.11).rgb) * bw.z;
vec3 sandC = mix(s2l(texture2D(tSand, vW.xz * 0.15).rgb), s2l(texture2D(tSand, vW.xz * 0.041 + 0.3).rgb), 0.45) * vec3(1.12, 1.04, 0.9) * (0.86 + 0.24 * mac);
vec3 wsC = s2l(texture2D(tWSand, vW.xz * 0.12).rgb) * vec3(1.0, 0.98, 0.92);
vec3 grassC = mix(s2l(texture2D(tGrass, vW.xz * 0.4).rgb), s2l(texture2D(tForest, vW.xz * 0.33).rgb) * 1.1, smoothstep(0.42, 0.68, mac) * 0.85);
grassC *= mix(vec3(0.78, 1.0, 0.62), vec3(1.0, 1.0, 0.7), smoothstep(0.62, 0.9, mac2)) * (0.78 + 0.3 * mac2);
vec3 dirtC = s2l(texture2D(tDirt, vW.xz * 0.4).rgb) * vec3(1.05, 0.98, 0.9) * (0.88 + 0.24 * mac);
rockC *= (0.8 + 0.4 * mac2) * 1.2;
float wetK = 1.0 - smoothstep(6.04, 6.45, vW.y);
sandC = mix(sandC, wsC * 0.72, wetK * 0.85);
{ float uwK = 1.0 - smoothstep(4.6, 5.8, vW.y); rockC = mix(rockC, sandC * vec3(0.78, 0.74, 0.6), uwK * 0.55); }
vec4 tw = max(vWt, 0.0); tw /= max(1e-4, tw.x + tw.y + tw.z + tw.w);
diffuseColor.rgb *= sandC * tw.x + grassC * tw.y + rockC * tw.z + dirtC * tw.w;` : `vec3 bw = pow(abs(normalize(vNW)), vec3(5.0)); bw /= (bw.x + bw.y + bw.z);
vec3 rockC = s2l(texture2D(tRock, vW.zy * 0.17).rgb) * bw.x + s2l(texture2D(tRock, vW.xz * 0.17).rgb) * bw.y + s2l(texture2D(tRock, vW.xy * 0.17).rgb) * bw.z;
float mac = texture2D(tMacro, vW.xz * 0.011).r, mac2 = texture2D(tMacro, vW.xz * 0.043 + 0.37).r;
vec3 sandC = s2l(texture2D(tSand, vW.xz * 0.22).rgb) * (0.74 + 0.24 * mac);
vec3 grassC = s2l(mix(texture2D(tGrass, vW.xz * 0.2).rgb, texture2D(tGrass, vW.xz * 0.055).rgb, 0.4)) * mix(vec3(1.0), vec3(1.16, 1.06, 0.7), smoothstep(0.5, 0.85, mac2)) * (0.85 + 0.3 * mac);
vec3 dirtC = s2l(texture2D(tDirt, vW.xz * 0.24).rgb) * (0.88 + 0.24 * mac);
rockC *= 0.82 + 0.36 * mac2;
float wetK = 1.0 - smoothstep(6.06, 6.5, vW.y);
vec4 tw = max(vWt, 0.0); tw /= max(1e-4, tw.x + tw.y + tw.z + tw.w);
diffuseColor.rgb *= sandC * mix(1.0, 0.64, wetK) * tw.x + grassC * tw.y + rockC * tw.z + dirtC * tw.w;`;
  const TERRAIN_N = `{ vec3 Ng = normalize(vNW);
  vec3 nS = texture2D(tSandN, vW.xz * 0.15).xyz * 2.0 - 1.0, nG = texture2D(tGrassN, vW.xz * 0.4).xyz * 2.0 - 1.0, nP = texture2D(tDirtN, vW.xz * 0.4).xyz * 2.0 - 1.0;
  vec3 nt = nS * (tw.x + tw.z) + nG * tw.y + nP * tw.w; nt.xy *= 1.0 / (1.0 + length(vViewPosition) * 0.015);
  vec3 nFlat = normalize(vec3(nt.x + Ng.x, abs(nt.z) * Ng.y, nt.y + Ng.z));
  vec3 tX = texture2D(tRockN, vW.zy * 0.11).xyz * 2.0 - 1.0, tY = texture2D(tRockN, vW.xz * 0.11).xyz * 2.0 - 1.0, tZ = texture2D(tRockN, vW.xy * 0.11).xyz * 2.0 - 1.0;
  tX = vec3(tX.xy + Ng.zy, abs(tX.z) * Ng.x); tY = vec3(tY.xy + Ng.xz, abs(tY.z) * Ng.y); tZ = vec3(tZ.xy + Ng.xy, abs(tZ.z) * Ng.z);
  vec3 nRock = normalize(tX.zyx * bw.x + tY.xzy * bw.y + tZ.xyz * bw.z);
  normal = normalize((viewMatrix * vec4(normalize(mix(nFlat, nRock, tw.z)), 0.0)).xyz); }`;
  const terrainMat = S({ vertexColors: true, roughness: 0.96 }, {
    key: "terrain" + (REAL ? "R" : ""),
    pre(sh) {
      Object.assign(sh.uniforms, { tSand: { value: RT("sand_d", sandTex) }, tGrass: { value: RT("grass_d", grassTex) }, tRock: { value: RT("rock_d", rockTex) }, tDirt: { value: RT("path_d", dirtTex) }, tMacro: { value: macroTex } });
      if (REAL) Object.assign(sh.uniforms, { tWSand: { value: RT("wsand_d") }, tForest: { value: RT("forest_d") }, tSandN: { value: RT("sand_n") }, tGrassN: { value: RT("grass_n") }, tDirtN: { value: RT("path_n") }, tRockN: { value: RT("rock_n") } });
      sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nattribute vec4 aW; varying vec4 vWt;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvWt = aW;");
      sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nuniform sampler2D tSand, tGrass, tRock, tDirt, tMacro;" + (REAL ? " uniform sampler2D tWSand, tForest, tSandN, tGrassN, tDirtN, tRockN;" : "") + " varying vec4 vWt;\nvec3 s2l(vec3 c){ return c; }");
    },
    post(sh) {
      sh.fragmentShader = sh.fragmentShader.replace("#include <map_fragment>", TERRAIN_GLSL).replace("#include <roughnessmap_fragment>", "float roughnessFactor = roughness * mix(1.0, 0.45, wetK * tw.x);");
      if (REAL) sh.fragmentShader = sh.fragmentShader.replace("#include <normal_fragment_maps>", TERRAIN_N);
    },
  });
  const inWell = (x, z) => WELLS.some(([wx, wz]) => Math.abs(x - wx) < WELL - 1e-3 && Math.abs(z - wz) < WELL - 1e-3);
  function terrainGeo(x0, z0, x1, z1, step, skip) {
    const nx = Math.round((x1 - x0) / step), nz = Math.round((z1 - z0) / step), cnt = (nx + 1) * (nz + 1);
    const P = new Float32Array(cnt * 3), Nn = new Float32Array(cnt * 3), W4 = new Float32Array(cnt * 4), C = new Float32Array(cnt * 3), H = new Float32Array(cnt), idx = [];
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
      const k = j * (nx + 1) + i, x = x0 + i * step, z = z0 + j * step, h = Hs(x, z);
      const hx = Hs(x + 0.5, z) - Hs(x - 0.5, z), hz = Hs(x, z + 0.5) - Hs(x, z - 0.5), l = Math.hypot(hx, 1, hz), ny = 1 / l;
      H[k] = h; P.set([x, h, z], k * 3); Nn.set([-hx / l, ny, -hz / l], k * 3);
      const slope = 1 - ny;
      let rock = sstep(0.2, 0.4, slope + 0.07 * sn(x, z, 0.3)), grass = (1 - rock) * sstep(7.05, 7.6, h + 0.55 * sn(x, z, 0.15));
      const dirt = Math.min(1, Ds(x, z) * 1.25) * (1 - rock); grass *= 1 - dirt;
      let sand = Math.max(0, 1 - rock - grass - dirt), tint = [1, 1, 1];
      if (h > WS + 0.15 && MESAS.some((m) => m.top < 8 && ((x - m.cx) / m.rx) ** 2 + ((z - m.cz) / m.rz) ** 2 < 1.5)) { grass = 0.3 * sstep(6.75, 7.05, h + 0.2 * sn(x, z, 0.5)); rock = 1 - grass; sand = 0; }
      if (h < WS - 0.3) {
        const reef = h > 2.8 ? sstep(0.05, 0.55, sn(x, z, 0.18) + 0.25 * sn(x, z, 0.7)) * 0.85 : 0;
        rock = Math.max(rock, reef); sand = 1 - rock; grass = 0;
        const deep = sstep(4.5, 1.5, h); tint = mix([0.92, 0.95, 0.86], [0.78, 0.86, 0.84], deep);
        if (rock > 0.3) tint = mix(tint, [0.7, 0.84, 0.62], 0.6);
      } else if (grass > 0.2) { const v = 0.5 + 0.5 * sn(x, z, 0.05); tint = [0.92 + 0.16 * v, 0.95 + 0.1 * v, 0.9]; }
      W4.set([sand, grass, rock, dirt], k * 4); C.set(tint, k * 3);
    }
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
      if (skip && skip(x0 + i * step, z0 + j * step, step)) continue;
      if (Math.abs(H[a] - H[d]) < Math.abs(H[b] - H[c])) idx.push(a, c, d, a, d, b); else idx.push(a, c, b, b, c, d);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(P, 3)); g.setAttribute("normal", new THREE.BufferAttribute(Nn, 3));
    g.setAttribute("aW", new THREE.BufferAttribute(W4, 4)); g.setAttribute("color", new THREE.BufferAttribute(C, 3)); g.setIndex(idx);
    return g;
  }
  const FINE = [[-152, -48, -56, 60], [-56, -60, 56, 60], [56, -60, 152, 48]];
  const fineSkip = (x, z, s) => {
    for (const [px, pz] of [[x, z], [x + s, z], [x, z + s], [x + s, z + s]]) if (inWell(px, pz)) return true;
    const zc = z + s / 2, xc = x + s / 2;
    return Math.abs(xc) < TUN.x + 0.3 && Math.abs(zc) < TUN.z + 0.01 && Math.abs(zc) > TUN.z - s - 0.01;
  };
  for (const [x0, z0, x1, z1] of FINE) world.add(mesh(terrainGeo(x0, z0, x1, z1, 0.5, fineSkip), terrainMat, true, true));
  world.add(mesh(terrainGeo(-GX, -GZ, GX, GZ, 2, (x, z, s) => FINE.some(([a, b, c, d]) => x >= a && x + s <= c && z >= b && z + s <= d)), terrainMat, false, true));

  // túnel por dentro: suelo de arena, paredes y techo de roca irregular; boca con dintel; pozos de piedra
  {
    const gb = GB(), tz = TUN.z, tx = TUN.x, th = TUN.h;
    const grid = (nu, nv, f) => { // f(u, v) → [pos, normal]
      const P = [], Nn = [], U = [], I = [];
      for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { const [p, n, uv] = f(i / nu, j / nv); P.push(...p); Nn.push(...n); U.push(...uv); }
      for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * (nu + 1) + i; I.push(a, a + 1, a + nu + 1, a + 1, a + nu + 2, a + nu + 1); }
      const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(Nn, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(U, 2)); g.setIndex(I); return g;
    };
    const parts = [];
    for (const s of [-1, 1]) parts.push(grid(110, 8, (u, v) => { const z = -tz + u * tz * 2, y = v * (th + 0.3), d = 0.08 + 0.32 * vn(z * 0.6 + s * 9, y * 0.9) * Math.sin(Math.min(1, v * 1.15) * Math.PI) ** 0.4; return [[s * (tx + d), y, z], [-s, 0, 0], [z / 2, y / 2]]; }));
    const ceil = grid(8, 110, (u, v) => { const x = -tx - 0.3 + u * (tx * 2 + 0.6), z = -tz + v * tz * 2; let y = th + 0.05 + 0.3 * vn(x * 0.9, z * 0.6 + 4); if (WELLS.some(([wx, wz]) => Math.abs(z - wz) < WELL + 0.3 && Math.abs(x - wx) < WELL + 0.3)) y = th + 0.05; return [[x, y, z], [0, -1, 0], [x / 2, z / 2]]; });
    { // quita del techo los huecos de los pozos
      const I = ceil.index.array, P = ceil.attributes.position.array, keep = [];
      for (let k = 0; k < I.length; k += 3) { let cx = 0, cz = 0; for (let q = 0; q < 3; q++) { cx += P[I[k + q] * 3] / 3; cz += P[I[k + q] * 3 + 2] / 3; } if (!WELLS.some(([wx, wz]) => Math.abs(cz - wz) < WELL && Math.abs(cx - wx) < WELL)) keep.push(I[k], I[k + 1], I[k + 2]); }
      ceil.setIndex(keep);
    }
    parts.push(ceil);
    const cave = mergeAll(parts); cave.computeVertexNormals();
    world.add(mesh(cave, M.cave, false, true));
    gb.quad([[-tx - 0.3, 0.02, -tz], [tx + 0.3, 0.02, -tz], [tx + 0.3, 0.02, tz], [-tx - 0.3, 0.02, tz]], [0, 1, 0], 4);
    const sandFloor = gb.geo();
    world.add(mesh(sandFloor, S({ map: RT("wsand_d", sandTex), normalMap: RT("sand_n"), color: lin(REAL ? 0xa8a490 : 0xb8b49a), roughness: 1 }), false, true));
    // boca: tira de suelo hasta el dintel y la cara de roca sobre la abertura
    const mg = GB();
    for (const s of [-1, 1]) {
      const zf = s * tz, zb = s * (tz - 0.5);
      for (let x = -tx - 0.3; x < tx + 0.3 - 1e-6; x += 0.25) {
        const x2 = x + 0.25, top1 = Hraw(x, zf), top2 = Hraw(x2, zf);
        mg.poly([[x, Hs(x, zb), zb], [x2, Hs(x2, zb), zb], [x2, top2, zf], [x, top1, zf]], [0, 1, 0], [[x / 3, zb / 3], [x2 / 3, zb / 3], [x2 / 3, zf / 3], [x / 3, zf / 3]]);
        mg.poly([[x, th, zf], [x2, th, zf], [x2, top2, zf], [x, top1, zf]], [0, 0, s], [[x / 3, th / 3], [x2 / 3, th / 3], [x2 / 3, top2 / 3], [x / 3, top1 / 3]]);
      }
    }
    world.add(mesh(mg.geo(), M.rock, true, true));
    // pozos: paredes de piedra por dentro, de la bóveda del túnel a la meseta
    const wg = GB();
    for (const [wx, wz] of WELLS) for (const [ax, s] of [[0, -1], [0, 1], [2, -1], [2, 1]]) {
      const P = ax === 0 ? [[wx + s * WELL, th, wz - WELL], [wx + s * WELL, th, wz + WELL], [wx + s * WELL, 11.6, wz + WELL], [wx + s * WELL, 11.6, wz - WELL]] : [[wx - WELL, th, wz + s * WELL], [wx + WELL, th, wz + s * WELL], [wx + WELL, 11.6, wz + s * WELL], [wx - WELL, 11.6, wz + s * WELL]];
      const nor = ax === 0 ? [-s, 0, 0] : [0, 0, -s]; wg.quad(P, nor, 2.2);
    }
    world.add(mesh(wg.geo(), M.stone, false, false));
  }

  // ---- fondo lejano (se hunde fuera del borde), agua y espuma en la orilla ----
  {
    const g = new THREE.PlaneGeometry(1000, 1000, 125, 125); g.rotateX(-Math.PI / 2);
    const P = g.attributes.position, col = [], c = new THREE.Color(), c1 = lin(0x9fae96), c2 = lin(0x0c3a55);
    for (let k = 0; k < P.count; k++) {
      const x = P.getX(k), z = P.getZ(k), d = Math.max(0, outD(x, z));
      const under = Math.abs(x) < GX - 0.01 && Math.abs(z) < GZ - 0.01; // bajo el relieve: se hunde para no pelear con él en profundidad
      P.setY(k, 0.2 - 0.6 - (d > 0 ? outDrop(d) : 0) - (under ? 6 : 0));
      c.copy(c1).lerp(c2, Math.min(1, d / 30)); col.push(c.r, c.g, c.b);
    }
    { // quita las celdas que quedan enteras bajo el relieve
      const I = g.index.array, keep = [], inR = (v) => Math.abs(P.getX(v)) < GX - 0.01 && Math.abs(P.getZ(v)) < GZ - 0.01;
      for (let t = 0; t < I.length; t += 3) if (!(inR(I[t]) && inR(I[t + 1]) && inR(I[t + 2]))) keep.push(I[t], I[t + 1], I[t + 2]);
      g.setIndex(keep);
    }
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3)); g.computeVertexNormals();
    world.add(mesh(g, S({ map: rep(RT("sand_d", sandTex), 1000 / (REAL ? 8 : 5)), vertexColors: true, roughness: 1 }), false, false));
  }
  // agua: color según la profundidad real del fondo (mapa horneado del relieve), reflejo del cielo con Fresnel, brillo del sol y espuma en la orilla
  const DB = { x0: -HX - 90, z0: -HZ - 90, w: HX * 2 + 180, h: HZ * 2 + 180, r: 2 };
  const seabedAt = (x, z) => (Math.abs(x) <= GX && Math.abs(z) <= GZ ? Hs(x, z) : 0.2 - 0.6 - outDrop(Math.max(0, outD(x, z))));
  const depthTex = (() => {
    const nx = Math.round(DB.w * DB.r), nz = Math.round(DB.h * DB.r), d = new Uint8Array(nx * nz);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const x = DB.x0 + (i + 0.5) / DB.r, z = DB.z0 + (j + 0.5) / DB.r; d[j * nx + i] = Math.round(clamp((WS - seabedAt(x, z)) / 24, 0, 1) * 255); }
    const t = new THREE.DataTexture(d, nx, nz, THREE.RedFormat, THREE.UnsignedByteType);
    t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true; return t;
  })();
  const SKY_GLSL = `vec3 skyTex(sampler2D t, vec3 d, float k) { float el = asin(clamp(d.y, -1.0, 1.0)) * 57.29578; float u = atan(d.z, d.x) * 0.1591549 + 0.5;
  vec3 c = texture2D(t, vec2(u, clamp((el + 1.4) / 91.4, 0.002, 0.998))).rgb * k;
  return mix(c, vec3(0.62, 0.72, 0.84) * k * 0.21, smoothstep(9.0, 0.0, el) * 0.55); }`;
  const SEA = { uT: CAU.t, tN: { value: RT("water_n", waveTex) }, tSky: { value: RT("sky_bg") }, tDepth: { value: depthTex }, uSun: { value: new THREE.Vector3(0, 1, 0) }, uSunC: { value: new THREE.Color(1, 1, 1) },
    uDeep: { value: lin(0x063f5c) }, uShal: { value: lin(0x3aa6a4) }, uDB: { value: new THREE.Vector4(DB.x0, DB.z0, 1 / DB.w, 1 / DB.h) }, uSkyK: { value: 4.0 }, tFoam: { value: foamTex } };
  const waterMat = new THREE.ShaderMaterial({
    uniforms: Object.assign(THREE.UniformsUtils.clone(THREE.UniformsLib.fog), SEA),
    vertexShader: `varying vec3 vW;
#include <fog_pars_vertex>
void main() { vec4 wp = modelMatrix * vec4(position, 1.0); vW = wp.xyz; vec4 mvPosition = viewMatrix * wp; gl_Position = projectionMatrix * mvPosition;
#include <fog_vertex>
}`,
    fragmentShader: `uniform float uT; uniform sampler2D tN, tSky, tDepth, tFoam; uniform vec3 uSun, uSunC, uDeep, uShal; uniform vec4 uDB; uniform float uSkyK; varying vec3 vW;
#include <common>
#include <fog_pars_fragment>
${SKY_GLSL}
void main() {
  vec3 toC = cameraPosition - vW; float dist = length(toC); vec3 V = toC / dist;
  vec3 n1 = texture2D(tN, vW.xz / 37.0 + vec2(uT * 0.011, uT * 0.007)).xyz * 2.0 - 1.0;
  vec3 n2 = texture2D(tN, vW.xz / 11.0 + vec2(-uT * 0.019, uT * 0.013)).xyz * 2.0 - 1.0;
  vec3 n3 = texture2D(tN, vW.xz / 113.0 + vec2(uT * 0.004, -uT * 0.005)).xyz * 2.0 - 1.0;
  vec2 sl = (n1.xy + n2.xy * 0.7 + n3.xy * 0.9) * 0.34 / (1.0 + dist * 0.006);
  vec3 N = normalize(vec3(sl.x, 1.0, sl.y));
  vec2 duv = (vW.xz - uDB.xy) * uDB.zw; float D = 30.0;
  if (duv.x > 0.0 && duv.y > 0.0 && duv.x < 1.0 && duv.y < 1.0) D = texture2D(tDepth, duv).r * 24.0 + max(0.0, 1.0 - 12.0 * min(min(duv.x, 1.0 - duv.x), min(duv.y, 1.0 - duv.y))) * 8.0;
  float cosV = max(dot(N, V), 0.0), F = 0.02 + 0.98 * pow(1.0 - cosV, 5.0);
  vec3 R = reflect(-V, N); R.y = abs(R.y);
  vec3 refl = skyTex(tSky, R, uSkyK);
  float sd = max(dot(R, uSun), 0.0);
  vec3 spec = uSunC * (pow(sd, 1400.0) * 90.0 + pow(sd, 160.0) * 1.2) * (1.0 - smoothstep(60.0, 600.0, dist) * 0.6);
  float path = D / max(V.y, 0.1);
  float trans = exp(-path * 0.17);
  vec3 body = mix(uDeep, uShal, exp(-D * 0.32)) * (0.55 + 0.45 * max(uSun.y, 0.0));
  float fo = smoothstep(0.55, 0.06, D) * smoothstep(0.0, 0.03, D);
  fo *= smoothstep(0.25, 0.75, texture2D(tFoam, vW.xz / 7.0 + vec2(uT * 0.01, 0.0)).a + 0.35 * sin(uT * 1.3 + D * 14.0));
  float a = 1.0 - trans * (1.0 - F);
  vec3 col = (body * (1.0 - trans) * (1.0 - F) + refl * F + spec) / max(a, 1e-3);
  col = mix(col, vec3(0.92), fo); a = max(a, fo * 0.9);
  gl_FragColor = vec4(col, a);
#include <tonemapping_fragment>
#include <colorspace_fragment>
#include <fog_fragment>
}`,
    transparent: true, depthWrite: false, fog: true,
  });
  const waterTop = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), waterMat);
  waterTop.rotation.x = -Math.PI / 2; waterTop.position.y = WS; waterTop.receiveShadow = true; waterTop.renderOrder = 2; world.add(waterTop);
  const surfMap = rep(surfTex, 300);
  const waterBot = noAO(new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), new THREE.MeshBasicMaterial({ map: surfMap, color: lin(0xbdf2f2), transparent: true, opacity: 0.9, side: THREE.BackSide, depthWrite: false })));
  waterBot.rotation.x = -Math.PI / 2; waterBot.position.y = WS; waterBot.renderOrder = 2; waterBot.visible = false; world.add(waterBot);
  // borde: boyas arriba y una red bajo el agua
  {
    const red = new THREE.MeshStandardMaterial({ color: lin(0xe0412f), roughness: 0.5 }), wht = new THREE.MeshStandardMaterial({ color: lin(0xf4f4f0), roughness: 0.5 });
    const geo = new THREE.SphereGeometry(0.38, 12, 8); let i = 0;
    const put = (x, z) => { const m = mesh(geo, i++ % 2 ? wht : red, true, false); m.position.set(x, WS + 0.12, z); world.add(m); };
    for (let x = -HX; x <= HX; x += 6) { put(x, -HZ); put(x, HZ); }
    for (let z = -HZ + 6; z < HZ; z += 6) { put(-HX, z); put(HX, z); }
    world.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([[-HX, -HZ], [HX, -HZ], [HX, HZ], [-HX, HZ], [-HX, -HZ]].map(([x, z]) => new THREE.Vector3(x, WS + 0.1, z))), new THREE.LineBasicMaterial({ color: 0xf0e2c0 })));
    for (const [x, z, w, ry] of [[0, -HZ, HX * 2, 0], [0, HZ, HX * 2, 0], [-HX, 0, HZ * 2, Math.PI / 2], [HX, 0, HZ * 2, Math.PI / 2]]) {
      const m = noAO(new THREE.Mesh(new THREE.PlaneGeometry(w, WS + 4), new THREE.MeshBasicMaterial({ map: rep(netTex, w / 1.2, (WS + 4) / 1.2), alphaTest: 0.5, side: THREE.DoubleSide, color: lin(0x9a927a) })));
      m.position.set(x, WS / 2 - 2, z); m.rotation.y = ry; world.add(m);
    }
  }
  // islas lejanas en el horizonte: perfil bajo e irregular, playa abajo y selva arriba (con la foto del suelo del bosque)
  {
    const farMat = new THREE.MeshStandardMaterial({ map: RT("forest_d") ? rep(RT("forest_d"), 14, 4) : null, vertexColors: true, roughness: 1, envMapIntensity: 0.6 });
    for (const [x, z, r, h] of [[-420, -320, 90, 24], [-230, -560, 120, 36], [500, 240, 100, 28], [340, 600, 80, 18], [-560, 320, 70, 16], [660, -380, 140, 42]]) {
      const g = new THREE.SphereGeometry(1, 72, 18, 0, TAU, 0, Math.PI / 2), P = g.attributes.position, C = [];
      for (let k = 0; k < P.count; k++) {
        const px = P.getX(k), py = P.getY(k), pz = P.getZ(k), f = 0.75 + 0.5 * vn(px * 2.2 + x, pz * 2.2 + z) + 0.12 * vn(px * 7 + 3, pz * 7);
        const hy = Math.pow(py, 2.2) * h * (0.6 + 0.6 * vn(px * 3 + 9, pz * 3 + x)) + (py > 0.08 ? 1.2 : py * 15);
        P.setXYZ(k, px * r * f, hy, pz * r * f * 0.7);
        const sand = py < 0.1 ? 1 : 0, rockK = py > 0.55 ? 0.35 * vn(px * 9, pz * 9 + 2) : 0;
        C.push(...(sand ? [1.6, 1.45, 1.15] : [0.62 + rockK, 0.78 + rockK * 0.6, 0.55 + rockK * 0.6]));
      }
      g.setAttribute("color", new THREE.Float32BufferAttribute(C, 3)); g.computeVertexNormals();
      const m = new THREE.Mesh(g, farMat); m.position.set(x, WS - 1, z); world.add(m);
    }
  }



  // ---- palmeras: tronco curvo con anillos, 14-18 hojas arqueadas, hojas secas colgando y cocos ----
  const slopeAt = (x, z) => Math.hypot(Hs(x + 0.5, z) - Hs(x - 0.5, z), Hs(x, z + 0.5) - Hs(x, z - 0.5));
  const downhill = (x, z) => { const gx = Hs(x + 1, z) - Hs(x - 1, z), gz = Hs(x, z + 1) - Hs(x, z - 1), l = Math.hypot(gx, gz) || 1; return [-gx / l, -gz / l]; };
  function frondGeo(L, droop) {
    const segs = 14, P = [], U = [], I = [];
    for (let i = 0; i <= segs; i++) {
      const s = i / segs, x = s * L, y = Math.sin(s * Math.PI * 0.55) * L * 0.26 - s * s * L * droop, w = L * 0.19 * Math.pow(Math.sin(Math.min(1, s * 1.1) * Math.PI), 0.6) + 0.02;
      for (const [k, v] of [[-1, 0], [0, 0.5], [1, 1]]) { P.push(x, y - Math.abs(k) * w * 0.34, k * w); U.push(s, v); }
    }
    for (let i = 0; i < segs; i++) for (let k = 0; k < 2; k++) { const a = i * 3 + k; I.push(a, a + 3, a + 1, a + 1, a + 3, a + 4); }
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(U, 2)); g.setIndex(I); g.computeVertexNormals(); return g;
  }
  // modelos reales: se hornea la transformación de cada malla para instanciarla
  const bakeGLB = (o) => { const out = []; o.updateMatrixWorld(true); o.traverse((m) => { if (m.isMesh) { const g = m.geometry.clone(); g.applyMatrix4(m.matrixWorld); g.computeBoundingBox(); out.push({ g, mat: m.material, leaf: m.material.alphaTest > 0 || m.material.transparent }); } }); return out; };
  const leafDepth = (mat) => new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: mat.map, alphaTest: 0.5 });
  if (A.palms_a || A.palm_b) {
    // ---- palmeras de verdad (modelos con fotos, CC BY 4.0): 4 tipos; la inclinación mira cuesta abajo, hacia el mar ----
    const variants = [];
    if (A.palms_a) for (const c of A.palms_a.children) variants.push({ parts: bakeGLB(c), w: 1 });
    if (A.palm_b) variants.push({ parts: bakeGLB(A.palm_b), w: 0.7, twin: true });
    for (const v of variants) {
      const bb = new THREE.Box3(); v.parts.forEach((q) => bb.union(q.g.boundingBox)); v.h = bb.max.y;
      const lb = new THREE.Box3(); v.parts.filter((q) => q.leaf).forEach((q) => lb.union(q.g.boundingBox));
      const c = lb.getCenter(new THREE.Vector3()); v.lean = Math.atan2(c.z, c.x); v.leanLen = Math.hypot(c.x, c.z);
      v.list = [];
      for (const q of v.parts) {
        q.mat.side = THREE.DoubleSide; q.mat.envMapIntensity = 0.8;
        if (q.leaf) { q.mat.alphaTest = 0.45; q.mat.transparent = false; q.mat.depthWrite = true; }
        else q.mat.side = THREE.FrontSide;
      }
    }
    const wsum = variants.reduce((a, v) => a + v.w, 0);
    for (const [x, y, z, ht, seed] of PALMS) {
      let s = Math.floor(seed * 1e6) + 7; const r = () => (s = s * 16807 % 2147483647) / 2147483647;
      let pick = r() * wsum, v = variants[0]; for (const q of variants) { if ((pick -= q.w) <= 0) { v = q; break; } }
      const [dx, dz] = downhill(x, z), ang = Math.atan2(dz, dx) + (r() - 0.5) * (y < 8.2 ? 0.9 : 2.4);
      const sc = (ht / v.h) * (v.twin ? 1.12 : 1.0) * 1.15;
      v.list.push([x, y - 0.3, z, v.lean - ang, sc, sc * (0.94 + r() * 0.12), sc, 0.88 + r() * 0.2]);
    }
    for (const v of variants) if (v.list.length) for (const part of v.parts) {
      const im = instanced(part.g, part.mat, v.list.map(([x, y, z, ry, sx, sy, sz, tint]) => [x, y, z, ry, sx, sy, sz, [tint, tint, tint * 0.96]]), true);
      if (part.leaf) { leafShadow(im, part.mat); noAO(im); }
      world.add(im);
    }
  } else {
    const trunks = [], fronds = [], deads = [], nuts = [];
    for (const [x, y, z, ht, seed] of PALMS) {
      let s = Math.floor(seed * 1e6) + 1; const r = () => (s = s * 16807 % 2147483647) / 2147483647;
      const [dx, dz] = downhill(x, z), beach = y < 8.2, lean = (beach ? 1.0 + r() * 1.6 : 0.3 + r() * 0.8), ang = Math.atan2(dz, dx) + (r() - 0.5) * 1.2;
      const lx = Math.cos(ang) * lean, lz = Math.sin(ang) * lean;
      const pts = [new THREE.Vector3(x, y - 0.4, z), new THREE.Vector3(x + lx * 0.12, y + ht * 0.33, z + lz * 0.12), new THREE.Vector3(x + lx * 0.5, y + ht * 0.7, z + lz * 0.5), new THREE.Vector3(x + lx, y + ht, z + lz)];
      const curve = new THREE.CatmullRomCurve3(pts), tube = new THREE.TubeGeometry(curve, 18, 1, 10), P = tube.attributes.position, UVa = tube.attributes.uv;
      for (let k = 0; k < P.count; k++) {
        const ring = Math.floor(k / 11), t = ring / 18, c = curve.getPoint(t), rad = 0.17 + 0.05 * (1 - t) + 0.16 * Math.pow(Math.max(0, 1 - t * 6), 2);
        P.setXYZ(k, c.x + (P.getX(k) - c.x) * rad, c.y + (P.getY(k) - c.y) * rad, c.z + (P.getZ(k) - c.z) * rad);
        UVa.setXY(k, UVa.getY(k) * 2, t * ht / 2);
      }
      tube.computeVertexNormals(); trunks.push(tube);
      const top = pts[3], n = 14 + Math.floor(r() * 5);
      for (let i = 0; i < n; i++) {
        const yaw = i / n * TAU + r() * 0.35, tier = i % 3, L = 3.4 + r() * 1.2 + (ht - 6.5) * 0.12, pitch = 0.55 - tier * 0.32 + (r() - 0.5) * 0.25;
        fronds.push(xf(frondGeo(L, 0.32 + tier * 0.1 + r() * 0.1), top.x, top.y, top.z, yaw, 1, 1, 1, (r() - 0.5) * 0.5, pitch));
      }
      for (let i = 0; i < 2 + Math.floor(r() * 2); i++) deads.push(xf(new THREE.PlaneGeometry(2.2, 0.55).translate(1.1, 0, 0).rotateX(Math.PI / 2), top.x, top.y - 0.15, top.z, r() * TAU, 1, 1, 1, 0, -1.25 - r() * 0.2));
      for (let i = 0; i < 3 + Math.floor(r() * 3); i++) { const a = r() * TAU; nuts.push(xf(new THREE.SphereGeometry(0.13, 8, 6), top.x + Math.cos(a) * 0.28, top.y - 0.25 - r() * 0.15, top.z + Math.sin(a) * 0.28)); }
    }
    const tm = mesh(mergeAll(trunks), M.bark), fm = noAO(mesh(mergeAll(fronds), M.frond)), dm = noAO(mesh(mergeAll(deads), M.dead)), cm = mesh(mergeAll(nuts), M.coconut);
    world.add(tm, fm, dm, cm);
  }

  // ---- matas, pasto y rocas sueltas (solo de adorno) ----
  const nearBox = (x, z, r, ymin = -1e9) => PARTS.some((o) => o.kind !== "edge" && x + r > o.a[0] && x - r < o.b[0] && z + r > o.a[2] && z - r < o.b[2] && o.b[1] > ymin);
  const nearSpot = (x, z, r) => PADS_V.some((p) => Math.hypot(x - p.p[0], z - p.p[2]) < r + 1.5) || SPAWN_LIST.some(([sx, , sz]) => Math.hypot(x - sx, z - sz) < r + 0.8) || WELLS.some(([wx, wz]) => Math.hypot(x - wx, z - wz) < r + 2.3);
  const scatter = (count, tries, test) => { const out = []; let s = (4242 + count * 7919) >>> 0; const r = () => { s = (s + 0x6D2B79F5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; for (let i = 0; i < tries && out.length < count; i++) { const x = -152 + r() * 152, z = -60 + r() * 120, v = test(x, z, r); if (v) out.push(v); } return mirror(out); };
  // En el juego cada grupo de copias se parte en zonas de 32 m: la cámara y la sombra (que solo cubre
  // alrededor del jugador) descartan las zonas que no ven. Sin esto se dibujaban todas las rocas, matas y
  // palmeras del mapa dos veces por cuadro. Devuelve un grupo con una malla por zona.
  // `far`: a partir de `far.dist` metros (de la cámara al centro de la zona) se usa `far.geo` (menos caras)
  // o, sin `far.geo`, no se dibuja (matas y vida del arrecife: de lejos no se distinguen).
  function instanced(geo, mat, list, cast = false, far = null) {
    const ZONE = 32, zones = new Map();
    for (const it of list) {
      const ix = Math.floor(it[0] / ZONE), iz = Math.floor(it[2] / ZONE), k = ix * 1000 + iz;
      if (!zones.has(k)) zones.set(k, { cx: (ix + 0.5) * ZONE, cz: (iz + 0.5) * ZONE, items: [] });
      zones.get(k).items.push(it);
    }
    const grp = new THREE.Group(), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), c = new THREE.Color();
    const make = (g, m, items, cx, cz) => {
      const im = new THREE.InstancedMesh(g, m, items.length);
      items.forEach(([x, y, z, ry, sx, sy, sz, col, rx = 0, rz = 0], i) => {
        q.setFromEuler(e.set(rx, ry, rz, "YXZ")); m4.compose(new THREE.Vector3(x - cx, y, z - cz), q, new THREE.Vector3(sx, sy, sz)); im.setMatrixAt(i, m4);
        if (col != null) im.setColorAt(i, Array.isArray(col) ? c.setRGB(col[0], col[1], col[2]) : c.set(col));
      });
      im.castShadow = cast; im.receiveShadow = true; im.computeBoundingSphere();
      return im;
    };
    for (const { cx, cz, items } of zones.values()) {
      const near = make(geo, mat, items, cx, cz);
      if (!far) { near.position.set(cx, 0, cz); grp.add(near); continue; }
      const lod = new THREE.LOD();
      lod.position.set(cx, 0, cz);
      lod.addLevel(near, 0);
      lod.addLevel(far.geo ? make(far.geo, far.mat ?? mat, items, cx, cz) : new THREE.Object3D(), far.dist);
      grp.add(lod);
    }
    return grp;
  }
  /** Material de sombra para hojas recortadas (la sombra respeta los huecos de la textura), en todas las zonas del grupo. */
  function leafShadow(grp, mat) { const dm = leafDepth(mat); grp.traverse((o) => { if (o.isInstancedMesh) o.customDepthMaterial = dm; }); return grp; }
  const grassW = (x, z) => { const h = Hs(x, z); return h > WS + 0.4 && slopeAt(x, z) < 0.45 && Ds(x, z) < 0.15 ? sstep(7.05, 7.6, h + 0.55 * sn(x, z, 0.15)) : 0; };
  {
    const tuft = mergeAll([0, 1, 2].map((k) => xf(new THREE.PlaneGeometry(0.9, 0.62).translate(0, 0.31, 0), 0, 0, 0, k * Math.PI / 3)));
    const tufts = scatter(7000, 110000, (x, z, r) => { const g = grassW(x, z), h = Hs(x, z); if (g < 0.5 && !(h > 6.7 && h < 7.6 && r() < 0.04)) return null; if (r() > 0.9 || nearBox(x, z, 0.4) || nearSpot(x, z, 0.3)) return null; const s = 0.7 + r() * 0.8; return [x, h - 0.03, z, r() * TAU, s, s * (0.8 + r() * 0.5), s, null]; });
    world.add(noAO(instanced(tuft, M.blade, tufts, false, { dist: 80 })));
    const bush = mergeAll(Array.from({ length: 11 }, (_, k) => { let s2 = 91 + k * 7; const r2 = () => (s2 = s2 * 16807 % 2147483647) / 2147483647; return xf(new THREE.PlaneGeometry(1.1, 1.1), (r2() - 0.5) * 0.9, 0.45 + r2() * 0.5, (r2() - 0.5) * 0.9, r2() * TAU, 1, 1, 1, (r2() - 0.5) * 1.6, (r2() - 0.5) * 1.6); }));
    const bushes = scatter(260, 55000, (x, z, r) => { const g = grassW(x, z); if (g < 0.6 || nearBox(x, z, 1.2) || nearSpot(x, z, 1.2)) return null; const s = 0.8 + r() * 0.9; return [x, Hs(x, z) - 0.1, z, r() * TAU, s, s * (0.7 + r() * 0.4), s, ["#cfe0b0", "#e6efc8", "#b9d39a"][Math.floor(r() * 3)]]; });
    if (A.fern) {
      // helechos escaneados (CC0): cada uno centrado en su base
      const ferns = bakeGLB(A.fern).map((q) => { const c = q.g.boundingBox.getCenter(new THREE.Vector3()); q.g.translate(-c.x, -q.g.boundingBox.min.y, -c.z); q.mat.side = THREE.DoubleSide; q.mat.alphaTest = 0.5; q.mat.envMapIntensity = 0.7; return q; });
      const more = scatter(small ? 160 : 360, 90000, (x, z, r) => { const g = grassW(x, z); if (g < 0.55 || nearBox(x, z, 0.9) || nearSpot(x, z, 0.9)) return null; const s = 1.0 + r() * 0.9; return [x, Hs(x, z) - 0.05, z, r() * TAU, s, s * (0.8 + r() * 0.4), s, ["#ffffff", "#e8f0d8", "#f4f0d0"][Math.floor(r() * 3)]]; });
      ferns.forEach((q, k) => { world.add(noAO(instanced(q.g, q.mat, more.filter((_, i) => i % ferns.length === k), false, { dist: 60 }))); });
    } else world.add(noAO(instanced(bush, M.leaf, bushes, true)));
  }
  const boulderGeo = (seed, detail = 2) => { const g = new THREE.IcosahedronGeometry(1, detail), P = g.attributes.position; for (let k = 0; k < P.count; k++) { const x = P.getX(k), y = P.getY(k), z = P.getZ(k), f = 0.72 + 0.5 * vn(x * 1.6 + seed, y * 1.6 + z * 1.3) + 0.12 * vn(x * 4.1 - seed, z * 4.1 + y); P.setXYZ(k, x * f, y * f * 0.8, z * f); } g.computeVertexNormals(); return g; };
  {
    const rockSpots = scatter(430, 70000, (x, z, r) => {
      const h = Hs(x, z), sl = slopeAt(x, z);
      if (nearBox(x, z, 1) || nearSpot(x, z, 1) || Math.abs(x) < 3 && Math.abs(z) > TUN.z - 2 && Math.abs(z) < TUN.z + TUN.can + 2) return null;
      if (h > 5.4 && h < 6.9 && sl < 0.5 && r() < 0.35) { const s = 0.3 + r() * 0.7; return [x, h - s * 0.3, z, r() * TAU, s * (1 + r() * 0.5), s, s * (1 + r() * 0.4)]; }
      if (h > 6.2 && h < 10.5 && sl > 0.25 && sl < 0.9 && slopeAt(x + 1.5, z) + slopeAt(x - 1.5, z) + slopeAt(x, z + 1.5) + slopeAt(x, z - 1.5) > 3.5) { const s = 0.5 + r() * 0.9; return [x, h - s * 0.25, z, r() * TAU, s * 1.2, s, s]; }
      if (h > 1 && h < 4.4 && r() < 0.5) { const s = 0.4 + r() * 1.0; return [x, h - s * 0.35, z, r() * TAU, s * (1 + r() * 0.6), s, s * (1 + r() * 0.5)]; }
      return null;
    });
    if (A.boulder) {
      const [bq] = bakeGLB(A.boulder), bbx = bq.g.boundingBox, c = bbx.getCenter(new THREE.Vector3()), sz = bbx.getSize(new THREE.Vector3());
      bq.g.translate(-c.x, -c.y, -c.z); bq.g.scale(2 / sz.x, 1.7 / sz.y, 2 / sz.z);
      const bm = M.rock; // la forma escaneada con la roca triplanar (sus UV no casan con su foto y se veía estirada)
      const loG = boulderGeo(3.1, 1); loG.scale(1, 1.06, 1);
      world.add(instanced(bq.g, bm, rockSpots.map(([x, y, z, ry, sx, sy, sz2], i) => [x, y + sy * 0.08, z, ry + i, sx, sy, sz2, null, (i % 5) * 0.21, (i % 7) * 0.13]), true, { geo: loG, dist: 40 }));
    } else for (let k = 0; k < 3; k++) world.add(instanced(boulderGeo(k * 13.7), M.rock, rockSpots.filter((_, i) => i % 3 === k), true));
  }
  // arco de roca: dos pilares y el puente de piedra, con roca irregular por fuera de sus cajas
  for (const s of [1, -1]) {
    const g = [];
    for (const [x0, x1, y0, y1] of [[ARCH.x - 4.3, ARCH.x - 2.0, 0, 5.3], [ARCH.x + 2.0, ARCH.x + 4.3, 0, 5.3], [ARCH.x - 4.0, ARCH.x + 4.0, 4.2, 5.3]]) {
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
      g.push(xf(boulderGeo(cx), s * cx, cy, s * ARCH.z, s > 0 ? 0 : Math.PI, (x1 - x0) * 0.55, (y1 - y0) * 0.62, 1.85));
    }
    g.push(xf(boulderGeo(5), s * ARCH.x, 5.25, s * ARCH.z, 0.3, 4.6, 0.75, 1.85));
    world.add(mesh(mergeAll(g), M.rock, true, true));
  }

  // ---- cajas de construcción con su material ----
  {
    const KMAT = { rim: M.stone, crate: M.wood }, groups = {};
    for (const o of PARTS) if (KMAT[o.kind]) (groups[o.kind] || (groups[o.kind] = GB())).box(o.a, o.b, o.kind === "crate" ? 1 : 2.4, false);
    for (const k in groups) world.add(mesh(groups[k].geo(), KMAT[k], true, true));
  }

  // ---- faro (oeste): fuste troncocónico enlucido con bandas rojas y chorreones, portal de piedra, ventanas en espiral,
  //      ménsulas de granito, galería con baranda de hierro, sala de guardia, linterna de 12 paños con lente de Fresnel ----
  const lanternMat = new THREE.MeshStandardMaterial({ color: lin(0xfff1c4), emissive: lin(0xffd479), emissiveIntensity: 0.6, roughness: 0.2 });
  const fireMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 1.0, 0.2), toneMapped: false });
  const blackIron = S({ color: lin(0x1e2023), metalness: 0.5, roughness: 0.42 });
  const voidMat = new THREE.MeshStandardMaterial({ color: lin(0x0d0e10), roughness: 1 });
  const bar = (a, b, r) => { const d = new THREE.Vector3().subVectors(b, a), L = d.length(), g = new THREE.CylinderGeometry(r, r, L, 5); g.applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()))); g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2); return g; };
  const lbox = (x0, y0, z0, x1, y1, z1) => boxG([x0, y0, z0], [x1, y1, z1], 1); // caja en coordenadas locales (x hacia fuera, z de lado)
  const tri = (w, h, d) => { const sh = new THREE.Shape(); sh.moveTo(-w / 2, 0); sh.lineTo(w / 2, 0); sh.lineTo(0, h); sh.lineTo(-w / 2, 0); return new THREE.ExtrudeGeometry(sh, { depth: d, bevelEnabled: false }).translate(0, 0, -d / 2).rotateY(Math.PI / 2); };
  {
    const [tx, tz] = TW, P = { stone: [], white: [], iron: [], glass: [], dark: [], wood: [], lamp: [], roof: [], patina: [] };
    const put = (key, geo, a = 0, r = 0, y = 0) => P[key].push(xf(geo, tx + Math.cos(a) * r, y, tz + Math.sin(a) * r, -a));
    const lhTex = pixTex(128, (x, y) => {
      const v = 1 - y / 1024, red = (v > 0.2 && v < 0.37) || (v > 0.6 && v < 0.77);
      const st = at(nC, x * 4, y >> 1), n2 = at(nA, x * 4, y >> 1), streak = Math.max(0, at(nC, x * 4, 9) - 0.5) * (0.5 + 0.5 * v) * (0.6 + 0.4 * at(nB, x * 4, y >> 3));
      const k = (0.88 + 0.12 * n2) * (1 - streak * 0.55 - Math.pow(1 - v, 7) * 0.4) - Math.max(0, st - 0.58) * 0.3;
      return red ? [170 * k, 40 * k, 33 * k] : [236 * k, 232 * k, 222 * k];
    }, true, 1024);
    lhTex.repeat.set(3, 1);
    // zócalo cuadrado de sillería con escalón de entrada
    const plinth = GB(); plinth.box([tx - 4.3, 14.1, tz - 4.3], [tx + 4.3, PLINTH - 0.16, tz + 4.3], 2.4); plinth.box([tx - 4.4, PLINTH - 0.16, tz - 4.4], [tx + 4.4, PLINTH, tz + 4.4], 2.4); plinth.box([tx + 4.3, 14.1, tz - 1.1], [tx + 5.0, 14.85, tz + 1.1], 2.4);
    P.stone.push(plinth.geo());
    // fuste: perfil con pie acampanado
    const H0 = PLINTH, H1 = TB - 1.15, rAt = (h) => { const t = clamp((h - H0) / (H1 - H0), 0, 1); return 2.6 + 0.72 * Math.pow(1 - t, 1.3) + 0.28 * Math.exp(-(h - H0) * 2.5); };
    const prof = []; for (let k = 0; k <= 48; k++) { const h = H0 + (H1 - H0) * k / 48; prof.push(new THREE.Vector2(rAt(h), h)); }
    prof.push(new THREE.Vector2(2.68, TB - 0.6), new THREE.Vector2(2.75, TB));
    const shaft = mesh(new THREE.LatheGeometry(prof, 72), S({ map: lhTex, normalMap: RT("plaster_n"), normalScale: new THREE.Vector2(0.6, 0.6), roughness: 0.62 })); shaft.position.set(tx, 0, tz); world.add(shaft);
    // portal de entrada hacia la meseta (+x): pilastras, dintel, cornisa y frontón
    put("stone", lbox(3.2, H0, -1.2, 3.9, H0 + 0.25, 1.2));
    for (const s of [-1, 1]) put("stone", lbox(3.2, H0 + 0.25, s > 0 ? 0.7 : -1.1, 3.9, H0 + 2.75, s > 0 ? 1.1 : -0.7));
    put("stone", lbox(3.2, H0 + 2.75, -1.15, 3.92, H0 + 3.15, 1.15));
    put("stone", lbox(3.15, H0 + 3.15, -1.3, 4.0, H0 + 3.3, 1.3));
    put("stone", xf(tri(2.6, 0.75, 0.6), 3.62, H0 + 3.3, 0));
    put("wood", lbox(3.25, H0 + 0.25, -0.7, 3.62, H0 + 2.75, 0.7));
    for (const z of [-0.35, 0.35]) put("iron", lbox(3.62, H0 + 1.3, z - 0.03, 3.66, H0 + 1.4, z + 0.03));
    put("lamp", lbox(3.95, H0 + 2.2, -0.12, 4.15, H0 + 2.55, 0.12));
    // ventanas que suben en espiral con la escalera
    for (const [h, a] of [[18.6, 0.95], [21.6, 2.85], [24.6, 4.7], [27.6, 0.3]]) {
      const r = rAt(h);
      P.dark.push(xf(lbox(-0.04, -0.62, -0.32, 0.03, 0.62, 0.32), tx + Math.cos(a) * r, h, tz + Math.sin(a) * r, -a));
      P.stone.push(xf(mergeAll([lbox(-0.05, -0.8, -0.5, 0.16, -0.66, 0.5), lbox(-0.05, 0.66, -0.46, 0.12, 0.84, 0.46), lbox(-0.05, -0.66, -0.46, 0.1, 0.66, -0.32), lbox(-0.05, -0.66, 0.32, 0.1, 0.66, 0.46)]), tx + Math.cos(a) * r, h, tz + Math.sin(a) * r, -a));
      P.white.push(xf(mergeAll([lbox(0.0, -0.02, -0.32, 0.05, 0.02, 0.32), lbox(0.0, -0.62, -0.02, 0.05, 0.62, 0.02)]), tx + Math.cos(a) * r, h, tz + Math.sin(a) * r, -a));
    }
    // ménsulas de granito y anillo de la galería
    const cs = new THREE.Shape(); cs.moveTo(0, 0); cs.lineTo(0, 1.4); cs.lineTo(1.6, 1.4); cs.lineTo(1.6, 1.12); cs.quadraticCurveTo(0.7, 1.0, 0.12, 0); cs.lineTo(0, 0);
    const corbel = new THREE.ExtrudeGeometry(cs, { depth: 0.3, bevelEnabled: false, curveSegments: 6 }).translate(0, 0, -0.15);
    for (let i = 0; i < 28; i++) { const a = i / 28 * TAU; put("stone", corbel.clone(), a, 2.6, TB - 1.4); }
    P.stone.push(xf(new THREE.CylinderGeometry(4.25, 4.18, 0.42, 72), tx, TB + 0.19, tz), xf(new THREE.CylinderGeometry(2.9, 2.75, 0.3, 48), tx, TB - 0.15, tz));
    // baranda de hierro: balaustres, montantes con remate y tres pasamanos
    for (let i = 0; i < 84; i++) { const a = i / 84 * TAU, big = i % 7 === 0, r = 4.08; P.iron.push(xf(new THREE.CylinderGeometry(big ? 0.045 : 0.022, big ? 0.05 : 0.022, 1.1, 6), tx + Math.cos(a) * r, BAL + 0.55, tz + Math.sin(a) * r)); if (big) P.iron.push(xf(new THREE.SphereGeometry(0.07, 8, 6), tx + Math.cos(a) * r, BAL + 1.18, tz + Math.sin(a) * r)); }
    for (const [h, rr] of [[1.1, 0.05], [0.62, 0.022], [0.14, 0.022]]) P.iron.push(xf(new THREE.TorusGeometry(4.08, rr, 6, 120), tx, BAL + h, tz, 0, 1, 1, 1, Math.PI / 2));
    // sala de guardia con puertita a la galería y respiraderos
    P.stone.push(xf(new THREE.CylinderGeometry(2.14, 2.14, 0.2, 48), tx, BAL + 0.1, tz));
    P.white.push(xf(new THREE.CylinderGeometry(2.0, 2.05, 1.15, 48), tx, BAL + 0.775, tz));
    P.iron.push(xf(new THREE.CylinderGeometry(2.2, 2.04, 0.16, 48), tx, BAL + 1.42, tz));
    put("wood", lbox(-0.1, BAL + 0.2, -0.32, 0.06, BAL + 1.28, 0.32), 0, 2.02, 0);
    for (let i = 1; i < 8; i++) put("dark", new THREE.CylinderGeometry(0.08, 0.08, 0.08, 10).rotateZ(Math.PI / 2), i / 8 * TAU, 2.03, BAL + 1.0);
    // linterna: 12 paños de vidrio, montantes, astrágalos en rombo y lente escalonada que brilla
    const L0 = BAL + 1.5, L1 = BAL + 3.5, LR = 1.86, vtx = (k, y) => new THREE.Vector3(tx + LR * Math.sin(k / 12 * TAU), y, tz + LR * Math.cos(k / 12 * TAU));
    const glass = mesh(new THREE.CylinderGeometry(LR - 0.01, LR - 0.01, L1 - L0, 12, 1, true), M.glass, false); glass.position.set(tx, (L0 + L1) / 2, tz); world.add(glass);
    for (let k = 0; k < 12; k++) { P.iron.push(bar(vtx(k, L0), vtx(k, L1), 0.04), bar(vtx(k, L0), vtx(k + 1, L1), 0.018), bar(vtx(k + 1, L0), vtx(k, L1), 0.018)); }
    for (const y of [L0, (L0 + L1) / 2, L1]) P.iron.push(xf(new THREE.TorusGeometry(LR, 0.035, 5, 12), tx, y, tz, 0, 1, 1, 1, Math.PI / 2));
    P.iron.push(xf(new THREE.CylinderGeometry(0.3, 0.42, 0.45, 16), tx, L0 + 0.22, tz));
    for (let k = -4; k <= 4; k++) { const rr = 0.7 * Math.sqrt(1 - (k / 5.2) ** 2); P.lamp.push(xf(new THREE.TorusGeometry(rr, 0.045, 6, 28), tx, L0 + 1.0 + k * 0.13, tz, 0, 1, 1, 1, Math.PI / 2)); }
    P.lamp.push(xf(new THREE.CylinderGeometry(0.42, 0.42, 1.0, 20), tx, L0 + 1.0, tz));
    // cúpula negra con canalón, respiradero de bola y pararrayos
    P.iron.push(xf(new THREE.CylinderGeometry(2.2, 2.2, 0.14, 12), tx, L1 + 0.07, tz));
    const dome = [[2.24, 0], [2.12, 0.16], [1.8, 0.5], [1.25, 0.86], [0.65, 1.08], [0.28, 1.17], [0.001, 1.19]].map(([r, y]) => new THREE.Vector2(r, y));
    P.roof.push(xf(new THREE.LatheGeometry(dome, 48), tx, L1 + 0.14, tz));
    P.roof.push(xf(new THREE.CylinderGeometry(0.13, 0.2, 0.32, 12), tx, L1 + 1.45, tz));
    P.patina.push(xf(new THREE.SphereGeometry(0.3, 16, 12), tx, L1 + 1.78, tz));
    P.iron.push(xf(new THREE.CylinderGeometry(0.018, 0.025, 1.5, 5), tx, L1 + 2.75, tz));
    const MATS = { stone: M.stone, white: M.white, iron: blackIron, dark: voidMat, wood: M.darkWood, lamp: lanternMat, roof: blackIron, patina: M.patina };
    for (const k in MATS) if (P[k].length) world.add(mesh(mergeAll(P[k]), MATS[k], k !== "lamp", true));
  }
  // ---- torre de vigía (este): sillería con talud, cordón, esquinas de piedra clara, saeteras en cruz,
  //      matacanes sobre ménsulas, almenas y garita con brasero en la azotea ----
  let fortFire;
  {
    const tx = -TW[0], tz = -TW[1], gb = GB(), lite = GB(), dark = GB(), wood = GB(), W0 = 3.3, TAL = PLINTH + 3.0;
    // cara de una pirámide truncada (talud) usando las 4 orientaciones
    const frus = (G, y0, y1, a0, a1, s = 2.4) => {
      for (const [ux, uz] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
        const vx = -uz, vz = ux, l = Math.hypot(a0 - a1, y1 - y0), nor = [ux * (y1 - y0) / l, (a0 - a1) / l, uz * (y1 - y0) / l];
        const Q = [[a0, y0, -a0], [a0, y0, a0], [a1, y1, a1], [a1, y1, -a1]];
        G.poly(Q.map(([n, y, t]) => [tx + ux * n + vx * t, y, tz + uz * n + vz * t]), nor, Q.map(([, y, t]) => [t / s, y / s]));
      }
    };
    // en coordenadas de cara: n hacia fuera desde el centro, t a lo largo de la cara
    const fbox = (G, ux, uz, n0, n1, y0, y1, t0, t1, s = 1) => { const vx = -uz, vz = ux, xs = [tx + ux * n0 + vx * t0, tx + ux * n1 + vx * t1], zs = [tz + uz * n0 + vz * t0, tz + uz * n1 + vz * t1]; G.box([Math.min(...xs), y0, Math.min(...zs)], [Math.max(...xs), y1, Math.max(...zs)], s, false); };
    const FACES = [[1, 0], [0, 1], [-1, 0], [0, -1]];
    gb.box([tx - 4.3, 14.1, tz - 4.3], [tx + 4.3, PLINTH - 0.16, tz + 4.3], 2.4);
    lite.box([tx - 4.4, PLINTH - 0.16, tz - 4.4], [tx + 4.4, PLINTH, tz + 4.4], 2.4);
    gb.box([tx - 5.0, 14.1, tz - 1.1], [tx - 4.3, 14.85, tz + 1.1], 2.4);
    frus(gb, PLINTH, TAL, 3.85, W0);
    for (const [ux, uz] of FACES) fbox(lite, ux, uz, W0 - 0.02, W0 + 0.13, TAL, TAL + 0.26, -W0 - 0.13, W0 + 0.13, 2.4);
    gb.box([tx - W0, TAL, tz - W0], [tx + W0, TB - 0.85, tz + W0], 2.4);
    for (const [ux, uz] of FACES) fbox(lite, ux, uz, W0 - 0.02, W0 + 0.1, 23.4, 23.62, -W0 - 0.1, W0 + 0.1, 2.4);
    // piedras de esquina alternadas
    for (let y = TAL + 0.26, k = 0; y < TB - 2.3; y += 0.56, k++) for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const la = k % 2 ? 1.0 : 0.55, lb = k % 2 ? 0.55 : 1.0, ex = W0 + 0.05;
      const xs = [tx + sx * ex, tx + sx * (ex - la)], zs = [tz + sz * ex, tz + sz * (ex - lb)];
      lite.box([Math.min(...xs), y, Math.min(...zs)], [Math.max(...xs), y + 0.5, Math.max(...zs)], 1.2, false);
    }
    // saeteras en cruz con marco de piedra clara
    FACES.forEach(([ux, uz], f) => { for (const [h, t] of [[19.2, f % 2 ? 1.2 : -1.2], [23.0 + 1.7, f % 2 ? -1.0 : 1.0], [27.0, f % 2 ? 1.3 : -1.3]]) {
      if (f === 2 && h < 20) continue;
      fbox(lite, ux, uz, W0, W0 + 0.05, h - 0.95, h + 0.95, t - 0.3, t + 0.3, 1.2);
      fbox(dark, ux, uz, W0 + 0.05, W0 + 0.06, h - 0.78, h + 0.78, t - 0.06, t + 0.06);
      fbox(dark, ux, uz, W0 + 0.05, W0 + 0.06, h - 0.06, h + 0.06, t - 0.24, t + 0.24);
    } });
    // matacanes: ménsulas escalonadas, losa volada y huecos oscuros entre ménsulas
    for (const [ux, uz] of FACES) for (let t = -3.9; t <= 3.91; t += 0.78) {
      fbox(gb, ux, uz, W0 - 0.05, W0 + 0.3, TB - 2.2, TB - 1.75, t - 0.17, t + 0.17, 1.2);
      fbox(gb, ux, uz, W0 - 0.05, W0 + 0.6, TB - 1.75, TB - 1.3, t - 0.17, t + 0.17, 1.2);
      fbox(gb, ux, uz, W0 - 0.05, 4.18, TB - 1.3, TB - 0.85, t - 0.17, t + 0.17, 1.2);
      if (t < 3.8) fbox(dark, ux, uz, W0 + 0.02, 4.0, TB - 0.87, TB - 0.85, t + 0.2, t + 0.58);
    }
    gb.box([tx - 4.2, TB - 0.85, tz - 4.2], [tx + 4.2, BAL, tz + 4.2], 2.4, false);
    // parapeto con almenas y remates
    for (const [ux, uz] of FACES) {
      fbox(gb, ux, uz, 3.96, 4.2, BAL, BAL + 0.6, -4.2, 4.2, 2.4);
      for (let m = 0; m < 6; m++) { const t0 = -4.2 + m * (0.8 + 0.72); fbox(gb, ux, uz, 3.96, 4.2, BAL + 0.6, BAL + 1.42, t0, t0 + 0.8, 1.2); fbox(lite, ux, uz, 3.93, 4.23, BAL + 1.42, BAL + 1.52, t0 - 0.03, t0 + 0.83, 1.2); if (m > 0 && m < 5) fbox(dark, ux, uz, 4.2, 4.21, BAL + 0.75, BAL + 1.25, t0 + 0.35, t0 + 0.45); }
    }
    // portal de entrada hacia el centro del mapa (−x)
    gb.box([tx - 3.9, PLINTH, tz - 1.2], [tx - 3.2, PLINTH + 3.3, tz + 1.2], 2.4);
    lite.box([tx - 3.96, PLINTH + 2.35, tz - 0.85], [tx - 3.9, PLINTH + 2.7, tz + 0.85], 1);
    for (const s of [-1, 1]) lite.box([tx - 3.96, PLINTH, tz + s * 0.65 - 0.17], [tx - 3.9, PLINTH + 2.35, tz + s * 0.65 + 0.17], 1);
    wood.box([tx - 3.93, PLINTH, tz - 0.48], [tx - 3.91, PLINTH + 2.35, tz + 0.48], 1);
    // garita de la escalera: puerta, ventanuco, cornisa y almenitas; el brasero arriba
    gb.box([tx - 1.9, BAL, tz - 1.9], [tx + 1.9, BAL + 3.6, tz + 1.9], 2.4, false);
    lite.box([tx - 2.0, BAL + 3.6, tz - 2.0], [tx + 2.0, BAL + 3.74, tz + 2.0], 1.2, false);
    for (const [ux, uz] of FACES) for (const t of [-1.75, -0.2, 1.35]) fbox(gb, ux, uz, 1.75, 1.97, BAL + 3.74, BAL + 4.24, t, t + 0.4, 1.2);
    lite.box([tx - 1.96, BAL, tz - 0.75], [tx - 1.9, BAL + 2.45, tz - 0.5], 1); lite.box([tx - 1.96, BAL, tz + 0.5], [tx - 1.9, BAL + 2.45, tz + 0.75], 1); lite.box([tx - 1.96, BAL + 2.2, tz - 0.75], [tx - 1.9, BAL + 2.5, tz + 0.75], 1);
    wood.box([tx - 1.93, BAL, tz - 0.5], [tx - 1.91, BAL + 2.2, tz + 0.5], 1);
    dark.box([tx + 1.9, BAL + 1.8, tz - 0.08], [tx + 1.92, BAL + 2.6, tz + 0.08], 1);
    world.add(mesh(gb.geo(), M.stone), mesh(lite.geo(), M.ruin), mesh(dark.geo(), voidMat, false), mesh(wood.geo(), M.darkWood));
    const braz = [xf(new THREE.CylinderGeometry(0.55, 0.32, 0.38, 16), tx, BAL + 4.55, tz)];
    for (let i = 0; i < 3; i++) { const a = i / 3 * TAU; braz.push(bar(new THREE.Vector3(tx + Math.cos(a) * 0.5, BAL + 3.74, tz + Math.sin(a) * 0.5), new THREE.Vector3(tx + Math.cos(a) * 0.2, BAL + 4.4, tz + Math.sin(a) * 0.2), 0.035)); }
    world.add(mesh(mergeAll(braz), blackIron));
    fortFire = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.95, 10), fireMat); fortFire.position.set(tx, BAL + 5.15, tz); world.add(fortFire);
  }
  // ---- casa del farero (enlucido y teja) y cuartel (piedra y pizarra) ----
  function house(cx, cz, rot, wallMat, roofMat) {
    const g = new THREE.Group(), w = GB(), stn = GB(), dk = GB(), gl = GB(), wh = GB(), hx = HOUSE.hx, hz = HOUSE.hz, y0 = 10.3, y1 = 13.7, ridge = 15.5;
    w.box([-hx, y0, -hz], [hx, y1, hz], 2.5);
    stn.box([-hx - 0.08, y0, -hz - 0.08], [hx + 0.08, y0 + 0.75, hz + 0.08], 2.4);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) stn.box([sx * hx - 0.27, y0, sz * hz - 0.27], [sx * hx + 0.27, y1, sz * hz + 0.27], 1.2);
    const roof = GB(), oh = 0.45;
    const rl = Math.hypot(ridge - y1 + 0.15, hz + oh), rn = [(hz + oh) / rl, (ridge - y1 + 0.15) / rl];
    for (const s of [-1, 1]) roof.poly([[-hx - oh, y1 - 0.15, s * (hz + oh)], [hx + oh, y1 - 0.15, s * (hz + oh)], [hx + oh, ridge, 0], [-hx - oh, ridge, 0]], [0, rn[0], s * rn[1]], [[0, 0], [(2 * hx + 2 * oh) / 2.2, 0], [(2 * hx + 2 * oh) / 2.2, rl / 2.2], [0, rl / 2.2]]);
    stn.box([-hx - oh, ridge - 0.08, -0.14], [hx + oh, ridge + 0.1, 0.14], 1.2);
    for (const s of [-1, 1]) w.poly([[s * hx, y1, -hz], [s * hx, y1, hz], [s * hx, ridge - 0.2, 0]], [s, 0, 0], [[0, 0], [hz * 2 / 2.5, 0], [hz / 2.5, (ridge - y1) / 2.5]]);
    stn.box([hx * 0.45 - 0.35, ridge - 0.9, -0.35], [hx * 0.45 + 0.35, ridge + 0.9, 0.35], 1.2);
    dk.box([-0.55, y0 + 0.02, -hz - 0.06], [0.55, y0 + 2.2, -hz + 0.02], 1);
    for (const [a2, b2] of [[[-0.7, y0 + 2.2], [0.7, y0 + 2.35]], [[-0.7, y0], [-0.55, y0 + 2.2]], [[0.55, y0], [0.7, y0 + 2.2]]]) wh.box([a2[0], a2[1], -hz - 0.1], [b2[0], b2[1], -hz + 0.02], 1);
    stn.box([-0.9, y0, -hz - 0.7], [0.9, y0 + 0.18, -hz], 1);
    const win = (x, z, ax, s) => { // vidrio, marco blanco y postigos
      const yy = y0 + 1.1, o = (d) => s * d;
      if (ax === 2) {
        gl.box([x - 0.45, yy, z - 0.04], [x + 0.45, yy + 1.1, z + 0.04], 1);
        for (const [a2, b2] of [[[x - 0.55, yy - 0.1], [x + 0.55, yy]], [[x - 0.55, yy + 1.1], [x + 0.55, yy + 1.2]], [[x - 0.55, yy], [x - 0.45, yy + 1.1]], [[x + 0.45, yy], [x + 0.55, yy + 1.1]], [[x - 0.03, yy], [x + 0.03, yy + 1.1]]]) wh.box([a2[0], a2[1], z + Math.min(o(0.02), o(0.09))], [b2[0], b2[1], z + Math.max(o(0.02), o(0.09))], 1);
        for (const sx of [-1, 1]) dk.box([x + sx * 0.6 - 0.21, yy - 0.05, z + Math.min(o(0.02), o(0.1))], [x + sx * 0.6 + 0.21, yy + 1.15, z + Math.max(o(0.02), o(0.1))], 1);
      } else {
        gl.box([x - 0.04, yy, z - 0.45], [x + 0.04, yy + 1.1, z + 0.45], 1);
        for (const [a2, b2] of [[[z - 0.55, yy - 0.1], [z + 0.55, yy]], [[z - 0.55, yy + 1.1], [z + 0.55, yy + 1.2]], [[z - 0.55, yy], [z - 0.45, yy + 1.1]], [[z + 0.45, yy], [z + 0.55, yy + 1.1]]]) wh.box([x + Math.min(o(0.02), o(0.09)), a2[1], a2[0]], [x + Math.max(o(0.02), o(0.09)), b2[1], b2[0]], 1);
      }
    };
    win(-hx * 0.55, -hz, 2, -1); win(hx * 0.55, -hz, 2, -1); win(-hx * 0.55, hz, 2, 1); win(hx * 0.55, hz, 2, 1); win(-hx, 0, 0, -1); win(hx, 0, 0, 1);
    g.add(mesh(w.geo(), wallMat), mesh(stn.geo(), M.stone), mesh(roof.geo(), roofMat), mesh(dk.geo(), M.darkWood), mesh(gl.geo(), M.darkGlass), mesh(wh.geo(), M.white));
    g.position.set(cx, 0, cz); g.rotation.y = rot; world.add(g);
  }
  house(HOUSE.x, HOUSE.z, 0, M.plaster, M.tile);
  house(-HOUSE.x, -HOUSE.z, Math.PI, M.stone, M.slate);

  // ---- templo en ruinas: basamento con gradas, columnas acanaladas (enteras y rotas), dintel, muro de bloques y tambores caídos ----
  {
    const parts = [], gb = GB();
    gb.box([-6.1, 14.3, -4.6], [6.1, 14.85, 4.6], 2.4); gb.box([-5.8, 14.85, -4.3], [5.8, 15.1, 4.3], 2.4); gb.box([-5.5, 15.1, -4], [5.5, TEMPLE, 4], 2.4);
    const shaft = (h, broken, seed) => {
      const g = new THREE.CylinderGeometry(0.38, 0.41, h, 32, Math.max(2, Math.round(h * 2))), P = g.attributes.position;
      for (let k = 0; k < P.count; k++) {
        const x = P.getX(k), z = P.getZ(k), y = P.getY(k), a = Math.atan2(z, x), rad = Math.hypot(x, z);
        if (rad < 1e-3) { if (broken && y > h / 2 - 0.01) P.setY(k, y - 0.25 * vn(seed, 3)); continue; }
        const f = 1 - 0.075 * Math.max(0, Math.cos(a * 16)); let yy = y;
        if (broken && y > h / 2 - 0.01) yy = y - 0.5 * vn(a * 2.5 + seed, seed) - 0.1;
        P.setXYZ(k, x * f, yy, z * f);
      }
      g.computeVertexNormals(); return g;
    };
    COLS.forEach(([x, , z, h], i) => {
      const broken = h < 6, sh = h - (broken ? 0 : 0.55) - 0.3;
      parts.push(xf(shaft(sh, broken, i * 3.1), x, TEMPLE + 0.3 + sh / 2, z));
      gb.box([x - 0.55, TEMPLE, z - 0.55], [x + 0.55, TEMPLE + 0.2, z + 0.55], 1);
      parts.push(xf(new THREE.TorusGeometry(0.42, 0.07, 6, 24).rotateX(Math.PI / 2), x, TEMPLE + 0.26, z));
      if (!broken) { parts.push(xf(new THREE.CylinderGeometry(0.58, 0.4, 0.3, 24), x, TEMPLE + h - 0.4, z)); gb.box([x - 0.62, TEMPLE + h - 0.25, z - 0.62], [x + 0.62, TEMPLE + h, z + 0.62], 1); }
    });
    for (const s of [1, -1]) {
      gb.box([s > 0 ? -5.1 : 1.05, TEMPLE + 6.2, s > 0 ? -3.75 : 2.85], [s > 0 ? -1.05 : 5.1, TEMPLE + 6.75, s > 0 ? -2.85 : 3.75], 1.5);
      gb.box([s > 0 ? -5.15 : 1.0, TEMPLE + 6.75, s > 0 ? -3.8 : 2.8], [s > 0 ? -1.0 : 5.15, TEMPLE + 7.0, s > 0 ? -2.8 : 3.8], 1.5);
      for (let c = 0; c < 4; c++) for (let b = 0; b < 5; b++) {
        if (c === 3 && b !== 1 && b !== 2) continue;
        if (c === 2 && b === 4) continue;
        const x0 = Math.max(-3.4, -3.4 + b * 0.75 - (c % 2) * 0.37), x1 = Math.min(-0.4, x0 + 0.73), y = TEMPLE + c * 0.4;
        if (x1 - x0 < 0.25) continue;
        if (s > 0) gb.box([x0, y, 1.1], [x1, y + 0.39, 1.6], 1); else gb.box([-x1, y, -1.6], [-x0, y + 0.39, -1.1], 1);
      }
      parts.push(xf(shaft(1.1, false, 7), s * 3.0, TEMPLE + 0.42, s * 2.3, 0, 1, 1, 1, 0, Math.PI / 2));
    }
    let s3 = 17; const r3 = () => (s3 = s3 * 16807 % 2147483647) / 2147483647;
    for (let i = 0; i < 14; i++) { const a = r3() * TAU, d = 6.5 + r3() * 2.5, x = Math.cos(a) * d * 1.05, z = Math.sin(a) * d * 0.8; for (const s of [1, -1]) { const y = Hs(s * x, s * z); if (y < 10.5) continue; parts.push(xf(boxG([-0.4, -0.2, -0.3], [0.4, 0.2, 0.3]), s * x, y + 0.1, s * z, r3() * 3, 0.6 + r3() * 0.8, 0.7 + r3() * 0.6, 0.6 + r3() * 0.8, (r3() - 0.5) * 0.4, (r3() - 0.5) * 0.4)); } }
    world.add(mesh(mergeAll([gb.geo(), ...parts]), M.ruin));
  }

  // ---- puentes colgantes: tablones irregulares, cuerdas con catenaria, tirantes y postes de anclaje ----
  {
    const pl = [], ropes = [], posts = [];
    const rope = (pts, r = 0.035) => ropes.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), Math.max(8, pts.length * 2), r, 5));
    for (const B of BRIDGES) {
      let s = Math.round(B.z * 100) + 500; const r = () => (s = s * 16807 % 2147483647) / 2147483647;
      for (const [x, y] of B.planks) pl.push(xf(boxG([-0.2, -0.07, -1.08], [0.2, 0, 1.08], 1), x + (r() - 0.5) * 0.05, y, B.z + (r() - 0.5) * 0.08, (r() - 0.5) * 0.04, 1, 1, 1, (r() - 0.5) * 0.04, 0));
      const yAt = (x) => { const t = clamp((x - B.xa) / (B.xb - B.xa), 0, 1); return B.h - B.sag * 4 * t * (1 - t); };
      for (const sd2 of [-1, 1]) {
        const top = [], low = [];
        for (let x = B.xa; x <= B.xb + 1e-6; x += 1) { top.push(new THREE.Vector3(x, yAt(x) + 1.1 - 0.15 * Math.sin((x - B.xa) / (B.xb - B.xa) * Math.PI), B.z + sd2 * 1.12)); low.push(new THREE.Vector3(x, yAt(x) - 0.04, B.z + sd2 * 1.1)); }
        rope(top, 0.045); rope(low, 0.035);
        for (let k = 1; k < top.length - 1; k++) rope([top[k], low[k]], 0.02);
        for (const x of [B.xa + 0.3, B.xb - 0.3]) posts.push(xf(new THREE.CylinderGeometry(0.16, 0.2, 2.0, 8), x, yAt(x) + 0.5, B.z + sd2 * 1.3));
      }
      for (const x of [B.xa + 0.3, B.xb - 0.3]) posts.push(xf(boxG([-0.12, -0.12, -1.45], [0.12, 0.12, 1.45], 1), x, yAt(x) + 1.25, B.z));
    }
    world.add(mesh(mergeAll(pl), M.wood), mesh(mergeAll(ropes), M.rope), mesh(mergeAll(posts), M.darkWood));
  }
  // ---- muelles: tablas, largueros, pilotes con arriostrado, escalera al agua, bolardos, barriles, farol y un bote ----
  const boats = [];
  function pier(s) {
    const T = (x, z) => [s * x, s * z], deck = [], beams = [], posts = [], misc = [];
    for (let z = PIER.z1; z > PIER.z0 + 0.01; z -= 0.27) { const [x, zz] = T((PIER.x0 + PIER.x1) / 2, z - 0.13); deck.push(xf(boxG([-1.2, -0.06, -0.12], [1.2, 0, 0.12], 1), x, PIER.top, zz, (rr() - 0.5) * 0.02)); }
    for (let x = PIER.end[0]; x < PIER.end[1] - 0.01; x += 0.27) { const [xx, zz] = T(x + 0.13, (PIER.end[2] + PIER.end[3]) / 2); deck.push(xf(boxG([-0.12, -0.06, -1.5], [0.12, 0, 1.5], 1), xx, PIER.top, zz)); }
    for (const x of [PIER.x0 + 0.15, PIER.x1 - 0.15]) { const [xx, zz] = T(x, (PIER.z0 + PIER.z1) / 2); beams.push(xf(boxG([-0.1, -0.32, (PIER.z0 - PIER.z1) / 2], [0.1, -0.06, (PIER.z1 - PIER.z0) / 2], 1), xx, PIER.top, zz)); }
    for (const [x, z] of POSTS) { const [xx, zz] = T(x, z), y0 = Math.min(Hs(x, z), PIER.top - 0.3) - 0.3; posts.push(xf(new THREE.CylinderGeometry(0.15, 0.17, PIER.top - 0.2 - y0, 8), xx, (PIER.top - 0.2 + y0) / 2, zz)); }
    for (let z = PIER.z1 - 1; z > PIER.z0 + 1; z -= 2.5) { const y0 = Math.max(Hs(PIER.x0, z), 1) + 0.5, [xx, zz] = T((PIER.x0 + PIER.x1) / 2, z); beams.push(xf(boxG([-1.3, -0.06, -0.05], [1.3, 0.06, 0.05], 1), xx, (y0 + PIER.top - 0.4) / 2, zz, 0, 1, 1, 1, 0, s * Math.atan2(PIER.top - 0.4 - y0, 2.4))); }
    { const [xx, zz] = T(PIER.cx, PIER.z0 - 0.15); for (let k = 0; k < 7; k++) misc.push(xf(boxG([-0.4, -0.03, -0.05], [0.4, 0.03, 0.05], 1), xx, PIER.top - 0.4 - k * 0.45, zz)); for (const dx of [-0.42, 0.42]) { const [x2, z2] = T(PIER.cx + dx, PIER.z0 - 0.15); misc.push(xf(boxG([-0.04, -1.8, -0.04], [0.04, 0.4, 0.04], 1), x2, PIER.top - 1.4, z2)); } }
    for (const [x, z] of [[PIER.end[0] + 0.3, PIER.end[3] - 0.2], [PIER.end[1] - 0.3, PIER.end[3] - 0.2], [PIER.cx - 1.0, PIER.z1 - 3], [PIER.cx + 1.0, PIER.z1 - 9]]) { const [xx, zz] = T(x, z); misc.push(xf(new THREE.CylinderGeometry(0.16, 0.2, 0.55, 10), xx, PIER.top + 0.27, zz)); }
    const barrels = [];
    for (const [x, z] of [[PIER.cx + 1.8, PIER.z0 + 2.0], [PIER.cx + 2.4, PIER.z0 + 1.4], [PIER.cx - 1.8, PIER.z0 + 0.6]]) { const [xx, zz] = T(x, z); barrels.push(xf(new THREE.CylinderGeometry(0.32, 0.28, 0.85, 14), xx, PIER.top + 0.43, zz)); }
    const [lx, lz] = T(PIER.cx + 1, PIER.z1 - 1); misc.push(xf(new THREE.CylinderGeometry(0.07, 0.09, 2.6, 8), lx, PIER.top + 1.3, lz));
    const lamp = mesh(new THREE.BoxGeometry(0.3, 0.42, 0.3), lanternMat, false); lamp.position.set(lx, PIER.top + 2.75, lz); world.add(lamp);
    world.add(mesh(mergeAll(deck), M.plank), mesh(mergeAll(beams), M.darkWood), mesh(mergeAll(posts), M.darkWood), mesh(mergeAll(misc), M.darkWood), mesh(mergeAll(barrels), M.wood));
    // bote de remos amarrado al final del muelle
    const bg = new THREE.Group(), hullP = [];
    const bw = (u) => 0.75 * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(u) * 1.0, 2.4)), 0.55);
    for (let i = 0; i <= 24; i++) { const u = -1 + i / 12; if (u > 1) break; for (let j = 0; j <= 6; j++) { const t = j / 6; hullP.push([u * 2.1, -0.45 + t * 0.7 + 0.12 * u * u, bw(u) * Math.pow(Math.sin(t * Math.PI / 2), 0.6)]); } }
    const P = [], I = [], U = [];
    for (const sdd of [-1, 1]) { const base = P.length / 3; hullP.forEach(([x, y, z]) => { P.push(x, y, sdd * z); U.push(x / 1.5, y / 0.3); }); for (let i = 0; i < 24; i++) for (let j = 0; j < 6; j++) { const a = base + i * 7 + j; I.push(a, a + 7, a + 1, a + 1, a + 7, a + 8); } }
    const hg = new THREE.BufferGeometry(); hg.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); hg.setAttribute("uv", new THREE.Float32BufferAttribute(U, 2)); hg.setIndex(I); hg.computeVertexNormals();
    bg.add(mesh(hg, S({ map: REAL ? turn(RT("hull_d")) : hullTex, normalMap: REAL ? turn(RT("hull_n")) : null, color: lin(0xd8d0c0), side: THREE.DoubleSide, roughness: 0.8 })));
    for (const x of [-0.9, 0, 0.9]) bg.add(mesh(xf(boxG([-0.12, -0.03, -0.62], [0.12, 0.03, 0.62], 1), x, 0.05, 0), M.wood));
    bg.add(mesh(xf(new THREE.CylinderGeometry(0.03, 0.03, 2.4, 5), 0.2, 0.15, 0.3, 0.2, 1, 1, 1, 0, Math.PI / 2 - 0.1), M.wood));
    const [bx, bz] = T(PIER.end[1] + 1.7, PIER.z0 + 1.5); bg.position.set(bx, WS + 0.12, bz); bg.rotation.y = s > 0 ? 0.25 : Math.PI + 0.25; world.add(bg); boats.push(bg);
  }
  pier(1); pier(-1);


  // ---- galeón hundido (50 m): casco de tablas con algas y lapas bajo el agua, boquetes, cubierta, castillos, mástiles rotos, jarcia y cañones ----
  const UPV = new THREE.Vector3(0, 1, 0);
  const rod = (a, b, r0, r1 = r0, seg = 6) => {
    const A = new THREE.Vector3(...a), d = new THREE.Vector3(...b).sub(A), len = d.length();
    const g = new THREE.CylinderGeometry(r1, r0, len, seg, 1); g.translate(0, len / 2, 0);
    g.applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(UPV, d.normalize()))); g.translate(A.x, A.y, A.z); return g;
  };
  const flipG = (g) => { const I = g.index.array; for (let k = 0; k < I.length; k += 3) { const t = I[k + 1]; I[k + 1] = I[k + 2]; I[k + 2] = t; } g.index.needsUpdate = true; return g; };
  const gilt = S({ color: lin(0x9a7a3a), metalness: 0.5, roughness: 0.55 });
  const mossWood = S({ map: RT("deck_d", plankTex), normalMap: RT("deck_n"), color: lin(REAL ? 0x8a7a68 : 0x7a6a58), roughness: 0.95 }, { moss: 1.0, key: "mw" });
  const shipG = new THREE.Group();
  const ship = (() => {
    const L = SHIP.L2, IN = 0.36, NU = 184, NV = 58, add = (g, m, cast = true) => { const o = mesh(g, m, cast, true); shipG.add(o); return o; };
    const topAt = (lx) => SHIP.bul + (SHIP.qd + 1 - SHIP.bul) * sstep(SHIP.qdX + 0.5, SHIP.qdX - 0.2, lx) + (SHIP.pd - SHIP.qd) * sstep(SHIP.pdX + 0.5, SHIP.pdX - 0.2, lx) + (SHIP.fc + 1 - SHIP.bul) * sstep(SHIP.fcX - 0.3, SHIP.fcX + 0.4, lx);
    const keelAt = (lx) => { const u = lx / L; return SHIP.keel + (u > 0.72 ? Math.pow((u - 0.72) / 0.28, 2) * 5.5 : 0); };
    const secAt = (y, k0, t) => { const a = Math.max(2.9, k0 + 1.4); if (y < a) return Math.pow(Math.sin(clamp((y - k0) / (a - k0), 0, 1) * Math.PI / 2), 0.55); return 1 - 0.06 * Math.pow((y - a) / Math.max(0.1, t - a), 2); };
    const hw = (lx, y) => hullHalf(clamp(lx / L, -1, 1)) * secAt(y, keelAt(lx), topAt(lx));
    const hole = (s, lx, y) => {
      for (const b of BREACH) if (b.s === s) {
        const j = 0.35 + 0.32 * vn(lx * 1.3 + 5, y * 1.1 + b.x0) + 0.2 * vn(lx * 4.1, y * 3.7 + 11);
        const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, ex = (b.x1 - b.x0) / 2 + j, ey = (b.y1 - b.y0) / 2 + j;
        if (Math.pow(Math.abs(lx - cx) / ex, 4) + Math.pow(Math.abs(y - cy) / ey, 4) < 1) return true;
      }
      for (const [px, , s2] of CANNONS) if (s2 === s && Math.abs(lx - px) < 0.38 && Math.abs(y - SHIP.deck - 0.5) < 0.3) return true;
      return false;
    };
    const hullCol = (lx, y, inner) => {
      const n1 = vn(lx * 0.45 + 3, y * 0.7), n2 = vn(lx * 2.3 + 30, y * 2.6), t = topAt(lx);
      let c = [1.3, 1.18, 1.02];
      if (y > t - 0.95 && y < t - 0.3) c = [1.5, 1.14, 0.62];
      if (y < WS + 0.3) {
        c = mix(c, [0.72, 0.9, 0.5], sstep(WS + 0.3, WS - 0.7, y) * (0.5 + 0.5 * n1));
        c = mix(c, [0.5, 0.62, 0.44], sstep(4, 0.8, y) * 0.7);
        if (n2 > 0.66) c = mix(c, [1.5, 1.45, 1.3], Math.min(1, (n2 - 0.66) * 3));
      }
      const salt = Math.max(0, 1 - Math.abs(y - WS - 0.15) / 0.35); if (salt > 0) c = mix(c, [1.75, 1.7, 1.6], salt * 0.5 * (0.5 + 0.5 * n2));
      const g = 0.8 + 0.32 * vn(lx * 0.3 + 9, y * 0.35);
      return c.map((v) => v * g * (inner ? 0.5 : 1));
    };
    // casco: dos capas (fuera y dentro, 32 cm de grueso) y los cantos rotos donde hay boquete o porta
    const P = [], U = [], C = [], I = [];
    const cellY = (i, j, f = 0.5) => { const lx = -L + (i + f) / NU * 2 * L, k0 = keelAt(lx); return [lx, k0 + (j + f) / NV * (topAt(lx) - k0)]; };
    const vtx = (lx, y, z, col) => { P.push(lx, y, z); U.push(lx / 6, y / 3.9); C.push(...col); return P.length / 3 - 1; };
    for (const s of [-1, 1]) {
      const grid = [false, true].map((inner) => {
        const base = P.length / 3;
        for (let j = 0; j <= NV; j++) for (let i = 0; i <= NU; i++) { const [lx, y] = cellY(i, j, 0); vtx(lx, y, s * Math.max(0, hw(lx, y) - (inner ? IN : 0)), hullCol(lx, y, inner)); }
        return base;
      });
      const R = NU + 1, isHole = (i, j) => i >= 0 && j >= 0 && i < NU && j < NV && hole(s, ...cellY(i, j));
      for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) {
        if (isHole(i, j)) continue;
        grid.forEach((b, inner) => {
          const a = b + j * R + i, want = inner ? -s : s;
          if (want > 0) I.push(a, a + 1, a + R, a + 1, a + R + 1, a + R); else I.push(a, a + R, a + 1, a + 1, a + R, a + R + 1);
        });
        // canto de madera rota hacia un hueco vecino
        for (const [di, dj, e0, e1] of [[1, 0, [1, 0], [1, 1]], [-1, 0, [0, 0], [0, 1]], [0, 1, [0, 1], [1, 1]], [0, -1, [0, 0], [1, 0]]]) {
          if (!isHole(i + di, j + dj)) continue;
          const q = [];
          for (const [ei, ej] of [e0, e1]) for (const inner of [0, 1]) { const k = grid[inner] + (j + ej) * R + i + ei; q.push(vtx(P[k * 3], P[k * 3 + 1], P[k * 3 + 2], [0.55, 0.45, 0.34])); }
          I.push(q[0], q[1], q[2], q[1], q[3], q[2]);
        }
      }
    }
    // espejo de popa
    const NZ = 14;
    for (const inner of [0, 1]) {
      const base = P.length / 3, lx = -L + inner * IN, k0 = keelAt(-L), t = topAt(-L);
      for (let j = 0; j <= NV; j++) for (let i = 0; i <= NZ; i++) { const y = k0 + j / NV * (t - k0), w = Math.max(0, hw(-L, y) - inner * IN); P.push(lx, y, -w + i / NZ * 2 * w); U.push((-w + i / NZ * 2 * w) / 6, y / 3.9); C.push(...hullCol(-L, y, inner)); }
      for (let j = 0; j < NV; j++) for (let i = 0; i < NZ; i++) { const a = base + j * (NZ + 1) + i, R = NZ + 1; if (inner) I.push(a, a + 1, a + R, a + 1, a + R + 1, a + R); else I.push(a, a + R, a + 1, a + 1, a + R, a + R + 1); }
    }
    const hg = new THREE.BufferGeometry();
    hg.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); hg.setAttribute("uv", new THREE.Float32BufferAttribute(U, 2)); hg.setAttribute("color", new THREE.Float32BufferAttribute(C, 3)); hg.setIndex(I); hg.computeVertexNormals();
    add(hg, M.hull);

    // regala (tapa del borde), cintones y costillas
    const cap = GB(), wale = GB(), ribs = GB(), dark = GB(), wood = GB(), gold = GB(), iron = [], rust = [], ropes = [];
    for (const s of [-1, 1]) for (let lx = -L; lx < L - 0.3; lx += 0.25) {
      const l2 = Math.min(lx + 0.25, L - 0.3), t0 = topAt(lx) + 0.07, t1 = topAt(l2) + 0.07, o0 = hw(lx, t0 - 0.07) + 0.07, o1 = hw(l2, t1 - 0.07) + 0.07, i0 = Math.max(0.05, o0 - IN - 0.14), i1 = Math.max(0.05, o1 - IN - 0.14);
      cap.poly([[lx, t0, s * o0], [l2, t1, s * o1], [l2, t1, s * i1], [lx, t0, s * i0]], [0, 1, 0], [[lx / 3, 0], [l2 / 3, 0], [l2 / 3, 0.1], [lx / 3, 0.1]]);
      cap.poly([[lx, t0 - 0.16, s * o0], [l2, t1 - 0.16, s * o1], [l2, t1, s * o1], [lx, t0, s * o0]], [0, 0, s], [[lx / 3, 0], [l2 / 3, 0], [l2 / 3, 0.05], [lx / 3, 0.05]]);
      cap.poly([[lx, t0 - 0.16, s * i0], [l2, t1 - 0.16, s * i1], [l2, t1, s * i1], [lx, t0, s * i0]], [0, 0, -s], [[lx / 3, 0], [l2 / 3, 0], [l2 / 3, 0.05], [lx / 3, 0.05]]);
    }
    for (const s of [-1, 1]) for (const [wy, wx0, wx1] of [[5.7, -L, L * 0.93], [6.75, -L, L * 0.9], [SHIP.qd - 0.15, -L, SHIP.qdX - 0.7], [SHIP.pd - 0.3, -L, SHIP.pdX - 0.7], [SHIP.fc + 0.3, SHIP.fcX + 0.7, L * 0.86]]) for (let lx = wx0; lx < wx1 - 1e-6; lx += 0.25) {
      const l2 = lx + 0.25, a = hw(lx, wy) + 0.02, b = hw(l2, wy) + 0.02, o = 0.13, h = 0.12;
      wale.poly([[lx, wy - h, s * (a + o)], [l2, wy - h, s * (b + o)], [l2, wy + h, s * (b + o)], [lx, wy + h, s * (a + o)]], [0, 0, s], [[lx / 3, 0], [l2 / 3, 0], [l2 / 3, 0.1], [lx / 3, 0.1]]);
      for (const sg of [-1, 1]) wale.poly([[lx, wy + sg * h, s * a], [l2, wy + sg * h, s * b], [l2, wy + sg * h, s * (b + o)], [lx, wy + sg * h, s * (a + o)]], [0, sg, 0], [[lx / 3, 0], [l2 / 3, 0], [l2 / 3, 0.05], [lx / 3, 0.05]]);
    }
    for (const s of [-1, 1]) for (let lx = -L + 0.8; lx < L - 2; lx += 1.2) {
      for (let y = 1.0; y < topAt(lx) - 0.35; y += 0.35) {
        const y2 = Math.min(y + 0.35, topAt(lx) - 0.35); if (hole(s, lx, (y + y2) / 2) || hole(s, lx - 0.1, y) || hole(s, lx + 0.1, y2)) continue;
        const w0 = hw(lx, y) - IN, w1 = hw(lx, y2) - IN, d = 0.15;
        if (w0 < 0.4) continue;
        ribs.poly([[lx - 0.1, y, s * (w0 - d)], [lx + 0.1, y, s * (w0 - d)], [lx + 0.1, y2, s * (w1 - d)], [lx - 0.1, y2, s * (w1 - d)]], [0, 0, -s], [[0, y / 2], [0.1, y / 2], [0.1, y2 / 2], [0, y2 / 2]]);
        for (const sx of [-1, 1]) ribs.poly([[lx + sx * 0.1, y, s * w0], [lx + sx * 0.1, y, s * (w0 - d)], [lx + sx * 0.1, y2, s * (w1 - d)], [lx + sx * 0.1, y2, s * w1]], [sx, 0, 0], [[0, y / 2], [0.08, y / 2], [0.08, y2 / 2], [0, y2 / 2]]);
      }
    }
    // tablones: bodega, cubierta (con escotilla y hueco roto), techo de la bodega, alcázar y castillo de proa
    const plankShape = (x0, x1, y, holes, up, inset = IN - 0.02) => {
      const pts = [];
      for (let lx = x0; lx <= x1 + 1e-6; lx += 0.5) pts.push(new THREE.Vector2(lx, -Math.max(0.05, hw(lx, y) - inset)));
      for (let lx = x1; lx >= x0 - 1e-6; lx -= 0.5) pts.push(new THREE.Vector2(lx, Math.max(0.05, hw(lx, y) - inset)));
      const sh = new THREE.Shape(pts);
      for (const h of holes) sh.holes.push(new THREE.Path([new THREE.Vector2(h.x0, h.z0), new THREE.Vector2(h.x1, h.z0), new THREE.Vector2(h.x1, h.z1), new THREE.Vector2(h.x0, h.z1)]));
      const g = new THREE.ShapeGeometry(sh), Pp = g.attributes.position, Uv = g.attributes.uv;
      for (let k = 0; k < Pp.count; k++) { const a = Pp.getX(k), b = Pp.getY(k); Pp.setXYZ(k, a, y, b); Uv.setXY(k, a / 4, b / 2); }
      if (up) flipG(g); g.computeVertexNormals(); return g;
    };
    const deckMat = S({ map: RT("deck_d", plankTex), normalMap: RT("deck_n"), color: lin(REAL ? 0xe2d6c4 : 0xcfc2ae), roughness: 0.88 });
    add(plankShape(-L + 0.2, L - 4, 1.0, [], true), M.darkWood);
    add(mergeAll([plankShape(SHIP.qdX, SHIP.fcX, SHIP.deck, [HATCH, DHOLE], true), plankShape(SHIP.pdX, SHIP.qdX, SHIP.qd, [], true), plankShape(-L, SHIP.pdX, SHIP.pd, [], true), plankShape(SHIP.fcX, L - 0.5, SHIP.fc, [], true)]), deckMat);
    add(plankShape(-L + 0.2, L - 1, DK0, [HATCH, DHOLE], false), M.darkWood, false);
    for (const h of [HATCH, DHOLE]) { // canto de la cubierta alrededor de los huecos
      dark.box([h.x0 - 0.02, DK0, h.z0 - 0.02], [h.x1 + 0.02, SHIP.deck - 0.02, h.z0], 1); dark.box([h.x0 - 0.02, DK0, h.z1], [h.x1 + 0.02, SHIP.deck - 0.02, h.z1 + 0.02], 1);
      dark.box([h.x0 - 0.02, DK0, h.z0], [h.x0, SHIP.deck - 0.02, h.z1], 1); dark.box([h.x1, DK0, h.z0], [h.x1 + 0.02, SHIP.deck - 0.02, h.z1], 1);
    }
    let s5 = 77; const r5 = () => (s5 = s5 * 16807 % 2147483647) / 2147483647;
    for (let k = 0; k < 11; k++) { // tablas rotas colgando hacia el hueco
      const z = DHOLE.z0 + 0.12 + k * 0.24, fromA = k % 2 === 0, len = 0.25 + r5() * 0.6;
      const g = xf(boxG([0, -0.07, -0.11], [len, 0, 0.11], 1), fromA ? DHOLE.x0 : DHOLE.x1, SHIP.deck - 0.01, z, fromA ? 0 : Math.PI, 1, 1, 1, 0, -(0.15 + r5() * 0.5));
      rust.push(g);
    }
    add(mergeAll(rust.splice(0)), deckMat);
    // vigas bajo la cubierta (no cruzan los huecos)
    for (let lx = -L + 1.4; lx < L - 2; lx += 1.2) {
      const w = hw(lx, DK0 - 0.1) - IN - 0.05; if (w < 0.6) continue;
      let segs = [[-w, w]];
      for (const h of [HATCH, DHOLE]) if (lx + 0.12 > h.x0 && lx - 0.12 < h.x1) segs = segs.flatMap(([a, b]) => [[a, Math.min(b, h.z0)], [Math.max(a, h.z1), b]]).filter(([a, b]) => b - a > 0.1);
      for (const [a, b] of segs) dark.box([lx - 0.13, DK0 - 0.3, a], [lx + 0.13, DK0, b], 1);
    }
    // mamparos del alcázar, de la toldilla y del castillo, con puertas, ventanas y balaustradas
    const bulk = (x, y0, y1, nx) => { const w0 = hw(x, y0) - IN, w1 = hw(x, y1) - IN; wood.poly([[x, y0, -w0], [x, y0, w0], [x, y1, w1], [x, y1, -w1]], [nx, 0, 0], [[-w0 / 2, y0 / 2], [w0 / 2, y0 / 2], [w1 / 2, y1 / 2], [-w1 / 2, y1 / 2]]); return w1; };
    const wq = bulk(SHIP.qdX, SHIP.deck, SHIP.qd, 1), wp = bulk(SHIP.pdX, SHIP.qd, SHIP.pd, 1), wf = bulk(SHIP.fcX, SHIP.deck, SHIP.fc, -1);
    const door = (x, y, z, d) => { dark.box([x - 0.04, y, z - 0.5], [x + 0.03, y + 2.05, z + 0.5], 1); gold.box([x - d * 0.01, y + 2.05, z - 0.62], [x + d * 0.07, y + 2.22, z + 0.62], 1); for (const sz of [-1, 1]) gold.box([x - d * 0.01, y, z + sz * 0.5 - 0.06], [x + d * 0.05, y + 2.05, z + sz * 0.5 + 0.06], 1); };
    const win = (x, y, z, d) => { dark.box([x - 0.03, y, z - 0.35], [x + 0.03, y + 0.75, z + 0.35], 1); for (const [a2, b2] of [[[y - 0.08, z - 0.45], [y, z + 0.45]], [[y + 0.75, z - 0.45], [y + 0.85, z + 0.45]], [[y, z - 0.45], [y + 0.75, z - 0.35]], [[y, z + 0.35], [y + 0.75, z + 0.45]], [[y, z - 0.03], [y + 0.75, z + 0.03]]]) gold.box([x, a2[0], a2[1]], [x + d * 0.06, b2[0], b2[1]], 1); };
    for (const z of [-3.6, 3.6]) door(SHIP.qdX, SHIP.deck, z, 1);
    for (const z of [-5.0, -2.2, 2.2, 5.0]) win(SHIP.qdX, SHIP.deck + 1.0, z, 1);
    door(SHIP.pdX, SHIP.qd, -1.6, 1); for (const z of [-3.8, 0.6]) win(SHIP.pdX, SHIP.qd + 1.0, z, 1);
    for (const z of [-2.6, 2.6]) door(SHIP.fcX, SHIP.deck, z, -1);
    const rail = (x, y, w, dir, gaps) => {
      for (let z = -w + 0.15; z <= w - 0.1; z += 0.42) { if (gaps.some(([a2, b2]) => z > a2 && z < b2)) continue; iron.push(xf(new THREE.CylinderGeometry(0.05, 0.07, 0.75, 6), x + dir * 0.12, y + 0.37, z)); }
      let z0 = -w; for (const [a2, b2] of [...gaps, [w, w]]) { if (a2 - z0 > 0.1) wood.box([x + dir * 0.12 - 0.08, y + 0.75, z0], [x + dir * 0.12 + 0.08, y + 0.85, a2], 1); z0 = b2; }
    };
    rail(SHIP.qdX, SHIP.qd, wq, 1, [[-1.15, 1.15]]); rail(SHIP.pdX, SHIP.pd, wp, 1, [[2.1, 3.7]]); rail(SHIP.fcX, SHIP.fc, wf, -1, [[-1.15, 1.15]]);
    // escaleras (las mismas cajas que usa la física) con pasamanos
    for (const [x0, x1, t] of STEPS_Q) wood.box([x0, SHIP.deck, -1.1], [x1, t, 1.1], 1);
    for (const [x0, x1, t] of STEPS_P) wood.box([x0, SHIP.qd, 2.2], [x1, t, 3.6], 1);
    for (const [x0, x1, t] of STEPS_F) wood.box([x0, SHIP.deck, -1.1], [x1, t, 1.1], 1);
    const hand = [];
    for (const z of [-1.18, 1.18]) { hand.push(rod([SHIP.qdX + 3.9, SHIP.deck + 1.0, z], [SHIP.qdX, SHIP.qd + 0.9, z], 0.04)); hand.push(rod([SHIP.qdX + 3.9, SHIP.deck, z], [SHIP.qdX + 3.9, SHIP.deck + 1.0, z], 0.05)); }
    for (const z of [2.12, 3.68]) { hand.push(rod([SHIP.pdX + 3.9, SHIP.qd + 1.0, z], [SHIP.pdX, SHIP.pd + 0.9, z], 0.04)); hand.push(rod([SHIP.pdX + 3.9, SHIP.qd, z], [SHIP.pdX + 3.9, SHIP.qd + 1.0, z], 0.05)); }
    for (const z of [-1.18, 1.18]) { hand.push(rod([SHIP.fcX - 2.6, SHIP.deck + 1.0, z], [SHIP.fcX, SHIP.fc + 0.9, z], 0.04)); hand.push(rod([SHIP.fcX - 2.6, SHIP.deck, z], [SHIP.fcX - 2.6, SHIP.deck + 1.0, z], 0.05)); }
    // brazola de la escotilla y su rejilla caída a un lado
    for (const [x0, x1, z0, z1] of [[HATCH.x0 - 0.15, HATCH.x0, HATCH.z0 - 0.15, HATCH.z1 + 0.15], [HATCH.x1, HATCH.x1 + 0.15, HATCH.z0 - 0.15, HATCH.z1 + 0.15], [HATCH.x0, HATCH.x1, HATCH.z0 - 0.15, HATCH.z0], [HATCH.x0, HATCH.x1, HATCH.z1, HATCH.z1 + 0.15]]) dark.box([x0, SHIP.deck, z0], [x1, SHIP.deck + 0.3, z1], 1);
    { const gx = HATCH.x1 + 0.6, gz = HATCH.z1 + 0.4; for (let k = 0; k < 8; k++) wood.box([gx + k * 0.28, SHIP.deck, gz], [gx + 0.08 + k * 0.28, SHIP.deck + 0.08, gz + 2.1], 1); for (let k = 0; k < 8; k++) wood.box([gx, SHIP.deck + 0.08, gz + k * 0.28], [gx + 2.1, SHIP.deck + 0.14, gz + 0.06 + k * 0.28], 1); }
    { const gx = SHIP.fcX + 5.5; for (let k = 0; k < 6; k++) wood.box([gx + k * 0.28, SHIP.fc, -0.8], [gx + 0.08 + k * 0.28, SHIP.fc + 0.08, 0.8], 1); for (let k = 0; k < 6; k++) wood.box([gx, SHIP.fc + 0.08, -0.8 + k * 0.3], [gx + 1.5, SHIP.fc + 0.14, -0.74 + k * 0.3], 1); }
    // popa: ventanas del camarote, molduras doradas, faroles
    for (const [y0, y1, zs] of [[SHIP.deck + 0.7, SHIP.deck + 1.75, [-3.3, -1.65, 0, 1.65, 3.3]], [SHIP.qd + 0.6, SHIP.qd + 1.5, [-2.4, -0.8, 0.8, 2.4]]]) for (const z of zs) {
      dark.box([-L - 0.06, y0, z - 0.5], [-L, y1, z + 0.5], 1);
      for (const [a, b] of [[[y0 - 0.1, z - 0.6], [y0, z + 0.6]], [[y1, z - 0.6], [y1 + 0.12, z + 0.6]], [[y0, z - 0.6], [y1, z - 0.5]], [[y0, z + 0.5], [y1, z + 0.6]], [[y0, z - 0.03], [y1, z + 0.03]], [[(y0 + y1) / 2 - 0.03, z - 0.5], [(y0 + y1) / 2 + 0.03, z + 0.5]]]) gold.box([-L - 0.1, a[0], a[1]], [-L - 0.02, b[0], b[1]], 1);
    }
    for (const y of [SHIP.deck + 0.45, SHIP.deck + 2.05, SHIP.qd + 0.35, SHIP.qd + 1.8, SHIP.pd + 0.75]) { const w = hw(-L, y) - 0.05; gold.box([-L - 0.12, y - 0.07, -w], [-L - 0.02, y + 0.07, w], 1); }
    for (const z of [-3.2, 0, 3.2]) { const k = z === 0 ? 1.35 : 1, ty = SHIP.pd + 1; iron.push(rod([-L - 0.2, ty, z], [-L - 0.8, ty + 0.7, z], 0.05)); iron.push(xf(new THREE.CylinderGeometry(0.26 * k, 0.32 * k, 0.14, 8), -L - 0.8, ty + 0.64, z), xf(new THREE.ConeGeometry(0.34 * k, 0.38 * k, 8), -L - 0.8, ty + 0.71 + 0.7 * k, z)); dark.box([-L - 0.8 - 0.25 * k, ty + 0.71, z - 0.25 * k], [-L - 0.8 + 0.25 * k, ty + 0.71 + 0.62 * k, z + 0.25 * k], 1); }
    // ventanas de los camarotes a los lados del castillo de popa
    for (const s of [-1, 1]) for (const [lx, y0] of [[-23.4, SHIP.qd + 0.7], [-21.8, SHIP.qd + 0.7], [-22.6, SHIP.deck + 0.95], [-20.6, SHIP.deck + 0.95], [-18.6, SHIP.deck + 0.95], [-16.6, SHIP.deck + 0.95]]) {
      const y1 = y0 + 0.8, w = Math.max(hw(lx - 0.4, (y0 + y1) / 2), hw(lx + 0.4, (y0 + y1) / 2));
      const zb = (d0, d1) => (s > 0 ? [w + d0, w + d1] : [-w - d1, -w - d0]);
      const [a0, a1] = zb(-0.03, 0.04), [g0, g1] = zb(0.0, 0.08);
      dark.box([lx - 0.35, y0, a0], [lx + 0.35, y1, a1], 1);
      for (const [x0, x1, yy0, yy1] of [[lx - 0.45, lx + 0.45, y0 - 0.1, y0], [lx - 0.45, lx + 0.45, y1, y1 + 0.12], [lx - 0.45, lx - 0.35, y0, y1], [lx + 0.35, lx + 0.45, y0, y1], [lx - 0.03, lx + 0.03, y0, y1]]) gold.box([x0, yy0, g0], [x1, yy1, g1], 1);
    }
    // portas abiertas: tapa colgada de la bisagra
    for (const [lx, , s] of CANNONS) { const hy = SHIP.deck + 0.82, w = hw(lx, hy); ropes.push(xf(boxG([-0.42, -0.66, 0], [0.42, 0, 0.07], 1), lx, hy, s * (w + 0.02), 0, 1, 1, 1, -s * 1.15)); }
    add(mergeAll(ropes.splice(0)), M.darkWood);
    // cañones en sus cureñas (uno volcado)
    CANNONS.forEach(([lx, z, s], k) => {
      const ry = s > 0 ? 0 : Math.PI, tip = k === 6;
      wood.box([lx - 0.4, SHIP.deck + 0.12, z - 0.7], [lx + 0.4, SHIP.deck + 0.5, z + 0.7], 1);
      for (const dz of [-0.48, 0.48]) for (const dx of [-0.44, 0.44]) rust.push(xf(new THREE.CylinderGeometry(0.19, 0.19, 0.1, 12), lx + dx, SHIP.deck + 0.19, z + dz, 0, 1, 1, 1, 0, Math.PI / 2));
      const bar = mergeAll([new THREE.CylinderGeometry(0.12, 0.19, 2.3, 14).rotateX(Math.PI / 2), xf(new THREE.TorusGeometry(0.13, 0.04, 6, 14), 0, 0, 1.12), xf(new THREE.SphereGeometry(0.17, 10, 6), 0, 0, -1.18), xf(new THREE.TorusGeometry(0.2, 0.03, 6, 14), 0, 0, -0.6)]);
      if (tip) rust.push(xf(bar, lx + 0.3, SHIP.deck + 0.19, z - s * 0.2, ry + 0.5, 1, 1, 1, 0.08));
      else rust.push(xf(bar, lx, SHIP.deck + 0.68, z + s * 0.45, ry));
    });
    // cabrestante y timón
    rust.push(xf(new THREE.CylinderGeometry(0.42, 0.5, 0.9, 14), CAPSTAN, SHIP.deck + 0.45, 0), xf(new THREE.CylinderGeometry(0.5, 0.5, 0.12, 14), CAPSTAN, SHIP.deck + 0.95, 0));
    for (const a of [0, Math.PI / 2]) iron.push(xf(boxG([-1.3, -0.05, -0.05], [1.3, 0.05, 0.05], 1), CAPSTAN, SHIP.deck + 0.82, 0, a));
    {
      const [wx, wz] = WHEEL, wy = SHIP.qd + 0.95;
      wood.box([wx - 0.1, SHIP.qd, wz - 0.5], [wx + 0.1, wy - 0.2, wz - 0.4], 1); wood.box([wx - 0.1, SHIP.qd, wz + 0.4], [wx + 0.1, wy - 0.2, wz + 0.5], 1);
      iron.push(xf(new THREE.TorusGeometry(0.62, 0.045, 6, 28), wx, wy, wz, Math.PI / 2), xf(new THREE.CylinderGeometry(0.1, 0.1, 0.25, 10), wx, wy, wz, 0, 1, 1, 1, 0, Math.PI / 2));
      for (let k = 0; k < 8; k++) { const a = k / 8 * TAU; iron.push(rod([wx, wy, wz], [wx, wy + Math.sin(a) * 0.85, wz + Math.cos(a) * 0.85], 0.025, 0.035, 5)); }
      wood.box([wx - 0.5, SHIP.qd, wz - 0.3], [wx - 0.2, SHIP.qd + 1.0, wz + 0.3], 1); // bitácora
    }
    // mástiles: mayor roto a 18 m con su cofa, mesana rota y trinquete partido
    const mast = (x, y0, y1, r, seed) => {
      const h = y1 - y0, g = new THREE.CylinderGeometry(r * 0.82, r, h, 16, Math.max(2, Math.round(h))), Pp = g.attributes.position;
      for (let k = 0; k < Pp.count; k++) { const xx = Pp.getX(k), zz = Pp.getZ(k), yy = Pp.getY(k); if (yy > h / 2 - 0.01 && Math.hypot(xx, zz) > 1e-3) Pp.setY(k, yy - 0.7 * vn(Math.atan2(zz, xx) * 2 + seed, seed)); }
      g.computeVertexNormals(); g.translate(x, y0 + h / 2, 0); return g;
    };
    const masts = MASTS.map(([x, y0, y1, r], k) => mast(x, y0 - 0.1, y1, r, 3 + k * 4));
    masts.push(...hand);
    for (const y of [8.2, 10.6, 13.0, 15.4, 17.8]) iron.push(xf(new THREE.TorusGeometry(0.48, 0.04, 6, 22), 0, y, 0, 0, 1, 1, 1, Math.PI / 2));
    for (const y of [SHIP.pd + 1.5, SHIP.pd + 3.5]) iron.push(xf(new THREE.TorusGeometry(0.36, 0.035, 6, 20), MASTS[1][0], y, 0, 0, 1, 1, 1, Math.PI / 2));
    const TOP = 19.6;
    wood.box([-2.1, TOP, -2.1], [2.1, TOP + 0.24, 2.1], 1);
    for (const sg of [-1, 1]) { wood.box([-2.15, TOP + 0.24, sg * 2.1 - 0.06], [2.15, TOP + 0.8, sg * 2.1 + 0.06], 1); wood.box([sg * 2.1 - 0.06, TOP + 0.24, -2.15], [sg * 2.1 + 0.06, TOP + 0.8, 2.15], 1); dark.box([-1.3, TOP - 0.3, sg * 0.65 - 0.12], [1.3, TOP, sg * 0.65 + 0.12], 1); }
    // verga caída, apoyada en la borda, con la vela rota colgando
    const yA = new THREE.Vector3(-0.3, TOP + 0.4, 0.8), yB = new THREE.Vector3(7.6, SHIP.bul + 0.22, hw(7.6, SHIP.bul) - 0.05), yd = yB.clone().sub(yA).normalize();
    const y0 = yA.clone().addScaledVector(yd, -2.8), y1 = yB.clone().addScaledVector(yd, 4.2);
    masts.push(rod(y0.toArray(), y1.toArray(), 0.26, 0.15, 10));
    {
      const NS = 22, ND = 12, Pp = [], Uu = [], Ii = [];
      for (let i = 0; i <= NS; i++) {
        const t = 0.12 + i / NS * 0.62, top = y0.clone().lerp(y1, t), drop = Math.max(0.3, Math.min(5.6, top.y - SHIP.deck - 0.4));
        for (let j = 0; j <= ND; j++) { const d = j / ND * drop, bil = Math.sin(j / ND * Math.PI) * 0.7 * (0.6 + 0.4 * Math.sin(i * 0.9)); Pp.push(top.x + bil * 0.6, top.y - d - 0.15, top.z - bil + 0.18 * Math.sin(i * 1.7 + j)); Uu.push(i / NS, 1 - j / ND); }
      }
      for (let i = 0; i < NS; i++) for (let j = 0; j < ND; j++) { const a = i * (ND + 1) + j; Ii.push(a, a + ND + 1, a + 1, a + 1, a + ND + 1, a + ND + 2); }
      const sg = new THREE.BufferGeometry(); sg.setAttribute("position", new THREE.Float32BufferAttribute(Pp, 3)); sg.setAttribute("uv", new THREE.Float32BufferAttribute(Uu, 2)); sg.setIndex(Ii); sg.computeVertexNormals();
      add(sg, M.sail);
    }
    masts.push(rod([MASTS[2][0] + 0.3, SHIP.fc + 0.25, -0.8], [MASTS[2][0] + 6.5, 5.3, -8.2], 0.4, 0.33, 10)); // trozo del trinquete caído al agua
    masts.push(rod([L - 3.4, SHIP.fc + 0.4, 0], [L - 3.4 + Math.cos(0.38) * 12.5, SHIP.fc + 0.4 + Math.sin(0.38) * 12.5, 0], 0.36, 0.16, 12)); // bauprés
    masts.push(rod([L - 0.1, keelAt(L - 0.1), 0], [L + 0.55, SHIP.fc + 1.4, 0], 0.2, 0.18, 8)); // roda
    add(mergeAll(masts), REAL ? S({ color: lin(0xb09a86), roughness: 0.85 }, { key: "tri", pre: triPre(RT("hull_d"), RT("hull_n"), 0.45), post: triPost }) : S({ color: lin(0x6e5a44), roughness: 0.85 }));
    // jarcia: obenques con flechastes, estays sueltos
    const shroud = (mx, top, xs, s, ylo) => {
      const pts = xs.map((lx) => { const b = [lx, topAt(lx) - 0.45, s * (hw(lx, topAt(lx) - 0.4) + 0.2)]; iron.push(xf(new THREE.CylinderGeometry(0.13, 0.13, 0.08, 10), b[0], b[1] + 0.55, b[2], 0, 1, 1, 1, Math.PI / 2)); ropes.push(rod(b, [b[0], b[1] + 0.5, b[2]], 0.03)); return [[b[0], b[1] + 0.6, b[2]], [mx, top, s * 0.4]]; });
      for (const [a, b] of pts) ropes.push(rod(a, b, 0.035, 0.03, 5));
      for (let y = ylo; y < top - 0.9; y += 0.42) {
        const q = pts.map(([a, b]) => { const f = (y - a[1]) / (b[1] - a[1]); return [a[0] + (b[0] - a[0]) * f, y, a[2] + (b[2] - a[2]) * f]; });
        for (let k = 0; k < q.length - 1; k++) ropes.push(rod(q[k], q[k + 1], 0.014, 0.014, 4));
      }
    };
    for (const s of [-1, 1]) { shroud(0, TOP - 0.2, [-2.6, -1.3, 0, 1.3, 2.6], s, SHIP.bul + 0.6); shroud(MASTS[1][0], 18.2, [MASTS[1][0] - 1.1, MASTS[1][0], MASTS[1][0] + 1.1], s, SHIP.pd + 1.6); shroud(MASTS[2][0], 13.8, [MASTS[2][0] - 1.0, MASTS[2][0], MASTS[2][0] + 1.0], s, SHIP.fc + 1.6); }
    const hang = (a, b, sag, n = 14) => { const pts = []; for (let k = 0; k <= n; k++) { const f = k / n; pts.push(new THREE.Vector3(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f - sag * 4 * f * (1 - f), a[2] + (b[2] - a[2]) * f)); } ropes.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), n * 2, 0.035, 5)); };
    hang([0, TOP + 0.2, 0], [L - 3, SHIP.fc + 1.6, 0], 2.8); hang([MASTS[1][0], 18.6, 0], [-L + 0.4, SHIP.pd + 1.4, 0.5], 0.9); hang([0.5, TOP + 0.6, -0.8], [4.6, SHIP.bul, -5.6], 1.5); hang(y1.toArray(), [y1.x + 1.8, 5.3, y1.z + 1.6], 0.3, 6);
    add(mergeAll(ropes), M.rope, false);
    // timón (pala) y anclas, cadena hacia el fondo
    { const g = xf(boxG([-1.9, -0.8, -0.2], [0, 9.4, 0.2], 1), -L - 0.12, 0, 0, 0.28); for (const hy of [1.8, 5.0, 8.2]) rust.push(xf(boxG([-0.1, 0, -0.22], [0.14, 0.14, 0.22], 1), -L - 0.1, hy, 0)); add(g, mossWood); }
    // bodega: cofre abierto con monedas, barriles y cajas
    {
      const cx = -4.6, cz = 3.2, ry = 0.45, ch = GB();
      const chest = [xf(boxG([-0.48, 0, -0.3], [0.48, 0.5, 0.3], 1), cx, 1.0, cz, ry), xf(boxG([-0.48, 0, -0.04], [0.48, 0.6, 0.04], 1), cx - Math.sin(ry) * 0.3, 1.5, cz - Math.cos(ry) * 0.3 - 0.02, ry, 1, 1, 1, -0.5)];
      add(mergeAll(chest), M.darkWood);
      const bands = [];
      for (const dx of [-0.36, 0, 0.36]) bands.push(xf(boxG([-0.04, -0.01, -0.31], [0.04, 0.51, 0.31], 1), cx + Math.cos(ry) * dx, 1.0, cz - Math.sin(ry) * dx, ry));
      add(mergeAll(bands), M.iron);
      const coins = [];
      for (let k = 0; k < 70; k++) { const a = r5() * TAU, d = k < 30 ? r5() * 0.25 : 0.4 + r5() * 1.1, ins = k < 30; coins.push(xf(new THREE.CylinderGeometry(0.05, 0.05, 0.015, 10), cx + Math.cos(a) * d, ins ? 1.42 + r5() * 0.06 : 1.01, cz + Math.sin(a) * d * 0.8, r5() * 3, 1, 1, 1, (r5() - 0.5) * 0.6, (r5() - 0.5) * 0.6)); }
      coins.push(xf(new THREE.SphereGeometry(0.42, 16, 8, 0, TAU, 0, Math.PI / 2), cx, 1.33, cz, 0, 1, 0.22, 0.65));
      add(mergeAll(coins), M.gold, false);
      const barrel = new THREE.LatheGeometry(Array.from({ length: 9 }, (_, k) => new THREE.Vector2(0.3 + 0.07 * Math.sin(k / 8 * Math.PI), k / 8 * 0.95)), 14);
      const bl = [], hoops = [];
      for (const [x, z, lying, a] of [[-22.6, -1.2, 0, 0], [-22.0, -0.4, 0, 0], [-22.8, 0.6, 0, 0], [-21.2, 1.5, 1, 0.3], [-20.4, -2.0, 0, 0], [-19.4, 2.2, 1, 2.0], [-23.4, -0.4, 0, 0], [-20.8, -0.6, 1, 1.1], [-17.6, 2.8, 0, 0], [-18.3, 3.4, 0, 0], [16.6, -1.8, 0, 0], [17.6, -1.0, 1, 0.6]]) {
        const y = lying ? 1.32 : 1.0;
        bl.push(xf(barrel.clone(), x, y, z, a, 1, 1, 1, lying ? Math.PI / 2 : 0));
        for (const h of [0.12, 0.83]) hoops.push(xf(new THREE.TorusGeometry(0.33, 0.02, 4, 18).rotateX(Math.PI / 2).translate(0, h, 0), x, y, z, a, 1, 1, 1, lying ? Math.PI / 2 : 0));
      }
      add(mergeAll(bl), M.wood); add(mergeAll(hoops), M.iron);
      for (const [x, z, sz] of [[13.0, -2.8, 1.0], [14.2, -2.7, 0.9], [13.6, -1.7, 0.8], [15.8, -1.4, 0.85], [16.5, -0.5, 0.7], [-8.6, -3.6, 0.9], [-9.6, -3.3, 0.8]]) wood.box([x - sz / 2, 1.0, z - sz / 2], [x + sz / 2, 1.0 + sz, z + sz / 2], 1);
      wood.box([12.85, 2.0, -3.15], [13.6, 2.7, -2.4], 1);
    }
    add(wood.geo(), M.wood); add(dark.geo(), M.darkWood); add(gold.geo(), gilt); add(cap.geo(), M.darkWood); add(wale.geo(), M.darkWood); add(ribs.geo(), M.darkWood, false);
    add(mergeAll(iron), M.iron); add(mergeAll(rust), M.rust);
    // luz tenue dentro de la bodega
    const hl = new THREE.PointLight(0xa8f0e4, 2.0, 28, 2); hl.position.set(-3, 4.2, 0.8); shipG.add(hl);
    return { hw, topAt, keelAt };
  })();
  shipG.position.set(SHIP.x, 0, SHIP.z); world.add(shipG);
  const ship2 = shipG.clone(); ship2.position.set(-SHIP.x, 0, -SHIP.z); ship2.rotation.y = Math.PI; world.add(ship2);
  // en el fondo, junto a cada galeón: ancla con su cadena y un mástil caído
  for (const s of [1, -1]) {
    const W = (lx, lz) => [s * (SHIP.x + lx), s * (SHIP.z + lz)], parts = [], chain = [];
    const [ax, az] = W(SHIP.L2 + 6.5, 4.4), ay = Hs(ax, az) + 0.25, rot = s > 0 ? 0.6 : 0.6 + Math.PI;
    const anchor = mergeAll([rod([0, 0, 0], [0, 2.4, 0], 0.09, 0.08, 8), rod([-0.8, 2.15, 0], [0.8, 2.15, 0], 0.07, 0.07, 6).rotateY(Math.PI / 2), xf(new THREE.TorusGeometry(0.22, 0.04, 6, 16), 0, 2.6, 0),
      xf(new THREE.TorusGeometry(0.85, 0.08, 6, 20, Math.PI), 0, 0.85, 0, 0, 1, 1, 1, 0, Math.PI), xf(boxG([-0.28, -0.02, -0.2], [0.28, 0.02, 0.2]), -0.85, 0.95, 0, 0, 1, 1, 1, 0, 0.6), xf(boxG([-0.28, -0.02, -0.2], [0.28, 0.02, 0.2]), 0.85, 0.95, 0, 0, 1, 1, 1, 0, -0.6)]);
    parts.push(xf(anchor, ax, ay, az, rot, 1, 1, 1, 1.35, 0.2));
    const hawse = W(SHIP.L2 - 3.5, 2.4), top = new THREE.Vector3(hawse[0], SHIP.fc - 0.8, hawse[1]), ring = new THREE.Vector3(ax, ay + 0.5, az);
    const n = Math.round(top.distanceTo(ring) / 0.15 * 1.15);
    for (let k = 0; k < n; k++) { const f = k / n, p = top.clone().lerp(ring, f); p.y -= Math.sin(f * Math.PI) * 1.8; if (p.y < Hs(p.x, p.z) + 0.05) p.y = Hs(p.x, p.z) + 0.05; chain.push(xf(new THREE.TorusGeometry(0.075, 0.024, 4, 10), p.x, p.y, p.z, Math.atan2(-(ring.z - top.z), ring.x - top.x), 1.5, 1, 1, k % 2 ? Math.PI / 2 : 0)); }
    world.add(mesh(mergeAll(parts), M.rust), mesh(mergeAll(chain), M.rust, false));
    const [fx0, fz0] = W(-19, 11.4), [fx1, fz1] = W(-2, 14.6), [yx0, yz0] = W(-12.5, 9.8), [yx1, yz1] = W(-9, 19.5);
    world.add(mesh(mergeAll([rod([fx0, Hs(fx0, fz0) + 0.3, fz0], [fx1, Hs(fx1, fz1) + 0.25, fz1], 0.44, 0.34, 12), rod([yx0, Hs(yx0, yz0) + 0.25, yz0], [yx1, Hs(yx1, yz1) + 0.5, yz1], 0.24, 0.15, 8)]), mossWood));
  }


  // ---- vida bajo el agua: corales, gorgonias, esponjas, pastos marinos, algas largas, estrellas, erizos y cardúmenes ----
  const swayOpt = (amp, key) => ({ key, pre(sh) {
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nuniform float uT;").replace("#include <begin_vertex>", `#include <begin_vertex>
{ vec3 ip = vec3(0.0);
#ifdef USE_INSTANCING
ip = instanceMatrix[3].xyz;
#endif
float k = max(position.y, 0.0) * ${f1(amp)}; transformed.x += sin(uT * 1.1 + ip.x * 0.31 + ip.z * 0.17 + position.y * 0.8) * k; transformed.z += cos(uT * 0.9 + ip.x * 0.23 - ip.z * 0.29 + position.y * 0.6) * k * 0.7; }`);
  } });
  const reefAt = (x, z) => sstep(0.05, 0.55, sn(x, z, 0.18) + 0.25 * sn(x, z, 0.7));
  const lifeOK = (x, z, r) => {
    if (Math.abs(x) < 4.5 && Math.abs(z) > TUN.z - 4 && Math.abs(z) < TUN.z + TUN.can + 4) return false;
    for (const s of [1, -1]) {
      if (Math.abs(x - s * SHIP.x) < SHIP.L2 + 1.5 + r && Math.abs(z - s * SHIP.z) < SHIP.B + 1.0 + r) return false;
      if (Math.abs(x - s * ARCH.x) < 5.5 + r && Math.abs(z - s * ARCH.z) < 3.5 + r) return false;
      if (Math.abs(x - s * PIER.cx) < 4.5 && s * z > PIER.z0 - 3 && s * z < PIER.z1 + 2) return false;
    }
    return !nearBox(x, z, r) && !WELLS.some(([wx, wz]) => Math.abs(x - wx) < 2.5 && Math.abs(z - wz) < 2.5);
  };
  const pick = (r, arr) => arr[Math.floor(r() * arr.length)];
  const life = new THREE.Group(); world.add(life);
  {
    const brainG = new THREE.SphereGeometry(1, 20, 10, 0, TAU, 0, Math.PI / 2), bp = brainG.attributes.position;
    for (let k = 0; k < bp.count; k++) { const f = 0.85 + 0.25 * vn(bp.getX(k) * 2 + 3, bp.getZ(k) * 2 + bp.getY(k)); bp.setXYZ(k, bp.getX(k) * f, bp.getY(k) * f, bp.getZ(k) * f); }
    brainG.computeVertexNormals();
    const brains = scatter(110, 40000, (x, z, r) => { const h = Hs(x, z); if (h < 2.4 || h > 5.0 || (reefAt(x, z) < 0.3 && r() > 0.12) || !lifeOK(x, z, 1)) return null; const s = 0.35 + r() * 0.55; return [x, h - 0.12 * s, z, r() * TAU, s * (1 + r() * 0.3), s * (0.55 + r() * 0.35), s * (1 + r() * 0.3), pick(r, ["#d8bf84", "#c7b070", "#e0c792", "#b8c084", "#d2a884"])]; });
    life.add(instanced(brainG, S({ map: REAL ? RT("rock_d") : brainTex, normalMap: RT("rock_n"), roughness: 0.85 }), brains, false, { dist: 70 }));
    let s6 = 5; const r6 = () => (s6 = s6 * 16807 % 2147483647) / 2147483647;
    const br = [];
    for (let k = 0; k < 9; k++) {
      const a = k / 9 * TAU + r6() * 0.5, tilt = 0.25 + r6() * 0.5, len = 0.45 + r6() * 0.45, b = [Math.cos(a) * Math.sin(tilt) * len, Math.cos(tilt) * len, Math.sin(a) * Math.sin(tilt) * len];
      br.push(rod([0, 0, 0], b, 0.06, 0.035, 6), xf(new THREE.SphereGeometry(0.036, 4, 2), ...b));
      for (let q = 0; q < 2; q++) { const a2 = a + (r6() - 0.5) * 1.6, l2 = 0.2 + r6() * 0.25, m = b.map((v) => v * (0.5 + q * 0.2)), e = [m[0] + Math.cos(a2) * l2 * 0.6, m[1] + l2, m[2] + Math.sin(a2) * l2 * 0.6]; br.push(rod(m, e, 0.035, 0.025, 5), xf(new THREE.SphereGeometry(0.026, 4, 2), ...e)); }
    }
    const branchG = mergeAll(br);
    const branches = scatter(140, 40000, (x, z, r) => { const h = Hs(x, z), s = 0.7 + r() * 0.8; if (h < 2.2 || h + s > 5.4 || (reefAt(x, z) < 0.25 && r() > 0.1) || !lifeOK(x, z, 0.8)) return null; return [x, h - 0.05, z, r() * TAU, s, s * (0.8 + r() * 0.4), s, pick(r, ["#e88a5e", "#d070b0", "#ecc860", "#a878e0", "#f0a070", "#70d0c0"])]; });
    life.add(instanced(branchG, S({ color: 0xffffff, roughness: 0.7 }), branches, false, { dist: 70 }));
    const tableG = mergeAll([rod([0, 0, 0], [0, 0.42, 0], 0.13, 0.09, 8), (() => { const g = new THREE.CylinderGeometry(1, 0.8, 0.1, 24, 1), p = g.attributes.position; for (let k = 0; k < p.count; k++) { const a = Math.atan2(p.getZ(k), p.getX(k)), f = 0.85 + 0.2 * vn(a * 2.2, 3); p.setXYZ(k, p.getX(k) * f, p.getY(k), p.getZ(k) * f); } g.computeVertexNormals(); return g.translate(0, 0.47, 0); })()]);
    const tables = scatter(70, 30000, (x, z, r) => { const h = Hs(x, z); if (h < 2.0 || h > 4.6 || reefAt(x, z) < 0.2 || !lifeOK(x, z, 1.2)) return null; const s = 0.6 + r() * 0.7; return [x, h, z, r() * TAU, s, 0.8 + r() * 0.6, s, pick(r, ["#b0c48e", "#cbbc8e", "#98b890", "#d0b0a0"])]; });
    life.add(instanced(tableG, S({ map: REAL ? RT("rock_d") : null, normalMap: RT("rock_n"), color: 0xffffff, roughness: 0.8 }), tables, false, { dist: 70 }));
    const fanG = new THREE.PlaneGeometry(1.4, 1.2, 4, 4).translate(0, 0.6, 0);
    const fans = scatter(130, 40000, (x, z, r) => { const h = Hs(x, z), s = 0.7 + r() * 0.7; if (h < 1.6 || h + s * 1.2 > 5.4 || (reefAt(x, z) < 0.2 && r() > 0.15) || !lifeOK(x, z, 0.8)) return null; return [x, h - 0.05, z, r() * TAU, s, s, s, pick(r, ["#b04aa0", "#d0505e", "#e0843e", "#8a5ac8"])]; });
    life.add(noAO(instanced(fanG, S({ map: fanTex, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.8 }, swayOpt(0.05, "fan")), fans, false, { dist: 70 })));
    const spongeG = mergeAll([[0, 0, 0.9], [0.22, 0.1, 0.65], [-0.12, -0.2, 0.75]].map(([x, z, h]) => new THREE.CylinderGeometry(0.17, 0.12, h, 12, 1, true).translate(x, h / 2, z)));
    const sponges = scatter(90, 40000, (x, z, r) => { const h = Hs(x, z), s = 0.7 + r() * 0.6; if (h < 1.2 || h + s > 5.3 || !lifeOK(x, z, 0.6) || (reefAt(x, z) < 0.15 && r() > 0.3)) return null; return [x, h - 0.05, z, r() * TAU, s, s, s, pick(r, ["#e0b840", "#e07c3e", "#9a5ac0", "#d05050"])]; });
    life.add(instanced(spongeG, S({ color: 0xffffff, roughness: 0.95, side: THREE.DoubleSide }), sponges, false, { dist: 70 }));
    // pasto marino y algas largas que se mecen
    const grassG = mergeAll([0, 1, 2].map((k) => xf(new THREE.PlaneGeometry(0.55, 0.75, 1, 3).translate(0, 0.37, 0), 0, 0, 0, k * Math.PI / 3)));
    const sea = scatter(2600, 80000, (x, z, r) => { const h = Hs(x, z); if (h < 0.9 || h > 4.7 || reefAt(x, z) > 0.2 || sn(x, z, 0.07) + 0.25 * sn(x, z, 0.3) < 0.12 || !lifeOK(x, z, 0.3)) return null; const s = 0.7 + r() * 0.7; return [x, h - 0.04, z, r() * TAU, s, s * (0.8 + r() * 0.7), s, pick(r, ["#8fc070", "#7ab060", "#a6c878"])]; });
    life.add(noAO(instanced(grassG, S({ map: bladeTex, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.85 }, swayOpt(0.22, "sg")), sea, false, { dist: 70 })));
    const kelpTex = drawTex(64, 512, (g) => {
      g.strokeStyle = "#6a6a2a"; g.lineWidth = 3; g.beginPath(); g.moveTo(32, 512); for (let y = 512; y > 0; y -= 8) g.lineTo(32 + Math.sin(y * 0.03) * 4, y); g.stroke();
      for (let y = 500; y > 10; y -= 22) for (const s of [-1, 1]) { g.fillStyle = `hsl(${62 + nr() * 18},${45 + nr() * 15}%,${26 + nr() * 12}%)`; g.beginPath(); const x0 = 32 + Math.sin(y * 0.03) * 4; g.moveTo(x0, y); g.quadraticCurveTo(x0 + s * 26, y - 14, x0 + s * 10, y - 40 - nr() * 10); g.quadraticCurveTo(x0 + s * 6, y - 18, x0, y - 6); g.fill(); }
    }, true, false);
    const kelpG = mergeAll([0, 1].map((k) => xf(new THREE.PlaneGeometry(0.8, 1, 1, 10).translate(0, 0.5, 0), 0, 0, 0, k * Math.PI / 2)));
    var kelps = scatter(170, 40000, (x, z, r) => { const h = Hs(x, z), ht = 2.4 + r() * 2.2; if (h < 0.4 || h > 3.2 || h + ht > WS - 0.5 || !lifeOK(x, z, 0.5) || (reefAt(x, z) < 0.1 && r() > 0.35)) return null; return [x, h - 0.05, z, r() * TAU, 0.9 + r() * 0.4, ht, 0.9 + r() * 0.4, pick(r, ["#ffffff", "#e8f0d0", "#f4e8c8"])]; });
    life.add(noAO(instanced(kelpG, S({ map: kelpTex, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.8 }, swayOpt(0.32, "kelp")), kelps, false, { dist: 70 })));
    // estrellas de mar y erizos
    const star = new THREE.Shape(); for (let k = 0; k <= 10; k++) { const a = k / 10 * TAU + Math.PI / 2, r2 = k % 2 ? 0.08 : 0.21; k ? star.lineTo(Math.cos(a) * r2, Math.sin(a) * r2) : star.moveTo(Math.cos(a) * r2, Math.sin(a) * r2); }
    const starG = new THREE.ExtrudeGeometry(star, { depth: 0.025, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.015, bevelSegments: 1 }).rotateX(-Math.PI / 2);
    const stars = scatter(75, 30000, (x, z, r) => { const h = Hs(x, z); if (h < 0.8 || h > 5.4 || reefAt(x, z) > 0.4 || !lifeOK(x, z, 0.3)) return null; const s = 0.8 + r() * 0.6; return [x, h + 0.02, z, r() * TAU, s, s, s, pick(r, ["#e8642c", "#d0442c", "#eea23c", "#b83c70"])]; });
    life.add(instanced(starG, S({ color: 0xffffff, roughness: 0.6 }), stars, false, { dist: 70 }));
    const urchG = new THREE.IcosahedronGeometry(0.13, 1), up2 = urchG.attributes.position;
    for (let k = 0; k < up2.count; k++) { const f = hash2(Math.round(up2.getX(k) * 1000), Math.round(up2.getY(k) * 1000 + up2.getZ(k) * 77)) > 0.45 ? 2.1 : 1; up2.setXYZ(k, up2.getX(k) * f, up2.getY(k) * f, up2.getZ(k) * f); }
    urchG.computeVertexNormals();
    const urch = scatter(85, 30000, (x, z, r) => { const h = Hs(x, z); if (h < 1.4 || h > 5.2 || reefAt(x, z) < 0.3 || !lifeOK(x, z, 0.3)) return null; const s = 0.8 + r() * 0.5; return [x, h + 0.08, z, r() * TAU, s, s * 0.85, s, null]; });
    life.add(instanced(urchG, S({ color: lin(0x2e1c36), roughness: 0.55, flatShading: true }), urch, false, { dist: 70 }));
  }
  // cardúmenes: nadan en lazos por zonas hondas (lejos del casco y del arrecife)
  const SCHOOLS = [];
  {
    const cands = [[-18, 3.0, 44, 7, 24, "#c4d2e0", 0.9], [-72, 3.0, 66, 6, 18, "#ecc844", 0.8], [-68, 2.6, 43, 4.5, 22, "#4a86d8", 0.85], [-10, 2.8, 62, 5, 20, "#c4d2e0", 0.95], [-57, 3.0, -47, 7, 24, "#ec8c40", 0.8],
      [-26, 3.2, -55, 6, 20, "#c4d2e0", 0.9], [-125, 3.0, 47, 6, 18, "#ecc844", 0.8], [-130, 3.0, -39, 5, 18, "#4a86d8", 0.85], [-81, 2.8, -62, 6, 20, "#c4d2e0", 0.9], [-36, 2.4, 47, 5, 5, "#8a7a68", 2.6],
      [-100, 3.0, 50, 6, 22, "#c4d2e0", 0.9], [-45, 3.0, -64, 6, 18, "#ecc844", 0.85], [-112, 2.8, -52, 5, 20, "#ec8c40", 0.8], [-62, 2.4, 70, 5, 5, "#8a7a68", 2.6]];
    const ok = ([cx, cy, cz, r]) => { for (let k = 0; k < 24; k++) { const a = k / 24 * TAU, x = cx + r * Math.cos(a), z = cz + r * 0.7 * Math.sin(a); if (Hs(x, z) > cy - 1.1 || Math.abs(x) > HX - 2 || Math.abs(z) > HZ - 2 || (Math.abs(x - SHIP.x) < SHIP.L2 + 1.5 && Math.abs(z - SHIP.z) < SHIP.B + 1.3)) return false; } return true; };
    let s7 = 9; const r7 = () => (s7 = s7 * 16807 % 2147483647) / 2147483647;
    for (const c of cands.filter(ok)) for (const sg of [1, -1]) {
      const [cx, cy, cz, r, n, col, size] = c, big = size > 2;
      SCHOOLS.push({ c: [sg * cx, cy, sg * cz], r, w: (big ? 0.07 : 0.22) * (r7() > 0.5 ? 1 : -1), ph: r7() * TAU, col, size, fish: Array.from({ length: n }, () => ({ o: [(r7() - 0.5) * (big ? 4 : 2.6), (r7() - 0.5) * (big ? 1 : 0.9), (r7() - 0.5) * (big ? 4 : 2.6)], ph: r7() * TAU, s: 0.8 + r7() * 0.4 })) });
    }
  }
  const fishGeo = (() => {
    const b = new THREE.SphereGeometry(1, 12, 8); b.scale(0.2, 0.075, 0.036);
    const t = new THREE.BufferGeometry(); t.setAttribute("position", new THREE.Float32BufferAttribute([-0.16, 0, 0, -0.31, 0.08, 0, -0.31, -0.08, 0, -0.03, 0.07, 0, 0.08, 0.06, 0, -0.08, 0.1, 0], 3));
    t.setAttribute("normal", new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3)); t.setAttribute("uv", new THREE.Float32BufferAttribute(new Array(12).fill(0.5), 2));
    return mergeAll([b, t]);
  })();
  const fishMat = S({ color: 0xffffff, metalness: 0.45, roughness: 0.35, side: THREE.DoubleSide }, { key: "fish", pre(sh) {
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nuniform float uT;").replace("#include <begin_vertex>", "#include <begin_vertex>\n{ vec3 ip = vec3(0.0);\n#ifdef USE_INSTANCING\nip = instanceMatrix[3].xyz;\n#endif\ntransformed.z += sin(uT * 13.0 + ip.x * 3.1 + ip.y * 5.0 + position.x * 9.0) * 0.05 * smoothstep(0.05, -0.3, position.x); }");
  } });
  const fishN = SCHOOLS.reduce((a, s) => a + s.fish.length, 0), fishMesh = new THREE.InstancedMesh(fishGeo, fishMat, fishN);
  fishMesh.frustumCulled = false; fishMesh.userData.noAO = true; life.add(fishMesh);
  { let k = 0; const c = new THREE.Color(); for (const sc of SCHOOLS) for (const f of sc.fish) fishMesh.setColorAt(k++, c.set(sc.col).multiplyScalar(0.85 + f.s * 0.2)); }
  const fM = new THREE.Matrix4(), fQ = new THREE.Quaternion(), fE = new THREE.Euler(), fP = new THREE.Vector3(), fS = new THREE.Vector3();
  function swim(t) {
    let k = 0;
    for (const sc of SCHOOLS) {
      for (const f of sc.fish) {
        const a = t * sc.w + sc.ph + f.ph * 0.02, wob = Math.sin(t * 1.4 + f.ph);
        const x = sc.c[0] + sc.r * Math.cos(a) + f.o[0] + Math.sin(t * 0.7 + f.ph) * 0.3, z = sc.c[2] + sc.r * 0.7 * Math.sin(a) + f.o[2] + Math.cos(t * 0.6 + f.ph) * 0.3, y = sc.c[1] + Math.sin(a * 1.7) * 0.4 + f.o[1] + wob * 0.08;
        const dx = -Math.sin(a) * sc.w, dz = 0.7 * Math.cos(a) * sc.w;
        fP.set(x, y, z); fQ.setFromEuler(fE.set(0, Math.atan2(-dz, dx) + wob * 0.18, 0)); fS.setScalar(sc.size * f.s);
        fishMesh.setMatrixAt(k++, fM.compose(fP, fQ, fS));
      }
    }
    fishMesh.instanceMatrix.needsUpdate = true;
  }
  swim(0);

  // ---- bajo el agua: rayos de sol, haces en pozos y escotillas, burbujas y partículas en suspensión (solo con la cámara sumergida) ----
  const underFx = new THREE.Group(); underFx.visible = false; underFx.userData.noAO = true; world.add(underFx);
  const rayTex = drawTex(32, 128, (g) => { const img = g.createImageData(32, 128); for (let y = 0; y < 128; y++) for (let x = 0; x < 32; x++) { const a = (1 - y / 127) * Math.pow(Math.sin(((x + 0.5) / 32) * Math.PI), 2); img.data.set([255, 255, 255, a * 255], (y * 32 + x) * 4); } g.putImageData(img, 0, 0); }, false, false);
  const rayMat = new THREE.MeshBasicMaterial({ map: rayTex, color: new THREE.Color(0.55, 0.95, 0.9), transparent: true, opacity: 0.2, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
  const rays = [];
  for (const [x, , z] of mirror([[-31, 0, 47], [-47, 0, 68], [-68, 0, 44], [-10, 0, 60], [-57, 0, -44], [-26, 0, -52], [-125, 0, 44], [-130, 0, -39], [-78, 0, -60], [-4, 0, 43], [-39, 0, 47], [-83, 0, 60], [-18, 0, 52], [-68, 0, 65], [-105, 0, 62], [-40, 0, -70]])) {
    for (let i = 0; i < 2; i++) { const m = new THREE.Mesh(new THREE.PlaneGeometry(1.6 + rr() * 2.2, WS), rayMat); m.position.set(x + (rr() - 0.5) * 4, WS / 2, z + (rr() - 0.5) * 4); if (Math.abs(Math.abs(m.position.x) - Math.abs(SHIP.x)) < SHIP.L2 + 2 && Math.abs(Math.abs(m.position.z) - Math.abs(SHIP.z)) < SHIP.B + 2.3 && Math.sign(m.position.x) === Math.sign(m.position.z)) continue; underFx.add(m); rays.push(m); }
  }
  const beamMat2 = new THREE.MeshBasicMaterial({ map: gradTex, color: new THREE.Color(0.8, 1.2, 1.1), transparent: true, opacity: 0.32, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
  { const gb = GB(), y0 = TUN.h - 0.25, y1 = TUN.h + 0.5, o = WELL + 0.5; // marco de piedra en la boca de cada pozo (techo del túnel)
    for (const [wx, wz] of WELLS) { gb.box([wx - o, y0, wz - o], [wx + o, y1, wz - WELL], 1.2, false); gb.box([wx - o, y0, wz + WELL], [wx + o, y1, wz + o], 1.2, false); gb.box([wx - o, y0, wz - WELL], [wx - WELL, y1, wz + WELL], 1.2, false); gb.box([wx + WELL, y0, wz - WELL], [wx + o, y1, wz + WELL], 1.2, false); }
    world.add(mesh(gb.geo(), M.stone, false, false)); }
  for (const [wx, wz] of WELLS) { const m = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.25, WS, 4, 1, true), beamMat2); m.rotation.y = Math.PI / 4; m.position.set(wx, WS / 2, wz); underFx.add(m); }
  for (const s of [1, -1]) { const m = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.85, DK0 - 1.0, 4, 1, true), beamMat2); m.rotation.y = Math.PI / 4; m.position.set(s * (SHIP.x + (HATCH.x0 + HATCH.x1) / 2), (DK0 + 1.0) / 2, s * SHIP.z); underFx.add(m); }
  const BUB = 420, bubPos = new Float32Array(BUB * 3), bubSpd = new Float32Array(BUB), bubGeo = new THREE.BufferGeometry();
  const dotTex = (ring) => { const c = document.createElement("canvas"); c.width = c.height = 32; const x = c.getContext("2d"); if (ring) { x.strokeStyle = "rgba(255,255,255,.95)"; x.lineWidth = 3; x.beginPath(); x.arc(16, 16, 11, 0, TAU); x.stroke(); x.fillStyle = "rgba(255,255,255,.25)"; x.fill(); } else { const g = x.createRadialGradient(16, 16, 0, 16, 16, 15); g.addColorStop(0, "rgba(255,255,255,.9)"); g.addColorStop(1, "rgba(255,255,255,0)"); x.fillStyle = g; x.fillRect(0, 0, 32, 32); } return new THREE.CanvasTexture(c); };
  {
    const src = [[SHIP.x + (HATCH.x0 + HATCH.x1) / 2, SHIP.z, 1.0], [SHIP.x, SHIP.z - SHIP.B + 0.4, 2.2], [SHIP.x + 11, SHIP.z + SHIP.B - 0.6, 1.0], [0, -TUN.z - 1, 1], [0, TUN.z + 1, 1], [ARCH.x, ARCH.z, 1], ...kelps.filter((_, i) => i % 7 === 0).map(([x, , z]) => [x, z, 0.3])];
    for (let i = 0; i < BUB; i++) { const [cx, cz, r] = src[i % src.length], s = i % 2 ? 1 : -1; bubPos.set([s * (cx + (rr() - 0.5) * r * 2), rr() * WS, s * (cz + (rr() - 0.5) * r * 2)], i * 3); bubSpd[i] = 0.5 + rr() * 0.9; }
    bubGeo.setAttribute("position", new THREE.BufferAttribute(bubPos, 3));
    underFx.add(new THREE.Points(bubGeo, new THREE.PointsMaterial({ map: dotTex(true), size: 0.13, transparent: true, depthWrite: false, color: 0xdffcff })));
  }
  const SNOW = 900, SB3 = 28, snowBase = new Float32Array(SNOW * 3), snowPos = new Float32Array(SNOW * 3), snowGeo = new THREE.BufferGeometry();
  for (let i = 0; i < SNOW * 3; i++) snowBase[i] = rr() * SB3;
  snowGeo.setAttribute("position", new THREE.BufferAttribute(snowPos, 3));
  const snow = new THREE.Points(snowGeo, new THREE.PointsMaterial({ map: dotTex(false), size: 0.06, transparent: true, opacity: 0.7, depthWrite: false, color: 0xd8f0e8 })); snow.frustumCulled = false; underFx.add(snow);

  // ---- trampolines y botiquines ----
  const ORANGE = new THREE.Color(3.2, 0.62, 0.08);
  const padTopTex = drawTex(256, 256, (g) => {
    const m = 128, rg = g.createRadialGradient(m, m, 10, m, m, 128); rg.addColorStop(0, "#5a2606"); rg.addColorStop(0.7, "#2a1003"); rg.addColorStop(1, "#140801");
    g.fillStyle = rg; g.fillRect(0, 0, 256, 256);
    g.strokeStyle = "#ffb070"; g.lineWidth = 9; g.beginPath(); g.arc(m, m, 116, 0, TAU); g.stroke();
    g.strokeStyle = "rgba(255,150,70,.55)"; g.lineWidth = 4; g.beginPath(); g.arc(m, m, 84, 0, TAU); g.stroke();
    const core = g.createRadialGradient(m, m, 0, m, m, 46); core.addColorStop(0, "#ffe2c2"); core.addColorStop(0.55, "#ff9a4a"); core.addColorStop(1, "rgba(255,120,40,0)");
    g.fillStyle = core; g.beginPath(); g.arc(m, m, 46, 0, TAU); g.fill();
  }, true, false);
  const colMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(1.5, 0.36, 0.04) } },
    vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: "uniform float uTime; uniform vec3 uColor; varying vec2 vUv; void main(){ float fade = pow(1.0 - vUv.y, 1.4); float s = pow(0.5 + 0.5 * cos((vUv.y * 2.4 - uTime * 0.9) * 6.2832), 3.0); gl_FragColor = vec4(uColor * (0.75 + 0.6 * s), fade * (0.35 + 0.5 * s)); \n#include <colorspace_fragment>\n }",
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
  });
  const ringGeo = new THREE.RingGeometry(0.9, 1.08, 48);
  const padFx = PADS_V.map((pd) => {
    const g = new THREE.Group(), [x, y, z] = pd.p;
    g.position.set(x, y - 0.155, z);
    const base = mesh(new THREE.CylinderGeometry(1.35, 1.55, 1.2, 48), M.iron); base.position.y = -0.45;
    const top = new THREE.Mesh(new THREE.CircleGeometry(1.12, 48), new THREE.MeshBasicMaterial({ map: padTopTex, color: new THREE.Color(1.7, 1.7, 1.7), toneMapped: false }));
    top.rotation.x = -Math.PI / 2; top.position.y = 0.155;
    const rim = new THREE.Mesh(new THREE.TorusGeometry(1.24, 0.05, 8, 64), new THREE.MeshBasicMaterial({ color: ORANGE, toneMapped: false })); rim.rotation.x = Math.PI / 2; rim.position.y = 0.16;
    const column = noAO(new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.12, 3.4, 40, 1, true), colMat)); column.position.y = 1.9;
    const rings = [0, 1, 2].map(() => { const r = noAO(new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: ORANGE, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }))); r.rotation.x = -Math.PI / 2; g.add(r); return r; });
    g.add(base, top, rim, column); world.add(g);
    return { pd, column, rings };
  });

  // colores de arrecife más apagados y naturales (los vivos se ven de juguete)
  if (REAL) { const g = new THREE.Color(), tan = new THREE.Color(0.42, 0.36, 0.25); life.traverse((o) => { const key = o.material && o.material.customProgramCacheKey ? o.material.customProgramCacheKey() : ""; if (o.isInstancedMesh && o.instanceColor && !/sg|kelp/.test(key)) { for (let i = 0; i < o.count; i++) { g.fromArray(o.instanceColor.array, i * 3); const l = g.r * 0.3 + g.g * 0.59 + g.b * 0.11; g.lerp(new THREE.Color(l, l, l).multiply(tan).multiplyScalar(2.2), 0.5); g.toArray(o.instanceColor.array, i * 3); } o.instanceColor.needsUpdate = true; } }); }
  // ---- cielo (foto de cielo despejado), sol y niebla ----
  const skyMat = new THREE.ShaderMaterial({
    uniforms: { tSky: { value: RT("sky_bg") }, uSkyK: SEA.uSkyK, sunCol: { value: new THREE.Color() }, sunDir: SEA.uSun, top: { value: new THREE.Color() }, hor: { value: new THREE.Color() } },
    vertexShader: "varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: (REAL ? "uniform sampler2D tSky; uniform float uSkyK; uniform vec3 sunCol; uniform vec3 sunDir; varying vec3 vDir;\n" + SKY_GLSL + "\nvoid main(){ vec3 d = normalize(vDir); vec3 c = skyTex(tSky, vec3(d.x, max(d.y, 0.0), d.z), uSkyK); c = mix(c, vec3(0.05, 0.13, 0.17) * uSkyK * 0.22, smoothstep(0.0, -0.3, d.y)); float s = max(dot(d, sunDir), 0.0); c += sunCol * (pow(s, 3000.0) * 30.0 + pow(s, 60.0) * 0.25); gl_FragColor = vec4(c, 1.0);"
      : "uniform vec3 top; uniform vec3 hor; uniform vec3 sunCol; uniform vec3 sunDir; varying vec3 vDir; void main(){ vec3 d = normalize(vDir); float h = max(d.y, 0.0); vec3 c = mix(hor, top, pow(h, 0.55)); if (d.y < 0.0) c = hor * 0.9; float s = max(dot(d, sunDir), 0.0); c += sunCol * (pow(s, 900.0) * 6.0 + pow(s, 12.0) * 0.35); gl_FragColor = vec4(c, 1.0);")
      + "\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n }",
    side: THREE.BackSide, depthWrite: false, fog: false,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1400, 32, 16), skyMat); sky.frustumCulled = false; sky.renderOrder = -10; world.add(sky);
  const skyScene = new THREE.Scene(); skyScene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), skyMat));
  // de día; las luces de la propuesta (three r128) eran «no físicas»: aquí la misma luz es × π
  const T = { top: 0x2f7fd8, hor: 0xb4dcf6, sun: 0xfff0dc, sunI: 3.0, elev: 50, az: 215, hemi: [0xd6ecff, 0xb8a57e, 0.12], fogD: 0.00125, fogC: [0.55, 0.63, 0.74], uw: 0x0f6a80, cau: 0.85, exposure: 0.78 };
  const el = THREE.MathUtils.degToRad(T.elev), az = THREE.MathUtils.degToRad(T.az);
  const sunDir = new THREE.Vector3(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));
  skyMat.uniforms.top.value.copy(lin(T.top)); skyMat.uniforms.hor.value.copy(lin(T.hor)); skyMat.uniforms.sunDir.value.copy(sunDir);
  SEA.uSunC.value.copy(lin(T.sun)).multiplyScalar(T.sunI);
  const cauBase = lin(T.sun).multiplyScalar(T.cau);
  // reflejos del cielo (sin el disco del sol)
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTex = pmrem.fromScene(skyScene, 0.02).texture;
  pmrem.dispose();
  skyMat.uniforms.sunCol.value.copy(lin(T.sun));
  // luz turquesa dentro del túnel (en calidad baja no: cada luz cuesta en cada píxel)
  if (quality !== "low") for (const z of [-22, 22]) { const l = new THREE.PointLight(0x50f0d0, 30, 20, 2); l.position.set(0, 1.8, z); world.add(l); }
  const fog = new THREE.FogExp2(0xffffff, T.fogD);
  scene.fog = fog;
  const uwColor = lin(T.uw);
  let under = null;
  function setUnder(u) {
    under = u;
    sky.visible = waterTop.visible = !u; waterBot.visible = underFx.visible = u;
    CAU.k.value.copy(cauBase).multiplyScalar(u ? 1 : 0.3);
    if (u) { fog.color.copy(uwColor); fog.density = 0.05; scene.background = uwColor; }
    else { fog.color.setRGB(...T.fogC); fog.density = T.fogD; scene.background = null; }
  }
  setUnder(false);

  // ---- cada cuadro ----
  const boost = padFx.map(() => 0);
  function update(clock, dt, camera) {
    const u = camera.position.y < WS - 0.03;
    if (u !== under) setUnder(u);
    CAU.t.value = clock;
    surfMap.offset.set(clock * 0.006, -clock * 0.004);
    colMat.uniforms.uTime.value = clock;
    if (fortFire) fortFire.scale.set(1 + Math.sin(clock * 9) * 0.08, 1 + Math.sin(clock * 13 + 1) * 0.15, 1 + Math.sin(clock * 11) * 0.08);
    boats.forEach((b, i) => { b.position.y = WS + 0.12 + Math.sin(clock * 1.3 + i * 2) * 0.05; b.rotation.z = Math.sin(clock * 1.1 + i) * 0.035; });
    swim(clock);
    if (under) {
      const cp = camera.position;
      for (const r of rays) r.rotation.y = Math.atan2(cp.x - r.position.x, cp.z - r.position.z);
      for (let i = 0; i < BUB; i++) { let y = bubPos[i * 3 + 1] + bubSpd[i] * dt; if (y > WS - 0.05) y = 0.1; bubPos[i * 3 + 1] = y; bubPos[i * 3] += Math.sin(clock * 3 + i) * 0.002; }
      bubGeo.attributes.position.needsUpdate = true;
      for (let i = 0; i < SNOW; i++) for (let c = 0; c < 3; c++) { const o = c === 0 ? cp.x : c === 1 ? cp.y : cp.z, b = snowBase[i * 3 + c] + (c === 1 ? -clock * 0.05 : Math.sin(clock * 0.2 + i) * 0.3); snowPos[i * 3 + c] = o - SB3 / 2 + ((((b - o) % SB3) + SB3) % SB3); }
      snowGeo.attributes.position.needsUpdate = true;
    }
    padFx.forEach((fx, k) => {
      const [px, py, pz] = fx.pd.p, cp = camera.position;
      const inCol = Math.hypot(cp.x - px, cp.z - pz) < 1.5 && cp.y > py - 0.2 && cp.y < py + 3.8;
      boost[k] = Math.max(0, boost[k] - dt * 2.5);
      fx.column.visible = !inCol;
      fx.rings.forEach((r, i) => { r.visible = !inCol; const f = (clock * 0.7 + i / 3) % 1; r.position.y = 0.2 + f * 2.6; r.scale.setScalar((0.55 + f * 0.5) * (1 + boost[k] * 0.35)); r.material.opacity = Math.min(1, (1 - f) * 0.9 * (1 + boost[k] * 1.5)); });
    });
  }

  return {
    group: world,
    light: {
      dir: sunDir, color: lin(T.sun), intensity: T.sunI * Math.PI,
      hemiSky: lin(T.hemi[0]), hemiGround: lin(T.hemi[1]), hemiIntensity: T.hemi[2] * Math.PI, exposure: T.exposure, env: envTex,
    },
    update,
    pulse(i) { if (i >= 0 && i < boost.length) boost[i] = 1; },
    get under() { return !!under; },
  };
}
