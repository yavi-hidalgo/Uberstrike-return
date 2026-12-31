// Colección zodiacal: color de cada signo, y lo que se mueve en sus armas (el agua y la energía de Libra).
//
// Cada arma tiene dos archivos: <signo>.glb, fino, para la primera persona y el menú; y <signo>-lejos.glb, ligero,
// para la que llevan los demás. Los dos traen las mismas piezas: `arma`, `agua` (si tiene), `mira` y `cristal`
// (si la mira va aparte) y `marca` (grabados pequeños).
import * as THREE from "three";
import { RELOJ, SALIDA } from "./halos";

export interface Signo {
  color: string; claro: string;
  /** Géminis: la mitad derecha va de este color. */
  color2?: string;
  /** Radio de la cruz al apuntar, en altos de pantalla. */
  r: number;
  /** Visor de aumento: la lente se ve redonda, con `r` de radio, y lo de alrededor queda borroso. */
  visor?: boolean;
  /** Medidas en el plano del arma, en metros [alto, largo]: empuñadura, hueco del gatillo, culata, apoyo de la palma izquierda (y grueso del arma ahí) y salida de la bala. */
  mano: { grip: [number, number]; gatillo: [number, number]; culata: [number, number]; palma: [number, number, number]; boca: [number, number] };
}
export const SIGNOS: Record<string, Signo> = {
  aries: { color: "#ff3a2c", claro: "#ffd9d2", r: 0.0853,
    mano: { grip: [-0.067, 0.164], gatillo: [-0.028, 0.119], culata: [-0.01, 0.451], palma: [-0.021, -0.161, 0.076], boca: [0.018, -0.461] } },
  tauro: { color: "#9dff1c", claro: "#ecffd0", r: 0.0853,
    mano: { grip: [-0.039, 0.141], gatillo: [-0.028, 0.092], culata: [-0.023, 0.45], palma: [-0.074, -0.19, 0.118], boca: [0.002, -0.458] } },
  geminis: { color: "#46b8ff", color2: "#ff4058", claro: "#ffffff", r: 0.2, visor: true,
    mano: { grip: [-0.033, 0.237], gatillo: [-0.018, 0.184], culata: [0.011, 0.488], palma: [0.012, -0.185, 0.07], boca: [0.033, -0.52] } },
  cancer: { color: "#3fa9ff", claro: "#d8eeff", r: 0.0935,
    mano: { grip: [-0.042, 0.102], gatillo: [-0.019, 0.065], culata: [0.009, 0.453], palma: [0.011, -0.217, 0.081], boca: [0.049, -0.475] } },
  leo: { color: "#ff9a1f", claro: "#fff0cf", r: 0.0853,
    mano: { grip: [-0.037, 0.16], gatillo: [0.002, 0.105], culata: [0.006, 0.464], palma: [0.015, -0.166, 0.088], boca: [0.047, -0.475] } },
  virgo: { color: "#52ff90", claro: "#ddffe8", r: 0.0853,
    mano: { grip: [-0.046, 0.175], gatillo: [-0.019, 0.122], culata: [-0.014, 0.464], palma: [-0.029, -0.118, 0.083], boca: [0.03, -0.474] } },
  libra: { color: "#3fa9ff", claro: "#e2f2ff", r: 0.2, visor: true,
    mano: { grip: [-0.044, 0.077], gatillo: [-0.005, 0.022], culata: [0.021, 0.44], palma: [-0.012, -0.248, 0.107], boca: [0.051, -0.45] } },
  escorpion: { color: "#b455ff", claro: "#f1dcff", r: 0.2, visor: true,
    mano: { grip: [-0.057, 0.352], gatillo: [-0.018, 0.302], culata: [-0.008, 0.499], palma: [-0.018, -0.04, 0.08], boca: [0.052, -0.51] } },
  sagitario: { color: "#ffb13c", claro: "#fff1d2", r: 0.2, visor: true,
    mano: { grip: [-0.027, 0.179], gatillo: [-0.013, 0.133], culata: [0.007, 0.505], palma: [0.017, -0.175, 0.055], boca: [0.058, -0.483] } },
  capricornio: { color: "#43e6ff", claro: "#dcfaff", r: 0.0908,
    mano: { grip: [-0.055, 0.16], gatillo: [-0.016, 0.116], culata: [-0.002, 0.492], palma: [0.004, -0.108, 0.087], boca: [0.043, -0.5] } },
  acuario: { color: "#54ccff", claro: "#dff5ff", r: 0.0853,
    mano: { grip: [-0.04, 0.198], gatillo: [-0.001, 0.147], culata: [0.02, 0.488], palma: [0.016, -0.21, 0.076], boca: [0.045, -0.455] } },
  piscis: { color: "#4ed6ff", claro: "#ddf7ff", r: 0.0935,
    mano: { grip: [-0.033, 0.162], gatillo: [-0.006, 0.125], culata: [0.007, 0.504], palma: [0.016, -0.106, 0.075], boca: [0.027, -0.505] } },
};

