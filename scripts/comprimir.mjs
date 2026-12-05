// Después de compilar: guarda junto a cada archivo comprimible de client/dist una copia .gz. El servidor
// web (Caddy, `precompressed gzip`) la envía a los navegadores que la aceptan, sin comprimir en cada
// visita. Los modelos .glb (geometría con meshopt) bajan ~35 %, el cielo .hdr ~40 %, el código ~70 %.
// Las texturas KTX2, las imágenes y los sonidos ya vienen comprimidos: no se tocan.
import { readdir, readFile, writeFile, stat } from "node:fs/promises";
import { join, extname } from "node:path";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";

const DIST = fileURLToPath(new URL("../client/dist/", import.meta.url));
const EXT = new Set([".js", ".css", ".html", ".json", ".svg", ".glb", ".gltf", ".bin", ".hdr", ".wasm", ".txt", ".md"]);

async function* files(dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* files(p);
    else yield p;
  }
}

let n = 0, before = 0, after = 0;
const t0 = Date.now();
for await (const f of files(DIST)) {
  if (!EXT.has(extname(f).toLowerCase())) continue;
  const { size } = await stat(f);
  if (size < 1024) continue;
  const gz = gzipSync(await readFile(f), { level: 9 });
  if (gz.length > size * 0.95) continue; // casi no ahorra: el servidor manda el original
  await writeFile(f + ".gz", gz);
  n++; before += size; after += gz.length;
}
console.log(`comprimir: ${n} archivos, ${(before / 1e6).toFixed(1)} MB → ${(after / 1e6).toFixed(1)} MB en ${((Date.now() - t0) / 1000).toFixed(0)} s`);
