import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { setFeedbackItem } from './feedback.ts'
import { Rating, type Grade } from 'ts-fsrs'
import { TALK_BASE, buildLevel, kcLabel, levelById, partsOf, questionFor, readQuestion, shuffle, unitByN, type Ctx, type Intro, type KC, type Question, type Scored, type SelfRated, type Shadow } from './course.ts'
import WriteCard from './WriteCard.tsx'
import { syllableMap } from './content.ts'
import { wylieOn } from './prefs.ts'
import { finishLevel, recordAnswer, seenKCs, speedMedians, speedRating, weakKCs } from './progress.ts'
import { hintFor, type Hint } from './hints.ts'
import { play, playSeq } from './audio.ts'
import { say } from './sound.ts'
import ShadowCard from './Shadow.tsx'
import { db } from './db.ts'
import VerseLine, { PlayLineButton, playLine } from './VerseLine.tsx'
import { lineByKey, ritualById } from './verses.ts'
import './lesson.css'

type Result = { passed: boolean; unitDone?: boolean }
type Props = {
  /** 关卡 id；不传就用 questions（复习、抽查） */
  level?: string
  questions?: Question[]
  title?: string
  onExit: () => void
  /** 自定义结算（例如抽查），返回是否通过 */
  onFinish?: (accuracy: number) => Promise<Result>
  /** 做完最后一题时调用（中途 ✕ 退出不调用） */
  /** 做完一组时调用；passed：这一关过没过 */
  onComplete?: (passed: boolean) => void
  /** 结算页按钮的字，默认“返回” */
  exitLabel?: string
  /** 给了就记住做到第几题：今天中途退出，下次打开同一个 resumeKey 从退出的地方接着做 */
  resumeKey?: string
  /** 做完后的小结页底部换成这个（今日练习里显示“下一步是什么”） */
  footer?: ReactNode
  /** 学习者已经认识的知识点：答错补练时换问法，干扰项只用这些 */
  known?: Set<KC>
}
type Saved = { day: string; level?: string; queue: Question[]; known?: KC[]; i: number; firstTry: [string, boolean][]; misses: [string, number][] }
const today = () => new Date().toLocaleDateString('sv')
const resumeId = (k: string) => 'lesson-resume:' + k
/** 今日练习换了一天或做完了，清掉存的进度 */
export const clearResume = (k: string) => db.settings.delete(resumeId(k))
type Done = { accuracy: number; ms?: number; combo?: number } & Result

