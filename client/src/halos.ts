// Efectos de los cuatro dioses: halo detrás de la cabeza, llamas y chispas de Fuego, ciclón del pecho de
// Aire, corona y gotas de Agua y polvo de luz de Tierra. Todo es código propio, sin imágenes. Cada efecto
// es una sola llamada de dibujo y los jugadores del mismo dios comparten geometría y material.
import * as THREE from "three";

/** Reloj de todos los efectos (segundos). */
export const RELOJ = { value: 0 };
/** Alto en píxeles de lo que se dibuja, para el tamaño de las motas. */
const ALTO = { value: 800 };

export const RUIDO = /* glsl */ `
float h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*vn(p);p=p*2.03+17.1;a*=.5;}return s;}`;
/** Final de cada shader: en el menú se dibuja directo a la pantalla y hace falta el tono y el color. */
export const SALIDA = "\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}";
export const CAPA = { transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor } as const;
const SUMA = { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor } as const;

const azar = (semilla: number) => { let s = semilla; return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646; };
type Uno = () => number;

/** Coronas (planas o cónicas) juntas en una geometría; `k` lleva los cuatro parámetros de cada una. */
function ruedas(L: { r0: number; r1: number; z0?: number; z1?: number; k: [number, number, number, number] }[], n = 112, m = 6): THREE.BufferGeometry {
  const P: number[] = [], U: number[] = [], K: number[] = [], I: number[] = [];
  for (const { r0, r1, z0 = 0, z1 = 0, k } of L) {
    const b0 = P.length / 3;
    for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) {
      const a = (i / n) * Math.PI * 2, u = j / m, r = r0 + (r1 - r0) * u;
      P.push(Math.sin(a) * r, Math.cos(a) * r, z0 + (z1 - z0) * u); U.push(i / n, u); K.push(...k);
      if (i < n && j < m) { const b = b0 + i * (m + 1) + j; I.push(b, b + 1, b + m + 1, b + 1, b + m + 2, b + m + 1); }
    }
  }
  return armar(P, U, K, I);
}
function armar(P: number[], U: number[], K: number[], I: number[]) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(U, 2));
  g.setAttribute("k", new THREE.Float32BufferAttribute(K, 4));
  g.setIndex(I);
  return g;
}
function lamina(g: THREE.BufferGeometry, frag: string): THREE.Mesh {
  const m = new THREE.ShaderMaterial({
    ...CAPA, uniforms: { t: RELOJ },
    vertexShader: "attribute vec4 k;varying vec2 vUv;varying vec4 vK;varying vec3 vP;void main(){vUv=uv;vK=k;vP=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
    fragmentShader: `uniform float t;varying vec2 vUv;varying vec4 vK;varying vec3 vP;${RUIDO}\n${frag}${SALIDA}`,
  });
  return listo(new THREE.Mesh(g, m), 3);
}
function listo<T extends THREE.Object3D>(o: T, orden: number): T { o.renderOrder = orden; return o; }

/** Partículas en bucle resueltas en la tarjeta gráfica: suben o caen según `mueve(origen, azar, vida)`. */
export function motas(n: number, d: { origen: (r: Uno) => number[]; mueve: string; color: string; tam: number; vida: number; suma?: boolean; radio: number }): THREE.Points {
  const r = azar(n * 31 + 7), o = new Float32Array(n * 3), z = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) { o.set(d.origen(r), i * 3); z.set([r(), r(), r(), r()], i * 4); }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(o, 3)); g.setAttribute("z", new THREE.BufferAttribute(z, 4));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), d.radio);
  const m = new THREE.ShaderMaterial({
    ...(d.suma === false ? { transparent: true, depthWrite: false } : SUMA), uniforms: { t: RELOJ, alto: ALTO },
    vertexShader: `uniform float t,alto;attribute vec4 z;varying float vV;varying vec4 vZ;${RUIDO}
vec3 mueve(vec3 o,vec4 z,float k){${d.mueve}}
void main(){float k=fract(t/(${d.vida.toFixed(2)}*(.7+.6*z.w))+z.x);vV=k;vZ=z;vec4 c=modelViewMatrix*vec4(mueve(position,z,k),1.);gl_Position=projectionMatrix*c;gl_PointSize=${d.tam.toFixed(4)}*(.5+z.y)*projectionMatrix[1][1]*alto/-c.z*.5;}`,
    fragmentShader: `varying float vV;varying vec4 vZ;void main(){vec2 p=gl_PointCoord*2.-1.;float d=dot(p,p);if(d>1.)discard;${d.color}${SALIDA}`,
  });
  const q = listo(new THREE.Points(g, m), 4), tam = new THREE.Vector2();
  q.onBeforeRender = (rr) => { const rt = rr.getRenderTarget(); ALTO.value = rt ? rt.height : rr.getDrawingBufferSize(tam).y; };
  return q;
}

