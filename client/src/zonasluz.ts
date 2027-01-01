// Zonas del modo «Dominio de Zonas»: color de la luz según el dueño, haz de luz y aro de captura en el piso.
// Lo usan los escenarios por equipos (Orbital Frontier y Selva Profunda).
import * as THREE from "three";
import type { Equipo, Zona } from "../../shared/src/map";

/** Color de la luz de cada dueño. */
export const COLOR_EQUIPO: [number, number, number][] = [[1, 0.035, 0.02], [0.03, 0.22, 1]];
/** Fuerza de la luz de cada equipo: el rojo y el azul se ven más oscuros que el blanco y el verde. */
const FUERZA = [1.15, 1.45];
/** Color y fuerza de una zona sin dueño. */
export type Libre = Record<string, { c: [number, number, number]; k: number }>;

export const RUIDO = `
float hsF(vec3 p){ p = fract(p * vec3(.1031, .1030, .0973)); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z); }
float vnF(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(mix(hsF(i), hsF(i + vec3(1,0,0)), f.x), mix(hsF(i + vec3(0,1,0)), hsF(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(hsF(i + vec3(0,0,1)), hsF(i + vec3(1,0,1)), f.x), mix(hsF(i + vec3(0,1,1)), hsF(i + vec3(1,1,1)), f.x), f.y), f.z); }
`;

export interface ZonasLuz {
  group: THREE.Group;
  uZonaC: { value: THREE.Color[] };
  uZonaP: { value: THREE.Vector3[] };
  update(dt: number): void;
  setZonas(z: readonly (readonly number[])[]): void;
}

export function creaZonas(ZONAS: readonly Zona[], LIBRE: Libre, uT: { value: number }, brilloHaz = 1, rayo = false): ZonasLuz {
  const zona = ZONAS.map((z) => {
    const libre = LIBRE[z.id], eq = z.inicio as Equipo | null;
    const c = new THREE.Color(...(eq === null ? libre.c : COLOR_EQUIPO[eq])).multiplyScalar(eq === null ? libre.k : FUERZA[eq]);
    return { z, libre, color: c.clone(), meta: c.clone(), golpe: 0, dueno: eq ?? -1, avance: eq === null ? 0 : eq ? 1 : -1 };
  });
  const haces: { m: THREE.ShaderMaterial; i: number }[] = [], aros: { m: THREE.ShaderMaterial; i: number }[] = [];
  const efectos = new THREE.Group();
  efectos.name = "zonas";
  zona.forEach((z, i) => {
    const R = z.z.r, H = 46;
    const gh = new THREE.CylinderGeometry(R * 0.96, R * 0.9, H, 48, 1, true);
    const mh = new THREE.ShaderMaterial({
      fog: false, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { c: { value: z.color }, uT, k: { value: brilloHaz } },
      vertexShader: "varying vec2 u; varying vec3 N, P; void main(){ u = uv; N = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.); P = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }",
      fragmentShader: `uniform vec3 c; uniform float uT, k; varying vec2 u; varying vec3 N, P; ${RUIDO}
void main(){ vec3 v = cameraPosition - P; float d = length(v.xz); float f = abs(dot(normalize(vec3(N.x, 0., N.z)), normalize(vec3(v.x, 0., v.z) + 1e-4))); float h = u.y;
  float r = .65 + .5 * vnF(vec3(u.x * 26., h * 3. - uT * .22, 1.)); gl_FragColor = vec4(c * pow(f, 4.) * pow(1. - h, 2.1) * smoothstep(0., .015, h) * r * .085 * k * smoothstep(1., 9., d), 1.); }`,
    });
    const haz = new THREE.Mesh(gh, mh); haz.position.set(z.z.x, z.z.y + H / 2 + 0.05, z.z.z); haz.renderOrder = 6; efectos.add(haz); haces.push({ m: mh, i });
    if (rayo) {
      // haz de energía fino en el centro, que se apaga hacia arriba
      const gr = new THREE.PlaneGeometry(2.6, 60);
      const mr = new THREE.ShaderMaterial({
        fog: false, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { c: { value: z.color }, uT, k: { value: 1 } },
        vertexShader: "varying vec2 u; void main(){ u = uv; vec3 o = modelMatrix[3].xyz; vec3 d = cameraPosition - o; d.y = 0.; d = normalize(d + 1e-4); vec3 l = vec3(d.z, 0., -d.x); gl_Position = projectionMatrix * viewMatrix * vec4(o + l * position.x + vec3(0., position.y, 0.), 1.); }",
        fragmentShader: `uniform vec3 c; uniform float uT, k; varying vec2 u; ${RUIDO}
void main(){ float x = abs(u.x - .5) * 2.; float n = .8 + .4 * vnF(vec3(u.y * 9. - uT * 1.1, 3., uT * .3)); float e = exp(-pow(x / .085, 2.)) * 2.6 + exp(-x * 7.) * .34 * (1. - x); gl_FragColor = vec4(c * e * n * k * pow(1. - u.y, 1.25) * smoothstep(0., .004, u.y), 1.); }`,
      });
      const r = new THREE.Mesh(gr, mr); r.position.set(z.z.x, z.z.y + 30.02, z.z.z); r.renderOrder = 6; r.frustumCulled = false; efectos.add(r);
    }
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
  const tmp = new THREE.Color();
  return {
    group: efectos,
    uZonaC: { value: zona.map((z) => z.color) },
    uZonaP: { value: ZONAS.map((z) => new THREE.Vector3(z.x, z.y, z.z)) },
    update(dt) {
      const k = 1 - Math.exp(-dt * 3.2);
      for (const z of zona) { z.color.lerp(z.meta, k); z.golpe = Math.max(0, z.golpe - dt * 0.9); }
      for (const a of aros) { a.m.uniforms.g.value = zona[a.i].golpe; const v = zona[a.i].avance, u = a.m.uniforms.a; u.value += (v - u.value) * Math.min(1, dt * 9); }
      for (const h of haces) h.m.uniforms.k.value = brilloHaz * (1 + zona[h.i].golpe * 4);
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
