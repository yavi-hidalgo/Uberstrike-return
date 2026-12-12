// Sonido del juego con Web Audio.
//
// Los disparos usan grabaciones reales (client/public/assets/sfx, créditos en CREDITS.md) mezcladas
// en capas, como en los shooters comerciales:
//  1. el disparo grabado (cada modelo de arma usa una grabación y un tono propios, con una ligera
//     variación en cada tiro para que una ráfaga no suene a "ametralladora de juguete");
//  2. un golpe grave sintetizado que da peso;
//  3. el mecanismo (bombeo de la escopeta, cerrojo del francotirador);
//  4. eco por convolución que depende del mapa: rebotes entre edificios, nave metálica o montaña.
// Los disparos de otros se oyen desde su dirección, más apagados y con más eco cuanto más lejos,
// y llegan con el retraso real del sonido. Si las grabaciones aún no cargaron, se sintetizan.

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let dryBus: GainNode | null = null;
let revSend: GainNode | null = null;
let convolver: ConvolverNode | null = null;
let masterVolume = 0.8;
/** Filtro de todo el sonido: bajo el agua apaga los agudos (como oír con los oídos tapados). */
let waterFilter: BiquadFilterNode | null = null;
let envId = "";

function ac(): AudioContext | null {
  try {
    if (!ctx) {
      ctx = new AudioContext();
      master = ctx.createGain();
      master.gain.value = masterVolume;
      // Compresor: los disparos seguidos no saturan y el conjunto suena más "lleno"
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -16; comp.knee.value = 10; comp.ratio.value = 4;
      comp.attack.value = 0.003; comp.release.value = 0.18;
      // Limitador final: nunca pasa de 0 dB aunque coincidan muchos disparos y explosiones
      const lim = ctx.createDynamicsCompressor();
      lim.threshold.value = -3; lim.knee.value = 0; lim.ratio.value = 20;
      lim.attack.value = 0.001; lim.release.value = 0.08;
      waterFilter = ctx.createBiquadFilter();
      waterFilter.type = "lowpass"; waterFilter.frequency.value = 22000; waterFilter.Q.value = 0.6;
      master.connect(waterFilter).connect(comp).connect(lim).connect(ctx.destination);
      dryBus = ctx.createGain();
      dryBus.gain.value = 0.78; // margen para la música y para muchos disparos a la vez
      dryBus.connect(master);
      revSend = ctx.createGain();
      convolver = ctx.createConvolver();
      const revReturn = ctx.createGain();
      revReturn.gain.value = 0.75;
      revSend.connect(convolver).connect(revReturn).connect(master);
      applyEnvironment();
    }
    if (ctx.state === "suspended") void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

/** Contexto de audio compartido (lo usa también la música). */
export function audioContext(): AudioContext | null { return ac(); }

// ---------- Eco según el lugar ----------

interface Acoustics {
  /** Duración de la cola (s). */
  decay: number;
  /** Retraso antes de que empiece la cola (s). */
  pre: number;
  /** Brillo de la cola (0..1) y cuánto se apaga con el tiempo. */
  bright: number;
  damp: number;
  /** Rebotes claros: [segundos, volumen]. */
  echoes: [number, number][];
  /** Cuánto eco recibe un disparo propio. */
  wet: number;
}

const ACOUSTICS: Record<string, Acoustics> = {
  // calles entre naves y edificios: rebotes cortos y cola media
  factory: { decay: 2.0, pre: 0.012, bright: 0.5, damp: 1.4, echoes: [[0.11, 0.5], [0.19, 0.34], [0.33, 0.24], [0.54, 0.14]], wet: 0.3 },
  // estación espacial: metal, rebotes muy seguidos y cola brillante
  station: { decay: 1.4, pre: 0.006, bright: 0.8, damp: 2.6, echoes: [[0.028, 0.42], [0.052, 0.32], [0.085, 0.26], [0.13, 0.16]], wet: 0.36 },
  // montaña abierta: eco largo que vuelve desde las laderas
  observatory: { decay: 2.8, pre: 0.02, bright: 0.32, damp: 1.0, echoes: [[0.38, 0.34], [0.72, 0.2], [1.12, 0.11]], wet: 0.26 },
  // sala cerrada enorme de paneles: rebotes lejanos de pared a pared y cola larga
  hipercubo: { decay: 2.6, pre: 0.018, bright: 0.62, damp: 1.5, echoes: [[0.16, 0.38], [0.29, 0.28], [0.45, 0.2], [0.62, 0.12]], wet: 0.34 },
  // islas al aire libre: casi sin cola, con un eco suave que vuelve de los acantilados
  islas: { decay: 1.5, pre: 0.02, bright: 0.42, damp: 1.8, echoes: [[0.42, 0.16], [0.86, 0.08]], wet: 0.16 },
  // castillo: patio y salas de piedra, rebotes medianos de muro a muro y cola larga en las bóvedas
  castillo: { decay: 2.2, pre: 0.014, bright: 0.46, damp: 1.6, echoes: [[0.09, 0.42], [0.17, 0.3], [0.28, 0.2], [0.46, 0.12]], wet: 0.3 },
  menu: { decay: 1.2, pre: 0.01, bright: 0.5, damp: 2, echoes: [], wet: 0.12 },
};
let acoustics = ACOUSTICS.menu;

/** Respuesta al impulso sintética: ruido que decae, se oscurece con el tiempo y tiene rebotes. */
function impulse(a: BaseAudioContext, k: Acoustics): AudioBuffer {
  const sr = a.sampleRate, len = Math.floor(sr * k.decay);
  const buf = a.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      if (t < k.pre) continue;
      const amp = Math.exp((-6.9 * (t - k.pre)) / (k.decay - k.pre));
      const c = Math.max(0.02, k.bright * Math.exp(-t * k.damp));
      lp += c * (Math.random() * 2 - 1 - lp);
      d[i] = lp * amp * 0.6;
    }
    // rebotes: pequeñas ráfagas un poco distintas en cada oído
    for (const [time, gain] of k.echoes) {
      const at = Math.floor((time + (ch ? 0.007 : 0)) * sr), n = Math.floor(0.012 * sr);
      let e = 0;
      for (let i = 0; i < n && at + i < len; i++) {
        e += 0.5 * (Math.random() * 2 - 1 - e);
        d[at + i] += e * gain * Math.exp(-i / (n * 0.35));
      }
    }
  }
  return buf;
}

