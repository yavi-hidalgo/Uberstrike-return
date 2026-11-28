// Publica el juego desde este PC para que otros lo prueben por internet, gratis y sin cuentas:
//  1. compila la versión optimizada del juego (más rápida de cargar que la de desarrollo);
//  2. arranca el servidor de juego (puerto 2567) y la página (puerto 5173, que reenvía /colyseus al 2567);
//  3. abre un túnel rápido de Cloudflare (sin cuenta) y muestra el enlace para compartir.
// Funciona mientras esta ventana siga abierta. Ctrl+C lo cierra todo.
// Uso: npm run publicar          (o: npm run publicar -- --sin-compilar, para saltar el paso 1)
import { spawn, spawnSync, execSync } from "node:child_process";
import { networkInterfaces } from "node:os";
import { connect } from "node:net";

const PAGE_PORT = 5173, GAME_PORT = 2567;
const win = process.platform === "win32";
const children = [];
const log = (msg = "") => console.log(msg);

function line(text) {
  const width = Math.max(56, ...text.map((t) => t.length + 4));
  log("\n" + "=".repeat(width));
  for (const t of text) log("  " + t);
  log("=".repeat(width) + "\n");
}

/** ¿Está libre el puerto? (si algo responde ahí, seguramente `npm run dev` sigue abierto) */
async function portFree(port) {
  const answers = (host) => new Promise((resolve) => {
    const c = connect({ port, host }).once("connect", () => { c.destroy(); resolve(true); }).once("error", () => resolve(false));
    c.setTimeout(800, () => { c.destroy(); resolve(false); });
  });
  for (const host of ["127.0.0.1", "::1"]) if (await answers(host)) return false;
  return true;
}

function run(name, cmd, args) {
  const child = spawn(cmd, args, { shell: win, stdio: ["ignore", "pipe", "pipe"] });
  children.push(child);
  const prefix = (chunk) => chunk.toString().split(/\r?\n/).filter(Boolean).forEach((l) => log(`[${name}] ${l}`));
  child.stdout.on("data", prefix);
  child.stderr.on("data", prefix);
  child.on("exit", (code) => { if (!stopping) { log(`[${name}] se cerró (código ${code}).`); stop(1); } });
  return child;
}

let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const c of children) {
    if (c.exitCode !== null) continue;
    // en Windows, matar a npm no cierra a sus hijos: se cierra el árbol entero
    if (win) { try { execSync(`taskkill /pid ${c.pid} /T /F`, { stdio: "ignore" }); } catch { /* ya cerrado */ } }
    else c.kill("SIGTERM");
  }
  setTimeout(() => process.exit(code), 300);
}
process.on("SIGINT", () => { log("\nCerrando…"); stop(0); });
process.on("SIGTERM", () => stop(0));

async function waitFor(url, seconds) {
  const until = Date.now() + seconds * 1000;
  while (Date.now() < until) {
    try { const r = await fetch(url); if (r.ok) return true; } catch { /* todavía no */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

function lanAddresses() {
  return Object.values(networkInterfaces()).flat().filter((a) => a && a.family === "IPv4" && !a.internal).map((a) => `http://${a.address}:${PAGE_PORT}`);
}

// ---------- 0. Puertos libres ----------
for (const [port, what] of [[PAGE_PORT, "la página"], [GAME_PORT, "el servidor de juego"]]) {
  if (!(await portFree(port))) {
    line([`El puerto ${port} (${what}) ya está en uso.`, "Cierra `npm run dev` (o la otra ventana del juego) y vuelve a intentarlo."]);
    process.exit(1);
  }
}

// ---------- 1. Compilar ----------
if (!process.argv.includes("--sin-compilar")) {
  log("1/3 Compilando la versión optimizada del juego…");
  const b = spawnSync("npm", ["run", "build"], { shell: win, stdio: "inherit" });
  if (b.status !== 0) { log("No se pudo compilar el juego."); process.exit(1); }
}

// ---------- 2. Servidor de juego y página ----------
log("2/3 Arrancando el servidor de juego y la página…");
run("servidor", "npm", ["run", "start", "--workspace", "server"]);
run("página", "npm", ["run", "preview", "--workspace", "client", "--", "--port", String(PAGE_PORT), "--strictPort"]);
if (!(await waitFor(`http://localhost:${PAGE_PORT}/`, 60))) { log("La página no arrancó."); stop(1); }

// ---------- 3. Túnel de Cloudflare ----------
log("3/3 Abriendo el túnel a internet (Cloudflare, sin cuenta)…");
const tunnel = spawn("cloudflared", ["tunnel", "--no-autoupdate", "--url", `http://localhost:${PAGE_PORT}`], { stdio: ["ignore", "pipe", "pipe"] });
children.push(tunnel);
let shown = false;
const watch = (chunk) => {
  const m = chunk.toString().match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
  if (m && !shown) {
    shown = true;
    line([
      "NEONSTRIKE está publicado. Comparte este enlace con tus amigos:",
      "",
      `   ${m[0]}`,
      "",
      "Funciona mientras este PC esté encendido y esta ventana abierta.",
      "La primera carga tarda un poco (descarga mapas y modelos).",
      "Para cerrarlo: Ctrl+C. Cada vez que lo abras, el enlace será otro.",
      ...lanAddresses().map((u, i) => (i === 0 ? `En tu misma red Wi-Fi también sirve: ${u}` : `                                    ${u}`)),
    ]);
  }
};
tunnel.stdout.on("data", watch);
tunnel.stderr.on("data", watch);
tunnel.on("error", (e) => {
  if (e.code !== "ENOENT") { log(`No se pudo abrir el túnel: ${e.message}`); return; }
  line([
    "Falta cloudflared (el programa gratuito que abre el túnel, no pide cuenta).",
    win ? "Instálalo con:  winget install --id Cloudflare.cloudflared" : "Instálalo desde https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/",
    "Luego cierra esta ventana, abre otra terminal y vuelve a ejecutar:  npm run publicar",
    "",
    "Mientras tanto el juego ya funciona en tu red Wi-Fi:",
    ...lanAddresses(),
  ]);
});
tunnel.on("exit", (code) => { if (!stopping && shown) { log(`El túnel se cerró (código ${code}).`); stop(1); } });
setTimeout(() => { if (!shown && tunnel.exitCode === null && !stopping) log("El túnel sigue conectando… (si tarda más de un minuto, revisa tu conexión a internet)"); }, 30000);
