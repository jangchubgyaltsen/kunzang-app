import { useEffect, useMemo, useState } from 'react'
import Lesson from './Lesson.tsx'
import { Icon } from './icons.tsx'
import { buildLesson, buildReview, dailyGoal, lessonDone, markNodeDone, pathState, todayCount, type NodeKind, type PathNode, type PathState } from './path.ts'
import type { KC, Question } from './course.ts'
import './path.css'

/** 路上每种格子的字（不用图标，一眼看出是什么课） */
const MARK: Record<NodeKind, string> = { learn: '学', cv: '拼', write: '写', talk: '话', review: '复', words: '词', line: '句', recite: '背' }

/** 首页上的学习路径：当前单元前后几个单元，一格一课。点亮的格可以再做一次 */
export function PathMap({ st, onOpen }: { st: PathState; onOpen: (n: PathNode) => void }) {
  const cur = st.current
  const ci = Math.max(0, st.units.findIndex((u) => u.id === cur?.unit))
  const [from, setFrom] = useState(Math.max(0, ci - 1))
  const [to, setTo] = useState(ci + 3)
  useEffect(() => {
    // 打开时把当前这一格滚到屏幕中间
    document.querySelector('.pnode.now')?.scrollIntoView({ block: 'center' })
  }, [])
  return (
    <div className="path">
      {from > 0 && (
        <button className="link small center-btn" onClick={() => setFrom(Math.max(0, from - 4))}>
          显示前面的单元
        </button>
      )}
      {st.units.slice(from, to).map((u) => {
        const doneN = u.nodes.filter((n) => st.done.has(n.id)).length
        return (
          <section key={u.id} className={'punit ' + u.track}>
            <header className="punit-head">
              <div>
                <div className="punit-title">{u.title}</div>
                <div className="small">{u.sub}</div>
              </div>
              <span className="small">
                {doneN}/{u.nodes.length}
              </span>
            </header>
            <ol className="pnodes">
              {u.nodes.map((n, k) => {
                const s = st.done.has(n.id) ? 'done' : n.id === cur?.id ? 'now' : 'lock'
                return (
                  <li key={n.id} style={{ ['--x' as string]: String(Math.round(Math.sin(k * 0.9) * 60)) }}>
                    <button className={'pnode ' + s + ' k-' + n.kind} disabled={s === 'lock'} onClick={() => onOpen(n)} aria-label={`${MARK[n.kind]} ${n.title}`}>
                      {s === 'lock' ? <Icon name="lock" size={18} /> : <span className="pmark">{MARK[n.kind]}</span>}
                    </button>
                    <span className={'plabel small' + (n.kind === 'words' || n.kind === 'learn' || n.kind === 'cv' ? ' tibish' : '')}>{s === 'now' ? '开始 · ' + n.title : n.title}</span>
                  </li>
                )
              })}
            </ol>
          </section>
        )
      })}
      {to < st.units.length && (
        <button className="link small center-btn" onClick={() => setTo(to + 4)}>
          显示后面的单元
        </button>
      )}
    </div>
  )
}

/** 今天的目标：一个圆环（做了几课 / 目标几课） */
export function GoalRing({ n, goal }: { n: number; goal: number }) {
  const p = Math.min(1, n / goal)
  const r = 22
  const c = 2 * Math.PI * r
  return (
    <svg className="goal-ring" width="56" height="56" viewBox="0 0 56 56" role="img" aria-label={`今天 ${n}/${goal} 课`}>
      <circle cx="28" cy="28" r={r} className="ring-bg" />
      <circle cx="28" cy="28" r={r} className="ring-fg" strokeDasharray={`${c * p} ${c}`} transform="rotate(-90 28 28)" />
      <text x="28" y="33" textAnchor="middle">
        {n}/{goal}
      </text>
    </svg>
  )
}

export type Run = { node: PathNode } | { review: true }

/** 做一课：先出题，做完记下这一格、今天的课数，结算页显示今天的目标 */
export function PathRun({ run, onExit, onNext }: { run: Run; onExit: () => void; onNext?: (n: PathNode) => void }) {
  const [data, setData] = useState<{ questions: Question[]; known?: Set<KC>; st?: PathState } | null>(null)
  const [after, setAfter] = useState<{ n: number; goal: number; reached: boolean; next?: PathNode } | null>(null)
  useEffect(() => {
    ;(async () => {
      if ('review' in run) return setData({ questions: await buildReview() })
      const st = await pathState()
      const l = await buildLesson(run.node, st)
      setData({ ...l, st })
    })()
  }, [run])
  const title = useMemo(() => ('review' in run ? '复习' : run.node.title), [run])
  if (!data) return <section className="lesson">载入中…</section>
  if (!data.questions.length)
    return (
      <section className="lesson summary">
        <h1>{'review' in run ? '现在没有要复习的' : '这一课没有题'}</h1>
        <button className="primary" onClick={onExit}>返回</button>
      </section>
    )
  return (
    <Lesson
      questions={data.questions}
      known={data.known}
      title={title}
      resumeKey={'review' in run ? undefined : 'node:' + run.node.id}
      onExit={onExit}
      onFinish={async (accuracy) => {
        if (!('review' in run)) await markNodeDone(run.node.id)
        const scored = data.questions.filter((q) => q.kind !== 'intro' && q.kind !== 'shadow').length
        const { day, reached } = await lessonDone(accuracy, scored)
        const st = await pathState()
        setAfter({ n: day.n, goal: dailyGoal(), reached, next: st.current })
        return { passed: true }
      }}
      footer={
        after ? (
          <div className="after">
            <div className="goal-line">
              <GoalRing n={after.n} goal={after.goal} />
              <span>{after.reached ? '今天的目标完成了，已签到' : after.n >= after.goal ? '今天的目标早就完成了，多学一课' : `今天还差 ${after.goal - after.n} 课`}</span>
            </div>
            {after.next && onNext && (
              <button className="primary" onClick={() => onNext(after.next!)}>
                下一课 · {after.next.title}
              </button>
            )}
            <button className={after.next && onNext ? '' : 'primary'} onClick={onExit}>
              回到路径
            </button>
          </div>
        ) : undefined
      }
    />
  )
}

/** 首页顶上的今日卡：目标环、继续按钮、到期复习 */
export function TodayCard({ st, due, onOpen, onReview }: { st: PathState; due: number; onOpen: (n: PathNode) => void; onReview: () => void }) {
  const [n, setN] = useState(0)
  useEffect(() => {
    todayCount().then((d) => setN(d.n))
  }, [])
  const goal = dailyGoal()
  return (
    <div className="plan-card today-card">
      <GoalRing n={n} goal={goal} />
      <div className="grow">
        <b>{n >= goal ? '今天的目标完成了' : `今天的目标：${goal} 课`}</b>
        <div className="small muted">一课 3–5 分钟。答错先给提示，课末再练一次。</div>
      </div>
      <div className="today-btns">
        {st.current && (
          <button className="primary" onClick={() => onOpen(st.current!)}>
            {n ? '继续' : '开始'}
          </button>
        )}
        <button onClick={onReview} disabled={!due}>
          复习 {due}
        </button>
      </div>
    </div>
  )
}
