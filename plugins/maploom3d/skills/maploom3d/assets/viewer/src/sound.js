// A quiet wind bed, rain noise, and occasional bird calls, mixed locally in Web Audio.
export class Ambience {
  constructor() {
    this.enabled = false;
    this.weather = "unknown";
    this.sunAltitude = 0;
  }
  async toggle() {
    if (!this.ctx) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) throw Error("Audio is unavailable in this browser.");
      this.ctx = new Audio();
      const c = this.ctx,
        buffer = c.createBuffer(1, c.sampleRate * 4, c.sampleRate),
        signal = buffer.getChannelData(0);
      let brown = 0;
      for (let i = 0; i < signal.length; i++) {
        brown = (brown + (Math.random() - 0.5) * 0.09) * 0.981;
        signal[i] = brown + (Math.random() - 0.5) * 0.13;
      }
      this.noise = c.createBufferSource();
      this.noise.buffer = buffer;
      this.noise.loop = true;
      this.filter = c.createBiquadFilter();
      this.filter.type = "lowpass";
      this.gain = c.createGain();
      this.gain.gain.value = 0;
      this.noise.connect(this.filter).connect(this.gain).connect(c.destination);
      this.noise.start();
    }
    await this.ctx.resume();
    this.enabled = !this.enabled;
    this.mix(this.weather, this.sunAltitude);
    if (this.enabled) this.birds();
    else clearTimeout(this.timer);
    return this.enabled;
  }
  mix(weather, sunAltitude) {
    this.weather = weather;
    this.sunAltitude = sunAltitude;
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.filter.frequency.setTargetAtTime(
      weather === "garage" ? 155 : weather === "rain" ? 5100 : weather === "snow" ? 260 : 730,
      t,
      0.5,
    );
    this.gain.gain.setTargetAtTime(
      !this.enabled
        ? 0
        : weather === "rain"
          ? 0.42
          : weather === "snow"
            ? 0.09
            : 0.15,
      t,
      0.28,
    );
  }
  birds() {
    clearTimeout(this.timer);
    this.timer = setTimeout(
      () => {
        if (!this.enabled) return;
        if (
          this.weather === "clear" &&
          this.sunAltitude > 0 &&
          !document.hidden
        ) {
          const c = this.ctx,
            t = c.currentTime;
          for (let i = 0; i < 2; i++) {
            const o = c.createOscillator(),
              g = c.createGain(),
              start = t + i * 0.16;
            o.type = "sine";
            o.frequency.setValueAtTime(1900 + Math.random() * 600, start);
            o.frequency.exponentialRampToValueAtTime(3250, start + 0.09);
            g.gain.setValueAtTime(0.0001, start);
            g.gain.exponentialRampToValueAtTime(0.013, start + 0.035);
            g.gain.exponentialRampToValueAtTime(0.0001, start + 0.12);
            o.connect(g).connect(c.destination);
            o.start(start);
            o.stop(start + 0.13);
            o.onended = () => {
              o.disconnect();
              g.disconnect();
            };
          }
        }
        this.birds();
      },
      3500 + Math.random() * 7000,
    );
  }
}
