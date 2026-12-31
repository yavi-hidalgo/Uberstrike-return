// Carga los modelos de arma. Vienen centrados, a su tamaño real (metros), con el cañón hacia -Z y arriba +Y.
import * as THREE from "three";
import { ktx2Loader } from "./ktx";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { fixLoader } from "./gltffix";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { preparaSigno, SIGNOS } from "./zodiaco";

const loader = fixLoader(new GLTFLoader());
loader.setMeshoptDecoder(MeshoptDecoder);
loader.setKTX2Loader(ktx2Loader);
const templates = new Map<string, Promise<THREE.Object3D | null>>();

async function loadTemplate(id: string, lejos: boolean): Promise<THREE.Object3D | null> {
  try {
    const g = await loader.loadAsync(`${import.meta.env.BASE_URL}assets/weapons/${id}${lejos ? "-lejos" : ""}.glb`);
    preparaSigno(id, g.scene, lejos);
    return g.scene;
  } catch (e) {
    console.warn(`No se pudo cargar el arma ${id}`, e);
    return null;
  }
}

/** Devuelve una copia del modelo del arma (o null si falla). `lejos`: la versión ligera, para las que llevan los demás. */
export async function weaponObject(id: string, lejos = false): Promise<THREE.Object3D | null> {
  const clave = lejos ? `${id}-lejos` : id;
  let t = templates.get(clave);
  if (!t) {
    t = loadTemplate(id, lejos);
    templates.set(clave, t);
  }
  const tpl = await t;
  if (!tpl) return null;
  const c = tpl.clone(true);
  c.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.castShadow = !m.userData.efecto;
    m.frustumCulled = false; // el arma en primera persona está pegada a la cámara
  });
  c.userData.weaponId = id; // para buscar sus medidas
  return c;
}

/** Tamaño del arma y por dónde sale la bala. */
export function weaponAnchors(o: THREE.Object3D) {
  const box = new THREE.Box3().setFromObject(o), [y, z] = SIGNOS[o.userData.weaponId as string].mano.boca;
  return { size: box.getSize(new THREE.Vector3()), box, muzzle: new THREE.Vector3(0, y, z - 0.01) };
}
