// Escena de «Selva Profunda»: una selva tropical que se tragó unas ruinas tecnológicas, para equipos de 6 contra 6.
//
// selva.bin sale del mismo generador que los choques. Trae los modelos ligeros (plantas, rocas, árboles) con tres
// niveles de detalle, dónde va cada una de las 61 740 copias, las ruinas en trozos y la luz ya calculada: la del suelo
// cada metro y la del aire en un volumen, para que cualquier hoja sepa cuánta luz le llega. Cada vez que la cámara se
// mueve, las copias visibles se reparten por distancia entre los niveles de detalle.
//
// La sombra del sol se dibuja una sola vez, con todo el mapa, y sirve para el escenario y los personajes.
//
// Recursos: plantas, rocas, cortezas y suelos de Poly Haven (CC0), rehechos para el juego; lo demás es propio.
import * as THREE from "three";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";
import { Pass } from "postprocessing";
import { apila, ktx2Loader } from "./ktx";
import { creaZonas, type Libre } from "./zonasluz";
import { AGUA, CASCADA, CIELO, LUZ, PLANTA, REFLEJO, RUINA, SOLIDO, SOMBRA, TERRENO, VAPOR } from "./selvaglsl";
import { rejillaSelva, ZONAS } from "../../shared/src/selva";

type D = number[];
interface Malla { e: number; a: D; b: D; c?: D; d?: D; i: D; r: number; h: number; n: number; uv?: number[] }
interface Cabecera {
  plantas: Record<string, Malla[]>; solidos: Record<string, { capa: number; n: Malla[] }>; siembra: Record<string, [D, D]>;
  raices: Malla; afuera: Malla; agua: Malla; luz: Record<"suelo" | "arriba" | "abajo" | "base", D>; mascara: D;
  cascadas: { p: D; u: D; i: D }; saltos: number[][]; mats: string[]; uvR: number[]; ruinas: Malla[]; lamparas: number[][];
}
export interface SelvaAssets { cab: Cabecera; datos: Uint8Array; hojas: THREE.CompressedArrayTexture; hojasN: THREE.CompressedArrayTexture; suelo: THREE.CompressedArrayTexture; sueloN: THREE.CompressedArrayTexture; roca: THREE.CompressedArrayTexture; rocaN: THREE.CompressedArrayTexture; pano: THREE.Texture }

const CAPAS = {
  hojas: ["fhojas", "fcopas", "fsuelo", "flejos"],
  suelo: ["hojarasca", "barro", "adoquin", "tierra", "risco", "musgo", "camfor", "hormigon", "muro", "casco", "maq", "piso", "juntas"],
  roca: ["r0", "r1", "r2", "r3", "r4", "r5", "r6", "r7"],
};

export async function loadSelvaAssets(base: string, aniso: number): Promise<SelvaAssets> {
  const ktx = (f: string) => ktx2Loader.loadAsync(`${base}${f}.ktx2`) as Promise<THREE.CompressedTexture>;
  const grupo = async (k: keyof typeof CAPAS, p: string) => apila(await Promise.all(CAPAS[k].map((n) => ktx(`${p}_${n}`))), p === "c", aniso);
  const [buf, hojas, hojasN, suelo, sueloN, roca, rocaN, pano] = await Promise.all([
    fetch(`${base}selva.bin`).then((r) => { if (!r.ok) throw new Error(`Selva Profunda: ${r.url} (${r.status})`); return r.arrayBuffer(); }),
    grupo("hojas", "c"), grupo("hojas", "n"), grupo("suelo", "c"), grupo("suelo", "n"), grupo("roca", "c"), grupo("roca", "n"),
    new THREE.TextureLoader().loadAsync(`${base}pano.webp`), MeshoptDecoder.ready,
  ]);
  const n = new DataView(buf).getUint32(0, true), cab = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n))) as Cabecera;
  pano.wrapS = THREE.RepeatWrapping;
  return { cab, datos: new Uint8Array(buf, 4 + n), hojas, hojasN, suelo, sueloN, roca, rocaN, pano };
}

type Calidad = "low" | "medium" | "high";
export interface SelvaVisuals {
  group: THREE.Group;
  light: { dir: THREE.Vector3; color: THREE.Color; intensity: number; env: THREE.Texture; envIntensity: number; exposure: number };
  /** Luz del ambiente donde está la cámara: cielo, suelo y cuánto sol (para los personajes). */
  aire: { arriba: THREE.Color; abajo: THREE.Color; sol: number };
  /** Dibuja la sombra del sol de todo el mapa (una vez). */
  sombra(sol: THREE.DirectionalLight): void;
  /** Rayos de sol entre las copas (calidad media y alta). */
  rayos: Pass | null;
  update(time: number, dt: number, camera: THREE.PerspectiveCamera): void;
  setZonas(z: readonly (readonly number[])[]): void;
}