export default function Lesson({ level, questions, title, onExit, onFinish, onComplete, exitLabel, resumeKey, footer, known: knownProp }: Props) {
  const lv = level ? levelById.get(level) : undefined
  const unit = lv?.unit
  const [queue, setQueue] = useState<Question[] | null>(resumeKey ? null : (questions ?? null))
  const [known, setKnown] = useState<Set<KC> | undefined>(knownProp)
  const [i, setI] = useState(0)
  const [chosen, setChosen] = useState<string | number | null>(null)
  const [firstTry, setFirstTry] = useState<Map<string, boolean>>(new Map())
  const [misses, setMisses] = useState<Map<string, number>>(new Map())
  const [done, setDone] = useState<Done | null>(null)
  /** 第一次答错后划掉的选项和给的提示；再选一次 */
  const [struck, setStruck] = useState<(string | number)[]>([])
  const [hint, setHint] = useState<Hint | null>(null)
  const [guessed, setGuessed] = useState(false)
  /** 先想再看：听会话句选意思时，选项晚 3 秒出来 */
  const [ready, setReady] = useState(true)
  /** 连续一次答对几题（多邻国的连对），和这一课最多连对几题 */
  const [combo, setCombo] = useState(0)
  const best = useRef(0)
  const startedAt = useRef(Date.now())
  const hit = (ok: boolean) => {
    const c = ok ? combo + 1 : 0
    best.current = Math.max(best.current, c)
    setCombo(c)
  }
  const medians = useRef<Map<string, number>>(new Map())
  const shownAt = useRef(0)
  /** 一次就答对的那题先不写进记录，等点“继续”（中途可以改成“是猜的”） */
  const pending = useRef<{ kc: KC; ok: boolean; rating: Grade; src?: string; kind: string; ms: number } | null>(null)
  const flush = async () => {
    const p = pending.current
    pending.current = null
    if (p) await recordAnswer(p.kc, p.ok, unit, p.src, p.rating, { kind: p.kind, ms: p.ms })
  }
  useEffect(() => {
    speedMedians().then((m) => (medians.current = m))
    // 中途退出也把最后一题记上
    return () => void flush()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    ;(async () => {
      // 今天做到一半退出过同一关：接着做
      if (resumeKey) {
        const saved = (await db.settings.get(resumeId(resumeKey)))?.value as Saved | undefined
        if (saved && saved.day === today() && saved.level === level && saved.i < saved.queue.length) {
          setQueue(saved.queue)
          if (saved.known) setKnown(new Set(saved.known))
          setI(saved.i)
          setFirstTry(new Map(saved.firstTry))
          setMisses(new Map(saved.misses))
          return
        }
      }
      if (questions) return setQueue(questions)
      if (!level) return
      const [seen, weak] = await Promise.all([seenKCs(), weakKCs()])
      const l = buildLevel(level, seen, weak)
      setQueue(l.questions)
      setKnown(l.known)
    })()
  }, [level, questions, resumeKey])
  // 每走一步记下进度；做完就清掉
  useEffect(() => {
    if (!resumeKey || !queue) return
    if (done) return void clearResume(resumeKey)
    const v: Saved = { day: today(), level, queue, known: known && [...known], i, firstTry: [...firstTry], misses: [...misses] }
    void db.settings.put({ key: resumeId(resumeKey), value: v })
  }, [resumeKey, level, queue, known, i, firstTry, misses, done])

  const q = queue?.[i]
  useEffect(() => {
    if (q) setFeedbackItem(`${q.kind} · ${kcLabel(q.kc)} (${q.kc})`)
  }, [q])
  useEffect(() => {
    shownAt.current = performance.now()
    if (q && (q.kind === 'listen' || q.kind === 'intro' || q.kind === 'build') && q.audio) play(q.audio)
    if (q?.kind === 'intro' && q.verse) playLine(q.verse.line)
    if (q?.kind === 'chat') play(q.other.audio)
    if (q?.kind === 'order' && q.seq) playSeq(q.seq)
    if (q?.kind !== 'listen' || !q.zh) return setReady(true)
    setReady(false)
    const t = setTimeout(() => {
      setReady(true)
      shownAt.current = performance.now()
    }, 3000)
    return () => clearTimeout(t)
  }, [q])

  if (!queue) return <section className="lesson">载入中…</section>
  if (done) return <Summary level={level} done={done} firstTry={firstTry} onExit={onExit} exitLabel={exitLabel} footer={footer} />
  if (!q) return null

  const next = async () => {
    await flush()
    setChosen(null)
    setStruck([])
    setHint(null)
    setGuessed(false)
    if (i + 1 < queue.length) return setI(i + 1)
    const vals = [...firstTry.values()]
    const accuracy = vals.filter(Boolean).length / Math.max(1, vals.length)
    const r = onFinish ? await onFinish(accuracy) : level ? await finishLevel(level, accuracy) : { passed: accuracy >= 0.8 }
    setDone({ accuracy, ms: Date.now() - startedAt.current, combo: best.current, ...r })
    onComplete?.(r.passed)
  }

  const progress = Math.round((i / queue.length) * 100)
  const top = (
    <div className="lesson-top">
      <button className="link" onClick={onExit}>✕</button>
      <div className="bar"><div style={{ width: progress + '%' }} /></div>
      {combo >= 3 && <span className="combo">连对 {combo}</span>}
      <span className="small muted">{title ?? (lv ? `${unit && unit >= TALK_BASE ? unitByN.get(unit)!.title : '单元 ' + unit} · ${lv.title}` : '')}</span>
    </div>
  )

  if (q.kind === 'intro')
    return (
      <section className="lesson">
        {top}
        <IntroCard q={q} />
        <button className="primary" onClick={next}>知道了</button>
      </section>
    )

  if (q.kind === 'recall' || q.kind === 'write' || q.kind === 'mask' || q.kind === 'recite')
    return (
      <section className="lesson">
        {top}
        <SelfCard
          key={i}
          q={q}
          onRate={async (r) => {
            if (r !== null) {
              const ok = r !== Rating.Again
              await recordAnswer(q.kc, ok, unit, q.kind === 'recite' || (q.kind === 'write' && !q.trace) ? undefined : 'self', r, { kind: q.kind, ms: Math.round(performance.now() - shownAt.current) })
              if (!firstTry.has(q.kc + q.kind)) setFirstTry(new Map(firstTry).set(q.kc + q.kind, ok))
              hit(ok)
              // 不会的：过几张再来一次（只补一次）
              if (!ok && !misses.get(q.kc)) {
                setMisses(new Map(misses).set(q.kc, 1))
                const at = Math.min(queue.length, i + 4)
                setQueue([...queue.slice(0, at), q, ...queue.slice(at)])
              }
            }
            next()
          }}
        />
      </section>
    )

  if (q.kind === 'shadow')
    return (
      <section className="lesson">
        {top}
        <ShadowCard q={q as Shadow} />
        <p className="small muted center">读完和原音比一比：</p>
        <div className="actions">
          <button className="primary" onClick={next}>读得像</button>
          <button
            onClick={async () => {
              // 自己觉得还差一点：这句早点再练
              await recordAnswer(q.kc, false, unit, 'shadow', Rating.Hard)
              next()
            }}
          >
            还差一点
          </button>
        </div>
      </section>
    )

  if (q.kind === 'match')
    return (
      <section className="lesson">
        {top}
        <MatchCard
          key={i}
          q={q}
          onDone={(mistakes) => {
            // 配对只是练手：不写进复习记录，只算这一课的正确率
            const ok = mistakes === 0
            if (!firstTry.has(q.kc + q.kind)) setFirstTry(new Map(firstTry).set(q.kc + q.kind, ok))
            hit(ok)
            next()
          }}
        />
      </section>
    )

  const isRight = (c: string | number) => c === q.answer
  const answered = chosen !== null

  const miss = () => {
    const m = (misses.get(q.kc) ?? 0) + 1
    setMisses(new Map(misses).set(q.kc, m))
    // 补救：同一知识点换一种题型，排到后面再练一次
    // 全书段落题（B:）没有别的题型可换，不补练
    // 诵读线的关只换成听音、意思这几种问法，不出转写题
    const again = lv && unitByN.get(lv.unit)?.track === 'read' ? readQuestion(q.kc, m, known) : questionFor(q.kc, m, known)
    if (m <= 2 && !q.kc.startsWith('B:')) setQueue([...queue, again])
  }

  const choose = async (c: string | number) => {
    if (answered || struck.includes(c)) return
    const ok = isRight(c)
    const ms = Math.round(performance.now() - shownAt.current)
    const optionCount = q.kind === 'findRoot' || q.kind === 'spotError' ? q.parts.length : q.kind === 'order' || q.kind === 'build' ? 0 : q.options.length
    // 第一次答错：给一句针对这个错项的提示，划掉它，再选一次（剩的选项不到两个、排序题就直接给答案）
    if (!ok && !struck.length && optionCount - 1 >= 2) {
      const h = hintFor(q, c)
      setStruck([c])
      setHint(h)
      setFirstTry(new Map(firstTry).set(q.kc + q.kind, false))
      hit(false)
      say(labelOf(q, c))
      if (h.audio?.length) setTimeout(() => playSeq(h.audio!), 700)
      return
    }
    setChosen(c)
    // 答对读题目本身，答错读你选的那个，让耳朵也记住区别
    if (ok && (q.kind === 'glyph2wylie' || q.kind === 'fill') && q.seq) playSeq(q.seq)
    else if (ok && q.audio) play(q.audio)
    else if ((q.kind === 'chat' || q.kind === 'glyph2wylie') && q.optAudio?.[String(c)]) play(q.optAudio[String(c)])
    else if (q.kind !== 'build') say(labelOf(q, c))
    if (!firstTry.has(q.kc + q.kind)) setFirstTry(new Map(firstTry).set(q.kc + q.kind, ok))
    hit(ok && !struck.length)
    // 记下第一个选错的选项和它的误区类别，以后统计哪类错误最多
    const first = struck.length ? { pick: String(labelOf(q, struck[0])), miss: hint?.cat } : ok ? {} : { pick: String(labelOf(q, c)), miss: hintFor(q, c).cat }
    const extra = { kind: q.kind, ms, ...first }
    if (struck.length) {
      // 提示后才答对：算没答对，但比完全不会好一点，记 Hard
      await recordAnswer(q.kc, false, unit, 'hint', ok ? Rating.Hard : Rating.Again, extra)
      miss()
    } else if (ok) {
      // 选择题能靠排除法蒙对，答得再快也最多记 Good；真正的“记牢了”交给回忆卡
      const sr = speedRating(ms, medians.current.get(q.kind))
      pending.current = { kc: q.kc, ok: true, rating: sr === Rating.Easy ? Rating.Good : sr, kind: q.kind, ms }
    } else {
      await recordAnswer(q.kc, false, unit, undefined, Rating.Again, extra)
      miss()
    }
  }

  const markGuess = () => {
    if (!pending.current) return
    // 猜对的不算会：记 Hard，作答记录算没答对，过不久再考
    pending.current = { ...pending.current, ok: false, rating: Rating.Hard, src: 'guess' }
    setGuessed(true)
  }

  const repeated = (misses.get(q.kc) ?? 0) >= 2

  return (
    <section className="lesson">
      {top}
      <Prompt q={q} />
      {q.kind === 'order' ? (
        <OrderPieces key={i} q={q} locked={answered} onDone={choose} />
      ) : q.kind === 'build' ? (
        <BuildSlots key={i} q={q} locked={answered} onDone={choose} />
      ) : ready ? (
        <Options q={q} chosen={chosen} struck={struck} onChoose={choose} />
      ) : (
        <p className="muted center think">先在心里想想是什么意思……</p>
      )}
      {hint && !answered && (
        <div className="feedback hint">
          <div className="fb-title">再选一次</div>
          <div className="explain">{withTib(hint.text)}</div>
        </div>
      )}
      {answered && (
        <div className={'feedback ' + (isRight(chosen) ? 'ok' : 'bad')}>
          <div className="fb-title">{isRight(chosen) ? (struck.length ? '对了，看了提示才选对' : '答对了') : `正确答案：${labelOf(q, q.answer)}`}</div>
          <div className="explain">{q.explain}</div>
          {((!isRight(chosen) && repeated) || q.kind === 'spotError') && <Basics q={q} />}
          {isRight(chosen) && !struck.length && (
            <button className="link small" disabled={guessed} onClick={markGuess}>
              {guessed ? '记下了：这题过不久再考' : '其实是猜的'}
            </button>
          )}
          <button className="primary sticky-go" onClick={next}>继续</button>
        </div>
      )}
    </section>
  )
}

