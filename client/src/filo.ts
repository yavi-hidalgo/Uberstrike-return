// La hoja de energía de cada dios: sale del puño derecho y termina en una sola punta.
//
// La guarda es una pieza sólida (assets/filos/<id>.glb) y la energía, una lámina con transparencia
// (<id>-energia.webp) que se reparte en un cuerpo con volumen y varias capas de lenguas que ondean.
// Alrededor van las partículas del elemento: gotas, chispas, cintas de viento o rocas.
// Cada hoja se carga una vez; todos los jugadores del mismo dios comparten geometría, texturas y materiales.
// Ejes: x hacia la punta, y hacia el meñique (ahí va el cuerno largo), z hacia la palma; el origen es el centro del puño.
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { DEFAULT_SKIN } from "../../shared/src/gear";
import { CAPA, motas, RELOJ, RUIDO, SALIDA } from "./halos";

interface Datos { S: number; ox: number; oy: number; w: number; h: number; arriba: number[][]; abajo: number[][]; punta: number[]; mango: number[] }
interface Modo {
  /** Grosor del cuerpo, giro de las capas extra de lenguas y cuánto ondean. */
  grueso: number; capas: number[]; onda: number; brillo: number; opaca: number; halo: number; luz: number; nucleo: number;
  /** Deforma la lámina: `q` posición, `s` cuánto sobresale del cuerpo, `f` semilla de la capa. */
  mueve: string; tinte: string;
}
const MODO: Record<string, Modo> = {
  agua: { grueso: 0.02, capas: [0.95, -0.95, 1.75], onda: 0.03, brillo: 0.82, opaca: 0.62, halo: 0.30, luz: 0x2a9cff, nucleo: 0.5,
    mueve: "vec2(sin(q.y*38.+t*2.1+f)*.006,sin(q.x*26.-t*3.2+f)*.007+(vn(q*22.-vec2(t*1.3,f))-.5)*.012)",
    tinte: "float ca=pow(clamp(1.-abs(fbm(q*vec2(16.,30.)-vec2(t*.55,-t*.12))-.5)*7.,0.,1.),3.);c+=vec3(.10,.55,1.)*ca*.55*dentro;" },
  aire: { grueso: 0.016, capas: [], onda: 0.012, brillo: 0.62, opaca: 0.50, halo: 0.28, luz: 0xc9b8ff, nucleo: 0.55,
    mueve: "vec2(0.,sin(q.x*20.-t*4.+f)*.0015)",
    tinte: "float ve=smoothstep(.56,.8,fbm(q*vec2(7.,70.)-vec2(t*1.6,0.)));c+=vec3(.80,.76,1.)*ve*.45*dentro;" },
  fuego: { grueso: 0.02, capas: [0.95, -0.95, 1.75], onda: 0.03, brillo: 0.95, opaca: 0.75, halo: 0.34, luz: 0xff6a1a, nucleo: 0.6,
    mueve: "vec2((fbm(q*vec2(16.,20.)-vec2(t*2.2,f))-.47)*.045,(fbm(q*vec2(13.,18.)-vec2(t*1.9,f+9.))-.47)*.030)",
    tinte: "float ca=fbm(q*vec2(12.,26.)-vec2(t*1.5,0.));c*=.72+.75*ca;c+=vec3(1.,.36,.04)*smoothstep(.55,.8,ca)*.55*dentro;" },
  tierra: { grueso: 0.018, capas: [], onda: 0.004, brillo: 0.95, opaca: 0.75, halo: 0.34, luz: 0x7dff3a, nucleo: 0.4,
    mueve: "vec2((vn(q*20.-vec2(t*.5,0.))-.5)*.004)",
    tinte: "float ca=vn(q*vec2(14.,24.)-vec2(t*.8,0.));c*=(.75+.5*ca)*vec3(.80,1.,.55);" },
};

const suave = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const enLinea = (P: number[][], x: number) => { let i = 0; while (i < P.length - 2 && x > P[i + 1][0]) i++; const [a, b] = [P[i], P[i + 1]], t = (x - a[0]) / (b[0] - a[0] || 1); return a[1] + (b[1] - a[1]) * Math.min(1.2, Math.max(-0.4, t)); };

