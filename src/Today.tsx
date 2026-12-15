import { useEffect, useState } from 'react'
import { AUSPICIOUS, dayKey, streakInfo } from './daily.ts'
import { getOverview, type Overview } from './overview.ts'
import { Icon } from './icons.tsx'
import { dueCount, pathState, type PathNode, type PathState } from './path.ts'
import { PathMap, TodayCard } from './Path.tsx'
// 签到印章和日历的样式在 games.css 里（小游戏收起来了，样式还在用）
import './games.css'

type Info = Awaited<ReturnType<typeof streakInfo>>

/**
 * 首页「今天」（第一层），照多邻国：上面是今天的目标（按课数）和复习，下面是学习路径，一格一课。
 * 最下面是全程进度；详细进度和设置是第二层，从这里点进去。
 */
export default function Today({ onOpen, onReview, onDetail, onSettings }: { onOpen: (n: PathNode) => void; onReview: () => void; onDetail: () => void; onSettings: () => void }) {
  const [info, setInfo] = useState<Info | null>(null)
  const [st, setSt] = useState<PathState | null>(null)
  const [due, setDue] = useState(0)
  const [ov, setOv] = useState<Overview | null>(null)
  const [showCal, setShowCal] = useState(false)

  useEffect(() => {
    streakInfo().then(setInfo)
    pathState().then(setSt)
    dueCount().then(setDue)
    getOverview().then(setOv)
  }, [])

  return (
    <div className="home">
      <div className="home-top">
        <span className="small muted">{new Date().toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' })}</span>
        <button className="icon-btn" onClick={onSettings} aria-label="设置">
          <Icon name="gear" size={22} />
        </button>
      </div>
      <div className="home-title">
        <h1>今天</h1>
        {info && (
          <button className="streak" onClick={() => setShowCal(!showCal)} aria-expanded={showCal}>
            连续 <b>{info.streak}</b> 天 · 累计 {info.total} 天
          </button>
        )}
      </div>
      {info && showCal && <Calendar done={info.done} rest={info.rest} />}
      {showCal && info && (
        <div>
          <div className="small muted">八吉祥 · 累计签到点亮</div>
          <div className="badges">
            {AUSPICIOUS.map(([n, name]) => (
              <span key={n} className={'badge' + (info.total >= n ? ' on' : '')} title={`累计 ${n} 天`}>
                {info.total >= n ? name : `${n} 天`}
              </span>
            ))}
          </div>
        </div>
      )}

      {st && <TodayCard st={st} due={due} onOpen={onOpen} onReview={onReview} />}
      {st ? <PathMap st={st} onOpen={onOpen} /> : <p className="muted center">载入路径…</p>}

      {ov && <Journey ov={ov} onDetail={onDetail} />}
    </div>
  )
}

/** 学习进度：全程一条分段的条子，下面每个阶段一行：学了多少 / 一共多少 */
function Journey({ ov, onDetail }: { ov: Overview; onDetail: () => void }) {
  return (
    <section className="plan-card journey">
      <div className="plan-head">
        <b>学习进度</b>
        <button className="link small" onClick={onDetail}>
          详细 <Icon name="chevron" size={14} />
        </button>
      </div>
      <div className="track" aria-hidden="true">
        {ov.stages.map((s) => (
          <span key={s.key} className={'seg ' + s.state}>
            <i style={{ width: `${pct(s.done, s.total)}%` }} />
          </span>
        ))}
      </div>
      <ol className="stage-rows">
        {ov.stages.map((s, k) => (
          <li key={s.key} className={s.state}>
            <span className="stage-n">{k + 1}</span>
            <div className="grow">
              <div className="stage-line">
                <span className="stage-name">{s.name}</span>
                <span className="stage-num">
                  {s.done.toLocaleString()} <span className="muted">/ {s.total.toLocaleString()} {s.unit}</span>
                </span>
              </div>
              {s.extra && <div className="small muted">{s.extra}</div>}
            </div>
          </li>
        ))}
        <li className={'side ' + (ov.talk.done ? 'now' : 'todo')}>
          <span className="stage-n">+</span>
          <div className="grow">
            <div className="stage-line">
              <span className="stage-name">安多会话</span>
              <span className="stage-num">
                {ov.talk.done} <span className="muted">/ {ov.talk.total} 句</span>
              </span>
            </div>
          </div>
        </li>
      </ol>
    </section>
  )
}

const pct = (a: number, b: number) => (b ? Math.min(100, (a / b) * 100) : 0)

const WEEK = ['一', '二', '三', '四', '五', '六', '日']
function Calendar({ done, rest }: { done: Set<string>; rest: Set<string> }) {
  const now = new Date()
  const first = new Date(now.getFullYear(), now.getMonth(), 1)
  const days = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()
  const lead = (first.getDay() + 6) % 7
  const cells = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, k) => new Date(now.getFullYear(), now.getMonth(), k + 1))]
  return (
    <div className="cal">
      <div className="cal-title small muted">{now.getMonth() + 1} 月 · 空心圈是休息日（每周可以歇一天）</div>
      <div className="cal-grid">
        {WEEK.map((w) => (
          <div key={w} className="cal-w small muted">
            {w}
          </div>
        ))}
        {cells.map((d, k) =>
          d ? (
            <div key={k} className={'cal-d' + (done.has(dayKey(d)) ? ' done' : rest.has(dayKey(d)) ? ' rest' : '') + (dayKey(d) === dayKey(now) ? ' now' : '')}>
              {d.getDate()}
            </div>
          ) : (
            <div key={k} />
          ),
        )}
      </div>
    </div>
  )
}
