// Botiquines: el maletín que gira sobre el suelo, con su brillo y (en calidad alta) su luz.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import type { Pickup } from "../../shared/src/map";
import { photoMaterial, softSprite } from "./textures";

export interface MapVisuals {
  group: THREE.Group;
  pickups: Map<number, PickupVisual>;
}

export interface PickupVisual {
  root: THREE.Group;
  item: THREE.Group;
  glow: THREE.Sprite;
  light: THREE.PointLight | null;
  baseY: number;
}

/** Metal oscuro del asa: uno solo para todos los botiquines. */
let asa: THREE.MeshStandardMaterial | null = null;
const metalAsa = () => (asa ??= photoMaterial("metal_plate", 0.7, { tint: 0x5c6168, metalness: 0.8 }));

function pickupVisual(x: number, y: number, z: number, withLight: boolean): PickupVisual {
  const root = new THREE.Group();
  root.position.set(x, y, z);
  // Base: anillo luminoso en el suelo
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.42, 0.55, 32),
    new THREE.MeshBasicMaterial({ color: 0xff5a5a, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.03;
  root.add(ring);
  // Maletín médico
  const item = new THREE.Group();
  const caseMat = new THREE.MeshStandardMaterial({ color: 0xeef1f4, roughness: 0.35, metalness: 0.1 });
  const body = new THREE.Mesh(new RoundedBoxGeometry(0.55, 0.36, 0.26, 3, 0.05), caseMat);
  item.add(body);
  const crossMat = new THREE.MeshStandardMaterial({ color: 0xc81e1e, emissive: 0xff2020, emissiveIntensity: 1.6 });
  for (const s of [-1, 1]) {
    const v = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.22, 0.02), crossMat);
    const h = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.07, 0.02), crossMat);
    v.position.z = h.position.z = s * 0.135;
    item.add(v, h);
  }
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.08, 0.018, 6, 16, Math.PI), metalAsa());
  handle.position.y = 0.18;
  item.add(handle);
  item.position.y = 0.75;
  item.traverse((c) => { if ((c as THREE.Mesh).isMesh) c.castShadow = true; });
  root.add(item);
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: softSprite("rgba(255,120,120,0.6)"), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  glow.scale.setScalar(1.6);
  glow.position.y = 0.75;
  root.add(glow);
  let light: THREE.PointLight | null = null;
  if (withLight) {
    light = new THREE.PointLight(0xff6d6d, 3, 4, 2);
    light.position.y = 0.9;
    root.add(light);
  }
  return { root, item, glow, light, baseY: 0.75 };
}

export function buildPickups(quality: "low" | "medium" | "high", pickups: Pickup[]): MapVisuals {
  const group = new THREE.Group();
  const map = new Map<number, PickupVisual>();
  for (const k of pickups) {
    const v = pickupVisual(k.x, k.y, k.z, quality === "high");
    map.set(k.id, v);
    group.add(v.root);
  }
  return { group, pickups: map };
}
