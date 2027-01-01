// Escena de «Orbital Frontier»: una estación de combate suspendida sobre un planeta.
//
// La malla (assets/frontier/frontier.bin) sale del mismo generador que los choques, partida en trozos para que la
// cámara descarte lo que no ve. Cada vértice trae su material (26 en total), la zona a la que pertenece y la luz ya
// calculada: luz fija del ambiente, cuánto sol le llega y cuánta luz de su zona. El piso usa además un mapa de luz
// visto desde arriba, más fino. Un solo material dibuja todo el mapa con seis juegos de texturas de metal apilados.
//
// La luz de cada zona se guarda sin color: al cambiar de dueño se tiñe del color del equipo.
//
// Recursos: texturas propias; árboles y asteroides de Poly Haven (CC0); el planeta usa fotos de la NASA (dominio público).
import * as THREE from "three";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { ktx2Loader } from "./ktx";
import { BOUNDS, Y0, ZONAS } from "../../shared/src/frontier";
import type { Equipo } from "../../shared/src/map";

/** Color de la luz de cada dueño (y de las zonas sin dueño). */
export const COLOR_EQUIPO: [number, number, number][] = [[1, 0.035, 0.02], [0.03, 0.22, 1]];
const LIBRE: Record<string, { c: [number, number, number]; k: number }> = {
  A: { c: [0.75, 0.87, 1], k: 0.32 }, B: { c: [0.16, 1, 0.22], k: 0.45 }, C: { c: [0.75, 0.87, 1], k: 0.36 },
  D: { c: [0.42, 0.06, 1], k: 0.9 }, E: { c: [0.75, 0.87, 1], k: 0.32 },
};
/** Fuerza de la luz de cada equipo: el rojo y el azul se ven más oscuros que el blanco y el verde. */
const FUERZA = [1.15, 1.45];

interface Trozo { n: string; t: number; e: number; c: number[]; v: number[][]; i: number[] }
interface Cabecera { uv: number[]; t: Trozo[]; arb: number[][]; balizas: number[][] }
interface Pieza { p: number[]; n: number[]; u: number[]; i: number[] }

export interface FrontierAssets {
  cab: Cabecera; datos: Uint8Array;
  color: THREE.CompressedArrayTexture; relieve: THREE.CompressedArrayTexture;
  tex: Record<string, THREE.Texture>;
  nat: Record<string, Pieza>;
}

const CAPAS = ["piso", "losa", "casco", "titanio", "maq", "liso", "vetas"];

/** Junta varias texturas comprimidas del mismo tamaño en una sola por capas. */
function apila(ts: THREE.CompressedTexture[], srgb: boolean, aniso: number): THREE.CompressedArrayTexture {
  const a = ts[0], niveles = a.mipmaps!.map((m, i) => {
    const partes = ts.map((t) => (t.mipmaps![i] as unknown as { data: Uint8Array }).data);
    const data = new Uint8Array(partes.reduce((s, p) => s + p.length, 0));
    let o = 0;
    for (const p of partes) { data.set(p, o); o += p.length; }
    return { data, width: m.width, height: m.height };
  });
  const t = new THREE.CompressedArrayTexture(niveles as unknown as ImageData[], a.image.width, a.image.height, ts.length, a.format, a.type);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = aniso;
  t.needsUpdate = true;
  for (const x of ts) x.dispose();
  return t;
}

export async function loadFrontierAssets(base: string, aniso: number): Promise<FrontierAssets> {
  const tl = new THREE.TextureLoader(), tex: Record<string, THREE.Texture> = {};
  const pide = (r: Response) => { if (!r.ok) throw new Error(`Orbital Frontier: ${r.url} (${r.status})`); return r; };
  const foto = (k: string, url: string, srgb: boolean) => tl.loadAsync(url).then((t) => { if (srgb) t.colorSpace = THREE.SRGBColorSpace; tex[k] = t; });
  const ktx = (f: string) => ktx2Loader.loadAsync(`${base}${f}.ktx2`) as Promise<THREE.CompressedTexture>;
  const estacion = base.replace("frontier/", "estacion/");
  const [buf, nat, colores, relieves, detalle] = await Promise.all([
    fetch(`${base}frontier.bin`).then(pide).then((r) => r.arrayBuffer()),
    fetch(`${base}naturaleza.json`).then(pide).then((r) => r.json()),
    Promise.all(CAPAS.map((k) => ktx(`c_${k}`))),
    Promise.all(CAPAS.slice(0, 6).map((k) => ktx(`n_${k}`))),
    ktx("detalle"),
    foto("piso1", `${base}piso1.webp`, false), foto("piso2", `${base}piso2.webp`, false), foto("nebulosa", `${base}nebulosa.webp`, true),
    foto("hojas", `${base}hojas.webp`, true), foto("corteza", `${base}corteza.webp`, true),
    foto("roca", `${base}roca_d.webp`, true), foto("rocaN", `${base}roca_n.webp`, false),
    foto("dia", `${estacion}earth_day.jpg`, true), foto("noche", `${estacion}earth_night.jpg`, true), foto("nubes", `${estacion}earth_clouds.jpg`, false),
    MeshoptDecoder.ready,
  ]);
  const n = new DataView(buf).getUint32(0, true), cab = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n))) as Cabecera;
  detalle.wrapS = detalle.wrapT = THREE.RepeatWrapping;
  detalle.anisotropy = aniso;
  tex.detalle = detalle;
  // las capas que salen de la compresión pueden venir en formatos distintos si alguna no usa transparencia
  return { cab, datos: new Uint8Array(buf, 4 + n), color: apila(colores, true, aniso), relieve: apila(relieves, false, aniso), tex, nat };
}

