// Imágenes que siempre miran a la cámara (brillos de focos, chispas, polvo, humo, sangre), dibujadas
// todas de una vez. Con THREE.Sprite cada una es una llamada de dibujo aparte: los ~230 brillos de las
// farolas y los cientos de chispas de un tiroteo se llevaban buena parte del tiempo de cada fotograma.
// Aquí cada grupo es un único InstancedMesh: un cuadrado por copia, girado hacia la cámara en el shader.
import * as THREE from "three";

const vertexShader = /* glsl */ `
  attribute vec4 iColor;
  varying vec2 vUv;
  varying vec4 vColor;
  #include <fog_pars_vertex>
  void main() {
    vUv = uv;
    vColor = iColor;
    // centro de la copia en el espacio de la cámara; el cuadrado se abre en el plano de la pantalla
    vec4 mvPosition = modelViewMatrix * vec4(instanceMatrix[3].xyz, 1.0);
    mvPosition.xy += position.xy * length(instanceMatrix[0].xyz);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

const fragmentShader = /* glsl */ `
  uniform sampler2D map;
  varying vec2 vUv;
  varying vec4 vColor;
  #include <fog_pars_fragment>
  void main() {
    vec4 t = texture2D(map, vUv);
    gl_FragColor = vec4(t.rgb * vColor.rgb, t.a * vColor.a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`;

function billboardMaterial(map: THREE.Texture, additive: boolean, fog: boolean): THREE.ShaderMaterial {
  const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog]);
  uniforms.map = { value: map }; // fuera de merge(): copiaría la textura (otra subida a la tarjeta)
  return new THREE.ShaderMaterial({
    uniforms, vertexShader, fragmentShader,
    transparent: true, depthWrite: false, fog,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
}

function quad(): THREE.BufferGeometry {
  return new THREE.PlaneGeometry(1, 1);
}

/** Brillos fijos (focos, farolas): se juntan con `add` y se dibujan en una sola llamada. */
export class GlowBatch {
  private items: { p: THREE.Vector3; size: number; opacity: number }[] = [];
  constructor(private map: THREE.Texture) {}

  add(p: THREE.Vector3, size: number, opacity = 1) { this.items.push({ p: p.clone(), size, opacity }); }

  build(): THREE.InstancedMesh | null {
    if (!this.items.length) return null;
    const im = new THREE.InstancedMesh(quad(), billboardMaterial(this.map, true, true), this.items.length);
    const colors = new Float32Array(this.items.length * 4);
    const m = new THREE.Matrix4();
    this.items.forEach((it, i) => {
      im.setMatrixAt(i, m.makeScale(it.size, it.size, it.size).setPosition(it.p));
      colors.set([1, 1, 1, it.opacity], i * 4);
    });
    im.geometry.setAttribute("iColor", new THREE.InstancedBufferAttribute(colors, 4));
    im.frustumCulled = false; // una sola llamada para todos: no vale la pena recortar
    im.name = "brillos";
    return im;
  }
}

/** Partículas en movimiento (chispas, polvo, humo, fuego, sangre) con un límite fijo de copias. */
export class ParticlePool {
  readonly mesh: THREE.InstancedMesh;
  private n = 0;
  // por partícula: x y z vx vy vz tamaño vida vidaMax crecer gravedad opacidad r g b atenuar
  private static S = 16;
  private data: Float32Array;
  private colors: THREE.InstancedBufferAttribute;
  private tmpColor = new THREE.Color();

  constructor(map: THREE.Texture, additive: boolean, readonly capacity: number) {
    this.mesh = new THREE.InstancedMesh(quad(), billboardMaterial(map, additive, true), capacity);
    this.colors = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    this.colors.setUsage(THREE.DynamicDrawUsage);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.geometry.setAttribute("iColor", this.colors);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.name = additive ? "particulas-brillo" : "particulas";
    this.data = new Float32Array(capacity * ParticlePool.S);
  }

  /** `fade`: se desvanece a lo largo de su vida (si no, mantiene la opacidad hasta desaparecer). */
  spawn(pos: THREE.Vector3, vel: THREE.Vector3, life: number, size: number, grow: number, gravity: number, opacity: number, color: number, fade = true) {
    // lleno: se reemplaza la más vieja que quede (la primera del arreglo)
    const i = this.n < this.capacity ? this.n++ : 0;
    const d = this.data, o = i * ParticlePool.S;
    const c = this.tmpColor.setHex(color);
    d[o] = pos.x; d[o + 1] = pos.y; d[o + 2] = pos.z;
    d[o + 3] = vel.x; d[o + 4] = vel.y; d[o + 5] = vel.z;
    d[o + 6] = size; d[o + 7] = life; d[o + 8] = life; d[o + 9] = grow; d[o + 10] = gravity; d[o + 11] = opacity;
    d[o + 12] = c.r; d[o + 13] = c.g; d[o + 14] = c.b; d[o + 15] = fade ? 1 : 0;
  }

  update(dt: number) {
    const d = this.data, S = ParticlePool.S;
    const mat = this.mesh.instanceMatrix.array as Float32Array;
    const col = this.colors.array as Float32Array;
    let i = 0;
    while (i < this.n) {
      const o = i * S;
      d[o + 7] -= dt;
      if (d[o + 7] <= 0) {
        // se quita copiando la última en su lugar
        this.n--;
        if (i !== this.n) d.copyWithin(o, this.n * S, this.n * S + S);
        continue;
      }
      d[o + 4] -= d[o + 10] * dt;
      d[o] += d[o + 3] * dt; d[o + 1] += d[o + 4] * dt; d[o + 2] += d[o + 5] * dt;
      d[o + 6] *= 1 + d[o + 9] * dt;
      const s = d[o + 6], m = i * 16, c = i * 4;
      mat[m] = s; mat[m + 1] = 0; mat[m + 2] = 0; mat[m + 3] = 0;
      mat[m + 4] = 0; mat[m + 5] = s; mat[m + 6] = 0; mat[m + 7] = 0;
      mat[m + 8] = 0; mat[m + 9] = 0; mat[m + 10] = s; mat[m + 11] = 0;
      mat[m + 12] = d[o]; mat[m + 13] = d[o + 1]; mat[m + 14] = d[o + 2]; mat[m + 15] = 1;
      col[c] = d[o + 12]; col[c + 1] = d[o + 13]; col[c + 2] = d[o + 14];
      col[c + 3] = d[o + 11] * (d[o + 15] ? Math.max(0, d[o + 7] / d[o + 8]) : 1);
      i++;
    }
    this.mesh.count = this.n;
    this.mesh.visible = this.n > 0;
    if (this.n > 0) {
      const im = this.mesh.instanceMatrix;
      im.clearUpdateRanges(); im.addUpdateRange(0, this.n * 16); im.needsUpdate = true;
      this.colors.clearUpdateRanges(); this.colors.addUpdateRange(0, this.n * 4); this.colors.needsUpdate = true;
    }
  }

  get active() { return this.n; }
}
