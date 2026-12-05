// Pantalla de créditos: muestra CREDITS.md (la misma lista que está en el repositorio, así no hay dos
// copias que se desincronicen). Lo convierte a elementos del DOM con un lector de Markdown mínimo
// (títulos, párrafos, listas, tablas, enlaces y `código`) que nunca usa innerHTML: todo el texto se
// inserta como texto y solo se aceptan enlaces http/https.
import CREDITS from "../../CREDITS.md?raw";

// Secciones del archivo que no tratan del juego en sí.
const SKIP = ["Skills de Claude Code"];

function inline(text: string): (Node | string)[] {
  const out: (Node | string)[] = [];
  const re = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|`([^`]+)`/g;
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[2]) {
      const a = document.createElement("a");
      a.href = m[2];
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = m[1];
      out.push(a);
    } else {
      const c = document.createElement("code");
      c.textContent = m[3];
      out.push(c);
    }
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const node = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string) => {
  const e = document.createElement(tag);
  if (text !== undefined) e.append(...inline(text));
  return e;
};

const cells = (line: string) => line.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());

/** Devuelve el contenido de los créditos listo para insertar en un panel. */
export function creditsContent(): HTMLElement {
  const box = document.createElement("div");
  box.className = "m-credits";
  const lines = CREDITS.replace(/\r/g, "").split("\n");
  let skipping = false;
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) {
      i++;
      if (h[1].length === 1) continue; // el título del panel ya dice "Créditos"
      if (h[1].length === 2) skipping = SKIP.some((s) => h[2].startsWith(s));
      if (!skipping) box.append(node(h[1].length === 2 ? "h3" : "h4", h[2]));
      continue;
    }
    if (!line.trim()) { i++; continue; }
    if (line.trimStart().startsWith("|")) {
      const rows: string[] = [];
      while (i < lines.length && lines[i].trimStart().startsWith("|")) rows.push(lines[i++]);
      if (skipping) continue;
      const table = document.createElement("table");
      const head = document.createElement("thead");
      const tr = document.createElement("tr");
      for (const c of cells(rows[0])) tr.append(node("th", c));
      head.append(tr);
      const body = document.createElement("tbody");
      for (const r of rows.slice(1)) {
        if (/^\s*\|?\s*:?-{2,}/.test(r)) continue; // fila separadora |---|
        const row = document.createElement("tr");
        for (const c of cells(r)) row.append(node("td", c));
        body.append(row);
      }
      table.append(head, body);
      const wrap = document.createElement("div");
      wrap.className = "m-credits-table";
      wrap.append(table);
      box.append(wrap);
      continue;
    }
    if (/^\s*[-*]\s+/.test(line)) {
      const ul = document.createElement("ul");
      while (i < lines.length && lines[i].trim() && !lines[i].startsWith("#") && !lines[i].trimStart().startsWith("|")) {
        const l = lines[i++];
        if (/^\s*[-*]\s+/.test(l)) ul.append(node("li", l.replace(/^\s*[-*]\s+/, "")));
        else ul.lastElementChild?.append(" ", ...inline(l.trim())); // continuación del punto anterior
      }
      if (!skipping) box.append(ul);
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#|\s*\||\s*[-*]\s)/.test(lines[i])) para.push(lines[i++].trim());
    if (!skipping) box.append(node("p", para.join(" ")));
  }
  return box;
}
