// Texturas: fotos de Poly Haven (color, relieve y ARM) y pequeños dibujos por código (brillos, fogonazos y agujeros).
import * as THREE from "three";
import { ktx2Loader } from "./ktx";

const texCache = new Map<string, Promise<THREE.CompressedTexture>>();

/** Texturas fotográficas (Poly Haven, CC0): color, relieve y ARM (oclusión, rugosidad, metal). */
// Llegan comprimidas en KTX2 (ver ktx.ts). Se cargan de forma asíncrona y se asignan al material
// al llegar; `photoTexturesReady()` espera a todas (el mundo lo hace antes de compilar shaders).
const pendingPhotos: Promise<unknown>[] = [];
type PhotoSlot = "map" | "normalMap" | "aoMap" | "roughnessMap" | "metalnessMap";

/** Archivo descargado una sola vez aunque se use a varias escalas (cada escala es una copia que comparte la imagen). */
const fileCache = new Map<string, Promise<THREE.CompressedTexture>>();

function photo(file: string, kind: "diff" | "nor" | "arm", metersPerTile: number, mat: THREE.MeshStandardMaterial, slots: PhotoSlot[]) {
  const key = `${file}_${kind}_${metersPerTile}`;
  let p = texCache.get(key);
  if (!p) {
    const url = `${import.meta.env.BASE_URL}assets/textures/${file}_${kind}.ktx2`;
    let base = fileCache.get(url);
    if (!base) { base = ktx2Loader.loadAsync(url); fileCache.set(url, base); }
    p = base.then((src) => {
      // la primera escala usa la textura cargada; las demás, una copia con la misma imagen (no se vuelve a bajar ni a subir a la GPU)
      const t = src.userData.used ? src.clone() : src;
      src.userData.used = true;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.setScalar(1 / metersPerTile);
      t.anisotropy = 8;
      t.colorSpace = kind === "diff" ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.needsUpdate = true;
      return t;
    });
    texCache.set(key, p);
    pendingPhotos.push(p.catch((e) => console.warn(`Sin textura ${key}`, e)));
  }
  void p.then((t) => {
    for (const slot of slots) (mat as unknown as Record<PhotoSlot, THREE.Texture>)[slot] = t;
    mat.needsUpdate = true;
  }).catch(() => {});
}

/** Empieza a bajar ya fotos que se usarán más tarde (al armar el mapa), en paralelo con lo demás. */
export function prefetchPhotos(files: Iterable<string>) {
  for (const file of files) {
    for (const kind of ["diff", "nor", "arm"]) {
      const url = `${import.meta.env.BASE_URL}assets/textures/${file}_${kind}.ktx2`;
      if (fileCache.has(url)) continue;
      const p = ktx2Loader.loadAsync(url);
      p.catch(() => {}); // si falla, lo avisa quien la use
      fileCache.set(url, p);
    }
  }
}

/** Espera a que lleguen todas las texturas fotográficas pedidas hasta ahora. */
export async function photoTexturesReady() {
  for (;;) {
    const n = pendingPhotos.length;
    await Promise.all(pendingPhotos);
    if (pendingPhotos.length === n) return;
  }
}

export function photoMaterial(file: string, meters: number, opts: { tint?: number; metalness?: number; normal?: number } = {}): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    roughness: 1,
    metalness: opts.metalness ?? 0,
    color: opts.tint ?? 0xffffff,
  });
  photo(file, "diff", meters, m, ["map"]);
  photo(file, "nor", meters, m, ["normalMap"]);
  photo(file, "arm", meters, m, opts.metalness ? ["aoMap", "roughnessMap", "metalnessMap"] : ["aoMap", "roughnessMap"]);
  const n = opts.normal ?? 1;
  m.normalScale.set(n, n);
  return m;
}

/**
 * Proyecta UVs en coordenadas del mundo según la dirección de cada cara,
 * para que la textura tenga siempre el mismo tamaño real (sin estirarse).
 */
export function applyWorldUV(geo: THREE.BufferGeometry) {
  // UV en metros; cada textura define su tamaño real con `repeat`
  const pos = geo.getAttribute("position") as THREE.BufferAttribute;
  const nor = geo.getAttribute("normal") as THREE.BufferAttribute;
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const ax = Math.abs(nor.getX(i)), ay = Math.abs(nor.getY(i)), az = Math.abs(nor.getZ(i));
    let u: number, v: number;
    if (ay >= ax && ay >= az) { u = x; v = z; }
    else if (ax >= az) { u = z; v = y; }
    else { u = x; v = y; }
    uv[i * 2] = u;
    uv[i * 2 + 1] = v;
  }
  geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  return geo;
}

/** Textura radial suave (brillos, fogonazos, polvo). */
export function softSprite(inner = "rgba(255,255,255,1)", outer = "rgba(255,255,255,0)"): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, inner);
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Fogonazo en forma de estrella. */
export function flashSprite(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const ctx = c.getContext("2d")!;
  ctx.translate(64, 64);
  ctx.globalCompositeOperation = "lighter";
  for (let i = 0; i < 6; i++) {
    ctx.rotate(Math.PI / 3 + (i % 2) * 0.2);
    const g = ctx.createLinearGradient(0, 0, 60, 0);
    g.addColorStop(0, "rgba(255,240,200,0.9)");
    g.addColorStop(1, "rgba(255,150,40,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(0, -6); ctx.lineTo(i % 2 ? 46 : 62, 0); ctx.lineTo(0, 6); ctx.fill();
  }
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 30);
  g.addColorStop(0, "rgba(255,255,240,1)");
  g.addColorStop(1, "rgba(255,180,60,0)");
  ctx.fillStyle = g;
  ctx.fillRect(-64, -64, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Agujero de bala con borde quemado. */
export function bulletHoleSprite(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 30);
  g.addColorStop(0, "rgba(5,5,5,1)");
  g.addColorStop(0.25, "rgba(15,14,12,0.95)");
  g.addColorStop(0.5, "rgba(40,36,30,0.45)");
  g.addColorStop(1, "rgba(40,36,30,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