/** Lee la forma de la hoja: bordes de arriba y abajo a lo largo de x. */
function forma(d: Datos) {
  const x0 = Math.max(d.arriba[0][0], d.abajo[0][0]), x1 = d.punta[0];
  const en = (x: number) => { let a = 0, b = 0, n = 0; for (let k = -3; k <= 3; k++) { const z = Math.min(x1, x + k * 0.012 * suave(x1, x1 - 0.12, x)); a += enLinea(d.arriba, z); b += enLinea(d.abajo, z); n++; } return [a / n, b / n]; };
  return { x0, x1, en };
}

/** Cuerpo de la hoja: dos caras abombadas que se cierran en los bordes y en la punta. */
function cuerpo(d: Datos, grueso: number): THREE.BufferGeometry {
  const { x0, x1, en } = forma(d), P: number[] = [], K: number[] = [], I: number[] = [], n = 72, m = 14;
  for (const lado of [1, -1]) {
    const b0 = P.length / 3;
    for (let i = 0; i <= n; i++) {
      const u = i / n, x = x0 + (x1 - x0) * (1 - Math.pow(1 - u, 1.15)), [a, b] = en(x), me = (a + b) / 2, ha = Math.max(0, (a - b) / 2);
      for (let j = 0; j <= m; j++) {
        const v = (j / m) * 2 - 1, h = Math.min(grueso, ha * 0.55) * Math.pow(Math.max(0, 1 - v * v), 0.75);
        P.push(x, me + v * ha, lado * h); K.push(-ha * (1 - Math.abs(v)), u, 0, lado);
        if (i < n && j < m) { const q = b0 + i * (m + 1) + j, t = [q, q + m + 1, q + 1, q + 1, q + m + 1, q + m + 2]; I.push(...(lado > 0 ? t : t.reverse())); }
      }
    }
  }
  return arma(P, K, I);
}
/** Capa de lenguas: la lámina entera girada alrededor del eje de la hoja; solo se ve lo que sale del cuerpo. */
function capa(d: Datos, semilla: number): THREE.BufferGeometry {
  const { x0, x1, en } = forma(d), P: number[] = [], K: number[] = [], I: number[] = [], L: number[] = [], n = 100, m = 24, alto = 0.20, ini = semilla ? x0 : -d.ox * d.S + 0.004;
  for (let i = 0; i <= n; i++) {
    const x = ini + (x1 + 0.03 - ini) * (i / n), [a, b] = en(Math.min(x, x1)), me = (a + b) / 2;
    for (let j = 0; j <= m; j++) {
      const y = me + ((j / m) * 2 - 1) * alto;
      P.push(x, y + (semilla ? 0 : 0.26 * Math.min(x + 0.02, 0) * Math.min(1, Math.max(0, (-y - 0.01) / 0.03))), 0); L.push(x, y); K.push(Math.max(y - a, b - y), (x - x0) / (x1 - x0), semilla, me);
      if (i < n && j < m) { const q = i * (m + 1) + j; I.push(q, q + m + 1, q + 1, q + 1, q + m + 1, q + m + 2); }
    }
  }
  const g = arma(P, K, I); g.setAttribute("hoja", new THREE.Float32BufferAttribute(L, 2));
  return g;
}
function arma(P: number[], K: number[], I: number[]) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); g.setAttribute("k", new THREE.Float32BufferAttribute(K, 4)); g.setIndex(I); g.computeVertexNormals();
  return g;
}