/** 提示里夹着的藏文用藏文字体显示，不然在中文里太小 */
function withTib(t: string) {
  return t.split(/([\u0F00-\u0FFF]+)/).map((x, k) => (k % 2 ? <span key={k} className="tib">{x}</span> : x))
}

// 会话整句：字号小一点，选项一行一个
const long = (q: Scored) => q.kc.startsWith('A:') || q.kc.startsWith('B:') || q.kc.startsWith('J:') || q.kind === 'pickWord'

function labelOf(q: Scored, a: string | number) {
  if (q.kind === 'build') return a === q.answer ? q.target : String(a).replace(/\|/g, ' ')
  return q.kind === 'findRoot' || q.kind === 'spotError' ? q.parts[a as number] : String(a)
}

/** 前加字、上加字……在全 App 里用固定的颜色 */
const ROLE_CLASS: Record<string, string> = { 前加字: 'r-pre', 上加字: 'r-sup', 基字: 'r-root', 下加字: 'r-sub', 后加字: 'r-suf', 再后加字: 'r-post', 元音: 'r-vowel' }

function IntroCard({ q }: { q: Intro }) {
  if (q.verse) return <VerseIntro q={q} />
  return (
    <div className="intro-card">
      <div className="intro-label">{q.label}</div>
      <div className={'tib tap ' + (q.kc.startsWith('A:') || (q.kc.startsWith('G:') && q.big.length > 8) ? 'big center' : 'huge')} onClick={() => (q.audio ? play(q.audio) : say(q.big))}>{q.big}</div>
      {q.sub && <div className="latin-mid">{q.sub}</div>}
      {q.pron && (
        <div className="pron" title="安多类拼音，按规律推出来，以录音为准">
          {q.pron}
        </div>
      )}
      {q.audio && <button className="intro-play" onClick={() => play(q.audio!)}>▶ 听一遍</button>}
      {q.parts && (
        <div className="parts">
          {q.parts.map((p, k) => (
            <div key={k} className={'part tap ' + (ROLE_CLASS[p.role] ?? '') + (p.role === '基字' ? ' root' : '')} onClick={() => say(p.ch)}>
              <div className="tib">{p.ch}</div>
              <div className="small">{p.role}</div>
            </div>
          ))}
        </div>
      )}
      {q.note && <p className={'intro-note' + (q.kc.startsWith('W:') || q.kc.startsWith('F:') ? ' gloss-big' : '')}>{q.note}</p>}
      {q.ctx && <CtxLine ctx={q.ctx} />}
    </div>
  )
}

