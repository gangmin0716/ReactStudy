import { useState, useRef, useEffect } from 'react'
import { unlockAudio, setMuted, playTick, playDing, playJackpot, playMiss } from './slotSound'

const PEOPLE = [1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 16]
const COLUMN_HEIGHTS = [3, 3, 4, 4]
const MAX_ROWS = Math.max(...COLUMN_HEIGHTS)

const NAMES: Record<number, string> = {
  1: '김소윤', 3: '권민기', 4: '김경윤',
  5: '박현준', 6: '안재민', 7: '이도건', 8: '이용인',
  9: '이재원', 10: '이형석', 11: '임현진', 12: '장강민',
  13: '장준수', 14: '장준혁', 16: '채근영',
}

const ROLES: Record<number, string> = { 7: '반장', 5: '서기', 12: '부반장' }

type Seat = { person: number | null; fixed: boolean }
type SeatPos = { col: number; row: number }
type SeatingDocument = { id: string; name: string; savedAt: number; seats: Seat[][] }

const PRESET_LAYOUT: (number | null)[][] = [
  [1, 11, 14],
  [8, 12, 9],
  [5, 7, 4, 3],
  [10, 6, 16, 13],
]

const DOCUMENTS_STORAGE_KEY = 'seatingweb.documents'

// 0 이상 n 미만의 정수를 균등하게 뽑는다.
// Math.random(의사난수) 대신 브라우저의 암호학적 난수(crypto.getRandomValues)를 쓰고,
// 나머지 연산 편향이 생기지 않도록 범위를 넘는 값은 버리고 다시 뽑는다.
function randomInt(n: number): number {
  const limit = Math.floor(0x100000000 / n) * n
  const buf = new Uint32Array(1)
  do {
    crypto.getRandomValues(buf)
  } while (buf[0] >= limit)
  return buf[0] % n
}

// Fisher–Yates 셔플: 모든 순서가 정확히 같은 확률로 나온다
function shuffleArray<T>(arr: T[]): T[] {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1)
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

// 슬롯 릴: 학생 번호가 세로로 빠르게 굴러간다
// slow: 0이면 기본 속도, 올라갈수록 느려진다 (마지막 줄 연출용)
const SLOW_MULTIPLIER = [1, 1.8, 3, 5, 8]

function Reel({ slow = 0 }: { slow?: number }) {
  const [nums] = useState(() => shuffleArray(PEOPLE).slice(0, 8))
  const [timing] = useState(() => ({ duration: 360 + Math.random() * 160, delay: Math.random() * 400 }))
  return (
    <div className="reel absolute inset-0 overflow-hidden rounded-[20px]">
      <div
        className="reel-strip"
        style={{
          animationDuration: `${timing.duration * SLOW_MULTIPLIER[slow]}ms`,
          animationDelay: `-${timing.delay}ms`,
          filter: slow >= 2 ? 'none' : undefined,
        }}
      >
        {[...nums, ...nums].map((n, i) => (
          <div
            key={i}
            className="size-[var(--seat-size)] flex items-center justify-center text-xl sm:text-2xl font-semibold tabular-nums"
          >
            {n}
          </div>
        ))}
      </div>
    </div>
  )
}

const SLOT_SYMBOLS = ['7', '🍒', '🔔', '⭐️', '🍋', '💎']

type SlotState = { symbols: string[]; stopped: number; jackpot: boolean; done: boolean }

// 랜덤 배치: 무작위 순서로 한 명씩 1~10 중 숫자(n)를 고르면 자리가 섞인다.
// 투네이션 룰렛처럼 ★에서 시작해 별이 올라갈 수 있고(★→★★→★★★), 별 하나마다 n번씩 섞는다.
// → 섞는 횟수 = n × 도달한 별. 처음이 제일 빠르고 별이 오를수록 조금씩 느려지다가, 마지막엔 브레이크 걸리듯 멈춘다.
type DrawState = {
  order: number[]
  idx: number
  phase: 'pick' | 'spin'
  pick: number | null
  stars: number
  landed: boolean
  progress: number
  total: number
}

// 투네이션 룰렛 영상(5천원 룰렛, 102~111초)을 프레임 단위로 재서 맞춘 단계별 시간:
// ★ 0.7초(가장 빠름) → ★★ 0.9초 → ★★★ 1초 → 감속하며 착지. 조금 더 빠르게 압축했다.
const TIER_MS = [0, 600, 800, 1000]
const LANDING_GAPS = [120, 180, 260, 380] // 마지막 몇 번은 점점 느려지며 멈춘다
const UPGRADE_CHANCE = [0, 5, 4] // ★→★★ 50%, ★★→★★★ 40% (최종 ★ 50%, ★★ 30%, ★★★ 20%)
const TIER_NAME = ['', '노멀', '레어', '레전드']

function rollTier(): number {
  let t = 1
  while (t < 3 && randomInt(10) < UPGRADE_CHANCE[t]) t++
  return t
}

function Stars({ n, className = '' }: { n: number; className?: string }) {
  return <span className={`tracking-[-0.1em] ${className}`}>{'★'.repeat(n)}</span>
}

