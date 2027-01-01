// Sombreadores de «Selva Profunda»: luz compartida (sol con sombra fija, luz del ambiente ya calculada, zonas y
// bruma) y un material para cada cosa: plantas, rocas y troncos, terreno, ruinas, agua, cascadas y cielo.

/** Tamaño de la rejilla de luz: suelo cada metro; aire cada 4 m en siete alturas sobre el suelo. */
export const LUZ = { nx: 393, ny: 293, mx: 99, my: 74, na: 7, x0: -196, y0: -156 };

const LUGAR = `
precision highp sampler3D; precision highp sampler2DArray;
uniform sampler2D tBase; uniform sampler3D tArr, tAba; uniform vec3 uZonaC[5], uZonaP[5];
// dónde cae un punto dentro del volumen de luz: plano cada 4 m y altura sobre el suelo
vec3 lugar(vec3 p){ vec2 q = vec2(p.x + 196., 156. - p.z); float h = p.y - texture(tBase, (q + .5) / vec2(393., 293.)).r - 10.;
  float k = clamp((h - .6) / 1.6, 0., 1.) + clamp((h - 2.2) / 2.8, 0., 1.) + clamp((h - 5.) / 5., 0., 1.) + clamp((h - 10.) / 8., 0., 1.) + clamp((h - 18.) / 11., 0., 1.) + clamp((h - 29.) / 14., 0., 1.);
  return vec3((q * .25 + .5) / vec2(99., 74.), (k + .5) / 7.); }
vec3 umbria(vec3 c){ float l = dot(c, vec3(.3, .6, .1)); return mix(c, l * vec3(1.02, 1.03, .84), .6) * (1. + .9 * exp(-l * 9.)) + vec3(.0062, .0066, .0050); }
vec4 luzArr(vec3 w){ vec4 c = texture(tArr, w); return vec4(umbria(c.rgb * c.rgb * 4.), c.a); }
vec3 luzAba(vec3 w){ vec3 c = texture(tAba, w).rgb; return umbria(c * c * 4.); }
vec3 luzZona(vec3 p, vec3 n){ vec3 s = vec3(0.); for (int i = 0; i < 5; i++) { vec3 d = uZonaP[i] + vec3(0., 5.5, 0.) - p; float q = dot(d, d); if (q < 2200.) s += uZonaC[i] * max(.4 + .6 * dot(n, d * inversesqrt(q)), 0.) * smoothstep(2200., 500., q) * 9. / (q + 22.); } return s; }
`;

/** Copias: lugar, giro y tamaño de cada planta o roca, y desvanecido según la distancia. */
const COPIA = `
attribute vec4 aP, aQ; uniform float uE; uniform vec4 uR; uniform vec3 uOjo;
vec3 gira(vec4 q, vec3 v){ return v + 2. * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
`;
const VIENTO = `
uniform float uT;
vec3 viento(vec3 p, vec3 o, float w, float s){ float f = o.x * .11 + o.z * .09; float a = sin(uT * .9 + f) * .6 + sin(uT * 2.1 + f * 2.3) * .25; return p + vec3(a, -.15 * abs(a), a * .55) * w * w * .16 * s + vec3(sin(uT * 3.7 + p.x * 2.1 + p.y), 0., cos(uT * 3.1 + p.z * 2.3)) * w * .012; }
`;