/** 偈颂整句：逐词排，下面是注音和逐词释义，再下面是汉义（课诵本的译文）和课诵本音译 */
function VerseIntro({ q }: { q: Intro }) {
  const { rid, line } = q.verse!
  const r = ritualById.get(rid)
  return (
    <div className="intro-card verse-card">
      <div className="intro-label">{q.label}</div>
      <VerseLine line={line} big />
      {line.zh && <p className="verse-zh">{line.zh}</p>}
      {line.ph && <p className="small muted">课诵本音译：{line.ph}</p>}
      <PlayLineButton line={line} />
      <p className="small muted">点一个词听它的发音。{r?.gloss === 'draft' ? '逐词释义是草稿，还没校对完。' : ''}</p>
    </div>
  )
}

/**
 * 遮字背诵（照「科判颂词背诵器」）：level 0 通读一遍（不记分）；2 遮三分之二；3 只留首字。
 * 看着汉义把整句背出来，想不起来可以点空白偷看一个音节，背完点“看原文”对照，自评。
 */
function MaskCard({ q, onRate }: { q: Extract<SelfRated, { kind: 'mask' }>; onRate: (r: Grade | null) => void }) {
  const [flipped, setFlipped] = useState(false)
  const x = lineByKey.get(q.kc.slice(2))
  if (!x) return null
  const { l, r } = x
  const label = q.level === 0 ? '背诵 · 先通读一遍' : q.level === 2 ? '背诵 · 遮住三分之二' : '背诵 · 只留首字'
  return (
    <>
      <div className="intro-card verse-card">
        <div className="intro-label">
          {label} · {r.title}
        </div>
        {l.zh && <p className="verse-zh">{l.zh}</p>}
        <VerseLine line={l} big mask={flipped || q.level === 0 ? undefined : q.level} show={{ pron: true, gloss: q.level === 0 }} />
        {q.level === 0 && <PlayLineButton line={l} />}
        {q.level !== 0 && !flipped && <p className="small muted">看着汉义，把整句念出来。想不起来可以点空白处偷看一个字。</p>}
      </div>
      {q.level === 0 ? (
        <button className="primary" onClick={() => onRate(null)}>读完了，开始背</button>
      ) : flipped ? (
        <div className="rate3">
          <button className="rate-again" onClick={() => onRate(Rating.Again)}>不会</button>
          <button className="rate-hard" onClick={() => onRate(Rating.Hard)}>模糊</button>
          <button className="rate-good primary" onClick={() => onRate(Rating.Good)}>记得</button>
        </div>
      ) : (
        <button
          className="primary"
          onClick={() => {
            setFlipped(true)
            playLine(l)
          }}
        >
          背完了，看原文
        </button>
      )}
    </>
  )
}

/** 例句：整句原文，要学的词标出来；点一下听整句 */
function CtxLine({ ctx }: { ctx: Ctx }) {
  return (
    <div className="ctx tap" onClick={() => ctx.audio && play(ctx.audio)}>
      <div className="small muted">例句{ctx.audio ? ' · 点一下听整句' : ''}</div>
      <div className="tib ctx-line">
        {ctx.words.map((w, k) => (
          <span key={k} className={k === ctx.i ? 'ctx-hit' : ''}>
            {w}
            {k < ctx.words.length - 1 ? '་' : '།'}
          </span>
        ))}
      </div>
    </div>
  )
}

/**
 * 自评卡：回忆卡（先想，再翻面）和写字卡。
 * onRate(null)：不记分（照着描字），直接下一张。
 */