// ---------- Fuego ----------
const LLAMA = /* glsl */ `void main(){vec2 u=vUv;float y=u.y,ve=1.15+.6*fract(vS*3.1);
 float n=fbm(vec2(u.x*2.1+vS*17.,y*2.1-t*ve+vS*13.)),n2=fbm(vec2(u.x*5.5+vS*5.,y*4.6-t*ve*2.1));
 float x=(u.x-.5)*2.+(n-.5)*2.1*y+(n2-.5)*.75*y;
 float anc=.60*pow(1.-y,.62)*smoothstep(-.02,.22,y)+.02;
 float f=clamp((1.-abs(x)/anc)*1.5,0.,1.);
 f*=smoothstep(1.,.45,y+(n-.5)*.7);f=clamp(f*1.35-n2*1.05*y,0.,1.);f*=smoothstep(0.,.10,y);
 vec3 c=mix(vec3(.45,.02,.0),vec3(1.05,.13,.005),smoothstep(.03,.5,f));c=mix(c,vec3(1.95,.66,.08),smoothstep(.5,1.,f));float a=smoothstep(0.,.55,f);
 gl_FragColor=vec4(c*a,a*.72);`;
/** Tarjetas de fuego que miran a la cámara. `L`: [x, y, z, ancho, alto] en el marco de la cabeza. */
function llamas(L: number[][]): THREE.Mesh {
  const g = new THREE.InstancedBufferGeometry(), p = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
  g.index = p.index; g.setAttribute("position", p.attributes.position); g.setAttribute("uv", p.attributes.uv);
  g.setAttribute("iPos", new THREE.InstancedBufferAttribute(new Float32Array(L.flatMap((q) => q.slice(0, 3))), 3));
  g.setAttribute("iTam", new THREE.InstancedBufferAttribute(new Float32Array(L.flatMap((q, i) => [q[3], q[4], (i * 0.37 + 0.11) % 1])), 3));
  g.instanceCount = L.length; g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.25, 0), 0.45);
  const m = new THREE.ShaderMaterial({
    ...CAPA, uniforms: { t: RELOJ },
    vertexShader: `attribute vec3 iPos,iTam;varying vec2 vUv;varying float vS;void main(){vUv=uv;vS=iTam.z;vec4 c=modelViewMatrix*vec4(iPos,1.);vec3 up=normalize((viewMatrix*vec4(0.,1.,0.,0.)).xyz);c.xyz+=vec3(1.,0.,0.)*position.x*iTam.x+up*position.y*iTam.y;gl_Position=projectionMatrix*c;}`,
    fragmentShader: `uniform float t;varying vec2 vUv;varying float vS;${RUIDO}\n${LLAMA}${SALIDA}`,
  });
  return listo(new THREE.Mesh(g, m), 3);
}
function haloFuego(): THREE.Object3D {
  const R = 0.163, g = ruedas([
    { r0: R - 0.010, r1: R + 0.062, k: [1, 0, 0, 0] },
    { r0: R - 0.014, r1: R + 0.034, z0: -0.012, z1: 0.03, k: [0.45, 3.7, 0, 0] },
    { r0: R - 0.014, r1: R + 0.034, z0: 0.012, z1: -0.03, k: [0.45, 8.1, 0, 0] },
  ]);
  // el aro de lava va en la misma geometría (k.z = 1)
  const aro = new THREE.TorusGeometry(R, 0.0036, 6, 72), n0 = g.attributes.position.count, na = aro.attributes.position.count;
  const P = [...g.attributes.position.array, ...aro.attributes.position.array], U = [...g.attributes.uv.array, ...aro.attributes.uv.array];
  const K = [...g.attributes.k.array]; for (let i = 0; i < na; i++) K.push(1, 0, 1, 0);
  const I = [...g.index!.array, ...Array.from(aro.index!.array, (i) => i + n0)];
  const o = lamina(armar(P, U, K, I), `void main(){
 if(vK.z>.5){float n=fbm(vP.xy*34.+t*.5);gl_FragColor=vec4(mix(vec3(1.7,.42,.03),vec3(2.6,1.35,.42),n),1.);}
 else{float a=vUv.x*6.28318,y=(vUv.y-.14)/.86;vec2 d=vec2(cos(a),sin(a));float n=fbm(d*(3.6+vUv.y*1.5-t*.62)+vK.y),n2=fbm(d*(9.+vUv.y*4.-t*1.7)+vK.y*2.),le=.03+2.3*pow(n,2.8)*(.5+1.*n2);
 float f=y>0.?1.-y/le:1.+y/.13;f=clamp(f*1.7,0.,1.);f*=smoothstep(1.,.86,vUv.y)*smoothstep(0.,.10,vUv.y);float h=clamp(f*1.25-n2*max(y,0.)*.9,0.,1.);vec3 c=mix(vec3(.50,.03,.0),vec3(1.25,.24,.01),smoothstep(.02,.45,h));c=mix(c,vec3(2.3,1.15,.28),smoothstep(.45,.95,h));float al=smoothstep(0.,.35,h);gl_FragColor=vec4(c*al,al*.85)*vK.x;}`);
  o.position.set(0, 0.135, 0.120);
  return o;
}

