// Sala privada (sala de espera): se entra con su código o su enlace, quien la crea elige mapa, bots y
// duración, y al pulsar «Empezar» se crea la partida privada y todos pasan a ella. Desde ese momento el
// código lleva a la partida (quien llegue tarde entra directamente).
import { Room, matchMaker, type Client } from "@colyseus/core";
import { DEFAULT_MAP, MAPS, PLAYABLE_MAPS } from "../../shared/src/maps";
import { cupo, modoDe, modoEn, seJuega, topeBots, type Modo } from "../../shared/src/modos";
import { BOT_NAME_RE, DEFAULT_ROOM_MINUTES, ROOM_MINUTES, type EmpezarSala, type EstadoSala, type MiembroSala } from "../../shared/src/online";
import { sanitizeName } from "./ArenaRoom";
import { cuentas } from "./cuentas";
import { pasesSala, presencia, salas } from "./online";

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
/** Entre amigos no tiene sentido el entrenamiento, que es de una persona sola. */
const validModo = (v: unknown) => { const m = modoDe(v); return m.id === v && m.personas !== 1 ? m : null; };
const validMap = (v: unknown) => (typeof v === "string" && PLAYABLE_MAPS.includes(v) ? v : null);

interface Miembro extends MiembroSala { uid: string | null }

export class SalaRoom extends Room {
  maxClients = 16;
  private code = "";
  private host = "";
  private map = DEFAULT_MAP;
  private modo: Modo = modoDe(undefined);
  private bots = 3;
  private minutes = DEFAULT_ROOM_MINUTES;
  private members = new Map<string, Miembro>();
  private starting = false;

  onCreate(options: { map?: unknown; modo?: unknown; bots?: unknown } = {}) {
    this.code = salas.nuevoCodigo();
    this.map = validMap(options.map) ?? DEFAULT_MAP;
    this.modo = modoEn((validModo(options.modo) ?? this.modo).id, MAPS[this.map]);
    this.ponBots(options.bots);
    void this.setPrivate(true); // no sale en listas ni se entra por «partida rápida»
    void this.setMetadata({ code: this.code });
    salas.poner(this.code, { tipo: "sala", roomId: this.roomId, map: this.map, code: this.code });

    this.onMessage("ajustes", (client, msg: unknown) => {
      if (client.sessionId !== this.host || this.starting) return;
      const m = (msg ?? {}) as { map?: unknown; modo?: unknown; bots?: unknown; minutes?: unknown };
      const pedido = validMap(m.map);
      let map = pedido ?? this.map, modo = validModo(m.modo) ?? this.modo;
      // Dominio de Zonas solo se juega en los mapas con zonas: al elegir uno, el otro lo acompaña
      if (!seJuega(modo, MAPS[map])) {
        if (pedido) modo = modoEn(modo.id, MAPS[map]);
        else map = PLAYABLE_MAPS.find((id) => seJuega(modo, MAPS[id])) ?? map;
      }
      const max = cupo(modo, MAPS[map]);
      if (modo !== this.modo && this.members.size > max) client.send("error", `En ${modo.nombre} caben ${max} personas y son ${this.members.size}.`);
      else { if (modo !== this.modo && modo.zonas && !isNum(m.bots)) this.bots = topeBots(modo, MAPS[map]); this.modo = modo; this.map = map; }
      this.ponBots(m.bots);
      if (isNum(m.minutes) && ROOM_MINUTES.includes(m.minutes)) this.minutes = m.minutes;
      salas.poner(this.code, { tipo: "sala", roomId: this.roomId, map: this.map, code: this.code });
      for (const mb of this.members.values()) if (mb.uid) presencia.entrar(mb.uid, this.lugar());
      this.sendState();
    });

    this.onMessage("empezar", (client) => {
      if (client.sessionId !== this.host || this.starting) return;
      void this.start();
    });

    this.onMessage("*", () => { /* nada más que escuchar */ });
  }

  private ponBots(n: unknown) {
    this.bots = Math.max(this.modo.minBots, Math.min(topeBots(this.modo, MAPS[this.map]), isNum(n) ? Math.round(n) : this.bots));
  }

  private lugar() {
    return { tipo: "sala" as const, roomId: this.roomId, map: this.map, code: this.code, privada: true };
  }

  onJoin(client: Client, options: { name?: unknown; token?: unknown } = {}) {
    if (this.members.size >= cupo(this.modo, MAPS[this.map])) throw new Error("La sala está llena.");
    const acct = cuentas().session(options.token);
    let name = acct ? acct.name : sanitizeName(options.name, "Invitado");
    if (!acct && (cuentas().nameTaken(name) || BOT_NAME_RE.test(name))) name = "Invitado";
    const m: Miembro = { sid: client.sessionId, name, level: acct ? cuentas().level(acct) : null, uid: acct?.id ?? null };
    this.members.set(client.sessionId, m);
    if (!this.host || !this.members.has(this.host)) this.host = client.sessionId;
    if (acct) presencia.entrar(acct.id, this.lugar());
    this.sendState();
  }

  onLeave(client: Client) {
    const m = this.members.get(client.sessionId);
    this.members.delete(client.sessionId);
    if (m?.uid) presencia.salir(m.uid, this.roomId);
    // si se va quien la creó, la sala pasa a quien llegó después
    if (this.host === client.sessionId) this.host = this.members.keys().next().value ?? "";
    this.sendState();
  }

  onDispose() {
    salas.quitar(this.code, this.roomId);
  }

  private sendState() {
    const st: EstadoSala = {
      code: this.code, host: this.host, map: this.map, modo: this.modo.id, bots: this.bots, minutes: this.minutes,
      max: cupo(this.modo, MAPS[this.map]),
      members: [...this.members.values()].map(({ sid, name, level }) => ({ sid, name, level })),
    };
    this.broadcast("estado", st);
  }

  private async start() {
    this.starting = true;
    try {
      const host = this.members.get(this.host);
      const pase = pasesSala.crear(this.code, host?.uid ?? null);
      const listing = await matchMaker.createRoom("arena", { map: this.map, modo: this.modo.id, bots: this.bots, minutes: this.minutes, pase });
      salas.poner(this.code, { tipo: "partida", roomId: listing.roomId, map: this.map, code: this.code });
      this.broadcast("empezar", { roomId: listing.roomId, map: this.map, code: this.code } satisfies EmpezarSala);
      void this.lock();
    } catch (e) {
      console.error("[sala] no se pudo crear la partida", e);
      this.starting = false;
      this.broadcast("error", "No se pudo empezar la partida. Inténtalo otra vez.");
    }
  }
}