function energia(id: string, d: Datos, mapa: THREE.Texture, esCuerpo: boolean, giro = 0, semilla = 0): THREE.Mesh {
  const M = MODO[id], f = (x: number) => x.toFixed(4), corre = [0, 0.11, -0.13, 0.05][semilla] ?? 0;
  const m = new THREE.ShaderMaterial({
    ...CAPA, uniforms: {
      t: RELOJ, mapa: { value: mapa },
      // lo propio de cada capa: seno y coseno de su giro, semilla y si es extra; y cómo lee la lámina
      cp: { value: new THREE.Vector4(Math.sin(giro), Math.cos(giro), semilla, semilla ? 1 : 0) }, lee1: { value: new THREE.Vector2(corre, semilla % 2 ? -1 : 1) },
    }, side: esCuerpo ? THREE.FrontSide : THREE.DoubleSide,
    vertexShader: `uniform float t;uniform vec4 cp;attribute vec4 k;${esCuerpo ? "" : "attribute vec2 hoja;"}varying vec4 vK;varying vec3 vP,vN,vV;
void main(){vec3 p=position;vK=k;vP=${esCuerpo ? "p" : "vec3(hoja,0.)"};float s=max(k.x,0.);
${esCuerpo ? "" : `float me=k.w,y=p.y-me,w=smoothstep(0.,.09,s);p.z+=${f(M.onda)}*w*sin(p.x*17.-t*2.6+sign(y)*1.3+cp.z*2.1);y*=1.-.08*cp.w;p.y=me+y*cp.y-p.z*cp.x;p.z=y*cp.x+p.z*cp.y;`}
vec4 c=modelViewMatrix*vec4(p,1.);vN=normalMatrix*normal;vV=(inverse(modelViewMatrix)*vec4(0.,0.,0.,1.)).xyz-p;gl_Position=projectionMatrix*c;}`,
    fragmentShader: `uniform float t;uniform vec4 cp;uniform vec2 lee1;uniform sampler2D mapa;varying vec4 vK;varying vec3 vP,vN,vV;${RUIDO}
vec2 lam(vec2 q){return vec2((q.x/${d.S.toFixed(6)}+${f(d.ox)})/${f(d.w)},1.-(${f(d.oy)}-q.y/${d.S.toFixed(6)})/${f(d.h)});}
vec4 lee(vec2 q){return texture2D(mapa,lam(q));}
void main(){vec2 q=vP.xy;float f=cp.z*3.7,s=vK.x,u=vK.y,pun=smoothstep(1.,.86,u),dentro=0.;
${esCuerpo ? "" : `q.x+=lee1.x;q.y=vK.w+(q.y-vK.w)*lee1.y;`}
vec2 mu=${M.mueve}*pun*smoothstep(-.02,.12,u)*${esCuerpo ? ".45" : "smoothstep(-.01,.05,s)"};
vec4 e=lee(q+mu);vec3 c=e.rgb*e.a;${esCuerpo ? "dentro=smoothstep(.05,.4,e.a);" : ""}
${esCuerpo ? `vec3 v=normalize(vV);float z=max(abs(v.z),.3);c*=smoothstep(0.,.07,u);vec4 e2=lee(q-v.xy/z*${f(M.grueso * 1.6)}*pun+mu*1.6);c=c*${f(1 - M.nucleo * 0.4)}+e2.rgb*e2.a*${f(M.nucleo)}*smoothstep(0.,.07,u);
 float fr=pow(1.-clamp(abs(dot(normalize(vN),normalize(vV*mat3(1.)))),0.,1.),2.);` : `c*=max(smoothstep(-.012,.004,s),smoothstep(.07,0.,u)*(1.-cp.w))*(1.-.3*cp.w)${id === "aire" ? "*smoothstep(.016,.003,s)" : ""};`}
${M.tinte}
float pa=smoothstep(.0,.5,fract(u*1.1-t*.55))*smoothstep(1.,.62,fract(u*1.1-t*.55));c*=${f(M.brillo)}*(.86+.42*pa);
vec4 g=texture2D(mapa,lam(q),4.5);c+=g.rgb*g.a*${f(M.halo * 0.35)}*(1.-.7*smoothstep(.85,1.,u));
float a=clamp(max(max(c.r,c.g),c.b),0.,1.)*${f(M.opaca)};${esCuerpo ? `a=max(a,${f(M.opaca * 0.35)}*g.a);` : `float ex=mix(smoothstep(1.,.95,u),smoothstep(.02,.22,u)*smoothstep(.95,.74,u),cp.w)*mix(1.,smoothstep(0.,.03,(1.02-u)*.36-s),smoothstep(.7,.85,u))${id === "aire" ? "*max(smoothstep(.016,.003,s),smoothstep(.07,0.,u))" : ""};c*=ex;a*=ex;if(max(max(c.r,c.g),c.b)<.004)discard;`}
gl_FragColor=vec4(c,a);${SALIDA}`,
  });
  const o = new THREE.Mesh(esCuerpo ? cuerpo(d, M.grueso) : capa(d, semilla), m);
  o.renderOrder = esCuerpo ? 6 : 5;
  return o;
}