// ---------- Aire ----------
function haloAire(): THREE.Object3D {
  const R = 0.168, o = lamina(ruedas([
    { r0: R - 0.030, r1: R + 0.036, k: [1.1, 0, 1, 1.35] },
    { r0: R - 0.012, r1: R + 0.020, z0: -0.018, z1: 0.012, k: [-1.6, 4.2, 0.5, 0.9] },
    { r0: R - 0.022, r1: R + 0.044, z0: 0.016, z1: -0.006, k: [0.8, 8.7, 0.25, 0.75] },
  ]), `void main(){float a=vUv.x*6.28318,u=vUv.y,ve=vK.x,s=vK.y;vec2 d=vec2(cos(a+t*ve),sin(a+t*ve));
 float w=u+.05*sin(a*2.+s+t*.6)+.03*sin(a*3.-t*.9),l=0.;for(int i=0;i<4;i++){float k=float(i),n=vn(d*2.2+vec2(k*7.3+s,k*3.1)),c=.24+.17*k+.05*sin(a+k*2.+s);l+=exp(-pow((w-c)/(.012+.030*vn(d*1.7+k*5.)),2.))*smoothstep(.30,.72,n+.18*sin(a-t*ve*.5+k));}
 float n=exp(-pow((u-.42)/.10,2.))*.55*(.7+.3*vn(d*4.));float b=smoothstep(0.,.12,u)*smoothstep(1.,.80,u);float f=(l*.85+n*vK.z)*b;vec3 c=mix(vec3(.10,.50,.86),vec3(.72,.95,1.),clamp(f,0.,1.));gl_FragColor=vec4(c*f*vK.w,clamp(f*.62,0.,.9));`);
  o.position.set(0, 0.146, 0.100);
  return o;
}
/** El núcleo del pecho de Aire es el ojo de un ciclón. */
function ojo(): THREE.Object3D {
  const m = new THREE.ShaderMaterial({
    ...CAPA, uniforms: { t: RELOJ }, vertexShader: "varying vec2 q;void main(){q=position.xy/.057;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
    fragmentShader: `uniform float t;varying vec2 q;${RUIDO}\nvoid main(){float r=length(q),a=atan(q.y,q.x),g=a+log(r+.06)*2.6+t*2.4;float n=fbm(vec2(cos(g),sin(g))*1.6+r*3.-t*.3);float b=pow(.5+.5*sin(g*3.+n*2.4),3.);float m=smoothstep(1.,.62,r)*smoothstep(.10,.30,r);vec3 c=mix(vec3(.02,.34,.90),vec3(.36,.80,1.),b);float al=m*(.30+.70*b);gl_FragColor=vec4(c*al*1.05,al*.92);${SALIDA}`,
  });
  return listo(new THREE.Mesh(new THREE.CircleGeometry(0.057, 32).rotateY(Math.PI), m), 3);
}

