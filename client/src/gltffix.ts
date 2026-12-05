// Ajustes a los modelos descargados que se aplican al cargarlos (cualquier GLTFLoader del juego).
import * as THREE from "three";
import type { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

/**
 * Quita la «transmisión» (vidrio físico, KHR_materials_transmission) de los materiales.
 * Basta UN objeto con transmisión en pantalla (los ojos de los soldados, la mira de un fusil, el vidrio
 * del generador…) para que three.js dibuje TODA la escena opaca una segunda vez en cada fotograma, en una
 * textura aparte, solo para ver a través de ese vidrio: el doble de llamadas de dibujo y de triángulos.
 * Esos materiales ya eran semitransparentes por su canal alfa; el vidrio sin textura queda al 45 %.
 */
export function stripTransmission(root: THREE.Object3D) {
  root.traverse((o) => {
    const mat = (o as THREE.Mesh).material;
    if (!mat) return;
    for (const m of Array.isArray(mat) ? mat : [mat]) {
      const p = m as THREE.MeshPhysicalMaterial;
      if (!p.isMeshPhysicalMaterial || !(p.transmission > 0)) continue;
      const glass = /glass/i.test(p.name) && !p.transmissionMap;
      p.transmission = 0;
      p.transmissionMap = null;
      if (glass) { p.transparent = true; p.opacity = Math.min(p.opacity, 0.45); p.depthWrite = false; }
      p.needsUpdate = true;
    }
  });
}

/** Registra en el cargador el ajuste anterior (se aplica a cada modelo que cargue). */
export function fixLoader<T extends GLTFLoader>(loader: T): T {
  loader.register(() => ({
    name: "neonstrike_sin_transmision",
    afterRoot: async (gltf) => { for (const s of gltf.scenes) stripTransmission(s); },
  }));
  return loader;
}
