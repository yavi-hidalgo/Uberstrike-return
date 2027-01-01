// Escena 3D: entorno, mapa, jugadores, arma, efectos y postprocesado.
import * as THREE from "three";
import { initKTX2, ktx2Loader } from "./ktx";
import {
  BloomEffect, EffectComposer, EffectPass, Pass, RenderPass, SMAAEffect,
  ToneMappingEffect, ToneMappingMode, VignetteEffect, type Effect,
} from "postprocessing";
import { EYE_HEIGHT } from "../../shared/src/constants";
import type { MapDef } from "../../shared/src/maps";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { fixLoader } from "./gltffix";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { buildPickups, type MapVisuals } from "./mapbuilder";
import { ShotEffects, ViewWeapon } from "./weapon";
import { cargaFilo, creaFilo, Estela } from "./filo";
import { Avatar } from "./avatars";
import { weaponAnchors, weaponObject } from "./weaponmodels";
import { loadBrazos } from "./brazos";
import { photoTexturesReady, softSprite } from "./textures";
import { Tracers } from "./tracers";
import { GlowBatch } from "./billboards";
import { weaponFx, type WeaponFx } from "./fx";
import type { Look } from "../../shared/src/gear";
import { HOJA_ID } from "../../shared/src/weapons";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { N8AOPostPass } from "n8ao";
import { buildExpansion, type ExpansionVisuals } from "./expansion";
import { buildHipercubo, ROOM_FOG, type CubeRoomVisuals } from "./hipercubo";
import { buildIslas, loadIslasAssets, type IslasVisuals } from "./islas";
import { buildCastillo, loadCastilloAssets, type CastilloVisuals } from "./castillo";
import { buildFrontier, loadFrontierAssets, type FrontierVisuals } from "./frontier";
import { buildSelva, loadSelvaAssets, type SelvaVisuals } from "./selva";
import { buildEstacion, loadEstacionAssets, type EstacionVisuals } from "./estacion";

export type Quality = "low" | "medium" | "high";

/** Dibuja el arma encima del escenario dentro de la cadena de postprocesado (suavizado, brillo...). */
class WeaponPass extends Pass {
  constructor(private wScene: THREE.Scene, private wCamera: THREE.Camera, private isVisible: () => boolean) {
    super("WeaponPass");
    this.needsSwap = false;
  }
  render(renderer: THREE.WebGLRenderer, inputBuffer: THREE.WebGLRenderTarget) {
    if (!this.isVisible()) return;
    const auto = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(this.renderToScreen ? null : inputBuffer);
    renderer.clearDepth();
    renderer.render(this.wScene, this.wCamera);
    renderer.autoClear = auto;
  }
}

/** El navegador dibuja con el procesador: aceleración por hardware apagada o tarjeta bloqueada. */
export const SOFTWARE_GPU = /swiftshader|llvmpipe|softpipe|software|basic render/i;
/** Gráficos integrados en el procesador (Intel UHD/Iris, «Radeon Graphics» de los Ryzen, móviles). */
export const INTEGRATED_GPU = /intel(?!.*\barc\b)|radeon\(tm\) graphics|radeon graphics|vega \d+ graphics|mali|adreno|powervr/i;

/**
 * Nombre de la tarjeta gráfica que usa WebGL en este navegador. "" si el navegador lo oculta para que
 * no lo usen para rastrear (Brave responde «Brave»; otros, un genérico como «WebKit WebGL»).
 */
export function gpuName(gl: WebGLRenderingContext | WebGL2RenderingContext): string {
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const name = String((info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) || "").trim();
  return /^(brave|webkit webgl|mozilla|generic renderer)?$/i.test(name) ? "" : name;
}

/**
 * ¿Dibuja el procesador en vez de la tarjeta? Además del nombre (que algunos navegadores ocultan), se pide
 * un contexto WebGL con `failIfMajorPerformanceCaveat`: el navegador lo niega si solo puede dar uno por software.
 */
export function softwareRendering(name: string): boolean {
  if (SOFTWARE_GPU.test(name)) return true;
  try {
    const gl = document.createElement("canvas").getContext("webgl2", { failIfMajorPerformanceCaveat: true });
    if (!gl) return true;
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  } catch { /* sin datos: se supone que hay tarjeta */ }
  return false;
}

/**
 * Calidad guardada; la primera vez se elige según la tarjeta gráfica: con gráficos integrados o sin
 * aceleración por hardware se empieza en baja (en media iba a ~18 FPS en PCs normales).
 */
export function loadQuality(): Quality {
  try {
    const q = localStorage.getItem("arena.quality");
    if (q === "low" || q === "medium" || q === "high") return q;
  } catch { /* sin storage */ }
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    if (gl) {
      const name = gpuName(gl);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
      if (softwareRendering(name) || INTEGRATED_GPU.test(name)) return "low";
    }
  } catch { /* sin WebGL: el juego avisará al crear el mundo */ }
  return "medium";
}

/** De dónde viene el sol hasta que el mapa pone el suyo (en calidad baja, la Fábrica se queda con este). */
const SUN_DIR = new THREE.Vector3(-0.45, 0.62, -0.64).normalize();