// ---------- Agua ----------
function haloAgua(): THREE.Object3D {
  const R = 0.156, P: number[] = [], N: number[] = [], U: number[] = [], K: number[] = [], I: number[] = [];
  const mete = (g: THREE.BufferGeometry, k: number[], e = 1) => { const b = P.length / 3, p = g.attributes.position; for (let i = 0; i < p.count; i++) { P.push(p.getX(i) * e, p.getY(i) * e, p.getZ(i) * e); U.push(0, 0); K.push(...k); } N.push(...g.attributes.normal.array); for (const i of g.index!.array) I.push(i + b); };
  for (let c = 0; c < 3; c++) mete(new THREE.TorusGeometry(R, 0.0068, 8, 112), [c, 0, 0, 0]);
  const gotas = [[0.35, 0.180, 0.0052], [0.62, 0.186, 0.0034], [2.45, 0.181, 0.0048], [2.75, 0.187, 0.0032], [1.1, 0.183, 0.0036], [2.02, 0.183, 0.0036], [-0.30, 0.183, 0.0040], [3.45, 0.183, 0.0040]];
  const bola = new THREE.SphereGeometry(1, 10, 7);
  gotas.forEach(([a, r, s], i) => mete(bola, [3, a, r, i], s));
  const g = armar(P, U, K, I); g.setAttribute("normal", new THREE.Float32BufferAttribute(N, 3));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 0.22);
  const m = new THREE.MeshStandardMaterial({ color: 0x0d62c8, roughness: 0.07, metalness: 0, envMapIntensity: 2.2, transparent: true });
  m.onBeforeCompile = (s) => {
    s.uniforms.tH = RELOJ;
    s.vertexShader = "uniform float tH;attribute vec4 k;varying vec3 vO;varying float vG,vC;\n" + s.vertexShader.replace("#include <begin_vertex>", `#include <begin_vertex>
 vO=position;vC=k.x;vG=0.;if(k.x<2.5){float an=atan(position.y,position.x),fa=an*4.+k.x*2.0944+tH*.9;vG=an;vec3 ra=vec3(cos(an),sin(an),0.);float gr=.78+.30*sin(an*3.+k.x*1.7-tH*1.4)+.12*sin(an*11.+tH*2.6);transformed=ra*(${R}+.0072*cos(fa))+(position-ra*${R})*gr+vec3(0.,0.,.0072*sin(fa));}
 else{float r=k.z+.004*sin(tH*1.7+k.w*1.9);transformed=position+vec3(cos(k.y)*r,sin(k.y)*r+.003*sin(tH*2.3+k.w),.004);}`);
    s.fragmentShader = `uniform float tH;varying vec3 vO;varying float vG,vC;${RUIDO}\n` + s.fragmentShader.replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
 {vec2 q=vec2(vG*16.-tH*1.6,vO.z*150.);float e=.06,n0=fbm(q);normal=normalize(normal+vec3(fbm(q+vec2(e,0.))-n0,fbm(q+vec2(0.,e))-n0,0.)*2.2);}`).replace("#include <opaque_fragment>", `
 {float fr=pow(clamp(1.-abs(dot(normalize(vViewPosition),normal)),0.,1.),1.7),n=fbm(vec2(vG*9.-tH*1.2,vO.z*90.+vC)),ve=smoothstep(.50,.66,n)*(1.-smoothstep(.66,.82,n));outgoingLight=outgoingLight*1.15+vec3(.02,.16,.34)+vec3(.12,.66,1.)*fr*.9+vec3(.45,.95,1.)*ve*.85;diffuseColor.a=clamp(.42+fr*.55+ve*.4,0.,.97);}
#include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => "halo-agua";
  const o = listo(new THREE.Mesh(g, m), 2);
  o.position.set(0, 0.150, 0.138);
  return o;
}
/** Agua viva de la corona: la lámina ondula, las gotas suben y bajan y el borde refleja. */
function materialCorona(): THREE.Material {
  const m = new THREE.MeshStandardMaterial({ color: 0x063a9a, roughness: 0.11, metalness: 0, envMapIntensity: 1.9, transparent: true, side: THREE.DoubleSide });
  m.onBeforeCompile = (s) => {
    s.uniforms.tA = RELOJ;
    s.vertexShader = "uniform float tA;varying vec3 vO;varying vec2 vS;\n" + s.vertexShader.replace("#include <begin_vertex>", `#include <begin_vertex>
 vO=position;vS=uv;float kA=smoothstep(.08,1.,uv.y),an=atan(abs(position.x),-position.z);transformed.y+=kA*.0032*sin(tA*2.3-an*2.)-step(1.1,uv.y)*.004*(.5-.5*sin(tA*2.9-an*3.));transformed.xz*=1.+kA*.028*sin(tA*1.9+an*3.);`);
    s.fragmentShader = `uniform float tA;varying vec3 vO;varying vec2 vS;${RUIDO}\n` + s.fragmentShader.replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
 {float an=atan(abs(vO.x),-vO.z);vec2 q=vec2(an*7.,vS.y*4.5-tA*.9);float e=.06,n0=fbm(q);normal=normalize(normal+vec3(fbm(q+vec2(e,0.))-n0,fbm(q+vec2(0.,e))-n0,0.)*2.4);}`).replace("#include <opaque_fragment>", `
 {float an=atan(abs(vO.x),-vO.z),fr=pow(clamp(1.-abs(dot(normalize(vViewPosition),normal)),0.,1.),2.),n=fbm(vec2(an*6.,vS.y*4.-tA*1.1)),ve=smoothstep(.56,.70,n)*(1.-smoothstep(.70,.84,n)),pu=smoothstep(.45,1.,vS.y);
 outgoingLight=outgoingLight*1.25+vec3(.10,.62,1.)*fr*.75+vec3(.25,.85,1.)*(ve*.35+pu*.10);
 diffuseColor.a=clamp(.24+fr*.70+ve*.22+pu*.18+dot(outgoingLight,vec3(.18)),0.,.97);}
#include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => "corona-agua";
  return m;
}

// ---------- Tierra ----------
/** Doce cristalitos de luz verde que dan vueltas alrededor del disco tallado (que va en el cuerpo). */
function haloTierra(): THREE.Object3D {
  const q = new THREE.OctahedronGeometry(1), P: number[] = [], U: number[] = [], K: number[] = [], I: number[] = [], p = q.attributes.position;
  for (let i = 0; i < 12; i++) for (let j = 0; j < p.count; j++) { I.push(P.length / 3); P.push(p.getX(j), p.getY(j), p.getZ(j)); U.push(0, 0); K.push(i, 0, 0, 0); }
  const g = armar(P, U, K, I); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 0.21);
  const m = new THREE.ShaderMaterial({
    transparent: true, uniforms: { t: RELOJ },
    vertexShader: "uniform float t;attribute vec4 k;void main(){float i=k.x,r=.185+.012*sin(t*.7+i*1.7),b=i*2.4+t*.10;vec3 p=position*(.0012+.0010*(.5+.5*sin(t*1.6+i*2.3)))+vec3(cos(b)*r,sin(b)*r,.012*sin(t*.9+i));gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);}",
    fragmentShader: `void main(){gl_FragColor=vec4(.25,1.5,.55,.8);${SALIDA}`,
  });
  const o = listo(new THREE.Mesh(g, m), 3);
  o.position.set(0, 0.140, 0.146);
  return o;
}

