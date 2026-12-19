// @ts-nocheck
// Escena de la «Estación orbital»: el dibujo de la propuesta aprobada (ya era three r181), casi tal cual.
// El trazado sale de shared/src/estacion.ts: cada pieza guardada en PIECES ([función, ...argumentos]) se dibuja
// aquí con la función del mismo nombre, y el servidor usa las cajas que salen de esas mismas piezas.
//
// Cambios respecto a la propuesta:
//  - la estación está Y0 = 4,5 m más arriba (los túneles quedan en el suelo del juego): los sombreadores
//    trabajan con la altura del diseño (vW.y = y del mundo − Y0);
//  - sin cámara, interfaz, posproceso, botiquines ni corte de techos propios: los pone el juego;
//  - la Tierra, el sol y las estrellas van al 80 %: la cámara del juego no ve más allá de 2000 m;
//  - sin sombras (calidad baja) el sol no entra en las salas: dentro se apaga.
//
// Recursos: texturas y muebles de Poly Haven (CC0) y la Tierra y las estrellas de la NASA (dominio público).
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { ATR, ENG, HGR, PIECES, STEP, Y0 } from "../../shared/src/estacion";

const MODELS = ["steel_frame_shelves_02", "metal_tool_chest", "industrial_storage_cart", "korean_fire_extinguisher_01", "medical_box", "plastic_crate_01", "power_box_01", "propane_tank", "fern_02", "portable_welding_cart", "metal_stool_02", "tool_cart"];
const TEXS = [["tread_d", 1], ["tread_n", 0], ["worn_d", 1], ["worn_n", 0], ["hfloor_d", 1], ["hfloor_n", 0], ["skid_d", 1], ["skid_n", 0], ["tile_d", 1], ["tile_n", 0],
  ["corr_d", 1], ["corr_n", 0], ["soil_d", 1], ["soil_n", 0], ["cloth_d", 1], ["cloth_n", 0], ["earth_day", 1], ["earth_night", 1], ["earth_clouds", 0], ["stars", 1]];

export interface EstacionAssets { tex: Record<string, THREE.Texture>; mod: Record<string, THREE.Object3D> }

/** Carga las texturas, la Tierra y los muebles. Lo que falle se dibuja sin textura (o no se pone). */
export async function loadEstacionAssets(base: string): Promise<EstacionAssets> {
  const A = { tex: {}, mod: {} };
  const jobs = [];
  const tl = new THREE.TextureLoader();
  for (const [k, srgb] of TEXS) jobs.push(tl.loadAsync(base + k + ".jpg").then((t) => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    A.tex[k] = k === "tread_d" ? grayTex(t) : t;
  }).catch((e) => console.warn("Estación orbital: falta", k, e)));
  const gl = new GLTFLoader();
  for (const k of MODELS) jobs.push(gl.loadAsync(base + "m_" + k + ".gltf").then((g) => { A.mod[k] = g.scene; }).catch((e) => console.warn("Estación orbital: falta", k, e)));
  await Promise.all(jobs);
  return A;
}
// la chapa de escalones viene oxidada: la pasamos a gris acero
function grayTex(t) {
  const im = t.image, c = document.createElement("canvas"); c.width = im.width; c.height = im.height;
  const g = c.getContext("2d"); g.drawImage(im, 0, 0); const d = g.getImageData(0, 0, c.width, c.height), a = d.data;
  for (let i = 0; i < a.length; i += 4) { const l = 0.3 * a[i] + 0.59 * a[i + 1] + 0.11 * a[i + 2]; a[i] = a[i + 1] = a[i + 2] = Math.min(255, l * 1.15 + 18); }
  g.putImageData(d, 0, 0); const n = new THREE.CanvasTexture(c); n.wrapS = n.wrapT = THREE.RepeatWrapping; n.colorSpace = THREE.SRGBColorSpace; return n;
}

export interface EstacionVisuals {
  group: THREE.Group;
  /** Sol, luz de la Tierra y reflejos (los aplica el juego a sus propias luces). */
  light: { dir: THREE.Vector3; color: THREE.Color; intensity: number; hemiSky: THREE.Color; hemiGround: THREE.Color; hemiIntensity: number; exposure: number; env: THREE.Texture; envIntensity: number };
  /** El plasma, el campo de fuerza y las nubes se mueven; el cielo sigue a la cámara. */
  update(time: number, dt: number, camera: THREE.Camera): void;
}