export class World {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(72, 1, 0.03, 2000);
  readonly weapon = new ViewWeapon();
  readonly effects: ShotEffects;
  private composer: EffectComposer | null = null;
  private map: MapVisuals;
  private avatars = new Map<number, Avatar>();
  private tracerFx = new Tracers(this.scene);
  private remoteFlash = new THREE.PointLight(0xffb05a, 0, 9, 2);
  private remoteFlashT = 0;
  private numbers: { sp: THREE.Sprite; mat: THREE.SpriteMaterial; tex: THREE.Texture; life: number; vx: number }[] = [];
  private time = 0;
  /** El arma en primera persona se dibuja en su propia escena, con luz de estudio. */
  private hemi!: THREE.HemisphereLight;
  /** Luz principal (el sol; en el Hipercubo, la luz del techo) y su sombra que sigue a la cámara. */
  private sun!: THREE.DirectionalLight;
  private sunDir = SUN_DIR.clone();
  private shadowHalf = 0;
  private expansion: ExpansionVisuals | null = null;
  /** Sala del Hipercubo (cubos, paredes, trampolines). */
  private room: CubeRoomVisuals | null = null;
  /** Tres Islas (relieve, agua, galeones). */
  private islas: IslasVisuals | null = null;
  /** El Castillo (fortaleza, valle y montañas). */
  private orbital: EstacionVisuals | null = null;
  private castle: CastilloVisuals | null = null;
  /** Orbital Frontier (plataformas, zonas y planeta). */
  private frontier: FrontierVisuals | null = null;
  /** Selva Profunda (selva, ruinas, ríos y zonas). */
  private selva: SelvaVisuals | null = null;
  private weaponScene = new THREE.Scene();
  private weaponCamera = new THREE.PerspectiveCamera(60, 1, 0.01, 20);

  /** Nombre de la tarjeta gráfica que usa el navegador. */
  readonly gpuName: string;
  /** El navegador dibuja con el procesador (sin aceleración por hardware). */
  readonly softwareGpu: boolean;
  /** Gráficos integrados (en un portátil con tarjeta NVIDIA/AMD, el navegador puede estar usando estos). */
  readonly integratedGpu: boolean;
  private baseRatio: number;

