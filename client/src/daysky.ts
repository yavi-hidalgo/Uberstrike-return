// Cielo de día para el mapa de bloques: degradado azul, sol con halo y nubes planas de bloques
// que se mueven despacio. También da la luz ambiental y los reflejos (mapa de entorno).
import * as THREE from "three";

export const DAY_SUN_DIR = new THREE.Vector3(-0.42, 0.74, 0.52).normalize();
/** Color del horizonte (también el de la niebla). */
export const DAY_HORIZON = new THREE.Color(0xa9c8e8);

const VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;

const FRAG = /* glsl */ `
uniform vec3 uSun;
uniform vec3 uZenith;
uniform vec3 uHorizon;
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 col = mix(uHorizon, uZenith, pow(smoothstep(-0.02, 0.75, h), 0.65));
  col = mix(col, uHorizon * 0.92, smoothstep(0.0, -0.25, h)); // bruma bajo el horizonte
  float s = max(dot(d, uSun), 0.0);
  col += vec3(1.0, 0.92, 0.75) * (pow(s, 900.0) * 40.0 + pow(s, 30.0) * 0.35 + pow(s, 4.0) * 0.08);
  gl_FragColor = vec4(col, 1.0);
}`;

export class DaySky {
  readonly group = new THREE.Group();
  private clouds: THREE.InstancedMesh;
  private cloudBase: { x: number; z: number; w: number; d: number }[] = [];
  private readonly span = 520;

  constructor() {
    const mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: {
        uSun: { value: DAY_SUN_DIR.clone() },
        uZenith: { value: new THREE.Color(0x3d7fd9) },
        uHorizon: { value: DAY_HORIZON.clone() },
      },
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    const sky = new THREE.Mesh(new THREE.SphereGeometry(900, 32, 16), mat);
    sky.frustumCulled = false;
    sky.renderOrder = -10;
    this.group.add(sky);

    // Nubes: bloques blancos planos repartidos con un patrón fijo
    let a = 1234567;
    const r = () => { a = (Math.imul(a, 1103515245) + 12345) >>> 0; return a / 4294967296; };
    for (let i = 0; i < 70; i++) {
      const cx = (r() - 0.5) * this.span, cz = (r() - 0.5) * this.span;
      const parts = 2 + Math.floor(r() * 4);
      for (let k = 0; k < parts; k++) {
        this.cloudBase.push({ x: cx + (r() - 0.5) * 30, z: cz + (r() - 0.5) * 30, w: 12 + r() * 26, d: 10 + r() * 20 });
      }
    }
    const cloudMat = new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0xb8c8dc, emissiveIntensity: 0.55, transparent: true, opacity: 0.9, depthWrite: false });
    this.clouds = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), cloudMat, this.cloudBase.length);
    this.clouds.frustumCulled = false;
    this.group.add(this.clouds);
    this.update(0, new THREE.Vector3());
  }

  /** Escena solo con el cielo, para calcular la luz ambiental y los reflejos. */
  skyOnlyScene(): THREE.Scene {
    const s = new THREE.Scene();
    s.add(this.group.children[0].clone());
    return s;
  }

  update(time: number, cam: THREE.Vector3) {
    const m = new THREE.Matrix4();
    const half = this.span / 2;
    this.cloudBase.forEach((c, i) => {
      // se desplazan hacia el este y vuelven a entrar por el oeste, siempre alrededor de la cámara
      let x = c.x + time * 1.6 - cam.x, z = c.z - cam.z;
      x = ((x + half) % this.span + this.span) % this.span - half;
      z = ((z + half) % this.span + this.span) % this.span - half;
      m.makeScale(c.w, 3, c.d).setPosition(x + cam.x, 70, z + cam.z);
      this.clouds.setMatrixAt(i, m);
    });
    this.clouds.instanceMatrix.needsUpdate = true;
  }
}
