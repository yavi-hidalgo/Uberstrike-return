// Dibujos del menú (trazos propios, en una cuadrícula de 24×24).
const TRAZOS: Record<string, string> = {
  play: '<path d="M7 4.5v15l12-7.5z" fill="currentColor"/>',
  casco: '<path d="M12 3c-4.6 0-7 3.2-7 7.5V17l4 4v-6l-2-2.5h4.2L12 21l.8-8.5H17L15 15v6l4-4v-6.5C19 6.2 16.6 3 12 3z"/><path d="M12 3v5"/>',
  arma: '<path d="M20.5 3.5L19 9 9.5 18.5l-4-4L15 5z"/><path d="M4 13l7 7M7 17l-3.5 3.5M18 6l-9.5 9.5"/>',
  ajustes: '<circle cx="12" cy="12" r="3.2"/><path d="M12 2.5v3.2M12 18.3v3.2M2.5 12h3.2M18.3 12h3.2M5.3 5.3l2.3 2.3M16.4 16.4l2.3 2.3M5.3 18.7l2.3-2.3M16.4 7.6l2.3-2.3"/>',
  salir: '<path d="M10 4H4.5v16H10M9 12h11M16 7.5l4.5 4.5-4.5 4.5"/>',
  izq: '<path d="M15 5l-7 7 7 7"/>',
  der: '<path d="M9 5l7 7-7 7"/>',
  menos: '<path d="M5 12h14"/>',
  mas: '<path d="M5 12h14M12 5v14"/>',
  gente: '<circle cx="12" cy="8" r="3.4"/><path d="M5 20c.4-4.2 3.2-6.5 7-6.5s6.6 2.3 7 6.5"/>',
  todos: '<path d="M4 3l1 3.5L15.5 17l2-2L7 4.5zM20 3l-1 3.5L8.5 17l-2-2L17 4.5z"/><path d="M13.7 18.8l5-5M18 17.5l3 3M10.3 18.8l-5-5M6 17.5l-3 3"/>',
  zonas: '<path d="M12 2.8l4.2 2.4v4.8L12 12.4 7.8 10V5.2zM5.6 13.6l4.2 2.4v3.6l-2.9 1.6-4.1-2.3v-3.7zM18.4 13.6l2.8 1.6v3.7l-4.1 2.3-2.9-1.6V16z"/><path d="M12 5.4v4" />',
  junto: '<path d="M12 2.5l8 3v6c0 5-3.2 8.3-8 10-4.8-1.7-8-5-8-10v-6z"/><circle cx="8.8" cy="9.8" r="1.7"/><circle cx="15.2" cy="9.8" r="1.7"/><path d="M6 15.5c.3-2 1.3-2.9 2.8-2.9s2.6 1 3.2 2.9c.6-1.9 1.7-2.9 3.2-2.9s2.5.9 2.8 2.9"/>',
  diana: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.7"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/><path d="M12 1.5V6M12 18v4.5M1.5 12H6M18 12h4.5"/>',
  salas: '<path d="M4 20.5h16M6 20.5V4h12v16.5"/><path d="M12 4v16.5M9.3 12v1.5M14.7 12v1.5"/>',
  ranking: '<path d="M3 21v-7h6M9 21V7h6v14M15 11h6v10M2 21h20"/>',
  creditos: '<path d="M12 3l2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 16.8l-5.4 2.9 1.1-6.1L3.2 9.4l6.1-.8z"/>',
  // símbolo de cada dios
  fuego: '<path d="M12 2.5c.6 3.6 5.6 5.7 5.6 11.1a5.6 5.6 0 0 1-11.2 0c0-2.3 1.1-3.8 2.3-5 .2 1.5.8 2.4 1.7 2.9-.4-3.4.3-6.7 1.6-9z"/><path d="M12 19.2a2.4 2.4 0 0 0 2.4-2.5c0-1.5-1.3-2.2-2.4-3.7-1.1 1.5-2.4 2.2-2.4 3.7a2.4 2.4 0 0 0 2.4 2.5z"/>',
  aire: '<path d="M3 9h11.5a2.75 2.75 0 1 0-2.7-3.3"/><path d="M3 13h15.3a2.75 2.75 0 1 1-2.7 3.3"/><path d="M3 17h7.5a2.1 2.1 0 1 1-2.05 2.5"/>',
  agua: '<path d="M12 3c3.2 4.2 6 7.2 6 11a6 6 0 0 1-12 0c0-3.8 2.8-6.8 6-11z"/><path d="M9 14.5a3 3 0 0 0 3 3"/>',
  tierra: '<path d="M12 3l4 6v9l-4 3-4-3V9z"/><path d="M8 9l4 2.5L16 9M12 11.5V21"/><path d="M8 13l-4 2v3.5l4 .5M16 13l4 2v3.5l-4 .5"/>',
};

export type Icono = keyof typeof TRAZOS;

/** Dibujo de línea del color del texto; el tamaño lo pone la hoja de estilos (1em si no se dice otra cosa). */
export function icono(nombre: Icono, grosor = 1.8): SVGSVGElement {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const pon = (o: Record<string, string>) => { for (const [k, v] of Object.entries(o)) s.setAttribute(k, v); };
  pon({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": String(grosor), "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", class: "ico" });
  s.innerHTML = TRAZOS[nombre] ?? "";
  return s;
}
