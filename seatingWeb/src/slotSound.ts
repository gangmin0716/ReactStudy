// Web Audio로 만드는 슬롯머신 효과음 (외부 파일 없음)
let ctx: AudioContext | null = null
let muted = false

export function setMuted(value: boolean) {
  muted = value
}

// 사용자 클릭 안에서 호출해야 브라우저가 오디오를 허용한다
export function unlockAudio() {
  if (!ctx) ctx = new AudioContext()
  if (ctx.state === 'suspended') ctx.resume()
}

function beep(freq: number, duration: number, volume: number, type: OscillatorType = 'sine', delay = 0) {
  if (muted || !ctx) return
  const t = ctx.currentTime + delay
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(freq, t)
  gain.gain.setValueAtTime(0.0001, t)
  gain.gain.exponentialRampToValueAtTime(volume, t + 0.005)
  gain.gain.exponentialRampToValueAtTime(0.0001, t + duration)
  osc.connect(gain).connect(ctx.destination)
  osc.start(t)
  osc.stop(t + duration + 0.02)
}

// 릴이 돌아가는 동안: 짧은 틱
export function playTick() {
  beep(1400 + Math.random() * 300, 0.04, 0.05, 'triangle')
}

// 자리 하나가 멈출 때: 띵 (멈출수록 음이 올라감)
const SCALE = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.51, 1567.98, 1760]
export function playDing(index: number) {
  const freq = SCALE[index % SCALE.length] * (index >= SCALE.length ? 2 : 1)
  beep(freq, 0.25, 0.12, 'sine')
  beep(freq * 2, 0.12, 0.03, 'sine')
}

// 전부 멈췄을 때: 잭팟 화음
export function playJackpot() {
  ;[1046.5, 1318.51, 1567.98, 2093].forEach((f, i) => beep(f, 0.5, 0.1, 'sine', i * 0.07))
}

// 꽝: 음이 내려가는 두 음
export function playMiss() {
  beep(392, 0.22, 0.1, 'triangle')
  beep(311.13, 0.35, 0.1, 'triangle', 0.18)
}