/** Índices de material, en el orden del generador. */
const MATS = ["piso", "losa", "casco", "titanio", "maq", "disco", "piso2", "canto", "canto2", "tubo", "tubo2", "goma", "naranja", "linea", "tierra", "ventana", "vidrio", "ambar", "blanco", "cian", "baliza", "tenue", "g", "p", "v", "tecla"];
//            tinte                 capa  metal rug  relieve
const TABLA: Record<string, [number, number, number, number, number, number, number]> = {
  piso: [0.56, 0.58, 0.62, 0, 0.35, 0.1, 1], losa: [0.34, 0.35, 0.37, 1, 0, 0.06, 1], casco: [1.35, 1.36, 1.4, 2, 0.5, 0.02, 1], titanio: [0.82, 0.83, 0.85, 3, 0.68, 0.02, 1],
  maq: [2.3, 2.34, 2.45, 4, 0.35, 0.04, 1], disco: [0.4, 0.42, 0.46, 3, 0.45, 0.12, 1], piso2: [0.42, 0.43, 0.46, 0, 0.35, 0.08, 1],
  canto: [0.3, 0.31, 0.33, 5, 0.75, -0.08, 1], canto2: [0.17, 0.178, 0.2, 5, 0.45, -0.04, 1], tubo: [0.3, 0.31, 0.335, 5, 0.85, -0.16, 1], tubo2: [0.27, 0.16, 0.095, 5, 0.75, -0.06, 1],
  goma: [0.02, 0.02, 0.022, 5, 0, 0.2, 1], naranja: [0.6, 0.165, 0.016, 5, 0.1, 0, 1], linea: [0.46, 0.46, 0.45, 5, 0, 0.12, 0.6], tierra: [0.05, 0.055, 0.02, 5, 0, 0.45, 1],
  ventana: [0.02, 0.025, 0.035, 5, 0.2, -0.45, 0], v: [0.4, 0.41, 0.44, 0, 0.35, 0.06, 1], tecla: [0.03, 0.035, 0.045, 5, 0.1, -0.1, 0.4],
};
/** Luces propias: color y fuerza. Las de zona (g, p, v) toman el color del dueño. */
const LUCES: Record<string, [number, number, number, number]> = {
  ambar: [1, 0.33, 0.05, 3.2], blanco: [0.75, 0.87, 1, 2.6], cian: [0.1, 0.5, 1, 2.8], baliza: [1, 0.035, 0.02, 6], tenue: [1, 0.55, 0.25, 1.7],
};

export interface FrontierVisuals {
  group: THREE.Group;
  light: { dir: THREE.Vector3; color: THREE.Color; intensity: number; hemiSky: THREE.Color; hemiGround: THREE.Color; hemiIntensity: number; env: THREE.Texture; envIntensity: number; exposure: number };
  update(time: number, dt: number, camera: THREE.Camera): void;
  /** Dueño de cada zona (−1 nadie, 0 rojo, 1 azul) y cuánto lleva la toma (−1 rojo … 1 azul). */
  setZonas(z: readonly (readonly number[])[]): void;
}

const RUIDO = `
float hsF(vec3 p){ p = fract(p * vec3(.1031, .1030, .0973)); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z); }
float vnF(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(mix(hsF(i), hsF(i + vec3(1,0,0)), f.x), mix(hsF(i + vec3(0,1,0)), hsF(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(hsF(i + vec3(0,0,1)), hsF(i + vec3(1,0,1)), f.x), mix(hsF(i + vec3(0,1,1)), hsF(i + vec3(1,1,1)), f.x), f.y), f.z); }
`;

