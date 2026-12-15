import { useRef, useState } from 'react'
import { Icon } from './icons.tsx'
import { sendFeedback } from './feedback.ts'

const POS_KEY = 'feedback-pos'
const SIZE = 44

type Pos = { x: number; y: number }
const clamp = (p: Pos): Pos => ({
  x: Math.min(Math.max(4, p.x), innerWidth - SIZE - 4),
  y: Math.min(Math.max(4, p.y), innerHeight - SIZE - 4),
})
function startPos(): Pos {
  try {
    const p = JSON.parse(localStorage.getItem(POS_KEY) ?? '') as Pos
    if (typeof p.x === 'number' && typeof p.y === 'number') return clamp(p)
  } catch {
    /* 用默认位置 */
  }
  // 右边、底部页签上方
  return clamp({ x: innerWidth - SIZE - 10, y: innerHeight - SIZE - 120 })
}

/** 浮动的反馈按钮：可以拖到不挡内容的地方，点开写一句话就发 */
export default function Feedback() {
  const [pos, setPos] = useState(startPos)
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [state, setState] = useState<'' | 'sending' | 'sent' | 'queued'>('')
  const drag = useRef<{ dx: number; dy: number; moved: boolean } | null>(null)

  const down = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y, moved: false }
  }
  const move = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d) return
    const p = clamp({ x: e.clientX - d.dx, y: e.clientY - d.dy })
    if (!d.moved && Math.hypot(p.x - pos.x, p.y - pos.y) < 6) return
    d.moved = true
    setPos(p)
  }
  const up = () => {
    const d = drag.current
    drag.current = null
    if (!d) return
    if (d.moved) localStorage.setItem(POS_KEY, JSON.stringify(pos))
    else {
      setState('')
      setOpen(true)
    }
  }

  const send = async () => {
    if (!text.trim()) return
    setState('sending')
    const ok = await sendFeedback(text)
    setText('')
    setState(ok ? 'sent' : 'queued')
    setTimeout(() => {
      setOpen(false)
      setState('')
    }, 1400)
  }

  return (
    <>
      <button
        className="fb-fab"
        style={{ left: pos.x, top: pos.y }}
        aria-label="反馈"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={() => (drag.current = null)}
      >
        <Icon name="chat" size={22} />
      </button>
      {open && (
        <div className="fb-mask" onClick={() => state !== 'sending' && setOpen(false)}>
          <div className="fb-box" role="dialog" aria-label="反馈" onClick={(e) => e.stopPropagation()}>
            {state === 'sent' || state === 'queued' ? (
              <p className="center">{state === 'sent' ? '已发送，谢谢！' : '已保存，联网后自动发送。'}</p>
            ) : (
              <>
                <textarea autoFocus rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder="哪里不对，或者想要什么" />
                <div className="actions">
                  <button onClick={() => setOpen(false)}>取消</button>
                  <button className="primary" disabled={!text.trim() || state === 'sending'} onClick={send}>
                    发送
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </>
  )
}