function applyEnvironment() {
  if (!ctx || !convolver) return;
  convolver.buffer = impulse(ctx, acoustics);
}

// ---------- Grabaciones ----------

const SAMPLES = [
  "rifle_lmg", "rifle_mb", "rifle_sks_a", "rifle_sks_b", "rifle_sks_c", "smg_mb",
  "pistol_mb", "pistol_cz_a", "pistol_cz_b", "pistol_cz_c", "shotgun_10g", "shotgun_mb",
  "sniper_mosin_a", "sniper_mosin_b", "sniper_mosin_c", "e_rifle_a", "e_rifle_b", "e_shotgun", "e_sniper",
  "rocket", "plasma_a", "plasma_b", "explode_big", "explode_small", "pump", "bolt",
  "reload_rifle", "reload_pistol", "reload_shotgun", "click_switch", "click_empty",
  "melee_hit", "slice_a", "slice_b", "slice_c", "flesh_a", "flesh_b", "flesh_c", "thud_heavy",
  "wood_a", "wood_b", "wood_c", "metal_a", "metal_b", "metal_c",
  "air_fast_a", "air_fast_b", "air_fast_c", "air_mid_a", "air_mid_b", "air_mid_c", "air_heavy_a", "air_heavy_b", "air_heavy_c",
  "crack_a", "crack_b", "crack_c", "bong_a", "bong_b", "bong_c", "clank_a", "clank_b", "clank_c",
] as const;
type SampleName = (typeof SAMPLES)[number];

/** Grabación decodificada y el punto donde empieza el sonido (los MP3 traen un poco de silencio). */
const buffers = new Map<SampleName, { buf: AudioBuffer; offset: number }>();
let loading: Promise<void> | null = null;

function onsetOf(buf: AudioBuffer): number {
  const d = buf.getChannelData(0);
  let pk = 0;
  for (let i = 0; i < d.length; i++) pk = Math.max(pk, Math.abs(d[i]));
  const th = pk * 0.03;
  for (let i = 0; i < d.length; i++) if (Math.abs(d[i]) > th) return Math.max(0, i / buf.sampleRate - 0.002);
  return 0;
}

/** Descarga y decodifica las grabaciones (sin crear todavía el AudioContext: el navegador lo pide tras un clic). */
function preload(base: string): Promise<void> {
  if (loading) return loading;
  const dec = new OfflineAudioContext(1, 1, 44100);
  loading = Promise.all(SAMPLES.map(async (name) => {
    try {
      const res = await fetch(`${base}assets/sfx/${name}.mp3`);
      if (!res.ok) return;
      const buf = await dec.decodeAudioData(await res.arrayBuffer());
      buffers.set(name, { buf, offset: onsetOf(buf) });
    } catch { /* se usará el sonido sintetizado */ }
  })).then(() => undefined);
  return loading;
}

interface PlayOpts {
  rate?: number;
  gain?: number;
  delay?: number;
  /** -1 izquierda … 1 derecha */
  pan?: number;
  /** Frecuencia de corte para apagar los agudos (lejanía). */
  lowpass?: number;
  /** Cantidad de eco y de sonido directo. */
  wet?: number;
  dry?: number;
  /** Corta la cola a los n segundos (armas muy rápidas, para que no se emborronen). */
  cut?: number;
}

let voices = 0;
const MAX_VOICES = 48;

function play(name: SampleName, o: PlayOpts = {}): boolean {
  const s = buffers.get(name);
  if (!s) return false;
  const a = ac();
  if (!a || !dryBus || !revSend) return false;
  const gain = o.gain ?? 1;
  if (voices >= MAX_VOICES && gain < 0.6) return true; // demasiados sonidos a la vez: se omiten los débiles
  const src = a.createBufferSource();
  src.buffer = s.buf;
  src.playbackRate.value = o.rate ?? 1;
  const g = a.createGain();
  const t = a.currentTime + (o.delay ?? 0);
  g.gain.setValueAtTime(gain, t);
  let node: AudioNode = src.connect(g);
  if (o.lowpass && o.lowpass < 18000) {
    const f = a.createBiquadFilter();
    f.type = "lowpass"; f.frequency.value = o.lowpass; f.Q.value = 0.5;
    node = node.connect(f);
  }
  if (o.pan) {
    const p = a.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, o.pan));
    node = node.connect(p);
  }
  const dry = a.createGain();
  dry.gain.value = o.dry ?? 1;
  node.connect(dry).connect(dryBus);
  const wet = o.wet ?? acoustics.wet;
  if (wet > 0) {
    const w = a.createGain();
    w.gain.value = wet;
    node.connect(w).connect(revSend);
  }
  src.start(t, s.offset);
  if (o.cut) {
    g.gain.setValueAtTime(gain, t + o.cut);
    g.gain.exponentialRampToValueAtTime(0.0005, t + o.cut + 0.07);
    src.stop(t + o.cut + 0.09);
  }
  voices++;
  src.onended = () => { voices--; };
  return true;
}

