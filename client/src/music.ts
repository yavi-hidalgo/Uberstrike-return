// Música del juego: pistas grabadas (ver CREDITS.md), igualadas a -16 LUFS. Cada una se repite sin
// cortes con un fundido cruzado entre dos copias. En el menú suena el tema principal; en la partida, una
// pista de tensión de fondo que da paso a la de combate cuando hay disparos o daño cerca, y vuelve sola a
// la calma unos segundos después.
import { audioContext } from "./audio";

type Mode = "off" | "menu" | "game";

const BASE = `${import.meta.env.BASE_URL}assets/music/`;
/** Nivel de cada pista con la música al máximo (el combate un poco más alto que la tensión de fondo). */
const LEVEL = { menu: 0.85, calm: 0.5, combat: 0.62 };

/** Una pista en bucle: dos copias que se relevan con un fundido cruzado al llegar al final. */
class Track {
  private els: HTMLAudioElement[] = [];
  private gains: GainNode[] = [];
  private mix: GainNode | null = null;
  private cur = 0;
  private level = 0;
  private silentSince = 0;
  private wanted = false;

  constructor(private file: string, private xfade: number) {}

  private ensure(a: AudioContext, out: AudioNode) {
    if (this.mix) return;
    this.mix = a.createGain();
    this.mix.gain.value = 0;
    this.mix.connect(out);
    for (let i = 0; i < 2; i++) {
      const el = new Audio(BASE + this.file);
      // se descarga al empezar a sonar (la música de la partida, al entrar; la segunda copia, para el bucle)
      el.preload = "none";
      el.crossOrigin = "anonymous";
      const g = a.createGain();
      g.gain.value = i === 0 ? 1 : 0;
      a.createMediaElementSource(el).connect(g).connect(this.mix);
      this.els.push(el); this.gains.push(g);
    }
  }

  /** Lleva el volumen de la pista a `level` en `seconds` (si sube desde cero, empieza a sonar). */
  fade(a: AudioContext, out: AudioNode, level: number, seconds: number) {
    this.ensure(a, out);
    if (Math.abs(level - this.level) < 1e-3 && this.wanted === level > 0) return;
    const g = this.mix!.gain, t = a.currentTime;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(level, t + Math.max(0.05, seconds));
    this.level = level;
    this.wanted = level > 0;
    if (this.wanted) this.play();
    else this.silentSince = performance.now() + seconds * 1000;
  }

  /** Reanuda la copia activa (los navegadores no dejan sonar nada antes del primer clic). */
  play() {
    if (!this.wanted) return;
    const el = this.els[this.cur];
    if (el && el.paused) void el.play().catch(() => { /* se reintenta tras el primer clic */ });
  }

  /** Estado para depurar: qué copia suena, en qué segundo y con qué volumen. */
  state() {
    return { level: +(this.mix?.gain.value ?? 0).toFixed(2), copies: this.els.map((e, i) => ({ paused: e.paused, t: +e.currentTime.toFixed(1), dur: +(e.duration || 0).toFixed(1), g: +this.gains[i].gain.value.toFixed(2) })) };
  }
  /** Solo para probar el bucle: salta cerca del final. */
  seekEnd(left: number) { const el = this.els[this.cur]; if (el?.duration) el.currentTime = el.duration - left; }