function SelfCard({ q, onRate }: { q: SelfRated; onRate: (r: Grade | null) => void }) {
  const [flipped, setFlipped] = useState(false)
  useEffect(() => {
    if (q.kind === 'recall' && q.autoplay && q.audio) play(q.audio)
    if (q.kind === 'write' && !q.trace) play(q.audio)
  }, [q])
  if (q.kind === 'write') return <WriteCard q={q} onRate={onRate} />
  if (q.kind === 'recite') return <ReciteCard q={q} onRate={onRate} />
  if (q.kind === 'mask') return <MaskCard q={q} onRate={onRate} />
  const flip = () => {
    setFlipped(true)
    if (q.back.audio) play(q.back.audio)
  }
  return (
    <>
      <div className="intro-card recall">
        <div className="intro-label">{q.ask}</div>
        {q.hideFront && !flipped ? (
          <button className="play-big" onClick={() => q.audio && play(q.audio)}>▶</button>
        ) : (
          <div className={'tib tap ' + (q.front.length > 12 ? 'big center' : 'huge')} onClick={() => q.audio && play(q.audio)}>{q.front}</div>
        )}
        {!flipped && q.audio && !q.hideFront && <p className="small muted">想不起来可以点字听读音，再想意思。</p>}
        {q.ctx && <CtxLine ctx={q.ctx} />}
        {flipped && (
          <div className="recall-back">
            <div className="recall-main">{q.back.main}</div>
            {q.back.sub && <div className="small muted">{q.back.sub}</div>}
            {q.back.note && q.back.note !== q.back.main && <p className="small">{withTib(q.back.note)}</p>}
            {q.back.uncertain && <p className="small warn">释义是推测的，还没核对。</p>}
          </div>
        )}
      </div>
      {flipped ? (
        <div className="rate3">
          <button className="rate-again" onClick={() => onRate(Rating.Again)}>不会</button>
          <button className="rate-hard" onClick={() => onRate(Rating.Hard)}>模糊</button>
          <button className="rate-good primary" onClick={() => onRate(Rating.Good)}>会</button>
        </div>
      ) : (
        <button className="primary" onClick={flip}>想好了，翻面</button>
      )}
    </>
  )
}

function Prompt({ q }: { q: Scored }) {
  switch (q.kind) {
    case 'glyph2wylie':
      return (
        <div className="prompt">
          <div className="ask">{q.ask ?? '这个怎么转写？'}</div>
          <div className={'tib tap ' + (q.seq ? 'big center' : 'huge')} onClick={() => (q.seq ? playSeq(q.seq) : q.audio ? play(q.audio) : say(q.prompt))}>{q.prompt}</div>
        </div>
      )
    case 'wylie2glyph':
      return (
        <div className="prompt">
          <div className="ask">{q.ask ?? '哪个字母是'}</div>
          <div className="latin-big tap" onClick={() => (q.audio ? play(q.audio) : say(q.prompt))}>{q.prompt}</div>
        </div>
      )
    case 'findRoot':
      return (
        <div className="prompt">
          <div className="ask">这个音节的基字是哪个？</div>
          <div className="tib huge tap" onClick={() => (q.audio ? play(q.audio) : say(q.prompt))}>{q.prompt}</div>
        </div>
      )
    case 'build':
      return (
        <div className="prompt">
          <div className="ask">{!wylieOn() ? '听读音，给每个位置选字，拼出这个音节' : q.audio ? '听读音，看转写，给每个位置选字，拼出这个音节' : '看转写，给每个位置选字，拼出这个音节'}</div>
          {wylieOn() && <div className="latin-big">{q.wylie}</div>}
          {q.audio && <button className="play-big" onClick={() => play(q.audio!)}>▶</button>}
        </div>
      )
    case 'spotError':
      return (
        <div className="prompt">
          <div className="ask">这样拆有一处标错了，点出来</div>
          <div className="tib huge tap" onClick={() => (q.audio ? play(q.audio) : say(q.prompt))}>{q.prompt}</div>
        </div>
      )
    case 'order':
      return (
        <div className="prompt">
          <div className="ask">{q.ask ?? '听整句，按顺序点出词语'}</div>
          {q.prompt ? <div className="zh-big">{q.prompt}</div> : <button className="play-big" onClick={() => (q.seq ? playSeq(q.seq) : play(q.audio))}>▶</button>}
        </div>
      )
    case 'fill':
      return (
        <div className="prompt">
          <div className="ask">选出空着的词</div>
          <div className="tib big center fill-line tap" onClick={() => q.seq && playSeq(q.seq)}>
            {q.before.join('་')}
            {q.before.length ? '་' : ''}
            <span className="blank">＿＿</span>
            {q.after.length ? '་' : ''}
            {q.after.join('་')}
          </div>
          {q.zh && <div className="small muted center">{q.zh}</div>}
        </div>
      )
    case 'chat':
      return (
        <div className="prompt">
          <div className="ask">对方说：（点一下再听）怎么接？</div>
          <div className="chat-bubble tap" onClick={() => play(q.other.audio)}>
            <div className="tib big">{q.other.tib}</div>
            <div className="small muted">{q.other.zh}</div>
          </div>
        </div>
      )
    case 'listen':
      return (
        <div className="prompt">
          <div className="ask">{q.ask ?? (q.zh ? '听这句话，选出意思' : q.kc.startsWith('A:') ? '听这句话，选出藏文' : '听音选字')}</div>
          <button className="play-big" onClick={() => play(q.audio)}>▶</button>
        </div>
      )
    case 'meaning':
      return (
        <div className="prompt">
          <div className="ask">{q.kc.startsWith('B:') ? '这段话说的是什么？' : q.kc.startsWith('J:') ? '这句偈颂是什么意思？' : q.kc.startsWith('A:') ? '这句话是什么意思？' : '这个词是什么意思？'}</div>
          <div className={'tib tap ' + (long(q) || q.prompt.length > 8 ? 'big center' : 'huge')} onClick={() => (q.audio ? play(q.audio) : say(q.prompt))}>{q.prompt}</div>
        </div>
      )
    case 'pickWord':
      return (
        <div className="prompt">
          <div className="ask">这句原文里有下面哪个词？</div>
          <div className="tib big center tap" onClick={() => q.audio && play(q.audio)}>{q.prompt}</div>
        </div>
      )
    case 'meaning2word':
      return (
        <div className="prompt">
          <div className="ask">{q.kc.startsWith('A:') || q.kc.startsWith('J:') ? '哪一句的意思是' : '哪个词的意思是'}</div>
          <div className="zh-big">{q.prompt}</div>
        </div>
      )
  }
}