const FRAG = `
#include <packing>
uniform vec3 uS, uSC, uFa, uFs, uF; uniform float uAmb; uniform sampler2D tPano, tRui;
float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }
#ifdef SOMBRA
uniform sampler2D tSom; uniform mat4 uSM; uniform float uSomT;
float pS(vec2 u, float z){ return step(z, unpackRGBAToDepth(texture2D(tSom, u))); }
float cuatro(vec2 u, float z){ vec2 f = u / uSomT - .5, i = floor(f); f -= i; u = (i + .5) * uSomT; vec2 e = vec2(uSomT, 0.); return mix(mix(pS(u, z), pS(u + e.xy, z), f.x), mix(pS(u + e.yx, z), pS(u + e.xx, z), f.x), f.y); }
float sombraSol(vec3 p, float cerca){ vec3 c = (uSM * vec4(p, 1.)).xyz; if (c.x < 0. || c.y < 0. || c.x > 1. || c.y > 1.) return 1.; c.z -= .0005;
#ifdef FINA
  if (cerca > .5) { float e = uSomT * 1.1; return (cuatro(c.xy + vec2(-e, -e * .4), c.z) + cuatro(c.xy + vec2(e * .4, -e), c.z) + cuatro(c.xy + vec2(e, e * .4), c.z) + cuatro(c.xy + vec2(-e * .4, e), c.z)) * .25; }
#endif
  return cuatro(c.xy, c.z); }
#endif
vec3 cieloE(vec3 d, float l){ float la = asin(clamp(d.y, -1., 1.)) * 57.29578; vec3 c = textureLod(tPano, vec2(atan(d.x, -d.z) * .1591549 + .5, 1. - clamp((60. - la) / 90., .004, .996)), l).rgb; c = c * c * 2.5; return mix(c, vec3(.52, .66, .80), smoothstep(38., 66., la)); }
// bruma más densa cerca del suelo, clara hacia el sol
vec3 bruma(vec3 c, vec3 p){ vec3 r = p - cameraPosition; float d = length(r); vec3 v = r / d; float q = clamp(r.y / uF.y, -6., 6.); float e = min(exp(-(cameraPosition.y - 12.) / uF.y), 1.6) * (abs(q) < .01 ? 1. : (1. - exp(-q)) / q);
  float a = 1. - exp(-(uF.x * e + uF.z) * d); float mu = max(dot(v, uS), 0.); vec3 k = mix(uFa, vec3(.50, .62, .62), smoothstep(30., 260., d)) + uFs * (.35 + 1.5 * pow(mu, 6.)) * smoothstep(0., 50., d); return mix(c, k, min(a, .96)); }
vec3 perturba(vec3 N, vec3 p, vec2 u, vec2 n){ vec3 q0 = dFdx(p), q1 = dFdy(p); vec2 s0 = dFdx(u), s1 = dFdy(u); vec3 a = cross(q1, N), b = cross(N, q0); vec3 T = a * s0.x + b * s1.x, B = a * s0.y + b * s1.y; float d = max(dot(T, T), dot(B, B)); float e = d == 0. ? 0. : inversesqrt(d); return normalize(N + (T * n.x - B * n.y) * e * (gl_FrontFacing ? 1. : -1.)); }
vec3 luzDe(vec3 al, vec3 n, vec3 v, float ru, float me, vec3 amb, float sol, vec3 zo, float oc){
  ru = clamp(ru, .08, 1.); float nl = max(dot(n, uS), 0.), nv = max(dot(n, v), .03); vec3 h = normalize(uS + v); float nh = max(dot(n, h), 0.), vh = max(dot(v, h), 0.);
  float a = ru * ru, a2 = a * a, q = nh * nh * (a2 - 1.) + 1., D = a2 / (3.14159 * q * q), k = (ru + 1.) * (ru + 1.) * .125, G = .25 / ((nl * (1. - k) + k) * (nv * (1. - k) + k));
  vec3 f0 = mix(vec3(.04), al, me), F = f0 + (1. - f0) * pow(1. - vh, 5.), df = al * (1. - me);
  vec3 c = (df * .3183 + min(D * G, 6.) * F) * uSC * nl * sol; vec3 Fe = f0 + (max(vec3(1. - ru), f0) - f0) * pow(1. - nv, 5.); float ab = clamp(dot(amb, vec3(.9)), 0., 1.);
  vec3 r = reflect(-v, n); vec3 en = mix(amb * 1.1, cieloE(r, ru * 7.) * ab, clamp(r.y * 1.5 + .2, 0., 1.)); return c + (df * (amb + zo) + Fe * (en + zo * .5) * .8) * oc; }
void sale(vec3 c, vec3 p){ c = max(mix(vec3(dot(c, vec3(.25, .65, .1))), c, 1.16), 0.); gl_FragColor = vec4(min(bruma(c, p), vec3(20.)), 1.);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}
`;

