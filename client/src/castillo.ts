// @ts-nocheck
// Escena de «El Castillo»: el dibujo de la propuesta aprobada, pasado de three r128 a r181 casi tal cual.
// El trazado (muros, losas, escaleras, techos, muebles…) sale de shared/src/castillo.ts, que también da las
// cajas que chocan: aquí se dibuja cada pieza y se añade lo que solo se ve (cerchas, bóvedas, velas, tapices…).
//
// Cambios respecto a la propuesta:
//  - colores: en r181 el hex ya es sRGB → lineal (lin() ya no convierte) y las texturas sRGB las
//    decodifica la tarjeta gráfica (sin pow(2.2) en los sombreadores);
//  - el castillo está Y0 = 4,5 m más arriba (la bodega queda en el suelo del juego): los sombreadores
//    trabajan con la altura del diseño (vW.y = y del mundo − Y0);
//  - las luces son físicas: la intensidad del sol y del cielo se multiplica por π para verse igual;
//  - sin cámara, interfaz, posproceso ni corte de techos propios: los pone el juego;
//  - las llamas son una sola malla con instancias (cada sprite costaba un dibujo).
//
// Recursos: texturas fotográficas, cielo y modelos de Poly Haven (CC0).
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { SimplexNoise } from "three/addons/math/SimplexNoise.js";
import { APSE, CELL, CELLAR_RUNS, CHAP, CSTAIR, GUARD, KIT, PIECES, STAIRH, STEP, Y0 } from "../../shared/src/castillo";

const MODELS = ["lantern_chandelier_01", "large_castle_door", "gothic_statue", "kite_shield", "stone_fire_pit", "wine_barrel_01", "GothicCabinet_01", "wooden_candlestick", "wooden_lantern_01", "cannon_01", "wooden_crate_01", "wooden_crate_02", "antique_estoc", "ornate_war_hammer", "wooden_axe"];

export interface CastilloAssets { tex: Record<string, THREE.Texture>; mod: Record<string, THREE.Object3D> }

/** Carga las texturas fotográficas, el cielo y los modelos. Lo que falle se dibuja sin textura (o no se pone). */
export async function loadCastilloAssets(base: string): Promise<CastilloAssets> {
  const A = { tex: {}, mod: {} };
  const jobs = [];
  const tl = new THREE.TextureLoader();
  const tex = (file, srgb) => jobs.push(tl.loadAsync(base + file).then((t) => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    A.tex[file.replace(/\.\w+$/, "")] = t;
  }).catch((e) => console.warn("El Castillo: falta", file, e)));
  for (const k of ["wall", "wallx", "plaster", "floor", "cobble", "board", "door", "cloth", "slate", "beam", "roof", "grass", "rock"]) { tex(k + "_d.jpg", true); tex(k + "_n.jpg", false); }
  tex("sky_bg.jpg", true);
  const gl = new GLTFLoader();
  for (const k of MODELS) jobs.push(gl.loadAsync(base + "m_" + k + ".gltf").then((g) => { A.mod[k] = g.scene; }).catch((e) => console.warn("El Castillo: falta", k, e)));
  await Promise.all(jobs);
  return A;
}

export interface CastilloVisuals {
  group: THREE.Group;
  /** Sol de la tarde, cielo y exposición (los aplica el juego a sus propias luces). */
  light: { dir: THREE.Vector3; color: THREE.Color; intensity: number; hemiSky: THREE.Color; hemiGround: THREE.Color; hemiIntensity: number; exposure: number; env: THREE.Texture };
  /** Hace titilar el fuego, las velas y las antorchas. */
  update(time: number, dt: number, camera: THREE.Camera): void;
}