// ---------- Agua ----------
// Ruido suave con su pendiente (xyz) y su valor (w); la corriente estira el dibujo a lo largo del agua y avanza con
// ella, en dos fases que se relevan para que nunca se deforme.
const CORRIENTE = `
vec3 h3(vec3 p) { p = vec3(dot(p, vec3(127.1, 311.7, 74.7)), dot(p, vec3(269.5, 183.3, 246.1)), dot(p, vec3(113.5, 271.9, 124.6))); return -1. + 2. * fract(sin(p) * 43758.5453); }
vec4 rd(vec3 x) {
  vec3 i = floor(x), w = fract(x), u = w * w * w * (w * (w * 6. - 15.) + 10.), du = 30. * w * w * (w * (w - 2.) + 1.);
  vec3 ga = h3(i), gb = h3(i + vec3(1, 0, 0)), gc = h3(i + vec3(0, 1, 0)), gd = h3(i + vec3(1, 1, 0)), ge = h3(i + vec3(0, 0, 1)), gf = h3(i + vec3(1, 0, 1)), gg = h3(i + vec3(0, 1, 1)), gh = h3(i + vec3(1));
  float a = dot(ga, w), b = dot(gb, w - vec3(1, 0, 0)), c = dot(gc, w - vec3(0, 1, 0)), d = dot(gd, w - vec3(1, 1, 0)), e = dot(ge, w - vec3(0, 0, 1)), f = dot(gf, w - vec3(1, 0, 1)), g = dot(gg, w - vec3(0, 1, 1)), h = dot(gh, w - vec3(1));
  vec3 n = ga + u.x * (gb - ga) + u.y * (gc - ga) + u.z * (ge - ga) + u.x * u.y * (ga - gb - gc + gd) + u.y * u.z * (ga - gc - ge + gg) + u.z * u.x * (ga - gb - ge + gf) + (-ga + gb + gc - gd + ge - gf - gg + gh) * u.x * u.y * u.z;
  n += du * (vec3(b, c, e) - a + u.yzx * vec3(a - b - c + d, a - c - e + g, a - b - e + f) + u.zxy * vec3(a - b - e + f, a - b - c + d, a - c - e + g) + u.yzx * u.zxy * (-a + b + c - d + e - f - g + h));
  return vec4(n, a + u.x * (b - a) + u.y * (c - a) + u.z * (e - a) + u.x * u.y * (a - b - c + d) + u.y * u.z * (a - c - e + g) + u.z * u.x * (a - b - e + f) + (-a + b + c - d + e - f - g + h) * u.x * u.y * u.z);
}
vec4 corriente(vec3 p, vec3 d, float t) {
  vec4 s = vec4(0.);
  for (int k = 0; k < 2; k++) {
    float f = fract(t * .55 + float(k) * .5), w = 1. - abs(2. * f - 1.); vec3 q = p - d * (f - .5) * .030; q -= d * dot(q, d) * .62; q += float(k) * 3.7;
    s += w * (rd(q * 120.) + .42 * rd(q * 290.));
  }
  return s;
}`;
const CH = THREE.ShaderChunk;
const con = (n: "map_fragment" | "normal_fragment_maps" | "emissivemap_fragment", u: string) => CH[n].replaceAll("vMapUv", u).replaceAll("vEmissiveMapUv", u).replaceAll("vNormalMapUv", u);