/** Cintas de viento que rodean la hoja de Aire. */
function cintas(d: Datos): THREE.Mesh {
  const { x0, x1, en } = forma(d), P: number[] = [], K: number[] = [], I: number[] = [], A: number[] = [], R: number[] = [], n = 130, m = 6;
  // inicio, fin, vueltas, fase, radio, ancho
  const L = [[-0.05, 0.55, 1.25, 0.4, 0.20, 0.046], [0.30, 1.04, 1.4, 2.6, 0.17, 0.040], [-0.22, 0.42, 1.2, 3.6, 0.17, 0.030], [0.5, 1.08, 1.1, 5.2, 0.15, 0.026], [0.05, 0.9, 1.6, 1.6, 0.115, 0.016]];
  L.forEach(([a, b, v, fa, r, w], c) => {
    const b0 = P.length / 3;
    for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) {
      const s = i / n, u = a + (b - a) * s, x = x0 + (x1 - x0) * u, [ya, yb] = en(Math.min(x, x1)), an = fa + s * v * Math.PI * 2, e = Math.sin(Math.PI * Math.pow(s, 0.8));
      P.push(x, (ya + yb) / 2, 0); K.push(an, r * (0.35 + 0.65 * e) * (1 - 0.45 * u), (j / m - 0.5) * w * (0.35 + 0.65 * e), c + s * 0.98); A.push(j / m); R.push((x1 - x0) * (b - a), v * Math.PI * 2);
      if (i < n && j < m) { const q = b0 + i * (m + 1) + j; I.push(q, q + m + 1, q + 1, q + 1, q + m + 1, q + m + 2); }
    }
  });
  const g = arma(P, K, I), mat = new THREE.ShaderMaterial({
    ...CAPA, uniforms: { t: RELOJ },
    vertexShader: `uniform float t;attribute vec4 k;attribute float ancho;attribute vec2 rumbo;varying float vS,vC,vW;void main(){float paso=rumbo.x,giro=rumbo.y;vC=floor(k.w);vS=fract(k.w)/.98;vW=ancho;float a=k.x-t*(.75+.2*vC),r=k.y*(1.+.12*sin(t*1.3+vC*2.+vS*5.));vec3 p=position+vec3(-cos(a)*r*.30,sin(a)*r,cos(a)*r),q=p+vec3(paso+sin(a)*r*.30*giro,cos(a)*r*giro,-sin(a)*r*giro)*.02;vec4 A=modelViewMatrix*vec4(p,1.),B=modelViewMatrix*vec4(q,1.);vec3 l=cross(normalize(B.xyz-A.xyz),normalize(A.xyz));A.xyz+=l*k.z;gl_Position=projectionMatrix*A;}`,
    fragmentShader: `uniform float t;varying float vS,vC,vW;${RUIDO}
void main(){float w=vW*2.-1.,bo=1.-w*w*w*w,n=fbm(vec2(vS*3.2-t*.55+vC*9.,vW*3.+vC*4.)),h=fbm(vec2(vS*2.4-t*.8+vC*5.,vW*8.)),ex=smoothstep(0.,.22,vS)*smoothstep(1.,.70,vS);float a=ex*bo*(.16+.80*smoothstep(.30,.72,n)*smoothstep(.22,.62,h));vec3 c=mix(vec3(.66,.70,1.),vec3(.96,.96,1.),h);gl_FragColor=vec4(c*a*.80,a*.35);${SALIDA}`,
  });
  g.setAttribute("ancho", new THREE.Float32BufferAttribute(A, 1)); g.setAttribute("rumbo", new THREE.Float32BufferAttribute(R, 2));
  const o = new THREE.Mesh(g, mat); o.renderOrder = 7;
  return o;
}