export function buildCastillo(renderer: THREE.WebGLRenderer, scene: THREE.Scene, quality: "low" | "medium" | "high", A: CastilloAssets): CastilloVisuals {
  const small = quality !== "high";
  const shadows = quality !== "low";
  const world = new THREE.Group();
  world.position.y = Y0;
  const lin = (hex) => new THREE.Color(hex);
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const TAU = Math.PI * 2, PI = Math.PI;
  const lo = (a, b) => Math.min(a, b), hi = (a, b) => Math.max(a, b);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  let sd = 7; const rr = () => (sd = sd * 16807 % 2147483647) / 2147483647;
  const RT = (k) => { const t = A.tex[k]; if (t) t.anisotropy = aniso; return t || null; };
  function drawTex(W, H, draw, srgb = true) { const c = document.createElement("canvas"); c.width = W; c.height = H; draw(c.getContext("2d"), W, H); const t = new THREE.CanvasTexture(c); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = aniso; return t; }
  const Y0S = Y0.toFixed(2);

  // ---- luz: sol de la tarde que entra por ventanas, luz ambiente que baja dentro de las salas y luces cálidas (antorchas, velas, fuego) ----
  const SUN = new THREE.Vector3(-0.32, Math.sin(THREE.MathUtils.degToRad(27)), 0.86).normalize(); // hacia el sol: del sur-suroeste, bajo
  // volúmenes bajo techo: [x0, y0, z0, x1, y1, z1, cuánta luz del cielo entra (0..1)]
  const IND = [];
  const ind = (x0, y0, z0, x1, y1, z1, k) => IND.push([x0, y0, z0, x1, y1, z1, k]);
  ind(-20, -1, -37, 20, 19, -20.5, 0.6); ind(-8, -1, 20.5, 8, 21, 45, 0.58); ind(-36, -6, -4, 36, -0.7, 4, 0.2);
  for (const s of [1, -1]) {
    const X = (a, b) => (s > 0 ? [a, b] : [-b, -a]);
    for (const [x0, z0, x1, z1] of [...GUARD, ...STAIRH]) { const [a, b] = X(x0, x1); ind(a, -1, z0, b, 9.7, z1, 0.42); }
    { const [a, b] = X(-47, -25.5); ind(a, -1, -19, b, 9.7, 19, 0.46); }
    { const [a, b] = X(-24, -20); ind(a, -1, -19, b, 9.7, 19, 0.8); }
    { const [a, b] = X(KIT.x0, KIT.x1); ind(a, -1, KIT.z0, b, 9, KIT.z1, 0.42); }
    for (const zs of [1, -1]) { const [a, b] = X(-48.5, -37.5); ind(a, -1, zs > 0 ? 27.5 : -38.5, b, 14.8, zs > 0 ? 38.5 : -27.5, 0.4); }
  }
  const NI = IND.length;
  const uBoxA = { value: IND.map((b) => new THREE.Vector4(b[0], b[1], b[2], b[6])) }, uBoxB = { value: IND.map((b) => new THREE.Vector3(b[3], b[4], b[5])) };
  // luces cálidas sin sombra: [x, y, z, alcance] y color (se suman en el sombreador, hasta 44)
  const WARM = [];
  const warm = (x, y, z, r, col, k = 1, flick = 1) => { if (WARM.length < 44) WARM.push({ p: [x, y, z], r: r * 1.15, c: lin(col).multiplyScalar(k * 1.4), flick, ph: rr() * 9 }); };
  const uWP = { value: [] }, uWC = { value: [] }, NW_MAX = 44;
  for (let i = 0; i < NW_MAX; i++) { uWP.value.push(new THREE.Vector4(0, -100, 0, 0.01)); uWC.value.push(new THREE.Color(0, 0, 0)); }
  const uAmb = { value: 1 };
  const LGLSL = `uniform vec4 uBoxA[${NI}]; uniform vec3 uBoxB[${NI}]; uniform vec4 uWP[${NW_MAX}]; uniform vec3 uWC[${NW_MAX}]; uniform float uAmb;
float indoorK(vec3 p) { float k = 1.0;
  for (int i = 0; i < ${NI}; i++) { vec3 a = uBoxA[i].xyz, b = uBoxB[i];
    vec3 d = min(p - a, b - p); float e = min(min(d.x, d.z), d.y);
    if (e > -0.3) k = min(k, mix(1.0, uBoxA[i].w, smoothstep(-0.3, 1.2, e))); }
  return k; }
vec3 warmL(vec3 p, vec3 n) { vec3 s = vec3(0.0);
  for (int i = 0; i < ${NW_MAX}; i++) { vec3 d = uWP[i].xyz - p; float r = uWP[i].w, l = length(d);
    if (l < r) { float f = 1.0 - l / r; s += uWC[i] * (f * f) * (0.35 + 0.65 * max(dot(n, d / max(l, 0.001)), 0.0)) / (1.0 + l * l * 0.04); } }
  return s; }`;

  // ---- materiales: suciedad junto al suelo, manchas grandes para que la textura no se repita, luz ambiente según el lugar ----
  const FLOORS = "float floorBelow(float y){ return y < -0.2 ? -4.5 : y < 4.8 ? 0.0 : y < 9.8 ? 5.0 : y < 14.8 ? 10.0 : 15.0; }\n";
  const GLN = "float hsh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }\nfloat vnz(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hsh(i), hsh(i + vec2(1.0, 0.0)), f.x), mix(hsh(i + vec2(0.0, 1.0)), hsh(i + vec2(1.0, 1.0)), f.x), f.y); }\n";
  // sin sombras (calidad baja) el sol entraría por los techos: dentro de las salas se apaga
  const NOSHADOW = shadows ? "" : "\n{ float dk = mix(0.1, 1.0, smoothstep(0.62, 0.97, indoorK(vW))); reflectedLight.directDiffuse *= dk; reflectedLight.directSpecular *= dk; }";
  const CLAMP = "gl_FragColor.rgb = min(gl_FragColor.rgb, vec3(40.0));";
  function enhance(mat, opt = {}) {
    const uGM = { value: new THREE.Vector2(opt.grime ?? 0.45, opt.mottle ?? 0.18) };
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, { uBoxA, uBoxB, uWP, uWC, uAmb, uGM });
      if (opt.pre) opt.pre(sh);
      sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vW; varying vec3 vNW;")
        .replace("#include <fog_vertex>", `#include <fog_vertex>\nvec4 wpC = vec4(transformed, 1.0); vec3 wnC = objectNormal;\n#ifdef USE_INSTANCING\nwpC = instanceMatrix * wpC; wnC = mat3(instanceMatrix) * wnC;\n#endif\nvW = (modelMatrix * wpC).xyz - vec3(0.0, ${Y0S}, 0.0); vNW = normalize(mat3(modelMatrix) * wnC);`);
      let fs = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vW; varying vec3 vNW;\n" + GLN + FLOORS + LGLSL);
      fs = fs.replace("#include <clipping_planes_fragment>", "#include <clipping_planes_fragment>\n//CUT");
      // suciedad y manchas van como uniform (no escritas en el código): todos los materiales comparten shader
      fs = fs.replace("void main() {", "uniform vec2 uGM;\nvoid main() {");
      fs = fs.replace("#include <map_fragment>", `#include <map_fragment>
{ float up = vW.y - floorBelow(vW.y); float vert = 1.0 - abs(vNW.y);
  float g = (1.0 - smoothstep(0.0, 0.9, up)) * vert * uGM.x;
  float m = vnz(vW.xz * 0.23 + vW.y * 0.31) * 0.6 + vnz(vW.zx * 0.71 - vW.y * 0.5) * 0.4;
  diffuseColor.rgb *= (1.0 - g) * (1.0 - uGM.y + 2.0 * uGM.y * m); }`);
      fs = fs.replace("#include <lights_fragment_end>", `{ float ik = indoorK(vW) * uAmb; irradiance *= ik; iblIrradiance *= ik; radiance *= mix(0.25, 1.0, ik);
  vec3 nW = normalize((vec4(normal, 0.0) * viewMatrix).xyz); irradiance += warmL(vW, nW) * 3.14159; }${NOSHADOW}
#include <lights_fragment_end>`);
      // un reflejo del sol en agua o metal pulido pasa de lo que guarda la imagen intermedia (media precisión):
      // sin tope se vuelve infinito y el resplandor lo esparce por toda la pantalla (negra)
      fs = fs.replace("#include <opaque_fragment>", "#include <opaque_fragment>\n" + CLAMP);
      sh.fragmentShader = fs;
      if (opt.post) opt.post(sh);
    };
    // solo los que cambian el código (pasto) llevan su propia clave; el resto comparte programa
    mat.customProgramCacheKey = () => "cas:" + (opt.pre || opt.post ? opt.key : "") + (shadows ? "" : "ns");
    return mat;
  }
  const S = (o, opt) => enhance(new THREE.MeshStandardMaterial(Object.assign({ envMapIntensity: 0.7, side: THREE.DoubleSide }, o)), opt);
  // textura de foto con su tamaño real en metros (las caras llevan coordenadas en metros)
  const T = (k, size, rot = 0) => { const t = RT(k); if (!t) return null; const q = t.clone(); q.needsUpdate = true; q.repeat.set(1 / size, 1 / size); if (rot) { q.center.set(0.5, 0.5); q.rotation = rot; } q.anisotropy = aniso; return q; };
  const PBR = (k, size, o = {}, opt = {}, rot = 0) => S(Object.assign({ map: T(k + "_d", size, rot), normalMap: T(k + "_n", size, rot), roughness: 0.9 }, o), opt);
  const M = {
    wall: PBR("wall", 3.2, { color: lin(0xf0e8dc) }),
    wallx: PBR("wallx", 3.0, { color: lin(0xe8e0d4) }),
    cellar: PBR("wallx", 2.6, { color: lin(0xb8aa98) }, { grime: 0.6, key: "c" }),
    outer: PBR("slate", 3.4, { color: lin(0xe6dfd4) }, { grime: 0.25, key: "o" }),
    plaster: PBR("plaster", 2.4, { color: lin(0xf4ece0), roughness: 0.95 }, { grime: 0.25, mottle: 0.12, key: "p" }),
    floor: PBR("floor", 3.0, { color: lin(0xf4ebde), roughness: 0.82 }, { grime: 0, mottle: 0.22, key: "f" }),
    cfloor: PBR("floor", 2.6, { color: lin(0xa89a88), roughness: 0.85 }, { grime: 0, mottle: 0.3, key: "cf" }),
    cobble: PBR("cobble", 3.2, { color: lin(0xe8e0d2), roughness: 0.9 }, { grime: 0, mottle: 0.25, key: "cb" }),
    board: PBR("board", 2.2, { color: lin(0xf2e2cc), roughness: 0.8 }, { grime: 0, mottle: 0.15, key: "b" }),
    beam: PBR("beam", 2.0, { color: lin(0x8a6e52), roughness: 0.85 }, { grime: 0, mottle: 0.2, key: "bm" }),
    darkwood: PBR("beam", 1.6, { color: lin(0x6a5038), roughness: 0.7 }, { grime: 0, mottle: 0.12, key: "dw" }),
    door: PBR("door", 2.4, { color: lin(0xbfa88e), roughness: 0.75 }, { grime: 0, key: "d" }),
    roof: PBR("roof", 2.2, { color: lin(0xd8c8b8), roughness: 0.8 }, { grime: 0, mottle: 0.3, key: "r" }),
    ceil: PBR("board", 2.2, { color: lin(0xb39a7e), roughness: 0.85 }, { grime: 0, mottle: 0.15, key: "ce" }),
    sack: S({ color: lin(0xb8a582), roughness: 1 }, { grime: 0, mottle: 0.25, key: "sk" }),
    linen: S({ color: lin(0xe6dcc8), roughness: 0.95 }, { grime: 0, mottle: 0.1, key: "ln" }),
    cloth: PBR("cloth", 1.2, { color: lin(0x8c2a22), roughness: 0.95, envMapIntensity: 0.3 }, { grime: 0, mottle: 0.1, key: "cl" }),
    clothB: PBR("cloth", 1.2, { color: lin(0x2c3e66), roughness: 0.95, envMapIntensity: 0.3 }, { grime: 0, mottle: 0.1, key: "cl" }),
    iron: S({ color: lin(0x2c2a28), metalness: 0.7, roughness: 0.55 }, { grime: 0, mottle: 0.1, key: "i" }),
    gold: S({ color: lin(0xc9a050), metalness: 0.9, roughness: 0.32 }, { grime: 0, mottle: 0.05, key: "g" }),
    candle: S({ color: lin(0xf2e6c8), roughness: 0.6, emissive: lin(0x3a2a10) }, { grime: 0, mottle: 0, key: "cn" }),
    straw: null, books: null, water: null, grass: null,
  };

  // ---- ayudas de geometría: todo se arma en coordenadas del diseño y se junta por material ----
  const ACC = {};
  const add = (key, g, uvm = false) => { g.userData.uvm = uvm; (ACC[key] || (ACC[key] = [])).push(g); return g; };
  function box(key, x0, y0, z0, x1, y1, z1) {
    const g = new THREE.BoxGeometry(Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0));
    g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2); return add(key, g);
  }
  // coordenadas de textura en metros según hacia dónde mira cada cara
  function worldUV(g) {
    const P = g.attributes.position, N = g.attributes.normal, uv = new Float32Array(P.count * 2);
    for (let i = 0; i < P.count; i++) {
      const ax = Math.abs(N.getX(i)), ay = Math.abs(N.getY(i)), az = Math.abs(N.getZ(i)), x = P.getX(i), y = P.getY(i), z = P.getZ(i);
      if (ay >= ax && ay >= az) { uv[i * 2] = x; uv[i * 2 + 1] = z; } else if (ax >= az) { uv[i * 2] = z; uv[i * 2 + 1] = y; } else { uv[i * 2] = x; uv[i * 2 + 1] = y; }
    }
    g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  }
  // cilindro con coordenadas de textura en metros (columnas, pozo)
  function cylM(rt, rb, h, seg, x, y, z, open = false) {
    const g = new THREE.CylinderGeometry(rt, rb, h, seg, 1, open), uv = g.attributes.uv, P = g.attributes.position;
    for (let i = 0; i < uv.count; i++) { const py = P.getY(i); if (Math.abs(Math.abs(py) - h / 2) < 1e-4 && g.attributes.normal.getY(i) !== 0) { uv.setXY(i, P.getX(i), P.getZ(i)); } else uv.setXY(i, uv.getX(i) * TAU * (rt + rb) / 2, uv.getY(i) * h); }
    g.translate(x, y + h / 2, z); return g;
  }
  function holePath(h, a0) {
    const p = new THREE.Path(), u0 = h.u - h.w / 2 - a0, u1 = h.u + h.w / 2 - a0, v0 = h.y, w = h.w;
    if (h.circle) { p.absarc(h.u - a0, h.y, h.r, 0, TAU, false); return p; }
    if (h.arch === "p") { const sp = h.y + h.h - 0.866 * w; p.moveTo(u0, v0); p.lineTo(u1, v0); p.lineTo(u1, sp); p.absarc(u0, sp, w, 0, PI / 3, false); p.absarc(u1, sp, w, PI * 2 / 3, PI, false); p.lineTo(u0, v0); }
    else if (h.arch === "r") { const sp = h.y + h.h - w / 2; p.moveTo(u0, v0); p.lineTo(u1, v0); p.lineTo(u1, sp); p.absarc((u0 + u1) / 2, sp, w / 2, 0, PI, false); p.lineTo(u0, v0); }
    else { p.moveTo(u0, v0); p.lineTo(u1, v0); p.lineTo(u1, v0 + h.h); p.lineTo(u0, v0 + h.h); p.lineTo(u0, v0); }
    return p;
  }
  const PANES = [];
  // muro recto con huecos (puertas y ventanas en arco). ax "x": corre de a0 a a1 en x, grosor de c0 a c1 en z; ax "z": al revés
  function wall(key, ax, a0, a1, c0, c1, y0, y1, holes = []) {
    const A0 = lo(a0, a1), A1 = hi(a0, a1), C0 = lo(c0, c1), C1 = hi(c0, c1), len = A1 - A0, sh = new THREE.Shape();
    sh.moveTo(0, y0); sh.lineTo(len, y0); sh.lineTo(len, y1); sh.lineTo(0, y1); sh.lineTo(0, y0);
    for (const h of holes) { sh.holes.push(holePath(h, A0)); if (h.glass) PANES.push({ h, ax, A0, cm: (C0 + C1) / 2 }); }
    const g = new THREE.ExtrudeGeometry(sh, { depth: C1 - C0, bevelEnabled: false, curveSegments: 14 });
    if (ax === "x") g.translate(A0, 0, C0); else { g.rotateY(-PI / 2); g.translate(C1, 0, A0); }
    return add(key, g);
  }
  // losa (suelo, piso de madera, azotea) con huecos rectangulares para las escaleras
  function slab(key, x0, z0, x1, z1, y0, y1, holes = []) {
    const X0 = lo(x0, x1), X1 = hi(x0, x1), Z0 = lo(z0, z1), Z1 = hi(z0, z1);
    const xs = [X0, X1], zs = [Z0, Z1];
    for (const [a, b, c, d] of holes) { xs.push(clamp(lo(a, c), X0, X1), clamp(hi(a, c), X0, X1)); zs.push(clamp(lo(b, d), Z0, Z1), clamp(hi(b, d), Z0, Z1)); }
    const ux = [...new Set(xs)].sort((a, b) => a - b), uz = [...new Set(zs)].sort((a, b) => a - b);
    for (let i = 0; i < ux.length - 1; i++) {
      let start = null;
      for (let j = 0; j <= uz.length - 1; j++) {
        const cx = (ux[i] + ux[i + 1]) / 2, cz = j < uz.length - 1 ? (uz[j] + uz[j + 1]) / 2 : null;
        const inHole = cz == null || holes.some(([a, b, c, d]) => cx > lo(a, c) && cx < hi(a, c) && cz > lo(b, d) && cz < hi(b, d));
        if (!inHole && start == null) start = uz[j];
        if (inHole && start != null) { box(key, ux[i], y0, start, ux[i + 1], y1, uz[j]); start = null; }
      }
    }
  }
  // escalera: escalones de 20 cm; si arranca en el aire lleva zancas de madera
  function stairs([x0, z0, x1, z1, ya, yb, ax, sg], key = "wall") {
    const n = Math.round((yb - ya) / STEP), run = ax === "x" ? x1 - x0 : z1 - z0, d = run / n, solid = ya <= 0.01;
    for (let i = 0; i < n; i++) {
      const t0 = sg > 0 ? i * d : run - (i + 1) * d, t1 = t0 + d, top = ya + (i + 1) * STEP, bot = solid ? ya - 0.05 : top - 0.45;
      if (ax === "x") box(key, x0 + t0, bot, z0, x0 + t1, top, z1); else box(key, x0, bot, z0 + t0, x1, top, z0 + t1);
    }
    if (!solid) for (const side of [0, 1]) {
      const L = Math.hypot(run, yb - ya) + 0.3, ang = Math.atan2(yb - ya, run) * sg;
      const g = ax === "x" ? new THREE.BoxGeometry(L, 0.32, 0.12) : new THREE.BoxGeometry(0.12, 0.32, L);
      if (ax === "x") { g.rotateZ(ang); g.translate((x0 + x1) / 2, (ya + yb) / 2 - 0.3, side ? z1 - 0.06 : z0 + 0.06); }
      else { g.rotateX(-ang); g.translate(side ? x1 - 0.06 : x0 + 0.06, (ya + yb) / 2 - 0.3, (z0 + z1) / 2); }
      add("beam", g);
    }
  }
  // parapeto con almenas
  function crenel(key, ax, a0, a1, c0, c1, y, high = 1.1, merlon = 0.95) {
    const A0 = lo(a0, a1), A1 = hi(a0, a1);
    if (ax === "x") box(key, A0, y, c0, A1, y + high, c1); else box(key, c0, y, A0, c1, y + high, A1);
    const n = Math.max(1, Math.round((A1 - A0) / 2.3)), w = (A1 - A0) / n;
    for (let i = 0; i < n; i++) { const m0 = A0 + i * w + w * 0.27, m1 = A0 + (i + 1) * w - w * 0.27; if (ax === "x") box(key, m0, y + high, c0, m1, y + high + merlon, c1); else box(key, c0, y + high, m0, c1, y + high + merlon, m1); }
  }
  // columna de piedra: plinto, basa, fuste, capitel y ábaco
  function column(x, z, y0, h, r = 0.3, key = "wall") {
    box(key, x - r - 0.14, y0, z - r - 0.14, x + r + 0.14, y0 + 0.22, z + r + 0.14);
    add(key, cylM(r + 0.08, r + 0.12, 0.16, 16, x, y0 + 0.22, z), true);
    add(key, cylM(r * 0.92, r, h - 0.88, 16, x, y0 + 0.38, z), true);
    add(key, cylM(r + 0.16, r * 0.92, 0.32, 16, x, y0 + h - 0.5, z), true);
    box(key, x - r - 0.2, y0 + h - 0.18, z - r - 0.2, x + r + 0.2, y0 + h, z + r + 0.2);
  }
  // arcada: muro sobre columnas con arcos de medio punto (perfil de abajo hecho de arcos)
  function arcade(key, ax, a0, a1, c0, c1, spring, top, cols, pier) {
    const A0 = lo(a0, a1), sh = new THREE.Shape(), pts = [A0, ...cols, hi(a0, a1)];
    sh.moveTo(0, top); sh.lineTo(pts[pts.length - 1] - A0, top);
    for (let i = pts.length - 1; i > 0; i--) {
      const r0 = pts[i] - A0 - pier / 2, l0 = pts[i - 1] - A0 + pier / 2, rad = (r0 - l0) / 2;
      sh.lineTo(r0, spring); sh.absarc((r0 + l0) / 2, spring, rad, 0, PI, false); sh.lineTo(l0, spring);
    }
    sh.lineTo(0, top);
    const g = new THREE.ExtrudeGeometry(sh, { depth: hi(c0, c1) - lo(c0, c1), bevelEnabled: false, curveSegments: 16 });
    if (ax === "x") g.translate(A0, 0, lo(c0, c1)); else { g.rotateY(-PI / 2); g.translate(hi(c0, c1), 0, A0); }
    return add(key, g);
  }
  // plano inclinado de techo (tejas por fuera, tablas por dentro): cuatro esquinas en orden
  function roofQuad(P, thick = 0.25, outKey = "roof", inKey = "ceil") {
    const v = P.map((p) => new THREE.Vector3(...p)), n = new THREE.Vector3().crossVectors(v[1].clone().sub(v[0]), v[3].clone().sub(v[0])).normalize();
    if (n.y < 0) { v.reverse(); n.negate(); }
    const mk = (off, flip) => {
      const q = v.map((p) => p.clone().addScaledVector(n, off)), g = new THREE.BufferGeometry(), idx = flip ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3];
      const pos = [], nor = [], nn = flip ? n.clone().negate() : n;
      for (const k of idx) { pos.push(q[k].x, q[k].y, q[k].z); nor.push(nn.x, nn.y, nn.z); }
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
      // tejas: coordenadas a lo largo de la pendiente para que no se estiren
      const e1 = q[1].clone().sub(q[0]).normalize(), e2 = new THREE.Vector3().crossVectors(nn, e1).normalize(), uv = [];
      for (const k of idx) { const d = q[k].clone().sub(q[0]); uv.push(d.dot(e1), d.dot(e2)); }
      g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); return g;
    };
    const ccw = (() => { const a = v[1].clone().sub(v[0]), b = v[2].clone().sub(v[0]); return new THREE.Vector3().crossVectors(a, b).dot(n) > 0; })();
    add(outKey, mk(0, !ccw), true); add(inKey, mk(-thick, ccw), true);
  }
  // polígono vertical extruido (hastiales, frontones) en el plano x = c (eje "z") o z = c (eje "x")
  function gable(key, ax, pts, c0, c1) {
    const sh = new THREE.Shape(); pts.forEach(([u, v], i) => (i ? sh.lineTo(u, v) : sh.moveTo(u, v)));
    const g = new THREE.ExtrudeGeometry(sh, { depth: hi(c0, c1) - lo(c0, c1), bevelEnabled: false });
    if (ax === "x") g.translate(0, 0, lo(c0, c1)); else { g.rotateY(-PI / 2); g.translate(hi(c0, c1), 0, 0); }
    return add(key, g);
  }
  // baranda: pasamanos, zócalo y barrotes (o pasamanos y postes cada `post` m)
  function rail(x0, z0, x1, z1, y, post) {
    if (post) {
      box("darkwood", lo(x0, x1) - 0.05, y + 0.95, lo(z0, z1) - 0.05, hi(x0, x1) + 0.05, y + 1.05, hi(z0, z1) + 0.05);
      const len = Math.hypot(x1 - x0, z1 - z0), ux = (x1 - x0) / len, uz = (z1 - z0) / len;
      for (let t = 0.05; t < len; t += post) { const x = x0 + ux * t, z = z0 + uz * t; box("darkwood", x - 0.05, y, z - 0.05, x + 0.05, y + 0.95, z + 0.05); }
      return;
    }
    box("darkwood", lo(x0, x1) - 0.06, y + 0.95, lo(z0, z1) - 0.06, hi(x0, x1) + 0.06, y + 1.08, hi(z0, z1) + 0.06);
    box("darkwood", lo(x0, x1) - 0.05, y, lo(z0, z1) - 0.05, hi(x0, x1) + 0.05, y + 0.12, hi(z0, z1) + 0.05);
    const len = Math.hypot(x1 - x0, z1 - z0), n = Math.floor(len / 0.26);
    for (let i = 0; i <= n; i++) { const f = i / n, x = x0 + (x1 - x0) * f, z = z0 + (z1 - z0) * f; add("darkwood", cylM(0.035, 0.045, 0.83, 6, x, y + 0.12, z), true); }
  }
  const both = (fn) => { fn(1); fn(-1); };

  // ====================== MUEBLES Y ADORNOS ======================
  const FL = [];                                   // llamas y brillos: [x, y, z, tamaño, tipo (0 llama, 1 farol)]
  const flame = (x, y, z, s = 0.36, k = 0) => FL.push([x, y, z, s, k]);
  const PROPS = {};                                // modelos de Poly Haven repetidos: nombre → matrices
  const P4 = (x, y, z, ry = 0, s = 1, rx = 0, rz = 0) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, "YXZ")), new THREE.Vector3(s, s, s));
  const put = (k, m) => (PROPS[k] || (PROPS[k] = [])).push(m);
  const prop = (k, ...a) => put(k, P4(...a));
  const faceY = (nx, nz) => Math.atan2(nx, nz);   // gira el frente (+z) del modelo hacia (nx, nz)

  // ---- texturas pintadas: lomos de libros, paja, vidrio emplomado, vitrales y rosetón ----
  const bookTex = drawTex(512, 256, (g, W, H) => {
    let s = 5; const r = () => (s = s * 16807 % 2147483647) / 2147483647;
    const cols = ["#5a1d18", "#6b2a1c", "#3b2a1a", "#2f3a24", "#24304a", "#6a4a22", "#4a1f2e", "#7a5a32", "#2a2420", "#5e3b1e", "#8a6a3e", "#33261c"];
    g.fillStyle = "#140d08"; g.fillRect(0, 0, W, H);
    for (let row = 0; row < 4; row++) {
      const y1 = (row + 1) * 64; let x = 0;
      while (x < W) {
        const w = 7 + r() * 13, h = 36 + r() * 25, c = cols[(r() * cols.length) | 0];
        g.fillStyle = c; g.fillRect(x, y1 - h, w - 1, h);
        const sh = g.createLinearGradient(x, 0, x + w, 0); sh.addColorStop(0, "rgba(0,0,0,.35)"); sh.addColorStop(0.35, "rgba(255,255,255,.06)"); sh.addColorStop(1, "rgba(0,0,0,.4)"); g.fillStyle = sh; g.fillRect(x, y1 - h, w - 1, h);
        if (r() < 0.75) { g.fillStyle = "rgba(214,170,84,.7)"; g.fillRect(x + 1, y1 - h + 5, w - 3, 2); g.fillRect(x + 1, y1 - 9, w - 3, 2); if (r() < 0.5) g.fillRect(x + 2, y1 - h * 0.6, w - 5, 3); }
        x += w; if (r() < 0.06) x += 10 + r() * 16;
      }
    }
  });
  const strawTex = drawTex(256, 256, (g, W, H) => {
    let s = 9; const r = () => (s = s * 16807 % 2147483647) / 2147483647;
    g.fillStyle = "#b8963e"; g.fillRect(0, 0, W, H);
    for (let i = 0; i < 2600; i++) { const x = r() * W, y = r() * H, l = 6 + r() * 22, a = (r() - 0.5) * 0.7; g.strokeStyle = `hsla(${38 + r() * 14},${45 + r() * 25}%,${32 + r() * 38}%,.8)`; g.lineWidth = 0.6 + r() * 1.3; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke(); }
  });
  // vidrio común: rombos de plomo y cristal verdoso
  const clearTex = drawTex(128, 128, (g, W, H) => {
    g.clearRect(0, 0, W, H); g.fillStyle = "rgba(196,214,204,0.32)"; g.fillRect(0, 0, W, H);
    g.strokeStyle = "rgba(28,28,26,1)"; g.lineWidth = 5;
    for (const k of [-1, 0, 1]) { g.beginPath(); g.moveTo(k * W, 0); g.lineTo(k * W + W, H); g.stroke(); g.beginPath(); g.moveTo(k * W + W, 0); g.lineTo(k * W, H); g.stroke(); }
  });
  // vitral: borde de piezas, fondo de rombos azules y tres medallones
  const stainTex = drawTex(256, 768, (g, W, H) => {
    let s = 17; const r = () => (s = s * 16807 % 2147483647) / 2147483647;
    const blues = ["#1b3a8a", "#244aa6", "#16307a", "#2c58b8", "#1e408f"], warmC = ["#9a1d1d", "#b8321c", "#c9921e", "#e0b23a", "#7a1a40", "#2f7a3a", "#5c2a86"];
    const piece = (pathFn, col) => { g.beginPath(); pathFn(); g.fillStyle = col; g.fill(); const v = r() * 0.25; g.fillStyle = `rgba(255,255,255,${v * 0.3})`; g.fill(); g.lineWidth = 4; g.strokeStyle = "#0c0a08"; g.stroke(); };
    g.fillStyle = "#0c0a08"; g.fillRect(0, 0, W, H);
    const cell = 32;
    for (let y = -cell; y < H + cell; y += cell) for (let x = -cell; x < W + cell; x += cell) {
      const cx = x + ((y / cell) % 2 ? cell / 2 : 0);
      piece(() => { g.moveTo(cx, y - cell / 2); g.lineTo(cx + cell / 2, y); g.lineTo(cx, y + cell / 2); g.lineTo(cx - cell / 2, y); g.closePath(); }, r() < 0.12 ? warmC[(r() * 3) | 0] : blues[(r() * blues.length) | 0]);
    }
    for (let y = 0; y < H; y += 24) for (const x of [0, W - 18]) piece(() => g.rect(x, y, 18, 24), (y / 24) % 2 ? "#c9921e" : "#9a1d1d");
    for (let x = 18; x < W - 18; x += 22) for (const y of [0, H - 18]) piece(() => g.rect(x, y, 22, 18), (x / 22) % 2 ? "#c9921e" : "#9a1d1d");
    for (const cy of [0.22, 0.5, 0.78]) {
      const y = cy * H, R = W * 0.36;
      piece(() => g.arc(W / 2, y, R, 0, TAU), "#d9a82c");
      piece(() => g.arc(W / 2, y, R * 0.82, 0, TAU), warmC[(r() * warmC.length) | 0]);
      for (let k = 0; k < 8; k++) { const a = k * TAU / 8; piece(() => { g.moveTo(W / 2, y); g.arc(W / 2, y, R * 0.8, a + 0.08, a + TAU / 8 - 0.08); g.closePath(); }, k % 2 ? "#e9d7a0" : warmC[(r() * warmC.length) | 0]); }
      piece(() => g.arc(W / 2, y, R * 0.3, 0, TAU), "#2f7a3a");
    }
  });
  const roseTex = drawTex(512, 512, (g, W, H) => {
    let s = 23; const r = () => (s = s * 16807 % 2147483647) / 2147483647;
    const C = W / 2, cols = ["#1b3a8a", "#2c58b8", "#9a1d1d", "#c9921e", "#2f7a3a", "#5c2a86", "#b8321c"];
    const piece = (pathFn, col) => { g.beginPath(); pathFn(); g.fillStyle = col; g.fill(); g.lineWidth = 5; g.strokeStyle = "#0c0a08"; g.stroke(); };
    g.fillStyle = "#0c0a08"; g.fillRect(0, 0, W, H);
    piece(() => g.arc(C, C, C - 3, 0, TAU), "#1b3a8a");
    for (let k = 0; k < 24; k++) { const a = k * TAU / 24; piece(() => g.arc(C + Math.cos(a) * C * 0.86, C + Math.sin(a) * C * 0.86, C * 0.1, 0, TAU), k % 2 ? "#c9921e" : "#9a1d1d"); }
    for (let k = 0; k < 12; k++) { const a = k * TAU / 12; piece(() => { g.moveTo(C + Math.cos(a) * C * 0.22, C + Math.sin(a) * C * 0.22); g.arc(C, C, C * 0.72, a - 0.2, a + 0.2); g.closePath(); }, cols[(r() * cols.length) | 0]); piece(() => g.arc(C + Math.cos(a + TAU / 24) * C * 0.6, C + Math.sin(a + TAU / 24) * C * 0.6, C * 0.1, 0, TAU), "#e0b23a"); }
    piece(() => g.arc(C, C, C * 0.22, 0, TAU), "#9a1d1d");
    for (let k = 0; k < 6; k++) { const a = k * TAU / 6; piece(() => g.arc(C + Math.cos(a) * C * 0.11, C + Math.sin(a) * C * 0.11, C * 0.07, 0, TAU), "#e0b23a"); }
  });
  M.books = S({ map: bookTex, roughness: 0.85 }, { grime: 0, mottle: 0.05, key: "bk" });
  M.straw = S({ map: strawTex, roughness: 1 }, { grime: 0, mottle: 0.2, key: "st" });
  strawTex.repeat.set(1 / 1.2, 1 / 1.2); bookTex.anisotropy = aniso;
  M.water = S({ color: lin(0x0a0f0d), roughness: 0.08 }, { grime: 0, mottle: 0, key: "wt" });

  // ---- ayudas para muebles: cajas giradas, varas y velas ----
  function lbox(key, cx, cz, ry, x0, y0, z0, x1, y1, z1) {
    const g = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0); g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    if (ry) g.rotateY(ry); g.translate(cx, 0, cz); return add(key, g);
  }
  function rod(key, a, b, r0, r1 = r0, seg = 6) {
    const Av = new THREE.Vector3(...a), d = new THREE.Vector3(...b).sub(Av), L = d.length();
    const g = new THREE.CylinderGeometry(r1, r0, L, seg, 1); g.translate(0, L / 2, 0);
    g.applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize())));
    g.translate(Av.x, Av.y, Av.z); return add(key, g);
  }
  const candle = (x, y, z, h = 0.26, r = 0.035) => { add("candle", cylM(r, r * 1.08, h, 8, x, y, z), true); flame(x, y + h + 0.07, z, 0.11); };
  // mesa de caballete, larga en x local, con bancos a los dos lados
  function table(cx, y, cz, ry, len, wid = 1.0, benches = true) {
    const h = 0.78, hl = len / 2, hw = wid / 2, nLeg = Math.max(2, Math.round(len / 2.4) + 1);
    lbox("darkwood", cx, cz, ry, -hl, y + h - 0.08, -hw, hl, y + h, hw);
    for (let i = 0; i < nLeg; i++) { const x = -hl + 0.3 + (len - 0.6) * i / (nLeg - 1); lbox("darkwood", cx, cz, ry, x - 0.06, y + 0.08, -hw + 0.14, x + 0.06, y + h - 0.08, hw - 0.14); lbox("darkwood", cx, cz, ry, x - 0.08, y, -hw + 0.06, x + 0.08, y + 0.08, hw - 0.06); }
    lbox("darkwood", cx, cz, ry, -hl + 0.3, y + 0.26, -0.05, hl - 0.3, y + 0.36, 0.05);
    if (benches) for (const sdd of [-1, 1]) {
      const bz = sdd * (hw + 0.45);
      lbox("beam", cx, cz, ry, -hl + 0.1, y + 0.4, bz - 0.17, hl - 0.1, y + 0.47, bz + 0.17);
      for (let i = 0; i < nLeg; i++) { const x = -hl + 0.4 + (len - 0.8) * i / (nLeg - 1); lbox("beam", cx, cz, ry, x - 0.05, y, bz - 0.13, x + 0.05, y + 0.4, bz + 0.13); }
    }
  }
  function chair(cx, y, cz, ry, high = false) { // el asiento mira hacia +z local
    lbox("darkwood", cx, cz, ry, -0.24, y + 0.44, -0.22, 0.24, y + 0.5, 0.22);
    for (const [a, b] of [[-0.2, -0.18], [0.2, -0.18], [-0.2, 0.18], [0.2, 0.18]]) lbox("darkwood", cx, cz, ry, a - 0.03, y, b - 0.03, a + 0.03, y + 0.44, b + 0.03);
    lbox("darkwood", cx, cz, ry, -0.24, y + 0.5, -0.24, 0.24, y + (high ? 1.5 : 1.02), -0.19);
    if (high) lbox("cloth", cx, cz, ry, -0.2, y + 0.5, -0.19, 0.2, y + 1.3, -0.17);
  }
  function stool(cx, y, cz) { add("darkwood", cylM(0.19, 0.19, 0.06, 10, cx, y + 0.42, cz), true); for (let k = 0; k < 3; k++) { const a = k * TAU / 3 + 0.4; rod("darkwood", [cx + Math.cos(a) * 0.16, y, cz + Math.sin(a) * 0.16], [cx + Math.cos(a) * 0.1, y + 0.42, cz + Math.sin(a) * 0.1], 0.025); } }
  function bed(cx, y, cz, ry) { // la cabecera queda en −x local
    lbox("darkwood", cx, cz, ry, -1.0, y + 0.25, -0.47, 1.0, y + 0.34, 0.47);
    for (const [a, b] of [[-0.97, -0.44], [0.97, -0.44], [-0.97, 0.44], [0.97, 0.44]]) lbox("darkwood", cx, cz, ry, a - 0.04, y, b - 0.04, a + 0.04, y + 0.45, b + 0.04);
    lbox("darkwood", cx, cz, ry, -1.05, y, -0.48, -0.98, y + 1.0, 0.48);
    lbox("linen", cx, cz, ry, -0.95, y + 0.34, -0.42, 0.95, y + 0.5, 0.42);
    lbox("clothB", cx, cz, ry, -0.3, y + 0.5, -0.45, 0.96, y + 0.55, 0.45);
    lbox("linen", cx, cz, ry, -0.9, y + 0.5, -0.3, -0.58, y + 0.63, 0.3);
  }
  function chest(cx, y, cz, ry) { lbox("darkwood", cx, cz, ry, -0.5, y, -0.3, 0.5, y + 0.52, 0.3); lbox("iron", cx, cz, ry, -0.52, y + 0.42, -0.32, 0.52, y + 0.46, 0.32); for (const a of [-0.3, 0.3]) lbox("iron", cx, cz, ry, a - 0.03, y, -0.31, a + 0.03, y + 0.52, 0.31); }
  // estantería larga en x local con libros hacia +z local (y hacia −z si es doble)
  function bookcase(cx, y, cz, ry, len, h = 2.4, dbl = false) {
    const d = dbl ? 0.38 : 0.2, rows = 4, rh = (h - 0.2) / rows, hl = len / 2;
    lbox("darkwood", cx, cz, ry, -hl, y, -d, -hl + 0.07, y + h, d); lbox("darkwood", cx, cz, ry, hl - 0.07, y, -d, hl, y + h, d);
    lbox("darkwood", cx, cz, ry, -hl - 0.03, y + h - 0.07, -d - 0.03, hl + 0.03, y + h + 0.03, d + 0.03);
    lbox("darkwood", cx, cz, ry, -hl, y, -0.02, hl, y + h, 0.02);
    for (let r = 0; r <= rows; r++) lbox("darkwood", cx, cz, ry, -hl, y + 0.08 + r * rh - 0.05, -d, hl, y + 0.08 + r * rh, d);
    for (const side of dbl ? [1, -1] : [1]) for (let r = 0; r < rows; r++) {
      const g = new THREE.PlaneGeometry(len - 0.14, rh - 0.06), uv = g.attributes.uv, row = Math.floor(rr() * 4), off = rr();
      for (let i = 0; i < uv.count; i++) uv.setXY(i, off + uv.getX(i) * (len - 0.14) / 2.2, (row + uv.getY(i) * 0.98) / 4);
      g.translate(0, y + 0.08 + r * rh + (rh - 0.06) / 2, d - 0.1);
      if (side < 0) g.rotateY(PI);
      if (ry) g.rotateY(ry); g.translate(cx, 0, cz); add("books", g, true);
    }
  }
  // armero: largo en x local, con espadas, mazas y hachas apoyadas a los dos lados
  function rack(cx, y, cz, ry, len = 3.0) {
    const hl = len / 2;
    for (const x of [-hl, hl - 0.09]) lbox("darkwood", cx, cz, ry, x, y, -0.28, x + 0.09, y + 1.78, 0.28);
    lbox("darkwood", cx, cz, ry, -hl, y + 0.1, -0.28, hl, y + 0.2, 0.28);
    lbox("darkwood", cx, cz, ry, -hl, y + 1.36, -0.05, hl, y + 1.46, 0.05);
    lbox("darkwood", cx, cz, ry, -hl, y + 1.68, -0.05, hl, y + 1.78, 0.05);
    const kinds = [["antique_estoc", 1.0, 0.2], ["ornate_war_hammer", 1.6, 0.15], ["wooden_axe", 1.6, 0.22]], n = Math.max(2, Math.floor(len / 0.34)), ca = Math.cos(ry), sa = Math.sin(ry);
    for (let i = 0; i < n; i++) for (const sdd of [1, -1]) {
      const lx = -hl + 0.28 + i * (len - 0.56) / (n - 1), lz = sdd * 0.19, [k, sc, lo0] = kinds[(i + (sdd > 0 ? 0 : 1)) % 3];
      prop(k, cx + lx * ca + lz * sa, y + 0.2 + lo0 * sc, cz - lx * sa + lz * ca, ry + (sdd > 0 ? 0 : PI), sc, -0.1);
    }
  }
  // antorcha en la pared: (nx, nz) es hacia dónde mira la pared
  function torch(x, y, z, nx, nz, r = 8, k = 1.4) {
    const ry = faceY(nx, nz);
    lbox("iron", x, z, ry, -0.07, y - 0.34, 0, 0.07, y + 0.02, 0.05);
    lbox("iron", x, z, ry, -0.025, y - 0.24, 0, 0.025, y - 0.19, 0.3);
    const b = [x + nx * 0.25, y - 0.32, z + nz * 0.25], t = [x + nx * 0.36, y + 0.2, z + nz * 0.36];
    rod("darkwood", b, t, 0.03, 0.045);
    rod("iron", t, [t[0] + nx * 0.02, t[1] + 0.1, t[2] + nz * 0.02], 0.055, 0.065);
    flame(t[0] + nx * 0.03, t[1] + 0.27, t[2] + nz * 0.03, 0.42);
    if (r) warm(x + nx * 0.7, y + 0.5, z + nz * 0.7, r, 0xff9a48, k, 1);
  }
  // farol colgado de una cadena (modelo de Poly Haven)
  function lantern(x, yTop, z, s = 1.6, chainTo = null, light = null) {
    const h = 0.53 * s; prop("wooden_lantern_01", x, yTop - h, z, rr() * TAU, s);
    if (chainTo != null) rod("iron", [x, yTop - 0.02, z], [x, chainTo, z], 0.012, 0.012, 4);
    flame(x, yTop - h + 0.22 * s, z, 0.3 * s / 1.6, 1);
    if (light) warm(x, yTop - h * 0.6, z, light[0], 0xffb25c, light[1], 0.5);
  }
  function tapestry(key, x, z, nx, nz, w, y0, y1) {
    const ry = faceY(nx, nz);
    lbox(key, x, z, ry, -w / 2, y0, 0.03, w / 2, y1, 0.07);
    lbox("gold", x, z, ry, -w / 2, y0 - 0.06, 0.04, w / 2, y0, 0.06);
    lbox("darkwood", x, z, ry, -w / 2 - 0.15, y1, 0.02, w / 2 + 0.15, y1 + 0.08, 0.12);
  }
  const sack = (x, y, z, ry = 0) => { const g = new THREE.SphereGeometry(0.36, 10, 8); g.scale(0.78, 0.62, 0.62); g.translate(0, 0.21, 0); g.rotateY(ry); g.translate(x, y, z); add("sack", g); };
  const hay = (x, y, z, ry = 0) => lbox("straw", x, z, ry, -0.6, y, -0.28, 0.6, y + 0.52, 0.28);
  function crates(x, y, z, ry, plan) { // plan: [[dx, dz, capa, modelo]]
    const ca = Math.cos(ry), sa = Math.sin(ry);
    for (const [dx, dz, l, k] of plan) { const big = k === 2, sc = big ? 1.55 : 1.7, hgt = (big ? 0.46 : 0.35) * sc; prop(big ? "wooden_crate_02" : "wooden_crate_01", x + dx * ca + dz * sa, y + l * hgt + 0.01, z - dx * sa + dz * ca, ry + (l % 2) * 0.12, sc); }
  }
  const barrel = (x, y, z, ry = 0, s = 1.05) => prop("wine_barrel_01", x, y, z, ry, s);
  // pozo con brocal de piedra, armazón de madera, torno y techito
  function well() {
    const prof = [[0.98, 0.32], [0.98, 1.0], [1.08, 1.06], [1.42, 1.06], [1.44, 0.96], [1.4, 0.0], [0.98, 0.0]].map(([a, b]) => new THREE.Vector2(a, b));
    add("wall", new THREE.LatheGeometry(prof, 28));
    add("water", new THREE.CircleGeometry(0.99, 24).rotateX(-PI / 2).translate(0, 0.34, 0));
    for (const x of [-1.22, 1.22]) lbox("darkwood", x, 0, 0, -0.09, 1.0, -0.09, 0.09, 2.95, 0.09);
    rod("darkwood", [-1.3, 2.2, 0], [1.3, 2.2, 0], 0.11, 0.11, 10);
    lbox("darkwood", 0, 0, 0, -1.5, 2.85, -0.1, 1.5, 2.97, 0.1);
    roofQuad([[-1.7, 2.75, -1.05], [1.7, 2.75, -1.05], [1.7, 3.45, 0], [-1.7, 3.45, 0]], 0.05);
    roofQuad([[-1.7, 3.45, 0], [1.7, 3.45, 0], [1.7, 2.75, 1.05], [-1.7, 2.75, 1.05]], 0.05);
    rod("iron", [0.2, 2.2, 0], [0.2, 1.35, 0], 0.012, 0.012, 4);
    add("darkwood", cylM(0.17, 0.14, 0.28, 10, 0.2, 1.07, 0), true);
  }
  // carreta con heno
  function cart(cx, cz, ry) {
    lbox("board", cx, cz, ry, -1.3, 0.7, -0.7, 1.3, 0.78, 0.7);
    for (const sdd of [-1, 1]) { lbox("beam", cx, cz, ry, -1.3, 0.78, sdd * 0.7 - 0.05, 1.3, 1.2, sdd * 0.7 + 0.05); }
    lbox("beam", cx, cz, ry, -1.35, 0.78, -0.7, -1.25, 1.2, 0.7);
    for (const sdd of [-1, 1]) { const g = new THREE.CylinderGeometry(0.62, 0.62, 0.1, 18); g.rotateX(PI / 2); g.translate(0.1, 0.62, sdd * 0.82); g.rotateY(ry); g.translate(cx, 0, cz); add("darkwood", g); }
    rod("iron", [cx + Math.cos(ry) * 0.1 + Math.sin(ry) * -0.85, 0.62, cz - Math.sin(ry) * 0.1 + Math.cos(ry) * -0.85], [cx + Math.cos(ry) * 0.1 + Math.sin(ry) * 0.85, 0.62, cz - Math.sin(ry) * 0.1 + Math.cos(ry) * 0.85], 0.05);
    for (const sdd of [-1, 1]) { const a = [1.3, 0.75, sdd * 0.45], b = [3.3, 0.05, sdd * 0.3]; const ca = Math.cos(ry), sa = Math.sin(ry), w = (p) => [cx + p[0] * ca + p[2] * sa, p[1], cz - p[0] * sa + p[2] * ca]; rod("beam", w(a), w(b), 0.06); }
    hay(cx, 0.78, cz, ry); hay(cx, 1.3, cz, ry + 0.2);
  }
  // banco de la capilla
  function pew(x0, x1, z) {
    box("darkwood", x0, 0.42, z - 0.2, x1, 0.47, z + 0.2); box("darkwood", x0, 0.47, z - 0.25, x1, 0.98, z - 0.19);
    for (const x of [x0, x1 - 0.07]) box("darkwood", x, 0, z - 0.27, x + 0.07, 1.02, z + 0.22);
    box("darkwood", x0, 0.12, z + 0.3, x1, 0.2, z + 0.42);
  }
  function furn(o) {
    switch (o.f) {
      case "table": return table(o.x, o.y, o.z, o.ry, o.len, o.wid, o.benches);
      case "chair": return chair(o.x, o.y, o.z, o.ry, o.high);
      case "stool": return stool(o.x, o.y, o.z);
      case "bed": return bed(o.x, o.y, o.z, o.ry);
      case "chest": return chest(o.x, o.y, o.z, o.ry);
      case "bookcase": return bookcase(o.x, o.y, o.z, o.ry, o.len, o.h, o.dbl);
      case "rack": return rack(o.x, o.y, o.z, o.ry, o.len);
      case "hay": return hay(o.x, o.y, o.z, o.ry);
      case "sack": return sack(o.x, o.y, o.z, rr());
      case "crates": return crates(o.x, o.y, o.z, o.ry, o.plan);
      case "barrel": return barrel(o.x, o.y, o.z, rr() * TAU, o.s);
      case "cart": return cart(o.x, o.z, o.ry);
      case "well": return well();
      case "pew": return pew(o.x0, o.x1, o.z);
      case "prop": return prop(o.m, o.x, o.y, o.z, o.ry, o.s, o.rx || 0, o.rz || 0);
    }
  }

  // ====================== EL TRAZADO COMPARTIDO ======================
  for (const p of PIECES) {
    switch (p.t) {
      case "box": box(p.k, ...p.b); break;
      case "wall": wall(p.k, p.ax, p.a0, p.a1, p.c0, p.c1, p.y0, p.y1, p.holes); break;
      case "slab": slab(p.k, p.x0, p.z0, p.x1, p.z1, p.y0, p.y1, p.holes); break;
      case "stairs": stairs(p.q, p.k); break;
      case "crenel": crenel(p.k, p.ax, p.a0, p.a1, p.c0, p.c1, p.y, p.high, p.merlon); break;
      case "column": column(p.x, p.z, p.y0, p.h, p.r, p.k); break;
      case "arcade": arcade(p.k, p.ax, p.a0, p.a1, p.c0, p.c1, p.spring, p.top, p.cols, p.pier); break;
      case "roof": roofQuad(p.P, p.thick, p.out, p.inn); break;
      case "gable": gable(p.k, p.ax, p.pts, p.c0, p.c1); break;
      case "rail": rail(p.x0, p.z0, p.x1, p.z1, p.y, p.post); break;
      case "cyl": add(p.k, cylM(p.rt, p.rb, p.h, p.seg, p.x, p.y, p.z), true); break;
      case "furn": furn(p.o); break;
    }
  }

  // ====================== LO QUE SOLO SE VE ======================
  // ---- gran salón: cerchas, correas y cumbrera ----
  {
    const yN = (z) => 11 + (z + 40.3) * (6.6 / 11.55) - 0.3, yS = (z) => 11 + (-18.7 - z) * (6.6 / 10.05) - 0.3;
    for (let x = -18; x <= 18.01; x += 4) {
      box("beam", x - 0.2, 10.75, -37, x + 0.2, 11.25, -20.5);                                   // tirante
      const g1 = new THREE.BoxGeometry(0.34, 0.42, Math.hypot(8.25, yN(-28.75) - yN(-37)) + 0.2); g1.rotateX(-Math.atan2(yN(-28.75) - yN(-37), 8.25)); g1.translate(x, (yN(-37) + yN(-28.75)) / 2 - 0.2, -32.9); add("beam", g1);
      const g2 = new THREE.BoxGeometry(0.34, 0.42, Math.hypot(8.25, yS(-28.75) - yS(-20.5)) + 0.2); g2.rotateX(Math.atan2(yS(-28.75) - yS(-20.5), 8.25)); g2.translate(x, (yS(-20.5) + yS(-28.75)) / 2 - 0.2, -24.6); add("beam", g2);
      box("beam", x - 0.17, 11.25, -28.95, x + 0.17, yN(-28.75) - 0.1, -28.55);                 // pendolón
      for (const sg of [-1, 1]) { const g = new THREE.BoxGeometry(0.22, 0.26, 4.2); g.rotateX(-sg * 0.85); g.translate(x, 12.9, -28.75 + sg * 1.4); add("beam", g); } // tornapuntas
    }
    for (const z of [-34.6, -31.8, -25.7, -22.9]) { const y = z < -28.75 ? yN(z) : yS(z); box("beam", -21.5, y - 0.42, z - 0.16, 21.5, y - 0.02, z + 0.16); } // correas
    box("beam", -21.5, yN(-28.75) - 0.45, -28.97, 21.5, yN(-28.75) - 0.05, -28.53); // cumbrera
  }
  // ---- capilla: frontón con rosetón, ábside con vitrales, bóveda apuntada, media cúpula ----
  const sp = CHAP.spring, ap = CHAP.apex;
  PANES.push({ h: { u: 0, y: 14.2, r: 2.3, circle: true, glass: "stained", rose: true }, ax: "x", A0: 0, cm: 19.75 });
  { const sh = new THREE.Shape(); sh.moveTo(-9.8, sp); sh.lineTo(9.8, sp); sh.lineTo(0, CHAP.ridge + 0.2); sh.lineTo(-9.8, sp); const hp = new THREE.Path(); hp.absarc(0, 14.2, 2.3, 0, TAU, true); sh.holes.push(hp); const g = new THREE.ExtrudeGeometry(sh, { depth: 1.5, bevelEnabled: false, curveSegments: 28 }); g.translate(0, 0, 19); add("wall", g); }
  for (const a of APSE) {
    const sh = new THREE.Shape(); sh.moveTo(0, 0); sh.lineTo(a.len, 0); sh.lineTo(a.len, sp); sh.lineTo(0, sp); sh.lineTo(0, 0);
    sh.holes.push(holePath({ u: a.len / 2, y: 2.6, w: 1.15, h: 7.4, arch: "p" }, 0));
    const g = new THREE.ExtrudeGeometry(sh, { depth: 1.5, bevelEnabled: false, curveSegments: 14 });
    g.applyMatrix4(new THREE.Matrix4().makeRotationY(-a.ang)); g.translate(a.p0[0], 0, a.p0[1]);
    add("wall", g);
  }
  { // piso del ábside: medio decágono de radio 8, medio metro más alto que la nave
    const sh = new THREE.Shape(); for (let k = 0; k <= 5; k++) { const a = k * PI / 5; (k ? sh.lineTo : sh.moveTo).call(sh, 8 * Math.cos(a), 37 + 8 * Math.sin(a)); } sh.lineTo(8, 37);
    const g = new THREE.ExtrudeGeometry(sh, { depth: 0.8, bevelEnabled: false }); g.rotateX(PI / 2); g.translate(0, 0.5, 0); add("floor", g);
  }
  const R = (8 * 8 + (ap - sp) ** 2) / 16, cxv = R - 8;
  const arcPts = (r) => { const pts = []; const a1 = Math.atan2(ap - sp, -cxv); for (let i = 0; i <= 14; i++) { const a = PI - (PI - a1) * (i / 14); pts.push([cxv + r * Math.cos(a), sp + r * Math.sin(a)]); } return pts; };
  {
    const inner = arcPts(R), outer = arcPts(R + 0.45);
    const sh = new THREE.Shape(); const L = inner, O = outer;
    sh.moveTo(L[0][0], L[0][1]); L.forEach(([x, y]) => sh.lineTo(x, y)); [...L].reverse().forEach(([x, y]) => sh.lineTo(-x, y));
    [...O].forEach(([x, y]) => sh.lineTo(-x, y)); [...O].reverse().forEach(([x, y]) => sh.lineTo(x, y)); sh.lineTo(L[0][0], L[0][1]);
    const g = new THREE.ExtrudeGeometry(sh, { depth: 37 - 20.5, bevelEnabled: false, curveSegments: 4 }); g.translate(0, 0, 20.5); add("plaster", g);
    // nervios: arcos fajones salientes
    for (const z of [24.6, 28.75, 32.9, 36.8]) {
      const inn = arcPts(R - 0.32), s2 = new THREE.Shape();
      s2.moveTo(inn[0][0], inn[0][1]); inn.forEach(([x, y]) => s2.lineTo(x, y)); [...inn].reverse().forEach(([x, y]) => s2.lineTo(-x, y));
      inner.forEach(([x, y]) => s2.lineTo(-x, y)); [...inner].reverse().forEach(([x, y]) => s2.lineTo(x, y));
      const gr = new THREE.ExtrudeGeometry(s2, { depth: 0.42, bevelEnabled: false }); gr.translate(0, 0, z - 0.21); add("wall", gr);
    }
  }
  { const g = new THREE.SphereGeometry(8, 28, 10, 0, PI, 0, PI / 2); g.scale(1, CHAP.domeH / 8, 1); g.translate(0, sp, 37); add("plaster", g.toNonIndexed()); }
  for (let k = 0; k < 5; k++) { const a0 = k * PI / 5, a1 = (k + 1) * PI / 5, r = 9.9; roofQuad([[r * Math.cos(a0), sp + 0.2, 37 + r * Math.sin(a0)], [r * Math.cos(a1), sp + 0.2, 37 + r * Math.sin(a1)], [0.01, CHAP.ridge - 0.5, 37.01], [0, CHAP.ridge - 0.5, 37]], 0.3, "roof", "roof"); }
  // ---- bodega: bóveda rebajada en tramos (donde baja una escalera, solo la mitad del otro lado) y arcos fajones ----
  {
    const Rc = (16 + 1.4 * 1.4) / 2.8, cy = CELL.top - Rc;
    const cuts = CSTAIR.map((q) => [lo(q[0], q[2]), hi(q[0], q[2]), Math.sign(q[1] + q[3])]);
    const xs = [-36, 36, ...cuts.flatMap((c) => [c[0], c[1]])].sort((a, b) => a - b);
    const half = Math.asin(4 / Rc);
    for (let i = 0; i < xs.length - 1; i++) {
      const x0 = xs[i], x1 = xs[i + 1], cut = cuts.find((c) => (x0 + x1) / 2 > c[0] && (x0 + x1) / 2 < c[1]);
      const a0 = cut ? (cut[2] > 0 ? -half : 0) : -half, a1 = cut ? (cut[2] > 0 ? 0 : half) : half;
      const sh = new THREE.Shape(), n = 12, P = [];
      for (let k = 0; k <= n; k++) { const a = a0 + (a1 - a0) * k / n; P.push([Rc * Math.sin(a), cy + Rc * Math.cos(a)]); }
      sh.moveTo(P[0][0], P[0][1]); P.forEach(([u, v]) => sh.lineTo(u, v)); [...P].reverse().forEach(([u, v]) => sh.lineTo(u * (Rc + 0.4) / Rc, cy + (v - cy) * (Rc + 0.4) / Rc)); sh.lineTo(P[0][0], P[0][1]);
      const g = new THREE.ExtrudeGeometry(sh, { depth: x1 - x0, bevelEnabled: false }); g.rotateY(-PI / 2); g.translate(x1, 0, 0);
      add("cellar", g);
    }
    for (let x = -33; x <= 33; x += 6) {
      if (cuts.some((c) => x > c[0] - 0.5 && x < c[1] + 0.5)) continue;
      const sh = new THREE.Shape(), n = 12, P = [];
      for (let k = 0; k <= n; k++) { const a = -half + 2 * half * k / n; P.push([Rc * Math.sin(a), cy + Rc * Math.cos(a)]); }
      sh.moveTo(P[0][0], P[0][1] - 0.32); P.forEach(([u, v]) => sh.lineTo(u * 0.96, v - 0.32)); [...P].reverse().forEach(([u, v]) => sh.lineTo(u, v)); sh.lineTo(P[0][0], P[0][1] - 0.32);
      const g = new THREE.ExtrudeGeometry(sh, { depth: 0.7, bevelEnabled: false }); g.rotateY(-PI / 2); g.translate(x + 0.35, 0, 0); add("cellar", g);
    }
  }

  // ---- gran salón: velas, candeleros, fuego, lámparas, antorchas, tapices, escudos y la portada ----
  for (const x of [-8, 8]) for (const z of [-30.6, -24.4]) for (const dx of [-3, 0.4, 3.2]) candle(x + dx, 0.78, z, 0.2);
  for (const x of [-2.6, 2.6]) { prop("wooden_candlestick", x, 1.1, -35.3, 0, 1.6); candle(x, 1.45, -35.3, 0.24); }
  for (const a of [0, 1.1, 2.2]) rod("darkwood", [Math.cos(a) * 0.7, 0.3, -27.5 + Math.sin(a) * 0.7], [-Math.cos(a) * 0.7, 0.42, -27.5 - Math.sin(a) * 0.7], 0.09);
  flame(0, 0.95, -27.5, 1.25); flame(0.35, 0.75, -27.25, 0.8); flame(-0.32, 0.72, -27.75, 0.8);
  warm(0, 1.4, -27.5, 15, 0xff8636, 3.2, 1.4);
  for (const x of [-10, 0, 10]) {
    prop("lantern_chandelier_01", x, 8.7, -27.5, 0.3, 2.5);
    rod("iron", [x, 8.68, -27.5], [x, x ? 10.75 : 16.9, -27.5], 0.025, 0.025, 4);
    flame(x, 7.7, -27.5, 0.9, 1);
    warm(x, 7.3, -27.5, 14, 0xffb35c, 1.7, 0.4);
  }
  both((s) => { torch(s * 6.95, 3.0, -20.5, 0, -1); torch(s * 10.6, 3.0, -37, 0, 1); });
  tapestry("cloth", -19.95, -29, 1, 0, 4.6, 6.3, 10.3); tapestry("clothB", 19.95, -29, -1, 0, 4.6, 6.3, 10.3);
  for (const [x, k] of [[-9.25, "clothB"], [0, "cloth"], [9.25, "clothB"]]) tapestry(k, x, -37, 0, 1, x ? 3.2 : 2.6, 6.2, 10.4);
  tapestry("cloth", 0, -37, 0, 1, 5.2, 1.3, 4.05);
  for (const x of [0, -4.125, 4.125, -8.25, 8.25, -12.375, 12.375]) prop("kite_shield", x, 3.55, -33.28, 0, 1.0);
  for (const [hx, th, off] of [[-1.6, 2.45, 0.84], [1.6, -2.45, -0.77]]) put("large_castle_door", new THREE.Matrix4().makeTranslation(hx, 0, -20.6).multiply(new THREE.Matrix4().makeRotationY(th)).multiply(new THREE.Matrix4().makeTranslation(off, 0, 0)).multiply(new THREE.Matrix4().makeScale(0.8, 1.12, 1)));
  // ---- patio: fuego en los braseros y faroles en los pórticos ----
  both((s) => {
    const X = (x) => s * x;
    rod("darkwood", [X(8) - 0.4, 0.22, -6.2], [X(8) + 0.4, 0.3, -5.8], 0.07); rod("darkwood", [X(8) - 0.3, 0.3, -5.7], [X(8) + 0.35, 0.22, -6.3], 0.07);
    flame(X(8), 0.6, -6, 0.75); flame(X(8) + 0.2, 0.5, -5.85, 0.5);
    warm(X(8), 1.1, -6, 10, 0xff8a3a, 2.2, 1.3);
    for (const z of [-9.5, 9.5]) lantern(X(-22), 4.3, z, 1.5, null, [9, 1.15]);
    lantern(X(-22), 4.3, -1.9, 1.5); lantern(X(-22), 4.3, 1.9, 1.5);
  });
  // ---- armería y biblioteca: escudos, antorchas, velas de lectura y faroles arriba ----
  for (const z of [-10, 0]) prop("kite_shield", -46.9, 2.5, z, PI / 2, 1.1);
  for (const x of [-44, -34, -30]) { prop("kite_shield", x, 2.5, -18.92, 0, 1.1); prop("kite_shield", x, 2.5, 18.92, PI, 1.1); }
  both((s) => { for (const z of [-9, 9]) torch(s * -25.5, 3.0, z, -s, 0, s > 0 ? 9 : 0, 1.3); });
  for (const z of [-5.6, 5.6]) {
    for (const dx of [-0.7, 0.7]) { prop("wooden_candlestick", 38.2 + dx, 0.78, z, 0, 1.6); candle(38.2 + dx, 1.13, z, 0.22); }
    lbox("linen", 38.2, z, 0.3, -0.3, 0.78, -0.22, 0.3, 0.82, 0.22);
    warm(38.2, 1.6, z, 8, 0xffc070, 1.1, 0.6);
  }
  both((s) => { for (const z of [-8, 8]) lantern(s * -36, 9.7, z, 1.6, null, [11, 1.3]); });
  // ---- salas de guardia y de la escalera sur, torres ----
  both((s) => {
    const X = (x) => s * x;
    torch(X(-28.5), 3.0, -20.5, 0, -1, 9, 1.3);
    torch(X(-28.5), 3.0, 20.5, 0, 1, 9, 1.3);
    for (const zs of [1, -1]) lantern(X(-43), 4.65, zs * -33, 1.6, null, [9, 1.2]);
  });
  // ---- cocina: fuego, trípode y caldero; despensa: farol ----
  {
    for (const a of [0.2, 1.4]) rod("darkwood", [-15 + Math.cos(a) * 0.6, 0.18, 36.35 + Math.sin(a) * 0.3], [-15 - Math.cos(a) * 0.6, 0.26, 36.35 - Math.sin(a) * 0.3], 0.08);
    flame(-15, 0.55, 36.35, 0.85); flame(-14.6, 0.45, 36.4, 0.55); flame(-15.4, 0.42, 36.3, 0.55);
    for (const a of [0, 2.1, 4.2]) rod("iron", [-15 + Math.cos(a) * 0.75, 0.12, 36.3 + Math.sin(a) * 0.45], [-15, 1.75, 36.3], 0.025);
    rod("iron", [-15, 1.75, 36.3], [-15, 1.15, 36.3], 0.01, 0.01, 4);
    { const g = new THREE.SphereGeometry(0.42, 16, 8, 0, TAU, PI / 2, PI / 2); g.translate(-15, 1.12, 36.3); add("iron", g); }
    warm(-15, 1.0, 35.6, 11, 0xff7a2a, 2.6, 1.4);
    lantern(15, 5.4, 31.5, 1.6, 7.0, [10, 1.2]);
  }
  // ---- capilla: mantel del altar, candeleros, velas y candelabros ----
  box("linen", -1.62, 1.62, 39.83, 1.62, 1.645, 41.17); box("cloth", -0.45, 0.95, 39.82, 0.45, 1.645, 41.18);
  for (const x of [-1.0, 1.0]) { prop("wooden_candlestick", x, 1.645, 40.5, 0, 2.0); candle(x, 2.085, 40.5, 0.3); }
  for (const x of [-2.9, 2.9]) { rod("iron", [x, 0.5, 40.3], [x, 1.85, 40.3], 0.03); add("iron", cylM(0.16, 0.06, 0.08, 10, x, 1.85, 40.3), true); candle(x, 1.93, 40.3, 0.36, 0.045); add("iron", cylM(0.22, 0.24, 0.05, 10, x, 0.5, 40.3), true); }
  warm(0, 2.6, 39.6, 11, 0xffc070, 1.6, 0.6);
  both((s) => { const x = s * 6.7; rod("iron", [x, 0, 35.0], [x, 1.5, 35.0], 0.03); for (const a of [0, 2.1, 4.2]) candle(x + Math.cos(a) * 0.16, 1.5, 35.0 + Math.sin(a) * 0.16, 0.22, 0.03); add("iron", cylM(0.24, 0.05, 0.06, 10, x, 1.47, 35.0), true); warm(x, 2.1, 35.0, 8, 0xffc070, 1.1, 0.6); });
  // ---- bodega: hileras de toneles acostados sobre durmientes y faroles ----
  for (const run of CELLAR_RUNS) {
    const zA = run.zs * 3.72, rx = run.zs > 0 ? -PI / 2 : PI / 2;
    for (const x of run.xs) put("wine_barrel_01", new THREE.Matrix4().makeTranslation(x, CELL.y + 0.24 + 0.37, zA).multiply(new THREE.Matrix4().makeRotationX(rx)).multiply(new THREE.Matrix4().makeRotationY(rr() * TAU)));
    for (const zr of [3.05, 3.6]) box("beam", run.a - 0.38, CELL.y, run.zs * zr - 0.08, run.b + 0.38, CELL.y + 0.24, run.zs * zr + 0.08);
  }
  for (const x of [-30, -18, -6, 6, 18, 30]) lantern(x, -1.25, 0, 1.6, -0.78, [11, 1.9]);

  // ====================== VIDRIOS ======================
  M.glass = new THREE.MeshStandardMaterial({ map: clearTex, color: lin(0xa8bab2), roughness: 0.08, metalness: 0, envMapIntensity: 1.5, transparent: true, depthWrite: false, side: THREE.DoubleSide });
  M.glass.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace("#include <opaque_fragment>", "#include <opaque_fragment>\n" + CLAMP); };
  M.glass.customProgramCacheKey = () => "cas-glass";
  M.stained = new THREE.MeshBasicMaterial({ map: stainTex, color: new THREE.Color(1.5, 1.42, 1.3), side: THREE.DoubleSide });
  M.rose = new THREE.MeshBasicMaterial({ map: roseTex, color: new THREE.Color(1.15, 1.1, 1.0), side: THREE.DoubleSide });
  const PANE_G = { glass: [], stained: [], rose: [] }, SHAFT = [];
  // cada vidrio: su forma, dónde queda y su contorno (para los rayos de sol y los colores en el suelo)
  function addPane(h, a0, mtx, kind, shaft) {
    const pts = holePath(h, a0).getPoints(h.circle ? 40 : 10);
    const clean = pts.filter((p, i) => i === 0 || p.distanceTo(pts[i - 1]) > 1e-4); if (clean.length > 2 && clean[0].distanceTo(clean[clean.length - 1]) < 1e-4) clean.pop();
    const g = new THREE.ShapeGeometry(new THREE.Shape(clean)), uv = g.attributes.uv, P = g.attributes.position;
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; for (const p of clean) { x0 = lo(x0, p.x); x1 = hi(x1, p.x); y0 = lo(y0, p.y); y1 = hi(y1, p.y); }
    for (let i = 0; i < uv.count; i++) { const x = P.getX(i), y = P.getY(i); if (kind === "glass") uv.setXY(i, x / 0.55, y / 0.55); else uv.setXY(i, (x - x0) / (x1 - x0), (y - y0) / (y1 - y0)); }
    g.applyMatrix4(mtx); PANE_G[kind].push(g.index ? g.toNonIndexed() : g);
    if (shaft) {
      const c = new THREE.Vector2((x0 + x1) / 2, (y0 + y1) / 2), k = shaft.shrink ?? 0.85;
      const ring = clean.map((p) => new THREE.Vector3(c.x + (p.x - c.x) * k, c.y + (p.y - c.y) * k, 0).applyMatrix4(mtx));
      SHAFT.push(Object.assign({ ring, geo: g }, shaft));
    }
  }
  const isHallSouth = (p) => p.ax === "x" && Math.abs(p.cm + 19.75) < 0.01 && Math.abs(p.h.u) < 16;
  for (const p of PANES) {
    const m = p.ax === "x" ? new THREE.Matrix4().makeTranslation(p.A0, 0, p.cm) : new THREE.Matrix4().makeTranslation(p.cm, 0, p.A0).multiply(new THREE.Matrix4().makeRotationY(-PI / 2));
    const kind = p.h.rose ? "rose" : p.h.glass === "stained" ? "stained" : "glass";
    addPane(p.h, p.A0, m, kind, isHallSouth(p) ? { col: [1.0, 0.82, 0.56], k: p.h.y > 5 ? 0.026 : 0.018, box: [-20, 0, -37, 20, 11, -20.5], fy: 0 } : null);
  }
  for (const [k, a] of APSE.entries()) {
    const m = new THREE.Matrix4().makeTranslation(a.p0[0], 0, a.p0[1]).multiply(new THREE.Matrix4().makeRotationY(-a.ang)).multiply(new THREE.Matrix4().makeTranslation(0, 0, 0.75));
    const lit = k === 2 || k === 3;
    addPane({ u: a.len / 2, y: 2.6, w: 1.15, h: 7.4, arch: "p" }, 0, m, "stained", lit ? { col: [0.62, 0.5, 0.95], k: 0.04, box: [-8, 0, 20.5, 8, 20, 44], fy: 0.02, decal: true, shrink: 0.82 } : null);
  }
  for (const kind in PANE_G) if (PANE_G[kind].length) {
    const m = new THREE.Mesh(mergeGeometries(PANE_G[kind]), M[kind]);
    if (kind === "glass") m.renderOrder = 2; else m.castShadow = true;
    world.add(m);
  }

  // ====================== JUNTAR TODO POR MATERIAL ======================
  for (const key in ACC) {
    const mat = M[key]; if (!mat) { console.warn("El Castillo: falta el material", key); continue; }
    mat.shadowSide = THREE.BackSide;
    const list = ACC[key].map((g) => {
      const q = g.index ? g.toNonIndexed() : g;
      if (!g.userData.uvm || !q.attributes.uv) worldUV(q);
      for (const a of Object.keys(q.attributes)) if (a !== "position" && a !== "normal" && a !== "uv") q.deleteAttribute(a);
      return q;
    });
    const m = new THREE.Mesh(mergeGeometries(list), mat);
    m.castShadow = m.receiveShadow = shadows; world.add(m);
  }
  // modelos repetidos: una malla con instancias por cada parte del modelo
  const propMats = new Set(), METAL = { kite_shield_clamps_and_trim: [0.8, 0.42], cannon_01: [0.35, 0.6], antique_estoc: [0.75, 0.38], ornate_war_hammer: [0.6, 0.45], lantern_chandelier_01: [0.6, 0.5], lantern_chandelier_01_lamp: [0, 0.3] };
  for (const k in PROPS) {
    const root = A.mod[k]; if (!root) continue;
    root.updateMatrixWorld(true);
    root.traverse((o) => {
      if (!o.isMesh) return;
      const mat = o.material;
      if (!propMats.has(mat)) {
        propMats.add(mat); enhance(mat, { grime: 0.1, mottle: 0.05, key: "m" }); mat.envMapIntensity = 0.6; if (mat.map) mat.map.anisotropy = aniso;
        // sin su mapa de metal, la madera se veía negra: metal solo en lo que es de hierro o acero
        const mr = /glass/.test(mat.name) ? [0, 0.08] : METAL[mat.name] || [0, 0.82]; mat.metalness = mr[0]; mat.roughness = mr[1]; mat.metalnessMap = null; mat.roughnessMap = null;
        if (/glass/.test(mat.name)) { mat.opacity = 0.35; mat.envMapIntensity = 1.2; }
        mat.needsUpdate = true;
      }
      const list = PROPS[k], im = new THREE.InstancedMesh(o.geometry, mat, list.length);
      list.forEach((m, i) => im.setMatrixAt(i, new THREE.Matrix4().multiplyMatrices(m, o.matrixWorld)));
      im.computeBoundingSphere(); im.computeBoundingBox?.();
      im.castShadow = shadows && !mat.transparent; im.receiveShadow = shadows;
      world.add(im);
    });
  }

  // ====================== LLAMAS (una malla: cada llama mira a la cámara y titila) ======================
  const flameTex = drawTex(64, 128, (g, W, H) => {
    const gr = g.createRadialGradient(W / 2, H * 0.68, 2, W / 2, H * 0.6, W * 0.5);
    gr.addColorStop(0, "rgba(255,248,220,1)"); gr.addColorStop(0.25, "rgba(255,205,110,0.95)"); gr.addColorStop(0.6, "rgba(255,120,30,0.45)"); gr.addColorStop(1, "rgba(255,80,10,0)");
    g.fillStyle = gr; g.beginPath(); g.moveTo(W / 2, 2); g.quadraticCurveTo(W * 0.98, H * 0.62, W / 2, H - 4); g.quadraticCurveTo(W * 0.02, H * 0.62, W / 2, 2); g.fill();
  });
  const glowTex = drawTex(64, 64, (g, W, H) => { const gr = g.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, W / 2); gr.addColorStop(0, "rgba(255,236,190,1)"); gr.addColorStop(0.3, "rgba(255,190,100,0.5)"); gr.addColorStop(1, "rgba(255,150,60,0)"); g.fillStyle = gr; g.fillRect(0, 0, W, H); });
  flameTex.wrapS = flameTex.wrapT = glowTex.wrapS = glowTex.wrapT = THREE.ClampToEdgeWrapping;
  const uTime = { value: 0 };
  {
    const base = new THREE.PlaneGeometry(1, 1), geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index; geo.setAttribute("position", base.attributes.position); geo.setAttribute("uv", base.attributes.uv);
    const ip = new Float32Array(FL.length * 3), id = new Float32Array(FL.length * 3);
    FL.forEach(([x, y, z, s, k], i) => { ip.set([x, y, z], i * 3); id.set([s, k, rr() * 9], i * 3); });
    geo.setAttribute("iPos", new THREE.InstancedBufferAttribute(ip, 3)); geo.setAttribute("iData", new THREE.InstancedBufferAttribute(id, 3));
    geo.instanceCount = FL.length;
    const mat = new THREE.ShaderMaterial({
      uniforms: { uTime, tFlame: { value: flameTex }, tGlow: { value: glowTex } },
      vertexShader: `attribute vec3 iPos; attribute vec3 iData; uniform float uTime; varying vec2 vUv; varying float vK;
void main() { float s = iData.x, k = iData.y, ph = iData.z;
  float f = sin(uTime * 11.0 + ph) * 0.08 + sin(uTime * 27.0 + ph * 1.7) * 0.05;
  vec2 sc = k > 0.5 ? vec2(s * (1.0 + f * 0.4)) : vec2(s * 0.55 * (1.0 - f * 0.5), s * (1.0 + f));
  vec4 mv = modelViewMatrix * vec4(iPos, 1.0); mv.xy += position.xy * sc;
  gl_Position = projectionMatrix * mv; vUv = uv; vK = k; }`,
      fragmentShader: `uniform sampler2D tFlame; uniform sampler2D tGlow; varying vec2 vUv; varying float vK;
void main() { vec4 t = vK > 0.5 ? texture2D(tGlow, vUv) * vec4(1.6, 1.25, 0.8, 1.0) : texture2D(tFlame, vUv) * vec4(2.4, 1.9, 1.4, 1.0);
  gl_FragColor = vec4(t.rgb * t.a, t.a);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const flames = new THREE.Mesh(geo, mat); flames.frustumCulled = false; flames.renderOrder = 3; world.add(flames);
  }

  // ====================== RAYOS DE SOL Y COLORES DE LOS VITRALES EN EL SUELO ======================
  const toFloor = (p, fy) => p.clone().addScaledVector(SUN, -(p.y - fy) / SUN.y);
  for (const sh of SHAFT) {
    const n = sh.ring.length, pos = [], al = [];
    const far = sh.ring.map((p) => toFloor(p, sh.fy));
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, a = sh.ring[i], b = sh.ring[j], c = far[j], d = far[i];
      for (const [p, w] of [[a, 1], [b, 1], [c, 0.1], [a, 1], [c, 0.1], [d, 0.1]]) { pos.push(p.x, p.y, p.z); al.push(w); }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("aA", new THREE.Float32BufferAttribute(al, 1)); g.computeVertexNormals();
    const mat = new THREE.ShaderMaterial({
      uniforms: { uCol: { value: new THREE.Color(...sh.col).multiplyScalar(sh.k) }, uMin: { value: new THREE.Vector3(sh.box[0], sh.box[1], sh.box[2]) }, uMax: { value: new THREE.Vector3(sh.box[3], sh.box[4], sh.box[5]) } },
      vertexShader: `attribute float aA; varying float vA; varying vec3 vW; varying vec3 vN; void main(){ vA = aA; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz - vec3(0.0, ${Y0S}, 0.0); vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: `uniform vec3 uCol; uniform vec3 uMin; uniform vec3 uMax; varying float vA; varying vec3 vW; varying vec3 vN; void main(){ if (any(lessThan(vW, uMin)) || any(greaterThan(vW, uMax))) discard; vec3 cam = cameraPosition - vec3(0.0, ${Y0S}, 0.0); vec3 V = normalize(cam - vW); float f = abs(dot(V, vN)); float near = smoothstep(0.6, 3.5, length(cam - vW)); gl_FragColor = vec4(uCol * vA * f * f * near, 1.0);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    world.add(new THREE.Mesh(g, mat));
    if (sh.decal) { // el vitral proyectado en el suelo, con sus colores
      const q = sh.geo.clone(), P = q.attributes.position, v = new THREE.Vector3();
      for (let i = 0; i < P.count; i++) { v.fromBufferAttribute(P, i); const f = toFloor(v, sh.fy); P.setXYZ(i, f.x, sh.fy, f.z); }
      const dm = new THREE.MeshBasicMaterial({ map: stainTex, color: new THREE.Color(1.0, 0.86, 0.66).multiplyScalar(0.9), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, side: THREE.DoubleSide });
      dm.onBeforeCompile = (s2) => {
        s2.vertexShader = s2.vertexShader.replace("#include <common>", "#include <common>\nvarying vec2 vWx;").replace("#include <project_vertex>", "#include <project_vertex>\nvWx = (modelMatrix * vec4(transformed, 1.0)).xz;");
        s2.fragmentShader = s2.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec2 vWx;").replace("void main() {", "void main() {\nif (vWx.x < -8.0 || vWx.x > 8.0 || vWx.y > 35.2) discard;");
      };
      dm.customProgramCacheKey = () => "decal";
      world.add(new THREE.Mesh(q, dm));
    }
  }

  // luces cálidas al sombreador
  WARM.forEach((w, i) => { uWP.value[i].set(w.p[0], w.p[1], w.p[2], w.r); uWC.value[i].copy(w.c); });

  // ====================== CIELO, VALLE Y MONTAÑAS ======================
  const SKY_GLSL = `vec3 skyTex(sampler2D t, vec3 d, float k) { float el = asin(clamp(d.y, -1.0, 1.0)) * 57.29578; float u = atan(d.z, d.x) * 0.1591549 + 0.5;
  vec3 c = texture2D(t, vec2(u, clamp((el + 1.4) / 91.4, 0.002, 0.998))).rgb * k;
  return mix(c, vec3(0.66, 0.68, 0.7) * k * 0.21, smoothstep(9.0, 0.0, el) * 0.5); }`;
  const SUNC = lin(0xffdcb6);
  const skyT = RT("sky_bg");
  const skyMat = new THREE.ShaderMaterial({
    uniforms: { tSky: { value: skyT }, uSkyK: { value: 3.0 }, sunCol: { value: SUNC.clone() }, sunDir: { value: SUN.clone() }, top: { value: lin(0x4f86c6) }, hor: { value: lin(0xc9d6e2) } },
    vertexShader: "varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: (skyT
      ? "uniform sampler2D tSky; uniform float uSkyK; uniform vec3 sunCol; uniform vec3 sunDir; varying vec3 vDir;\n" + SKY_GLSL + "\nvoid main(){ vec3 d = normalize(vDir); vec3 c = skyTex(tSky, vec3(d.x, max(d.y, 0.0), d.z), uSkyK);"
      : "uniform vec3 top; uniform vec3 hor; uniform vec3 sunCol; uniform vec3 sunDir; varying vec3 vDir; void main(){ vec3 d = normalize(vDir); vec3 c = mix(hor, top, pow(max(d.y, 0.0), 0.55));")
      + " float s = max(dot(d, sunDir), 0.0); c *= mix(vec3(1.0), vec3(1.16, 0.97, 0.78), (1.0 - smoothstep(0.0, 0.45, d.y)) * (0.35 + 0.65 * s)); c += sunCol * (pow(s, 3000.0) * 30.0 + pow(s, 40.0) * 0.4); gl_FragColor = vec4(c, 1.0);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}",
    side: THREE.BackSide, depthWrite: false, fog: false,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1900, 32, 16), skyMat); sky.frustumCulled = false; sky.renderOrder = -10; world.add(sky);
  const skyScene = new THREE.Scene(); skyScene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), skyMat));
  // valle y montañas de verdad alrededor: relieve con ruido, bosque abajo, roca arriba y bruma azul con la distancia
  {
    let seed = 7; const rnd = { random: () => ((seed = (seed * 16807) % 2147483647) / 2147483647) };
    const sn = new SimplexNoise(rnd), sm = THREE.MathUtils.smoothstep;
    const NA = small ? 256 : 384, NR = small ? 56 : 84, R0 = 380, R1 = 1850;
    const pos = [], col = [], idx = [];
    const cField = lin(0x5f6d3f), cField2 = lin(0x76784a), cForest = lin(0x34432a), cRock = lin(0x7a756b), cRock2 = lin(0x9a948a);
    const H = [];
    for (let j = 0; j <= NR; j++) {
      const r = R0 + (R1 - R0) * Math.pow(j / NR, 1.35);
      for (let i = 0; i <= NA; i++) {
        const a = i / NA * TAU, x = Math.cos(a) * r, z = Math.sin(a) * r;
        let rid = 0, amp = 1, f = 1 / 760, tot = 0;
        for (let o = 0; o < 4; o++) { const n = 1 - Math.abs(sn.noise(x * f + o * 17.3, z * f - o * 9.1)); rid += n * n * amp; tot += amp; amp *= 0.5; f *= 2.05; }
        rid /= tot;
        const big = 0.55 + 0.45 * sn.noise(Math.cos(a) * 1.7 + 3, Math.sin(a) * 1.7 - 2);
        const t = sm(r, 720, 1350);
        const y = -59 + sn.noise(x / 140, z / 140) * 2.5 + t * (50 + 420 * Math.pow(rid, 1.9) * big);
        H.push(y); pos.push(x, y, z);
      }
    }
    for (let j = 0; j < NR; j++) for (let i = 0; i < NA; i++) { const a = j * (NA + 1) + i, b = a + NA + 1; idx.push(a, a + 1, b, a + 1, b + 1, b); } // caras hacia arriba (en la propuesta miraban al suelo y el valle no se veía)
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    const nr = g.attributes.normal, c = new THREE.Color();
    for (let k = 0; k < H.length; k++) {
      const y = H[k], ny = nr.getY(k), x = pos[k * 3], z = pos[k * 3 + 2];
      const v = 0.5 + 0.5 * sn.noise(x / 60, z / 60);
      c.copy(cField).lerp(cField2, v * 0.6);
      c.lerp(cForest, sm(y, -50, -20) * (0.75 + 0.25 * v));
      c.lerp(v > 0.5 ? cRock2 : cRock, Math.max(sm(y, 150 + v * 80, 260 + v * 80), sm(0.8, 0.62, ny) * sm(y, -20, 40)));
      col.push(c.r, c.g, c.b);
    }
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    const mt = new THREE.MeshLambertMaterial({ vertexColors: true, fog: false });
    mt.onBeforeCompile = (sh) => {
      sh.uniforms.uHaze = { value: lin(0xb4c2d0) };
      sh.vertexShader = sh.vertexShader.replace("void main() {", "varying float vHD;\nvoid main() {").replace("#include <project_vertex>", "#include <project_vertex>\nvHD = length(mvPosition.xyz);");
      sh.fragmentShader = sh.fragmentShader.replace("void main() {", "uniform vec3 uHaze; varying float vHD;\nvoid main() {")
        .replace("#include <fog_fragment>", "gl_FragColor.rgb = mix(gl_FragColor.rgb, uHaze, (1.0 - exp(-vHD * 0.0008)) * 0.8);");
    };
    mt.customProgramCacheKey = () => "cas-mtn";
    const mtn = new THREE.Mesh(g, mt); mtn.frustumCulled = false; world.add(mtn);
  }
  // colina: plana junto al castillo y cayendo hacia el valle, con roca en lo empinado
  M.grass = PBR("grass", 3.0, { color: lin(0xa2dca0), roughness: 0.95, side: THREE.FrontSide }, { grime: 0, mottle: 0.35, key: "gr", post: (sh) => {
    sh.uniforms.tRock = { value: RT("rock_d") };
    sh.fragmentShader = sh.fragmentShader.replace("void main() {", "uniform sampler2D tRock;\nvoid main() {")
      .replace("//CUT", "if ((abs(vW.x) < 49.0 && abs(vW.z) < 39.0 && !(abs(vW.x) < 9.6 && vW.z > 36.8)) || (vW.z > 36.8 && length(vec2(vW.x, vW.z - 37.0)) < 7.8)) discard;")
      .replace("#include <map_fragment>", "#include <map_fragment>\n{ float st = smoothstep(0.86, 0.66, vNW.y); vec3 rc = texture2D(tRock, vW.xz / 9.0).rgb * 0.95; diffuseColor.rgb = mix(diffuseColor.rgb, rc, st); }");
  } });
  {
    const N = small ? 110 : 150, g = new THREE.PlaneGeometry(900, 900, N, N); g.rotateX(-PI / 2);
    const P = g.attributes.position;
    for (let i = 0; i < P.count; i++) {
      const x = P.getX(i), z = P.getZ(i), dx = Math.max(0, Math.abs(x) - 54), dz = Math.max(0, Math.abs(z) - 46), d = Math.hypot(dx, dz);
      const nz = Math.sin(x * 0.031 + 1.3) * Math.cos(z * 0.027 - 0.4) * 0.5 + Math.sin(x * 0.071 - z * 0.053) * 0.3 + Math.sin(x * 0.17 + z * 0.13) * 0.12;
      let h = d > 6 ? -Math.min(55, Math.pow(d - 6, 1.5) * 0.028) : 0;
      h += nz * Math.min(1, Math.max(0, d - 4) / 25) * 3.2;
      P.setY(i, h);
    }
    g.computeVertexNormals(); worldUV(g);
    const ter = new THREE.Mesh(g, M.grass); ter.receiveShadow = shadows; world.add(ter);
  }

  // sol de la tarde, cielo y ambiente (las luces de la propuesta eran «no físicas»: aquí la misma luz es × π)
  const pmrem = new THREE.PMREMGenerator(renderer);
  skyMat.uniforms.sunCol.value.setRGB(0, 0, 0);
  const envTex = pmrem.fromScene(skyScene, 0.02).texture;
  pmrem.dispose();
  skyMat.uniforms.sunCol.value.copy(SUNC);
  scene.fog = new THREE.FogExp2(lin(0xc9c6bd), 0.00105);

  // ---- cada cuadro: el fuego titila ----
  function update(clock) {
    uTime.value = clock;
    for (let i = 0; i < WARM.length; i++) { const w = WARM[i], f = 1 + w.flick * (0.07 * Math.sin(clock * 9.1 + w.ph) + 0.05 * Math.sin(clock * 23.3 + w.ph * 2.1)); uWC.value[i].copy(w.c).multiplyScalar(f); }
  }

  return {
    group: world,
    light: {
      dir: SUN.clone(), color: SUNC.clone(), intensity: 3.3 * Math.PI,
      hemiSky: lin(0xc4d6ee), hemiGround: lin(0x7d6a50), hemiIntensity: 0.34 * Math.PI, exposure: 0.86, env: envTex,
    },
    update,
  };
}