/** Plantas: láminas con luz que las atraviesa. */
export const PLANTA = {
  v: `${LUGAR}${COPIA}${VIENTO}
attribute float aW; uniform float uAlto; varying vec2 vU; flat varying float vC; varying vec3 vP, vN, vZ, vTi; varying vec4 vA; varying vec3 vB; varying vec2 vF; varying float vD, vO;
void main(){ vec3 o = aP.xyz / 128. - vec3(256., 64., 256.); float s = aP.w / 4096., d = distance(o, uOjo); vF = vec2(smoothstep(uR.z, uR.w, d), uR.y > 0. ? smoothstep(uR.x, uR.y, d) : 1.);
  if (vF.x >= 1. || vF.y <= 0.) { gl_Position = vec4(2., 2., 2., 1.); return; }
  vec4 q = normalize(aQ); vec3 l = position * uE; float c = floor(aW / 4096. + 1e-3), w = (aW - c * 4096.) / 4095.; vC = c; vec3 p = viento(o + gira(q, l * s), o, w, s);
  vN = gira(q, normal); vP = p; vU = uv; vD = distance(p, uOjo); vec3 g = lugar(p); vA = luzArr(g); vB = luzAba(g); vZ = luzZona(p, normalize(p - o + vec3(0., 1., 0.)));
  float h = fract(sin(dot(o.xz, vec2(12.9898, 78.233))) * 43758.5453), h2 = fract(h * 57.31); vTi = mix(vec3(.84, .9, .8), vec3(1.16, 1.1, .92), h) * (.86 + .28 * h2);
  vO = uAlto > 0. ? mix(.38, 1., smoothstep(0., .75, l.y / uAlto)) : 1.; gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.); }`,
  f: `precision highp sampler2DArray; uniform sampler2DArray tF, tFn; uniform float uTras, uSua;
varying vec2 vU; flat varying float vC; varying vec3 vP, vN, vZ, vTi; varying vec4 vA; varying vec3 vB; varying vec2 vF; varying float vD, vO;
${FRAG}
void main(){ float g = ign(gl_FragCoord.xy); if (g >= 1. - vF.x || g < 1. - vF.y) discard;
  // las copas lejanas son láminas: la que se ve de canto se desvanece
  if (uSua > .7 && g > smoothstep(.07, .30, abs(dot(normalize(cross(dFdx(vP), dFdy(vP))), normalize(cameraPosition - vP))))) discard;
  vec4 t = texture(tF, vec3(vU, vC)); vec2 a = dFdx(vU) * 2048., b = dFdy(vU) * 2048.; float m = max(0., .5 * log2(max(dot(a, a), dot(b, b)))); if (t.a * (1. + m * .2) < .42) discard;
  vec3 N = normalize(vN); if (!gl_FrontFacing) N = -N; vec3 V = normalize(cameraPosition - vP);
#ifdef DETALLE
  if (vD < DETALLE) { vec2 n = texture(tFn, vec3(vU, vC)).ra * 2. - 1.; N = normalize(mix(N, perturba(N, vP, vU, n), smoothstep(DETALLE, DETALLE * .6, vD))); }
#endif
  float sol = vA.a;
#ifdef SOMBRA
  sol = mix(sombraSol(vP + uS * .3, 0.), vA.a, max(uSua, smoothstep(70., 130., vD) * .8));
#endif
  float ho = smoothstep(-.02, .03, t.g - max(t.r * .92, t.b * 1.1)); vec3 al = t.rgb * mix(vec3(1.), vTi * (vC < .5 || vC > 2.5 ? vec3(.62, .60, .55) : vec3(.86, .84, .8)), ho); vec3 am = mix(vB * .72, vA.rgb * 1.12, smoothstep(-.9, 1., N.y + dot(N.xz, uS.xz) * .35)) * uAmb; float nl = dot(N, uS);
  float ma1 = texture2D(tRui, vU * 7. + vTi.xy * 3.).r, ma2 = texture2D(tRui, vU * 29.).r; al = max(mix(vec3(dot(al, vec3(.3, .6, .1))), al, mix(1., 1.16, ho)), 0.) * mix(1., (.60 + .64 * ma1) * (.84 + .32 * ma2), ho * .9); al = mix(al, al * vec3(1.45, 1.04, .5), ho * smoothstep(.55, .8, ma1) * .6);
  vec3 tr = al * mix(vec3(.25), vec3(1.15, 1.6, .38), ho) * uTras;
  vec3 c = al * .3183 * uSC * sol * max(nl, 0.) + tr * .3183 * uSC * sol * (max(-nl, 0.) * .9 + .22 + .5 * pow(max(dot(-V, uS), 0.), 4.)) + (al * (am + vZ) + tr * (vA.rgb * uAmb * .3 + vZ * .25)) * vO;
  vec3 H = normalize(uS + V); float nv = max(dot(N, V), 0.), bri = ho * smoothstep(60., 20., vD); c += uSC * sol * pow(max(dot(N, H), 0.), 30.) * .034 * bri * step(0., nl) + (vA.rgb * uAmb * .5 + vZ * .2) * (.03 + .22 * pow(1. - nv, 5.)) * vO * bri;
  sale(c, vP); }`,
};