const LIBRE: Libre = {
  A: { c: [1, 0.035, 0.02], k: 1.15 }, B: { c: [0.03, 0.22, 1], k: 1.45 }, C: { c: [0.62, 0.8, 1], k: 0.55 }, D: { c: [0.42, 0.07, 1], k: 1.1 }, E: { c: [0.08, 1, 0.2], k: 0.5 },
};
/** Hasta dónde llega cada nivel de detalle, en metros (calidad alta). El último número es donde desaparece. */
const ALCANCE: Record<string, number[]> = {
  copa: [34, 95, 999], madera: [15, 34], gigante: [32, 90, 999], palma: [26, 70, 999], arbo: [16, 38, 150], platano: [18, 42, 150], helecho: [12, 30, 95], oreja: [13, 30, 90],
  suelo: [7, 18, 52], roca: [16, 42, 170], pared: [30, 80, 999], tronco: [18, 45, 140], liana: [22, 80], hiedra: [18, 85],
};
const LEJOS = new Set(["copa", "gigante", "palma", "pared", "liana"]);
const CELDA = 16, NC = 32, DIAG = CELDA * 1.42;
/** Color de cada material de las ruinas: tinte y lámina; metal, aspereza, musgo y repeticiones cada 8 m. */
const RUI: Record<string, [number, number, number, number, number, number, number, number]> = {
  piedra: [1, 1, 0.93, 7, 0, 0.78, 0.3, 2.35], losa: [0.95, 0.94, 0.87, 7, 0, 0.72, 0.06, 2.35], canto: [0.95, 0.93, 0.86, 7, 0, 0.76, 0.1, 2.35],
  metal: [1, 1, 1, 9, 0.45, 0.5, 0.24, 1], placa: [1, 1, 1, 11, 0.5, 0.48, 0.04, 1], oxido: [1, 0.87, 0.78, 10, 0.5, 0.55, 0.3, 1],
  canto2: [1.09, 1.08, 1.1, 10, 0.6, 0.5, 0.3, 1], tubo: [0.91, 0.83, 0.78, 10, 0.5, 0.52, 0.35, 1], negro: [0.008, 0.009, 0.009, -1, 0, 0.5, 0, 1], vidrio: [0.02, 0.028, 0.03, -1, 0, 0.1, 0, 1],
};
/** Luces de las ruinas: cada color pertenece a una zona y sigue a su dueño. */
const TIRAS: Record<string, number> = { rojo: 1, azul: 2, blanco: 3, violeta: 4, verde: 5 };

/** Ruido que se repite: cuatro mapas suaves (color) y una ola con su pendiente. */
function ruidos(): { rui: THREE.DataTexture; ola: THREE.DataTexture } {
  const N = 256;
  let s = 12345;
  const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const mapa = (f0: number, oct: number) => {
    const o = new Float32Array(N * N);
    for (let k = 0, f = f0, a = 1; k < oct; k++, f *= 2, a *= 0.55) {
      const g = Float32Array.from({ length: f * f }, r);
      for (let y = 0; y < N; y++) {
        const v = (y / N) * f, j = Math.floor(v), q = v - j, w = q * q * (3 - 2 * q), a0 = (j % f) * f, a1 = ((j + 1) % f) * f;
        for (let x = 0; x < N; x++) { const u = (x / N) * f, i = Math.floor(u), p = u - i, h = p * p * (3 - 2 * p), i1 = (i + 1) % f; o[y * N + x] += a * ((g[a0 + i] * (1 - h) + g[a0 + i1] * h) * (1 - w) + (g[a1 + i] * (1 - h) + g[a1 + i1] * h) * w); }
      }
    }
    let mi = 9, ma = -9;
    for (const v of o) { mi = Math.min(mi, v); ma = Math.max(ma, v); }
    for (let i = 0; i < o.length; i++) o[i] = (o[i] - mi) / (ma - mi);
    return o;
  };
  const tex = (d: Uint8Array<ArrayBuffer>) => { const t = new THREE.DataTexture(d, N, N); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.needsUpdate = true; return t; };
  const M = [mapa(8, 5), mapa(8, 5), mapa(8, 5), mapa(32, 3)], a = new Uint8Array(N * N * 4), b = new Uint8Array(N * N * 4), h = mapa(8, 5), e = mapa(16, 4);
  for (let i = 0; i < N * N; i++) for (let k = 0; k < 4; k++) a[i * 4 + k] = M[k][i] * 255;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = y * N + x, dx = h[y * N + ((x + 1) % N)] - h[y * N + ((x + N - 1) % N)], dy = h[((y + 1) % N) * N + x] - h[((y + N - 1) % N) * N + x];
    b.set([127.5 - dx * 900, 127.5 - dy * 900, h[i] * 255, e[i] * 255].map((v) => Math.min(255, Math.max(0, v))), i * 4);
  }
  return { rui: tex(a), ola: tex(b) };
}

