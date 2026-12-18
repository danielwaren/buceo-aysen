// Audio 100 % sintetizado con Web Audio: regulador (inhalación), burbujas (exhalación),
// ambiente submarino, motor lejano de una lancha, clics de delfín y campanita de registro.
export class DiveAudio {
  constructor() { this.ctx = null; this.breathLevel = 1; }

  init() {
    if (this.ctx) return;
    const ctx = this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.master = ctx.createGain(); this.master.gain.value = 0.9;
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 3;
    this.master.connect(comp).connect(ctx.destination);
    this.breathBus = ctx.createGain(); this.breathBus.connect(this.master);
    this.envBus = ctx.createGain(); this.envBus.gain.value = 0.9; this.envBus.connect(this.master);

    const mk = (sec, fn) => { const b = ctx.createBuffer(1, ctx.sampleRate * sec, ctx.sampleRate); const d = b.getChannelData(0); fn(d); return b; };
    this.white = mk(3, (d) => { for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; });
    this.brown = mk(6, (d) => { let l = 0; for (let i = 0; i < d.length; i++) { l = (l + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = l * 3.5; } });

    // Ambiente: rumor grave con lenta respiración del mar
    const amb = this.loop(this.brown);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 260;
    const ag = ctx.createGain(); ag.gain.value = 0.5;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.07; const lg = ctx.createGain(); lg.gain.value = 0.18;
    lfo.connect(lg).connect(ag.gain); lfo.start();
    amb.connect(lp).connect(ag).connect(this.envBus);
    // siseo de partículas / oleaje lejano
    const hs = this.loop(this.white);
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 700; bp.Q.value = 0.6;
    const hg = ctx.createGain(); hg.gain.value = 0.012;
    const lfo2 = ctx.createOscillator(); lfo2.frequency.value = 0.11; const lg2 = ctx.createGain(); lg2.gain.value = 0.008;
    lfo2.connect(lg2).connect(hg.gain); lfo2.start();
    hs.connect(bp).connect(hg).connect(this.envBus);

    // Motor de lancha lejana (centros de cultivo en el canal)
    const eng = ctx.createOscillator(); eng.type = 'sawtooth'; eng.frequency.value = 41;
    const eng2 = ctx.createOscillator(); eng2.type = 'square'; eng2.frequency.value = 82.5;
    const elp = ctx.createBiquadFilter(); elp.type = 'lowpass'; elp.frequency.value = 160;
    this.engGain = ctx.createGain(); this.engGain.gain.value = 0;
    const e2g = ctx.createGain(); e2g.gain.value = 0.3;
    eng.connect(elp); eng2.connect(e2g).connect(elp); elp.connect(this.engGain).connect(this.envBus);
    eng.start(); eng2.start();
    this.nextBoat = ctx.currentTime + 40;

    // superficie: olas chapoteando contra el casco y viento (solo con la cabeza fuera del agua)
    const sw = this.loop(this.white);
    const sbp = ctx.createBiquadFilter(); sbp.type = 'bandpass'; sbp.frequency.value = 700; sbp.Q.value = 0.4;
    const mod = ctx.createGain(); mod.gain.value = 1;
    const slfo = ctx.createOscillator(); slfo.frequency.value = 0.21; const slg = ctx.createGain(); slg.gain.value = 0.55;
    slfo.connect(slg).connect(mod.gain); slfo.start();
    this.surfGain = ctx.createGain(); this.surfGain.gain.value = 0;
    sw.connect(sbp).connect(mod).connect(this.surfGain).connect(this.master);
    this.above = false;
  }

  // con la cabeza fuera del agua: se oye el aire libre y el mar apagado
  setAbove(v) {
    if (!this.ctx) return;
    this.above = v;
    const t = this.ctx.currentTime;
    this.surfGain.gain.setTargetAtTime(v ? 0.05 : 0, t, 0.15);
    this.envBus.gain.setTargetAtTime(v ? 0.1 : 0.85, t, 0.2);
    this.breathBus.gain.setTargetAtTime(v ? 0.25 : this.breathLevel, t, 0.2);
  }

  // chapuzón: golpe de agua y luego el rugido sordo de las burbujas
  splash(k = 1) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const s = this.noise(this.white, t, 1.4);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(6000, t); lp.frequency.exponentialRampToValueAtTime(400, t + 1.2);
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.45 * k, t + 0.015); g.gain.exponentialRampToValueAtTime(0.001, t + 1.3);
    s.connect(lp).connect(g).connect(this.master);
    const b = this.noise(this.brown, t + 0.08, 2.6);
    const lp2 = ctx.createBiquadFilter(); lp2.type = 'lowpass'; lp2.frequency.value = 520;
    const g2 = ctx.createGain(); g2.gain.setValueAtTime(0, t + 0.08); g2.gain.linearRampToValueAtTime(0.9 * k, t + 0.25); g2.gain.exponentialRampToValueAtTime(0.001, t + 2.6);
    b.connect(lp2).connect(g2).connect(this.master);
  }

  loop(buf) { const s = this.ctx.createBufferSource(); s.buffer = buf; s.loop = true; s.loopStart = 0; s.start(0, Math.random() * buf.duration); return s; }
  noise(buf, t, dur) { const s = this.ctx.createBufferSource(); s.buffer = buf; s.start(t, Math.random() * Math.max(0, buf.duration - dur - 0.1), dur + 0.05); return s; }

  setBreathLevel(v) { this.breathLevel = v; if (!this.ctx) return; this.breathBus.gain.setTargetAtTime(v, this.ctx.currentTime, 0.3); }

  // Inhalación: apertura de válvula a demanda + siseo metálico
  inhale(dur, effort = 0) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime + 0.01;
    const click = this.noise(this.white, t, 0.03);
    const ch = ctx.createBiquadFilter(); ch.type = 'highpass'; ch.frequency.value = 2500;
    const cg = ctx.createGain(); cg.gain.setValueAtTime(0.35, t); cg.gain.exponentialRampToValueAtTime(0.001, t + 0.03);
    click.connect(ch).connect(cg).connect(this.breathBus);

    const src = this.noise(this.white, t, dur);
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 700;
    const b1 = ctx.createBiquadFilter(); b1.type = 'bandpass'; b1.frequency.value = 2300 + effort * 400; b1.Q.value = 0.9;
    const pk = ctx.createBiquadFilter(); pk.type = 'peaking'; pk.frequency.value = 1150; pk.Q.value = 6; pk.gain.value = 9;
    const g = ctx.createGain();
    const peak = 0.55 + effort * 0.25;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.18);
    g.gain.linearRampToValueAtTime(peak * 0.8, t + dur * 0.7);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    b1.frequency.setValueAtTime(2000, t); b1.frequency.linearRampToValueAtTime(2700 + effort * 500, t + dur);
    src.connect(hp).connect(b1).connect(pk).connect(g).connect(this.breathBus);
    // garganta (aire por la boquilla)
    const s2 = this.noise(this.white, t, dur);
    const lp = ctx.createBiquadFilter(); lp.type = 'bandpass'; lp.frequency.value = 500; lp.Q.value = 1.2;
    const g2 = ctx.createGain(); g2.gain.setValueAtTime(0.0001, t); g2.gain.exponentialRampToValueAtTime(0.16, t + 0.3); g2.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s2.connect(lp).connect(g2).connect(this.breathBus);
  }

  // Exhalación: estruendo de burbujas por el escape del regulador
  exhale(dur, effort = 0) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime + 0.01;
    const src = this.noise(this.brown, t, dur);
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 230; bp.Q.value = 0.9;
    const am = ctx.createGain(); am.gain.value = 0;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(1.2 + effort * 0.5, t + 0.12);
    g.gain.linearRampToValueAtTime(0.9, t + dur * 0.75); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    // modulación irregular = gorgoteo
    for (let k = 0; k < dur * 22; k++) am.gain.setValueAtTime(0.35 + Math.random() * 0.65, t + k / 22);
    src.connect(bp).connect(am).connect(g).connect(this.breathBus);
    const s2 = this.noise(this.white, t, dur);
    const b2 = ctx.createBiquadFilter(); b2.type = 'bandpass'; b2.frequency.value = 1000; b2.Q.value = 2.5;
    const g2 = ctx.createGain(); g2.gain.setValueAtTime(0.0001, t); g2.gain.exponentialRampToValueAtTime(0.07, t + 0.1); g2.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s2.connect(b2).connect(g2).connect(this.breathBus);
    // burbujas individuales (barrido ascendente corto)
    const n = Math.floor(dur * (30 + effort * 15));
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2200; lp.connect(this.breathBus);
    for (let i = 0; i < n; i++) {
      const bt = t + Math.random() * dur * 0.95;
      const f0 = 220 + Math.random() * 700;
      const o = ctx.createOscillator(); o.type = 'sine';
      o.frequency.setValueAtTime(f0, bt); o.frequency.exponentialRampToValueAtTime(f0 * (1.8 + Math.random()), bt + 0.05);
      const og = ctx.createGain(); og.gain.setValueAtTime(0.0001, bt); og.gain.exponentialRampToValueAtTime(0.05 + Math.random() * 0.07, bt + 0.006); og.gain.exponentialRampToValueAtTime(0.0001, bt + 0.06);
      o.connect(og).connect(lp); o.start(bt); o.stop(bt + 0.07);
    }
  }

  chime() {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    [880, 1320, 1760].forEach((f, i) => {
      const o = ctx.createOscillator(); o.frequency.value = f;
      const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t + i * 0.07); g.gain.exponentialRampToValueAtTime(0.07, t + i * 0.07 + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.07 + 0.9);
      o.connect(g).connect(this.envBus); o.start(t + i * 0.07); o.stop(t + 1.2);
    });
  }

  // Delfín chileno: trenes de clics de ecolocalización (no silban mucho, usan clics de alta frecuencia)
  dolphin() {
    if (!this.ctx) return;
    const ctx = this.ctx;
    for (let train = 0; train < 3; train++) {
      const t0 = ctx.currentTime + train * 0.7 + Math.random() * 0.2;
      const n = 12 + Math.floor(Math.random() * 15);
      for (let i = 0; i < n; i++) {
        const t = t0 + i * (0.018 + i * 0.0015);
        const s = this.noise(this.white, t, 0.006);
        const hp = ctx.createBiquadFilter(); hp.type = 'bandpass'; hp.frequency.value = 6000 + Math.random() * 3000; hp.Q.value = 3;
        const g = ctx.createGain(); g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.006);
        s.connect(hp).connect(g).connect(this.envBus);
      }
    }
  }

  // Lobo marino: gruñido grave bajo el agua
  sealion() {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime + 0.05;
    const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(110, t); o.frequency.linearRampToValueAtTime(80, t + 0.9);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 500;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.1); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.0);
    o.connect(lp).connect(g).connect(this.envBus); o.start(t); o.stop(t + 1.1);
  }

  update(depth, boatDist = Infinity) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    if (boatDist < 160) {
      // lancha cercana: el motor sube con la cercanía y desplaza las lanchas lejanas
      const g = 0.16 / (1 + (boatDist / 28) ** 2);
      this.engGain.gain.setTargetAtTime(g, t, 0.4);
      this.nextBoat = Math.max(this.nextBoat, t + 30);
      this.engNear = true;
    } else if (this.engNear) { this.engGain.gain.setTargetAtTime(0, t, 1.5); this.engNear = false; }
    else if (t > this.nextBoat) {
      this.engGain.gain.cancelScheduledValues(t);
      this.engGain.gain.setValueAtTime(0, t);
      this.engGain.gain.linearRampToValueAtTime(0.06, t + 12);
      this.engGain.gain.linearRampToValueAtTime(0, t + 30);
      this.nextBoat = t + 70 + Math.random() * 80;
    }
    if (!this.above) this.envBus.gain.setTargetAtTime(0.75 + Math.min(depth, 30) / 60, t, 1);
  }

  suspend() { this.ctx?.suspend(); }
  resume() { this.ctx?.resume(); }
}
