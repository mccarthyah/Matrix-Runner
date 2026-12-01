export class SynthAudio {
  constructor() {
    this.context = null;
    this.enabled = true;
  }

  unlock() {
    if (!this.enabled) return;
    if (!this.context) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (AudioContext) this.context = new AudioContext();
    }
    if (this.context?.state === 'suspended') this.context.resume().catch(() => {});
  }

  play(name) {
    if (!this.enabled) return;
    this.unlock();
    if (!this.context) return;
    const presets = {
      pickup: [880, 1560, 0.11, 0.075, 'sine'],
      powerup: [420, 1320, 0.32, 0.09, 'sine'],
      smash: [105, 48, 0.18, 0.09, 'square'],
      jump: [240, 470, 0.18, 0.065, 'triangle'],
      slide: [145, 75, 0.16, 0.055, 'sawtooth'],
      move: [175, 125, 0.055, 0.028, 'square'],
      hit: [72, 35, 0.6, 0.13, 'sawtooth'],
      start: [330, 760, 0.42, 0.065, 'sine'],
      click: [520, 410, 0.07, 0.035, 'triangle'],
    };
    const preset = presets[name];
    if (!preset) return;
    const [from, to, duration, volume, type] = preset;
    const now = this.context.currentTime;
    const oscillator = this.context.createOscillator();
    const gain = this.context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(from, now);
    oscillator.frequency.exponentialRampToValueAtTime(Math.max(1, to), now + duration);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(volume, now + Math.min(0.018, duration * 0.2));
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    oscillator.connect(gain);
    gain.connect(this.context.destination);
    oscillator.start(now);
    oscillator.stop(now + duration + 0.02);
    oscillator.onended = () => {
      oscillator.disconnect();
      gain.disconnect();
    };
  }
}
