// Dibujo del mapa «Hipercubo»: sala cúbica cerrada de paneles azul claro, cubos biselados,
// tiras de luz en los bordes, paneles de luz en el techo y cuatro trampolines naranjas.
// Las cajas salen de shared/src/hipercubo.ts (las mismas que usa la física del servidor).
import * as THREE from "three";
import { HALF, PADS, TOP, SOLIDS, type Solid } from "../../shared/src/hipercubo";

type Quality = "low" | "medium" | "high";

export interface CubeRoomVisuals {
  group: THREE.Group;
  /** Anima los trampolines; oculta la columna de luz si la cámara está dentro. */
  update(time: number, camera: THREE.Camera): void;
  /** Destello del trampolín `i` (al lanzar a alguien). */
  pulse(i: number): void;
}

// Paleta azul clara (la aprobada en la propuesta)
const C0 = 0x86a8ef, C1 = 0xb3cbff, FLOOR = 0x6f8fd6, WALL = 0x93afec;
export const ROOM_FOG = 0x9db8f2;
// Los colores pasan después por el tono ACES del posproceso, que aclara y desatura: el verde va bajo
// para que el naranja siga siendo naranja y no salga rosado o amarillo.
const ORANGE = new THREE.Color(3.0, 0.42, 0.03);

// ---------- Texturas de panel: junta hundida en el borde de cada celda y manchas suaves ----------
function panelTextures(aniso: number) {
  const N = 256, GR = 7;
  const groove = (x: number, y: number) => { const e = Math.min(x, y, N - 1 - x, N - 1 - y); return e < GR ? Math.max(0, (e - 2) / (GR - 2)) : 1; };
  let ns = 7; const nr = () => (ns = ns * 16807 % 2147483647) / 2147483647;
  const smudge = new Float32Array(N * N);
  for (let k = 0; k < 40; k++) {
    const cx = nr() * N, cy = nr() * N, r = 10 + nr() * 40, a = (nr() - 0.5) * 0.5;
    for (let y = Math.floor(cy - r); y <= cy + r; y++) for (let x = Math.floor(cx - r); x <= cx + r; x++) {
      const d = Math.hypot(x - cx, y - cy);
      if (d < r) smudge[((y + N) % N) * N + ((x + N) % N)] += a * (1 - d / r);
    }
  }
  const make = (fill: (x: number, y: number) => [number, number, number], srgb: boolean) => {
    const c = document.createElement("canvas"); c.width = c.height = N;
    const g = c.getContext("2d")!, img = g.createImageData(N, N);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const [r, gg, b] = fill(x, y), i = (y * N + x) * 4;
      img.data[i] = r; img.data[i + 1] = gg; img.data[i + 2] = b; img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = aniso;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const color = make((x, y) => { const v = 70 + 172 * groove(x, y) + smudge[y * N + x] * 10 + (nr() - 0.5) * 5; return [v, v, v]; }, true);
  const normal = make((x, y) => {
    const dx = groove(Math.max(0, x - 1), y) - groove(Math.min(N - 1, x + 1), y), dy = groove(x, Math.max(0, y - 1)) - groove(x, Math.min(N - 1, y + 1));
    const nx = dx * 2.2, ny = -dy * 2.2, l = Math.hypot(nx, ny, 1);
    return [128 + 127 * nx / l, 128 + 127 * ny / l, 128 + 127 / l];
  }, false);
  const rough = make((x, y) => { const v = 120 + smudge[y * N + x] * 90 + (nr() - 0.5) * 8 + (groove(x, y) < 1 ? 60 : 0); return [v, v, v]; }, false);
  return { color, normal, rough };
}

// ---------- Malla biselada de todas las cajas (caras, chaflanes y esquinas), con UV en metros ----------
function bevelGeo(list: Solid[]): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], col: number[] = [], idx: number[] = [];
  const c = new THREE.Color(), c0 = new THREE.Color(C0), c1 = new THREE.Color(C1);
  const A = new THREE.Vector3(), B = new THREE.Vector3(), Nn = new THREE.Vector3(), Nv = new THREE.Vector3();
  type P3 = [number, number, number];
  const poly = (P: P3[], n: P3, y0: number, onFloor: boolean) => {
    if (onFloor && n[1] < -0.01) return; // la cara de abajo de los cubos del piso no se ve
    A.set(P[1][0] - P[0][0], P[1][1] - P[0][1], P[1][2] - P[0][2]); B.set(P[2][0] - P[0][0], P[2][1] - P[0][1], P[2][2] - P[0][2]);
    if (Nn.crossVectors(A, B).dot(Nv.set(...n)) < 0) P = P.slice().reverse();
    const base = pos.length / 3;
    const ax = Math.abs(n[0]) >= Math.abs(n[1]) && Math.abs(n[0]) >= Math.abs(n[2]) ? 0 : Math.abs(n[1]) >= Math.abs(n[2]) ? 1 : 2;
    for (const p of P) {
      pos.push(...p); nor.push(...n);
      uv.push(...(ax === 0 ? [p[2], p[1]] : ax === 1 ? [p[0], p[2]] : [p[0], p[1]]));
      // los cubos del piso se oscurecen un poco al pie (contacto con el suelo)
      const k = onFloor ? 0.78 + 0.22 * Math.min(1, (p[1] - y0) / 1.2) : 1;
      col.push(c.r * k, c.g * k, c.b * k);
    }
    if (P.length === 3) idx.push(base, base + 1, base + 2); else idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  for (const o of list) {
    const m = o.a, M = o.b, b = Math.min(0.06, (M[0] - m[0]) * 0.1, (M[1] - m[1]) * 0.1, (M[2] - m[2]) * 0.1), onFloor = m[1] <= 0.001;
    c.copy(c0).lerp(c1, o.t);
    const plane = (ax: number, s: number) => (s > 0 ? M[ax] : m[ax]);
    for (let ax = 0; ax < 3; ax++) for (const s of [-1, 1]) {
      const u = (ax + 1) % 3, v = (ax + 2) % 3, P: P3[] = [];
      for (const [uu, vv] of [[m[u] + b, m[v] + b], [M[u] - b, m[v] + b], [M[u] - b, M[v] - b], [m[u] + b, M[v] - b]]) {
        const p: P3 = [0, 0, 0]; p[ax] = plane(ax, s); p[u] = uu; p[v] = vv; P.push(p);
      }
      const n: P3 = [0, 0, 0]; n[ax] = s; poly(P, n, m[1], onFloor);
    }
    for (const [a1, a2] of [[0, 1], [0, 2], [1, 2]]) for (const s1 of [-1, 1]) for (const s2 of [-1, 1]) {
      const w = 3 - a1 - a2, P: P3[] = [];
      for (const [o1, o2, ww] of [[0, s2, m[w] + b], [0, s2, M[w] - b], [s1, 0, M[w] - b], [s1, 0, m[w] + b]]) {
        const p: P3 = [0, 0, 0]; p[a1] = plane(a1, s1) - o1 * b; p[a2] = plane(a2, s2) - o2 * b; p[w] = ww; P.push(p);
      }
      const n: P3 = [0, 0, 0]; n[a1] = s1 * Math.SQRT1_2; n[a2] = s2 * Math.SQRT1_2; poly(P, n, m[1], onFloor);
    }
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
      const X = plane(0, sx), Y = plane(1, sy), Z = plane(2, sz), r3 = 1 / Math.sqrt(3);
      poly([[X, Y - sy * b, Z - sz * b], [X - sx * b, Y, Z - sz * b], [X - sx * b, Y - sy * b, Z]], [sx * r3, sy * r3, sz * r3], m[1], onFloor);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

// ---------- Sala: caras hacia adentro ----------
function roomGeo(floor: boolean): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], idx: number[] = [];
  const H = HALF;
  type Q = [number[], number[], number[], number[], number[]];
  const faces: Q[] = floor ? [[[-H, 0, -H], [H, 0, -H], [H, 0, H], [-H, 0, H], [0, 1, 0]]] : [
    [[-H, TOP, -H], [H, TOP, -H], [H, TOP, H], [-H, TOP, H], [0, -1, 0]],
    [[-H, 0, -H], [H, 0, -H], [H, TOP, -H], [-H, TOP, -H], [0, 0, 1]], [[-H, 0, H], [H, 0, H], [H, TOP, H], [-H, TOP, H], [0, 0, -1]],
    [[-H, 0, -H], [-H, 0, H], [-H, TOP, H], [-H, TOP, -H], [1, 0, 0]], [[H, 0, -H], [H, 0, H], [H, TOP, H], [H, TOP, -H], [-1, 0, 0]]];
  const A = new THREE.Vector3(), B = new THREE.Vector3(), Nn = new THREE.Vector3(), Nv = new THREE.Vector3();
  const cell = floor ? 2 : 4;
  for (const [p0, p1, p2, p3, n] of faces) {
    let P = [p0, p1, p2, p3];
    A.set(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]); B.set(p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]);
    if (Nn.crossVectors(A, B).dot(Nv.set(n[0], n[1], n[2])) < 0) P = P.reverse();
    const base = pos.length / 3;
    for (const p of P) {
      pos.push(...p); nor.push(...n);
      uv.push(...(n[0] ? [p[2] / cell, p[1] / cell] : n[1] ? [p[0] / cell, p[2] / cell] : [p[0] / cell, p[1] / cell]));
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

// ---------- Tiras de luz: bordes de plataformas, balcones, islas y la cima, y al pie de las paredes ----------
function stripGeo(): THREE.BufferGeometry {
  const pos: number[] = [], idx: number[] = [];
  const quad = (P: number[][]) => { const b = pos.length / 3; P.forEach((p) => pos.push(...p)); idx.push(b, b + 1, b + 2, b, b + 2, b + 3); };
  for (const o of SOLIDS) {
    if (o.kind !== "plat" && o.kind !== "top") continue;
    const [x0, , z0] = o.a, [x1, y1, z1] = o.b, ya = y1 - 0.24, yb = y1 - 0.16, e = 0.012, i = 0.2;
    quad([[x1 + e, ya, z1 - i], [x1 + e, ya, z0 + i], [x1 + e, yb, z0 + i], [x1 + e, yb, z1 - i]]);
    quad([[x0 - e, ya, z0 + i], [x0 - e, ya, z1 - i], [x0 - e, yb, z1 - i], [x0 - e, yb, z0 + i]]);
    quad([[x0 + i, ya, z1 + e], [x1 - i, ya, z1 + e], [x1 - i, yb, z1 + e], [x0 + i, yb, z1 + e]]);
    quad([[x1 - i, ya, z0 - e], [x0 + i, ya, z0 - e], [x0 + i, yb, z0 - e], [x1 - i, yb, z0 - e]]);
  }
  const H = HALF - 0.02;
  quad([[-H, 0.22, -H], [H, 0.22, -H], [H, 0.3, -H], [-H, 0.3, -H]].reverse());
  quad([[-H, 0.22, H], [H, 0.22, H], [H, 0.3, H], [-H, 0.3, H]]);
  quad([[-H, 0.22, -H], [-H, 0.22, H], [-H, 0.3, H], [-H, 0.3, -H]]);
  quad([[H, 0.22, -H], [H, 0.22, H], [H, 0.3, H], [H, 0.3, -H]].reverse());
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

/** Paneles de luz del techo (4 × 4). */
function panelGeo(): THREE.BufferGeometry {
  const pos: number[] = [], idx: number[] = [];
  for (const x of [-30, -10, 10, 30]) for (const z of [-30, -10, 10, 30]) {
    const b = pos.length / 3, y = TOP - 0.03, s = 4;
    pos.push(x - s, y, z - s, x + s, y, z - s, x + s, y, z + s, x - s, y, z + s);
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); return g;
}

// ---------- Trampolines ----------
function padTopTexture(aniso: number): THREE.Texture {
  const c = document.createElement("canvas"); c.width = c.height = 256;
  const g = c.getContext("2d")!, m = 128;
  const rg = g.createRadialGradient(m, m, 10, m, m, 128);
  rg.addColorStop(0, "#5a2606"); rg.addColorStop(0.7, "#2a1003"); rg.addColorStop(1, "#140801");
  g.fillStyle = rg; g.fillRect(0, 0, 256, 256);
  g.strokeStyle = "#ffb070"; g.lineWidth = 9; g.beginPath(); g.arc(m, m, 116, 0, Math.PI * 2); g.stroke();
  g.strokeStyle = "rgba(255,150,70,.55)"; g.lineWidth = 4; g.beginPath(); g.arc(m, m, 84, 0, Math.PI * 2); g.stroke();
  g.strokeStyle = "rgba(255,150,70,.35)"; g.lineWidth = 3;
  for (let i = 0; i < 12; i++) { const a = i * Math.PI / 6; g.beginPath(); g.moveTo(m + Math.cos(a) * 92, m + Math.sin(a) * 92); g.lineTo(m + Math.cos(a) * 108, m + Math.sin(a) * 108); g.stroke(); }
  const core = g.createRadialGradient(m, m, 0, m, m, 46);
  core.addColorStop(0, "#ffe2c2"); core.addColorStop(0.55, "#ff9a4a"); core.addColorStop(1, "rgba(255,120,40,0)");
  g.fillStyle = core; g.beginPath(); g.arc(m, m, 46, 0, Math.PI * 2); g.fill();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = aniso; return t;
}

/** Resplandor naranja en el suelo alrededor del trampolín (barato: sin luz real). */
function glowTexture(): THREE.Texture {
  const c = document.createElement("canvas"); c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const rg = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  rg.addColorStop(0, "rgba(255,255,255,1)"); rg.addColorStop(0.35, "rgba(255,255,255,.45)"); rg.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = rg; g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

export function buildHipercubo(quality: Quality, aniso: number): CubeRoomVisuals {
  const group = new THREE.Group();
  group.name = "hipercubo";
  const tex = panelTextures(aniso);
  const detail = quality !== "low";

  const cubeMat = new THREE.MeshStandardMaterial({
    vertexColors: true, map: tex.color, normalMap: detail ? tex.normal : null, normalScale: new THREE.Vector2(0.8, 0.8),
    roughnessMap: detail ? tex.rough : null, roughness: detail ? 1 : 0.6, metalness: 0.1,
  });
  const cubes = new THREE.Mesh(bevelGeo(SOLIDS), cubeMat);
  cubes.castShadow = cubes.receiveShadow = true;

  const floorMat = new THREE.MeshStandardMaterial({
    color: FLOOR, map: tex.color, normalMap: detail ? tex.normal : null, normalScale: new THREE.Vector2(0.6, 0.6),
    roughnessMap: detail ? tex.rough : null, roughness: detail ? 0.55 : 0.5, metalness: 0.1,
  });
  const floor = new THREE.Mesh(roomGeo(true), floorMat);
  floor.receiveShadow = true;
  const wallMat = new THREE.MeshStandardMaterial({
    color: WALL, map: tex.color, normalMap: detail ? tex.normal : null, roughnessMap: detail ? tex.rough : null, roughness: 1, metalness: 0.05,
  });
  const walls = new THREE.Mesh(roomGeo(false), wallMat);
  walls.receiveShadow = true;

  const strips = new THREE.Mesh(stripGeo(), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 2, 3), toneMapped: false, side: THREE.DoubleSide }));
  const panels = new THREE.Mesh(panelGeo(), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 2.7, 3), toneMapped: false }));
  group.add(cubes, floor, walls, strips, panels);

  // ---- trampolines: base de metal, disco naranja, aro, columna de luz y anillos que suben ----
  const baseMat = new THREE.MeshStandardMaterial({ color: 0x39404f, metalness: 0.85, roughness: 0.3 });
  const topMat = new THREE.MeshBasicMaterial({ map: padTopTexture(aniso), color: new THREE.Color(1.7, 1.7, 1.7), toneMapped: false });
  const rimMat = new THREE.MeshBasicMaterial({ color: ORANGE, toneMapped: false });
  const colGeo = new THREE.CylinderGeometry(1.0, 1.12, 3.4, 40, 1, true);
  // columna de luz: se apaga hacia arriba y tiene franjas que suben
  const colMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uColor: { value: quality === "low" ? new THREE.Color(1.7, 0.24, 0.015) : new THREE.Color(1.7, 0.36, 0.02) }, uBoost: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform float uTime; uniform vec3 uColor; uniform float uBoost; varying vec2 vUv;
      void main() {
        float fade = pow(1.0 - vUv.y, 1.4);
        float s = pow(0.5 + 0.5 * cos((vUv.y * 2.4 - uTime * 0.9) * 6.2832), 3.0);
        gl_FragColor = vec4(uColor * (0.75 + 0.6 * s + uBoost * 1.5), min(1.0, fade * (0.35 + 0.5 * s + uBoost * 0.6)));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
  });
  const ringGeo = new THREE.RingGeometry(0.9, 1.08, 48);
  const glowGeo = new THREE.PlaneGeometry(6, 6);
  const glowMat = new THREE.MeshBasicMaterial({ map: glowTexture(), color: new THREE.Color(1.0, 0.22, 0.02), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2 });
  const pads = PADS.map((pd) => {
    const g = new THREE.Group();
    g.position.set(pd.x, pd.y, pd.z);
    g.rotation.y = Math.atan2(-(pd.tx - pd.x), -(pd.tz - pd.z));
    // la base va un poco hundida: los pies del jugador quedan casi a ras del disco
    const base = new THREE.Mesh(new THREE.CylinderGeometry(1.35, 1.5, 0.18, 48), baseMat);
    base.position.y = -0.01; base.castShadow = detail; base.receiveShadow = true;
    const top = new THREE.Mesh(new THREE.CircleGeometry(1.12, 48), topMat);
    top.rotation.x = -Math.PI / 2; top.position.y = 0.092;
    const rim = new THREE.Mesh(new THREE.TorusGeometry(1.24, 0.05, 8, 64), rimMat);
    rim.rotation.x = Math.PI / 2; rim.position.y = 0.09;
    const glow = new THREE.Mesh(glowGeo, glowMat);
    glow.rotation.x = -Math.PI / 2; glow.position.y = 0.012;
    // cada trampolín tiene su copia del material: así solo destella el que lanza a alguien
    const mat = colMat.clone();
    const column = new THREE.Mesh(colGeo, mat); column.position.y = 0.1 + 1.7;
    const ringMats: THREE.MeshBasicMaterial[] = [];
    const rings = [0, 1, 2].map(() => {
      const mat = new THREE.MeshBasicMaterial({ color: ORANGE, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
      ringMats.push(mat);
      const r = new THREE.Mesh(ringGeo, mat);
      r.rotation.x = -Math.PI / 2; g.add(r); return r;
    });
    g.add(base, top, rim, glow, column);
    // luz naranja real solo en calidad alta (cada luz cuesta en cada píxel)
    if (quality === "high") { const l = new THREE.PointLight(0xff7a20, 14, 9, 2); l.position.y = 1.2; g.add(l); }
    group.add(g);
    return { pd, column, mat, rings, ringMats, boost: 0 };
  });

  let last = 0;
  return {
    group,
    pulse(i: number) { if (pads[i]) pads[i].boost = 1; },
    update(time: number, camera: THREE.Camera) {
      const dt = Math.min(0.1, Math.max(0, time - last)); last = time;
      const cp = camera.getWorldPosition(_cam);
      for (const p of pads) {
        p.boost = Math.max(0, p.boost - dt * 2.5);
        p.mat.uniforms.uTime.value = time;
        p.mat.uniforms.uBoost.value = p.boost;
        const inCol = Math.hypot(cp.x - p.pd.x, cp.z - p.pd.z) < 1.5 && cp.y > p.pd.y - 0.2 && cp.y < p.pd.y + 3.8;
        p.column.visible = !inCol;
        p.rings.forEach((r, i) => {
          r.visible = !inCol;
          const f = (time * (0.7 + p.boost * 1.5) + i / 3) % 1;
          r.position.y = 0.15 + f * 2.6; r.scale.setScalar(0.55 + f * 0.5); p.ringMats[i].opacity = (1 - f) * 0.9;
        });
      }
    },
  };
}
const _cam = new THREE.Vector3();