/** Agua que corre por el arma: cambia el material horneado por uno con corriente, brillo y espuma, sin segunda pasada. */
function agua(a: THREE.MeshStandardMaterial, dual: boolean): THREE.Material {
  const m = new THREE.MeshStandardMaterial({
    name: "agua", map: a.map, normalMap: a.normalMap, emissiveMap: a.emissiveMap, emissive: 0xffffff, emissiveIntensity: 0.42,
    roughness: 0.05, metalness: 0, transparent: true, opacity: 0.8, depthWrite: true, envMapIntensity: 1.7,
  });
  m.normalScale.set(0.55, 0.55);
  if (dual) (m as THREE.MeshStandardMaterial & { defines: object }).defines = { STANDARD: "", DUAL: 1 };
  m.onBeforeCompile = (h) => {
    h.uniforms.tA = RELOJ;
    h.vertexShader = h.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec3 _flu, _nsu; attribute float _esp; uniform float tA; varying vec3 vO, vNo, vF; varying float vEs;")
      .replace("#include <begin_vertex>", `#include <begin_vertex>
vO = position; vNo = normal; vF = _flu; vEs = _esp;
{ float z = dot(position, vec3(.35, .6, 1.)); transformed += _nsu * (sin(z * 95. + tA * 5.2) * .00062 + sin(z * 41. + tA * 3.1 + position.y * 60.) * .00085); }`);
    h.fragmentShader = h.fragmentShader
      .replace("#include <common>", `#include <common>\nuniform mat3 normalMatrix; uniform float tA; varying vec3 vO, vNo, vF; varying float vEs; ${CORRIENTE}`)
      .replace("#include <map_fragment>", `vec4 co = corriente(vO, normalize(vF + 1e-5), tA); vec2 uvA = vMapUv + co.xy * .0013;
${con("map_fragment", "uvA")}
vec3 pin = diffuseColor.rgb; float lu = dot(pin, vec3(.3, .59, .11)); vec3 ti = vec3(.37, .77, .98);
#ifdef DUAL
ti = mix(ti, vec3(1., .42, .46), smoothstep(-.05, .10, pin.r - pin.b));
#endif
float cresta = pow(smoothstep(.115, .0, abs(co.w + .03)), 2.4), espuma = clamp(cresta * smoothstep(-.15, .45, rd(vO * 46. - vF * tA * .35).w + .1) * vEs, 0., 1.);
diffuseColor.rgb = mix(ti * (.16 + .62 * lu), vec3(.95, .99, 1.), espuma * .8);`)
      .replace("#include <normal_fragment_maps>", `${con("normal_fragment_maps", "uvA")}
{ vec3 g = co.xyz; g -= vNo * dot(g, vNo); normal = normalize(normal - normalMatrix * g * mix(.09, .24, vEs)); }`)
      .replace("#include <emissivemap_fragment>", `${con("emissivemap_fragment", "uvA")}
float bo = pow(1. - clamp(dot(normal, normalize(vViewPosition)), 0., 1.), 3.);
totalEmissiveRadiance = totalEmissiveRadiance * (.35 + .9 * smoothstep(-.3, .4, co.w)) + ti * (espuma * .40 + bo * .20 + .045 + .10 * lu);
diffuseColor.a = clamp(.62 + bo * .5 + espuma * .4, 0., 1.);`);
  };
  m.customProgramCacheKey = () => `agua-zodiaco${dual ? 2 : ""}`;
  return m;
}