const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(Math.random() * xs.length)];

// ---------- Síntesis (capas extra y respaldo) ----------

const noiseCache = new Map<number, AudioBuffer>();
function noiseBuffer(a: AudioContext, duration: number): AudioBuffer {
  const key = Math.round(duration * 1000);
  let buf = noiseCache.get(key);
  if (!buf) {
    const len = Math.floor(a.sampleRate * duration);
    buf = a.createBuffer(1, len, a.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    noiseCache.set(key, buf);
  }
  return buf;
}

/** Tono y volumen del sonido sintetizado que se está generando. */
let rate = 1, vol = 1, synthPan = 0, synthDelay = 0;

function route(a: AudioContext, node: AudioNode, wet = 0) {
  let out = node;
  if (synthPan) { const p = a.createStereoPanner(); p.pan.value = synthPan; out = out.connect(p); }
  out.connect(dryBus!);
  if (wet > 0 && revSend) { const w = a.createGain(); w.gain.value = wet; out.connect(w).connect(revSend); }
}

function noise(duration: number, type: BiquadFilterType, freq: number, gain: number, decay = 2, q = 0.7, delay = 0, wet = 0) {
  const a = ac();
  if (!a || !dryBus) return;
  freq *= rate; gain *= vol;
  const src = a.createBufferSource();
  src.buffer = noiseBuffer(a, duration);
  const f = a.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  const g = a.createGain();
  const t = a.currentTime + delay + synthDelay;
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + duration / decay * 2);
  route(a, src.connect(f).connect(g), wet);
  src.start(t);
}

function tone(freq: number, duration: number, gain: number, type: OscillatorType = "sine", endFreq?: number, delay = 0, wet = 0) {
  const a = ac();
  if (!a || !dryBus) return;
  freq *= rate; gain *= vol;
  if (endFreq) endFreq *= rate;
  const o = a.createOscillator();
  const g = a.createGain();
  const t = a.currentTime + delay + synthDelay;
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (endFreq) o.frequency.exponentialRampToValueAtTime(endFreq, t + duration);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
  route(a, o.connect(g), wet);
  o.start(t);
  o.stop(t + duration + 0.02);
}

/** Golpe grave que da peso al disparo (se nota sobre todo con auriculares o altavoces con graves). */
function thump(f0: number, f1: number, dur: number, gain: number) {
  tone(f0, dur, gain, "sine", f1);
  tone(f0 * 2, dur * 0.5, gain * 0.35, "triangle", f1 * 2);
}

/** Disparo 100 % sintetizado: se usa si las grabaciones no cargaron. */
function synthShot(category: string, energy: boolean) {
  if (energy) {
    tone(980, 0.13, 0.32, "sawtooth", 230); tone(1960, 0.07, 0.12, "square", 600); noise(0.07, "highpass", 3200, 0.22, 3); tone(110, 0.1, 0.25, "sine", 50);
    return;
  }
  switch (category) {
    case "shotgun": noise(0.07, "highpass", 1800, 0.5, 3); noise(0.3, "lowpass", 1100, 0.7, 2.2); tone(90, 0.22, 0.55, "sine", 38); break;
    case "sniper": noise(0.05, "highpass", 3500, 0.6, 3); noise(0.2, "lowpass", 2200, 0.6, 2.5); tone(120, 0.18, 0.5, "sine", 40); break;
    case "pistol": noise(0.04, "highpass", 3000, 0.45, 3); noise(0.12, "lowpass", 2400, 0.45, 2.5); tone(220, 0.08, 0.3, "sine", 70); break;
    default: noise(0.05, "highpass", 2500, 0.5, 3); noise(0.18, "lowpass", 1800, 0.55, 2.5); tone(150, 0.12, 0.45, "sine", 45);
  }
}

// ---------- Recetas de cada tipo de arma ----------

interface Recipe {
  /** Familias de grabaciones: cada modelo de arma usa una familia; cada tiro, una toma al azar de ella. */
  pools: SampleName[][];
  rate: number;
  gain: number;
  /** Golpe grave: [frecuencia inicial, final, duración, volumen]. */
  sub?: [number, number, number, number];
  cut?: number;
  /** Mecanismo después del disparo (solo cerca). */
  mech?: { name: SampleName; delay: number; gain: number; rate?: number };
  /** Capa sintetizada extra (zumbidos de energía, silbido del riel…). */
  extra?: () => void;
}

const SKS: SampleName[] = ["rifle_sks_a", "rifle_sks_b", "rifle_sks_c"];
const CZ: SampleName[] = ["pistol_cz_a", "pistol_cz_b", "pistol_cz_c"];
const MOSIN: SampleName[] = ["sniper_mosin_a", "sniper_mosin_b", "sniper_mosin_c"];