export function buildFrontier(renderer: THREE.WebGLRenderer, scene: THREE.Scene, quality: "low" | "medium" | "high", A: FrontierAssets): FrontierVisuals {
  const baja = quality === "low", sombras = !baja;
  const root = new THREE.Group();
  root.name = "mapa";
  const SOL = new THREE.Vector3(-95, 88, -62).normalize(); // hacia el sol: noroeste, a 38° de altura
  const colorSol = new THREE.Color(1, 0.92, 0.82);

  // ---------- Zonas: color y fuerza, cambian suave ----------
  const zona = ZONAS.map((z) => {
    const libre = LIBRE[z.id], eq = z.inicio as Equipo | null;
    const c = new THREE.Color(...(eq === null ? libre.c : COLOR_EQUIPO[eq])).multiplyScalar(eq === null ? libre.k : FUERZA[eq]);
    return { z, libre, color: c.clone(), meta: c.clone(), golpe: 0, dueno: eq ?? -1, avance: eq === null ? 0 : eq ? 1 : -1 };
  });
  const uZonaC = { value: zona.map((z) => z.color) };
  const uZonaP = { value: ZONAS.map((z) => new THREE.Vector3(z.x, z.y, z.z)) };
  const uT = { value: 0 };

  // ---------- Material del mapa ----------
  const uMA = { value: MATS.map((k) => { const t = TABLA[k] ?? [0.02, 0.02, 0.02, 5, 0, 0, 0]; return new THREE.Vector4(t[0], t[1], t[2], t[3]); }) };
  const uMB = { value: MATS.map((k) => { const t = TABLA[k] ?? [0, 0, 0, 5, 0, 0, 0]; return new THREE.Vector3(t[4], t[5], t[6]); }) };
  const ML = baja ? 0.62 : 1;
  const uME = { value: MATS.map((k) => { const l = LUCES[k]; return l ? new THREE.Vector3(l[0], l[1], l[2]).multiplyScalar(l[3] * ML) : new THREE.Vector3(); }) };
  A.tex.piso1.anisotropy = A.tex.piso2.anisotropy = baja ? 2 : 4;
  for (const k of ["piso1", "piso2"]) A.tex[k].flipY = false;
  const uv = A.cab.uv, uniforms = {
    uMA, uMB, uME, uZonaC, uZonaP, uT, tCol: { value: A.color }, tNor: { value: A.relieve }, tDet: { value: A.tex.detalle }, tP1: { value: A.tex.piso1 }, tP2: { value: A.tex.piso2 },
    uUv: { value: new THREE.Vector4(uv[0], uv[1], uv[2], uv[3]) }, uAmb: { value: 1.45 }, uSolLejos: { value: new THREE.Vector2(0, 1) },
  };
  function parchea(mat: THREE.MeshStandardMaterial, clave: string) {
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, uniforms);
      sh.vertexShader = sh.vertexShader.replace("#include <common>", `#include <common>
attribute float aDat; attribute float aZl; attribute vec2 aUv; attribute vec4 aLuz;
uniform vec4 uUv; uniform vec3 uZonaP[5]; uniform vec3 uZonaC[5];
varying vec2 vT; varying vec4 vLz; varying vec4 vZc; varying vec3 vWp; varying vec3 vWn; flat varying ivec3 vId;`)
        .replace("#include <fog_vertex>", `#include <fog_vertex>
{ vWp = (modelMatrix * vec4(transformed, 1.)).xyz; vWn = mat3(modelMatrix) * objectNormal;
  int d = int(aDat + .5); vId = ivec3(d & 31, ((d >> 5) & 7) - 1, d >> 8);
  // las luces y las rayas pintadas van casi pegadas a lo que tienen debajo: se acercan 2 cm para que no parpadeen
  if (vId.x == 13 || (vId.x > 16 && vId.x < 24)) gl_Position.z += projectionMatrix[3][2] * .02 / max(gl_Position.w, .1);
  vT = uUv.xy + aUv * uUv.zw; vLz = vec4(aLuz.rgb * aLuz.rgb * 4., aLuz.a);
  float m = 1e9; vec3 c = vec3(0.); for (int i = 0; i < 5; i++) { vec3 q = vWp - uZonaP[i]; float e = dot(q, q); if (e < m) { m = e; c = uZonaC[i]; } }
  vZc = vec4(c, aZl * aZl * 4.); }`);
      let fs = sh.fragmentShader.replace("#include <common>", `#include <common>
precision highp sampler2DArray;
uniform vec4 uMA[26]; uniform vec3 uMB[26]; uniform vec3 uME[26]; uniform vec3 uZonaC[5]; uniform sampler2DArray tCol, tNor; uniform sampler2D tDet, tP1, tP2; uniform float uAmb, uT;
varying vec2 vT; varying vec4 vLz; varying vec4 vZc; varying vec3 vWp; varying vec3 vWn; flat varying ivec3 vId;
vec3 gEst; float gSol; float gZl; float gMet; float gRug; vec3 gNm; vec3 gEm; float gCerca;
${RUIDO}
// habitación falsa detrás del vidrio: paredes, techo con luz y fondo
vec3 cuarto(vec2 c, vec3 v, float h){ vec3 p = vec3(fract(c) * 2. - 1., 0.); vec3 d = vec3(v.xy, max(v.z, .05)); d.z *= 1.; vec3 t3 = vec3((sign(d.x) - p.x) / (abs(d.x) < 1e-4 ? 1e-4 : d.x), (sign(d.y) - p.y) / (abs(d.y) < 1e-4 ? 1e-4 : d.y), 1.6 / d.z);
  float t = min(min(t3.x, t3.y), t3.z); vec3 q = p + d * t; float luz = exp(-1.1 * length(q - vec3(0., .95, .8)));
  float a = t3.y <= t && d.y > 0. ? (abs(q.x) < .55 ? 2.2 : .5) : t3.z <= t ? .55 + .45 * step(.5, fract(q.x * 1.5 + h * 3.)) * step(q.y, .1) : .42; return vec3(a * (.25 + 1.5 * luz)); }`);
      fs = fs.replace("#include <map_fragment>", `
int mi = vId.x; vec4 mA = uMA[mi]; vec3 mB = uMB[mi]; gEm = uME[mi]; gCerca = smoothstep(34., 5., vViewPosition.z);
#ifdef LEJOS
vec2 tU = vT * .31;
#else
vec2 tU = vT;
#endif
vec4 tx = texture(tCol, vec3(tU, mA.w));
float ma = vnF(vWp * .11) * .62 + vnF(vWp * .42 + 7.) * .38;
vec3 al = mA.w > 4.5 ? mA.rgb * tx.rgb * 4.67 : mA.rgb * tx.rgb;
al *= .7 + .62 * ma; gMet = mB.x; gRug = tx.a + mB.y + (ma - .5) * .22;
gNm = vec3(texture(tNor, vec3(tU, mA.w)).ra * 2. - 1., 0.) * mB.z;
${baja ? "" : `{ vec4 de = texture2D(tDet, vT * 7.27); float k = gCerca * (mi == 15 ? 0. : 1.); al *= 1. + (de.r - .5) * 1.1 * k; gRug += (de.g - .5) * .55 * k; gNm.xy += (de.ba * 2. - 1.) * .5 * k; }`}
if (mi == 12) { float ch = smoothstep(.56, .66, vnF(vWp * 3.1) * .6 + vnF(vWp * 11.) * .4); float su = vnF(vWp * .9 + 3.); al = mix(al * (1. - .5 * su), vec3(.13, .13, .14), ch); gMet = mix(.05, .7, ch); gRug = mix(gRug, .45, ch); }
else if (mi == 13) { float ch = smoothstep(.5, .62, vnF(vWp * 4.3) * .6 + vnF(vWp * 13.) * .4); al = mix(al, vec3(.09, .1, .11), ch * .8); }
else if (mi == 14) { float a = vnF(vWp * 1.3), b = vnF(vWp * 9.), c = vnF(vWp * 31.); al = mix(mix(vec3(.02, .032, .01), vec3(.07, .09, .026), b), mix(vec3(.028, .02, .013), vec3(.075, .055, .036), c), smoothstep(.45, .62, a)) * (.6 + .8 * c); gRug = .95; gNm.xy = vec2(b - .5, c - .5) * 1.2; }
else if (mi == 15) { vec2 c = vT * 8. / vec2(1.25, 1.05); vec2 id = floor(c); float h = hsF(vec3(id, 3.)), h2 = hsF(vec3(id, 9.)); vec3 wn = normalize(vWn); vec3 tg = normalize(abs(wn.y) > .9 ? vec3(1., 0., 0.) : vec3(-wn.z, 0., wn.x)); vec3 rv = normalize(vWp - cameraPosition);
  vec2 b = abs(fract(c) - .5); float w = fwidth(c.x) + fwidth(c.y); float marco = smoothstep(.465 - w, .475, max(b.x, b.y)); vec3 in_ = cuarto(c, vec3(dot(rv, tg), rv.y, -dot(rv, wn)), h) * mix(vec3(1., .66, .36), vec3(.62, .8, 1.), step(.62, h2)) * (.04 + 1.15 * step(.48, h) * (.4 + .6 * h2));
  gEm = in_ * (1. - marco) * .85; al = mix(vec3(.012, .016, .022), vec3(.07, .075, .085), marco); gMet = marco * .6; gRug = mix(.07, .45, marco); gNm = vec3(0.); }
else if (mi == 22) gEm = uZonaC[max(vId.y, 0)] * ${(3.4 * ML).toFixed(2)};
else if (mi == 23) { vec2 q = vT * 8.; float fx = fwidth(q.y / .17), r = abs(fract(q.y / .17) - .5); float l = mix(smoothstep(.46, .38, r), .8, clamp(fx * 1.5, 0., 1.)); float pulso = .75 + .25 * sin(uT * 1.7 - floor(q.y / .17) * .55); gEm = uZonaC[max(vId.y, 0)] * l * (.25 + 1.5 * smoothstep(.3, .75, vnF(vec3(q * .9, 4.)))) * pulso * ${(2.3 * ML).toFixed(2)}; }
else if (mi == 24) { float m = texture(tCol, vec3(vT, 6.)).r; gEm = uZonaC[max(vId.y, 0)] * m * (.25 + 1.5 * smoothstep(.35, .7, vnF(vWp * .55 + vec3(0., uT * .12, 0.)))) * ${(3 * ML).toFixed(2)}; }
else if (mi == 25) { vec2 c = vT * 8. / .16; vec2 id = floor(c); vec2 b = abs(fract(c) - .5); float h = hsF(vec3(id, 5.)); gEm = mix(vec3(.1, .5, 1.), vec3(1., .45, .12), step(.8, h)) * step(max(b.x, b.y), .34) * step(.35, h) * (.5 + .5 * step(.1, fract(h * 7. + uT * .2))) * 1.6; }
#ifdef LEJOS
{ vec3 wn = normalize(vWn); vec2 c = abs(wn.y) > .5 ? vec2(0.) : vec2(abs(wn.x) > abs(wn.z) ? vWp.z : vWp.x, vWp.y) / vec2(3.1, 2.3); vec2 id = floor(c), b = abs(fract(c) - .5); float w = clamp(max(fwidth(c.x), fwidth(c.y)) * 1.4, 0., 1.); float h = hsF(vec3(id, floor(vWp.x * .02)));
  float zo = step(.46, vnF(vec3(id * .13, 2.))); float on = step(.72, h) * zo * mix(step(max(b.x * 1.6, b.y * 2.4), .36), .3, w) * step(abs(wn.y), .5); if (mi < 12) gEm += mix(vec3(1., .62, .3), vec3(.5, .74, 1.), step(.9, h)) * on * 1.1; }
#endif
diffuseColor.rgb = al;
// luz ya calculada
if (vId.z > 0) { vec2 lu = vec2((vWp.x + 156.) / 312., (78.5 - vWp.z) / 195.); vec3 a = texture2D(tP1, lu).rgb, b = texture2D(tP2, lu).rgb; gEst = a * a * 4.; gSol = b.r; gZl = b.g * b.g * 4.; }
else { gEst = vLz.rgb; gSol = vLz.a; gZl = vZc.a; }`);
      fs = fs.replace("#include <roughnessmap_fragment>", "float roughnessFactor = clamp(gRug, .05, 1.);").replace("#include <metalnessmap_fragment>", "float metalnessFactor = gMet;");
      fs = fs.replace("#include <normal_fragment_maps>", `{ vec3 N = normal; vec3 q0 = dFdx(-vViewPosition), q1 = dFdy(-vViewPosition); vec2 s0 = dFdx(vT), s1 = dFdy(vT); vec3 a = cross(q1, N), b = cross(N, q0); vec3 T = a * s0.x + b * s1.x, B = a * s0.y + b * s1.y; float d = max(dot(T, T), dot(B, B)); float e = d == 0. ? 0. : inversesqrt(d);
  normal = normalize(N * sqrt(max(.05, 1. - min(dot(gNm.xy, gNm.xy), .95))) + (T * gNm.x + B * gNm.y) * e); }`);
      fs = fs.replace("#include <emissivemap_fragment>", "totalEmissiveRadiance = gEm;");
      const dir = THREE.ShaderChunk.lights_fragment_begin.replace(/getShadow\( directionalShadowMap([^;]*?)\) : 1\.0;/, (_m, r: string) => `mezclaSol(getShadow( directionalShadowMap${r}), vDirectionalShadowCoord[ i ].xyz) : 1.0;`);
      fs = fs.replace("void main() {", "float mezclaSol(float s, vec3 c){ vec2 q = abs(c.xy - .5) * 2.; return mix(s, gSol, smoothstep(.72, .96, max(q.x, q.y))); }\nvoid main() {");
      fs = fs.replace("#include <lights_fragment_begin>", sombras ? dir : dir.replace("RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );", "RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );"));
      fs = fs.replace("#include <lights_fragment_end>", `{ vec3 nW = inverseTransformDirection(normal, viewMatrix), gW = normalize(vWn); vec3 L0 = normalize(vec3(-.35, .55, .75));
  float rel = clamp(1. + 1.1 * (dot(nW, L0) - dot(gW, L0)), .35, 1.7); vec3 est = gEst * uAmb; vec3 zn = vZc.rgb * gZl; vec3 todo = (est + zn) * rel;
  irradiance = vec3(0.); iblIrradiance = todo * PI; float lum = dot(gEst, vec3(.3, .5, .2)) + gSol * .12; float oc = clamp(lum * 2.6 + .05, 0., 1.);
  radiance = radiance * oc * ${baja ? "1." : "1."} + todo * (.35 + .35 * material.roughness); }
#include <lights_fragment_end>${sombras ? "" : ""}`);
      fs = fs.replace("#include <opaque_fragment>", `#include <opaque_fragment>
#ifdef LEJOS
{ float h = 1. - exp(-vViewPosition.z * .0011); gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(.018, .032, .066), clamp(h * .95, 0., .8)); }
#endif
gl_FragColor.rgb = min(gl_FragColor.rgb, vec3(24.));`);
      if (!sombras) fs = fs.replace("directLight.color = directionalLight.color;", "directLight.color = directionalLight.color * gSol;");
      sh.fragmentShader = fs;
    };
    mat.customProgramCacheKey = () => `frontier:${clave}`;
    return mat;
  }
  // en calidad baja la luz del sol sale de lo ya calculado: se apaga en getDirectionalLightInfo
  const mapa = parchea(new THREE.MeshStandardMaterial({ envMapIntensity: 1 }), baja ? "b" : "a");
  const lejos = parchea(new THREE.MeshStandardMaterial({ envMapIntensity: 0.7, fog: false }), baja ? "bl" : "al");
  (lejos as unknown as { defines: Record<string, string> }).defines = { STANDARD: "", LEJOS: "" };
  const vidrio = new THREE.MeshStandardMaterial({ color: 0x0a1016, roughness: 0.05, metalness: 0, transparent: true, opacity: 1, depthWrite: false, side: THREE.DoubleSide, envMapIntensity: 1.5 });
  // casi transparente de frente, con más reflejo cuanto más de lado se mira
  vidrio.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace("#include <opaque_fragment>", "float fr = pow(1. - abs(dot(normal, normalize(vViewPosition))), 3.); diffuseColor.a = .05 + .5 * fr; outgoingLight = min(outgoingLight, vec3(3.)) * (.35 + .65 * fr) + vec3(.004, .008, .012);\n#include <opaque_fragment>");
  };

  // ---------- Malla ----------
  const saca = (d: number[]) => { const [o, n, c, st, tri] = d, r = new Uint8Array(c * st); MeshoptDecoder.decodeGltfBuffer(r, c, st, A.datos.subarray(o, o + n), tri ? "TRIANGLES" : "ATTRIBUTES"); return r.buffer; };
  for (const t of A.cab.t) {
    const g = new THREE.BufferGeometry();
    const a = new THREE.InterleavedBuffer(new Int16Array(saca(t.v[0])), 4), b = new THREE.InterleavedBuffer(new Int8Array(saca(t.v[1])), 4);
    g.setAttribute("position", new THREE.InterleavedBufferAttribute(a, 3, 0, false));
    g.setAttribute("aDat", new THREE.InterleavedBufferAttribute(a, 1, 3, false));
    g.setAttribute("normal", new THREE.InterleavedBufferAttribute(b, 3, 0, true));
    g.setAttribute("aZl", new THREE.InterleavedBufferAttribute(b, 1, 3, true));
    g.setAttribute("aUv", new THREE.BufferAttribute(new Uint16Array(saca(t.v[2])), 2, true));
    g.setAttribute("aLuz", new THREE.BufferAttribute(new Uint8Array(saca(t.v[3])), 4, true));
    g.setIndex(new THREE.BufferAttribute(new Uint16Array(saca(t.i)), 1));
    const m = new THREE.Mesh(g, t.t === 1 ? vidrio : t.t === 2 ? lejos : mapa);
    m.name = `frontier-${t.n}`;
    m.scale.setScalar(t.e);
    m.position.fromArray(t.c);
    m.castShadow = sombras && t.t === 0;
    m.receiveShadow = sombras && t.t === 0;
    m.matrixAutoUpdate = false;
    m.updateMatrix();
    if (t.t === 1) m.renderOrder = 4;
    root.add(m);
  }

  // ---------- Árboles de luz en las macetas ----------
  const pieza = (k: string) => { const q = A.nat[k], g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(q.p, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(q.n, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(q.u, 2)); g.setIndex(q.i); return g; };
  {
    const corteza = A.tex.corteza, hojas = A.tex.hojas;
    corteza.wrapS = corteza.wrapT = THREE.RepeatWrapping;
    corteza.flipY = hojas.flipY = false;
    corteza.needsUpdate = hojas.needsUpdate = true;
    const mM = new THREE.MeshStandardMaterial({ map: corteza, roughness: 0.9, color: 0xb9ab9c });
    const mH = new THREE.MeshStandardMaterial({ map: hojas, roughness: 0.75, alphaTest: 0.42, side: THREE.DoubleSide, color: 0xdfe8cf, envMapIntensity: 0.5 });
    const uV = { value: 0 };
    mH.onBeforeCompile = (sh) => {
      sh.uniforms.uV = uV;
      sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nuniform float uV;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\n{ float f = position.x * 1.7 + position.z * 1.3 + instanceMatrix[3].x; transformed.x += sin(uV * 1.1 + f) * .025; transformed.z += cos(uV * .9 + f * 1.3) * .025; }");
      // las dos caras de la hoja reciben la misma luz, y a contraluz dejan pasar parte
      sh.fragmentShader = sh.fragmentShader.replace("#include <normal_fragment_begin>", "vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;");
    };
    root.userData.viento = uV;
    const alto = Math.max(...A.nat.hojas.p.filter((_, i) => i % 3 === 1)), M: THREE.Matrix4[] = [], q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    A.cab.arb.forEach(([x, y, z, s], i) => { for (let k = 0; k < 2; k++) { const e = ((6.4 - k * 1.1) * s) / alto; M.push(new THREE.Matrix4().compose(new THREE.Vector3(x + 0.3 * Math.cos(k * 2.6 + i), z + Y0 - 0.05, -y - 0.3 * Math.sin(k * 2.6 + i)), q.setFromAxisAngle(up, i * 1.9 + k * 2.3), new THREE.Vector3(e, e, e))); } });
    for (const [k, m] of [["trunk", mM], ["branches", mM], ["hojas", mH]] as const) {
      const im = new THREE.InstancedMesh(pieza(k), m, M.length);
      M.forEach((x, i) => im.setMatrixAt(i, x));
      im.castShadow = sombras; im.receiveShadow = sombras;
      im.computeBoundingSphere();
      im.name = `arbol-${k}`;
      root.add(im);
    }
  }

  // ---------- Cielo: nebulosa, estrellas, planeta y asteroides ----------
  const cielo = new THREE.Group();
  cielo.name = "cielo";
  const neb = A.tex.nebulosa;
  const domo = new THREE.Mesh(new THREE.SphereGeometry(1900, 48, 24), new THREE.MeshBasicMaterial({ map: neb, side: THREE.BackSide, depthWrite: false, fog: false, toneMapped: true, color: new THREE.Color(0.62, 0.62, 0.66) }));
  domo.renderOrder = -10;
  cielo.add(domo);
  {
    const n = baja ? 2200 : 4200, P = new Float32Array(n * 3), C = new Float32Array(n * 3), T = new Float32Array(n);
    let s = 7;
    const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < n; i++) {
      const z = r() * 2 - 1, a = r() * Math.PI * 2, k = Math.sqrt(1 - z * z), b = Math.pow(r(), 7), t = r();
      P.set([1850 * k * Math.cos(a), 1850 * z, 1850 * k * Math.sin(a)], i * 3);
      const f = 0.25 + b * 3.2;
      C.set([f * (t < 0.2 ? 1 : 0.82), f * (t < 0.2 ? 0.84 : 0.91), f * (t < 0.2 ? 0.66 : 1)], i * 3);
      T[i] = 1.1 + b * 2.2;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(P, 3)); g.setAttribute("color", new THREE.BufferAttribute(C, 3)); g.setAttribute("t", new THREE.BufferAttribute(T, 1));
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: true, uniforms: { uR: { value: renderer.getPixelRatio() } },
      vertexShader: "attribute float t; uniform float uR; varying vec3 vC; void main(){ vC = color; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); gl_PointSize = t * uR * 1.4; }",
      fragmentShader: "varying vec3 vC; void main(){ float d = length(gl_PointCoord - .5) * 2.; gl_FragColor = vec4(vC * smoothstep(1., .2, d), 1.); }",
    });
    const e = new THREE.Points(g, m); e.renderOrder = -9; e.frustumCulled = false; cielo.add(e);
  }
  // planeta: fotos de la NASA con su propia luz, nubes, luces de noche y atmósfera
  const planeta = new THREE.Group();
  {
    const dir = new THREE.Vector3(0.66, -0.035, -0.75).normalize(), D = 1450, R = D * Math.sin(THREE.MathUtils.degToRad(19));
    planeta.position.copy(dir).multiplyScalar(D);
    planeta.rotation.set(0.5, 2.4, 0.35);
    for (const k of ["dia", "noche", "nubes"]) { A.tex[k].wrapS = THREE.RepeatWrapping; A.tex[k].anisotropy = 4; }
    const L = SOL.clone();
    const m = new THREE.ShaderMaterial({
      fog: false, uniforms: { d: { value: A.tex.dia }, n: { value: A.tex.noche }, c: { value: A.tex.nubes }, L: { value: L }, uT },
      vertexShader: "varying vec2 u; varying vec3 N, P; void main(){ u = uv; N = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.); P = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }",
      fragmentShader: `uniform sampler2D d, n, c; uniform vec3 L; uniform float uT; varying vec2 u; varying vec3 N, P;
void main(){ vec3 m = normalize(N), v = normalize(cameraPosition - P); float l = dot(m, L), dia = smoothstep(-.16, .5, l), f = 1. - max(dot(m, v), 0.);
  vec3 t = texture2D(d, u).rgb; t = mix(t, vec3(dot(t, vec3(.3, .6, .1))), .4) * vec3(.66, .8, 1.); float nu = texture2D(c, u + vec2(uT * .00012, 0.)).r; float so = texture2D(c, u + vec2(.003 + uT * .00012, .002)).r;
  t *= 1. - .45 * so; t = mix(t, vec3(.85, .9, 1.), smoothstep(.06, .85, nu) * .9); vec3 a = vec3(.16, .38, .95); t = mix(t, a, smoothstep(.35, 1., f) * .75 + .05);
  vec3 o = t * dia * 1.15 + texture2D(n, u).rgb * vec3(1., .78, .5) * smoothstep(.08, -.15, l) * 1.1 * (1. - nu * .7) + vec3(.004, .007, .014); gl_FragColor = vec4(o, 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
    });
    const g = new THREE.SphereGeometry(R, 96, 64);
    planeta.add(new THREE.Mesh(g, m));
    const aire = new THREE.Mesh(new THREE.SphereGeometry(R * 1.045, 96, 64), new THREE.ShaderMaterial({
      fog: false, transparent: true, depthWrite: false, side: THREE.BackSide, blending: THREE.AdditiveBlending, uniforms: { L: { value: L } },
      vertexShader: "varying vec3 N, P; void main(){ N = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.); P = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }",
      fragmentShader: "uniform vec3 L; varying vec3 N, P; void main(){ vec3 m = normalize(N), v = normalize(cameraPosition - P); float f = -dot(m, v); float b = smoothstep(.0, .3, f); gl_FragColor = vec4(vec3(.2, .48, 1.) * pow(b, 2.2) * smoothstep(-.3, .55, dot(m, L)) * 1.5, 1.); }",
    }));
    aire.renderOrder = -7;
    planeta.add(aire);
    planeta.children[0].renderOrder = -8;
    cielo.add(planeta);
  }
  root.add(cielo);
  {
    let s = 21;
    const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
    A.tex.roca.flipY = A.tex.rocaN.flipY = false;
    const mat = new THREE.MeshStandardMaterial({ map: A.tex.roca, normalMap: A.tex.rocaN, roughness: 0.95, color: 0x8a8f9c, fog: false, envMapIntensity: 0.25 });
    const n = baja ? 60 : 130;
    ["roca02", "roca03"].forEach((k, j) => {
      const im = new THREE.InstancedMesh(pieza(k), mat, n), M = new THREE.Matrix4(), e = new THREE.Euler(), q = new THREE.Quaternion();
      for (let i = 0; i < n; i++) {
        // cinturón alrededor de la estación: unos pocos grandes y muchos pequeños, lejos de donde se juega
        const a = r() * Math.PI * 2, d = 330 + r() * 620, y = -120 + r() * 330 * (r() < 0.3 ? 1 : 0.55), t = i < 9 ? 12 + r() * 16 : 1 + Math.pow(r(), 3) * 9;
        im.setMatrixAt(i, M.compose(new THREE.Vector3(Math.cos(a) * d * 1.1, y, Math.sin(a) * d), q.setFromEuler(e.set(r() * 6.28, r() * 6.28, j)), new THREE.Vector3(t, t * (0.7 + r() * 0.5), t)));
      }
      im.frustumCulled = false;
      im.name = `asteroides-${j}`;
      root.add(im);
    });
  }

  // ---------- Zonas: haz de luz, aro de captura y letra ----------
  const haces: { m: THREE.ShaderMaterial; i: number }[] = [], aros: { m: THREE.ShaderMaterial; i: number }[] = [];
  const efectos = new THREE.Group();
  efectos.name = "zonas";
  zona.forEach((z, i) => {
    const R = z.z.r, H = 46;
    const gh = new THREE.CylinderGeometry(R * 0.96, R * 0.9, H, 48, 1, true);
    const mh = new THREE.ShaderMaterial({
      fog: false, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { c: { value: z.color }, uT, k: { value: 1 } },
      vertexShader: "varying vec2 u; varying vec3 N, P; void main(){ u = uv; N = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.); P = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }",
      fragmentShader: `uniform vec3 c; uniform float uT, k; varying vec2 u; varying vec3 N, P; ${RUIDO}
void main(){ vec3 v = cameraPosition - P; float d = length(v.xz); float f = abs(dot(normalize(vec3(N.x, 0., N.z)), normalize(vec3(v.x, 0., v.z) + 1e-4))); float h = u.y;
  float r = .65 + .5 * vnF(vec3(u.x * 26., h * 3. - uT * .22, 1.)); gl_FragColor = vec4(c * pow(f, 4.) * pow(1. - h, 2.1) * smoothstep(0., .015, h) * r * .085 * k * smoothstep(1., 9., d), 1.); }`,
    });
    const haz = new THREE.Mesh(gh, mh); haz.position.set(z.z.x, z.z.y + H / 2 + 0.05, z.z.z); haz.renderOrder = 6; efectos.add(haz); haces.push({ m: mh, i });
    const ga = new THREE.RingGeometry(R - 0.62, R - 0.02, 128, 1); ga.rotateX(-Math.PI / 2);
    const ma = new THREE.ShaderMaterial({
      fog: false, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      uniforms: { c: { value: z.color }, a: { value: z.avance }, rojo: { value: new THREE.Color(...COLOR_EQUIPO[0]) }, azul: { value: new THREE.Color(...COLOR_EQUIPO[1]) }, uT, g: { value: 0 } },
      vertexShader: "varying vec3 p; void main(){ p = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }",
      fragmentShader: `uniform vec3 c, rojo, azul; uniform float a, uT, g; varying vec3 p;
void main(){ float r = length(p.xz), an = atan(p.x, -p.z) / 6.2831853; an = fract(an + 1.); float R = ${R.toFixed(2)}; float t = (R - r) / .62; float fuera = smoothstep(.02, .08, t) * smoothstep(.34, .28, t), den = smoothstep(.44, .5, t) * smoothstep(1., .94, t);
  float lleno = step(an, abs(a)); float seg = smoothstep(.03, .06, fract(an * 60.)) * smoothstep(.97, .94, fract(an * 60.)); vec3 q = a < 0. ? rojo * 2.6 : azul * 3.4; vec3 o = c * 1.6 * fuera + den * seg * mix(vec3(.05, .06, .08), q, lleno); gl_FragColor = vec4(o * (1. + g * 2.5), 1.); }`,
    });
    const aro = new THREE.Mesh(ga, ma); aro.position.set(z.z.x, z.z.y + 0.035, z.z.z); aro.renderOrder = 3; efectos.add(aro); aros.push({ m: ma, i });
  });
  root.add(efectos);

  // ---------- Balizas rojas que parpadean ----------
  {
    const B = A.cab.balizas, g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(B.flatMap(([x, y, z]) => [x, z + Y0, -y]), 3));
    const m = new THREE.ShaderMaterial({
      fog: false, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uT, uH: { value: 800 } },
      vertexShader: "uniform float uT, uH; varying float k; void main(){ vec4 v = modelViewMatrix * vec4(position, 1.); gl_Position = projectionMatrix * v; gl_PointSize = clamp(uH * 3.2 / -v.z, 3., 90.); k = pow(.5 + .5 * sin(uT * 2.6 + position.x * .05), 6.); }",
      fragmentShader: "varying float k; void main(){ float d = length(gl_PointCoord - .5) * 2.; float b = exp(-d * d * 14.) * 3. + exp(-d * d * 3.) * .35; gl_FragColor = vec4(vec3(1., .05, .03) * b * k * smoothstep(1., .7, d), 1.); }",
    });
    const p = new THREE.Points(g, m); p.frustumCulled = false; p.renderOrder = 7; root.add(p);
  }

  // ---------- Reflejos: el cielo y unos paneles de luz suaves, para que el metal tenga brillos ----------
  const esc = new THREE.Scene();
  {
    const d = new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), new THREE.MeshBasicMaterial({ map: neb, side: THREE.BackSide, color: new THREE.Color(2.2, 2.2, 2.2) }));
    esc.add(d);
    const panel = (x: number, y: number, z: number, w: number, h: number, c: THREE.Color) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide })); m.position.set(x, y, z); m.lookAt(0, 0, 0); esc.add(m); };
    panel(SOL.x * 60, SOL.y * 60, SOL.z * 60, 26, 26, new THREE.Color(7, 6.2, 5.2));
    panel(-42, 26, 62, 50, 16, new THREE.Color(0.7, 0.95, 1.4));
    panel(60, 34, 30, 14, 40, new THREE.Color(0.55, 0.75, 1.15));
    panel(55, 2, -62, 44, 22, new THREE.Color(0.5, 0.72, 1.2));
    panel(0, 74, 0, 34, 34, new THREE.Color(0.32, 0.42, 0.62));
    const s = new THREE.Mesh(new THREE.CircleGeometry(90, 32), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.035, 0.042, 0.056) })); s.rotation.x = -Math.PI / 2; s.position.y = -14; esc.add(s);
  }
  const pmrem = new THREE.PMREMGenerator(renderer), env = pmrem.fromScene(esc, 0.03, 0.5, 200).texture;
  pmrem.dispose();
  esc.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } });

  scene.background = new THREE.Color(0x02040a);
  scene.fog = new THREE.FogExp2(new THREE.Color(0.02, 0.036, 0.075), 0.0021);
  void BOUNDS;

  const tmp = new THREE.Color();
  return {
    group: root,
    light: {
      dir: SOL, color: colorSol, intensity: 3.9, hemiSky: new THREE.Color(0.5, 0.64, 1), hemiGround: new THREE.Color(0.16, 0.2, 0.3), hemiIntensity: 1.5, env, envIntensity: 1, exposure: baja ? 1.15 : 1.15,
    },
    update(time, dt, camera) {
      uT.value = time;
      (root.userData.viento as { value: number }).value = time;
      cielo.position.copy(camera.position);
      const k = 1 - Math.exp(-dt * 3.2);
      for (const z of zona) { z.color.lerp(z.meta, k); z.golpe = Math.max(0, z.golpe - dt * 0.9); }
      for (const a of aros) { a.m.uniforms.g.value = zona[a.i].golpe; const v = zona[a.i].avance, u = a.m.uniforms.a; u.value += (v - u.value) * Math.min(1, dt * 9); }
      for (const h of haces) h.m.uniforms.k.value = 1 + zona[h.i].golpe * 4;
    },
    setZonas(zs) {
      zs.forEach(([d, av], i) => {
        const z = zona[i];
        if (!z) return;
        z.avance = av;
        if (d === z.dueno) return;
        z.dueno = d;
        z.golpe = 1;
        if (d === 0 || d === 1) tmp.setRGB(...COLOR_EQUIPO[d]).multiplyScalar(FUERZA[d]); else tmp.setRGB(...z.libre.c).multiplyScalar(z.libre.k);
        z.meta.copy(tmp);
      });
    },
  };
}
