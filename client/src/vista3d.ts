// Vista 3D del menú: el dios elegido, de cuerpo entero y con el fondo transparente (detrás va el paisaje de
// cada pantalla). De frente y sin armas en el menú y en PERSONAJE; en ARMAS, con el arma que se está mirando.
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { buildCharacter, loadSkin, type Character } from "./dioses";
import { weaponObject } from "./weaponmodels";
import { initKTX2 } from "./ktx";

/** Qué lleva en las manos: nada, su hoja o un arma (su id). */
export type EnMano = null | "hoja" | { arma: string };

/** Dónde quedan las suelas en el lienzo, de arriba (0) abajo (1): la hoja de estilos las pone sobre la plataforma. */
const DISTANCIA = 6.4, ALTO = 0.95, CAMPO = 20;

export class Vista3D {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(CAMPO, 1, 0.05, 40);
  /** Gira con el dios; las luces se quedan quietas. */
  private peana = new THREE.Group();
  private char: Character | null = null;
  private skin = "";
  /** Lo último que se pidió ver, y cuántas veces se ha pedido algo. */
  private pedida = ""; private pedido = 0;
  private giro = 0; private giroPedido = 0;
  private arrastra = false;
  /** Lo que lleva en las manos y su caja, para que un arma larga no se salga del cuadro. */
  private objeto: THREE.Object3D | null = null; private caja = new THREE.Box3(); private corre = 0;
  private last = 0;
  private running = false;
  /** Se puede girar arrastrando. */
  libre = false;

  constructor(private canvas: HTMLCanvasElement) {
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    initKTX2(r);
    r.setClearColor(0, 0);
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.12;
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    const pm = new THREE.PMREMGenerator(r);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.03).texture;
    this.scene.environmentIntensity = 0.6;
    pm.dispose();
    // luz de estudio: principal cálida con sombra, relleno frío y dos contornos que lo separan del fondo
    const luz = (color: number, fuerza: number, x: number, y: number, z: number) => {
      const l = new THREE.DirectionalLight(color, fuerza);
      l.position.set(x, y, z);
      this.scene.add(l, l.target);
      return l;
    };
    const sol = luz(0xfff0dc, 2.9, 1.8, 3.2, -2.2);
    sol.castShadow = true;
    sol.shadow.mapSize.set(2048, 2048);
    Object.assign(sol.shadow.camera, { left: -1.6, right: 1.6, top: 2.4, bottom: -1.6, near: 0.1, far: 9 });
    sol.shadow.bias = -0.0005; sol.shadow.normalBias = 0.02;
    luz(0xa8d0ff, 1.1, -2.6, 1.6, -1.6);
    luz(0xbfe4ff, 2.4, -1.6, 2.6, 2.8);
    luz(0xbfe4ff, 1.6, 2.4, 2.2, 2.4);
    this.scene.add(new THREE.HemisphereLight(0xa9c8f0, 0x3a3428, 0.5), this.peana);
    // el dios mira hacia -Z: la cámara va de ese lado
    this.camera.position.set(0, ALTO + 0.1, -DISTANCIA);
    this.camera.lookAt(0, ALTO, 0);