/** Rocas que flotan alrededor de la hoja de Tierra. Todas las hojas comparten las matrices: se mueven una vez por cuadro. */
function rocas(d: Datos, material: THREE.Material): THREE.InstancedMesh {
  const g = new THREE.DodecahedronGeometry(1, 0), p = g.getAttribute("position"), uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = 0.75 + 0.5 * Math.abs(Math.sin(x * 5.1 + y * 3.7 + z * 7.3)); p.setXYZ(i, x * k * 1.25, y * k, z * k * 0.8); uv[i * 2] = 0.485 + x * 0.018; uv[i * 2 + 1] = 0.36 + y * 0.045 + z * 0.02; }
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2)); g.computeVertexNormals();
  const { x0, x1, en } = forma(d), n = 16, o = new THREE.InstancedMesh(g, material, n), M = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), s = new THREE.Vector3();
  const h = (i: number, k: number) => { const x = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return x - Math.floor(x); };
  let hecho = -1;
  const mueve = () => {
    const t = RELOJ.value;
    if (t === hecho) return;
    hecho = t;
    for (let i = 0; i < n; i++) {
      const u = 0.04 + 0.86 * ((i + 0.5) / n), x = x0 + (x1 - x0) * u, [a, b] = en(x), an = i * 2.4 + t * (0.16 + 0.12 * h(i, 1)), r = (a - b) / 2 + 0.045 + 0.075 * h(i, 2) + 0.006 * Math.sin(t * 1.1 + i), k = 0.005 + 0.021 * Math.pow(h(i, 3), 2.2);
      v.set(x + 0.01 * Math.sin(t * 0.7 + i * 2), (a + b) / 2 + Math.cos(an) * r, Math.sin(an) * r * 0.8); e.set(t * 0.4 * (h(i, 4) - 0.5) + i, t * 0.5 * (h(i, 5) - 0.5) + i * 2, i); o.setMatrixAt(i, M.compose(v, q.setFromEuler(e), s.setScalar(k)));
    }
    o.instanceMatrix.needsUpdate = true;
  };
  mueve(); o.onBeforeRender = mueve;
  return o;
}

/** Una hoja lista para colgar de una mano. */
export interface Filo {
  grupo: THREE.Group;
  /** La energía (se apaga al morir) y, de ella, lo menudo, que solo se dibuja de cerca. */
  energia: THREE.Object3D[]; menudos: THREE.Object3D[];
  /** Color de su luz, dónde va, y dónde empieza y termina la hoja. */
  color: number; luz: THREE.Vector3; base: THREE.Vector3; punta: THREE.Vector3;
}
/** Piezas de la hoja de un dios, para copiar sin duplicar geometría ni materiales. */
type Molde = Omit<Filo, "grupo"> & { solidos: THREE.Mesh[] };
const BASE = `${import.meta.env.BASE_URL}assets/filos/`, ESFERA = new THREE.Sphere(new THREE.Vector3(0.3, 0, 0), 0.72);
const moldes = new Map<string, Promise<Molde | null>>(), listos = new Map<string, Molde>();
const idDios = (id: string) => (MODO[id] ? id : DEFAULT_SKIN);

/** Carga la hoja de un dios (una sola vez). */
export function cargaFilo(quien: string): Promise<unknown> {
  const id = idDios(quien);
  let p = moldes.get(id);
  if (!p) moldes.set(id, (p = carga(id).catch((e) => { console.warn(`No se pudo cargar la hoja de ${id}`, e); moldes.delete(id); return null; })));
  return p;
}
/** Una hoja para un jugador (null si aún no cargó: ver `cargaFilo`). */
export function creaFilo(quien: string): Filo | null {
  const m = listos.get(idDios(quien));
  if (!m) return null;
  const copia = (o: THREE.Object3D) => {
    const c = o.clone();
    // las rocas de todas las hojas usan las mismas matrices
    if (o instanceof THREE.InstancedMesh) (c as THREE.InstancedMesh).instanceMatrix = o.instanceMatrix;
    c.onBeforeRender = o.onBeforeRender;
    return c;
  };
  const energia = m.energia.map(copia), grupo = new THREE.Group();
  grupo.name = "hoja"; grupo.add(...m.solidos.map(copia), ...energia);
  return { ...m, grupo, energia, menudos: m.energia.flatMap((o, i) => (m.menudos.includes(o) ? [energia[i]] : [])) };
}