const RECIPES: Record<string, Recipe> = {
  rifle: { pools: [["rifle_lmg"], ["rifle_mb"], SKS], rate: 1, gain: 0.95, sub: [80, 38, 0.16, 0.42] },
  smg: { pools: [["smg_mb"], ["pistol_mb"], SKS], rate: 1.14, gain: 0.85, sub: [95, 45, 0.1, 0.3], cut: 0.32 },
  pistol: { pools: [["pistol_mb"], CZ], rate: 1.04, gain: 0.9, sub: [88, 40, 0.14, 0.5] },
  shotgun: { pools: [["shotgun_10g"], ["shotgun_mb"]], rate: 0.97, gain: 1, sub: [62, 30, 0.26, 0.6], mech: { name: "pump", delay: 0.36, gain: 0.55 } },
  sniper: { pools: [MOSIN, ["rifle_lmg"]], rate: 0.9, gain: 1, sub: [58, 28, 0.3, 0.6], mech: { name: "bolt", delay: 0.5, gain: 0.45 } },
  minigun: { pools: [["smg_mb"], ["rifle_mb"]], rate: 1.04, gain: 0.75, sub: [85, 45, 0.07, 0.25], cut: 0.15 },
  rocket: { pools: [["rocket"]], rate: 1, gain: 1, sub: [55, 30, 0.35, 0.55] },
  plasma: { pools: [["plasma_a"], ["plasma_b"]], rate: 1, gain: 0.9, sub: [70, 34, 0.22, 0.45], extra: () => tone(420, 0.28, 0.12, "sawtooth", 90) },
  rail: {
    pools: [["e_sniper"]], rate: 0.8, gain: 1, sub: [60, 28, 0.35, 0.55],
    extra: () => { tone(240, 0.07, 0.1, "sawtooth", 1900); tone(2600, 0.45, 0.12, "sawtooth", 90, 0.05, 0.3); },
  },
  e_rifle: { pools: [["e_rifle_a"], ["e_rifle_b"]], rate: 1.06, gain: 0.95, sub: [70, 34, 0.14, 0.35] },
  e_smg: { pools: [["e_rifle_a"], ["e_rifle_b"]], rate: 1.3, gain: 0.8, sub: [90, 45, 0.08, 0.25], cut: 0.22 },
  e_pistol: { pools: [["e_sniper"], ["e_rifle_a"]], rate: 1.22, gain: 0.85, sub: [95, 45, 0.09, 0.28] },
  e_shotgun: { pools: [["e_shotgun"]], rate: 1, gain: 1, sub: [60, 30, 0.24, 0.55] },
  e_sniper: {
    pools: [["e_sniper"]], rate: 0.86, gain: 1, sub: [58, 28, 0.3, 0.55],
    extra: () => tone(2400, 0.4, 0.08, "sawtooth", 120, 0.03, 0.35),
  },
};

function recipeFor(fx: { category: string; energy: boolean; cannon?: string }): Recipe {
  if (fx.cannon === "minigun" && fx.energy) return { ...RECIPES.e_smg, cut: 0.14, rate: 1.4 };
  if (fx.cannon) return RECIPES[fx.cannon] ?? RECIPES.rifle;
  return RECIPES[(fx.energy ? "e_" : "") + fx.category] ?? RECIPES[fx.category] ?? RECIPES.rifle;
}

// ---------- Armas blancas: cada una con su voz ----------

/** Material de la parte que golpea un arma blanca. */
export type MeleeKind = "blade" | "wood" | "metal" | "energy";
type AirPool = "fast" | "mid" | "heavy";
const AIR: Record<AirPool, readonly SampleName[]> = {
  fast: ["air_fast_a", "air_fast_b", "air_fast_c"],
  mid: ["air_mid_a", "air_mid_b", "air_mid_c"],
  heavy: ["air_heavy_a", "air_heavy_b", "air_heavy_c"],
};
const FLESH = ["flesh_a", "flesh_b", "flesh_c"] as const;
const SLICE = ["slice_a", "slice_b", "slice_c"] as const;

/** Cómo suena al acertar. */
type HitKind = "slice" | "chop" | "crack" | "nails" | "clank" | "bong" | "zap" | "drain" | "pierce";

/**
 * La voz de un arma blanca:
 *  - `air`: el golpe de aire (grabaciones de una vara cortando el aire), más agudo y corto en hojas
 *    ligeras, grave y largo en bates y palas (`rate` < 1, `lowpass` apaga los agudos);
 *  - `whistle`: silbido fino de la hoja o de una barra redonda (frecuencia, nitidez, volumen);
 *  - `hum`: zumbido de las hojas de energía (frecuencia, forma de onda, cuánto sube con el movimiento,
 *    volumen, y `buzz`: vibración rápida);
 *  - `chirp`: pitido de mecanismo de las hojas futuristas;
 *  - `hit`: el impacto, con `hitRate` (tono) y `ring` (frecuencia del metal que queda sonando).
 */
interface MeleeVoice {
  air: AirPool; rate: number; airGain?: number; lowpass?: number;
  whistle?: [number, number, number];
  hum?: { f: number; wave: OscillatorType; bend: number; gain: number; buzz?: number; dark?: boolean };
  chirp?: [number, number];
  hit: HitKind; hitRate?: number; ring?: number;
}