/** 排词序：点下面的词放进句子，点句子里的词放回去，放满了自动判对错 */
/** 拼字：每个位置一行，选好全部位置再检查 */
function BuildSlots({ q, locked, onDone }: { q: Extract<Scored, { kind: 'build' }>; locked: boolean; onDone: (joined: string) => void }) {
  const [picks, setPicks] = useState<(string | null)[]>(() => q.slots.map(() => null))
  const full = picks.every((x) => x !== null)
  return (
    <div className="build">
      {q.slots.map((slot, k) => (
        <div key={k} className="build-row">
          <span className={'small role ' + (ROLE_CLASS[slot.role] ?? '')}>{slot.role}</span>
          <div className="build-opts tib">
            {slot.options.map((o) => {
              const on = picks[k] === o
              const cls = locked ? (o === slot.answer ? ' right' : on ? ' wrong' : ' dim') : on ? ' on' : ''
              return (
                <button
                  key={o}
                  className={'piece' + cls}
                  disabled={locked}
                  onClick={() => {
                    if (o !== '无') say(o)
                    setPicks(picks.map((x, j) => (j === k ? o : x)))
                  }}
                >
                  {o === '无' ? <span className="small">无</span> : o.length === 1 && /[\u0F71-\u0F84]/.test(o) ? '◌' + o : o}
                </button>
              )
            })}
          </div>
        </div>
      ))}
      {locked ? (
        <div className="tib huge center">{q.target}</div>
      ) : (
        <button className="primary" disabled={!full} onClick={() => onDone(picks.join('|'))}>
          检查
        </button>
      )}
    </div>
  )
}

function OrderPieces({ q, locked, onDone }: { q: Extract<Scored, { kind: 'order' }>; locked: boolean; onDone: (joined: string) => void }) {
  const [placed, setPlaced] = useState<number[]>([])
  const put = (k: number) => {
    if (locked) return
    say(q.pieces[k])
    const p = [...placed, k]
    setPlaced(p)
    if (p.length === (q.need ?? q.pieces.length)) onDone(p.map((x) => q.pieces[x]).join('་'))
  }
  return (
    <div className="order">
      <div className={'order-line tib' + (locked ? (placed.map((x) => q.pieces[x]).join('་') === q.answer ? ' right' : ' wrong') : '')}>
        {placed.map((k) => (
          <button key={k} className="piece" onClick={() => !locked && setPlaced(placed.filter((x) => x !== k))}>
            {q.pieces[k]}
          </button>
        ))}
      </div>
      <div className="order-bank tib">
        {q.pieces.map((p, k) => (
          <button key={k} className={'piece' + (placed.includes(k) ? ' used' : '')} disabled={placed.includes(k)} onClick={() => put(k)}>
            {p}
          </button>
        ))}
      </div>
    </div>
  )
}

function Options({ q, chosen, struck, onChoose }: { q: Exclude<Scored, { kind: 'order' | 'build' | 'match' }>; chosen: string | number | null; struck: (string | number)[]; onChoose: (c: string | number) => void }) {
  const items: (string | number)[] = q.kind === 'findRoot' || q.kind === 'spotError' ? q.parts.map((_, k) => k) : q.options
  const cls = (c: string | number) =>
    chosen === null ? (struck.includes(c) ? ' struck' : '') : c === q.answer ? ' right' : c === chosen || struck.includes(c) ? ' wrong' : ' dim'
  const optAudio = q.kind === 'glyph2wylie' || q.kind === 'chat' ? q.optAudio : undefined
  const style = (q.kind === 'meaning' || (q.kind === 'listen' && q.zh) ? ' gloss' : q.kind === 'glyph2wylie' && !optAudio ? ' latin' : ' tib') + (long(q) ? ' long' : '')
  return (
    <div className={'options' + (q.kind === 'findRoot' || q.kind === 'spotError' ? ' row' : '') + (long(q) ? ' one' : '')}>
      {items.map((c) => (
        <button key={String(c)} className={'opt' + style + cls(c)} disabled={chosen === null && struck.includes(c)} onClick={() => onChoose(c)}>
          {q.kind === 'spotError' ? (
            <span className="spot">
              <span className="tib">{labelOf(q, c)}</span>
              <span className={'small role ' + (ROLE_CLASS[q.shown[c as number]] ?? '')}>{q.shown[c as number]}</span>
            </span>
          ) : optAudio?.[String(c)] ? (
            <span className="opt-sound">
              <span
                className="opt-play"
                role="button"
                aria-label="听"
                onClick={(e) => {
                  e.stopPropagation()
                  play(optAudio[String(c)])
                }}
              >
                ▶
              </span>
              {labelOf(q, c)}
            </span>
          ) : (
            labelOf(q, c)
          )}
        </button>
      ))}
    </div>
  )
}