  constructor(canvas: HTMLCanvasElement, readonly quality: Quality, readonly mapDef: MapDef) {
    const usePost = quality !== "low";
    this.renderer = new THREE.WebGLRenderer({
      canvas, antialias: !usePost, powerPreference: "high-performance", stencil: false,
    });
    const dpr = window.devicePixelRatio || 1;
    this.baseRatio = quality === "high" ? Math.min(dpr, 1.5) : 1;
    this.renderer.setPixelRatio(this.baseRatio);
    // Qué tarjeta gráfica dibuja el juego. Si el navegador tiene la aceleración por hardware apagada,
    // dibuja el procesador (SwiftShader, «Microsoft Basic Render Driver»…) y todo va muy lento.
    this.gpuName = gpuName(this.renderer.getContext());
    this.softwareGpu = softwareRendering(this.gpuName);
    this.integratedGpu = !this.softwareGpu && INTEGRATED_GPU.test(this.gpuName);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    initKTX2(this.renderer);
    this.renderer.toneMapping = usePost ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = quality !== "low";
    this.renderer.shadowMap.type = quality === "high" ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;

    // Sol con sombras y luz de cielo: cada mapa les pone su color y su fuerza al cargarse
    this.hemi = new THREE.HemisphereLight(0x6a7fb8, 0x2a2f3c, 0.9);
    this.scene.add(this.hemi);
    const sun = new THREE.DirectionalLight(0xbfd0ff, 2.1);
    sun.position.copy(SUN_DIR).multiplyScalar(60);
    sun.castShadow = quality !== "low";
    const sz = quality === "high" ? 4096 : 2048;
    sun.shadow.mapSize.set(sz, sz);
    const sc = sun.shadow.camera;
    // La sombra cubre todo el mapa
    const bnd = mapDef.bounds;
    const half = Math.max(bnd.maxX - bnd.minX, bnd.maxZ - bnd.minZ) / 2 + 6;
    const cx = (bnd.minX + bnd.maxX) / 2, cz = (bnd.minZ + bnd.maxZ) / 2;
    sc.left = sc.bottom = -half;
    sc.right = sc.top = half;
    sc.near = 1;
    sc.far = 260;
    sun.position.add(new THREE.Vector3(cx, 30, cz));
    sun.target.position.set(cx, 0, cz);
    this.scene.add(sun.target);
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.03;
    if (quality === "high") sun.shadow.radius = 3;
    this.scene.add(sun);
    this.sun = sun;
    // Mapas grandes: la sombra cubre un cuadrado alrededor del jugador (más nítida que cubrir todo el mapa)
    if (!mapDef.selva && (mapDef.model || mapDef.terrain || mapDef.castle || mapDef.orbital || mapDef.frontier) && quality !== "low") {
      this.shadowHalf = quality === "high" ? 48 : 40;
      sc.left = sc.bottom = -this.shadowHalf;
      sc.right = sc.top = this.shadowHalf;
      sc.far = 320;
      sun.shadow.bias = -0.0003;
      sun.shadow.normalBias = 0.04;
    }

    // Sala cerrada (Hipercubo): luz desde el techo, casi vertical, y la sombra cubre toda la sala
    if (mapDef.cubeRoom) {
      this.sunDir.set(20, 95, 30).normalize();
      sun.position.copy(this.sunDir).multiplyScalar(100);
      sun.target.position.set(0, 0, 0);
      sc.left = sc.bottom = -62;
      sc.right = sc.top = 62;
      sc.near = 30;
      sc.far = 170;
      sun.color.set(0xffffff);
    }

    // El Hipercubo se arma aquí mismo; los demás escenarios se cargan en load()
    if (mapDef.cubeRoom) {
      this.room = buildHipercubo(quality, this.renderer.capabilities.getMaxAnisotropy());
      this.scene.add(this.room.group);
    }
    this.map = buildPickups(quality, mapDef.pickups);
    this.scene.add(this.map.group);

    // Arma en primera persona
    this.camera.rotation.order = "YXZ";
    this.scene.add(this.camera);
    this.setupWeaponScene();
    this.effects = new ShotEffects(this.scene, quality === "low" ? 24 : 64);
    // Destello de los disparos ajenos. Aunque esté apagada (intensidad 0), una luz suma un cálculo de
    // iluminación a CADA píxel de la escena: en calidad baja no se pone.
    if (quality !== "low") this.scene.add(this.remoteFlash);

    if (usePost) {
      this.composer = new EffectComposer(this.renderer, { frameBufferType: THREE.HalfFloatType });
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      // Oclusión ambiental: sombras de contacto en rincones, bajo objetos y entre piezas
      const ao = new N8AOPostPass(this.scene, this.camera, window.innerWidth, window.innerHeight);
      ao.configuration.aoRadius = 2.2;
      ao.configuration.distanceFalloff = 1.2;
      ao.configuration.intensity = 2.6;
      ao.configuration.halfRes = quality !== "high";
      ao.configuration.gammaCorrection = false;
      this.composer.addPass(ao);
      this.composer.addPass(new WeaponPass(this.weaponScene, this.weaponCamera, () => this.weapon.root.visible));
      const effects: Effect[] = [
        new BloomEffect({ intensity: 1.1, luminanceThreshold: 0.75, luminanceSmoothing: 0.2, mipmapBlur: true, radius: 0.7 }),
        new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC }),
        new VignetteEffect({ offset: 0.32, darkness: 0.55 }),
      ];
      if (quality === "high") effects.push(new SMAAEffect());
      this.composer.addPass(new EffectPass(this.camera, ...effects));
    }

    this.resize();
    window.addEventListener("resize", () => this.resize());
  }

  /** Carga los modelos externos. Hay que esperarla antes de crear jugadores. */
  /** `onCompile`: ya está todo descargado y empieza la compilación de los shaders (para la pantalla de carga). */
  async load(onCompile?: () => void) {
    await this.loadContent();
    await photoTexturesReady();
    onCompile?.();
    // un respiro para que se pinte «Preparando gráficos…»: la compilación de abajo ocupa el navegador un rato
    if (onCompile) await new Promise((r) => setTimeout(r, 40));
    // Compila todos los shaders ahora, durante la pantalla de carga, para que la primera vez
    // que se ve algo (un disparo, un botiquín) no haya un tirón.
    this.warmEffects();
    await this.prewarm();
  }

  // ---------- Sin tirones: shaders y texturas listos antes de hacer falta ----------

  private keptPrograms = new WeakSet<object>();
  private keptCount = 0;
  /**
   * Los efectos (trazadoras, chispas, sangre, números de daño) crean y destruyen sus
   * materiales a cada rato; three.js borraba el shader al destruirse el último que lo usaba y volvía a
   * compilarlo en la siguiente ráfaga (un tirón al empezar a disparar). Aquí cada shader compilado se
   * marca como usado una vez más, así no se borra nunca.
   */
  private keepPrograms() {
    const list = this.renderer.info.programs as unknown as { usedTimes?: number }[] | null;
    if (!list || list.length === this.keptCount) return;
    for (const p of list) {
      if (this.keptPrograms.has(p) || typeof p.usedTimes !== "number") continue;
      this.keptPrograms.add(p);
      p.usedTimes++;
    }
    this.keptCount = list.length;
  }

  /**
   * Compila los shaders de todo lo que hay en la escena del mapa y en la del arma (también lo oculto) y
   * sube sus texturas a la tarjeta gráfica. Compilar o subir la primera vez que algo se ve traba el juego.
   */
  async prewarm() {
    const r = this.renderer;
    // compile() (no compileAsync: con algunos materiales su espera interna falla fuera de la promesa
    // y la carga se queda colgada); el navegador termina de compilar en segundo plano si puede
    for (const [sc, cam] of [[this.scene, this.camera], [this.weaponScene, this.weaponCamera]] as const) {
      try { r.compile(sc, cam); } catch (e) { console.warn("No se pudieron precompilar los shaders", e); }
      await new Promise((res) => setTimeout(res, 0));
    }
    await this.programsLinked();
    const seen = new Set<THREE.Texture>();
    for (const sc of [this.scene, this.weaponScene]) {
      sc.traverse((o) => {
        const mat = (o as THREE.Mesh).material;
        if (!mat) return;
        for (const m of Array.isArray(mat) ? mat : [mat]) {
          for (const v of Object.values(m)) if (v instanceof THREE.Texture && !seen.has(v)) { seen.add(v); r.initTexture(v); }
        }
      });
    }
    this.keepPrograms();
  }

  /**
   * compile() solo encarga los shaders: la tarjeta los termina en segundo plano y el primer dibujo se
   * queda esperando. Aquí se espera sin bloquear (la pantalla de carga sigue animándose) hasta que
   * estén todos listos, con un tope por si el navegador no avisa.
   */
  private async programsLinked(maxMs = 20000) {
    if (!this.renderer.extensions.has("KHR_parallel_shader_compile")) return;
    const ext = this.renderer.extensions.get("KHR_parallel_shader_compile") as { COMPLETION_STATUS_KHR: number };
    const gl = this.renderer.getContext();
    const list = (this.renderer.info.programs ?? []) as unknown as { program?: WebGLProgram }[];
    let pending = list.map((p) => p.program).filter((p): p is WebGLProgram => !!p);
    const t0 = performance.now();
    while (pending.length && performance.now() - t0 < maxMs) {
      pending = pending.filter((p) => !gl.getProgramParameter(p, ext.COMPLETION_STATUS_KHR));
      if (pending.length) await new Promise((res) => setTimeout(res, 25));
    }
  }

  private warmGroup = new THREE.Group();
  private warmedWeapons = new Set<string>();
  /** Modelos de armas que pueden aparecer en manos de otros: se cargan ocultos para compilarlos ya. */
  /** Devuelve una promesa si había armas nuevas que preparar (null si ya estaban todas). */
  warmWeapons(ids: string[]): Promise<void> | null {
    if (!this.warmGroup.parent) { this.warmGroup.visible = false; this.scene.add(this.warmGroup); }
    const todo = [...new Set(ids)].filter((id) => id && !this.warmedWeapons.has(id));
    if (!todo.length) return null;
    todo.forEach((id) => this.warmedWeapons.add(id));
    return Promise.all(todo.map((id) => weaponObject(id, true).catch(() => null))).then((objs) => {
      for (const o of objs) if (o) this.warmGroup.add(o);
    });
  }

  /** Lo mismo con las hojas de los dioses que hay en la partida. */
  warmBlades(skins: string[]): Promise<void> | null {
    if (!this.warmGroup.parent) { this.warmGroup.visible = false; this.scene.add(this.warmGroup); }
    const todo = [...new Set(skins)].filter((s) => !this.warmedWeapons.has(`${HOJA_ID}:${s}`));
    if (!todo.length) return null;
    todo.forEach((s) => this.warmedWeapons.add(`${HOJA_ID}:${s}`));
    return Promise.all(todo.map((s) => cargaFilo(s).then(() => creaFilo(s)).catch(() => null))).then((fs) => {
      for (const f of fs) if (f) this.warmGroup.add(f.grupo, new Estela(f.color).malla);
    });
  }

  /** Lanza una vez cada efecto lejos de la vista para que sus shaders se compilen en la carga. */
  private warmEffects() {
    const far = new THREE.Vector3(0, -400, 0), far2 = new THREE.Vector3(0, -400, -5), up = new THREE.Vector3(0, 1, 0);
    const fx = weaponFx("aries");
    this.tracerFx.add(far, far2, fx);
    this.effects.impact(far, up, "metal", fx);
    this.effects.bodyHit(far, false);
    this.effects.bodyHit(far, true);
    this.spawnNumber(far, 25, false, false);
  }

  private async loadContent() {
    const base = import.meta.env.BASE_URL;
    if (this.mapDef.cubeRoom) { this.lightRoom(); return; }
    if (this.mapDef.selva) { await this.loadSelva(); return; }
    if (this.mapDef.terrain) { await this.loadIslas(); return; }
    if (this.mapDef.castle) { await this.loadCastillo(); return; }
    if (this.mapDef.orbital) { await this.loadEstacion(); return; }
    if (this.mapDef.frontier) { await this.loadFrontier(); return; }
    await Promise.all([
      this.loadSunsetSky(`${base}assets/hdri/industrial_sunset_02_puresky_2k.hdr`),
      this.loadMapModel(),
      this.mapDef.expansion
        ? buildExpansion(this.mapDef.expansion, this.quality).then((v) => { this.expansion = v; this.scene.add(v.group); this.addExpansionLights(); })
        : Promise.resolve(),
    ]);
  }

  /**
   * Hipercubo: sala cerrada sin cielo. Luz blanca fría desde el techo, bruma azul clara y reflejos
   * sacados de una foto de la propia sala desde el centro.
   */
  private lightRoom() {
    this.scene.background = new THREE.Color(0x04070f);
    this.hemi.color.set(0xeef3ff);
    this.hemi.groundColor.set(0x5e7bc8);
    this.hemi.intensity = 2.3;
    this.sun.intensity = this.quality === "low" ? 3.6 : 4.4;
    this.renderer.toneMappingExposure = 1.0;
    this.scene.fog = null;
    this.scene.environment = null;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(this.scene, 0.02, 0.5, 260, { position: new THREE.Vector3(0, 18, 0) }).texture;
    this.scene.environmentIntensity = 1.0;
    pmrem.dispose();
    this.scene.fog = new THREE.FogExp2(ROOM_FOG, 0.0045);
  }

  /**
   * Tres Islas: de día, con el sol alto del suroeste, cielo de foto, niebla azul clara a lo lejos y
   * agua turquesa (bajo el agua la niebla y la luz cambian solas en islas.ts).
   */
  private async loadIslas() {
    const assets = await loadIslasAssets(`${import.meta.env.BASE_URL}assets/islas/`);
    const v = buildIslas(this.renderer, this.scene, this.quality, assets);
    this.islas = v;
    this.scene.add(v.group);
    const L = v.light;
    this.sunDir.copy(L.dir);
    this.sun.color.copy(L.color);
    this.sun.intensity = L.intensity;
    this.sun.position.copy(L.dir).multiplyScalar(150);
    this.sun.target.position.set(0, 0, 0);
    this.hemi.color.copy(L.hemiSky);
    this.hemi.groundColor.copy(L.hemiGround);
    this.hemi.intensity = L.hemiIntensity;
    this.scene.environment = L.env;
    this.scene.environmentIntensity = 1;
    this.renderer.toneMappingExposure = L.exposure;
  }

  /** El Castillo: tarde de sol bajo, cielo de foto y bruma cálida en el valle. */
  private async loadCastillo() {
    const assets = await loadCastilloAssets(`${import.meta.env.BASE_URL}assets/castillo/`);
    const v = buildCastillo(this.renderer, this.scene, this.quality, assets);
    this.castle = v;
    this.scene.add(v.group);
    const L = v.light;
    this.sunDir.copy(L.dir);
    this.sun.color.copy(L.color);
    this.sun.intensity = L.intensity;
    this.sun.position.copy(L.dir).multiplyScalar(150);
    this.sun.target.position.set(0, 0, 0);
    this.hemi.color.copy(L.hemiSky);
    this.hemi.groundColor.copy(L.hemiGround);
    this.hemi.intensity = L.hemiIntensity;
    this.scene.environment = L.env;
    this.scene.environmentIntensity = 1;
    this.renderer.toneMappingExposure = L.exposure;
  }

  /** Estación orbital: sol duro del lado de día, la Tierra debajo y estrellas; dentro, luces de cada módulo. */
  private async loadEstacion() {
    const assets = await loadEstacionAssets(`${import.meta.env.BASE_URL}assets/estacion/`);
    const v = buildEstacion(this.renderer, this.scene, this.quality, assets);
    this.orbital = v;
    this.scene.add(v.group);
    const L = v.light;
    this.sunDir.copy(L.dir);
    this.sun.color.copy(L.color);
    this.sun.intensity = L.intensity;
    this.sun.position.copy(L.dir).multiplyScalar(150);
    this.sun.target.position.set(0, 0, 0);
    this.hemi.color.copy(L.hemiSky);
    this.hemi.groundColor.copy(L.hemiGround);
    this.hemi.intensity = L.hemiIntensity;
    this.scene.environment = L.env;
    this.scene.environmentIntensity = L.envIntensity;
    this.renderer.toneMappingExposure = L.exposure;
  }

  /** Orbital Frontier: luz ya calculada en el mapa; el sol y su sombra solo cerca de la cámara. */
  private async loadFrontier() {
    const assets = await loadFrontierAssets(`${import.meta.env.BASE_URL}assets/frontier/`, Math.min(this.quality === "low" ? 4 : 8, this.renderer.capabilities.getMaxAnisotropy()));
    const v = buildFrontier(this.renderer, this.scene, this.quality, assets);
    this.frontier = v;
    this.scene.add(v.group);
    const L = v.light;
    this.sunDir.copy(L.dir);
    this.sun.color.copy(L.color);
    this.sun.intensity = L.intensity;
    this.sun.position.copy(L.dir).multiplyScalar(150);
    this.sun.target.position.set(0, 0, 0);
    this.hemi.color.copy(L.hemiSky);
    this.hemi.groundColor.copy(L.hemiGround);
    this.hemi.intensity = L.hemiIntensity;
    this.scene.environment = L.env;
    this.scene.environmentIntensity = L.envIntensity;
    this.renderer.toneMappingExposure = L.exposure;
  }

  /** Selva Profunda: luz ya calculada; la sombra del sol se dibuja una sola vez, con todo el mapa. */
  private async loadSelva() {
    await this.mapDef.carga?.();
    const assets = await loadSelvaAssets(`${import.meta.env.BASE_URL}assets/selva/`, Math.min(this.quality === "low" ? 2 : this.quality === "high" ? 8 : 4, this.renderer.capabilities.getMaxAnisotropy()));
    const v = buildSelva(this.renderer, this.scene, this.quality, assets);
    this.selva = v;
    this.scene.add(v.group);
    const L = v.light;
    this.sunDir.copy(L.dir);
    this.sun.color.copy(L.color);
    this.sun.intensity = L.intensity;
    if (this.quality !== "low") v.sombra(this.sun);
    else this.sun.position.copy(L.dir).multiplyScalar(150).add(this.sun.target.position);
    this.hemi.intensity = Math.PI;
    this.scene.environment = L.env;
    this.scene.environmentIntensity = L.envIntensity;
    this.renderer.toneMappingExposure = L.exposure;
    if (v.rayos) { (v.rayos as unknown as { cam: THREE.PerspectiveCamera }).cam = this.camera; this.composer?.addPass(v.rayos, 2); }
  }

  /** Dominio de Zonas: dueño y avance de cada zona (luces, haces y aros del escenario). */
  setZonas(z: readonly (readonly number[])[]) { this.frontier?.setZonas(z); this.selva?.setZonas(z); }

  /** La cámara está bajo el agua (Tres Islas). */
  get underwater() { return !!this.islas?.under; }

  /** Destello del trampolín `i` al lanzar a alguien. */
  padPulse(i: number) { this.room?.pulse(i); this.islas?.pulse(i); }

  /** Escenario modelado (Sketchfab): escalado a metros reales y con la calle en y = 0. */
  private async loadMapModel() {
    const m = this.mapDef.model!;
    const loader = fixLoader(new GLTFLoader());
    loader.setMeshoptDecoder(MeshoptDecoder);
    loader.setKTX2Loader(ktx2Loader);
    const g = await loader.loadAsync(`${import.meta.env.BASE_URL}assets/maps/${m.file}`);
    const root = g.scene;
    root.scale.setScalar(m.scale);
    root.position.y = m.groundOffset;
    const shadows = this.quality !== "low";
    for (const name of m.hide ?? []) { const o = root.getObjectByName(name); if (o) o.visible = false; }
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = shadows;
      mesh.receiveShadow = shadows;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of mats) {
        const sm = mat as THREE.MeshStandardMaterial;
        if (sm.map) sm.map.anisotropy = 8;
        // Lámparas encendidas y ventanas con algo de luz interior
        if (/^(Lights|LampPosts)/i.test(sm.name)) { sm.emissive = new THREE.Color(0xffc27a); sm.emissiveIntensity = /^Lights/i.test(sm.name) ? 2.5 : 0.25; }
        if (/Windows/i.test(sm.name)) { sm.emissive = new THREE.Color(0x4a3418); sm.emissiveIntensity = 0.18; sm.emissiveMap = sm.map; }
        // Vallas, rejas, cables y carteles usan el canal alfa de la textura: recorte nítido
        // (también proyecta sombras con su forma) en lugar de mezcla, que se ordena mal.
        if (sm.transparent || sm.alphaTest > 0) {
          sm.alphaTest = Math.max(sm.alphaTest, 0.4);
          sm.transparent = false;
          sm.depthWrite = true;
          sm.side = THREE.DoubleSide;
        }
      }
    });
    root.name = "mapa";
    this.scene.add(root);
    this.addMapLights();
  }

  /** Luz cálida en cada farola y foco del escenario (solo en calidad media y alta). */
  private addMapLights() {
    const lights = this.mapDef.lights ?? [];
    const taken: THREE.Vector3[] = [];
    const glowTex = softSprite("rgba(255,200,130,0.65)");
    const max = this.quality === "high" ? 10 : this.quality === "medium" ? 6 : 0;
    // todos los brillos en una sola llamada de dibujo (antes, un Sprite por foco)
    const glows = new GlowBatch(glowTex);
    for (const [x, y, z, lamp] of lights) {
      const p = new THREE.Vector3(x, y - (lamp ? 0.4 : 0.1), z);
      if (taken.some((q) => q.distanceTo(p) < 1.5)) continue;
      taken.push(p);
      glows.add(p, lamp ? 2.6 : 1.6);
      if (taken.length <= max) {
        const l = new THREE.PointLight(0xffb870, lamp ? 60 : 25, lamp ? 24 : 16, 2);
        l.position.copy(p);
        this.scene.add(l);
      }
    }
    const batch = glows.build();
    if (batch) this.scene.add(batch);
  }

  /**
   * Atardecer: el cielo es una foto HDR (Poly Haven, CC0). Se busca el píxel más brillante para
   * orientar el sol exactamente donde está en la foto, con su color, y la niebla toma el tono del horizonte.
   */
  private async loadSunsetSky(url: string) {
    try {
      const loader = new HDRLoader();
      loader.setDataType(THREE.FloatType);
      const hdr = await loader.loadAsync(url);
      hdr.mapping = THREE.EquirectangularReflectionMapping;
      const { width: W, height: H, data } = hdr.image as { width: number; height: number; data: Float32Array };
      const lum = (i: number) => 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      let best = 0, bx = 0, by = 0;
      for (let y = 0; y < H / 2; y += 2) for (let x = 0; x < W; x += 2) { const l = lum((y * W + x) * 4); if (l > best) { best = l; bx = x; by = y; } }
      const u = (bx + 0.5) / W, v = 1 - (by + 0.5) / H;
      const phi = (u - 0.5) * Math.PI * 2;
      let lat = (v - 0.5) * Math.PI;
      lat = Math.max(lat, THREE.MathUtils.degToRad(16)); // sol muy bajo = todo en sombra: se sube un poco
      this.sunDir.set(Math.cos(phi) * Math.cos(lat), Math.sin(lat), Math.sin(phi) * Math.cos(lat)).normalize();
      // color del sol: promedio alrededor del píxel más brillante, normalizado
      const col = new THREE.Color(0, 0, 0);
      for (let dy = -6; dy <= 6; dy++) for (let dx = -6; dx <= 6; dx++) {
        const i = (Math.min(H - 1, Math.max(0, by + dy)) * W + ((bx + dx + W) % W)) * 4;
        col.r += data[i]; col.g += data[i + 1]; col.b += data[i + 2];
      }
      const mx = Math.max(col.r, col.g, col.b) || 1;
      col.multiplyScalar(1 / mx);
      this.sun.color.copy(col).lerp(new THREE.Color(0xffd2a0), 0.35);
      this.sun.intensity = 3.4;
      // niebla: color medio del horizonte
      const hz = new THREE.Color(0, 0, 0);
      const row = Math.floor(H * 0.5) - 3;
      for (let x = 0; x < W; x += 4) { const i = (row * W + x) * 4; hz.r += data[i]; hz.g += data[i + 1]; hz.b += data[i + 2]; }
      const hm = Math.max(hz.r, hz.g, hz.b) || 1;
      hz.multiplyScalar(0.5 / hm);
      this.scene.fog = new THREE.FogExp2(hz, 0.0024);
      this.scene.background = hdr;
      this.scene.backgroundIntensity = 1;
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      this.scene.environment = pmrem.fromEquirectangular(hdr).texture;
      pmrem.dispose();
      this.scene.environmentIntensity = 0.85;
      this.renderer.toneMappingExposure = 1.0;
      this.hemi.color.set(0xa8b8d8);
      this.hemi.groundColor.set(0x4a3a30);
      this.hemi.intensity = 0.35;
    } catch (e) {
      console.warn("Sin cielo de atardecer; queda un cielo liso.", e);
      this.scene.background = new THREE.Color(0xc9a88a);
      this.scene.fog = new THREE.FogExp2(0xc9a88a, 0.0024);
      this.hemi.intensity = 2;
    }
  }

  /** Focos del patio de la ampliación (solo brillo: al atardecer recién se encienden). */
  private addExpansionLights() {
    const e = this.mapDef.expansion;
    if (!e) return;
    const glows = new GlowBatch(softSprite("rgba(255,214,150,0.6)"));
    for (const [x, y, z, kind] of e.lights) glows.add(new THREE.Vector3(x, y - 0.3, z), kind === 1 ? 2.6 : 1.4, 0.4);
    const batch = glows.build();
    if (batch) this.scene.add(batch);
  }

  /** Carga y coloca en primera persona los brazos del dios elegido, sus armas y su hoja. */
  async equip(loadout: string[], skin: string) {
    const [brazos, ...armas] = await Promise.all([loadBrazos(skin), ...loadout.map((id) => weaponObject(id))]);
    this.weapon.setBrazos(brazos);
    armas.forEach((o, slot) => {
      if (!o) return;
      this.weapon.setSlotModel(slot, o, weaponAnchors(o));
    });
    await this.weapon.setHoja(skin);
  }

  /** Arma que lleva en la mano un rival (se carga la primera vez que se ve). */
  async setAvatarWeapon(playerId: number, weaponId: string) {
    const a = this.avatars.get(playerId);
    if (!a || a.weaponId === weaponId) return;
    a.weaponId = weaponId;
    if (weaponId === HOJA_ID) { a.setBlade(); return; }
    const o = await weaponObject(weaponId, true);
    if (o && a.weaponId === weaponId) a.setWeaponModel(o);
  }

  readonly baseFov = 72;
  /** Zoom de la mira (0 = sin zoom). Igual de rápido a 60 que a 144 imágenes por segundo. */
  setZoom(fov: number, extra = 0, dt = 1 / 60) {
    const target = (fov > 0 ? fov : this.baseFov) + (fov > 0 ? 0 : extra);
    if (Math.abs(this.camera.fov - target) < 0.01) return;
    this.camera.fov += (target - this.camera.fov) * (1 - Math.exp(-dt * 21));
    if (Math.abs(this.camera.fov - target) < 0.2) this.camera.fov = target;
    this.camera.updateProjectionMatrix();
  }

  /**
   * Escena aparte para el arma: luz de estudio suave con un toque frío,
   * para que los materiales se vean como en el visor 3D. Además el arma nunca
   * atraviesa las paredes, porque se dibuja encima del mundo.
   */
  private setupWeaponScene() {
    this.weaponScene.add(this.weapon.root, this.weapon.manos);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.weaponScene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.weaponScene.environmentIntensity = 0.55;
    pmrem.dispose();
    const key = new THREE.DirectionalLight(0xdfe8ff, 2.2);
    key.position.set(-1, 2, 1.5);
    const fill = new THREE.DirectionalLight(0xffd2a0, 0.5);
    fill.position.set(2, 0.5, 1);
    const rim = new THREE.DirectionalLight(0x9fc0ff, 1.4);
    rim.position.set(1, 1, -2);
    this.weaponScene.add(key, fill, rim, new THREE.AmbientLight(0x404a60, 0.6));
  }

  /** Resolución interna (1 = la de la ventana): baja sola si el PC no llega (ver autores.ts). */
  setRenderScale(scale: number) {
    this.renderer.setPixelRatio(this.baseRatio * scale);
    this.resize();
  }

  private resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.composer?.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.weaponCamera.aspect = w / h;
    this.weaponCamera.updateProjectionMatrix();
  }

  setView(x: number, y: number, z: number, yaw: number, pitch: number, roll = 0, lift = 0) {
    this.camera.position.set(x, y + EYE_HEIGHT + lift, z);
    this.camera.rotation.set(pitch, yaw, roll);
  }

  // ---------- Disparos ----------

  /** Disparo propio: fogonazo, trazadoras e impactos según el arma. */
  localShot(hits: { point: THREE.Vector3; normal: THREE.Vector3; kind: string | null }[], fx: WeaponFx) {
    this.weapon.fire(fx);
    this.camera.updateMatrixWorld(true);
    // El arma vive en el espacio de la cámara: lo pasamos al mundo para la trazadora
    const from = this.camera.localToWorld(this.weapon.muzzleWorld());
    for (const h of hits) this.tracerFx.add(from, h.point, fx, () => this.effects.impact(h.point, h.normal, h.kind, fx));
  }

  remoteShot(from: THREE.Vector3, to: THREE.Vector3, normal: THREE.Vector3 | null, kind: string | null, fx: WeaponFx) {
    this.tracerFx.add(from, to, fx, normal ? () => this.effects.impact(to, normal, kind, fx) : undefined);
    // destello breve en el cañón del otro jugador
    const l = this.remoteFlash;
    l.color.set(fx.color);
    l.position.copy(from);
    l.intensity = fx.flashLight * 0.8;
    this.remoteFlashT = 0.06;
  }

  /** Número de daño flotando sobre el jugador al que se acertó, y salpicadura. */
  damageNumber(victimId: number, damage: number, headshot: boolean, kill: boolean) {
    const av = this.avatars.get(victimId);
    if (!av) return;
    const pos = av.group.position.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.4, headshot ? 1.75 : 1.25, (Math.random() - 0.5) * 0.4));
    this.effects.bodyHit(pos, headshot);
    this.spawnNumber(pos, damage, headshot, kill);
  }

  /** Texturas de los números de daño ya dibujados (se repiten mucho: 24, 48, 100…). */
  private numberTex = new Map<string, THREE.CanvasTexture>();
  private spawnNumber(pos: THREE.Vector3, damage: number, headshot: boolean, kill: boolean) {
    const fill = kill ? "#ff5a4a" : headshot ? "#ffd84a" : "#ffffff";
    const key = `${damage}|${fill}`;
    let tex = this.numberTex.get(key);
    if (!tex) {
      const c = document.createElement("canvas");
      c.width = 128; c.height = 64;
      const g = c.getContext("2d")!;
      g.font = "800 46px 'Saira Condensed', sans-serif";
      g.textAlign = "center"; g.textBaseline = "middle";
      g.lineWidth = 6; g.strokeStyle = "rgba(0,0,0,0.85)";
      g.fillStyle = fill;
      g.strokeText(String(damage), 64, 34); g.fillText(String(damage), 64, 34);
      tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      if (this.numberTex.size < 200) this.numberTex.set(key, tex);
    }
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false, sizeAttenuation: false, fog: false });
    const sp = new THREE.Sprite(mat);
    const size = 0.05 + Math.min(0.035, damage / 2500) + (headshot ? 0.012 : 0);
    sp.scale.set(size * 2, size, 1);
    sp.position.copy(pos).add(new THREE.Vector3(0, 0.35, 0));
    sp.renderOrder = 50;
    this.scene.add(sp);
    this.numbers.push({ sp, mat, tex, life: 0.85, vx: (Math.random() - 0.5) * 0.8 });
  }

  // ---------- Jugadores ----------

  upsertAvatar(id: number, name: string, look?: Look, hidden = false): Avatar {
    let a = this.avatars.get(id);
    // su aspecto llegó después de verlo por primera vez
    if (a && look && a.skin !== look.skin) { this.removeAvatar(id); a = undefined; }
    if (!a) {
      a = new Avatar(id, name, look);
      if (hidden) a.group.visible = false;
      this.avatars.set(id, a);
      this.scene.add(a.group);
    } else {
      a.setName(name);
    }
    return a;
  }

  getAvatar(id: number): Avatar | undefined {
    return this.avatars.get(id);
  }

  removeAvatar(id: number) {
    const a = this.avatars.get(id);
    if (!a) return;
    this.scene.remove(a.group);
    a.dispose();
    this.avatars.delete(id);
  }

  avatarIds(): number[] {
    return [...this.avatars.keys()];
  }

  // ---------- Botiquines ----------

  setPickups(active: number[]) {
    const set = new Set(active);
    for (const [id, v] of this.map.pickups) {
      const on = set.has(id);
      v.item.visible = on;
      v.glow.visible = on;
      // la luz no se oculta: se apaga (si cambia la cantidad de luces visibles, three.js recompila todos
      // los materiales iluminados a la vista: un tirón cada vez que alguien recoge un botiquín)
      if (v.light) {
        v.light.userData.on ??= v.light.intensity;
        v.light.visible = true;
        v.light.intensity = on ? v.light.userData.on : 0;
      }
    }
  }

  render(dt: number, view: { speed: number; onGround: boolean; lookDX: number; lookDY: number; reloading: boolean; alive: boolean; aiming: boolean; ads?: boolean; sprinting?: boolean; sliding?: number; reloadSeconds?: number }) {
    this.time += dt;
    this.expansion?.update(this.camera);
    this.room?.update(this.time, this.camera);
    this.islas?.update(this.time, dt, this.camera);
    this.castle?.update(this.time, dt, this.camera);
    this.orbital?.update(this.time, dt, this.camera);
    this.frontier?.update(this.time, dt, this.camera);
    if (this.selva) {
      this.selva.update(this.time, dt, this.camera);
      const a = this.selva.aire;
      this.hemi.color.copy(a.arriba);
      this.hemi.groundColor.copy(a.abajo);
      // sin mapa de sombras, el sol sobre los personajes baja donde la selva lo tapa
      if (this.quality === "low") this.sun.intensity = this.selva.light.intensity * a.sol;
    }
    if (this.shadowHalf > 0) {
      // la caja de sombra sigue a la cámara, alineada a la grilla de píxeles de la sombra (sin parpadeo)
      const texel = (this.shadowHalf * 2) / this.sun.shadow.mapSize.x;
      const c = this.camera.position;
      const tx = Math.round(c.x / texel) * texel, tz = Math.round(c.z / texel) * texel;
      this.sun.target.position.set(tx, 0, tz);
      this.sun.position.copy(this.sunDir).multiplyScalar(150).add(this.sun.target.position);
    }
    for (const v of this.map.pickups.values()) {
      v.item.rotation.y += dt * 1.4;
      v.item.position.y = v.baseY + Math.sin(this.time * 2.2) * 0.07;
    }
    for (const a of this.avatars.values()) a.update(dt);

    this.tracerFx.update(dt);
    if (this.remoteFlashT > 0) { this.remoteFlashT -= dt; if (this.remoteFlashT <= 0) this.remoteFlash.intensity = 0; }
    for (let i = this.numbers.length - 1; i >= 0; i--) {
      const n = this.numbers[i];
      n.life -= dt;
      n.sp.position.y += dt * 1.1;
      n.sp.position.x += n.vx * dt;
      n.mat.opacity = Math.min(1, n.life / 0.3);
      if (n.life <= 0) { this.scene.remove(n.sp); n.mat.dispose(); if (![...this.numberTex.values()].some((t) => t === n.tex)) n.tex.dispose(); this.numbers.splice(i, 1); }
    }
    this.effects.update(dt);
    this.weapon.update(dt, { ...view, visible: view.alive });

    if (this.composer) this.composer.render(dt);
    else this.renderer.render(this.scene, this.camera);
    this.keepPrograms();

    // Sin postprocesado (calidad baja): el arma se dibuja aquí en una segunda pasada
    if (!this.composer && this.weapon.root.visible) {
      const r = this.renderer;
      const prevTone = r.toneMapping;
      r.autoClear = false;
      r.toneMapping = THREE.ACESFilmicToneMapping;
      r.clearDepth();
      r.render(this.weaponScene, this.weaponCamera);
      r.toneMapping = prevTone;
      r.autoClear = true;
    }
  }
}
