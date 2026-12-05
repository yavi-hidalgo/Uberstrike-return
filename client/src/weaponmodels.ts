// Carga los modelos de arma. Todos salen con el mismo formato:
// cañón hacia -Z, arriba +Y, centrados y con su tamaño real (metros).
import * as THREE from "three";
import { ktx2Loader } from "./ktx";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { fixLoader } from "./gltffix";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { buildKestrel } from "./weapon";
import { pistolModel } from "./props";
import { weaponModel } from "../../shared/src/weapons";

const loader = fixLoader(new GLTFLoader());
loader.setMeshoptDecoder(MeshoptDecoder);
loader.setKTX2Loader(ktx2Loader);
const templates = new Map<string, Promise<THREE.Object3D | null>>();

/**
 * Correcciones de orientación de modelos que no vienen con el cañón (o la hoja) hacia -Z.
 * En las armas blancas, -Z es la punta o la cabeza y +Z el mango.
 *  - flip: está al revés (giro de 180° alrededor de Y).
 *  - roll: está boca abajo, con la empuñadura hacia arriba (giro de 180° alrededor del cañón).
 *  - upright: viene de pie, con la punta hacia +Y (se tumba hacia -Z).
 *  - hide: mallas sobrantes que se quitan (por nombre).
 *  - length: largo real en metros, para modelos que vienen a otra escala.
 */
const MODEL_FIX: Record<string, { flip?: boolean; roll?: boolean; upright?: boolean; hide?: string[]; length?: number }> = {
  "75ba882dd7": { flip: true }, // Palanca: el gancho arriba, se sujeta por el extremo recto
  "0c15905a8d": { flip: true }, // Espada futurista
  "d0c12e5781": { upright: true }, // Espadón futurista
  // Armas de fuego, comprobadas por el gatillo y la empuñadura (abajo, el gatillo delante de la
  // empuñadura) y comparadas con la foto de cada autor en Sketchfab
  "2e9bf75870": { flip: true }, // Apec Tactical SMG
  "0d654ecfd3": { flip: true }, // Dystopian Shotgun 24g
  "a2f03e4836": { flip: true }, // Bullpup Revolver
  "5929e6949d": { roll: true }, // Sci-fi Super Shotgun: la empuñadura curva iba arriba
  "11d1839686": { roll: true }, // Quad Barrel Plasma Gun: el riel iba abajo y la culata arriba
  "9fcfabb9cf": { flip: true, roll: true }, // Sci-fi Assault Riffle: culata delante y mira debajo
  "5fc3a77cb8": { roll: true }, // U-Rifle: la mira iba debajo y el bote de energía encima
  "648847589f": { flip: true, roll: true }, // M13-Gaus: el cañón es la caja con rejilla; la horquilla es la culata
  "e2c072b894": { roll: true }, // Lightgun improvisado: empuñadura y gatillo arriba
  "3639c42106": { roll: true }, // Capsule Gun: la cápsula va encima y la empuñadura con aro debajo
  "aeaf541086": { flip: true, roll: true }, // C.A.T. Launcher: la cabeza de gato es la boca; cargadores abajo
  "bf7d92ee04": { flip: true, roll: true }, // Bazuca: la campana es la salida trasera; empuñaduras abajo
  "a8f7b77464": { roll: true }, // Rayo láser EM-90A2: empuñadura y gatillo arriba
  "eb154eac33": { roll: true }, // Cañón de riel: la culata de armazón iba arriba
  "9b3ee25dad": { roll: true }, // Cañón de riel 02: el hueco de la culata y las luces iban al revés
  "77918335d5": { roll: true }, // Lanzacohetes: gatillo y mira arriba (el rótulo se leía de cabeza)
  "76590a6aab": { roll: true }, // Mk-1: empuñadura, gatillo y cargador arriba y la mira debajo
  "3cc4cac6aa": { roll: true }, // Minigun futurista: empuñadura trasera y gatillo por encima del cañón
  "6db0ad4764": { roll: true }, // Remington 870: guardamonte arriba y corredera en el tubo de arriba
  // Honey Badger: boca abajo, a escala de juguete y con un rayo láser de medio metro pegado al cañón
  "0328770df6": { roll: true, hide: ["laser_light"], length: 0.78 },
};

function center(o: THREE.Object3D): THREE.Object3D {
  const g = new THREE.Group();
  g.add(o);
  const box = new THREE.Box3().setFromObject(g);
  const c = box.getCenter(new THREE.Vector3());
  o.position.sub(c);
  return g;
}

function prepare(o: THREE.Object3D) {
  o.traverse((c) => {
    const m = c as THREE.Mesh;
    if (!m.isMesh) return;
    m.castShadow = true;
    m.frustumCulled = false; // el arma en primera persona está pegada a la cámara
  });
}

async function loadTemplate(id: string): Promise<THREE.Object3D | null> {
  if (id === "kestrel") {
    const k = buildKestrel().group;
    k.scale.setScalar(0.82);
    return center(k);
  }
  if (id === "service_pistol") {
    const p = pistolModel();
    if (!p) return null;
    p.rotation.y = Math.PI / 2; // el modelo de Poly Haven apunta a +X
    return center(p);
  }
  // Las armas con brazos se ven en manos de los demás con un modelo suelto equivalente
  const arms = weaponModel(id)?.arms;
  if (arms) return loadTemplate(arms.thirdPerson);
  try {
    const g = await loader.loadAsync(`${import.meta.env.BASE_URL}assets/weapons/${id}.glb`);
    const fix = MODEL_FIX[id];
    if (fix?.hide) {
      const drop: THREE.Object3D[] = [];
      g.scene.traverse((o) => { if (fix.hide!.some((h) => o.name.startsWith(h))) drop.push(o); });
      for (const o of drop) o.removeFromParent();
    }
    if (fix?.flip) g.scene.rotation.y += Math.PI;
    if (fix?.roll) g.scene.rotation.z += Math.PI;
    if (fix?.upright) g.scene.rotation.x -= Math.PI / 2;
    if (fix?.length) {
      g.scene.updateMatrixWorld(true);
      const len = new THREE.Box3().setFromObject(g.scene).getSize(new THREE.Vector3()).z;
      if (len > 0) g.scene.scale.multiplyScalar(fix.length / len);
    }
    return center(g.scene);
  } catch (e) {
    console.warn(`No se pudo cargar el arma ${id}`, e);
    return null;
  }
}

/** Devuelve una copia del modelo del arma (o null si falla). */
export async function weaponObject(id: string): Promise<THREE.Object3D | null> {
  let t = templates.get(id);
  if (!t) {
    t = loadTemplate(id);
    templates.set(id, t);
  }
  const tpl = await t;
  if (!tpl) return null;
  const c = tpl.clone(true);
  prepare(c);
  c.userData.weaponId = id; // para buscar datos precalculados del arma (gunfit.ts)
  return c;
}

/** Puntos de referencia del arma a partir de su caja: cañón, ventana de expulsión y tamaño. */
export function weaponAnchors(o: THREE.Object3D) {
  const box = new THREE.Box3().setFromObject(o);
  const size = box.getSize(new THREE.Vector3());
  return {
    size,
    box,
    muzzle: new THREE.Vector3(0, box.min.y + size.y * 0.72, box.min.z - 0.01),
    ejector: new THREE.Vector3(0.03, box.min.y + size.y * 0.7, box.min.z + size.z * 0.55),
  };
}