export function buildEstacion(renderer: THREE.WebGLRenderer, scene: THREE.Scene, quality: "low" | "medium" | "high", A: EstacionAssets): EstacionVisuals {
  const shadows = quality !== "low";
  const root = new THREE.Group();
  const world = new THREE.Group();
  world.position.y = Y0;
  root.add(world);
  const lin = (hex) => new THREE.Color(hex);
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const TAU = Math.PI * 2, PI = Math.PI;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const RT = (k) => { const t = A.tex[k]; if (t) t.anisotropy = aniso; return t || null; };
  function drawTex(W, H, draw, srgb = true) { const c = document.createElement("canvas"); c.width = W; c.height = H; draw(c.getContext("2d"), W, H); const t = new THREE.CanvasTexture(c); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = aniso; return t; }
  // relieve dibujado en gris (claro = alto) → mapa de normales
  function heightToNormal(W, H, draw, strength = 2) {
    const c = document.createElement("canvas"); c.width = W; c.height = H; const g = c.getContext("2d"); draw(g, W, H);
    const src = g.getImageData(0, 0, W, H).data, out = g.createImageData(W, H), o = out.data;
    const h = (x, y) => src[(((y + H) % H) * W + ((x + W) % W)) * 4] / 255;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const dx = (h(x + 1, y) - h(x - 1, y)) * strength, dy = (h(x, y + 1) - h(x, y - 1)) * strength;
      const l = Math.hypot(dx, dy, 1), i = (y * W + x) * 4;
      o[i] = (-dx / l * 0.5 + 0.5) * 255; o[i + 1] = (dy / l * 0.5 + 0.5) * 255; o[i + 2] = (1 / l * 0.5 + 0.5) * 255; o[i + 3] = 255;
    }
    g.putImageData(out, 0, 0);
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = aniso; return t;
  }
  const Y0S = Y0.toFixed(2);

  // ---- luz: el sol entra por la bahía del hangar, la cúpula y los ventanales; dentro, cada módulo tiene su luz ambiente y sus lámparas ----
  const SUN = new THREE.Vector3(0.5, 0.48, 0.72).normalize(); // hacia el sol: del sureste, alto
  // volúmenes bajo techo: [x0, y0, z0, x1, y1, z1, cuánta luz ambiente hay dentro (0..1)]
  const IND = [];
  const ind = (x0, y0, z0, x1, y1, z1, k) => IND.push([x0, y0, z0, x1, y1, z1, k]);
  ind(-14, -0.5, -14, 14, 14, 14, 0.62); ind(-20, -0.5, -46, 20, 11, -26, 0.5); ind(-30, -0.5, 28, 30, 20, 66.5, 0.8);
  ind(-3, -0.5, -26, 3, 9, -14, 0.34); ind(-3, -0.5, 14, 3, 9, 28, 0.34); ind(-8, -5, -8, 8, -1, 8, 0.16);
  ind(-2, -5, -16, 2, -1, 16, 0.14);
  for (const s of [1, -1]) {
    const X = (a, b) => (s > 0 ? [a, b] : [-b, -a]);
    { const [a, b] = X(-58, -30); ind(a, -0.5, -16, b, 14, 16, s > 0 ? 0.36 : 0.5); }
    { const [a, b] = X(-56, -24); ind(a, -0.5, -46, b, 4.2, -22, s > 0 ? 0.3 : 0.46); }
    { const [a, b] = X(-58, -32); ind(a, -0.5, 22, b, 9, 50, 0.36); }
    { const [a, b] = X(-30, -14); ind(a, -0.5, -2.5, b, 9, 2.5, 0.32); }
    { const [a, b] = X(-24, -20); ind(a, -0.5, -36, b, 3.6, -32, 0.3); }
    { const [a, b] = X(-45, -41); ind(a, -0.5, -22, b, 3.6, -16, 0.3); ind(a, -0.5, 16, b, 3.6, 22, 0.3); }
    { const [a, b] = X(-44, -2); ind(a, -5, -4, b, -1, 12, 0.15); }
  }
  const NI = IND.length;
  const uBoxA = { value: IND.map((b) => new THREE.Vector4(b[0], b[1], b[2], b[6])) }, uBoxB = { value: IND.map((b) => new THREE.Vector3(b[3], b[4], b[5])) };
  // lámparas sin sombra: [x, y, z, alcance] y color (se suman en el sombreador, hasta 48)
  const LAMPS = [], NL_MAX = 48;
  const uWP = { value: [] }, uWC = { value: [] };
  for (let i = 0; i < NL_MAX; i++) { uWP.value.push(new THREE.Vector4(0, -100, 0, 0.01)); uWC.value.push(new THREE.Color(0, 0, 0)); }
  const uAmb = { value: 1 };
  const LGLSL = `uniform vec4 uBoxA[${NI}]; uniform vec3 uBoxB[${NI}]; uniform vec4 uWP[${NL_MAX}]; uniform vec3 uWC[${NL_MAX}]; uniform float uAmb;
float indoorK(vec3 p) { float k = 1.0;
  for (int i = 0; i < ${NI}; i++) { vec3 a = uBoxA[i].xyz, b = uBoxB[i];
    vec3 d = min(p - a, b - p); float e = min(min(d.x, d.z), d.y);
    if (e > -0.3) k = min(k, mix(1.0, uBoxA[i].w, smoothstep(-0.3, 1.2, e))); }
  return k; }
vec3 lampL(vec3 p, vec3 n) { vec3 s = vec3(0.0);
  for (int i = 0; i < ${NL_MAX}; i++) { vec3 d = uWP[i].xyz - p; float r = uWP[i].w, l = length(d);
    if (l < r) { float f = 1.0 - l / r; s += uWC[i] * (f * f) * (0.3 + 0.7 * max(dot(n, d / max(l, 0.001)), 0.0)) / (1.0 + l * l * 0.03); } }
  return s; }`;

  // ---- materiales: algo de suciedad junto al suelo, manchas grandes para que nada se vea repetido, luz según el módulo ----
  const FLOORS = "float floorBelow(float y){ return y < -0.6 ? -4.5 : y < 4.6 ? 0.0 : 5.0; }\n";
  const GLN = "float hsh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }\nfloat vnz(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hsh(i), hsh(i + vec2(1.0, 0.0)), f.x), mix(hsh(i + vec2(0.0, 1.0)), hsh(i + vec2(1.0, 1.0)), f.x), f.y); }\n";
  // sin sombras (calidad baja) el sol entraría por los techos: dentro de los módulos se apaga
  const NOSHADOW = shadows ? "" : "\n{ float dk = mix(0.08, 1.0, smoothstep(0.62, 0.97, indoorK(vW))); reflectedLight.directDiffuse *= dk; reflectedLight.directSpecular *= dk; }";
  // un reflejo del sol en metal pulido pasa de lo que guarda la imagen intermedia: sin tope se vuelve infinito
  const CLAMP = "gl_FragColor.rgb = min(gl_FragColor.rgb, vec3(40.0));";
  function enhance(mat, opt = {}) {
    const uGM = { value: new THREE.Vector3(opt.grime ?? 0.25, opt.mottle ?? 0.1, opt.back ?? 0) };
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, { uBoxA, uBoxB, uWP, uWC, uAmb, uGM });
      sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vW; varying vec3 vNW;")
        .replace("#include <fog_vertex>", `#include <fog_vertex>\nvec4 wpC = vec4(transformed, 1.0); vec3 wnC = objectNormal;\n#ifdef USE_INSTANCING\nwpC = instanceMatrix * wpC; wnC = mat3(instanceMatrix) * wnC;\n#endif\nvW = (modelMatrix * wpC).xyz - vec3(0.0, ${Y0S}, 0.0); vNW = normalize(mat3(modelMatrix) * wnC);`);
      let fs = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vW; varying vec3 vNW; uniform vec3 uGM;\n" + GLN + FLOORS + LGLSL);
      fs = fs.replace("#include <map_fragment>", `#include <map_fragment>
{ float up = vW.y - floorBelow(vW.y); float vert = 1.0 - abs(vNW.y);
  float g = (1.0 - smoothstep(0.0, 0.7, up)) * vert * uGM.x;
  float m = vnz(vW.xz * 0.19 + vW.y * 0.27) * 0.6 + vnz(vW.zx * 0.63 - vW.y * 0.41) * 0.4;
  diffuseColor.rgb *= (1.0 - g) * (1.0 - uGM.y + 2.0 * uGM.y * m);
  if (!gl_FrontFacing) diffuseColor.rgb *= 1.0 - uGM.z; }`);
      fs = fs.replace("#include <lights_fragment_end>", `{ float ik = indoorK(vW) * uAmb; irradiance *= ik; iblIrradiance *= ik; radiance *= mix(0.3, 1.0, ik);
  vec3 nW = normalize((vec4(normal, 0.0) * viewMatrix).xyz); irradiance += lampL(vW, nW) * 3.14159; }${NOSHADOW}
#include <lights_fragment_end>`);
      fs = fs.replace("#include <opaque_fragment>", "#include <opaque_fragment>\n" + CLAMP);
      sh.fragmentShader = fs;
    };
    // todos los materiales comparten programa (la suciedad y las manchas van como uniform)
    mat.customProgramCacheKey = () => "eo:" + (shadows ? "" : "ns");
    return mat;
  }
  const S = (o, opt) => enhance(new THREE.MeshStandardMaterial(Object.assign({ envMapIntensity: 0.8 }, o)), opt);
  // textura con su tamaño real en metros (las caras llevan coordenadas en metros)
  const T = (t, size, rot = 0) => { if (!t) return null; const q = t.clone(); q.needsUpdate = true; q.repeat.set(1 / size, 1 / size); if (rot) { q.center.set(0.5, 0.5); q.rotation = rot; } q.anisotropy = aniso; return q; };
  const PBR = (k, size, o = {}, opt = {}) => S(Object.assign({ map: T(RT(k + "_d"), size), normalMap: T(RT(k + "_n"), size), roughness: 0.8 }, o), opt);

  // ---- texturas hechas con código ----
  // paneles de pared: dos paneles altos por cada 2,4 m, con juntas, tornillos, rejillas y alguna etiqueta
  const PANEL_M = 2.4;
  const panelDraw = (relief) => (g, W, H) => {
    const u = W / PANEL_M; let s2 = 11; const r2 = () => (s2 = s2 * 16807 % 2147483647) / 2147483647;
    g.fillStyle = relief ? "#808080" : "#e9ecee"; g.fillRect(0, 0, W, H);
    const pan = [[0, 0, 1.2, 1.5], [0, 1.5, 1.2, 0.9], [1.2, 0, 1.2, 0.9], [1.2, 0.9, 1.2, 1.5]];
    for (const [x, y, w, h] of pan) {
      const X = x * u, Y = y * u, Wd = w * u, Hd = h * u;
      if (relief) {
        g.fillStyle = "#9a9a9a"; g.fillRect(X + 6, Y + 6, Wd - 12, Hd - 12);
        g.fillStyle = "#3a3a3a"; g.fillRect(X, Y, Wd, 5); g.fillRect(X, Y, 5, Hd);
        g.fillStyle = "#8e8e8e"; g.fillRect(X + 26, Y + 26, Wd - 52, Hd - 52);
        g.fillStyle = "#a4a4a4"; g.fillRect(X + 30, Y + 30, Wd - 60, Hd - 60);
        g.fillStyle = "#c8c8c8"; for (const [bx, by] of [[14, 14], [Wd - 14, 14], [14, Hd - 14], [Wd - 14, Hd - 14]]) { g.beginPath(); g.arc(X + bx, Y + by, 4.5, 0, TAU); g.fill(); }
      } else {
        const v = 226 + r2() * 18 | 0; g.fillStyle = `rgb(${v},${v + 2},${v + 3})`; g.fillRect(X + 3, Y + 3, Wd - 6, Hd - 6);
        g.strokeStyle = "rgba(60,70,80,0.55)"; g.lineWidth = 3; g.strokeRect(X + 1.5, Y + 1.5, Wd - 3, Hd - 3);
        g.strokeStyle = "rgba(90,100,110,0.25)"; g.lineWidth = 2; g.strokeRect(X + 27, Y + 27, Wd - 54, Hd - 54);
        g.fillStyle = "#9aa3aa"; for (const [bx, by] of [[14, 14], [Wd - 14, 14], [14, Hd - 14], [Wd - 14, Hd - 14]]) { g.beginPath(); g.arc(X + bx, Y + by, 4.5, 0, TAU); g.fill(); }
        const gr = g.createLinearGradient(X, Y + Hd - 40, X, Y + Hd); gr.addColorStop(0, "rgba(80,70,60,0)"); gr.addColorStop(1, "rgba(80,70,60,0.12)"); g.fillStyle = gr; g.fillRect(X, Y + Hd - 40, Wd, 40);
      }
    }
    // rejilla de ventilación y etiqueta en dos de los paneles
    const vx = 1.2 * u + 60, vy = 0.2 * u;
    for (let i = 0; i < 9; i++) { g.fillStyle = relief ? "#2c2c2c" : "#59636b"; g.fillRect(vx, vy + i * 14, 0.5 * u, 6); }
    if (!relief) {
      g.fillStyle = "rgba(242,106,27,.6)"; g.fillRect(0.12 * u, 1.66 * u, 0.26 * u, 0.06 * u);
      g.fillStyle = "#2b3540"; g.font = `600 ${0.07 * u | 0}px Barlow, sans-serif`; g.fillText("EO-" + (100 + (r2() * 800 | 0)), 0.14 * u, 1.86 * u);
      g.fillStyle = "#2b3540"; g.fillRect(1.32 * u, 1.18 * u, 0.3 * u, 0.04 * u); g.fillRect(1.32 * u, 1.25 * u, 0.2 * u, 0.04 * u);
    }
  };
  const panelD = drawTex(1024, 1024, panelDraw(false)), panelN = heightToNormal(1024, 1024, panelDraw(true), 3);
  // piso de cubierta: placas de 1,2 m con juntas, tornillos y relieve antideslizante
  const deckDraw = (relief) => (g, W, H) => {
    const u = W / 2.4; let s5 = 21; const r5 = () => (s5 = s5 * 16807 % 2147483647) / 2147483647;
    g.fillStyle = relief ? "#808080" : "#c4c9cd"; g.fillRect(0, 0, W, H);
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
      const X = i * 1.2 * u, Y = j * 1.2 * u, S2 = 1.2 * u;
      if (!relief) { const v = 186 + r5() * 22 | 0; g.fillStyle = `rgb(${v},${v + 4},${v + 7})`; g.fillRect(X + 3, Y + 3, S2 - 6, S2 - 6); }
      g.fillStyle = relief ? "#3c3c3c" : "rgba(40,48,56,.75)"; g.fillRect(X, Y, S2, 4); g.fillRect(X, Y, 4, S2);
      for (let y = Y + 26; y < Y + S2 - 16; y += 22) for (let x = X + 26 + ((y / 22 | 0) % 2) * 11; x < X + S2 - 16; x += 22) { g.fillStyle = relief ? "#a6a6a6" : "rgba(120,130,140,.35)"; g.beginPath(); g.arc(x, y, 3.2, 0, TAU); g.fill(); }
      g.fillStyle = relief ? "#cfcfcf" : "#8c959d"; for (const [bx, by] of [[12, 12], [S2 - 12, 12], [12, S2 - 12], [S2 - 12, S2 - 12]]) { g.beginPath(); g.arc(X + bx, Y + by, 4.5, 0, TAU); g.fill(); }
    }
    if (!relief) { g.fillStyle = "rgba(242,106,27,.85)"; g.fillRect(0.06 * u, 2.22 * u, 0.5 * u, 0.06 * u); }
  };
  const deckD = drawTex(1024, 1024, deckDraw(false)), deckN = heightToNormal(1024, 1024, deckDraw(true), 2.2);
  // rejilla de pasarela (se ve a través)
  const grateA = drawTex(256, 256, (g, W, H) => { g.fillStyle = "#000"; g.fillRect(0, 0, W, H); g.fillStyle = "#fff"; for (let i = 0; i < 8; i++) g.fillRect(0, i * 32, W, 9); for (let i = 0; i < 4; i++) g.fillRect(i * 64, 0, 7, H); }, false);
  // franjas de peligro
  const stripeT = drawTex(256, 64, (g, W, H) => { g.fillStyle = "#1a1a1a"; g.fillRect(0, 0, W, H); g.fillStyle = "#f2b01e"; for (let x = -H; x < W + H; x += 64) { g.beginPath(); g.moveTo(x, H); g.lineTo(x + 32, H); g.lineTo(x + 32 + H, 0); g.lineTo(x + H, 0); g.fill(); } });
  // pantallas de consola: 8 variantes en un atlas (4 × 2)
  const screenT = drawTex(1024, 512, (g) => {
    let s3 = 5; const r3 = () => (s3 = s3 * 16807 % 2147483647) / 2147483647;
    for (let i = 0; i < 8; i++) {
      const X = (i % 4) * 256, Y = (i / 4 | 0) * 256;
      const bg = g.createLinearGradient(X, Y, X, Y + 256); bg.addColorStop(0, "#06243a"); bg.addColorStop(1, "#031522"); g.fillStyle = bg; g.fillRect(X, Y, 256, 256);
      g.strokeStyle = "#2fa8e6"; g.lineWidth = 2; g.strokeRect(X + 8, Y + 8, 240, 240);
      g.fillStyle = "#5fd0ff"; g.font = "600 15px Barlow, sans-serif"; g.fillText(["ÓRBITA", "REACTOR", "SOPORTE VITAL", "HANGAR 1", "NAVEGACIÓN", "ENERGÍA", "CULTIVOS", "COMUNICACIONES"][i], X + 16, Y + 30);
      if (i % 4 === 0) { g.strokeStyle = "#5fd0ff"; g.beginPath(); g.ellipse(X + 128, Y + 140, 90, 50, -0.3, 0, TAU); g.stroke(); g.fillStyle = "#2f7fd8"; g.beginPath(); g.arc(X + 128, Y + 140, 32, 0, TAU); g.fill(); g.fillStyle = "#f26a1b"; g.beginPath(); g.arc(X + 205, Y + 112, 6, 0, TAU); g.fill(); }
      else if (i % 4 === 1) { g.strokeStyle = "#7ef0b0"; g.lineWidth = 2; g.beginPath(); for (let k = 0; k <= 30; k++) { const x = X + 16 + k * 7.5, y = Y + 150 - Math.sin(k * 0.5 + i) * 30 - r3() * 20; k ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke(); for (let k = 0; k < 6; k++) { g.fillStyle = k === 3 ? "#f26a1b" : "#2fa8e6"; g.fillRect(X + 20 + k * 38, Y + 230 - 30 - r3() * 30, 24, 30 + r3() * 30); } }
      else if (i % 4 === 2) { for (let k = 0; k < 9; k++) { g.fillStyle = k % 3 === 2 ? "#f2b01e" : "#9fe3ff"; g.fillRect(X + 16, Y + 50 + k * 20, 60 + r3() * 150, 7); } }
      else { g.strokeStyle = "#5fd0ff"; for (let k = 0; k < 5; k++) { g.beginPath(); g.arc(X + 128, Y + 140, 18 + k * 18, 0, TAU); g.stroke(); } g.beginPath(); g.moveTo(X + 128, Y + 140); g.lineTo(X + 210, Y + 90); g.stroke(); g.fillStyle = "#7ef0b0"; for (let k = 0; k < 5; k++) { g.beginPath(); g.arc(X + 60 + r3() * 136, Y + 80 + r3() * 120, 4, 0, TAU); g.fill(); } }
    }
  });
  // carteles: texto blanco sobre placa oscura, con franja naranja
  const signCache = {};
  const signTex = (text, sub = "") => signCache[text + sub] || (signCache[text + sub] = drawTex(1024, 256, (g) => {
    g.fillStyle = "#1c242c"; g.fillRect(0, 0, 1024, 256); g.fillStyle = "#f26a1b"; g.fillRect(0, 0, 26, 256);
    g.fillStyle = "#f4f6f7"; g.font = "700 118px 'Barlow Semi Condensed', Barlow, sans-serif"; g.fillText(text, 64, sub ? 140 : 170);
    if (sub) { g.fillStyle = "#9fb0bd"; g.font = "500 58px Barlow, sans-serif"; g.fillText(sub, 66, 218); }
  }));
  // panel de luz (difusor con rejilla)
  const lightT = drawTex(128, 128, (g, W, H) => { g.fillStyle = "#fff"; g.fillRect(0, 0, W, H); g.strokeStyle = "rgba(150,170,190,0.55)"; g.lineWidth = 3; for (let i = 0; i <= 4; i++) { g.beginPath(); g.moveTo(i * 32, 0); g.lineTo(i * 32, H); g.stroke(); g.beginPath(); g.moveTo(0, i * 32); g.lineTo(W, i * 32); g.stroke(); } });
  // celdas solares
  const pvT = drawTex(512, 512, (g, W, H) => { g.fillStyle = "#0b1a33"; g.fillRect(0, 0, W, H); for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { const gr = g.createLinearGradient(x * 64, y * 64, x * 64 + 64, y * 64 + 64); gr.addColorStop(0, "#1b3a6e"); gr.addColorStop(1, "#0e2347"); g.fillStyle = gr; g.fillRect(x * 64 + 3, y * 64 + 3, 58, 58); g.fillStyle = "rgba(200,210,230,0.35)"; for (let k = 1; k < 4; k++) g.fillRect(x * 64 + 3, y * 64 + k * 16, 58, 1); } });
  // tejas térmicas negras (panza de la lanzadera)
  const tileD = drawTex(512, 512, (g) => { g.fillStyle = "#141516"; g.fillRect(0, 0, 512, 512); let s4 = 3; const r4 = () => (s4 = s4 * 16807 % 2147483647) / 2147483647; for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) { const v = 22 + r4() * 18 | 0; g.fillStyle = `rgb(${v},${v},${v + 1})`; g.fillRect(x * 32 + 1, y * 32 + 1, 30, 30); } });

  // ---- materiales de la estación ----
  const M = {
    wall: S({ map: T(panelD, PANEL_M), normalMap: T(panelN, PANEL_M), color: lin(0xf2f4f5), roughness: 0.55, metalness: 0.05 }, { grime: 0.22, mottle: 0.06 }),
    wallG: S({ map: T(panelD, PANEL_M), normalMap: T(panelN, PANEL_M), color: lin(0xb8c0c6), roughness: 0.6, metalness: 0.1 }, { grime: 0.25, mottle: 0.08 }),
    hull: S({ map: T(panelD, 3.6), normalMap: T(panelN, 3.6), color: lin(0xdfe3e6), roughness: 0.6, metalness: 0.1 }, { grime: 0, mottle: 0.12 }),
    roof: S({ map: T(panelD, 3.6), normalMap: T(panelN, 3.6), color: lin(0xa9aeb2), roughness: 0.6, metalness: 0.1 }, { grime: 0, mottle: 0.12 }),
    frame: PBR("worn", 2.0, { color: lin(0x8f989f), roughness: 0.45, metalness: 0.75 }, { grime: 0.1, mottle: 0.15 }),
    dark: PBR("worn", 2.0, { color: lin(0x5a6168), roughness: 0.5, metalness: 0.7 }, { grime: 0.15, mottle: 0.12 }),
    worn: PBR("worn", 2.0, { color: new THREE.Color(1.8, 2.15, 2.7), roughness: 0.62, metalness: 0.35 }, { grime: 0.35, mottle: 0.2 }),
    steel: S({ color: lin(0x9ea6ad), roughness: 0.32, metalness: 0.9 }, { grime: 0, mottle: 0.05 }),
    tread: PBR("tread", 1.2, { color: new THREE.Color(1.25, 1.3, 1.4), roughness: 0.42, metalness: 0.7 }, { grime: 0.1, mottle: 0.1 }),
    rubber: S({ map: T(deckD, 2.4), normalMap: T(deckN, 2.4), color: lin(0xf2f4f6), roughness: 0.62, metalness: 0.15 }, { grime: 0, mottle: 0.1 }),
    deckD: S({ map: T(deckD, 2.4), normalMap: T(deckN, 2.4), color: lin(0x7d868e), roughness: 0.5, metalness: 0.25 }, { grime: 0, mottle: 0.1 }),
    hfloor: PBR("hfloor", 4.0, { color: new THREE.Color(3.4, 3.5, 3.7), roughness: 0.72, metalness: 0.1 }, { grime: 0, mottle: 0.16 }),
    skid: PBR("skid", 3.0, { color: lin(0x6f7780), roughness: 0.75, metalness: 0.1 }, { grime: 0, mottle: 0.1 }),
    tile: PBR("tile", 2.0, { color: lin(0xf4f4f2), roughness: 0.3 }, { grime: 0.15, mottle: 0.04 }),
    corr: PBR("corr", 1.12, { color: lin(0xaab3ba), roughness: 0.45, metalness: 0.65 }, { grime: 0.12, mottle: 0.1 }),
    soil: PBR("soil", 1.5, { color: lin(0x8a6a4c), roughness: 1 }, { grime: 0, mottle: 0.2 }),
    cloth: PBR("cloth", 1.0, { color: lin(0x5f7d99), roughness: 0.95 }, { grime: 0, mottle: 0.05 }),
    clothW: PBR("cloth", 1.0, { color: lin(0xe9ecef), roughness: 0.95 }, { grime: 0, mottle: 0.05 }),
    orange: S({ color: lin(0xe8661c), roughness: 0.5, metalness: 0.2 }, { grime: 0.1, mottle: 0.05 }),
    yellow: S({ color: lin(0xe8b21e), roughness: 0.5, metalness: 0.2 }, { grime: 0.1, mottle: 0.05 }),
    blue: S({ color: lin(0x2f6fb4), roughness: 0.5, metalness: 0.2 }, { grime: 0.05, mottle: 0.05 }),
    stripe: S({ map: T(stripeT, 1.0), roughness: 0.55 }, { grime: 0.05, mottle: 0.03 }),
    grate: S({ map: T(grateA, 0.6), alphaMap: T(grateA, 0.6), alphaTest: 0.5, color: lin(0x8c949b), roughness: 0.4, metalness: 0.85, side: THREE.DoubleSide }, { grime: 0, mottle: 0.1 }),
    screen: S({ map: screenT, emissive: lin(0xffffff), emissiveMap: screenT, emissiveIntensity: 1.3, roughness: 0.2, color: lin(0x111111) }, { grime: 0, mottle: 0 }),
    light: S({ map: T(lightT, 0.6), emissive: lin(0xeaf4ff), emissiveMap: T(lightT, 0.6), emissiveIntensity: 3.2, color: lin(0xffffff), roughness: 0.4 }, { grime: 0, mottle: 0 }),
    ledB: S({ color: lin(0x111111), emissive: lin(0x3fb6ff), emissiveIntensity: 3.4 }, { grime: 0, mottle: 0 }),
    ledO: S({ color: lin(0x111111), emissive: lin(0xff7a2a), emissiveIntensity: 3.4 }, { grime: 0, mottle: 0 }),
    ledG: S({ color: lin(0x111111), emissive: lin(0x4cff8a), emissiveIntensity: 3 }, { grime: 0, mottle: 0 }),
    grow: S({ color: lin(0x111111), emissive: lin(0xff4fd0), emissiveIntensity: 3.4 }, { grime: 0, mottle: 0 }),
    pv: S({ map: T(pvT, 1.6), color: lin(0xffffff), roughness: 0.38, metalness: 0.5, envMapIntensity: 0.25, side: THREE.DoubleSide }, { grime: 0, mottle: 0.05 }),
    gold: S({ color: lin(0xc9a34f), roughness: 0.35, metalness: 0.9, side: THREE.DoubleSide }, { grime: 0, mottle: 0.2 }),
    radiator: S({ color: lin(0xf1f3f4), roughness: 0.5, metalness: 0.1, side: THREE.DoubleSide }, { grime: 0, mottle: 0.05 }),
    tiles: S({ map: T(tileD, 0.5), roughness: 0.85 }, { grime: 0, mottle: 0.1, back: 0.6 }),
    glassD: S({ color: lin(0x081016), roughness: 0.06, metalness: 0.9, envMapIntensity: 2 }, { grime: 0, mottle: 0 }),
    podO: PBR("corr", 1.12, { color: lin(0xd0652a), roughness: 0.5, metalness: 0.45 }, { grime: 0.15, mottle: 0.12 }),
    podB: PBR("corr", 1.12, { color: lin(0x3c6ea6), roughness: 0.5, metalness: 0.45 }, { grime: 0.15, mottle: 0.12 }),
    podW: PBR("corr", 1.12, { color: lin(0xe4e7ea), roughness: 0.5, metalness: 0.4 }, { grime: 0.15, mottle: 0.1 }),
    suit: S({ color: lin(0xeef0f1), roughness: 0.85 }, { grime: 0.1, mottle: 0.12 }),
  };
  const glassM = new THREE.MeshPhysicalMaterial({ color: lin(0xcfe3f0), roughness: 0.05, metalness: 0, transmission: 0, transparent: true, opacity: 0.06, envMapIntensity: 0.45, depthWrite: false, side: THREE.DoubleSide });
  glassM.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace("#include <opaque_fragment>", "#include <opaque_fragment>\n" + CLAMP); };
  glassM.customProgramCacheKey = () => "eo-glass";

  // ---- ayudas de geometría: todo se arma en coordenadas del diseño y se junta por material ----
  const ACC = {};
  const add = (key, g, uvm = false) => { g.userData.uvm = uvm; (ACC[key] || (ACC[key] = [])).push(g); return g; };
  const lo = Math.min, hi = Math.max;
  function box(key, x0, y0, z0, x1, y1, z1) {
    const w = Math.abs(x1 - x0), h = Math.abs(y1 - y0), d = Math.abs(z1 - z0);
    if (w < 1e-3 || h < 1e-3 || d < 1e-3) return null;
    const g = new THREE.BoxGeometry(w, h, d); g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2); return add(key, g);
  }
  function rbox(key, cx, cy, cz, w, h, d, ry, rx = 0, rz = 0) {
    const g = new THREE.BoxGeometry(w, h, d); if (rz) g.rotateZ(rz); if (rx) g.rotateX(rx); if (ry) g.rotateY(ry); g.translate(cx, cy, cz); return add(key, g);
  }
  // coordenadas de textura en metros según hacia dónde mira cada cara (sin letras al revés)
  function worldUV(g) {
    const P = g.attributes.position, N = g.attributes.normal, uv = new Float32Array(P.count * 2);
    for (let i = 0; i < P.count; i++) {
      const ax = Math.abs(N.getX(i)), ay = Math.abs(N.getY(i)), az = Math.abs(N.getZ(i)), x = P.getX(i), y = P.getY(i), z = P.getZ(i);
      if (ay >= ax && ay >= az) { uv[i * 2] = x; uv[i * 2 + 1] = z; } else if (ax >= az) { uv[i * 2] = N.getX(i) > 0 ? -z : z; uv[i * 2 + 1] = y; } else { uv[i * 2] = N.getZ(i) > 0 ? x : -x; uv[i * 2 + 1] = y; }
    }
    g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  }
  function cyl(key, rt, rb, h, x, y, z, seg = 16, open = false) {
    const g = new THREE.CylinderGeometry(rt, rb, h, seg, 1, open), uv = g.attributes.uv, P = g.attributes.position, N = g.attributes.normal;
    for (let i = 0; i < uv.count; i++) { if (Math.abs(N.getY(i)) > 0.5) uv.setXY(i, P.getX(i), P.getZ(i)); else uv.setXY(i, uv.getX(i) * TAU * (rt + rb) / 2, uv.getY(i) * h); }
    g.translate(x, y + h / 2, z); return add(key, g, true);
  }
  function rod(key, a, b, r, seg = 10) {
    const va = new THREE.Vector3(...a), vb = new THREE.Vector3(...b), len = va.distanceTo(vb);
    const g = new THREE.CylinderGeometry(r, r, len, seg, 1, true); g.translate(0, len / 2, 0);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), vb.clone().sub(va).normalize())); g.translate(...a);
    return add(key, g, true);
  }
  function wallX(key, x0, x1, z0, z1, y0, y1, holes = []) {
    const xs = [x0, x1]; for (const h of holes) xs.push(clamp(h[0], x0, x1), clamp(h[1], x0, x1));
    const ux = [...new Set(xs)].sort((a, b) => a - b);
    for (let i = 0; i < ux.length - 1; i++) {
      const a = ux[i], b = ux[i + 1], m = (a + b) / 2, hs = holes.filter((h) => m > h[0] && m < h[1]).sort((p, q) => p[2] - q[2]);
      let y = y0; for (const h of hs) { box(key, a, y, z0, b, h[2], z1); y = h[3]; } box(key, a, y, z0, b, y1, z1);
    }
  }
  function wallZ(key, z0, z1, x0, x1, y0, y1, holes = []) {
    const zs = [z0, z1]; for (const h of holes) zs.push(clamp(h[0], z0, z1), clamp(h[1], z0, z1));
    const uz = [...new Set(zs)].sort((a, b) => a - b);
    for (let i = 0; i < uz.length - 1; i++) {
      const a = uz[i], b = uz[i + 1], m = (a + b) / 2, hs = holes.filter((h) => m > h[0] && m < h[1]).sort((p, q) => p[2] - q[2]);
      let y = y0; for (const h of hs) { box(key, x0, y, a, x1, h[2], b); y = h[3]; } box(key, x0, y, a, x1, y1, b);
    }
  }
  function slab(key, x0, z0, x1, z1, y0, y1, holes = []) {
    const X0 = lo(x0, x1), X1 = hi(x0, x1), Z0 = lo(z0, z1), Z1 = hi(z0, z1), xs = [X0, X1], zs = [Z0, Z1];
    for (const [a, b, c, d] of holes) { xs.push(clamp(lo(a, c), X0, X1), clamp(hi(a, c), X0, X1)); zs.push(clamp(lo(b, d), Z0, Z1), clamp(hi(b, d), Z0, Z1)); }
    const ux = [...new Set(xs)].sort((a, b) => a - b), uz = [...new Set(zs)].sort((a, b) => a - b);
    for (let i = 0; i < ux.length - 1; i++) {
      let st = null;
      for (let j = 0; j <= uz.length - 1; j++) {
        const cx = (ux[i] + ux[i + 1]) / 2, cz = j < uz.length - 1 ? (uz[j] + uz[j + 1]) / 2 : null;
        const inH = cz == null || holes.some(([a, b, c, d]) => cx > lo(a, c) && cx < hi(a, c) && cz > lo(b, d) && cz < hi(b, d));
        if (!inH && st == null) st = uz[j];
        if (inH && st != null) { box(key, ux[i], y0, st, ux[i + 1], y1, uz[j]); st = null; }
      }
    }
  }
  // baranda de acero a lo largo de una línea (postes cada ~1,6 m)
  function rail(x0, z0, x1, z1, y, h = 1.05) {
    const len = Math.hypot(x1 - x0, z1 - z0); if (len < 0.2) return;
    const n = Math.max(1, Math.round(len / 1.6));
    for (let i = 0; i <= n; i++) { const t = i / n, x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t; box("steel", x - 0.03, y, z - 0.03, x + 0.03, y + h, z + 0.03); }
    rod("steel", [x0, y + h, z0], [x1, y + h, z1], 0.03, 8); rod("steel", [x0, y + h * 0.5, z0], [x1, y + h * 0.5, z1], 0.02, 6);
    rod("yellow", [x0, y + 0.08, z0], [x1, y + 0.08, z1], 0.012, 4);
  }
  // pasarela de rejilla con vigas en los bordes
  function catwalk(x0, z0, x1, z1, y = 5) {
    const X0 = lo(x0, x1), X1 = hi(x0, x1), Z0 = lo(z0, z1), Z1 = hi(z0, z1);
    box("grate", X0, y - 0.1, Z0, X1, y, Z1);
    box("dark", X0, y - 0.35, Z0, X1, y - 0.1, Z0 + 0.15); box("dark", X0, y - 0.35, Z1 - 0.15, X1, y - 0.1, Z1);
    box("dark", X0, y - 0.35, Z0, X0 + 0.15, y - 0.1, Z1); box("dark", X1 - 0.15, y - 0.35, Z0, X1, y - 0.1, Z1);
    const L = X1 - X0 > Z1 - Z0; for (let t = 1.5; t < (L ? X1 - X0 : Z1 - Z0); t += 1.5) L ? box("dark", X0 + t - 0.05, y - 0.3, Z0, X0 + t + 0.05, y - 0.1, Z1) : box("dark", X0, y - 0.3, Z0 + t - 0.05, X1, y - 0.1, Z0 + t + 0.05);
  }
  // escalones (macizos hasta abajo) con borde de seguridad y barandas
  function stairs([x0, z0, x1, z1, ya, yb, ax, sg], key = "tread") {
    const n = Math.round((yb - ya) / STEP), len = ax === "x" ? x1 - x0 : z1 - z0, d = len / n;
    for (let i = 0; i < n; i++) {
      const top = ya + (i + 1) * STEP, k = sg > 0 ? i : n - 1 - i;
      if (ax === "x") { box(key, x0 + k * d, ya, z0, x0 + (k + 1) * d, top, z1); const e = sg > 0 ? x0 + k * d : x0 + (k + 1) * d - 0.06; box("yellow", e, top - 0.01, z0, e + 0.06, top + 0.005, z1); }
      else { box(key, x0, ya, z0 + k * d, x1, top, z0 + (k + 1) * d); const e = sg > 0 ? z0 + k * d : z0 + (k + 1) * d - 0.06; box("yellow", x0, top - 0.01, e, x1, top + 0.005, e + 0.06); }
    }
    const r = (a, b, c, d2) => { rod("steel", a, b, 0.025, 8); rod("steel", c, d2, 0.025, 8); };
    if (ax === "x") { const yA = sg > 0 ? ya : yb, yB = sg > 0 ? yb : ya; r([x0, yA + 1, z0 + 0.05], [x1, yB + 1, z0 + 0.05], [x0, yA + 1, z1 - 0.05], [x1, yB + 1, z1 - 0.05]); }
    else { const yA = sg > 0 ? ya : yb, yB = sg > 0 ? yb : ya; r([x0 + 0.05, yA + 1, z0], [x0 + 0.05, yB + 1, z1], [x1 - 0.05, yA + 1, z0], [x1 - 0.05, yB + 1, z1]); }
  }
  // forma plana extruida hacia arriba
  function flat(key, shape, y0, y1) {
    const g = new THREE.ExtrudeGeometry(shape, { depth: y1 - y0, bevelEnabled: false, curveSegments: 32 });
    g.rotateX(PI / 2); g.translate(0, y1, 0); return add(key, g);
  }
  const octPts = (h, c) => [[-h, c - h], [-(c - h), h], [c - h, h], [h, c - h], [h, -(c - h)], [c - h, -h], [-(c - h), -h], [-h, -(c - h)]].map(([x, z]) => new THREE.Vector2(x, -z));
  const SIGNS = [], PANES = [];
  // puerta: marco con franjas y luz verde arriba
  function door(ax, c, a0, a1, y0, h, t = 0.6) {
    const m = (a0 + a1) / 2;
    if (ax === "x") {
      box("frame", a0 - 0.3, y0, c - t / 2 - 0.08, a0, y0 + h + 0.3, c + t / 2 + 0.08); box("frame", a1, y0, c - t / 2 - 0.08, a1 + 0.3, y0 + h + 0.3, c + t / 2 + 0.08);
      box("frame", a0 - 0.3, y0 + h, c - t / 2 - 0.08, a1 + 0.3, y0 + h + 0.3, c + t / 2 + 0.08);
      box("stripe", a0 - 0.32, y0 + h + 0.05, c - t / 2 - 0.1, a1 + 0.32, y0 + h + 0.25, c - t / 2 - 0.08); box("stripe", a0 - 0.32, y0 + h + 0.05, c + t / 2 + 0.08, a1 + 0.32, y0 + h + 0.25, c + t / 2 + 0.1);
      box("ledG", m - 0.25, y0 + h + 0.3, c - t / 2 - 0.1, m + 0.25, y0 + h + 0.38, c + t / 2 + 0.1);
      box("stripe", a0, y0, c - t / 2, a1, y0 + 0.02, c + t / 2);
    } else {
      box("frame", c - t / 2 - 0.08, y0, a0 - 0.3, c + t / 2 + 0.08, y0 + h + 0.3, a0); box("frame", c - t / 2 - 0.08, y0, a1, c + t / 2 + 0.08, y0 + h + 0.3, a1 + 0.3);
      box("frame", c - t / 2 - 0.08, y0 + h, a0 - 0.3, c + t / 2 + 0.08, y0 + h + 0.3, a1 + 0.3);
      box("stripe", c - t / 2 - 0.1, y0 + h + 0.05, a0 - 0.32, c - t / 2 - 0.08, y0 + h + 0.25, a1 + 0.32); box("stripe", c + t / 2 + 0.08, y0 + h + 0.05, a0 - 0.32, c + t / 2 + 0.1, y0 + h + 0.25, a1 + 0.32);
      box("ledG", c - t / 2 - 0.1, y0 + h + 0.3, m - 0.25, c + t / 2 + 0.1, y0 + h + 0.38, m + 0.25);
      box("stripe", c - t / 2, y0, a0, c + t / 2, y0 + 0.02, a1);
    }
  }
  function windowX(z, x0, x1, y0, y1, nx = 1, ny = 1, t = 0.6) {
    for (let i = 0; i <= nx; i++) { const x = x0 + (x1 - x0) * i / nx; box("frame", x - 0.12, y0, z - t / 2 - 0.05, x + 0.12, y1, z + t / 2 + 0.05); }
    for (let j = 0; j <= ny; j++) { const y = y0 + (y1 - y0) * j / ny; box("frame", x0, y - 0.12, z - t / 2 - 0.05, x1, y + 0.12, z + t / 2 + 0.05); }
    PANES.push(["x", z, x0, x1, y0, y1]);
  }
  function windowZ(x, z0, z1, y0, y1, nz = 1, ny = 1, t = 0.6) {
    for (let i = 0; i <= nz; i++) { const z = z0 + (z1 - z0) * i / nz; box("frame", x - t / 2 - 0.05, y0, z - 0.12, x + t / 2 + 0.05, y1, z + 0.12); }
    for (let j = 0; j <= ny; j++) { const y = y0 + (y1 - y0) * j / ny; box("frame", x - t / 2 - 0.05, y - 0.12, z0, x + t / 2 + 0.05, y + 0.12, z1); }
    PANES.push(["z", x, z0, z1, y0, y1]);
  }
  // nervaduras de pasillo cada `step` m (marco en U) y chaflanes con luz
  function corridorX(x0, x1, zc, hw, y0, h, step = 3) {
    for (let x = x0 + step / 2; x < x1; x += step) {
      box("frame", x - 0.15, y0, zc - hw, x + 0.15, y0 + h, zc - hw + 0.18); box("frame", x - 0.15, y0, zc + hw - 0.18, x + 0.15, y0 + h, zc + hw);
      box("frame", x - 0.15, y0 + h - 0.18, zc - hw, x + 0.15, y0 + h, zc + hw);
    }
    for (const s of [-1, 1]) {
      rbox("wallG", (x0 + x1) / 2, y0 + h - 0.42, zc + s * (hw - 0.42), x1 - x0, 0.06, 1.15, 0, s * PI / 4);
      rbox("light", (x0 + x1) / 2, y0 + h - 0.45, zc + s * (hw - 0.45), x1 - x0 - 0.4, 0.07, 0.22, 0, s * PI / 4);
      box("ledB", x0 + 0.2, y0 + 0.02, zc + s * (hw - 0.06) - 0.03, x1 - 0.2, y0 + 0.07, zc + s * (hw - 0.06) + 0.03);
      rod("steel", [x0 + 0.3, y0 + 1.0, zc + s * (hw - 0.12)], [x1 - 0.3, y0 + 1.0, zc + s * (hw - 0.12)], 0.035, 8);
    }
    box("dark", x0 + 0.2, y0 + h - 0.3, zc - hw + 0.95, x1 - 0.2, y0 + h - 0.2, zc - hw + 1.35);
    for (let k = 0; k < 3; k++) rod(["orange", "blue", "dark"][k], [x0 + 0.2, y0 + h - 0.36, zc - hw + 1.0 + k * 0.12], [x1 - 0.2, y0 + h - 0.36, zc - hw + 1.0 + k * 0.12], 0.04, 6);
  }
  function corridorZ(z0, z1, xc, hw, y0, h, step = 3) {
    for (let z = z0 + step / 2; z < z1; z += step) {
      box("frame", xc - hw, y0, z - 0.15, xc - hw + 0.18, y0 + h, z + 0.15); box("frame", xc + hw - 0.18, y0, z - 0.15, xc + hw, y0 + h, z + 0.15);
      box("frame", xc - hw, y0 + h - 0.18, z - 0.15, xc + hw, y0 + h, z + 0.15);
    }
    for (const s of [-1, 1]) {
      rbox("wallG", xc + s * (hw - 0.42), y0 + h - 0.42, (z0 + z1) / 2, 1.15, 0.06, z1 - z0, 0, 0, -s * PI / 4);
      rbox("light", xc + s * (hw - 0.45), y0 + h - 0.45, (z0 + z1) / 2, 0.22, 0.07, z1 - z0 - 0.4, 0, 0, -s * PI / 4);
      box("ledB", xc + s * (hw - 0.06) - 0.03, y0 + 0.02, z0 + 0.2, xc + s * (hw - 0.06) + 0.03, y0 + 0.07, z1 - 0.2);
      rod("steel", [xc + s * (hw - 0.12), y0 + 1.0, z0 + 0.3], [xc + s * (hw - 0.12), y0 + 1.0, z1 - 0.3], 0.035, 8);
    }
    box("dark", xc - hw + 0.95, y0 + h - 0.3, z0 + 0.2, xc - hw + 1.35, y0 + h - 0.2, z1 - 0.2);
    for (let k = 0; k < 3; k++) rod(["orange", "blue", "dark"][k], [xc - hw + 1.0 + k * 0.12, y0 + h - 0.36, z0 + 0.2], [xc - hw + 1.0 + k * 0.12, y0 + h - 0.36, z1 - 0.2], 0.04, 6);
  }
  const ceilLight = (x, y, z, w, d) => { box("frame", x - w / 2 - 0.08, y - 0.08, z - d / 2 - 0.08, x + w / 2 + 0.08, y, z + d / 2 + 0.08); box("light", x - w / 2, y - 0.12, z - d / 2, x + w / 2, y - 0.07, z + d / 2); };
  // muebles: modelos repetidos (instancias), cajas en coordenadas propias, pantallas del atlas
  const PROPS = {}, ANIM = [];
  const P4 = (x, y, z, ry = 0, s = 1, sy = s) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)), new THREE.Vector3(s, sy, s));
  const prop = (k, x, y, z, ry = 0, s = 1, sy = s) => (PROPS[k] || (PROPS[k] = [])).push(P4(x, y, z, ry, s, sy));
  function lb(key, cx, cz, ry, x0, y0, z0, x1, y1, z1) { const g = new THREE.BoxGeometry(Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0)); g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2); g.rotateY(ry); g.translate(cx, 0, cz); return add(key, g); }
  function screen(cx, cz, ry, lx, ly, lz, w, h, cell, tilt = 0) {
    const g = new THREE.PlaneGeometry(w, h), uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, ((cell % 4) + uv.getX(i)) / 4, 1 - ((cell >> 2) + 1 - uv.getY(i)) / 2);
    if (tilt) g.rotateX(-tilt); g.translate(lx, ly, lz); g.rotateY(ry); g.translate(cx, 0, cz); return add("screen", g, true);
  }
  function czl(key, r0, r1, len, x, y, zc, seg = 24, open = false) { const g = new THREE.CylinderGeometry(r0, r1, len, seg, 1, open); g.rotateX(PI / 2); g.translate(x, y, zc); return add(key, g, true); }
  const M2 = (f) => { for (const s of [-1, 1]) f(s); };

  // ---- piezas con forma propia (las que en la propuesta usaban geometría de three directamente) ----
  const H = {
    box, rbox, cyl, rod, wallX, wallZ, slab, rail, catwalk, stairs, door, windowX, windowZ, corridorX, corridorZ, ceilLight, prop, lb, screen, czl,
    sign: (text, sub, x, y, z, ry, w = 2.4) => SIGNS.push({ text, sub, x, y, z, ry, w }),
    lamp: (x, y, z, r, col, k = 1) => { if (LAMPS.length < NL_MAX) LAMPS.push({ p: [x, y, z], r, c: lin(col).multiplyScalar(k) }); },
    pane: (...p) => PANES.push(p),
    oct: (key, h, c, y0, y1) => flat(key, new THREE.Shape(octPts(h, c)), y0, y1),
    octRing: (key, H0, C0, h, c, y0, y1) => { const sh = new THREE.Shape(octPts(H0, C0)); sh.holes.push(new THREE.Path(octPts(h, c).reverse())); flat(key, sh, y0, y1); },
    octRoof: (key, H0, C0, r, y0, y1) => { const sh = new THREE.Shape(octPts(H0, C0)); sh.holes.push(new THREE.Path().absarc(0, 0, r, 0, TAU, true)); flat(key, sh, y0, y1); },
    ring: (key, r0, r1, seg, x, y, z, up = true) => { const g = new THREE.RingGeometry(r0, r1, seg, 1); g.rotateX(up ? -PI / 2 : PI / 2); g.translate(x, y, z); add(key, g); },
    torus: (key, R, r, rs, ts, x, y, z, rot) => { const g = new THREE.TorusGeometry(R, r, rs, ts); if (rot === "x") g.rotateX(PI / 2); else if (rot === "y") g.rotateY(PI / 2); g.translate(x, y, z); add(key, g, true); },
    sphere: (key, r, x, y, z, ws, hs, p0, pl, t0, tl, ry = 0) => { const g = new THREE.SphereGeometry(r, ws, hs, p0, pl, t0, tl); if (ry) g.rotateY(ry); g.translate(x, y, z); add(key, g, true); },
    desk: (cx, cz, ry, w, y) => { const g = new THREE.BoxGeometry(w, 0.06, 0.62); g.rotateX(0.5); g.translate(0, y + 1.05, -0.12); g.rotateY(ry); g.translate(cx, 0, cz); add("dark", g); },
    navScreen: (x, y, z) => { const g = new THREE.PlaneGeometry(3.1, 1.5), uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 4, 1 - (1 - uv.getY(i)) / 2); g.rotateX(-PI / 2); g.translate(x, y, z); add("screen", g, true); },
    // anillo de rejilla alrededor del reactor y de la torre de cultivos, con baranda y columnas
    ringWalk: (cx, s) => {
      const rg = new THREE.RingGeometry(ENG.ringIn, ENG.ringOut, 48); rg.rotateX(-PI / 2); rg.translate(cx, 5, 0); add("grate", rg);
      for (const r of [ENG.ringIn, ENG.ringOut]) cyl("dark", r, r, 0.3, cx, 4.7, 0, 48, true);
      for (const r of [ENG.ringIn, ENG.ringOut]) { const n = 48; for (let i = 0; i < n; i++) { const a0 = i / n * TAU, a1 = (i + 1) / n * TAU; if (r === ENG.ringOut && -s * Math.cos((a0 + a1) / 2) > 0.955) continue; rod("steel", [cx + Math.cos(a0) * r, 6.05, Math.sin(a0) * r], [cx + Math.cos(a1) * r, 6.05, Math.sin(a1) * r], 0.03, 6); if (i % 4 === 0) box("steel", cx + Math.cos(a0) * r - 0.03, 5, Math.sin(a0) * r - 0.03, cx + Math.cos(a0) * r + 0.03, 6.05, Math.sin(a0) * r + 0.03); } }
      for (let i = 0; i < 6; i++) { const a = i / 6 * TAU + 0.3; box("frame", cx + Math.cos(a) * (ENG.ringOut - 0.4) - 0.12, 0.8, Math.sin(a) * (ENG.ringOut - 0.4) - 0.12, cx + Math.cos(a) * (ENG.ringOut - 0.4) + 0.12, 4.6, Math.sin(a) * (ENG.ringOut - 0.4) + 0.12); }
    },
    // cúpula: casquete de vidrio de 9 m de radio y 5 m de alto, con nervios
    dome: () => {
      const domeR = 10.6, domeY = ATR.h + 0.6 + ATR.dome - domeR, domeA = Math.acos((domeR - ATR.dome) / domeR);
      const d = new THREE.Mesh(new THREE.SphereGeometry(domeR, 48, 16, 0, TAU, 0, domeA), glassM); d.position.y = domeY; d.renderOrder = 1; world.add(d);
      for (let i = 0; i < 12; i++) { const a = i / 12 * TAU; let prev = null; for (let k = 0; k <= 10; k++) { const f = k / 10 * domeA, p = [Math.sin(f) * Math.cos(a) * domeR, domeY + Math.cos(f) * domeR, Math.sin(f) * Math.sin(a) * domeR]; if (prev) rod("frame", prev, p, 0.1, 6); prev = p; } }
      { const g = new THREE.TorusGeometry(ATR.dome * 1.8, 0.28, 10, 64); g.rotateX(PI / 2); g.translate(0, ATR.h + 0.6, 0); add("frame", g, true); }
      for (const r of [0.55, 0.8]) { const g = new THREE.TorusGeometry(Math.sin(domeA * r) * domeR, 0.07, 6, 56); g.rotateX(PI / 2); g.translate(0, domeY + Math.cos(domeA * r) * domeR, 0); add("frame", g, true); }
    },
    // campo de fuerza de la bahía del hangar
    field: () => {
      const fieldMat = new THREE.ShaderMaterial({
        uniforms: { uT: { value: 0 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
        vertexShader: "varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
        fragmentShader: `uniform float uT; varying vec2 vP;
          float hex(vec2 p){ p.x *= 1.1547; p.y += mod(floor(p.x), 2.0) * 0.5; p = abs(fract(p) - 0.5); return abs(max(p.x * 1.5 + p.y, p.y * 2.0) - 1.0); }
          void main(){ vec2 p = vP * 0.55; float h = smoothstep(0.1, 0.0, hex(p)); float scan = smoothstep(0.0, 1.0, sin(vP.y * 0.9 - uT * 2.0) * 0.5 + 0.5);
            float edge = smoothstep(2.2, 0.0, min(min(vP.x + 22.0, 22.0 - vP.x), min(vP.y + 8.25, 8.25 - vP.y)));
            vec3 c = vec3(0.25, 0.7, 1.0) * (0.05 + h * (0.16 + 0.22 * scan) + edge * 0.5); gl_FragColor = vec4(c, 1.0); }`,
      });
      const f = new THREE.Mesh(new THREE.PlaneGeometry(44, 16.5), fieldMat); f.position.set(0, 0.5 + 8.25, HGR.z1 + 0.3); f.renderOrder = 2; world.add(f);
      ANIM.push((t) => (fieldMat.uniforms.uT.value = t));
    },
    // reactor: tubo de vidrio con la columna de plasma
    reactorCore: (cx) => {
      const glass = new THREE.Mesh(new THREE.CylinderGeometry(2.0, 2.0, 9.4, 40, 1, true), glassM); glass.position.set(cx, 2.0 + 4.7, 0); world.add(glass);
      const plasmaMat = new THREE.ShaderMaterial({
        uniforms: { uT: { value: 0 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        vertexShader: "varying vec3 vP; varying vec3 vN; varying vec3 vV; void main(){ vP = position; vec4 w = modelMatrix * vec4(position, 1.0); vN = normalize(mat3(modelMatrix) * normal); vV = normalize(cameraPosition - w.xyz); gl_Position = projectionMatrix * viewMatrix * w; }",
        fragmentShader: `uniform float uT; varying vec3 vP; varying vec3 vN; varying vec3 vV;
          void main(){ float a = atan(vP.z, vP.x); float b = sin(vP.y * 2.3 - uT * 3.1 + sin(a * 3.0 + uT) * 0.8) * 0.5 + 0.5; float c = sin(vP.y * 7.1 + uT * 5.3 + a * 2.0) * 0.5 + 0.5;
            float f = pow(abs(dot(vN, vV)), 1.4); vec3 col = mix(vec3(0.15, 0.55, 1.0), vec3(0.75, 0.95, 1.0), b * c) * (0.6 + 1.6 * f) * (0.75 + 0.5 * b);
            gl_FragColor = vec4(col * 1.6, 1.0); }`,
      });
      const plasma = new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.25, 9.4, 40, 24, true), plasmaMat); plasma.position.set(cx, 6.7, 0); world.add(plasma);
      ANIM.push((t) => (plasmaMat.uniforms.uT.value = t));
    },
    // lanzadera: casco alargado de sección casi rectangular, alas, motores, deriva y tren (lo de adentro va en las piezas)
    shuttle: () => {
      // secciones: z, medio ancho, y de abajo, y de arriba (la nariz mira al sur, a la bahía)
      const KEY = [[38.0, 3.0, 0.9, 5.2], [41, 3.05, 0.88, 5.3], [46, 3.05, 0.88, 5.3], [50, 2.95, 0.92, 5.15], [53, 2.55, 1.02, 4.7], [55.5, 2.0, 1.2, 4.05], [57.4, 1.35, 1.5, 3.35], [58.6, 0.7, 1.85, 2.8], [59.2, 0.12, 2.2, 2.4]];
      const cr = (p0, p1, p2, p3, t) => 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);
      const K = (k) => KEY[clamp(k, 0, KEY.length - 1)];
      const at = (s) => { const i = Math.min(KEY.length - 2, Math.floor(s)), t = s - i; return [0, 1, 2, 3].map((c) => cr(K(i - 1)[c], K(i)[c], K(i + 1)[c], K(i + 2)[c], t)); };
      const sOf = (z) => { let i = 0; while (i < KEY.length - 2 && KEY[i + 1][0] < z) i++; return i + clamp((z - KEY[i][0]) / (KEY[i + 1][0] - KEY[i][0]), 0, 1); };
      const E = 2 / 2.6;
      const ring = (k, th, inset = 0, off = 0) => { const [z, hw, yb, yt] = k, c = Math.cos(th), s = Math.sin(th); return [Math.sign(c) * Math.pow(Math.abs(c), E) * (hw - inset + off), (yb + yt) / 2 + Math.sign(s) * Math.pow(Math.abs(s), E) * ((yt - yb) / 2 - inset + off), z]; };
      function loft(key, s0, s1, th0, th1, nTh, inset = 0, off = 0, flip = false) {
        const NS = Math.max(2, Math.ceil((s1 - s0) * 8)), pos = [], uv = [], idx = [];
        for (let i = 0; i <= NS; i++) { const k = at(s0 + (s1 - s0) * i / NS); for (let j = 0; j <= nTh; j++) { const th = th0 + (th1 - th0) * j / nTh, p = ring(k, th, inset, off); pos.push(p[0], p[1], p[2]); uv.push(th * 3, p[2]); } }
        for (let i = 0; i < NS; i++) for (let j = 0; j < nTh; j++) { const a = i * (nTh + 1) + j, b = a + nTh + 1; flip ? idx.push(a, b, a + 1, a + 1, b, b + 1) : idx.push(a, a + 1, b, a + 1, b + 1, b); }
        const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
        return add(key, g, true);
      }
      const sEnd = KEY.length - 1, sBulk = sOf(52);
      loft("hull", 0, sEnd, 0, TAU, 56);
      loft("tiles", 0, sEnd, -PI / 2 - 0.95, -PI / 2 + 0.95, 20, 0, 0.012);
      loft("glassD", sOf(53.3), sOf(57.7), PI / 2 - 0.9, PI / 2 + 0.9, 18, 0, 0.02);
      for (const a of [0.3, PI - 0.3]) loft("glassD", sOf(52.4), sOf(54.2), a - 0.2, a + 0.2, 4, 0, 0.02);
      loft("orange", 0.25, sOf(55), -0.14, 0.04, 2, 0, 0.015); loft("orange", 0.25, sOf(55), PI - 0.04, PI + 0.14, 2, 0, 0.015);
      loft("wall", 0, sBulk, 0, TAU, 48, 0.15, 0, true);
      { const g = new THREE.SphereGeometry(0.22, 12, 8); g.translate(0, 2.3, 59.1); add("hull", g); }
      // canto de la puerta de atrás y mamparo de la cabina
      { const pos = [], idx = [], n = 48; for (let j = 0; j <= n; j++) { const th = j / n * TAU, a = ring(KEY[0], th), b = ring(KEY[0], th, 0.15); pos.push(...a, ...b); }
        for (let j = 0; j < n; j++) { const a = j * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
        const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); add("frame", g); }
      { const k = at(sBulk), sh = new THREE.Shape(); for (let j = 0; j <= 40; j++) { const p = ring(k, j / 40 * TAU, 0.15); j ? sh.lineTo(p[0], p[1]) : sh.moveTo(p[0], p[1]); }
        const g = new THREE.ShapeGeometry(sh); g.rotateY(PI); g.translate(0, 0, 52); add("wallG", g); }
      box("dark", -0.55, 1.6, 51.9, 0.55, 3.6, 51.97); box("frame", -0.65, 3.6, 51.88, 0.65, 3.7, 51.98); box("ledG", -0.15, 3.75, 51.9, 0.15, 3.8, 51.98);
      // piso, rampa, asientos plegables y luz
      box("tread", -2.4, 1.3, 38, 2.4, 1.6, 51.9);
      { const len = Math.hypot(4, 1.6), g = new THREE.BoxGeometry(4.4, 0.18, len); g.rotateX(-Math.atan2(1.6, 4)); g.translate(0, 0.8 - 0.09, 36); add("tread", g);
        for (const x of [-2.25, 2.25]) { rod("frame", [x, 1.6, 38.0], [x, 0.02, 34.0], 0.08, 8); rod("steel", [x * 1.02, 3.2, 38.3], [x * 1.02, 0.9, 35.4], 0.06, 8); }
        for (let k = 0; k < 8; k++) { const z = 34.3 + k * 0.48; box("dark", -2.1, 0.02 + (z - 34) * 0.4 - 0.02, z, 2.1, 0.02 + (z - 34) * 0.4 + 0.03, z + 0.06); } }
      box("stripe", -2.2, 0.0, 33.75, 2.2, 0.02, 34.0);
      M2((s) => { for (let z = 39.5; z < 51; z += 1.25) { box("orange", s * 2.05, 1.95, z - 0.25, s * 2.5, 2.05, z + 0.25); box("orange", s * 2.48, 2.05, z - 0.25, s * 2.56, 2.75, z + 0.25); box("dark", s * 2.5, 2.8, z - 0.05, s * 2.58, 3.4, z + 0.05); }
        rod("steel", [s * 2.45, 3.6, 39], [s * 2.45, 3.6, 51.5], 0.03, 6); });
      box("light", -0.3, 4.98, 39, 0.3, 5.03, 51.5);
      // alas, aletas de punta, motores y tren
      M2((s) => {
        const sh = new THREE.Shape([new THREE.Vector2(s * 2.6, 39), new THREE.Vector2(s * 9.6, 40.6), new THREE.Vector2(s * 9.6, 43.2), new THREE.Vector2(s * 2.6, 52)]); flat("hull", sh, 1.55, 1.85);
        const fin = new THREE.Shape([new THREE.Vector2(40.6, 1.8), new THREE.Vector2(43.2, 1.8), new THREE.Vector2(42.5, 3.4), new THREE.Vector2(41.4, 3.4)]);
        const g = new THREE.ExtrudeGeometry(fin, { depth: 0.18, bevelEnabled: false }); g.rotateY(-PI / 2); g.translate(s * 9.6 + 0.09, 0, 0); add("hull", g);
        box(s < 0 ? "ledO" : "ledG", s * 9.6 - 0.1, 1.6, 43.1, s * 9.6 + 0.1, 1.8, 43.35);
        const ex = s * 4.5;
        czl("hull", 1.0, 1.1, 6.4, ex, 2.6, 41.6, 28); czl("dark", 1.12, 0.95, 0.9, ex, 2.6, 38.0, 28, true); czl("frame", 1.05, 1.05, 0.25, ex, 2.6, 44.9, 28, true);
        { const c = new THREE.CircleGeometry(0.85, 24); c.rotateY(PI); c.translate(ex, 2.6, 38.1); add("ledB", c); }
        { const c = new THREE.CircleGeometry(0.95, 24); c.translate(ex, 2.6, 44.7); add("dark", c); }
        box("hull", s * 3.0, 2.2, 39.8, s * 3.5, 2.9, 43.6);
        { const x = s * 2.3, z = 44.5; rod("steel", [x, 0.25, z], [x, 1.0, z], 0.12, 10); box("dark", x - 0.35, 0, z - 0.5, x + 0.35, 0.25, z + 0.5); }
      });
      { const fin = new THREE.Shape([new THREE.Vector2(37.6, 4.9), new THREE.Vector2(43.6, 4.9), new THREE.Vector2(40.4, 8.7), new THREE.Vector2(38.3, 8.7)]);
        const g = new THREE.ExtrudeGeometry(fin, { depth: 0.34, bevelEnabled: false }); g.rotateY(-PI / 2); g.translate(0.17, 0, 0); add("hull", g);
        box("orange", -0.18, 7.9, 38.1, 0.18, 8.7, 40.9); }
      rod("steel", [0, 0.25, 55.2], [0, 1.3, 55.2], 0.12, 10); box("dark", -0.3, 0, 54.8, 0.3, 0.25, 55.6);
    },
    // casco de afuera: dos vigas con alas de paneles solares, radiadores, antena y puerto de atraque
    exterior: () => {
      const rotAbout = (g, x, y, z, a) => { g.translate(-x, -y, -z); g.rotateX(a); g.translate(x, y, z); };
      M2((s) => {
        const y = 9, h = 1.2, xa = 58.6, xb = 142;
        for (const [dy, dz] of [[-h, -h], [-h, h], [h, -h], [h, h]]) rod("frame", [s * xa, y + dy, dz], [s * xb, y + dy, dz], 0.1, 6);
        for (let x = xa; x < xb - 0.1; x += 2.4) {
          const X = s * x, X2 = s * Math.min(xb, x + 2.4);
          for (const [a, b] of [[[-h, -h], [h, -h]], [[-h, h], [h, h]], [[-h, -h], [-h, h]], [[h, -h], [h, h]]]) { rod("frame", [X, y + a[0], a[1]], [X, y + b[0], b[1]], 0.06, 5); rod("frame", [X, y + a[0], a[1]], [X2, y + b[0], b[1]], 0.05, 5); }
        }
        for (const cx of [76, 92, 108, 124]) {
          box("dark", s * cx - 0.5, y - 1.6, -1.6, s * cx + 0.5, y + 1.6, 1.6);
          for (const zs of [-1, 1]) {
            const tilt = 0.55, L = 26, c = 3 + L / 2;
            const g = new THREE.BoxGeometry(12, 0.06, L); g.translate(s * cx, y, zs * c); rotAbout(g, s * cx, y, 0, tilt); add("pv", g);
            const r = new THREE.BoxGeometry(0.25, 0.25, L + 3); r.translate(s * cx, y, zs * (L + 3) / 2); rotAbout(r, s * cx, y, 0, tilt); add("gold", r);
          }
        }
        for (const cx of [64, 68]) { const g = new THREE.BoxGeometry(3.2, 9, 0.08); g.translate(s * cx, y - 6.5, 0); add("radiator", g); }
      });
      rod("steel", [0, 11.6, -38], [0, 19, -38], 0.18, 10);
      { const g = new THREE.SphereGeometry(2.4, 28, 10, 0, TAU, 0, 1.0); g.rotateX(PI - 0.7); g.translate(0, 19.6, -38.6); add("radiator", g, true); }
      rod("steel", [0, 19.2, -38.3], [0, 20.6, -39.8], 0.05, 6); box("ledO", -0.12, 20.9, -38.12, 0.12, 21.15, -37.88);
      { const g = new THREE.CylinderGeometry(2.5, 2.5, 2.6, 32, 1, true); g.rotateZ(PI / 2); g.translate(58.6 + 1.3, 3.0, 35); add("hull", g, true);
        const t = new THREE.TorusGeometry(2.55, 0.4, 12, 40); t.rotateY(PI / 2); t.translate(61.2, 3.0, 35); add("frame", t, true); }
    },
  };
  for (const [fn, ...args] of PIECES) {
    const f = H[fn];
    if (f) f(...args); else console.warn("Estación orbital: pieza sin dibujo", fn);
  }

  // ---- vidrios y carteles ----
  const glassGeo = [];
  for (const p of PANES) {
    let g;
    if (p[0] === "x") { const [, z, x0, x1, y0, y1] = p; g = new THREE.PlaneGeometry(x1 - x0, y1 - y0); g.translate((x0 + x1) / 2, (y0 + y1) / 2, z); }
    else if (p[0] === "z") { const [, x, z0, z1, y0, y1] = p; g = new THREE.PlaneGeometry(z1 - z0, y1 - y0); g.rotateY(PI / 2); g.translate(x, (y0 + y1) / 2, (z0 + z1) / 2); }
    else if (p[0] === "c") { const [, z, x, y, r] = p; g = new THREE.CircleGeometry(r, 24); g.translate(x, y, z); }
    else { const [, x, z, y, r] = p; g = new THREE.CircleGeometry(r, 32); g.rotateY(PI / 2); g.translate(x, y, z); }
    glassGeo.push(g.index ? g.toNonIndexed() : g);
  }
  if (glassGeo.length) { const panes = new THREE.Mesh(mergeGeometries(glassGeo), glassM); panes.renderOrder = 1; world.add(panes); }
  // los carteles comparten material de a uno por texto (son pocos)
  for (const sg of SIGNS) {
    const t = signTex(sg.text, sg.sub), mat = S({ map: t, emissive: lin(0xffffff), emissiveMap: t, emissiveIntensity: 0.5, roughness: 0.5 }, { grime: 0, mottle: 0 });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(sg.w, sg.w / 4), mat); m.position.set(sg.x, sg.y, sg.z); m.rotation.y = sg.ry; m.receiveShadow = shadows; world.add(m);
  }

  // ---- juntar todo por material: una malla por material ----
  for (const key in ACC) {
    const mat = M[key]; if (!mat) { console.warn("Estación orbital: falta el material", key); continue; }
    const list = ACC[key].map((g) => {
      const q = g.index ? g.toNonIndexed() : g;
      if (!g.userData.uvm || !q.attributes.uv) worldUV(q);
      for (const a of Object.keys(q.attributes)) if (a !== "position" && a !== "normal" && a !== "uv") q.deleteAttribute(a);
      return q;
    });
    const m = new THREE.Mesh(mergeGeometries(list), mat);
    m.castShadow = shadows && !/^(light|led|screen|grow)/.test(key); m.receiveShadow = shadows;
    world.add(m);
  }
  // modelos de Poly Haven repetidos: una malla con instancias por cada parte del modelo
  const propMats = new Set();
  for (const k in PROPS) {
    const r0 = A.mod[k]; if (!r0) continue;
    r0.updateMatrixWorld(true);
    r0.traverse((o) => {
      if (!o.isMesh) return;
      const mat = o.material;
      if (!propMats.has(mat)) {
        propMats.add(mat); enhance(mat, { grime: 0.06, mottle: 0.04 }); mat.envMapIntensity = 0.7; if (mat.map) mat.map.anisotropy = aniso;
        if (/glass/.test(mat.name)) { mat.transparent = true; mat.opacity = 0.35; mat.depthWrite = false; }
        if (k === "fern_02") { mat.side = THREE.DoubleSide; mat.alphaTest = Math.max(mat.alphaTest, 0.4); }
      }
      const list = PROPS[k], im = new THREE.InstancedMesh(o.geometry, mat, list.length);
      list.forEach((m, i) => im.setMatrixAt(i, new THREE.Matrix4().multiplyMatrices(m, o.matrixWorld)));
      im.computeBoundingSphere(); im.castShadow = shadows && !mat.transparent; im.receiveShadow = shadows;
      world.add(im);
    });
  }
  // lámparas al sombreador
  LAMPS.forEach((l, i) => { uWP.value[i].set(l.p[0], l.p[1], l.p[2], l.r); uWC.value[i].copy(l.c); });

  // ---- la Tierra, el sol y las estrellas: siguen a la cámara (están lejísimos) ----
  const sky = new THREE.Group(); sky.scale.setScalar(0.8); root.add(sky);
  { const m = new THREE.MeshBasicMaterial({ map: RT("stars"), side: THREE.BackSide, depthWrite: false, fog: false, color: new THREE.Color(0.5, 0.52, 0.6) }); const st = new THREE.Mesh(new THREE.SphereGeometry(2300, 48, 24), m); st.renderOrder = -10; st.frustumCulled = false; sky.add(st); }
  // la Tierra, grande, abajo y hacia el norte: asoma por el ventanal del puente, los ojos de buey y la bahía
  const EARTH_DIR = new THREE.Vector3(0, -0.766, -0.643).normalize(), ER = 1400, ED = ER / Math.sin(0.8);
  const earthMat = new THREE.ShaderMaterial({
    uniforms: { tDay: { value: RT("earth_day") }, tNight: { value: RT("earth_night") }, tCloud: { value: RT("earth_clouds") }, uSun: { value: SUN.clone() }, uT: { value: 0 } },
    vertexShader: "varying vec3 vN; varying vec3 vL; void main(){ vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.0); vL = w.xyz - cameraPosition; gl_Position = projectionMatrix * viewMatrix * w; }",
    fragmentShader: `uniform sampler2D tDay, tNight, tCloud; uniform vec3 uSun; uniform float uT; varying vec3 vN; varying vec3 vL;
      void main(){
        vec3 n = normalize(vN), V = normalize(-vL);
        vec3 q = vec3(n.x * 0.8 - n.z * 0.6, n.y, n.x * 0.6 + n.z * 0.8); q = vec3(q.x, q.y * 0.6 + q.z * 0.8, -q.y * 0.8 + q.z * 0.6);
        vec2 uv = vec2(atan(q.x, -q.z) * 0.1591549 + 0.5 + uT * 0.0008, asin(clamp(q.y, -1.0, 1.0)) * 0.3183099 + 0.5);
        vec3 day = texture2D(tDay, uv).rgb; float cl = texture2D(tCloud, uv + vec2(uT * 0.0016, 0.0)).r;
        float l = dot(n, uSun), dk = smoothstep(-0.08, 0.3, l);
        float water = smoothstep(0.06, 0.0, day.r - day.b * 0.6);
        vec3 col = day * (0.15 + 1.5 * max(l, 0.0));
        col += pow(max(dot(reflect(-uSun, n), V), 0.0), 60.0) * water * (1.0 - cl) * vec3(1.0, 0.92, 0.8) * 1.4;
        col = mix(col, vec3(1.0) * (0.06 + 1.45 * max(l, 0.0)), cl * 0.92);
        col += texture2D(tNight, uv).rgb * vec3(1.0, 0.75, 0.45) * (1.0 - dk) * (1.0 - cl) * 1.8;
        float fr = pow(1.0 - max(dot(n, V), 0.0), 2.5);
        col = mix(col, vec3(0.32, 0.58, 1.0) * (0.25 + 1.4 * smoothstep(-0.25, 0.6, l)), fr * 0.75);
        gl_FragColor = vec4(min(col, vec3(4.0)), 1.0);
      }`,
    depthWrite: false,
  });
  { const e = new THREE.Mesh(new THREE.SphereGeometry(ER, 128, 64), earthMat); e.position.copy(EARTH_DIR).multiplyScalar(ED); e.renderOrder = -9; e.frustumCulled = false; sky.add(e); ANIM.push((t) => (earthMat.uniforms.uT.value = t)); }
  // halo azul de la atmósfera
  { const m = new THREE.ShaderMaterial({ uniforms: { uSun: { value: SUN.clone() } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.BackSide,
      vertexShader: "varying vec3 vN; varying vec3 vL; void main(){ vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.0); vL = w.xyz - cameraPosition; gl_Position = projectionMatrix * viewMatrix * w; }",
      fragmentShader: "uniform vec3 uSun; varying vec3 vN; varying vec3 vL; void main(){ vec3 n = normalize(vN), V = normalize(-vL); float r = pow(clamp(1.0 + dot(n, V) * 3.2, 0.0, 1.0), 2.2); float s = smoothstep(-0.4, 0.5, dot(-n, uSun)); gl_FragColor = vec4(vec3(0.3, 0.55, 1.0) * r * (0.15 + 1.1 * s), 1.0); }" });
    const h = new THREE.Mesh(new THREE.SphereGeometry(ER * 1.035, 96, 48), m); h.position.copy(EARTH_DIR).multiplyScalar(ED); h.renderOrder = -8; h.frustumCulled = false; sky.add(h); }
  // el sol
  { const glow = drawTex(128, 128, (g, W, H2) => { const gr = g.createRadialGradient(W / 2, H2 / 2, 0, W / 2, H2 / 2, W / 2); gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(0.08, "rgba(255,250,235,1)"); gr.addColorStop(0.2, "rgba(255,225,170,0.35)"); gr.addColorStop(1, "rgba(255,200,140,0)"); g.fillStyle = gr; g.fillRect(0, 0, W, H2); });
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: new THREE.Color(6, 5.6, 5), blending: THREE.AdditiveBlending, depthWrite: false, fog: false })); sp.position.copy(SUN).multiplyScalar(2000); sp.scale.set(520, 520, 1); sp.renderOrder = -7; sp.frustumCulled = false; sky.add(sp); }

  // reflejos de una sala de estudio: el metal y el vidrio brillan sin que el cielo negro los apague
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
  scene.fog = null;
  scene.background = new THREE.Color(0x000000);

  function update(time, _dt, camera) {
    sky.position.copy(camera.position);
    for (const f of ANIM) f(time);
  }

  return {
    group: root,
    light: {
      dir: SUN.clone(), color: lin(0xfff3e4), intensity: 3.2,
      hemiSky: lin(0x18202c), hemiGround: lin(0x35577f), hemiIntensity: 0.9, exposure: 1.0, env: envTex, envIntensity: 0.55,
    },
    update,
  };
}
