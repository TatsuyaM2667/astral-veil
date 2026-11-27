type Sound = 'slash' | 'hit' | 'skill' | 'pickup' | 'jump' | 'dash' | 'hurt' | 'beacon'

class AudioEngine {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private noise: AudioBuffer | null = null
  private ambientGain: GainNode | null = null

  unlock() {
    if (this.ctx) {
      void this.ctx.resume()
      return
    }
    const ctx = new AudioContext()
    const master = ctx.createGain()
    master.gain.value = 0.22
    master.connect(ctx.destination)

    const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate)
    const data = noise.getChannelData(0)
    for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1

    this.ctx = ctx
    this.master = master
    this.noise = noise
    this.startAmbient()
  }

  private startAmbient() {
    if (!this.ctx || !this.master) return
    const ctx = this.ctx
    const gain = ctx.createGain()
    gain.gain.value = 0.035
    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = 420
    filter.Q.value = 0.7
    gain.connect(filter)
    filter.connect(this.master)

    for (const frequency of [55, 82.4, 110, 164.8]) {
      const oscillator = ctx.createOscillator()
      oscillator.type = 'sine'
      oscillator.frequency.value = frequency
      const voiceGain = ctx.createGain()
      voiceGain.gain.value = 0.25
      oscillator.connect(voiceGain)
      voiceGain.connect(gain)
      oscillator.start()
    }

    const lfo = ctx.createOscillator()
    lfo.frequency.value = 0.07
    const lfoGain = ctx.createGain()
    lfoGain.gain.value = 0.018
    lfo.connect(lfoGain)
    lfoGain.connect(gain.gain)
    lfo.start()

    this.ambientGain = gain
  }

  setAmbientLevel(level: number) {
    if (!this.ctx || !this.ambientGain) return
    this.ambientGain.gain.setTargetAtTime(level, this.ctx.currentTime, 0.4)
  }

  private tone(frequency: number, endFrequency: number, duration: number, type: OscillatorType, volume: number) {
    if (!this.ctx || !this.master) return
    const ctx = this.ctx
    const now = ctx.currentTime
    const oscillator = ctx.createOscillator()
    const gain = ctx.createGain()
    oscillator.type = type
    oscillator.frequency.setValueAtTime(frequency, now)
    oscillator.frequency.exponentialRampToValueAtTime(Math.max(20, endFrequency), now + duration)
    gain.gain.setValueAtTime(0.0001, now)
    gain.gain.exponentialRampToValueAtTime(volume, now + 0.015)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration)
    oscillator.connect(gain)
    gain.connect(this.master)
    oscillator.start(now)
    oscillator.stop(now + duration + 0.02)
  }

  private burst(duration: number, volume: number, cutoff: number) {
    if (!this.ctx || !this.master || !this.noise) return
    const ctx = this.ctx
    const now = ctx.currentTime
    const source = ctx.createBufferSource()
    source.buffer = this.noise
    const filter = ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.setValueAtTime(cutoff, now)
    filter.frequency.exponentialRampToValueAtTime(Math.max(120, cutoff * 0.35), now + duration)
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(volume, now)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration)
    source.connect(filter)
    filter.connect(gain)
    gain.connect(this.master)
    source.start(now)
    source.stop(now + duration + 0.02)
  }

  play(sound: Sound) {
    if (!this.ctx) return
    switch (sound) {
      case 'slash':
        this.burst(0.16, 0.18, 2400)
        this.tone(620, 180, 0.14, 'triangle', 0.05)
        break
      case 'hit':
        this.burst(0.2, 0.3, 720)
        this.tone(120, 50, 0.22, 'square', 0.09)
        break
      case 'skill':
        this.burst(0.75, 0.34, 1800)
        this.tone(180, 720, 0.65, 'sawtooth', 0.1)
        this.tone(360, 1440, 0.7, 'sine', 0.07)
        break
      case 'pickup':
        this.tone(660, 990, 0.18, 'sine', 0.12)
        this.tone(990, 1320, 0.26, 'sine', 0.07)
        break
      case 'jump':
        this.tone(240, 420, 0.12, 'triangle', 0.07)
        break
      case 'dash':
        this.burst(0.28, 0.16, 1500)
        break
      case 'hurt':
        this.tone(180, 70, 0.3, 'sawtooth', 0.12)
        break
      case 'beacon':
        this.tone(110, 440, 1.6, 'sine', 0.12)
        this.tone(220, 880, 1.9, 'triangle', 0.08)
        break
    }
  }
}

export const audio = new AudioEngine()