// ---------- Montaje ----------
const vuelta = (q: Uno, d0: number, d1: number, y0: number, y1: number, z = 1) => { const a = q() * 6.283, d = d0 + q() * d1; return [Math.cos(a) * d, y0 + q() * y1, Math.sin(a) * d * z]; };

export interface Efectos {
  /** Colgados de la cabeza y del pecho. */
  cabeza: THREE.Object3D[]; pecho: THREE.Object3D[];
  /** Los pequeños (chispas, gotas, polvo): solo se ven de cerca. */
  menudos: THREE.Object3D[];
}
export interface DatosEfectos { llamas: number[][] | null; nucleo: number[]; corona: THREE.BufferGeometry | null }

function crea(id: string, d: DatosEfectos): Efectos {
  const cabeza: THREE.Object3D[] = [], pecho: THREE.Object3D[] = [], menudos: THREE.Object3D[] = [];
  // las motas del torso nacen alrededor del centro de los hombros
  const alPecho = (o: THREE.Object3D) => { o.position.set(0, 0.2674, 0.0283); pecho.push(o); menudos.push(o); };
  const CHISPA = "float f=(1.-d)*smoothstep(0.,.1,vV)*(1.-vV);gl_FragColor=vec4(vec3(1.,.42+.3*(1.-vV),.08)*f*2.6,f);";
  if (id === "fuego") {
    const L = d.llamas ?? [];
    cabeza.push(haloFuego());
    if (L.length) {
      const ch = motas(26, { vida: 1.7, tam: 0.006, radio: 0.6, origen: (q) => { const l = L[Math.floor(q() * L.length)]; return [l[0] + (q() - 0.5) * 0.05, l[1] + 0.05, l[2]]; }, mueve: "return o+vec3(sin(k*7.+z.y*6.)*.03,k*(.16+.2*z.z),cos(k*6.+z.z*6.)*.03+k*.05);", color: CHISPA });
      cabeza.push(llamas(L), ch); menudos.push(ch);
    }
    alPecho(motas(46, { vida: 2.4, tam: 0.0075, radio: 0.8, origen: (q) => { const a = q() * 6.283, e = 0.1 + q() * 0.2; return [Math.cos(a) * e, -0.45 + q() * 0.5, Math.sin(a) * e * 0.8]; }, mueve: "return o+vec3(sin(k*7.+z.y*6.)*.04,k*(.25+.3*z.z),cos(k*6.+z.z*6.)*.04);", color: CHISPA }));
  } else if (id === "aire") {
    const o = ojo();
    o.position.set(0, d.nucleo[1], d.nucleo[2] - 0.012);
    cabeza.push(haloAire()); pecho.push(o);
  } else if (id === "agua") {
    cabeza.push(haloAgua());
    if (d.corona) cabeza.push(listo(new THREE.Mesh(d.corona, materialCorona()), 2));
    alPecho(motas(38, { vida: 2.2, tam: 0.008, radio: 1, suma: false, origen: (q) => vuelta(q, 0.17, 0.06, -0.55, 0.3, 0.75), mueve: "return o-vec3(0.,k*k*.3,0.);", color: "vec3 N=vec3(p.x,-p.y,sqrt(1.-d));float s=pow(max(dot(N,normalize(vec3(-.45,.6,.65))),0.),22.)*1.8,fr=pow(1.-N.z,1.6);gl_FragColor=vec4(vec3(.02,.2,.5)+vec3(.3,.75,1.)*(fr+s),(.35+fr*.65+s)*smoothstep(0.,.1,vV)*smoothstep(1.,.85,vV));" }));
  } else if (id === "tierra") {
    const h = haloTierra(); cabeza.push(h); menudos.push(h);
    alPecho(motas(34, { vida: 3.6, tam: 0.007, radio: 0.9, origen: (q) => vuelta(q, 0.2, 0.18, -0.5, 0.6), mueve: "return o+vec3(sin(k*5.+z.y*6.)*.04,k*.25,cos(k*4.+z.z*6.)*.04);", color: "float f=(1.-d)*sin(vV*3.14159);gl_FragColor=vec4(vec3(.35,1.,.3)*f*1.3,f);" }));
  }
  return { cabeza, pecho, menudos };
}

const molde = new Map<string, Efectos>();
/** Efectos de un dios para un personaje: copias ligeras que comparten geometría y material. */
export function efectosDios(id: string, d: DatosEfectos): Efectos {
  let m = molde.get(id);
  if (!m) molde.set(id, (m = crea(id, d)));
  const copia = new Map<THREE.Object3D, THREE.Object3D>();
  const de = (o: THREE.Object3D) => { let c = copia.get(o); if (!c) { c = o.clone(); c.onBeforeRender = o.onBeforeRender; copia.set(o, c); } return c; };
  return { cabeza: m.cabeza.map(de), pecho: m.pecho.map(de), menudos: m.menudos.map(de) };
}