// ---------- Energía de Libra ----------
/** Cintas de luz que salen de la balanza de la culata (medidas en el dibujo original: `K` metros por punto). */
function balanza(): THREE.Group {
  const G = new THREE.Group(), K = 0.9 / 1323;
  const m = new THREE.ShaderMaterial({
    uniforms: { t: RELOJ }, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    vertexShader: "attribute float s; varying vec2 u; varying float k; varying vec3 q; void main(){ u=uv; k=s; vec4 m=modelViewMatrix*vec4(position,1.); q=m.xyz; gl_Position=projectionMatrix*m; }",
    fragmentShader: `uniform float t; varying vec2 u; varying float k; varying vec3 q;
      float h(vec2 p){ return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5); }
      float n(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
      void main(){ float cara=pow(abs(dot(normalize(cross(dFdx(q),dFdy(q))),normalize(q))),1.6); float v=u.y*2.-1.+.45*(n(vec2(u.x*3.-t*1.4,k))-.5)*u.x; float r=n(vec2(u.x*5.-t*2.2,v*2.4+k*7.))*.65+n(vec2(u.x*11.-t*3.4,v*5.+k*3.))*.35;
        float a=pow(1.-u.x,1.25)*smoothstep(0.,.07,u.x)*smoothstep(1.,.25,abs(v))*(.25+1.1*r); float c=smoothstep(.34,0.,abs(v))*pow(1.-u.x,1.6)*smoothstep(0.,.07,u.x);
        gl_FragColor=vec4(mix(vec3(.02,.22,1.),vec3(.45,.85,1.),clamp(a*.8+c*.5,0.,1.))*(a*1.05+c*.75)*cara,1.);${SALIDA}`,
  });
  const p: number[] = [], w: number[] = [], s: number[] = [], ix: number[] = [];
  const cinta = (P: number[][], a0: number, a1: number, g: number, k: number) => {
    const c = new THREE.CatmullRomCurve3(P.map(([x, y]) => new THREE.Vector3(0, y, x))), n = 16, base = p.length / 3;
    for (let i = 0; i <= n; i++) {
      const u = i / n, q = c.getPoint(u), d = c.getTangent(u), e = a0 + (a1 - a0) * u;
      for (const l of [-1, 1]) {
        const x = q.z + d.y * l * e, y = q.y - d.z * l * e;
        p.push(Math.tan(g) * Math.max(0, 98 - x) * K, -(y - 342) * K, -(x - 749.5) * K); w.push(u, l * 0.5 + 0.5); s.push(k);
      }
      if (i < n) { const j = base + i * 2; ix.push(j, j + 1, j + 2, j + 1, j + 3, j + 2); }
    }
  };
  for (const g of [-0.45, 0, 0.45]) cinta([[95, 336], [82, 329], [68, 319], [57, 305], [50, 289], [46, 272]], 11, 2.5, g, 1 + g);
  for (const g of [-0.3, 0.3]) {
    cinta([[100, 372], [93, 356], [81, 346], [67, 341], [53, 342]], 8, 2, g, 3 + g);
    cinta([[94, 304], [86, 306], [76, 303], [67, 295], [61, 283]], 6, 1.5, g, 5 + g);
  }
  const b = new THREE.BufferGeometry();
  b.setAttribute("position", new THREE.Float32BufferAttribute(p, 3)); b.setAttribute("uv", new THREE.Float32BufferAttribute(w, 2)); b.setAttribute("s", new THREE.Float32BufferAttribute(s, 1)); b.setIndex(ix);
  const o = new THREE.Mesh(b, m); o.name = "energia"; o.userData.efecto = o.userData.sinMano = true; G.add(o);
  return G;
}

/** Deja una pieza en metros (el archivo la guarda en enteros con su escala aparte): el movimiento del agua se mide así. */
function enMetros(o: THREE.Mesh) {
  o.updateMatrix();
  const p = o.geometry.getAttribute("position"), a = new Float32Array(p.count * 3), v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) v.fromBufferAttribute(p, i).applyMatrix4(o.matrix).toArray(a, i * 3);
  o.geometry = o.geometry.clone();
  o.geometry.setAttribute("position", new THREE.BufferAttribute(a, 3));
  o.geometry.computeBoundingBox(); o.geometry.computeBoundingSphere();
  o.position.set(0, 0, 0); o.scale.setScalar(1); o.quaternion.identity(); o.updateMatrix();
}

/** Prepara un arma zodiacal recién cargada. */
export function preparaSigno(id: string, o: THREE.Object3D, lejos: boolean) {
  o.traverse((c) => {
    const m = c as THREE.Mesh;
    if (!m.isMesh) return;
    const mat = m.material as THREE.MeshStandardMaterial;
    if (!lejos) for (const t of [mat.map, mat.normalMap, mat.roughnessMap, mat.emissiveMap]) if (t) t.anisotropy = 8;
    m.userData.sinMano = m.name !== "arma";
    if (m.name === "agua") { enMetros(m); m.material = agua(mat, id === "geminis"); m.userData.efecto = true; m.renderOrder = 1; }
    else if (m.name === "marca" || m.name === "cristal") { m.userData.efecto = true; mat.depthWrite = false; m.renderOrder = 2; }
  });
  if (id === "libra") o.add(balanza());
}