/** 同一知识点连续答错时，回到结构拆解。 */
function Basics({ q }: { q: Scored }) {
  if (q.kind === 'order' || q.kind === 'build' || q.kind === 'match' || q.kind === 'fill' || q.kind === 'chat') return null
  const t = q.kind === 'findRoot' || q.kind === 'spotError' ? q.prompt : q.kc.startsWith('S:') ? q.kc.slice(2) : null
  const s = t ? syllableMap.get(t) : undefined
  if (q.kind !== 'findRoot' && q.kind !== 'spotError' && !s) return null
  const parts = s
    ? partsOf(s)
    : q.kind === 'spotError' || (q.kind === 'findRoot' && q.roles)
      ? q.parts.map((ch, k) => ({ ch, role: q.roles![k] }))
      : (q as Extract<Scored, { kind: 'findRoot' }>).parts.map((ch, k) => ({ ch, role: k === q.answer ? '基字' : '' }))
  return (
    <div className="basics">
      <div className="small muted">拆开来看：</div>
      <div className="parts">
        {parts.map((p, k) => (
          <div key={k} className={'part tap ' + (ROLE_CLASS[p.role] ?? '') + (p.role === '基字' ? ' root' : '')} onClick={() => say(p.ch)}>
            <div className="tib">{p.ch}</div>
            <div className="small">{p.role}</div>
          </div>
        ))}
      </div>
    </div>
  )
}

function Summary({ level, done, firstTry, onExit, exitLabel = '返回', footer }: { level?: string; done: Done; firstTry: Map<string, boolean>; onExit: () => void; exitLabel?: string; footer?: ReactNode }) {
  const wrong = useMemo(
    () => [...new Set([...firstTry.entries()].filter(([, ok]) => !ok).map(([k]) => kcLabel(k.replace(/(glyph2wylie|wylie2glyph|findRoot|spotError|listen|meaning2word|meaning|order|build|pickWord|match|fill|chat|recall|write|mask|recite)$/, ''))))],
    [firstTry],
  )
  const lv = level ? levelById.get(level) : undefined
  const u = lv ? unitByN.get(lv.unit) : undefined
  return (
    <section className="lesson summary">
      <h1>{done.unitDone ? '本单元通过' : done.passed ? (lv ? '本关通过' : '完成') : '再练一次'}</h1>
      <div className="lsum">
        <div className="lsum-item">
          <div className="big-number">{Math.round(done.accuracy * 100)}%</div>
          <div className="small muted">一次答对</div>
        </div>
        {done.ms !== undefined && (
          <div className="lsum-item">
            <div className="big-number">{fmtTime(done.ms)}</div>
            <div className="small muted">用时</div>
          </div>
        )}
        {!!done.combo && done.combo >= 2 && (
          <div className="lsum-item">
            <div className="big-number">{done.combo}</div>
            <div className="small muted">最多连对</div>
          </div>
        )}
      </div>
      {lv && <p className="muted">通过需要首次作答正确率 80%</p>}
      {wrong.length > 0 && (
        <>
          <p>需要加强：</p>
          <div className="tib wrong-list">
            {wrong.map((w) => (
              <span key={w} className="tap" onClick={() => say(w)}>
                {w}{'  '}
              </span>
            ))}
          </div>
          <p className="small muted">这些已加入复习队列。</p>
        </>
      )}
      {done.unitDone && u && <p>明天会有第一次抽查，之后第 3、7、14、30 天各抽查一次，帮你把这个单元记牢。</p>}
      {lv && done.passed && !done.unitDone && <p>下一关已解锁。</p>}
      {footer ?? <button className="primary" onClick={onExit}>{exitLabel}</button>}
    </section>
  )
}

const fmtTime = (ms: number) => {
  const sec = Math.round(ms / 1000)
  return sec < 60 ? `${sec}秒` : `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`
}

/**
 * 配对：左边字或词，右边读音（录音）或意思，点一个左边再点一个右边。
 * 配错了两边抖一下，算一次错；全部配完自动进下一题。
 */