const VOICES: Record<string, MeleeVoice> = {
  // Katana Oni Koroshi: tajo limpio y rápido; la hoja canta fino
  "778d3dfe4c": { air: "fast", rate: 1.12, whistle: [3300, 9, 0.16], hit: "slice" },
  // Machete: más corto y grueso, golpe seco de hachazo
  "340a3bed23": { air: "fast", rate: 0.94, lowpass: 5200, hit: "chop", hitRate: 0.92 },
  // Katana No Name: muy rápida, con un brillo metálico agudo
  "80d9caaa1f": { air: "fast", rate: 1.28, whistle: [4600, 14, 0.11], chirp: [5200, 0.04], hit: "slice", hitRate: 1.12 },
  // Espadón futurista: hoja ancha, aire grave y largo
  "d0c12e5781": { air: "heavy", rate: 0.86, whistle: [1700, 6, 0.12], hit: "slice", hitRate: 0.8 },
  // Katana futurista: servo que se dispara en cada corte
  "23975f3cbb": { air: "fast", rate: 1.2, chirp: [1100, 0.07], hit: "slice", hitRate: 1.05 },
  // Khopesh: hoja curva, silbido ondulado y gancho metálico al acertar
  "b60ea3fea9": { air: "mid", rate: 1.04, whistle: [2400, 5, 0.15], hit: "slice", hitRate: 0.95, ring: 2600 },
  // Soulsucker: gruñido oscuro y grave que absorbe al acertar
  "6b27a5a86d": { air: "heavy", rate: 0.72, airGain: 0.45, hum: { f: 46, wave: "sawtooth", bend: 1.6, gain: 0.32, buzz: 9, dark: true }, hit: "drain" },
  // Levitron: espadón de energía, zumbido grave y potente
  "b91d507622": { air: "heavy", rate: 0.8, airGain: 0.5, hum: { f: 74, wave: "sawtooth", bend: 1.35, gain: 0.26 }, hit: "zap", hitRate: 0.8 },
  // Neon Blade: zumbido agudo y eléctrico, vibrante
  "e3caffae38": { air: "fast", rate: 1.1, airGain: 0.45, hum: { f: 150, wave: "square", bend: 1.5, gain: 0.12, buzz: 31 }, hit: "zap", hitRate: 1.25 },
  // Espada futurista: zumbido suave y limpio; la estocada pincha con un chispazo agudo
  "0c15905a8d": { air: "mid", rate: 1.2, airGain: 0.5, hum: { f: 112, wave: "triangle", bend: 1.25, gain: 0.26 }, hit: "pierce" },
  // Bate: "vuuum" grave de madera y chasquido seco al dar
  "48095b439e": { air: "heavy", rate: 0.8, lowpass: 2300, hit: "crack" },
  // Bate con clavos: más pesado, y al dar se oyen los clavos
  "425e6efd8d": { air: "heavy", rate: 0.74, lowpass: 2000, hit: "nails" },
  // Palanca: barra redonda que silba al cortar el aire y suena a hierro al golpear
  "75ba882dd7": { air: "mid", rate: 0.95, whistle: [1150, 16, 0.2], hit: "clank", ring: 1900 },
  // Pala vieja: hoja ancha y plana, el clásico "bong"
  "5ea945cb4d": { air: "heavy", rate: 0.7, lowpass: 1800, hit: "bong", hitRate: 0.9 },
  // Pala: estocada con la punta, "bong" más agudo
  "a402ec2c06": { air: "mid", rate: 0.85, lowpass: 2600, hit: "bong", hitRate: 1.12 },
};

const KIND_VOICE: Record<MeleeKind, MeleeVoice> = {
  blade: { air: "fast", rate: 1.1, whistle: [3000, 8, 0.12], hit: "slice" },
  wood: { air: "heavy", rate: 0.8, lowpass: 2300, hit: "crack" },
  metal: { air: "mid", rate: 0.9, hit: "clank", ring: 1700 },
  energy: { air: "mid", rate: 1, airGain: 0.5, hum: { f: 95, wave: "sawtooth", bend: 1.4, gain: 0.22 }, hit: "zap" },
};

function voiceOf(id: string, kind: MeleeKind): MeleeVoice { return VOICES[id] ?? KIND_VOICE[kind]; }

/** Ruido filtrado cuya frecuencia sube y baja como al pasar algo junto al oído. */
function sweepNoise(dur: number, f: number, q: number, gain: number, delay = 0) {
  const a = ac();
  if (!a || !dryBus) return;
  const t = a.currentTime + delay + synthDelay;
  const src = a.createBufferSource();
  src.buffer = noiseBuffer(a, dur);
  const flt = a.createBiquadFilter();
  flt.type = "bandpass"; flt.Q.value = q;
  flt.frequency.setValueAtTime(f * 0.75 * rate, t);
  flt.frequency.linearRampToValueAtTime(f * 1.2 * rate, t + dur * 0.4);
  flt.frequency.linearRampToValueAtTime(f * 0.85 * rate, t + dur);
  const g = a.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain * vol, t + dur * 0.4);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  route(a, src.connect(flt).connect(g), 0.1);
  src.start(t);
  src.stop(t + dur + 0.02);
}

/** Zumbido de una hoja de energía: sube de tono y de brillo al cortar y vuelve a bajar. */
function hum(h: NonNullable<MeleeVoice["hum"]>, dur: number, delay = 0) {
  const a = ac();
  if (!a || !dryBus) return;
  const t = a.currentTime + delay + synthDelay;
  const g = a.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(h.gain * vol, t + dur * 0.35);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  const flt = a.createBiquadFilter();
  flt.type = "lowpass"; flt.Q.value = h.dark ? 4 : 1.5;
  const lo = h.dark ? 260 : 700, hi = h.dark ? 900 : 2600;
  flt.frequency.setValueAtTime(lo, t);
  flt.frequency.exponentialRampToValueAtTime(hi, t + dur * 0.35);
  flt.frequency.exponentialRampToValueAtTime(lo, t + dur);
  let out: AudioNode = flt.connect(g);
  if (h.buzz) {
    // vibración: el volumen tiembla muy rápido
    const trem = a.createGain();
    trem.gain.value = 0.6;
    const lfo = a.createOscillator(), depth = a.createGain();
    lfo.frequency.value = h.buzz; depth.gain.value = 0.4;
    lfo.connect(depth).connect(trem.gain);
    lfo.start(t); lfo.stop(t + dur + 0.05);
    out = g.connect(trem);
  }
  route(a, out, 0.2);
  for (const [k, gk] of [[1, 1], [1.006, 0.7], [2, 0.25]] as const) {
    const o = a.createOscillator();
    o.type = h.wave;
    const f = h.f * k * rate;
    o.frequency.setValueAtTime(f, t);
    o.frequency.exponentialRampToValueAtTime(f * h.bend, t + dur * 0.35);
    o.frequency.exponentialRampToValueAtTime(f * 0.92, t + dur);
    const og = a.createGain();
    og.gain.value = gk;
    o.connect(og).connect(flt);
    o.start(t); o.stop(t + dur + 0.05);
  }
}