    canvas.addEventListener("pointerdown", (e) => { if (!this.libre) return; this.arrastra = true; canvas.setPointerCapture(e.pointerId); });
    for (const t of ["pointerup", "pointercancel"]) canvas.addEventListener(t, () => { this.arrastra = false; });
    canvas.addEventListener("pointermove", (e) => { if (this.arrastra) { this.giroPedido += e.movementX * 0.01; this.giro = this.giroPedido; } });
  }

  /** Gira `d` radianes, con suavidad. */
  gira(d: number) { this.giroPedido += d; }
  /** Lo deja otra vez de frente (sin dar vueltas de más). */
  deFrente() {
    const vuelta = Math.PI * 2;
    this.giro -= Math.round(this.giro / vuelta) * vuelta;
    this.giroPedido = 0;
  }

  /** Muestra a ese dios con eso en las manos. Si mientras carga se pide otra cosa, gana lo último. */
  async muestra(skin: string, mano: EnMano) {
    const clave = `${skin} ${mano === null ? "" : mano === "hoja" ? "hoja" : mano.arma}`;
    if (clave === this.pedida) return;
    this.pedida = clave;
    const n = ++this.pedido;
    const [, arma] = await Promise.all([loadSkin(skin), mano && mano !== "hoja" ? weaponObject(mano.arma) : null]);
    if (n !== this.pedido) return;
    if (skin !== this.skin || !this.char) {
      if (this.char) { this.peana.remove(this.char.body); this.char.dispose(); }
      this.char = buildCharacter(skin);
      if (!this.char) return;
      this.peana.add(this.char.body);
      this.skin = skin;
    }
    this.objeto = null;
    if (mano === "hoja") {
      await this.char.holdBlade();
      if (n === this.pedido) this.sigue(this.char.body.getObjectByName("hoja") ?? null);
    } else {
      this.char.holdWeapon(arma);
      this.sigue(arma);
    }
  }

  private sigue(o: THREE.Object3D | null) {
    this.objeto = o;
    if (!o) return;
    // la caja del objeto en sus propias medidas (después se mueve con la mano)
    o.updateWorldMatrix(true, true);
    const m = new THREE.Matrix4(), inversa = o.matrixWorld.clone().invert();
    this.caja.makeEmpty();
    o.traverse((c) => {
      const malla = c as THREE.Mesh;
      if (!malla.isMesh || !malla.geometry) return;
      malla.geometry.boundingBox ?? malla.geometry.computeBoundingBox();
      this.caja.union(new THREE.Box3().copy(malla.geometry.boundingBox!).applyMatrix4(m.multiplyMatrices(inversa, malla.matrixWorld)));
    });
  }

  /** Cuánto hay que correr la vista (m) para que quepa lo que lleva en las manos. */
  private hueco(): number {
    const o = this.objeto;
    if (!o || this.caja.isEmpty()) return 0;
    const v = new THREE.Vector3(), mitad = Math.tan(THREE.MathUtils.degToRad(CAMPO / 2)) * this.camera.aspect * 0.96;
    let a = 0, b = 0;
    for (let i = 0; i < 8; i++) {
      v.set(i & 1 ? this.caja.max.x : this.caja.min.x, i & 2 ? this.caja.max.y : this.caja.min.y, i & 4 ? this.caja.max.z : this.caja.min.z).applyMatrix4(o.matrixWorld);
      const cabe = mitad * (DISTANCIA + v.z); // a esa distancia de la cámara
      a = Math.min(a, v.x + cabe); b = Math.max(b, v.x - cabe);
    }
    // si sobresale por los dos lados no hay nada que hacer; y el cuerpo no se corre más de 35 cm
    return THREE.MathUtils.clamp(a < 0 && b > 0 ? 0 : a + b, -0.35, 0.35);
  }

  private frame = (now: number) => {
    if (!this.running) return;
    requestAnimationFrame(this.frame);
    const dt = Math.min(0.1, Math.max(0, now - this.last) / 1000);
    this.last = now;
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (!w || !h) return;
    const k = this.renderer.getPixelRatio();
    if (this.canvas.width !== Math.floor(w * k) || this.canvas.height !== Math.floor(h * k)) {
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    }
    this.giro += (this.giroPedido - this.giro) * (1 - Math.exp(-dt * 9));
    this.peana.rotation.y = this.giro;
    this.char?.update(dt, { speed: 0 });
    this.corre += (this.hueco() - this.corre) * (1 - Math.exp(-dt * 7));
    this.camera.position.x = this.corre;
    // la sombra del suelo va en la hoja de estilos: sigue al dios
    this.canvas.parentElement?.style.setProperty("--corre", `${(this.corre / (2 * Math.tan(THREE.MathUtils.degToRad(CAMPO / 2)) * DISTANCIA) * h).toFixed(1)}px`);
    this.renderer.render(this.scene, this.camera);
  };

  start() { if (this.running) return; this.running = true; this.last = performance.now(); requestAnimationFrame(this.frame); }
  stop() { this.running = false; }
}