async function carga(id: string): Promise<Molde> {
  const [d, gl, mapa] = await Promise.all([fetch(`${BASE}${id}.json`).then((r) => r.json() as Promise<Datos>), new GLTFLoader().loadAsync(`${BASE}${id}.glb`), new THREE.TextureLoader().loadAsync(`${BASE}${id}-energia.webp`)]);
  mapa.colorSpace = THREE.SRGBColorSpace; mapa.anisotropy = 8;
  const M = MODO[id], guarda = gl.scene.getObjectByName("guarda") as THREE.Mesh, mat = guarda.material as THREE.MeshStandardMaterial;
  for (const t of [mat.map, mat.emissiveMap]) if (t) t.anisotropy = 8;
  mat.color.setScalar({ fuego: 0.5, aire: 0.5, agua: 0.5, tierra: 0.85 }[id] ?? 0.6); mat.envMapIntensity = 0.8;
  guarda.castShadow = guarda.receiveShadow = true;
  // empuñadura: une los dos brazos de la guarda por dentro del puño
  const mango = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, d.mango[0] - d.mango[1], 14), new THREE.MeshStandardMaterial({ color: id === "aire" || id === "agua" ? 0x59616c : 0x1b1a19, metalness: 0.7, roughness: 0.45 }));
  mango.position.y = (d.mango[0] + d.mango[1]) / 2;
  const fijas = [energia(id, d, mapa, true), energia(id, d, mapa, false)], menudos: THREE.Object3D[] = M.capas.map((g, i) => energia(id, d, mapa, false, g, i + 1));
  const { x0, x1, en } = forma(d), borde = (r: () => number) => { const u = 0.05 + 0.85 * r(), x = x0 + (x1 - x0) * u, [a, b] = en(x), an = r() * 6.283, q = (a - b) / 2; return [x, (a + b) / 2 + Math.cos(an) * q, Math.sin(an) * q * 0.4]; };
  if (id === "fuego") menudos.push(motas(70, { vida: 1.1, tam: 0.0052, radio: 2, origen: borde, mueve: "return o+vec3(k*(.05+.16*z.y),(z.z-.5)*k*.26+sin(k*9.+z.y*6.)*.012,(z.w-.5)*k*.22+cos(k*8.+z.z*6.)*.012);", color: "float f=(1.-d)*smoothstep(0.,.08,vV)*(1.-vV);gl_FragColor=vec4(vec3(1.,.42+.35*(1.-vV),.08)*f*3.2,f);" }));
  if (id === "agua") menudos.push(motas(46, { vida: 1.7, tam: 0.0078, radio: 2, suma: false, origen: borde, mueve: "return o+vec3(k*(.02+.10*z.y),(z.z-.5)*k*.20+sin(k*5.+z.y*6.)*.008,(z.w-.5)*k*.18);", color: "vec3 N=vec3(p.x,-p.y,sqrt(1.-d));float s=pow(max(dot(N,normalize(vec3(-.45,.6,.65))),0.),22.)*1.8,fr=pow(1.-N.z,1.6);gl_FragColor=vec4(vec3(.02,.2,.5)+vec3(.3,.75,1.)*(fr+s),(.35+fr*.65+s)*smoothstep(0.,.1,vV)*smoothstep(1.,.8,vV));" }));
  if (id === "aire") menudos.push(cintas(d), motas(26, { vida: 1.9, tam: 0.0036, radio: 2, origen: borde, mueve: "return o+vec3(k*(.06+.12*z.y),(z.z-.5)*k*.2,(z.w-.5)*k*.2);", color: "float f=(1.-d)*sin(vV*3.14159);gl_FragColor=vec4(vec3(.86,.82,1.)*f*1.1,f);" }));
  if (id === "tierra") menudos.push(rocas(d, new THREE.MeshStandardMaterial({ map: mat.map, color: new THREE.Color().setScalar(0.8), roughness: 0.92, metalness: 0 })),
    motas(34, { vida: 2.4, tam: 0.0044, radio: 2, origen: borde, mueve: "return o+vec3(sin(k*5.+z.y*6.)*.02,(z.z-.5)*k*.18,(z.w-.5)*k*.18);", color: "float f=(1.-d)*sin(vV*3.14159);gl_FragColor=vec4(vec3(.5,1.,.18)*f*1.7,f);" }));
  for (const o of [...fijas, ...menudos]) { const m = o as THREE.Mesh; m.geometry.boundingSphere = ESFERA.clone(); if (m instanceof THREE.InstancedMesh) m.boundingSphere = ESFERA.clone(); }
  const [a, b] = en(x0 + 0.05), molde: Molde = { solidos: [guarda, mango], energia: [...fijas, ...menudos], menudos, color: M.luz, luz: new THREE.Vector3(x0 + 0.12, 0, 0.09), base: new THREE.Vector3(x0 + 0.05, (a + b) / 2, 0), punta: new THREE.Vector3(d.punta[0], d.punta[1], 0) };
  listos.set(id, molde);
  return molde;
}