/** Metal que queda vibrando tras el golpe (parciales inarmónicos que se apagan). */
function ring(f: number, gain: number, delay = 0) {
  for (const [k, gk, d] of [[1, 1, 0.5], [2.76, 0.5, 0.3], [5.4, 0.25, 0.18]] as const) tone(f * k, d, gain * gk, "sine", f * k * 0.995, delay, 0.25);
}

/** Dónde suena: distancia y dirección (las de otro jugador) o, sin nada, en la cabeza. */
const nearOf = (where?: Where) => (where ? Math.max(0.1, 1 - where.distance / 25) : 1);

/** Dónde suena un disparo de otro: distancia (m) y dirección (-1 izquierda … 1 derecha). */
export interface Where { distance: number; pan: number }

export const sfx = {
  unlock: () => void ac(),
  /** Descarga las grabaciones; se puede llamar antes del primer clic. */
  preload,
  /** Volumen general de los efectos (0..1). */
  setVolume: (v: number) => { masterVolume = Math.max(0, Math.min(1, v)); if (master) master.gain.value = masterVolume; },
  /** Bajo el agua: todo suena apagado y lejano. */
  underwater: (on: boolean) => {
    const a = ac();
    if (!a || !waterFilter) return;
    waterFilter.frequency.setTargetAtTime(on ? 520 : 22000, a.currentTime, on ? 0.04 : 0.08);
  },
  /** Chapuzón al entrar al agua o al salir de ella (más fuerte cuanto más rápido). */
  splash: (strength = 1) => {
    const k = Math.max(0.3, Math.min(1.4, strength));
    vol = k;
    noise(0.5, "bandpass", 900, 0.22, 1.6, 0.9);
    noise(0.35, "highpass", 2600, 0.12, 2.2, 0.7, 0.03);
    thump(110, 50, 0.12, 0.2);
    vol = 1;
  },
  /** Brazada al nadar. */
  stroke: () => { noise(0.32, "bandpass", 700 + Math.random() * 300, 0.07, 1.4, 1.1); },
  /** Aire que se acaba: burbujas al toser bajo el agua. */
  gasp: () => { noise(0.25, "bandpass", 500, 0.25, 2, 2); tone(140, 0.2, 0.12, "sine", 90); },
  /** Acústica del lugar (id del mapa). */
  setEnvironment: (id: string) => {
    if (id === envId) return;
    envId = id;
    acoustics = ACOUSTICS[id] ?? ACOUSTICS.factory;
    applyEnvironment();
  },
  /**
   * Disparo según el arma. Sin `where` es el propio (en la cabeza); con `where`, el de otro jugador.
   * (Por compatibilidad, un número como segundo argumento es el volumen de un disparo lejano.)
   */
  weapon: (fx: { category: string; energy: boolean; pitch: number; soundVariant?: number; cannon?: string }, where?: Where | number) => {
    if (fx.category === "melee") { sfx.swing(); return; }
    const w: Where | null = typeof where === "number" ? { distance: (1 - where) * 70, pan: 0 } : where ?? null;
    const d = w?.distance ?? 0;
    const own = !w;
    const r = recipeFor(fx);
    // tono propio del modelo (dentro de ±6 % para no deformar la grabación) y variación por disparo
    const modelRate = 0.94 + Math.max(0, Math.min(1, (fx.pitch - 0.88) / 0.26)) * 0.12;
    const shotRate = r.rate * modelRate * (0.975 + Math.random() * 0.05);
    const near = own ? 1 : Math.max(0.06, Math.min(0.85, 1 - d / 75));
    const lowpass = own ? 20000 : 700 + 17000 * Math.max(0, 1 - d / 85) ** 2;
    const delay = own ? 0 : Math.min(0.2, d / 343);
    // dirección: cuanto más lejos, más definida (pero sin dejar nunca un oído en silencio)
    const pan = own ? 0 : w!.pan * Math.min(0.75, 0.35 + d / 40);
    const wet = own ? acoustics.wet : Math.min(0.85, acoustics.wet * (1 + d / 35));
    const family = r.pools[Math.floor((fx.soundVariant ?? 0) * r.pools.length) % r.pools.length];
    const played = play(pick(family), { rate: shotRate, gain: r.gain * near, delay, pan, lowpass, wet, dry: own ? 1 : 0.9, cut: r.cut });
    rate = 1; vol = near; synthPan = pan; synthDelay = delay;
    if (!played) synthShot(fx.category, fx.energy);
    // capas de cerca: golpe grave, capa de energía y mecanismo
    if (r.sub && d < 30) {
      const [f0, f1, dur, g] = r.sub;
      vol = near * (own ? 1 : 0.6);
      thump(f0, f1, dur, g);
    }
    if (r.extra && d < 45) { vol = near; r.extra(); }
    if (r.mech && d < 18) play(r.mech.name, { rate: r.mech.rate ?? 1, gain: r.mech.gain * near, delay: delay + r.mech.delay, pan, wet: 0.12, lowpass });
    rate = 1; vol = 1; synthPan = 0; synthDelay = 0;
  },
  /**
   * Arma blanca cortando el aire. Cada arma (`id`) tiene su voz: golpe de aire, silbido de la hoja,
   * zumbido de energía o pitido de mecanismo. `cuts` son los momentos (segundos desde ahora) en los
   * que la hoja corta el aire: un golpe normal tiene uno; el doble corte, dos.
   */
  meleeSwing: (id: string, kind: MeleeKind, cuts: number[] = [0], where?: Where) => {
    const v = voiceOf(id, kind), near = nearOf(where), pan = where?.pan ?? 0;
    const far = where ? Math.min(1, where.distance / 25) : 0;
    vol = near; synthPan = pan;
    for (const d of cuts) {
      const delay = Math.max(0, d - 0.04); // el aire suena justo antes de que la hoja cruce
      const r = v.rate * (0.96 + Math.random() * 0.08);
      play(pick(AIR[v.air]), { rate: r, gain: (v.airGain ?? 0.62) * near, pan, delay, wet: 0.08, lowpass: Math.min(v.lowpass ?? 20000, 20000 - far * 16000) });
      if (v.whistle && far < 0.7) sweepNoise(v.air === "heavy" ? 0.34 : 0.24, v.whistle[0] * r, v.whistle[1], v.whistle[2], delay);
      if (v.hum) hum(v.hum, v.air === "heavy" ? 0.5 : 0.36, Math.max(0, delay - 0.05));
      if (v.chirp && far < 0.6) tone(v.chirp[0], 0.06, v.chirp[1], "square", v.chirp[0] * 2.2, delay, 0.1);
    }
    vol = 1; synthPan = 0;
  },
  /**
   * Golpe que acierta, con el sonido propio del arma: corte, hachazo, chasquido de bate, clavos,
   * hierro, "bong" de pala, chispazo o la descarga oscura del Soulsucker. `delay` en segundos.
   */
  meleeImpact: (id: string, kind: MeleeKind, where?: Where, delay = 0) => {
    const v = voiceOf(id, kind), near = nearOf(where), pan = where?.pan ?? 0;
    const hr = v.hitRate ?? 1;
    const r = () => hr * (0.94 + Math.random() * 0.12);
    const o = (gain: number, extra: Partial<PlayOpts> = {}): PlayOpts => ({ rate: r(), gain: gain * near, pan, delay, wet: 0.12, ...extra });
    vol = near; synthPan = pan;
    let ok = play(pick(FLESH), o(v.hit === "nails" ? 0.85 : 0.6));
    switch (v.hit) {
      case "slice": ok = play(pick(SLICE), o(0.8, { wet: 0.14 })) || ok; break;
      case "chop":
        ok = play(pick(SLICE), o(0.6, { rate: 0.8 * hr })) || ok;
        play(pick(["wood_a", "wood_b", "wood_c"] as const), o(0.45, { rate: 1.3 * hr, lowpass: 3500 }));
        break;
      case "crack":
        ok = play(pick(["crack_a", "crack_b", "crack_c"] as const), o(0.75)) || ok;
        play(pick(["wood_a", "wood_b", "wood_c"] as const), o(0.6, { rate: 0.85 }));
        play("thud_heavy", o(0.4, { rate: 1.1 }));
        break;
      case "nails":
        ok = play(pick(["wood_a", "wood_b", "wood_c"] as const), o(0.8, { rate: 0.8 })) || ok;
        play(pick(FLESH), o(0.55, { rate: 0.75, delay: delay + 0.03 }));
        play("clank_b", o(0.22, { rate: 1.9, lowpass: 9000 }));
        play("thud_heavy", o(0.45));
        break;
      case "clank":
        ok = play(pick(["clank_a", "clank_b", "clank_c"] as const), o(0.75, { wet: 0.2 })) || ok;
        play(pick(["metal_a", "metal_b", "metal_c"] as const), o(0.35));
        break;
      case "bong":
        ok = play(pick(["bong_a", "bong_b", "bong_c"] as const), o(0.85, { wet: 0.25 })) || ok;
        play("thud_heavy", o(0.5, { rate: 0.9 }));
        break;
      case "zap":
        play(pick(SLICE), o(0.35, { rate: 0.75 * hr, wet: 0.2 }));
        noise(0.14, "highpass", 2800 * hr, 0.25, 2, 2, delay); tone(880 * hr, 0.16, 0.12, "sawtooth", 140 * hr, delay); tone(60 * hr, 0.18, 0.3, "sine", 35, delay);
        break;
      case "pierce":
        play(pick(SLICE), o(0.5, { rate: 1.15, wet: 0.16 }));
        tone(1800, 0.12, 0.1, "sawtooth", 3600, delay); noise(0.08, "highpass", 4200, 0.2, 2, 2, delay); tone(90, 0.12, 0.25, "sine", 45, delay);
        break;
      case "drain":
        // descarga oscura: un rugido grave que cae, como si la hoja se tragara el golpe
        play(pick(SLICE), o(0.3, { rate: 0.6, wet: 0.3 }));
        tone(240, 0.42, 0.22, "sawtooth", 48, delay, 0.3); tone(120, 0.5, 0.3, "sine", 32, delay);
        noise(0.4, "lowpass", 500, 0.3, 1.2, 1, delay, 0.3);
        break;
    }
    if (v.ring) ring(v.ring * hr, 0.08, delay);
    if (kind === "energy" || v.hit === "bong" || (kind === "blade" && v.air === "heavy")) play("thud_heavy", o(0.4, { rate: 0.85 }));
    if (!ok) { noise(0.1, "lowpass", 600, 0.5, 2, 0.7, delay); tone(95, 0.12, 0.4, "sine", 50, delay); }
    vol = 1; synthPan = 0;
  },
  /** Arma blanca cortando el aire, sin saber cuál (respaldo). */
  swing: (where?: Where, heavy = 1) => {
    const near = nearOf(where);
    if (play(pick(AIR.mid), { rate: (0.92 + Math.random() * 0.16) / heavy, gain: 0.6 * near, pan: where?.pan ?? 0, wet: 0.08 })) return;
    vol = near; noise(0.18, "bandpass", 900, 0.22, 1.6, 1.4); vol = 1;
  },
  /** Explosión: más fuerte cuanto más cerca (volume 0..1). */
  explosion: (volume: number, big: boolean, pan = 0) => {
    const v = Math.max(0.08, volume);
    const far = 1 - v;
    const ok = play(big ? "explode_big" : "explode_small", { rate: 0.95 + Math.random() * 0.1, gain: v, pan: pan * 0.8, wet: 0.35 + far * 0.4, lowpass: 900 + 18000 * v * v, delay: Math.min(0.15, far * 0.15) });
    vol = v; synthPan = pan * 0.8;
    tone(big ? 60 : 90, big ? 0.6 : 0.35, 0.6, "sine", 26);
    if (!ok) { noise(big ? 1.4 : 0.7, "lowpass", big ? 320 : 600, 0.9, 1.3); noise(0.12, "highpass", 2000, 0.4, 3); }
    vol = 1; synthPan = 0;
  },
  /** Impacto de energía cercano: chisporroteo. */
  zap: (volume: number) => { vol = volume; noise(0.12, "highpass", 2600, 0.12, 2, 2); tone(420, 0.1, 0.08, "square", 120); vol = 1; },
  /** Bala que pasa cerca. */
  whizz: () => { noise(0.14, "bandpass", 2400, 0.16, 2, 6); tone(1800, 0.12, 0.05, "sine", 700); },
  switchWeapon: () => { if (!play("click_switch", { rate: 0.95 + Math.random() * 0.1, gain: 0.6, wet: 0.05 })) { noise(0.05, "bandpass", 1800, 0.18, 2, 3); noise(0.04, "bandpass", 2600, 0.15, 2, 4, 0.12); } },
  /** Gatillo sin munición. */
  empty: () => { if (!play("click_empty", { gain: 0.55, wet: 0.04 })) noise(0.04, "bandpass", 2400, 0.2, 2, 4); },
  /** Confirmación de impacto: más grave y fuerte cuanto más daño. */
  hit: (head: boolean, damage = 20) => {
    const k = Math.min(1, damage / 90);
    tone(head ? 1500 : 1050 - k * 300, 0.05 + k * 0.04, 0.1 + k * 0.08, "triangle");
    if (head) tone(2250, 0.05, 0.06, "sine", undefined, 0.03);
  },
  kill: () => { tone(820, 0.07, 0.12, "triangle"); tone(1230, 0.12, 0.12, "triangle", undefined, 0.07); },
  hurt: () => { noise(0.12, "lowpass", 400, 0.35, 2); tone(90, 0.18, 0.25, "sine", 60); },
  /** Recarga según el tipo de arma. */
  reload: (category = "rifle") => {
    const name: SampleName = category === "shotgun" ? "reload_shotgun" : category === "pistol" ? "reload_pistol" : "reload_rifle";
    if (play(name, { gain: 0.7, wet: 0.06 })) return;
    noise(0.04, "bandpass", 2400, 0.25, 2, 4);
    noise(0.05, "bandpass", 1600, 0.3, 2, 4, 0.55);
    noise(0.04, "bandpass", 3000, 0.25, 2, 5, 1.2);
  },
  /** Pisada: crujido de nieve o golpe sobre piedra/metal. */
  step: (onSnow: boolean) => {
    if (onSnow) noise(0.12, "bandpass", 1800 + Math.random() * 900, 0.09, 2, 1.2);
    else { noise(0.05, "lowpass", 700, 0.12, 2); tone(70 + Math.random() * 20, 0.06, 0.06); }
  },
  jump: () => noise(0.1, "bandpass", 1200, 0.07, 2, 1),
  land: () => { noise(0.12, "lowpass", 500, 0.2, 2); tone(60, 0.1, 0.15); },
  /** Arrastre al deslizarse por el suelo. */
  slide: () => { noise(0.6, "bandpass", 900, 0.16, 1.2, 0.8); noise(0.45, "highpass", 2600, 0.05, 1.5); },
  pickup: () => { tone(660, 0.08, 0.1, "sine"); tone(990, 0.14, 0.1, "sine", undefined, 0.08); },
  /** Trampolín: golpe grave con rebote y un silbido que sube. Con `where`, el de otro jugador. */
  jumpPad: (where?: Where) => {
    vol = nearOf(where); synthPan = where?.pan ?? 0;
    thump(150, 52, 0.24, 0.5);
    tone(200, 0.5, 0.14, "triangle", 820, 0.02, 0.18);
    tone(300, 0.42, 0.07, "sine", 1240, 0.06, 0.18);
    noise(0.8, "bandpass", 1300, 0.12, 1.1, 1.4, 0.04, 0.22);
    vol = 1; synthPan = 0;
  },
};