const TEJAS = `
uniform sampler2DArray tT, tTn;
vec3 musgoC(vec2 u, float n){ float g = dot(texture(tT, vec3(u / 1.7, 5.)).rgb, vec3(.3, .6, .1)) * .7 + texture2D(tRui, u * .83).b * .18; return mix(vec3(.007, .013, .004), mix(vec3(.052, .088, .020), vec3(.100, .118, .030), smoothstep(.35, .68, n)), smoothstep(.07, .34, g)); }
vec2 plano(vec3 p, vec3 n){ vec3 a = abs(n); return a.y > .62 ? p.xz : a.x > a.z ? vec2(p.z, -p.y) : vec2(p.x, -p.y); }
`;
/** Rocas, paredes, troncos caídos, árboles gigantes, ramas y raíces: foto propia y musgo donde miran hacia arriba. */
export const SOLIDO = {
  v: `${LUGAR}${COPIA}
uniform vec4 uUv; varying vec2 vU, vF; varying vec3 vP, vN, vB, vO; varying vec4 vA; varying float vD;
void main(){
#ifdef SUELTO
  vec3 p = position * uE, o = p; vF = vec2(0., 1.); vN = normal; vO = vec3(0., 0., 1.);
#else
  vec3 o = aP.xyz / 128. - vec3(256., 64., 256.); float s = aP.w / 4096., d = distance(o, uOjo); vF = vec2(smoothstep(uR.z, uR.w, d), uR.y > 0. ? smoothstep(uR.x, uR.y, d) : 1.);
  if (vF.x >= 1. || vF.y <= 0.) { gl_Position = vec4(2., 2., 2., 1.); return; }
  vec4 q = normalize(aQ); vec3 p = o + gira(q, position * uE * s); vN = gira(q, normal); vO = vec3(o.xz, p.y - o.y);
#endif
  vP = p; vU = uUv.xy + uv * uUv.zw; vD = distance(p, uOjo); vec3 g = lugar(p + vN * .4); vA = luzArr(g); vB = luzAba(g); gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.); }`,
  f: `${LUGAR}
varying vec2 vU, vF; varying vec3 vP, vN, vB, vO; varying vec4 vA; varying float vD;
${FRAG}${TEJAS}
#ifndef CORTEZA
uniform sampler2DArray tR, tRn; uniform float uCapa;
#endif
void main(){ float g = ign(gl_FragCoord.xy); if (g >= 1. - vF.x || g < 1. - vF.y) discard; vec3 N = normalize(vN), V = normalize(cameraPosition - vP), G = N; vec2 w = plano(vP, G); float n1 = texture2D(tRui, w * .061).r, n2 = texture2D(tRui, w * .21 + .37).g; vec3 al; float ru, oc = 1.; vec2 n;
#ifdef CORTEZA
  { vec4 t = texture(tT, vec3(vU, 6.)); al = t.rgb; ru = .88; n = texture(tTn, vec3(vU, 6.)).ra * 2. - 1.; oc = mix(.45, 1., smoothstep(.15, .7, t.a)); al *= mix(.75, 1.12, n1); al = mix(al, vec3(.17, .18, .145), smoothstep(.5, .7, n2) * .42); }
#else
  { vec4 t = texture(tR, vec3(vU, uCapa)); al = t.rgb; ru = t.a; n = texture(tRn, vec3(vU, uCapa)).ra * 2. - 1.; if (vD < 30.) { vec2 u = w * .45; float k = smoothstep(30., 12., vD); n += (texture(tTn, vec3(u, 4.)).ra * 2. - 1.) * .55 * k; al *= mix(1., .55 + .9 * texture(tT, vec3(u, 4.)).a, k * .7); } }
#endif
  N = perturba(N, vP, vU, n);
#ifdef CORTEZA
  float m = max(smoothstep(.2, .62, G.y + (n1 - .5) * 2.), mix(.3, 1., smoothstep(16., 2., vO.z)) * smoothstep(.48, .64, n1 * .65 + n2 * .35)) * .86;
#else
  float m = smoothstep(.42, .82, G.y + N.y * .15 + (n1 - .5) * 1.9 + (n2 - .5) * .5);
#endif
  vec3 mu = musgoC(w, n2); al = mix(al, mu, m); ru = mix(ru, .95, m); oc = mix(oc, 1., m * .6);
  vec3 am = (mix(vB, vA.rgb, N.y * .5 + .5) + .008) * uAmb; float sol = vA.a;
#ifdef SOMBRA
  sol = sombraSol(vP + G * .12 + uS * .10, step(vD, 45.));
#endif
  sale(luzDe(al, N, V, ru, 0., am, sol, luzZona(vP, N), oc), vP); }`,
};