function MatchCard({ q, onDone }: { q: Extract<Scored, { kind: 'match' }>; onDone: (mistakes: number) => void }) {
  const [left] = useState(() => shuffle(q.pairs.map((_, k) => k)))
  const [right] = useState(() => shuffle(q.pairs.map((_, k) => k)))
  const [selL, setSelL] = useState<number | null>(null)
  const [selR, setSelR] = useState<number | null>(null)
  const [paired, setPaired] = useState<number[]>([])
  const [bad, setBad] = useState<[number, number] | null>(null)
  const mistakes = useRef(0)
  const sound = q.pairs.every((p) => p.rightAudio)
  const tryPair = (l: number | null, r: number | null) => {
    if (l === null || r === null) return
    if (l === r) {
      const p = [...paired, l]
      setPaired(p)
      setSelL(null)
      setSelR(null)
      if (q.pairs[l].audio && !sound) play(q.pairs[l].audio!)
      if (p.length === q.pairs.length) setTimeout(() => onDone(mistakes.current), 500)
    } else {
      mistakes.current++
      setBad([l, r])
      setTimeout(() => {
        setBad(null)
        setSelL(null)
        setSelR(null)
      }, 600)
    }
  }
  const cls = (side: 0 | 1, k: number) =>
    'match-tile' + (paired.includes(k) ? ' done' : '') + ((side ? selR : selL) === k ? ' on' : '') + (bad && bad[side] === k ? ' wrong' : '')
  return (
    <div className="mq">
      <div className="ask">{q.ask}</div>
      <div className="match-cols">
        <div className="match-col">
          {left.map((k) => (
            <button
              key={k}
              className={cls(0, k) + ' tib'}
              disabled={paired.includes(k) || !!bad}
              onClick={() => {
                if (q.pairs[k].audio && !sound) play(q.pairs[k].audio!)
                else if (!sound) say(q.pairs[k].left)
                setSelL(k)
                tryPair(k, selR)
              }}
            >
              {q.pairs[k].left}
            </button>
          ))}
        </div>
        <div className="match-col">
          {right.map((k) => (
            <button
              key={k}
              className={cls(1, k) + (sound ? ' sound' : ' gloss')}
              disabled={paired.includes(k) || !!bad}
              onClick={() => {
                if (q.pairs[k].rightAudio) play(q.pairs[k].rightAudio!)
                setSelR(k)
                tryPair(selL, k)
              }}
            >
              {sound ? (paired.includes(k) ? <span className="tib">{q.pairs[k].left}</span> : '▶ 听') : q.pairs[k].right}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

/**
 * 背诵（自动判分，替换原来的遮字自评）：看汉义（或听整句），把挖掉的词按顺序点回去。
 * level 2 隔一个词挖一个；3 只留第一个词；4 全挖。都多给 1–2 个同一部仪轨里的词当干扰。
 * 一次全对：level 2 记 Hard（有提示），3、4 记 Good；有错记 Again。
 */
function ReciteCard({ q, onRate }: { q: Extract<SelfRated, { kind: 'recite' }>; onRate: (r: Grade | null) => void }) {
  const x = lineByKey.get(q.kc.slice(2))
  const ws = useMemo(() => x?.l.w.map((w) => w.t) ?? [], [x])
  const hidden = useMemo(() => ws.map((_, k) => (q.level === 2 ? k % 2 === 1 || ws.length === 1 : q.level === 3 ? k > 0 : true)), [ws, q.level])
  const [bank] = useState(() => {
    const need = ws.filter((_, k) => hidden[k])
    const others = x ? shuffle([...new Set([...lineByKey.values()].filter((y) => y.r.id === x.r.id).flatMap((y) => y.l.w.map((w) => w.t)))].filter((t) => !ws.includes(t))).slice(0, q.level === 4 ? 2 : 1) : []
    return shuffle([...need, ...others])
  })
  const [placed, setPlaced] = useState<number[]>([])
  const [result, setResult] = useState<boolean | null>(null)
  useEffect(() => {
    if (q.listen && x) playLine(x.l)
  }, [q.listen, x])
  if (!x) return null
  const slots = hidden.map((h, k) => (h ? k : -1)).filter((k) => k >= 0)
  const filled = new Map(slots.map((k, j) => [k, placed[j] !== undefined ? bank[placed[j]] : undefined]))
  const put = (b: number) => {
    if (result !== null) return
    say(bank[b])
    const p = [...placed, b]
    setPlaced(p)
    if (p.length === slots.length) {
      const ok = slots.every((k, j) => bank[p[j]] === ws[k])
      setResult(ok)
      playLine(x.l)
    }
  }
  const label = q.level === 2 ? '背诵 · 隔一个词挖一个' : q.level === 3 ? '背诵 · 只留第一个词' : '背诵 · 整句'
  return (
    <>
      <div className="intro-card verse-card">
        <div className="intro-label">
          {label} · {x.r.title}
        </div>
        {x.l.zh && <p className="verse-zh">{x.l.zh}</p>}
        {q.listen && <PlayLineButton line={x.l} />}
        <div className={'recite-line tib' + (result === null ? '' : result ? ' right' : ' wrong')}>
          {ws.map((w, k) =>
            hidden[k] ? (
              <button
                key={k}
                className={'piece slot' + (filled.get(k) ? '' : ' empty')}
                disabled={result !== null || !filled.get(k)}
                onClick={() => {
                  // 点已经放进去的词把它退回去（只能退最后一个，保持顺序）
                  const j = slots.indexOf(k)
                  if (j === placed.length - 1) setPlaced(placed.slice(0, -1))
                }}
              >
                {filled.get(k) ?? '　'}
              </button>
            ) : (
              <span key={k} className="given">{w}</span>
            ),
          )}
        </div>
      </div>
      {result === null ? (
        <div className="order-bank tib">
          {bank.map((b, j) => (
            <button key={j} className={'piece' + (placed.includes(j) ? ' used' : '')} disabled={placed.includes(j)} onClick={() => put(j)}>
              {b}
            </button>
          ))}
        </div>
      ) : (
        <div className={'feedback ' + (result ? 'ok' : 'bad')}>
          <div className="fb-title">{result ? '背对了' : '有词放错了，原文是：'}</div>
          {!result && <div className="tib big">{x.l.bo}</div>}
          <div className="explain">{x.l.ph}</div>
          <button className="primary sticky-go" onClick={() => onRate(result ? (q.level === 2 ? Rating.Hard : Rating.Good) : Rating.Again)}>
            继续
          </button>
        </div>
      )}
    </>
  )
}