export function buildSelva(renderer: THREE.WebGLRenderer, scene: THREE.Scene, quality: Calidad, A: SelvaAssets): SelvaVisuals {
  const baja = quality === "low", alta = quality === "high", cab = A.cab;
  const root = new THREE.Group();
  root.name = "mapa";
  const SOL = new THREE.Vector3(-0.66, 0.73, 0.16).normalize(), colorSol = new THREE.Color(1, 0.9, 0.74), FSOL = 7;
  const saca = ([o, n, c, st, tri]: D) => { const r = new Uint8Array(c * st); MeshoptDecoder.decodeGltfBuffer(r, c, st, A.datos.subarray(o, o + n), tri ? "TRIANGLES" : "ATTRIBUTES"); return r; };
  const uT = { value: 0 }, zonas = creaZonas(ZONAS, LIBRE, uT, 0.35, true);
  root.add(zonas.group);

  // ---------- Luz ya calculada ----------
  const arriba = saca(cab.luz.arriba), abajo = saca(cab.luz.abajo), base = new Uint16Array(saca(cab.luz.base).buffer), { nx, ny, mx, my, na } = LUZ;
  const plana = (t: THREE.DataTexture | THREE.Data3DTexture) => { t.minFilter = t.magFilter = THREE.LinearFilter; t.unpackAlignment = 1; t.needsUpdate = true; return t; };
  const medio = new Uint16Array(nx * ny);
  for (let i = 0; i < medio.length; i++) medio[i] = THREE.DataUtils.toHalfFloat(base[i * 2] / 128 - 64);
  const R = rejillaSelva(), nor = new Uint8Array(R.nx * R.nz * 4);
  for (let j = 0; j < R.nz; j++) for (let i = 0; i < R.nx; i++) {
    const h = (a: number, b: number) => R.h[Math.min(R.nz - 1, Math.max(0, j + b)) * R.nx + Math.min(R.nx - 1, Math.max(0, i + a))], x = (h(-1, 0) - h(1, 0)) / 2, z = (h(0, -1) - h(0, 1)) / 2, l = Math.hypot(x, 1, z);
    nor.set([(x / l) * 127.5 + 127.5, (z / l) * 127.5 + 127.5, 0, 255], (j * R.nx + i) * 4);
  }
  const alturas = new THREE.DataTexture(R.h as Float32Array<ArrayBuffer>, R.nx, R.nz, THREE.RedFormat, THREE.FloatType);
  alturas.needsUpdate = true;
  const { rui, ola } = ruidos();
  const comun = {
    uT, uOjo: { value: new THREE.Vector3() }, uS: { value: SOL }, uSC: { value: new THREE.Vector3(colorSol.r, colorSol.g, colorSol.b).multiplyScalar(FSOL) }, uAmb: { value: 2.3 },
    uFa: { value: new THREE.Vector3(0.075, 0.1, 0.08) }, uFs: { value: new THREE.Vector3(0.14, 0.12, 0.07) }, uF: { value: new THREE.Vector3(0.0024, 13, 0.0007) },
    tPano: { value: A.pano }, tRui: { value: rui }, uZonaC: zonas.uZonaC, uZonaP: zonas.uZonaP,
    tBase: { value: plana(new THREE.DataTexture(medio, nx, ny, THREE.RedFormat, THREE.HalfFloatType)) }, tArr: { value: plana(new THREE.Data3DTexture(arriba, mx, my, na)) }, tAba: { value: plana(new THREE.Data3DTexture(abajo, mx, my, na)) },
    tF: { value: A.hojas }, tFn: { value: A.hojasN }, tT: { value: A.suelo }, tTn: { value: A.sueloN }, tR: { value: A.roca }, tRn: { value: A.rocaN },
    tSom: { value: null as THREE.Texture | null }, uSM: { value: new THREE.Matrix4() }, uSomT: { value: 1 / 4096 },
  };
  const def = { ...(baja ? {} : { SOMBRA: "" }), ...(alta ? { FINA: "" } : {}), ...(baja ? {} : { DETALLE: alta ? "40." : "20." }) };
  type Sh = { v: string; f: string };
  const mat = (s: Sh, uniforms: Record<string, { value: unknown }> = {}, mas: Partial<THREE.ShaderMaterialParameters> = {}, defines: Record<string, string> = {}) =>
    new THREE.ShaderMaterial({ vertexShader: s.v, fragmentShader: s.f, uniforms: { ...comun, ...uniforms }, defines: { ...def, ...defines }, fog: false, ...mas });

  // ---------- Modelos ----------
  const inter = (d: Uint8Array, tipo: "h" | "b") => new THREE.InterleavedBuffer(tipo === "h" ? new Int16Array(d.buffer) : new Int8Array(d.buffer), 4);
  const geo = (m: Malla, g: THREE.BufferGeometry = new THREE.BufferGeometry(), extra = "aW") => {
    const a = inter(saca(m.a), "h"), b = inter(saca(m.b), "b");
    g.setAttribute("position", new THREE.InterleavedBufferAttribute(a, 3, 0, false));
    g.setAttribute(extra, new THREE.InterleavedBufferAttribute(a, 1, 3, false));
    g.setAttribute("normal", new THREE.InterleavedBufferAttribute(b, 3, 0, true));
    if (m.c) g.setAttribute("uv", new THREE.BufferAttribute(new Uint16Array(saca(m.c).buffer), 2, true));
    if (m.d) g.setAttribute("aLuz", new THREE.BufferAttribute(saca(m.d), 4, true));
    g.setIndex(new THREE.BufferAttribute(new Uint16Array(saca(m.i).buffer), 1));
    return g;
  };
  const pon = (g: THREE.BufferGeometry, m: THREE.Material, nombre: string, orden: number, cull = false) => { const o = new THREE.Mesh(g, m); o.name = nombre; o.renderOrder = orden; o.frustumCulled = cull; o.matrixAutoUpdate = false; root.add(o); return o; };

  // ---------- Siembra: copias por celdas de 16 m ----------
  interface Nivel { mesh: THREE.Mesh; g: THREE.InstancedBufferGeometry; p: THREE.InstancedBufferAttribute; q: THREE.InstancedBufferAttribute; r: THREE.Vector4; n: number }
  interface Especie { tipo: string; P: Uint16Array; Q: Int16Array; ini: Uint32Array; niv: Nivel[]; alc: number[]; lejos: boolean }
  const especies: Especie[] = [], factor = baja ? 0.55 : alta ? 1.12 : 0.85;
  const yMin = new Float32Array(NC * NC).fill(1e9), yMax = new Float32Array(NC * NC).fill(-1e9);
  const nivel = (m: Malla, mt: THREE.ShaderMaterial, n: number, nombre: string, orden: number): Nivel => {
    const g = geo(m, new THREE.InstancedBufferGeometry()) as THREE.InstancedBufferGeometry, p = new THREE.InstancedBufferAttribute(new Uint16Array(n * 4), 4), q = new THREE.InstancedBufferAttribute(new Int16Array(n * 4), 4, true);
    p.setUsage(THREE.DynamicDrawUsage); q.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute("aP", p); g.setAttribute("aQ", q); g.instanceCount = 0;
    return { mesh: pon(g, mt, nombre, orden), g, p, q, r: mt.uniforms.uR.value as THREE.Vector4, n: 0 };
  };
  for (const [k, [dp, dq]] of Object.entries(cab.siembra)) {
    const [tipo, v] = k.split("_"), P = new Uint16Array(saca(dp).buffer), Q = new Int16Array(saca(dq).buffer), n = P.length / 4, ini = new Uint32Array(NC * NC + 1);
    for (let i = 0; i < n; i++) { const c = (P[i * 4] >> 11) + NC * (P[i * 4 + 2] >> 11), y = P[i * 4 + 1] / 128 - 64; ini[c + 1]++; yMin[c] = Math.min(yMin[c], y); yMax[c] = Math.max(yMax[c], y); }
    for (let c = 0; c < NC * NC; c++) ini[c + 1] += ini[c];
    const planta = cab.plantas[k], solido = cab.solidos[k], ms = planta ?? solido.n, baj = tipo === "helecho" || tipo === "suelo" || tipo === "arbo" || tipo === "oreja" || tipo === "platano";
    const hace = (ms: Malla[], tp: string, sol: { capa: number } | null) => ({
      tipo: tp, P, Q, ini, lejos: LEJOS.has(tipo), alc: ALCANCE[tp].map((a) => (a > 900 ? 900 : a * factor)),
      niv: ms.map((m, i) => nivel(m, sol
        ? mat(SOLIDO, { uE: { value: m.e }, uR: { value: new THREE.Vector4() }, uUv: { value: new THREE.Vector4(...(m.uv as [number, number, number, number])) }, uCapa: { value: Math.max(0, sol.capa) } }, {}, sol.capa < 0 ? { CORTEZA: "" } : {})
        : mat(PLANTA, { uE: { value: m.e }, uR: { value: new THREE.Vector4() }, uAlto: { value: baj ? m.h : 0 }, uTras: { value: tipo === "copa" ? 0.75 : 1 }, uSua: { value: tipo === "copa" ? (i ? 0.8 : 0.45) : tipo === "liana" ? 0.5 : i > 1 ? 0.5 : 0 } }, { side: THREE.DoubleSide }), n, `${tp}_${v}-${i}`, sol ? 2 : 3)),
    });
    especies.push(hace(ms, tipo, solido ?? null));
    if (tipo === "copa") especies.push(hace(cab.solidos[`madera_${v}`].n, "madera", { capa: -2 }));
  }

  const frustum = new THREE.Frustum(), mv = new THREE.Matrix4(), esfera = new THREE.Sphere(), ancha = new THREE.PerspectiveCamera(), ultima = { p: new THREE.Vector3(1e9, 0, 0), d: new THREE.Vector3(), z: 0 }, dir = new THREE.Vector3();
  const vis: { c: number; d: number; lejos: boolean; cerca: boolean }[] = [];
  const reparte = (cam: THREE.PerspectiveCamera) => {
    const zoom = Math.min(3, Math.tan(THREE.MathUtils.degToRad(36)) / Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)));
    cam.getWorldDirection(dir);
    if (ultima.p.distanceToSquared(cam.position) < 1 && ultima.d.dot(dir) > 0.9985 && Math.abs(ultima.z - zoom) < 0.05) return;
    ultima.p.copy(cam.position); ultima.d.copy(dir); ultima.z = zoom;
    // campo un poco más ancho: así no hace falta repartir en cada fotograma
    ancha.fov = Math.min(150, cam.fov + 9); ancha.aspect = cam.aspect * 1.06; ancha.near = 0.05; ancha.far = 700; ancha.updateProjectionMatrix();
    frustum.setFromProjectionMatrix(mv.multiplyMatrices(ancha.projectionMatrix, cam.matrixWorldInverse));
    vis.length = 0;
    for (let c = 0; c < NC * NC; c++) {
      if (yMax[c] < -1e8) continue;
      const x = ((c % NC) + 0.5) * CELDA - 256, z = (Math.floor(c / NC) + 0.5) * CELDA - 256, h = (yMax[c] - yMin[c]) / 2;
      esfera.center.set(x, yMin[c] + h + 1, z); esfera.radius = 12 + h;
      const d = Math.hypot(Math.max(0, Math.abs(cam.position.x - x) - CELDA / 2), Math.max(0, Math.abs(cam.position.z - z) - CELDA / 2)), cerca = frustum.intersectsSphere(esfera);
      esfera.center.y += 12; esfera.radius += 16;
      const lejos = cerca || frustum.intersectsSphere(esfera);
      if (lejos) vis.push({ c, d, lejos, cerca });
    }
    vis.sort((a, b) => a.d - b.d);
    for (const e of especies) {
      const na = e.alc.length;
      e.niv.forEach((l, i) => { const a = i ? e.alc[i - 1] * zoom : 0, b = e.alc[i] * zoom; l.r.set(a * 0.93, a, b * 0.93, b); l.n = 0; });
      for (const v of vis) {
        if (!(e.lejos || v.cerca)) continue;
        const i0 = e.ini[v.c], i1 = e.ini[v.c + 1];
        if (i0 === i1) continue;
        // la celda puede tocar dos niveles: cada copia se queda con el suyo en el sombreador
        for (let i = 0; i < na && i < e.niv.length; i++) {
          const l = e.niv[i];
          if (v.d >= l.r.w || v.d + DIAG <= l.r.x) continue;
          const dp = l.p.array as Uint16Array, dq = l.q.array as Int16Array;
          if (v.d >= l.r.x && v.d + DIAG <= l.r.w) { dp.set(e.P.subarray(i0 * 4, i1 * 4), l.n * 4); dq.set(e.Q.subarray(i0 * 4, i1 * 4), l.n * 4); l.n += i1 - i0; continue; }
          // celda en el borde de un nivel: copia por copia, con margen para lo que se mueva la cámara
          const lo = Math.max(0, l.r.x - 1.4) ** 2, hi = (l.r.w + 1.4) ** 2;
          for (let k = i0 * 4, n = l.n * 4; k < i1 * 4; k += 4) {
            const x = e.P[k] / 128 - 256 - cam.position.x, y = e.P[k + 1] / 128 - 64 - cam.position.y, z = e.P[k + 2] / 128 - 256 - cam.position.z, d = x * x + y * y + z * z;
            if (d < lo || d > hi) continue;
            for (let q = 0; q < 4; q++, n++) { dp[n] = e.P[k + q]; dq[n] = e.Q[k + q]; }
            l.n++;
          }
        }
      }
      for (const l of e.niv) {
        l.g.instanceCount = l.n; l.mesh.visible = l.n > 0;
        if (!l.n) continue;
        for (const t of [l.p, l.q]) { t.clearUpdateRanges(); t.addUpdateRange(0, l.n * 4); t.needsUpdate = true; }
      }
    }
  };

  // ---------- Terreno: la misma rejilla de los choques, en parches con tres niveles ----------
  const LADO = 28, px = Math.ceil((R.nx - 1) / LADO), pz = Math.ceil((R.nz - 1) / LADO);
  const parche = (paso: number) => {
    const n = LADO / paso, P: number[] = [], I: number[] = [], f = n + 3;
    for (let j = -1; j <= n + 1; j++) for (let i = -1; i <= n + 1; i++) { const fuera = i < 0 || j < 0 || i > n || j > n; P.push(Math.min(n, Math.max(0, i)), fuera ? paso * 0.9 : 0, Math.min(n, Math.max(0, j))); }
    for (let j = 0; j < f - 1; j++) for (let i = 0; i < f - 1; i++) { const a = j * f + i; I.push(a, a + f, a + 1, a + 1, a + f, a + f + 1); }
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); g.setIndex(I);
    const o = new THREE.InstancedBufferAttribute(new Float32Array(px * pz * 2), 2); o.setUsage(THREE.DynamicDrawUsage); g.setAttribute("aO", o); g.instanceCount = 0;
    return { g, o, paso };
  };
  const suelos = [1, 2, 4].map(parche), uTer = {
    tAlt: { value: alturas }, tNor: { value: plana(new THREE.DataTexture(nor, R.nx, R.nz)) }, tLuzS: { value: plana(new THREE.DataTexture(saca(cab.luz.suelo), nx, ny)) }, tMas: { value: plana(new THREE.DataTexture(saca(cab.mascara), 785, 585)) },
  };
  for (const s of suelos) pon(s.g, mat(TERRENO, { ...uTer, uPaso: { value: s.paso }, uE: { value: 1 } }, {}, { REJILLA: "" }), `terreno-${s.paso}`, 1);
  const cajas: { x: number; z: number; b: THREE.Sphere }[] = [];
  for (let j = 0; j < pz; j++) for (let i = 0; i < px; i++) {
    let a = 1e9, b = -1e9;
    for (let v = 0; v <= LADO; v++) for (let u = 0; u <= LADO; u++) { const h = R.h[Math.min(R.nz - 1, j * LADO + v) * R.nx + Math.min(R.nx - 1, i * LADO + u)]; a = Math.min(a, h); b = Math.max(b, h); }
    cajas.push({ x: i * LADO, z: j * LADO, b: new THREE.Sphere(new THREE.Vector3(R.x0 + (i + 0.5) * LADO, (a + b) / 2, R.z0 + (j + 0.5) * LADO), Math.hypot(LADO * 0.71, (b - a) / 2)) });
  }
  const real = new THREE.Frustum();
  const suelo = (cam: THREE.PerspectiveCamera, todo = false) => {
    real.setFromProjectionMatrix(mv.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    const n = [0, 0, 0], k = baja ? 0.6 : 1;
    for (const c of cajas) {
      if (!todo && !real.intersectsSphere(c.b)) continue;
      const d = Math.hypot(Math.max(0, Math.abs(cam.position.x - c.b.center.x) - LADO / 2), Math.max(0, Math.abs(cam.position.z - c.b.center.z) - LADO / 2)), i = todo || d < 42 * k ? 0 : d < 110 * k ? 1 : 2, a = suelos[i].o.array as Float32Array;
      a[n[i] * 2] = c.x; a[n[i] * 2 + 1] = c.z; n[i]++;
    }
    suelos.forEach((s, i) => { s.g.instanceCount = n[i]; s.o.needsUpdate = true; });
  };
  pon(geo(cab.afuera), mat(TERRENO, { ...uTer, uE: { value: cab.afuera.e } }), "afuera", 1);
  pon(geo(cab.raices), mat(SOLIDO, { uE: { value: cab.raices.e }, uUv: { value: new THREE.Vector4(...(cab.raices.uv as [number, number, number, number])) } }, {}, { SUELTO: "", CORTEZA: "" }), "raices", 2);

  // ---------- Ruinas ----------
  const mR = mat(RUINA, {
    uUv: { value: new THREE.Vector4(...(cab.uvR as [number, number, number, number])) },
    uRA: { value: cab.mats.map((k) => { const t = RUI[k] ?? [0, 0, 0, -1]; return new THREE.Vector4(t[0], t[1], t[2], t[3]); }) },
    uRB: { value: cab.mats.map((k) => { const t = RUI[k] ?? [0, 0, 0, 0, 0, 0.5, 0, 1]; return new THREE.Vector4(t[4], t[5], t[6], t[7]); }) },
    uRE: { value: cab.mats.map((k) => (TIRAS[k] ? new THREE.Vector3(-TIRAS[k], baja ? 1.15 : 4.2, 0) : k === "ambar" ? new THREE.Vector3(4, 1.7, 0.3).multiplyScalar(baja ? 0.35 : 1) : k === "cian" ? new THREE.Vector3(0.3, 2.6, 3.6).multiplyScalar(baja ? 0.35 : 1) : new THREE.Vector3())) },
  }, {}, { LUCES: "" });
  const ruinas = cab.ruinas.map((m, i) => { const g = geo(m, undefined, "aM"); g.computeBoundingSphere(); const o = pon(g, mR, `ruinas-${i}`, 0, true); g.boundingSphere!.center.multiplyScalar(0.006); g.boundingSphere!.radius *= 0.006; return o; });

  // ---------- Agua, cascadas y vapor ----------
  {
    const g = geo(cab.agua, undefined, "aH"), m = mat(AGUA, { tOla: { value: ola } }, { transparent: true, depthWrite: false });
    g.deleteAttribute("uv"); pon(g, m, "agua", 5);
    const c = new THREE.BufferGeometry();
    c.setAttribute("position", new THREE.BufferAttribute(new Float32Array(saca(cab.cascadas.p).buffer), 3)); c.setAttribute("aU", new THREE.BufferAttribute(new Float32Array(saca(cab.cascadas.u).buffer), 4)); c.setIndex(new THREE.BufferAttribute(new Uint16Array(saca(cab.cascadas.i).buffer), 1));
    pon(c, mat(CASCADA, {}, { transparent: true, depthWrite: false, side: THREE.DoubleSide }), "cascadas", 6);
    const v: number[] = [];
    cab.saltos.forEach(([x, y, z, h, w, dx, dz], s) => { const n = Math.round(4 + h * 0.5 + w * 0.5) * (baja ? 1 : 2); for (let i = 0; i < n; i++) { const t = (i + 0.5) / n, a = ((s * 7 + i * 13) % 17) / 17, f = 1 + Math.sqrt(h) * 0.7 * a; v.push(x + (t * 2 - 1) * w * -dz + dx * f, y + 0.4, z + (t * 2 - 1) * w * dx + dz * f, (i * 0.618 + s * 0.31) % 1, 1.4 + h * 0.16 + a * 1.2); } });
    const q = new THREE.InstancedBufferGeometry(), ib = new THREE.InstancedInterleavedBuffer(new Float32Array(v), 5);
    q.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1, 1], 3)); q.setIndex([0, 1, 2, 0, 2, 3]);
    q.setAttribute("aV", new THREE.InterleavedBufferAttribute(ib, 4, 0)); q.setAttribute("aT", new THREE.InterleavedBufferAttribute(ib, 1, 4)); q.instanceCount = v.length / 5;
    const vs = { v: VAPOR.v.replace("attribute vec4 aV;", "attribute vec4 aV; attribute float aT;").replace(/position\.z/g, "aT"), f: VAPOR.f };
    pon(q, mat(vs, {}, { transparent: true, depthWrite: false }), "vapor", 7);
  }

  // ---------- Cielo y montes lejanos ----------
  const domo = new THREE.SphereGeometry(620, 48, 32), mC = mat(CIELO, {}, { side: THREE.BackSide, depthWrite: false });
  const cielo = new THREE.Mesh(domo, mC);
  cielo.position.set(0, 44, 0); cielo.renderOrder = 4; cielo.frustumCulled = false; cielo.name = "cielo";
  root.add(cielo);
  const esc = new THREE.Scene(), dE = new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), new THREE.ShaderMaterial({ vertexShader: "varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }", fragmentShader: REFLEJO, uniforms: comun, side: THREE.BackSide }));
  esc.add(dE);
  const pmrem = new THREE.PMREMGenerator(renderer), env = pmrem.fromScene(esc, 0.03, 0.5, 200).texture;
  pmrem.dispose(); dE.geometry.dispose(); dE.material.dispose();
  scene.background = new THREE.Color(0x0a100c);
  scene.fog = new THREE.FogExp2(new THREE.Color(0.24, 0.29, 0.26), 0.0042);

  // ---------- Luz del ambiente para los personajes ----------
  const aire = { arriba: new THREE.Color(0.2, 0.25, 0.25), abajo: new THREE.Color(0.05, 0.06, 0.03), sol: 0.5 }, cub = [0.6, 2.2, 5, 10, 18, 29, 43];
  const mira = (p: THREE.Vector3, dt: number) => {
    const u = THREE.MathUtils.clamp((p.x + 196) / 4, 0, mx - 1.001), v = THREE.MathUtils.clamp((156 - p.z) / 4, 0, my - 1.001), h = p.y - 10 - (base[(Math.min(ny - 1, Math.max(0, Math.round(156 - p.z))) * nx + Math.min(nx - 1, Math.max(0, Math.round(p.x + 196)))) * 2] / 128 - 64);
    let k = 0; while (k < na - 2 && h > cub[k + 1]) k++;
    const t = THREE.MathUtils.clamp((h - cub[k]) / (cub[k + 1] - cub[k]), 0, 1), s = [0, 0, 0, 0, 0, 0, 0];
    for (let c = 0; c < 8; c++) { const i = Math.floor(u) + (c & 1), j = Math.floor(v) + ((c >> 1) & 1), l = k + (c >> 2), w = (c & 1 ? u % 1 : 1 - (u % 1)) * (c & 2 ? v % 1 : 1 - (v % 1)) * (c & 4 ? t : 1 - t), o = ((l * my + j) * mx + i) * 4; for (let q = 0; q < 3; q++) { s[q] += w * (arriba[o + q] / 255) ** 2 * 4; s[q + 4] += w * (abajo[o + q] / 255) ** 2 * 4; } s[3] += (w * arriba[o + 3]) / 255; }
    const f = 1 - Math.exp(-dt * 4), am = comun.uAmb.value;
    aire.arriba.lerp(tmpC.setRGB(s[0] * am, s[1] * am, s[2] * am), f); aire.abajo.lerp(tmpC.setRGB(s[4] * am, s[5] * am, s[6] * am), f); aire.sol += (s[3] - aire.sol) * f;
  };
  const tmpC = new THREE.Color();

  // ---------- Sombra del sol de todo el mapa ----------
  const sombra = (sol: THREE.DirectionalLight) => {
    const lado = Math.min(alta ? 4096 : 3072, renderer.capabilities.maxTextureSize), rt = new THREE.WebGLRenderTarget(lado, lado, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    const cam = sol.shadow.camera;
    sol.position.copy(SOL).multiplyScalar(260).add(sol.target.position.set(0, 10, 0));
    sol.updateMatrixWorld(); sol.target.updateMatrixWorld();
    cam.position.copy(sol.position); cam.lookAt(sol.target.position); cam.updateMatrixWorld();
    // caja justa: las esquinas del mapa jugable, del fondo del río a las copas
    const c = new THREE.Box3(), v = new THREE.Vector3();
    for (const x of [-198, 198]) for (const z of [-140, 158]) for (const y of [-4, 62]) c.expandByPoint(v.set(x, y, z).applyMatrix4(cam.matrixWorldInverse));
    Object.assign(cam, { left: c.min.x, right: c.max.x, bottom: c.min.y, top: c.max.y, near: Math.max(1, -c.max.z - 20), far: -c.min.z + 20 });
    cam.updateProjectionMatrix();
    const S = new THREE.Scene(), basura: { dispose(): void }[] = [], mesh = (g: THREE.BufferGeometry, m: THREE.ShaderMaterial) => { const o = new THREE.Mesh(g, m); o.frustumCulled = false; S.add(o); basura.push(m); return o; };
    const sm = (v: string, f: string, u: Record<string, { value: unknown }>) => new THREE.ShaderMaterial({ vertexShader: v, fragmentShader: f, uniforms: { tF: comun.tF, tAlt: uTer.tAlt, ...u }, side: THREE.DoubleSide });
    for (const e of especies) {
      const i = Math.min(e.tipo === "madera" ? 0 : 1, e.niv.length - 1), src = e.niv[i], g = new THREE.InstancedBufferGeometry(), u = (src.mesh.material as THREE.ShaderMaterial).uniforms;
      if (e.tipo === "suelo") continue;
      g.index = src.g.index; for (const k of ["position", "uv", "aW"]) g.setAttribute(k, src.g.getAttribute(k));
      const p = new THREE.InstancedBufferAttribute(e.P, 4), q = new THREE.InstancedBufferAttribute(e.Q, 4, true);
      g.setAttribute("aP", p); g.setAttribute("aQ", q); g.instanceCount = e.P.length / 4;
      basura.push({ dispose: () => { for (const k of ["position", "uv", "aW"]) g.deleteAttribute(k); g.setIndex(null); g.dispose(); } });
      const pl = !!u.uTras; mesh(g, sm(SOMBRA.planta, pl ? SOMBRA.plantaF : SOMBRA.f, { uE: u.uE }));
    }
    for (const o of ruinas) mesh(o.geometry, sm(SOMBRA.solido, SOMBRA.f, { uE: { value: 0.006 } }));
    mesh(root.getObjectByName("raices") instanceof THREE.Mesh ? (root.getObjectByName("raices") as THREE.Mesh).geometry : new THREE.BufferGeometry(), sm(SOMBRA.solido, SOMBRA.f, { uE: { value: cab.raices.e } }));
    ultima.p.set(1e9, 0, 0);
    suelo(new THREE.PerspectiveCamera(), true);
    mesh(suelos[0].g, sm(SOMBRA.terreno, SOMBRA.f, { uPaso: { value: 1 } }));
    const antes = renderer.getRenderTarget(), color = renderer.getClearColor(new THREE.Color()), alfa = renderer.getClearAlpha(), sm0 = renderer.shadowMap.enabled;
    renderer.shadowMap.enabled = false;
    renderer.setRenderTarget(rt); renderer.setClearColor(0xffffff, 1); renderer.clear(); renderer.render(S, cam);
    renderer.setRenderTarget(antes); renderer.setClearColor(color, alfa); renderer.shadowMap.enabled = sm0;
    for (const b of basura) b.dispose();
    sol.shadow.mapSize.set(lado, lado); sol.shadow.map?.dispose(); sol.shadow.map = rt; sol.shadow.autoUpdate = false; sol.shadow.needsUpdate = false;
    sol.shadow.matrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
    sol.shadow.bias = -0.0009; sol.shadow.normalBias = 0.05; sol.shadow.radius = 1.5;
    comun.tSom.value = rt.texture; comun.uSM.value.copy(sol.shadow.matrix); comun.uSomT.value = 1 / lado;
  };

  return {
    group: root,
    light: { dir: SOL, color: colorSol, intensity: FSOL, env, envIntensity: 0.3, exposure: baja ? 1.65 : 1.8 },
    aire, sombra, rayos: baja ? null : new RayosPass(comun, alta),
    update(time, dt, camera) {
      uT.value = time;
      camera.updateMatrixWorld();
      comun.uOjo.value.copy(camera.position);
      zonas.update(dt);
      reparte(camera);
      suelo(camera);
      mira(camera.position, dt);
    },
    setZonas: zonas.setZonas,
  };
}

