// Resolución adaptable: si el juego va por debajo de ~45 FPS durante un par de segundos, dibuja la
// escena con menos píxeles (hasta el 60 % de la resolución de la ventana) y la estira; cuando sobra
// rendimiento, la vuelve a subir. Solo ayuda si lo que falta es potencia de la tarjeta gráfica para
// rellenar píxeles (pantallas grandes, gráficos integrados): después de cada bajada se comprueba si los
// FPS mejoraron y, si no, se deshace y no se vuelve a intentar durante un minuto.
export class AutoResolution {
  scale = 1;
  private low = 0;
  private high = 0;
  private probe: { from: number; fps: number; t: number } | null = null;
  private pausedUntil = 0;

  constructor(private apply: (scale: number) => void, private min = 0.6) {}

  /** `dt` en segundos, `fps` el promedio actual, `now` en milisegundos. */
  update(dt: number, fps: number, now: number) {
    if (this.probe) {
      this.probe.t += dt;
      if (this.probe.t < 3) return;
      if (fps < this.probe.fps * 1.06) { this.set(this.probe.from); this.pausedUntil = now + 60000; }
      this.probe = null;
      return;
    }
    if (now < this.pausedUntil) return;
    if (fps < 45 && this.scale > this.min) {
      this.low += dt;
      if (this.low > 2) {
        this.low = 0;
        this.probe = { from: this.scale, fps, t: 0 };
        this.set(Math.max(this.min, this.scale - 0.15));
      }
    } else this.low = 0;
    if (fps > 57 && this.scale < 1) {
      this.high += dt;
      if (this.high > 8) { this.high = 0; this.set(Math.min(1, this.scale + 0.15)); }
    } else this.high = 0;
  }

  private set(s: number) {
    this.scale = Math.round(s * 100) / 100;
    this.apply(this.scale);
  }
}