/** Terreno: hojarasca, barro, camino de adoquín con musgo, tierra y roca según la cuesta, el camino y la humedad. */
export const TERRENO = {
  v: `#ifdef REJILLA
uniform sampler2D tAlt; attribute vec2 aO; uniform float uPaso;
#endif
uniform float uE; varying vec3 vP, vN;
void main(){
#ifdef REJILLA
  vec2 k = min(aO + position.xz * uPaso, vec2(392., 292.)); float h = texelFetch(tAlt, ivec2(k + .5), 0).r; vP = vec3(k.x - 196., h - position.y, k.y - 136.); vN = vec3(0., 1., 0.);
#else
  vP = position * uE; vN = normal;
#endif
  gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.); }`,
  f: `${LUGAR}
uniform sampler2D tLuzS, tMas, tNor; varying vec3 vP, vN;
${FRAG}${TEJAS}
vec3 gA; vec2 gN; float gW, gH;
void suma(float w, vec2 u, float k, vec2 gx, vec2 gy, float lejos){ if (w < .02) return; vec4 t = textureGrad(tT, vec3(u, k), gx, gy); float p = w * w * (.15 + t.a * t.a * 2.); gA += t.rgb * p; gH += t.a * p; if (lejos < 1.) gN += (textureGrad(tTn, vec3(u, k), gx, gy).ra * 2. - 1.) * p; gW += p; }
void main(){ vec3 V = cameraPosition - vP; float d = length(V); V /= d; vec2 x = vP.xz;
#ifdef REJILLA
  vec2 nn = texture2D(tNor, (x + vec2(196.5, 136.5)) / vec2(393., 293.)).rg * 2. - 1.; vec3 N = normalize(vec3(nn.x, sqrt(max(1. - dot(nn, nn), .02)), nn.y));
  vec2 q = vec2(x.x + 196., 156. - x.y); vec4 ma = texture2D(tMas, (q * 2. + .5) / vec2(785., 585.)); vec3 est = texture2D(tLuzS, (q + .5) / vec2(393., 293.)).rgb; est = umbria(est * est * 4.); float cam = ma.r, hum = ma.g, sol = ma.b;
#else
  vec3 N = normalize(vN); vec3 g3 = lugar(vP + vec3(0., 1., 0.)); vec4 a4 = luzArr(g3); vec3 est = a4.rgb; float cam = 0., hum = 0., sol = a4.a;
#endif
  vec2 dx = dFdx(x), dy = dFdy(x); float ng = texture2D(tRui, x * .0151).r, nm = texture2D(tRui, x * .083).g, nc = texture2D(tRui, x * .043 + .3).b, nf = texture2D(tRui, x * .31).a, lejos = step(70., d);
  float esc = 1. - smoothstep(.60, .74, N.y + (nm - .5) * .5), ca = smoothstep(.35, .7, cam + (nm - .5) * .8) * (1. - esc * .8), mu = smoothstep(.47, .60, ng) * .8, ba = smoothstep(.4, .62, nm), ad = 1. - smoothstep(.46, .62, nc);
  gA = vec3(0.); gN = vec2(0.); gW = 1e-4; gH = 0.; float fo = (1. - ca) * (1. - esc);
  suma(fo * (1. - mu) * (1. - ba), x / 2.6, 0., dx / 2.6, dy / 2.6, lejos); suma(fo * (1. - mu) * ba, x / 2.9, 1., dx / 2.9, dy / 2.9, lejos); suma(ca * ad, x / 2.4, 2., dx / 2.4, dy / 2.4, lejos); suma(ca * (1. - ad), x / 2.6, 3., dx / 2.6, dy / 2.6, lejos);
  float wm = fo * mu + .001; if (wm > .02) { float p = wm * wm * .9; gA += musgoC(x, nm) * p; gN += (textureGrad(tTn, vec3(x / 1.7, 5.), dx / 1.7, dy / 1.7).ra * 2. - 1.) * p; gW += p; gH += .6 * p; }
  vec3 al = gA / gW; vec2 n2 = gN / gW; float al_ = gH / gW; vec3 Nt = normalize(vec3(N.x + n2.x, N.y, N.z + n2.y));
  if (esc > .02) { vec3 b = pow(abs(N), vec3(4.)); b /= b.x + b.y + b.z; vec2 u1 = vec2(vP.z, -vP.y) / 7., u2 = vec2(vP.x, -vP.y) / 7.; vec4 r1 = texture(tT, vec3(u1, 4.)), r2 = texture(tT, vec3(u2, 4.)); vec2 m1 = texture(tTn, vec3(u1, 4.)).ra * 2. - 1., m2 = texture(tTn, vec3(u2, 4.)).ra * 2. - 1.; float kx = b.x / max(b.x + b.z, 1e-3); vec4 r = mix(r2, r1, kx); vec3 nr = normalize(N + mix(vec3(m2.x, m2.y, 0.), vec3(0., m1.y, m1.x), kx) * 1.2); float mm = smoothstep(.12, .5, N.y * .8 + (nc - .5) * 2.4); vec3 ro = mix(r.rgb * (.7 + .6 * nf), musgoC(plano(vP, N), nm), mm); al = mix(al, ro, esc); Nt = normalize(mix(Nt, nr, esc)); al_ = mix(al_, r.a, esc); }
  al *= mix(.78, 1.18, ng * .5 + nc * .5); al = mix(al, al * vec3(.34, .36, .33) + vec3(.004, .005, .003), hum * .85); float ru = mix(.92, .28, hum * (1. - .6 * al_)), oc = mix(.62, 1., smoothstep(.05, .55, al_));
  vec3 am = (est * clamp(.62 + .38 * Nt.y / max(N.y, .3) + .35 * (Nt.y - N.y), .3, 1.4) + .008) * uAmb;
#ifdef SOMBRA
  sol = sombraSol(vP + N * .1 + uS * .1, step(d, 55.));
#endif
  sale(luzDe(al, Nt, V, ru, 0., am, sol, luzZona(vP, Nt), oc), vP); }`,
};

