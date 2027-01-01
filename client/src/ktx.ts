// Texturas comprimidas KTX2 (Basis Universal): ocupan 4 a 8 veces menos memoria de video que un
// PNG, JPEG o WebP, porque la GPU las usa sin descomprimir. Un solo cargador para todo el juego.
import * as THREE from "three";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";

export const ktx2Loader = new KTX2Loader().setTranscoderPath(`${import.meta.env.BASE_URL}basis/`);

let ready = false;

/** Detecta los formatos comprimidos que soporta la GPU. Hay que llamarlo antes de cargar modelos. */
export function initKTX2(renderer: THREE.WebGLRenderer) {
  if (ready) return;
  ktx2Loader.detectSupport(renderer);
  // el decodificador (~0,5 MB) se pide ya, no cuando llega el primer modelo
  void ktx2Loader.init().catch(() => {});
  ready = true;
}

/** Junta varias texturas comprimidas del mismo tamaño en una sola por capas. */
export function apila(ts: THREE.CompressedTexture[], srgb: boolean, aniso: number): THREE.CompressedArrayTexture {
  const a = ts[0], niveles = a.mipmaps!.map((m, i) => {
    const partes = ts.map((t) => (t.mipmaps![i] as unknown as { data: Uint8Array }).data);
    const data = new Uint8Array(partes.reduce((s, p) => s + p.length, 0));
    let o = 0;
    for (const p of partes) { data.set(p, o); o += p.length; }
    return { data, width: m.width, height: m.height };
  });
  const t = new THREE.CompressedArrayTexture(niveles as unknown as ImageData[], a.image.width, a.image.height, ts.length, a.format, a.type);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = aniso;
  t.needsUpdate = true;
  for (const x of ts) x.dispose();
  return t;
}