function SlotSymbol({ symbol }: { symbol: string }) {
  return symbol === '7' ? (
    <span className="text-5xl font-black text-[var(--red)] tracking-[-0.04em]">7</span>
  ) : (
    <span className="text-4xl">{symbol}</span>
  )
}

// 슬롯머신 릴 하나: 멈추기 전엔 기호 띠가 굴러가고, 멈추면 결과가 툭 떨어진다
function SlotReel({ symbol, spinning, highlight }: { symbol: string; spinning: boolean; highlight: boolean }) {
  const [strip] = useState(() => shuffleArray(SLOT_SYMBOLS))
  const [duration] = useState(() => 300 + Math.random() * 120)
  return (
    <div
      className={[
        'relative overflow-hidden w-20 h-28 sm:w-24 sm:h-32 rounded-[18px] bg-[var(--seat)] transition-shadow duration-300',
        highlight ? 'ring-[3px] ring-[var(--orange)]' : '',
      ].join(' ')}
    >
      {spinning ? (
        <div className="reel absolute inset-0">
          <div className="reel-strip" style={{ animationDuration: `${duration}ms` }}>
            {[...strip, ...strip].map((s, i) => (
              <div key={i} className="h-28 sm:h-32 flex items-center justify-center">
                <SlotSymbol symbol={s} />
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="seat-pop h-full flex items-center justify-center">
          <SlotSymbol symbol={symbol} />
        </div>
      )}
    </div>
  )
}

// 실제 교실 좌표: 2·3열 사이 통로를 한 칸으로 쳐서, 통로 건너편은 '근처'로 보지 않는다
const COL_X = [0, 1, 3, 4]

function isNear(a: SeatPos, b: SeatPos): boolean {
  return Math.abs(COL_X[a.col] - COL_X[b.col]) <= 1 && Math.abs(a.row - b.row) <= 1
}

function makeInitialSeats(): Seat[][] {
  return PRESET_LAYOUT.map(col => col.map(person => ({ person, fixed: false })))
}

function loadDocuments(): SeatingDocument[] {
  try {
    const raw = localStorage.getItem(DOCUMENTS_STORAGE_KEY)
    return raw ? JSON.parse(raw) : []
  } catch {
    return []
  }
}

function persistDocuments(docs: SeatingDocument[]) {
  try {
    localStorage.setItem(DOCUMENTS_STORAGE_KEY, JSON.stringify(docs))
  } catch {
    // localStorage 사용 불가 시 무시
  }
}

export default function App() {
  const [seats, setSeats] = useState<Seat[][]>(makeInitialSeats)
  const [documents, setDocuments] = useState<SeatingDocument[]>(loadDocuments)
  const [modal, setModal] = useState<SeatPos | null>(null)
  const [inputVal, setInputVal] = useState('')
  const [error, setError] = useState('')
  const [isAnimating, setIsAnimating] = useState(false)
  const [currentRound, setCurrentRound] = useState(0)
  const [spinning, setSpinning] = useState<Set<string>>(new Set())
  const [soundOn, setSoundOn] = useState(true)
  const [slot, setSlot] = useState<SlotState | null>(null)
  const [totalRounds, setTotalRounds] = useState(10)
  const [isBonus, setIsBonus] = useState(false)
  const [slowRow, setSlowRow] = useState<number | null>(null)
  const [slowLevel, setSlowLevel] = useState(0)
  const [draw, setDraw] = useState<DrawState | null>(null)
  const previousRef = useRef<Seat[][] | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const drawSeatsRef = useRef<Seat[][]>(seats)
  const pickRef = useRef<(n: number) => void>(() => {})

  // 키보드 1~9, 0(=10)으로 바로 고르기
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!/^[0-9]$/.test(e.key)) return
      pickRef.current(e.key === '0' ? 10 : Number(e.key))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // 랜덤 배치: 무작위 순서로 한 명씩 숫자를 고르고(× 별 룰렛) 그만큼 섞은 뒤,
  // 마지막에 슬롯머신을 돌려 777이면 보너스로 10회 더 섞는다
  function startDraw() {
    if (timerRef.current) clearTimeout(timerRef.current)
    unlockAudio()
    previousRef.current = seats
    drawSeatsRef.current = seats
    setIsAnimating(true)
    setIsBonus(false)
    setDraw({
      order: shuffleArray(PEOPLE),
      idx: 0,
      phase: 'pick',
      pick: null,
      stars: 1,
      landed: false,
      progress: 0,
      total: 0,
    })
  }

  function stopDraw() {
    if (timerRef.current) clearTimeout(timerRef.current)
    setDraw(null)
    setIsAnimating(false)
  }

  function pickNumber(n: number) {
    if (!draw || draw.phase !== 'pick') return
    const isLast = draw.idx === draw.order.length - 1
    playDing(n - 1)
    setDraw(d => (d ? { ...d, phase: 'spin', pick: n, stars: 1, landed: false, progress: 0 } : d))
    runDrawSpin(n, rollTier(), isLast)
  }
  pickRef.current = pickNumber

  // 별 하나마다 n번씩 섞는다(★ → ★★ → ★★★). 별이 오를 때 잠깐 멈칫하고, 마지막 몇 번은 감속.
  // 마지막 사람의 마지막 한 번은 이전 자리·근처를 피해서 뽑는다.
  function runDrawSpin(n: number, finalTier: number, isLast: boolean) {
    const count = n * finalTier
    // [이 번째 섞기 전 대기 시간, 이 섞기가 속한 별]
    const plan: [number, number][] = []
    for (let tier = 1; tier <= finalTier; tier++) {
      for (let i = 0; i < n; i++) plan.push([Math.max(12, TIER_MS[tier] / n) + (tier > 1 && i === 0 ? 180 : 0), tier])
    }
    const tail = Math.min(LANDING_GAPS.length, plan.length)
    for (let i = 0; i < tail; i++) {
      plan[plan.length - tail + i][0] = Math.max(plan[plan.length - tail + i][0], LANDING_GAPS[LANDING_GAPS.length - tail + i])
    }

    let r = 0
    let tier = 1
    function step() {
      const stepTier = plan[r][1]
      r++
      if (stepTier !== tier) {
        tier = stepTier
        playDing(tier * 3 + 2) // 별 업!
      }
      const next =
        isLast && r === count
          ? generateAvoiding(drawSeatsRef.current, previousRef.current ?? drawSeatsRef.current)
          : generateOneShuffle(drawSeatsRef.current)
      drawSeatsRef.current = next
      setSeats(next)
      setDraw(d => (d ? { ...d, stars: tier, progress: r } : d))
      playTick()
      if (r < count) {
        timerRef.current = setTimeout(step, plan[r][0])
        return
      }
      playDing(finalTier * 3 + 4)
      setDraw(d => (d ? { ...d, landed: true } : d))
      if (isLast) {
        timerRef.current = setTimeout(() => {
          setDraw(null)
          runSlot(drawSeatsRef.current)
        }, 500)
        return
      }
      timerRef.current = setTimeout(() => {
        setDraw(d =>
          d
            ? { ...d, idx: d.idx + 1, phase: 'pick', pick: null, stars: 1, landed: false, progress: 0, total: d.total + count }
            : d
        )
      }, 700)
    }
    timerRef.current = setTimeout(step, plan[0][0])
  }

  function generateOneShuffle(prev: Seat[][]): Seat[][] {
    const fixedPeople = new Set(
      prev.flat().filter(s => s.fixed).map(s => s.person!)
    )
    const free = shuffleArray(PEOPLE.filter(p => !fixedPeople.has(p)))
    let fi = 0
    return prev.map(col =>
      col.map(seat => (seat.fixed ? seat : { person: free[fi++] ?? null, fixed: false }))
    )
  }

  // 이전 배치(avoid)와 비교해 같은 자리·바로 옆(대각선 포함) 자리에 다시 앉는 사람이 없도록 섞는다.
  // 조건을 만족하는 배치 중에서 무작위로 고르고, 고정석 때문에 불가능하면 '같은 자리만 피하기'로 완화한다.
  function generateAvoiding(prev: Seat[][], avoid: Seat[][]): Seat[][] {
    const oldPos = new Map<number, SeatPos>()
    avoid.forEach((col, ci) => col.forEach((s, ri) => s.person !== null && oldPos.set(s.person, { col: ci, row: ri })))

    const rules: ((a: SeatPos, b: SeatPos) => boolean)[] = [isNear, (a, b) => a.col === b.col && a.row === b.row]
    for (const blocked of rules) {
      for (let tries = 0; tries < 200000; tries++) {
        const next = generateOneShuffle(prev)
        const ok = next.every((col, ci) =>
          col.every((s, ri) => {
            if (s.fixed || s.person === null) return true
            const old = oldPos.get(s.person)
            return !old || !blocked(old, { col: ci, row: ri })
          })
        )
        if (ok) return next
      }
    }
    return generateOneShuffle(prev)
  }

  function saveCurrentAsDocument() {
    const now = new Date()
    const defaultName = `${now.getMonth() + 1}월 자리배치 (${now.toLocaleDateString('ko-KR')})`
    const name = window.prompt('저장할 문서 이름을 입력하세요', defaultName)
    if (!name) return
    const doc: SeatingDocument = {
      id: crypto.randomUUID(),
      name,
      savedAt: now.getTime(),
      seats: seats.map(col => col.map(s => ({ ...s }))),
    }
    setDocuments(prev => {
      const next = [doc, ...prev]
      persistDocuments(next)
      return next
    })
  }

  function loadDocument(doc: SeatingDocument) {
    setSeats(doc.seats.map(col => col.map(s => ({ ...s }))))
  }

  function deleteDocument(id: string) {
    if (!window.confirm('이 문서를 삭제할까요?')) return
    setDocuments(prev => {
      const next = prev.filter(d => d.id !== id)
      persistDocuments(next)
      return next
    })
  }

  function printSeats(seatsToPrint: Seat[][] = seats) {
    const month = new Date().getMonth() + 1
    // 180도 회전(열 순서 + 각 열 내부 순서 반전)해서 인쇄
    const rotated = seatsToPrint.slice().reverse().map(col => col.slice().reverse())

    const seatHtml = (seat: Seat | undefined) => {
      if (!seat || seat.person === null) return `<div class="seat-wrap"><div class="seat empty"></div><div class="role">&nbsp;</div></div>`
      const role = ROLES[seat.person]
      return `
        <div class="seat-wrap">
          <div class="seat">
            <span class="num">${seat.person}</span>
            <span class="name">${NAMES[seat.person] ?? ''}</span>
          </div>
          <div class="role">${role ? `＜${role}＞` : '&nbsp;'}</div>
        </div>`
    }

    // 실제 자리가 적은 열은 뒷줄(위쪽)에 빈 칸을 두고, 앞줄(교탁 쪽)은 항상 맨 아래에 맞춘다
    const columnHtml = (col: Seat[], rows: number) => {
      const pad = rows - col.length
      return `<div class="col">${Array.from({ length: rows }, (_, ri) => seatHtml(col[ri - pad])).join('')}</div>`
    }

    const totalRows = Math.max(...rotated.map(col => col.length))

    const gridHtml = `
      <div class="cols-group">${columnHtml(rotated[0], totalRows)}${columnHtml(rotated[1], totalRows)}</div>
      <div class="aisle"></div>
      <div class="cols-group">${columnHtml(rotated[2], totalRows)}${columnHtml(rotated[3], totalRows)}</div>`

    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>2-1 좌석배치표</title>
    <link href="https://cdn.jsdelivr.net/gh/innks/NanumSquareRound@master/nanumsquareround.min.css" rel="stylesheet">
    <style>
      @page { size: A4 landscape; margin: 10mm; }
      body { font-family: 'NanumSquareRound', sans-serif; font-weight: 700; margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; }
      .wrapper { border: 1px solid #aaa; padding: 24px 32px; display: inline-block; }
      h1 { text-align: center; font-size: 28px; font-weight: bold; margin: 0 0 20px; }
      .grid { display: flex; align-items: flex-start; justify-content: center; }
      .cols-group { display: flex; gap: 12px; }
      .col { display: flex; flex-direction: column; gap: 12px; }
      .aisle { width: 60px; }
      .seat-wrap { display: flex; flex-direction: column; align-items: center; }
      .seat { width: 210px; height: 68px; border: 1.5px solid #333; display: flex; align-items: center; justify-content: center; gap: 12px; font-size: 20px; font-weight: bold; }
      .seat.empty { border: none; background: none; }
      .role { font-size: 16px; margin-top: 3px; min-height: 20px; }
      .podium { width: 210px; margin: 20px auto 0; text-align: center; background: #e5e5e5; padding: 10px; font-size: 18px; font-weight: bold; border: 1px solid #aaa; }
    </style></head><body>
    <div class="wrapper">
      <h1>2-1 좌석배치표(${month}월)</h1>
      <div class="grid">${gridHtml}</div>
      <div class="podium">교탁</div>
    </div>
    <script>window.onload=()=>{window.print();}</script>
    </body></html>`

    const w = window.open('', '_blank')
    if (w) { w.document.write(html); w.document.close() }
  }

  function runSlot(base: Seat[][]) {
    const jackpot = randomInt(10) < 7 // 777 확률 70%, 꽝 30%
    let symbols = jackpot ? ['7', '7', '7'] : []
    while (!jackpot && (symbols.length === 0 || symbols.every(s => s === symbols[0]))) {
      symbols = Array.from({ length: 3 }, () => SLOT_SYMBOLS[randomInt(SLOT_SYMBOLS.length)])
    }
    setSlot({ symbols, stopped: 0, jackpot, done: false })

    // 릴이 도는 동안 틱 소리, 1.2초 뒤부터 하나씩 띵 멈춘다
    let t = 0
    let lastStopped = 0
    function tick() {
      t += 90
      const stopped = Math.min(3, Math.max(0, Math.floor((t - 1200) / 450) + 1))
      if (stopped !== lastStopped) {
        lastStopped = stopped
        playDing(stopped * 2)
        setSlot(prev => (prev ? { ...prev, stopped } : prev))
      } else {
        playTick()
      }
      if (stopped < 3) {
        timerRef.current = setTimeout(tick, 90)
        return
      }
      if (jackpot) playJackpot()
      else playMiss()
      setSlot(prev => (prev ? { ...prev, done: true } : prev))
      timerRef.current = setTimeout(() => {
        setSlot(null)
        if (jackpot) {
          setIsBonus(true)
          startSeatSpin(10, base, () => {
            playJackpot()
            setIsAnimating(false)
          })
        } else {
          setIsAnimating(false)
        }
      }, 1600)
    }
    timerRef.current = setTimeout(tick, 90)
  }

  // 자리 릴을 rounds번 돌린 뒤 하나씩 공개하고, 끝나면 최종 배치를 onDone에 넘긴다
  function startSeatSpin(rounds: number, start: Seat[][], onDone: (final: Seat[][]) => void) {
    const results: Seat[][][] = []
    let base = start
    for (let i = 0; i < rounds; i++) {
      const next = generateOneShuffle(base)
      results.push(next)
      base = next
    }
    // 최종 결과는 랜덤 배치를 누르기 전 배치와 겹치지 않게 뽑는다
    results[results.length - 1] = generateAvoiding(start, previousRef.current ?? start)

    // 고정되지 않은 자리를 줄(행) 단위 그룹으로 묶는다: 앞줄 → 뒷줄
    const groups: { row: number; keys: string[] }[] = []
    for (let ri = 0; ri < MAX_ROWS; ri++) {
      const keys: string[] = []
      start.forEach((col, ci) => {
        if (col[ri] && !col[ri].fixed) keys.push(`${ci}-${ri}`)
      })
      if (keys.length > 0) groups.push({ row: ri, keys })
    }

    const final = results[results.length - 1]
    setSeats(final)
    setSpinning(new Set(groups.flatMap(g => g.keys)))
    setTotalRounds(rounds)
    setCurrentRound(0)

    // 1단계: 배치 횟수만큼 릴이 돌아간다 (전체 1~3초)
    const roundMs = Math.min(3000, Math.max(1000, rounds * 120)) / rounds
    let r = 0
    function spin() {
      r++
      setCurrentRound(r)
      playTick()
      if (r < rounds) timerRef.current = setTimeout(spin, roundMs)
      else runSteps()
    }

    // 2단계: 줄마다 슬롯처럼 멈춘다. 마지막(맨 뒷)줄은 점점 느려지다가 멈춘다
    const steps: [number, () => void][] = []
    const stopSeat = (key: string) =>
      setSpinning(prev => {
        const next = new Set(prev)
        next.delete(key)
        return next
      })

    groups.forEach((group, gi) => {
      const isLast = gi === groups.length - 1
      if (isLast) {
        // 감속 단계: [느림 단계, 틱 간격, 틱 횟수]
        const slowdown: [number, number, number][] = [[1, 160, 5], [2, 260, 4], [3, 420, 3], [4, 650, 2]]
        steps.push([300, () => setSlowRow(group.row)])
        for (const [level, gap, count] of slowdown) {
          steps.push([0, () => setSlowLevel(level)])
          for (let i = 0; i < count; i++) steps.push([gap, playTick])
        }
      } else {
        for (let i = 0; i < 6; i++) steps.push([gi === 0 && i === 0 ? 300 : 100, playTick])
      }
      group.keys.forEach((key, i) => {
        steps.push([i === 0 ? 150 : 70, () => {
          stopSeat(key)
          playDing(gi * 3 + i)
        }])
      })
    })
    steps.push([0, () => {
      setSlowRow(null)
      setSlowLevel(0)
    }])
    steps.push([500, () => onDone(final)])

    let si = 0
    function runSteps() {
      if (si >= steps.length) return
      const [delay, fn] = steps[si++]
      timerRef.current = setTimeout(() => {
        fn()
        runSteps()
      }, delay)
    }

    timerRef.current = setTimeout(spin, 0)
  }

  function openModal(col: number, row: number) {
    setModal({ col, row })
    setInputVal('')
    setError('')
  }

  function confirmFix() {
    const num = parseInt(inputVal)
    if (!PEOPLE.includes(num)) {
      setError('유효한 번호를 입력하세요 (1, 3~14, 16)')
      return
    }
    const alreadyFixed = seats.some(col => col.some(s => s.fixed && s.person === num))
    if (alreadyFixed) {
      setError(`${num}번은 이미 고정된 자리가 있습니다`)
      return
    }
    setSeats(prev => {
      const next = prev.map(col => col.map(s => ({ ...s })))
      const { col, row } = modal!
      const displaced = next[col][row].person

      for (const c of next) {
        const idx = c.findIndex(s => s.person === num)
        if (idx !== -1) c[idx].person = null
      }

      if (displaced !== null && displaced !== num) {
        outer: for (let ci = 0; ci < next.length; ci++) {
          for (let ri = 0; ri < next[ci].length; ri++) {
            if ((ci !== col || ri !== row) && !next[ci][ri].fixed && next[ci][ri].person === null) {
              next[ci][ri].person = displaced
              break outer
            }
          }
        }
      }

      next[col][row] = { person: num, fixed: true }
      return next
    })
    setModal(null)
  }

  function unfix(col: number, row: number) {
    setSeats(prev =>
      prev.map((c, ci) => (ci === col ? c.map((s, ri) => (ri === row ? { ...s, fixed: false } : s)) : c))
    )
  }

  function renderColumn(ci: number) {
    const col = seats[ci]
    return (
      <div key={ci} className="flex flex-col gap-2.5 sm:gap-3">
        {Array.from({ length: MAX_ROWS }, (_, ri) => {
          const seat = col[ri]
          if (!seat) return <div key={ri} className="size-[var(--seat-size)]" />
          const isFront = ri === 0
          const isSpinning = spinning.has(`${ci}-${ri}`)
          const clickable = isFront && !seat.fixed && !isAnimating
          return (
            <div
              key={ri}
              onClick={() => (clickable ? openModal(ci, ri) : undefined)}
              className={[
                'relative overflow-hidden size-[var(--seat-size)] flex flex-col items-center justify-center rounded-[20px] select-none',
                seat.fixed
                  ? 'bg-[var(--orange)] text-white'
                  : isSpinning
                  ? ri === slowRow
                    ? 'bg-[var(--seat)] text-[var(--label)] ring-2 ring-[var(--orange)]'
                    : 'bg-[var(--seat)] text-[var(--label)] ring-[1.5px] ring-[var(--accent)]'
                  : clickable
                  ? 'press cursor-pointer bg-[var(--seat)] ring-[1.5px] ring-[var(--accent)] text-[var(--label)] hover:bg-[var(--accent-tint)]'
                  : isFront
                  ? 'bg-[var(--seat)] ring-[1.5px] ring-[var(--accent)] text-[var(--label)]'
                  : 'bg-[var(--seat)] text-[var(--label)]',
              ].join(' ')}
            >
              {isSpinning ? (
                <Reel slow={ri === slowRow ? slowLevel : 0} />
              ) : seat.person !== null ? (
                <div key={seat.person} className="seat-pop flex flex-col items-center">
                  <span className="text-xl sm:text-2xl font-semibold tracking-[-0.01em] leading-none tabular-nums">
                    {seat.person}
                  </span>
                  <span className={`caption mt-1 ${seat.fixed ? 'text-white/85' : 'text-[var(--label-2)]'}`}>{NAMES[seat.person]}</span>
                  {seat.fixed && !isAnimating && (
                    <button
                      onClick={e => {
                        e.stopPropagation()
                        unfix(ci, ri)
                      }}
                      className="press caption mt-0.5 font-semibold text-white underline underline-offset-2 hover:opacity-70"
                    >
                      고정 해제
                    </button>
                  )}
                </div>
              ) : (
                <span className="caption text-[var(--label-3)]">빈자리</span>
              )}
            </div>
          )
        })}
      </div>
    )
  }

  const secondaryBtn =
    'press h-11 px-4 rounded-full bg-[var(--fill)] hover:bg-[var(--fill-hover)] text-[var(--accent)] text-[17px] font-medium disabled:opacity-40 disabled:cursor-not-allowed'

  return (
    <div className="min-h-dvh md:h-dvh flex flex-col bg-[var(--bg)] text-[var(--label)]">
      <header className="material sticky top-0 z-10 shrink-0">
        <div className="mx-auto max-w-6xl h-12 px-4 flex items-center justify-between">
          <span className="text-[17px] font-semibold tracking-[-0.01em]">2-1 자리 배치</span>
          <div className="flex items-center gap-3">
            <span className="text-[13px] text-[var(--label-2)]">학생 {PEOPLE.length}명</span>
            <button
              onClick={() => {
                setMuted(soundOn)
                setSoundOn(!soundOn)
              }}
              className="press h-7 px-3 rounded-full bg-[var(--fill)] text-[13px] font-medium text-[var(--accent)]"
            >
              {soundOn ? '소리 켬' : '소리 끔'}
            </button>
          </div>
        </div>
      </header>

      {/* 넓은 화면: 왼쪽 좌석, 오른쪽 컨트롤 — 스크롤 없이 한 화면에 */}
      <main className="flex-1 min-h-0 mx-auto w-full max-w-6xl px-4 py-4 md:py-6 flex flex-col md:flex-row gap-4 md:gap-6">
        <section className="flex-1 min-w-0 rounded-[28px] bg-[var(--surface)] px-4 py-5 md:px-6 flex flex-col items-center justify-center gap-4">
          <div className="w-full max-w-sm h-8 shrink-0 rounded-full bg-[var(--label)] text-[var(--bg)] flex items-center justify-center text-[13px] font-medium tracking-[0.04em]">
            칠판 · 앞
          </div>

          <div className="flex gap-2.5 sm:gap-3">
            {renderColumn(0)}
            {renderColumn(1)}
            <div className="w-4 sm:w-8" />
            {renderColumn(2)}
            {renderColumn(3)}
          </div>

          <div className="caption text-[var(--label-3)] tracking-[0.08em]">뒤</div>
        </section>

        <aside className="w-full md:w-72 lg:w-80 shrink-0 min-h-0 flex flex-col gap-4">
          {draw !== null ? (
            <section className="rounded-[28px] bg-[var(--surface)] p-5 flex flex-col gap-4">
              <div className="flex items-center justify-between">
                <p className="caption font-semibold tracking-[0.12em] text-[var(--label-2)]">
                  랜덤 배치 · {draw.idx + 1} / {draw.order.length}
                </p>
                <span className="text-[13px] text-[var(--label-2)] tabular-nums">
                  총 {draw.total + (draw.phase === 'spin' ? draw.progress : 0)}회
                </span>
              </div>

              {
                <>
                  <div key={draw.idx} className="seat-pop flex flex-col items-center">
                    <span className="text-[44px] font-bold leading-none tabular-nums">{draw.order[draw.idx]}</span>
                    <span className="text-[17px] font-semibold mt-1">{NAMES[draw.order[draw.idx]]}</span>
                  </div>

                  {draw.phase === 'pick' ? (
                    <>
                      <p className="text-center text-[15px] text-[var(--label-2)]">1~10 중 숫자를 골라주세요</p>
                      <div className="grid grid-cols-5 gap-2">
                        {Array.from({ length: 10 }, (_, i) => i + 1).map(n => (
                          <button
                            key={n}
                            onClick={() => pickNumber(n)}
                            className="press h-11 rounded-xl bg-[var(--fill)] hover:bg-[var(--accent-tint)] text-[17px] font-semibold tabular-nums"
                          >
                            {n}
                          </button>
                        ))}
                      </div>
                      <button
                        onClick={() => pickNumber(randomInt(10) + 1)}
                        className="press h-9 rounded-full text-[13px] font-medium text-[var(--accent)] bg-[var(--accent-tint)]"
                      >
                        아무거나 (키보드 1~0도 돼요)
                      </button>
                    </>
                  ) : (
                    // 투네이션 룰렛처럼: 별이 오를 때마다 바 색이 바뀌고(회색 → 초록 → 파랑), 멈추면 번쩍
                    <div className="rounded-2xl bg-black px-3 pt-2 pb-3 flex flex-col items-center">
                      <Stars
                        key={`${draw.stars}-${draw.landed}`}
                        n={draw.stars}
                        className="seat-pop text-[26px] leading-none text-[#f5c542] drop-shadow-[0_0_6px_rgba(245,197,66,0.7)]"
                      />
                      <div
                        key={draw.stars}
                        data-tier={draw.stars}
                        className={[
                          'roulette-bar roulette-tierup mt-1 w-full h-14 rounded-xl flex flex-col items-center justify-center text-white tabular-nums',
                          draw.landed ? 'roulette-landed' : '',
                        ].join(' ')}
                      >
                        <span className="text-[19px] font-semibold leading-tight">
                          {draw.pick} × {draw.stars} = {draw.progress}
                          {draw.landed ? '회 확정!' : '회…'}
                        </span>
                        <span className="text-[11px] opacity-75">{TIER_NAME[draw.stars]}</span>
                      </div>
                    </div>
                  )}
                </>
              }

              <div className="flex flex-wrap gap-1">
                {draw.order.map((p, i) => (
                  <span
                    key={p}
                    className={[
                      'h-6 min-w-6 px-1.5 rounded-full text-[12px] font-semibold tabular-nums flex items-center justify-center',
                      i < draw.idx
                        ? 'bg-[var(--fill)] text-[var(--label-3)] line-through'
                        : i === draw.idx
                        ? 'bg-[var(--orange)] text-white'
                        : 'bg-[var(--fill)] text-[var(--label)]',
                    ].join(' ')}
                  >
                    {p}
                  </span>
                ))}
              </div>

              <button onClick={stopDraw} className={secondaryBtn}>
                그만하기
              </button>
            </section>
          ) : (
          <section className="rounded-[28px] bg-[var(--surface)] p-5 flex flex-col gap-4">
            <div className="flex flex-col gap-1">
              <h1 className="text-[28px] font-bold leading-tight tracking-[-0.02em]">자리 배치</h1>
              <p className="text-[15px] leading-snug text-[var(--label-2)]">
                파란 앞자리를 눌러 고정하고, 나머지는 무작위로 섞으세요.
              </p>
            </div>

            <div className="flex flex-col gap-2.5">
              <button
                onClick={startDraw}
                disabled={isAnimating}
                className="press h-12 w-full rounded-full bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-[17px] font-medium disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {isAnimating ? '돌리는 중…' : '랜덤 배치'}
              </button>
              <div className="grid grid-cols-2 gap-2.5">
                <button onClick={() => printSeats()} disabled={isAnimating} className={secondaryBtn}>
                  내보내기
                </button>
                <button onClick={saveCurrentAsDocument} disabled={isAnimating} className={secondaryBtn}>
                  문서 저장
                </button>
              </div>
            </div>

            <div className="h-5 flex items-center justify-center">
              {isAnimating ? (
                <div className="w-full flex items-center gap-3">
                  <div className="flex-1 h-1 rounded-full bg-[var(--fill)] overflow-hidden">
                    <div
                      className="h-full w-full origin-left rounded-full bg-[var(--accent)] transition-transform duration-200 ease-out"
                      style={{ transform: `scaleX(${currentRound / totalRounds})` }}
                    />
                  </div>
                  <span className="text-[13px] text-[var(--label-2)] tabular-nums whitespace-nowrap">
                    {slot
                      ? '슬롯 돌리는 중'
                      : slowRow !== null
                      ? '마지막 줄 두구두구…'
                      : spinning.size > 0 && currentRound === totalRounds
                      ? '자리 공개 중'
                      : `${isBonus ? '보너스 ' : ''}${currentRound} / ${totalRounds}`}
                  </span>
                </div>
              ) : (
                <div className="flex gap-4 text-[13px] text-[var(--label-2)]">
                  <span className="flex items-center gap-1.5">
                    <span className="size-3 rounded-[4px] ring-[1.5px] ring-[var(--accent)]" />
                    앞자리 · 눌러서 고정
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="size-3 rounded-[4px] bg-[var(--orange)]" />
                    고정된 자리
                  </span>
                </div>
              )}
            </div>
          </section>
          )}

          {documents.length > 0 && (
            <section className="min-h-0 flex flex-col gap-2">
              <h2 className="px-4 text-[13px] font-medium tracking-[0.02em] text-[var(--label-2)]">
                저장된 문서
              </h2>
              <ul className="min-h-0 overflow-y-auto rounded-[20px] bg-[var(--surface)]">
                {documents.map((doc, i) => (
                  <li key={doc.id} className="relative flex flex-col gap-2 px-4 py-3">
                    {i > 0 && <span className="absolute top-0 left-4 right-0 h-px bg-[var(--separator)]" />}
                    <div className="min-w-0">
                      <p className="text-[15px] font-medium tracking-[-0.01em] truncate">{doc.name}</p>
                      <p className="text-[12px] text-[var(--label-2)]">
                        {new Date(doc.savedAt).toLocaleString('ko-KR')}
                      </p>
                    </div>
                    <div className="flex gap-1.5">
                      <button
                        onClick={() => loadDocument(doc)}
                        className="press h-7 px-3 rounded-full text-[13px] font-medium bg-[var(--accent-tint)] text-[var(--accent)]"
                      >
                        열기
                      </button>
                      <button
                        onClick={() => printSeats(doc.seats)}
                        className="press h-7 px-3 rounded-full text-[13px] font-medium bg-[var(--fill)] text-[var(--label)]"
                      >
                        내보내기
                      </button>
                      <button
                        onClick={() => deleteDocument(doc.id)}
                        className="press h-7 px-3 rounded-full text-[13px] font-medium bg-[var(--red-tint)] text-[var(--red)]"
                      >
                        삭제
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </aside>
      </main>

      {slot !== null && (
        <div className="scrim fixed inset-0 z-30 bg-black/70 flex items-center justify-center p-4">
          <div className="sheet w-full max-w-sm rounded-[32px] bg-[var(--surface)] px-6 pt-7 pb-6 flex flex-col items-center gap-5">
            <div className="text-center">
              <p className="caption font-semibold tracking-[0.12em] text-[var(--label-2)]">SEAT SLOT</p>
              <h2 className="text-[22px] font-bold tracking-[-0.015em]">777이면 10회 더!</h2>
            </div>

            <div className="flex gap-2.5 sm:gap-3 rounded-[24px] bg-[var(--bg)] p-3">
              {slot.symbols.map((symbol, i) => (
                <SlotReel
                  key={i}
                  symbol={symbol}
                  spinning={i >= slot.stopped}
                  highlight={slot.done && slot.jackpot}
                />
              ))}
            </div>

            <div className="h-14 flex flex-col items-center justify-center text-center">
              {!slot.done ? (
                <p className="text-[15px] text-[var(--label-2)]">돌리는 중…</p>
              ) : slot.jackpot ? (
                <div className="seat-pop">
                  <p className="text-[28px] font-black tracking-[-0.02em] text-[var(--orange)]">JACKPOT!</p>
                  <p className="text-[15px] text-[var(--label-2)]">
                    보너스로 <b className="text-[var(--label)]">10회</b> 더 섞어요
                  </p>
                </div>
              ) : (
                <div className="seat-pop">
                  <p className="text-[22px] font-bold tracking-[-0.015em]">아쉽다!</p>
                  <p className="text-[15px] text-[var(--label-2)]">지금 배치로 확정!</p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {modal !== null && (
        <div
          className="scrim fixed inset-0 bg-black/40 flex items-end sm:items-center justify-center z-20 p-4"
          onClick={() => setModal(null)}
        >
          <div
            onClick={e => e.stopPropagation()}
            className="sheet w-full max-w-sm rounded-[28px] bg-[var(--surface)] p-6 flex flex-col gap-4"
          >
            <div className="flex flex-col gap-1">
              <h2 className="text-[22px] font-bold tracking-[-0.015em]">앞자리 고정</h2>
              <p className="text-[15px] text-[var(--label-2)]">
                앞줄 {modal.col + 1}번째 자리에 앉을 학생 번호를 입력하세요.
              </p>
            </div>
            <input
              autoFocus
              type="number"
              inputMode="numeric"
              value={inputVal}
              onChange={e => {
                setInputVal(e.target.value)
                setError('')
              }}
              onKeyDown={e => {
                if (e.key === 'Enter') confirmFix()
                if (e.key === 'Escape') setModal(null)
              }}
              placeholder="번호 (예: 3)"
              className={[
                'h-12 rounded-xl bg-[var(--fill)] px-4 text-[17px] outline-none placeholder:text-[var(--label-3)] ring-2 transition-shadow',
                error ? 'ring-[var(--red)]' : 'ring-transparent focus:ring-[var(--accent)]',
              ].join(' ')}
            />
            {inputVal && !error && PEOPLE.includes(parseInt(inputVal)) && (
              <p className="-mt-2 text-[13px] text-[var(--label-2)]">{NAMES[parseInt(inputVal)]}</p>
            )}
            {error && <p className="-mt-2 text-[13px] text-[var(--red)]">{error}</p>}
            <div className="grid grid-cols-2 gap-3 mt-1">
              <button
                onClick={() => setModal(null)}
                className="press h-12 rounded-full bg-[var(--fill)] hover:bg-[var(--fill-hover)] text-[17px] font-medium"
              >
                취소
              </button>
              <button
                onClick={confirmFix}
                className="press h-12 rounded-full bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-[17px] font-medium"
              >
                고정
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