/** Rayos de sol entre las copas: avanza por la bruma a un tercio de resolución mirando la sombra fija del sol. */
class RayosPass extends Pass {
  private rt: THREE.WebGLRenderTarget;
  private q1: FullScreenQuad; private q2: FullScreenQuad;
  private m1: THREE.ShaderMaterial; private m2: THREE.ShaderMaterial;
  private tam = new THREE.Vector2();
  cam: THREE.PerspectiveCamera | null = null;
  constructor(comun: Record<string, { value: unknown }>, private alta: boolean) {
    super("RayosPass");
    this.needsDepthTexture = true;
    this.rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false });
    const v = "varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 1., 1.); }", prof = `uniform sampler2D tDep; uniform vec2 uNF; float lejosA(vec2 u){ float z = texture2D(tDep, u).r; return uNF.x * uNF.y / (uNF.y - z * (uNF.y - uNF.x)); }`;
    this.m1 = new THREE.ShaderMaterial({
      vertexShader: v, depthTest: false, depthWrite: false, defines: { N: alta ? 26 : 18 },
      uniforms: { tSom: comun.tSom, uSM: comun.uSM, uS: comun.uS, tRui: comun.tRui, uT: comun.uT, tDep: { value: null }, uNF: { value: new THREE.Vector2() }, uPI: { value: new THREE.Matrix4() }, uW: { value: new THREE.Matrix4() } },
      fragmentShader: `
#include <packing>
uniform sampler2D tSom, tRui; uniform mat4 uSM, uPI, uW; uniform vec3 uS; uniform float uT; varying vec2 vUv; ${prof}
void main(){ vec4 h = uPI * vec4(vUv * 2. - 1., 1., 1.); vec3 r = h.xyz / h.w; float z = lejosA(vUv); r *= min(z, 130.) / -r.z; float L = length(r); vec3 d = mat3(uW) * (r / L), o = uW[3].xyz; L = min(L, 130.);
  float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))), s = 0.; for (int i = 0; i < N; i++) { float a = (float(i) + j) / float(N); float t = L * a * a, dt = L * 2. * a / float(N); vec3 p = o + d * t; float e = .0042 * exp(-clamp((p.y - 12.) / 17., -.6, 9.)) * (.55 + .9 * texture2D(tRui, p.xz * .012 + vec2(uT * .002, p.y * .01)).r); vec3 c = (uSM * vec4(p, 1.)).xyz; if (abs(c.x - .5) < .5 && abs(c.y - .5) < .5) s += e * dt * step(c.z - .001, unpackRGBAToDepth(texture2D(tSom, c.xy))); }
  float g = .55, mu = dot(d, uS), f = .30 + .70 * (1. - g * g) / pow(1. + g * g - 2. * g * mu, 1.5) * .5; gl_FragColor = vec4(s * f, z, 0., 1.); }`,
    });
    this.m2 = new THREE.ShaderMaterial({
      vertexShader: v, depthTest: false, depthWrite: false,
      uniforms: { tIn: { value: null }, tRay: { value: this.rt.texture }, tDep: this.m1.uniforms.tDep, uNF: this.m1.uniforms.uNF, uPx: { value: new THREE.Vector2() } },
      fragmentShader: `uniform sampler2D tIn, tRay; uniform vec2 uPx; varying vec2 vUv; ${prof}
void main(){ vec4 c = texture2D(tIn, vUv); float z = lejosA(vUv), s = 0., w = 0.; for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 e = vec2(float(x), float(y)); vec4 r = texture2D(tRay, vUv + e * uPx * 1.15); float k = exp(-dot(e, e) * .35) / (.02 + abs(r.g - z) / max(z, .5)); s += r.r * k; w += k; }
  gl_FragColor = vec4(c.rgb + vec3(1., .88, .66) * min(s / w, 2.) * 1.05, c.a); }`,
    });
    this.q1 = new FullScreenQuad(this.m1); this.q2 = new FullScreenQuad(this.m2);
  }
  override setDepthTexture(t: THREE.Texture) { this.m1.uniforms.tDep.value = t; }
  override setSize(w: number, h: number) { const k = this.alta ? 2 : 3; this.rt.setSize(Math.ceil(w / k), Math.ceil(h / k)); (this.m2.uniforms.uPx.value as THREE.Vector2).set(k / w, k / h); this.tam.set(w, h); }
  override render(renderer: THREE.WebGLRenderer, input: THREE.WebGLRenderTarget, output: THREE.WebGLRenderTarget | null) {
    const c = this.cam, u = this.m1.uniforms;
    if (!c) return;
    (u.uNF.value as THREE.Vector2).set(c.near, c.far); (u.uPI.value as THREE.Matrix4).copy(c.projectionMatrixInverse); (u.uW.value as THREE.Matrix4).copy(c.matrixWorld);
    renderer.setRenderTarget(this.rt); this.q1.render(renderer);
    this.m2.uniforms.tIn.value = input.texture;
    renderer.setRenderTarget(this.renderToScreen ? null : output); this.q2.render(renderer);
  }
}