  /** Revisión periódica: fundido cruzado al final y pausa cuando lleva un rato en silencio. */
  tick(a: AudioContext) {
    const el = this.els[this.cur];
    if (!el) return;
    if (!this.wanted) {
      if (!el.paused && performance.now() > this.silentSince) this.els.forEach((e) => e.pause());
      return;
    }
    if (!el.duration || el.paused) return;
    // unos segundos antes del final, la otra copia empieza a cargar (sale de la caché del navegador)
    const other = this.els[1 - this.cur];
    if (other.preload === "none" && el.currentTime >= el.duration - this.xfade - 8) other.preload = "auto";
    if (el.currentTime >= el.duration - this.xfade) {
      const next = 1 - this.cur, t = a.currentTime;
      const nx = this.els[next];
      nx.currentTime = 0;
      void nx.play().catch(() => {});
      const gi = this.gains[this.cur].gain, gn = this.gains[next].gain;
      gi.cancelScheduledValues(t); gi.setValueAtTime(gi.value, t); gi.linearRampToValueAtTime(0, t + this.xfade);
      gn.cancelScheduledValues(t); gn.setValueAtTime(0, t); gn.linearRampToValueAtTime(1, t + this.xfade);
      const old = el;
      window.setTimeout(() => { if (this.els[this.cur] !== old) old.pause(); }, this.xfade * 1000 + 200);
      this.cur = next;
    }
  }
}

const tracks = {
  menu: new Track("menu.mp3", 0.8),
  calm: new Track("game_calm.mp3", 3),
  combat: new Track("game_combat.mp3", 3),
};

let mode: Mode = "off";
let volume = 0.5;
let out: GainNode | null = null;
let timer: number | null = null;
/** Tensión de la partida (0..1): sube con cada disparo o golpe cerca y baja sola. */
let tension = 0;
let combat = false;
let lastTick = performance.now();

function output(a: AudioContext): GainNode {
  if (!out) {
    out = a.createGain();
    out.gain.value = volume;
    out.connect(a.destination);
  }
  return out;
}

/** Aplica el estado actual a las tres pistas. */
function apply(seconds: number) {
  const a = audioContext();
  if (!a) return;
  const o = output(a);
  tracks.menu.fade(a, o, mode === "menu" ? LEVEL.menu : 0, seconds);
  // la tensión y el combate se relevan (no suenan juntos: son temas distintos)
  tracks.calm.fade(a, o, mode === "game" && !combat ? LEVEL.calm : 0, combat ? 2.5 : 4);
  tracks.combat.fade(a, o, mode === "game" && combat ? LEVEL.combat : 0, combat ? 2 : 5);
}

function tick() {
  const a = audioContext();
  if (!a) return;
  const now = performance.now(), dt = Math.min(1, (now - lastTick) / 1000);
  lastTick = now;
  if (mode === "game") {
    tension = Math.max(0, tension - dt * 0.05);
    // con margen para no saltar de una pista a otra a cada disparo suelto ni en las pausas de un tiroteo
    // (desde el umbral de entrada, el combate dura al menos ~6 s tras el último disparo)
    const next = combat ? tension > 0.08 : tension > 0.4;
    if (next !== combat) { combat = next; apply(2); }
  }
  for (const t of Object.values(tracks)) t.tick(a);
}

export const music = {
  setMode(m: Mode) {
    if (m === mode) return;
    mode = m;
    tension = 0; combat = false;
    if (timer === null) timer = window.setInterval(tick, 100);
    apply(m === "off" ? 1 : 2);
  },
  setVolume(v: number) {
    volume = Math.max(0, Math.min(1, v));
    if (out) out.gain.value = volume;
  },
  /** Algo pasó cerca (disparo, impacto, daño): la música se tensa. */
  bump(amount: number) { tension = Math.min(1, tension + amount); },
  /** Para depurar desde la consola. */
  debug() { return { mode, tension: +tension.toFixed(2), combat, tracks: Object.fromEntries(Object.entries(tracks).map(([k, t]) => [k, t.state()])) }; },
  debugSeekEnd(name: keyof typeof tracks, left: number) { tracks[name].seekEnd(left); },
};

// Los navegadores no dejan sonar nada hasta el primer clic o tecla: ahí se arranca lo que toque
const wake = () => {
  audioContext();
  apply(1.5);
  for (const t of Object.values(tracks)) t.play();
  window.removeEventListener("pointerdown", wake);
  window.removeEventListener("keydown", wake);
};
window.addEventListener("pointerdown", wake);
window.addEventListener("keydown", wake);