/** Ruinas: piedra, losa y metal antiguos con chorretones, óxido y musgo; las luces toman el color del dueño de su zona. */
export const RUINA = {
  v: `uniform vec4 uUv; attribute float aM; attribute vec4 aLuz; flat varying float vM; varying vec2 vU; varying vec3 vP, vN, vL; varying float vSv; ${LUGAR}
void main(){ vec3 p = position * .006; vM = aM; vU = uUv.xy + uv * uUv.zw; vP = p; vN = normal; vL = aLuz.rgb * aLuz.rgb * 4.; vSv = luzArr(lugar(p + normal * .5)).a; gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.); }`,
  f: `uniform vec4 uRA[17], uRB[17]; uniform vec3 uRE[17]; flat varying float vM; varying vec2 vU; varying vec3 vP, vN, vL; varying float vSv; ${LUGAR}
${FRAG}${TEJAS}
void main(){ int k = int(vM + .5); vec4 A = uRA[k], B = uRB[k]; vec3 N = normalize(vN), G = N, V = normalize(cameraPosition - vP);
#ifdef LUCES
  if (uRE[k].x + uRE[k].y + uRE[k].z > 0.) { vec3 e = uRE[k]; if (e.x < 0.) e = uZonaC[int(-e.x + .5) - 1] * e.y; sale(e, vP); return; }
#endif
  vec2 w = plano(vP, G), u = vU * B.w; float n1 = texture2D(tRui, w * .052).r, n2 = texture2D(tRui, w * .037 + .41).g, nf = texture2D(tRui, w * .36).b, ch = texture2D(tRui, vec2(w.x * .17, w.y * .013 + .2)).r * (1. - abs(G.y)) ; vec4 t = texture(tT, vec3(u, A.w)); vec2 n = texture(tTn, vec3(u, A.w)).ra * 2. - 1.;
  float pie = step(A.w, 8.5) * step(-.5, A.w), d = distance(vP, cameraPosition); if (A.w > 6.5 && A.w < 7.5) { vec2 u2 = u * .895; float q = smoothstep(.42, .58, n2); t = mix(t, texture(tT, vec3(u2, 8.)), q); n = mix(n, texture(tTn, vec3(u2, 8.)).ra * 2. - 1., q); }
  vec3 al = A.rgb * (A.w < -.5 ? vec3(1.) : t.rgb) * (pie > .5 ? vec3(.74, .76, .70) : vec3(.86)); float me = B.x, ru = B.y + (.5 - t.a) * .25, oc = 1.;
  if (pie > .5) { vec4 j = texture(tT, vec3(vU, 12.)); al *= mix(.42, 1., j.r); n += (texture(tTn, vec3(vU, 12.)).ra * 2. - 1.) * 1.6; oc = mix(.6, 1., j.r); }
  al = mix(al, vec3(.018, .022, .014), smoothstep(.47, .66, ch) * .78); if (A.w > 8.5) { float ox = smoothstep(.53, .62, n1 * .6 + max(ch, n2) * .4); al = mix(al, mix(vec3(.10, .035, .012), vec3(.22, .085, .03), nf), ox * .8); me *= 1. - ox; ru = mix(ru, .85, ox); }
  float m = smoothstep(.90 - B.z, 1.2 - B.z, G.y + (n1 - .5) * 2.6 + (nf - .5) * .6); m = max(m, min(smoothstep(.55, .67, n2 * .7 + nf * .3) * B.z * 1.5, .9)) * step(-.5, A.w); al = mix(al, musgoC(w, nf), m); ru = mix(ru, .95, m); me *= 1. - m;
  N = perturba(N, vP, vU, n * (1. - m * .5)); float sol = vSv;
#ifdef SOMBRA
  sol = sombraSol(vP + G * .09 + uS * .08, step(d, 50.));
#endif
  vec3 L0 = vec3(-.2, .9, .3); vec3 am = (vL * clamp(1. + .9 * (dot(N, L0) - dot(G, L0)), .35, 1.6) + .008) * uAmb; sale(luzDe(al, N, V, ru, me, am, sol, luzZona(vP, N), oc), vP); }`,
};

