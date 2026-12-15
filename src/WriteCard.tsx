import { useEffect, useRef, useState } from 'react'
import { Rating, type Grade } from 'ts-fsrs'
import type { SelfRated } from './course.ts'
import { play } from './audio.ts'
import { glyphCanvas, scoreWriting, type WriteScore } from './writeScore.ts'

/**
 * 写字卡，自动判分（见 writeScore.ts），不用自己判断写对没有。
 * trace：标准字淡淡地垫在下面，照着描。描完点“检查”：过了就继续；没过擦掉再描，两次没过也可以先继续（不记分）。
 * 否则：听读音，凭记忆写。写完点“检查”，把标准字叠上来：
 *   过了 → 写得像记 Good，差不多记 Hard；
 *   没过 → 给看一眼标准字（淡淡垫着），再写一次；第二次过了记 Hard，还不过记 Again。
 */
export default function WriteCard({ q, onRate }: { q: Extract<SelfRated, { kind: 'write' }>; onRate: (r: Grade | null) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const guideEl = useRef<HTMLDivElement>(null)
  const drawing = useRef(false)
  const [inked, setInked] = useState(false)
  /** 第几次写 */
  const [tries, setTries] = useState(1)
  /** 这一次的判分；null 是还没检查 */
  const [res, setRes] = useState<WriteScore | null>(null)
  /** 默写没过一次以后，第二次垫着标准字写 */
  const [peek, setPeek] = useState(false)

  useEffect(() => {
    const c = canvas.current!
    const r = c.getBoundingClientRect()
    const dpr = window.devicePixelRatio || 1
    c.width = r.width * dpr
    c.height = r.height * dpr
    const g = c.getContext('2d')!
    g.scale(dpr, dpr)
    g.lineCap = 'round'
    g.lineJoin = 'round'
    g.lineWidth = 9
    g.strokeStyle = getComputedStyle(c).color
  }, [])

  const clear = () => {
    const c = canvas.current!
    c.getContext('2d')!.clearRect(0, 0, c.width, c.height)
    setInked(false)
    setRes(null)
  }
  const pos = (e: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect()
    return [e.clientX - r.left, e.clientY - r.top] as const
  }
  const down = (e: React.PointerEvent) => {
    if (res) return
    canvas.current!.setPointerCapture(e.pointerId)
    drawing.current = true
    const g = canvas.current!.getContext('2d')!
    const [x, y] = pos(e)
    g.beginPath()
    g.moveTo(x, y)
    g.lineTo(x + 0.1, y)
    g.stroke()
    setInked(true)
  }
  const move = (e: React.PointerEvent) => {
    if (!drawing.current) return
    const g = canvas.current!.getContext('2d')!
    const [x, y] = pos(e)
    g.lineTo(x, y)
    g.stroke()
  }
  const up = () => (drawing.current = false)

  const check = () => {
    const c = canvas.current!
    const st = getComputedStyle(guideEl.current!)
    const dpr = window.devicePixelRatio || 1
    const ref = glyphCanvas(q.glyph, c.width, c.height, `${parseFloat(st.fontSize) * dpr}px ${st.fontFamily}`)
    const s = scoreWriting(c, ref, q.trace || peek)
    setRes(s)
    if (!q.trace && (s.pass || tries >= 2)) play(q.audio)
  }
  const again = () => {
    clear()
    setTries(tries + 1)
    if (!q.trace) setPeek(true)
  }

  const guide = q.trace || peek || !!res
  const last = tries >= 2
  const verdict = !res
    ? null
    : res.pass
      ? res.good
        ? '写得很像'
        : '差不多，过了'
      : last
        ? q.trace
          ? '还不太像，没关系，先继续，后面还会练'
          : '还不太像。看看标准字，这个字过几张再写一次'
        : q.trace
          ? '还不太像，擦掉再描一次'
          : '差一点。标准字淡淡地垫在下面，看一眼再写一次'
  const label = q.trace ? '照着描' : peek ? '看着标准字再写一次' : '听读音，凭记忆写出这个字母'
  return (
    <>
      <div className="intro-card write">
        <div className="intro-label">{label}</div>
        <button className="link small" onClick={() => play(q.audio)}>
          ▶ {q.trace || res || peek ? `${q.glyph} ${q.pron}` : '再听一遍'}
        </button>
        <div className="write-pad">
          <div ref={guideEl} className={'tib write-guide' + (guide ? '' : ' hidden') + (res && !q.trace ? ' compare' : '')}>{q.glyph}</div>
          <canvas ref={canvas} className="write-canvas" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
        </div>
        {res && (
          <div className={'write-verdict ' + (res.pass ? 'ok' : 'bad')}>
            <b>{verdict}</b>
            <span className="small muted">
              盖住字形 {Math.round(res.cover * 100)}% · 落在字上 {Math.round(res.precise * 100)}%
            </span>
          </div>
        )}
        {!res && <p className="small muted">写在哪、写多大都没关系，只看样子像不像。</p>}
      </div>
      {!res ? (
        <div className="two">
          <button onClick={clear}>擦掉</button>
          <button className="primary" disabled={!inked} onClick={check}>
            检查
          </button>
        </div>
      ) : res.pass || last ? (
        <button
          className="primary"
          onClick={() => {
            if (q.trace) return onRate(null)
            onRate(res.pass ? (res.good && tries === 1 ? Rating.Good : Rating.Hard) : Rating.Again)
          }}
        >
          继续
        </button>
      ) : (
        <button className="primary" onClick={again}>
          再写一次
        </button>
      )}
    </>
  )
}