const eA = new THREE.Vector3(), eB = new THREE.Vector3(), eC = new THREE.Vector3(), eQ = new THREE.Quaternion(), eR = new THREE.Quaternion();
const FILAS = 24, DURA = 0.15, luces = new Map<number, THREE.ShaderMaterial>();
/** Estela de luz que deja la hoja al golpear: une los sitios por los que acaban de pasar su base y su punta. */
export class Estela {
  readonly malla: THREE.Mesh;
  /** Cuadro anterior: dónde estaba la hoja y con cuánta fuerza; `desde`: cuánto hace de la última fila. */
  private base = new THREE.Vector3(); private dir = new THREE.Vector3(1, 0, 0); private largo = 1; private antes = 0; private desde = 0;
  private pos = new Float32Array(FILAS * 6); private vida = new Float32Array(FILAS * 4); private hace = new Float32Array(FILAS).fill(9); private fuerza = new Float32Array(FILAS);
  constructor(color: number) {
    const g = new THREE.BufferGeometry(), I: number[] = [];
    for (let i = 0; i < FILAS - 1; i++) I.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute("k", new THREE.BufferAttribute(this.vida, 2).setUsage(THREE.DynamicDrawUsage)); g.setIndex(I);
    let m = luces.get(color);
    if (!m) luces.set(color, (m = new THREE.ShaderMaterial({
      ...CAPA, blendDst: THREE.OneFactor, uniforms: { c: { value: new THREE.Color(color) } },
      vertexShader: "attribute vec2 k;varying vec2 v;void main(){v=k;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
      fragmentShader: `uniform vec3 c;varying vec2 v;void main(){float a=v.x*v.x*(.12+.88*v.y*v.y);gl_FragColor=vec4(c*(1.+.6*v.x*v.y)*a,a);${SALIDA}`,
    })));
    this.malla = new THREE.Mesh(g, m); this.malla.frustumCulled = false; this.malla.visible = false; this.malla.renderOrder = 4;
  }
  /** Agrega dónde está la hoja ahora (en el espacio de quien contiene la malla); `fuerza` 0..1. */
  sigue(dt: number, base: THREE.Vector3, punta: THREE.Vector3, fuerza: number) {
    const { pos, vida, hace } = this, fz = this.fuerza, d1 = eB.copy(punta).sub(base), l1 = d1.length(); d1.divideScalar(l1);
    if (!this.malla.visible) {
      if (fuerza <= 0) { this.guarda(base, d1, l1, 0); return; }
      for (let i = 0; i < FILAS; i++) { base.toArray(pos, i * 6); punta.toArray(pos, i * 6 + 3); } // empieza aquí, sin restos del golpe anterior
      hace.fill(9); fz.fill(0); this.desde = 0; this.guarda(base, d1, l1, 0);
    }
    for (let i = 1; i < FILAS; i++) hace[i] += dt;
    // entre un cuadro y otro la hoja avanza mucho: se rellena girándola, para que la estela sea una curva y no un polígono
    const paso = DURA / (FILAS - 2); eQ.setFromUnitVectors(this.dir, d1);
    let t = paso - this.desde;
    for (; t <= dt; t += paso) {
      const u = t / dt, l = this.largo + (l1 - this.largo) * u;
      pos.copyWithin(12, 6, (FILAS - 1) * 6); hace.copyWithin(2, 1, FILAS - 1); fz.copyWithin(2, 1, FILAS - 1);
      eA.lerpVectors(this.base, base, u).toArray(pos, 6); eA.addScaledVector(eC.copy(this.dir).applyQuaternion(eR.identity().slerp(eQ, u)), l).toArray(pos, 9);
      hace[1] = dt - t; fz[1] = this.antes + (fuerza - this.antes) * u;
    }
    this.desde = dt - (t - paso);
    this.guarda(base, d1, l1, fuerza);
    base.toArray(pos, 0); punta.toArray(pos, 3); hace[0] = 0; fz[0] = fuerza;
    let queda = false;
    for (let i = 0; i < FILAS; i++) { const v = Math.max(0, 1 - hace[i] / DURA) * fz[i]; vida.set([v, 0, v, 1], i * 4); if (v > 0) queda = true; }
    this.malla.visible = queda;
    const g = this.malla.geometry; g.getAttribute("position").needsUpdate = true; g.getAttribute("k").needsUpdate = true;
  }
  private guarda(b: THREE.Vector3, d: THREE.Vector3, l: number, f: number) { this.base.copy(b); this.dir.copy(d); this.largo = l; this.antes = f; }
  corta() { this.malla.visible = false; this.fuerza.fill(0); }
}