/** Agua: refleja el cielo por entre las copas, se oscurece con la hondura y corre con la corriente. */
export const AGUA = {
  v: `${LUGAR}
attribute float aH; varying vec3 vP; varying vec4 vI; varying vec3 vB; varying vec4 vA;
void main(){ vP = position * .0075; vI = vec4(normal.x, normal.yz, aH * .001); vec3 g = lugar(vP + vec3(0., 1., 0.)); vA = luzArr(g); vB = luzAba(g); gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.); }`,
  f: `${LUGAR}
uniform float uT; uniform sampler2D tOla; varying vec3 vP; varying vec4 vI; varying vec3 vB; varying vec4 vA;
${FRAG}
vec4 ola(vec2 u, vec2 c){ float t = uT * .32, a = fract(t), b = fract(t + .5); return mix(texture2D(tOla, u - c * a * .55), texture2D(tOla, u - c * b * .55 + .37), abs(a * 2. - 1.)); }
void main(){ vec3 V = cameraPosition - vP; float d = length(V); V /= d; vec2 c = vI.yz; vec2 x = vP.xz; vec4 a = ola(x * .13, c), b = ola(x * .47 + .2, c * 1.9); vec2 n = (a.rg * 2. - 1.) * .9 + (b.rg * 2. - 1.) * .6; float lej = 1. / (1. + d * .035); vec3 N = normalize(vec3(n.x * .30 * lej, 1., n.y * .30 * lej)); float sol = vA.a;
#ifdef SOMBRA
  sol = sombraSol(vP + vec3(0., .1, 0.), step(d, 45.));
#endif
  float nv = max(dot(N, V), .02), F = .02 + .98 * pow(1. - nv, 5.); vec3 am = vA.rgb * uAmb; float ab = clamp(dot(am, vec3(.55)), 0., 1.); vec3 r = reflect(-V, N); r.y = abs(r.y); vec3 re = mix(am * vec3(.16, .21, .15) + .004, cieloE(r, 2.5) * 1.05, ab * (.25 + .75 * smoothstep(-.1, .55, r.y))); vec3 h = normalize(uS + V); re += uSC * sol * pow(max(dot(N, h), 0.), 260.) * 3.;
  float h0 = max(vI.w, 0.), es = vI.x, f = a.b * .55 + b.b * .45; float e = smoothstep(.56, .82, es * .75 + f * .62) * mix(.25, 1., smoothstep(.42, .6, b.b * .6 + a.a * .4)); e *= smoothstep(-.02, .06, h0) ;
  float ab2 = 1. - exp(-h0 * 1.7 / max(nv, .35)); vec3 luz = am + uSC * sol * uS.y * .3183; vec3 fo = mix(vec3(.014, .030, .024), vec3(.055, .095, .082), smoothstep(.1, .6, es)) * luz * 1.3; float k = clamp(ab2 * .93 + F + e, 0., 1.) * smoothstep(-.06, .03, h0);
  vec3 col = (fo * ab2 * (1. - F) + re * F) * (1. - e) + vec3(.60, .67, .67) * luz * e; gl_FragColor = vec4(min(bruma(col / max(clamp(ab2 * .93 + F + e, 0., 1.), .05), vP), vec3(12.)), k);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}`,
};

