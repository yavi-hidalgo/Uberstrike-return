// Puntos de agarre de las armas: dónde va cada mano. Están medidos a mano en cada una (`mano`, en zodiaco.ts) y valen
// igual para su versión fina y para la ligera. Todo en el espacio del arma: cañón hacia -Z, arriba +Y.
import * as THREE from "three";
import { SIGNOS } from "./zodiaco";

/** Pieza del arma que las manos tocan (el agua, los cristales, los grabados y la mira no cuentan). */
export const deMano = (o: THREE.Object3D): THREE.Mesh | null => ((o as THREE.Mesh).isMesh && !o.userData.sinMano ? (o as THREE.Mesh) : null);

/**
 *  - grip: empuñadura;
 *  - hueco: centro del hueco del gatillo;
 *  - palma: dónde apoya la palma izquierda bajo el guardamanos, y cuánto mide el arma de abajo arriba en ese punto (`alto`).
 */
export function puntosAgarre(o: THREE.Object3D): { grip: THREE.Vector3; hueco: THREE.Vector3; palma: { y: number; z: number; alto: number } } {
  const { grip, gatillo, palma: [y, z, alto] } = SIGNOS[o.userData.weaponId as string].mano;
  return { grip: new THREE.Vector3(0, grip[0], grip[1]), hueco: new THREE.Vector3(0, gatillo[0], gatillo[1]), palma: { y, z, alto } };
}