export const CASCADA = {
  v: `${LUGAR}
attribute vec4 aU; varying vec4 vU; varying vec3 vP; varying vec4 vA;
void main(){ vP = position; vU = aU; vA = luzArr(lugar(position + vec3(0., 1., 0.))); gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }`,
  f: `uniform float uT; varying vec4 vU; varying vec3 vP; varying vec4 vA;
${FRAG}
void main(){ float y = vU.y, v = sqrt(max(y, 0.) + .6); float cae = y * .5 / v - uT * 1.15; float a = texture2D(tRui, vec2(vU.x * .19, cae * .11 + vU.x * .01)).r, b = texture2D(tRui, vec2(vU.x * .71 + .3, cae * .27)).g, c = texture2D(tRui, vec2(vU.x * 1.9, cae * .42 + .5)).b; float bo = 1. - abs(vU.z * 2. - 1.);
  float al = smoothstep(.46, .82, a * .72 + b * .38 + c * .14 + mix(-.5, .10, smoothstep(0., .35, bo))) * smoothstep(0., .05, vU.w + .02) * mix(1., .55, smoothstep(.85, 1., vU.w)); float he = smoothstep(.38, .64, b * .55 + c * .3 + a * .2); float sol = vA.a;
#ifdef SOMBRA
  sol = mix(sol, sombraSol(vP + uS * 1.2, 0.), .7);
#endif
  vec3 l = vA.rgb * uAmb * .9 + uSC * sol * .16; vec3 co = mix(vec3(.085, .125, .125), vec3(.60, .67, .68), he) * l; gl_FragColor = vec4(min(bruma(co, vP), vec3(12.)), al * mix(.55, .95, he));
#include <tonemapping_fragment>
#include <colorspace_fragment>
}`,
};
/** Bruma al pie de las cascadas: nubes suaves que miran a la cámara. */
export const VAPOR = {
  v: `${LUGAR}
attribute vec4 aV; uniform float uT; varying vec2 vQ; varying float vK; varying vec3 vP; varying vec4 vA;
void main(){ float f = fract(uT * (.05 + .03 * fract(aV.w * 7.3)) + aV.w); vec3 o = aV.xyz + vec3(sin(aV.w * 40. + uT * .2) * .6, f * (1.5 + position.z * .5), cos(aV.w * 31.) * .6); float s = position.z * (.55 + .75 * f); vec4 m = viewMatrix * vec4(o, 1.); float g = aV.w * 20. + uT * .05; mat2 R = mat2(cos(g), sin(g), -sin(g), cos(g)); m.xy += R * position.xy * s; vQ = position.xy; vP = o; vA = luzArr(lugar(o)); vK = sin(f * 3.14159) * smoothstep(1.5, 7., -m.z); gl_Position = projectionMatrix * m; }`,
  f: `varying vec2 vQ; varying float vK; varying vec3 vP; varying vec4 vA;
${FRAG}
void main(){ float d = length(vQ); if (d > 1.) discard; float n = texture2D(tRui, vQ * .11 + vP.xz * .07).r; vec3 l = vA.rgb * uAmb * .75 + uSC * vA.a * .11; gl_FragColor = vec4(min(bruma(l, vP), vec3(6.)), smoothstep(1., .1, d) * smoothstep(.3, .75, n) * .34 * vK);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}`,
};
export const CIELO = {
  v: `varying vec3 vP; void main(){ vP = position; vec4 p = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.); gl_Position = p.xyww; gl_Position.z = p.w * .99999; }`,
  f: `varying vec3 vP; ${FRAG}
void main(){ vec3 d = normalize(vP); gl_FragColor = vec4(cieloE(d, 0.) * .74, 1.);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}`,
};
/** Lo que se refleja en armas y personajes: el cielo arriba y el verde oscuro de la selva abajo. */
export const REFLEJO = `varying vec3 vP; ${FRAG}
void main(){ vec3 d = normalize(vP); vec3 a = cieloE(vec3(d.x, max(d.y, .1), d.z), 1.) * .8; gl_FragColor = vec4(d.y < .1 ? mix(vec3(.05, .075, .03), a, smoothstep(-.1, .1, d.y)) : a, 1.); }`;
/** Sombra fija: solo profundidad. */
export const SOMBRA = {
  planta: `${COPIA} attribute float aW; uniform float uCorte; varying vec3 vU; void main(){ vec3 o = aP.xyz / 128. - vec3(256., 64., 256.); vU = vec3(uv, floor(aW / 4096. + 1e-3)); gl_Position = projectionMatrix * viewMatrix * vec4(o + gira(normalize(aQ), position * uE * aP.w / 4096.), 1.); }`,
  plantaF: `precision highp sampler2DArray; uniform sampler2DArray tF; varying vec3 vU;
#include <packing>
void main(){ if (texture(tF, vU).a < .45) discard; gl_FragColor = packDepthToRGBA(gl_FragCoord.z); }`,
  solido: `uniform float uE; void main(){ gl_Position = projectionMatrix * viewMatrix * vec4(position * uE, 1.); }`,
  terreno: `uniform sampler2D tAlt; attribute vec2 aO; uniform float uPaso; void main(){ vec2 k = min(aO + position.xz * uPaso, vec2(392., 292.)); gl_Position = projectionMatrix * viewMatrix * vec4(k.x - 196., texelFetch(tAlt, ivec2(k + .5), 0).r - position.y, k.y - 136., 1.); }`,
  f: `
#include <packing>
void main(){ gl_FragColor = packDepthToRGBA(gl_FragCoord.z); }`,
};
