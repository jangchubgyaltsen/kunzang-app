/**
 * 学习路径（照多邻国）：一条路，一格一课，一课 3–5 分钟，全部自动判分。
 *
 * 路的顺序：拼读 1–6 单元（30 个字母、4 个元音）→ 7 加字一、偈颂一、8 加字二、偈颂二、9 加字三、偈颂三 → 以后都是偈颂。
 * 拼读单元：新内容（3 个一课）→ 字母元音组合（4 个一课）→ 写字 → 会话 → 单元复习。
 * 偈颂单元（同一部仪轨相邻的 1–3 句）：新词（4 个一课）→ 每句一课 → 背诵 → 会话 → 单元复习。
 * 会话不单独一条线：安多会话 300 句按顺序，每个单元一课（3 句）。
 *
 * 一格算做完：做完过这一课（记在 path-done 里），或者这一格的知识点早就学过（旧版的进度直接接上）。
 * 同一条线上更后面的格已经学过，前面的也算做完（例如旧版先学了偈颂词）。
 * 每天的目标按课数（默认 3 课），做够就签到。
 */
import { db } from './db.ts'
import { UNITS, introFor, questionFor, shuffle, writeQuestion, type KC, type Question } from './course.ts'
import { CV_MARKS, markDailyDone } from './alphabet.ts'
import { CV_PRON } from './pron.ts'
import { amdoSets, amdoWordById } from './amdo.ts'
import { reviveCard } from './progress.ts'
import { dayKey } from './daily.ts'
import { course, inCourse, lineByKey, loadVerses, verseIntro, verseQuestion, wordsOfLine } from './verses.ts'
import { chatFor, lineFill, lineOrder, matchFor, soundPick } from './newq.ts'

export type NodeKind = 'learn' | 'cv' | 'write' | 'talk' | 'review' | 'words' | 'line' | 'recite'
export type PathNode = { id: string; kind: NodeKind; title: string; kcs: KC[]; unit: string; track: 'spell' | 'verse' | 'talk' }
export type PathUnitView = { id: string; track: 'spell' | 'verse'; title: string; sub: string; nodes: PathNode[] }

const chunk = <T,>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, k) => a.slice(k * n, k * n + n))
const LETTER = /^L:/
const isLetter = (k: KC) => LETTER.test(k)

/** 拼读的一个单元 */
function spellUnit(n: number, knownCV: Set<string>): PathUnitView {
  const u = UNITS.find((x) => x.n === n)!
  const id = 'u' + n
  const nodes: PathNode[] = []
  const core = u.kcs.filter((k) => /^(L|V|R):/.test(k))
  const words = u.kcs.filter((k) => !/^(L|V|R):/.test(k))
  chunk(core, 3).forEach((g, k) => nodes.push({ id: `${id}-l${k}`, kind: 'learn', title: g.map(short).join(' '), kcs: g, unit: id, track: 'spell' }))
  // 这个单元学完以后新能拼的字母元音组合
  const letters = UNITS.filter((x) => x.n <= n).flatMap((x) => x.kcs.filter(isLetter).map((k) => k.slice(2)))
  const vowels = UNITS.filter((x) => x.n <= n).flatMap((x) => x.kcs.filter((k) => k.startsWith('V:')).map((k) => k.slice(2)))
  const cvs: KC[] = []
  for (const l of letters) for (const v of CV_MARKS) if (vowels.includes(v) && CV_PRON[l + v] && !knownCV.has(l + v)) cvs.push('CV:' + l + v)
  cvs.forEach((k) => knownCV.add(k.slice(3)))
  chunk(cvs, 4).forEach((g, k) => nodes.push({ id: `${id}-c${k}`, kind: 'cv', title: g.map(short).join(' '), kcs: g, unit: id, track: 'spell' }))
  chunk(words, 4).forEach((g, k) => nodes.push({ id: `${id}-w${k}`, kind: 'learn', title: '词 ' + g.map(short).join(' '), kcs: g, unit: id, track: 'spell' }))
  const ls = core.filter(isLetter)
  if (ls.length) nodes.push({ id: `${id}-write`, kind: 'write', title: '写字 ' + ls.map(short).join(''), kcs: ls, unit: id, track: 'spell' })
  return { id, track: 'spell', title: `拼读 ${n}`, sub: u.title, nodes }
}

/** 偈颂单元：同一部仪轨相邻的最多 3 句 */
function verseUnits(): { lines: string[]; title: string }[] {
  const out: { lines: string[]; title: string }[] = []
  for (const key of course) {
    const rid = key.split('/')[0]
    const last = out[out.length - 1]
    if (last && last.lines.length < 3 && last.lines[0].split('/')[0] === rid) last.lines.push(key)
    else out.push({ lines: [key], title: lineByKey.get(key)?.r.title ?? '' })
  }
  return out
}

function verseUnit(k: number, lines: string[], title: string, seenWords: Set<KC>): PathUnitView {
  const id = 'v' + k
  const nodes: PathNode[] = []
  const words: KC[] = []
  for (const key of lines)
    for (const w of wordsOfLine(key))
      if (!seenWords.has(w)) {
        seenWords.add(w)
        words.push(w)
      }
  chunk(words, 4).forEach((g, j) => nodes.push({ id: `${id}-w${j}`, kind: 'words', title: '新词 ' + g.map(short).join(' '), kcs: g, unit: id, track: 'verse' }))
  lines.forEach((key, j) => nodes.push({ id: `${id}-s${j}`, kind: 'line', title: '整句 ' + (j + 1), kcs: ['J:' + key], unit: id, track: 'verse' }))
  nodes.push({ id: `${id}-recite`, kind: 'recite', title: '背诵', kcs: [], unit: id, track: 'verse' })
  return { id, track: 'verse', title: `偈颂 ${k}`, sub: title, nodes }
}

function short(kc: KC) {
  const v = kc.slice(kc.indexOf(':') + 1)
  if (kc.startsWith('V:')) return '◌' + v
  if (kc.startsWith('R:')) return { suf: '后加字', post: '再后加字', pre: '前加字', sup: '上加字', sub: '下加字' }[v] ?? v
  if (kc.startsWith('D:')) return amdoWordById.get(v)?.tib.replace(/[།་\s]+$/, '') ?? v
  return v
}

let built: PathUnitView[] | null = null

/** 整条路（偈颂要先下载；没下载下来就只有拼读） */
export async function buildPath(): Promise<PathUnitView[]> {
  const ok = await loadVerses().then(() => true, () => false)
  if (built && (built.some((u) => u.track === 'verse') || !ok)) return built
  const knownCV = new Set<string>()
  const spell = Array.from({ length: 9 }, (_, k) => spellUnit(k + 1, knownCV))
  const seen = new Set<KC>()
  const verse = ok ? verseUnits().map((x, k) => verseUnit(k + 1, x.lines, x.title, seen)) : []
  const units = [...spell.slice(0, 7), ...(verse[0] ? [verse[0]] : []), spell[7], ...(verse[1] ? [verse[1]] : []), spell[8], ...verse.slice(2)]
  // 会话：按教材顺序，每单元 3 句；然后单元复习放最后
  const talk = amdoSets.flatMap((s) => s.ids).map((id) => 'A:' + id)
  let t = 0
  for (const u of units) {
    if (t < talk.length) {
      const g = talk.slice(t, t + 3)
      t += 3
      u.nodes.push({ id: `${u.id}-talk`, kind: 'talk', title: '会话', kcs: g, unit: u.id, track: 'talk' })
    }
    u.nodes.push({ id: `${u.id}-review`, kind: 'review', title: '单元复习', kcs: [], unit: u.id, track: u.track })
  }
  built = units
  return units
}

// ───── 做到哪了 ─────

const DONE_KEY = 'path-done'
export async function doneSet(): Promise<Set<string>> {
  return new Set(((await db.settings.get(DONE_KEY))?.value as string[] | undefined) ?? [])
}

export type PathState = { units: PathUnitView[]; done: Set<string>; current?: PathNode; introduced: Set<KC> }

export async function pathState(): Promise<PathState> {
  const units = await buildPath()
  const stored = await doneSet()
  const introduced = new Set((await db.cards.toCollection().primaryKeys()) as KC[])
  const nodes = units.flatMap((u) => u.nodes)
  const auto = (n: PathNode) => n.kcs.length > 0 && n.kcs.every((k) => introduced.has(k))
  // 每条线（拼读、偈颂）上最后一个已经学过的格；它前面的都算做完
  const frontier = new Map<string, number>()
  nodes.forEach((n, k) => {
    if (n.track !== 'talk' && n.kind !== 'write' && (stored.has(n.id) || auto(n))) frontier.set(n.track, k)
  })
  const done = new Set<string>()
  nodes.forEach((n, k) => {
    if (stored.has(n.id) || auto(n) || (n.track !== 'talk' && k < (frontier.get(n.track) ?? -1))) done.add(n.id)
  })
  return { units, done, current: nodes.find((n) => !done.has(n.id)), introduced }
}

export async function markNodeDone(id: string) {
  const s = await doneSet()
  s.add(id)
  await db.settings.put({ key: DONE_KEY, value: [...s] })
}

// ───── 每日目标（按课数） ─────

const GOAL_KEY = 'daily-goal'
export const GOALS = [1, 3, 5] as const
export const dailyGoal = () => Number(localStorage.getItem(GOAL_KEY)) || 3
export const setDailyGoal = (n: number) => localStorage.setItem(GOAL_KEY, String(n))

const DAY_KEY = 'path-day'
type Day = { date: string; n: number; right: number; total: number }
export async function todayCount(): Promise<Day> {
  const d = (await db.settings.get(DAY_KEY))?.value as Day | undefined
  return d?.date === dayKey() ? d : { date: dayKey(), n: 0, right: 0, total: 0 }
}
/** 做完一课：今天的课数加一，够了目标就签到 */
export async function lessonDone(accuracy: number, size: number): Promise<{ day: Day; reached: boolean }> {
  const d = await todayCount()
  const before = d.n
  d.n++
  d.right += Math.round(accuracy * size)
  d.total += size
  await db.settings.put({ key: DAY_KEY, value: d })
  const goal = dailyGoal()
  if (d.n >= goal) await markDailyDone(d.right, d.total)
  return { day: d, reached: before < goal && d.n >= goal }
}

// ───── 一课的题 ─────

/** 学到这个单元为止认识的东西（干扰项只用这些） */
function knownFor(state: PathState, node: PathNode) {
  const units = state.units
  const k = units.findIndex((u) => u.id === node.unit)
  return new Set<KC>([...state.introduced, ...units.slice(0, k + 1).flatMap((u) => u.nodes.flatMap((n) => n.kcs))])
}

const safe = <T,>(f: () => T | undefined): T | undefined => {
  try {
    return f()
  } catch {
    return undefined
  }
}
const some = <T,>(a: (T | undefined)[]) => a.filter((x): x is T => !!x)

/** 刚介绍完的那个不紧接着考 */
function spread(qs: Question[], last?: KC) {
  if (qs.length > 1 && last && qs[0].kc === last) qs.push(qs.shift()!)
  return qs
}

export async function buildLesson(node: PathNode, state: PathState): Promise<{ questions: Question[]; known: Set<KC> }> {
  await loadVerses().catch(() => {})
  const known = knownFor(state, node)
  const unit = state.units.find((u) => u.id === node.unit)!
  const q = (kc: KC, v: number) => safe(() => questionFor(kc, v, known))
  const out: Question[] = []
  switch (node.kind) {
    case 'learn': {
      for (const kc of node.kcs) out.push(introFor(kc), ...(isLetter(kc) ? [writeQuestion(kc.slice(2), true)] : []))
      out.push(...spread(some(shuffle(node.kcs).map((k) => q(k, 0))), node.kcs[node.kcs.length - 1]))
      const lettersBefore = [...known].filter((k) => isLetter(k) && !node.kcs.includes(k))
      const m = matchFor([...node.kcs.filter((k) => isLetter(k) || k.startsWith('D:')), ...shuffle(lettersBefore)].slice(0, 5))
      if (m && node.kcs.some((k) => isLetter(k) || k.startsWith('D:'))) out.push(m)
      out.push(...some(node.kcs.filter(isLetter).map((k) => soundPick(k, known))))
      out.push(...some(shuffle(node.kcs).map((k) => q(k, 1))))
      break
    }
    case 'cv': {
      out.push(...node.kcs.map((k) => introFor(k)))
      out.push(...spread(some(shuffle(node.kcs).map((k) => q(k, 0))), node.kcs[node.kcs.length - 1]))
      const m = matchFor(node.kcs)
      if (m) out.push(m)
      out.push(...some(shuffle(node.kcs).map((k) => soundPick(k, known) ?? q(k, 1))))
      break
    }
    case 'write': {
      const ls = node.kcs.map((k) => k.slice(2))
      out.push(...ls.map((l) => writeQuestion(l, true)))
      out.push(...shuffle(ls).map((l) => writeQuestion(l, false)))
      break
    }
    case 'talk': {
      for (const kc of node.kcs) {
        const intro = introFor(kc)
        out.push(intro, { kind: 'shadow', kc, text: intro.big, audio: intro.audio!, note: intro.note, label: '跟读 · 录下来对比' })
      }
      out.push(...some(shuffle(node.kcs).map((k) => q(k, 4))))
      out.push(...some(node.kcs.map((k) => safe(() => chatFor(k)))))
      out.push(...some(shuffle(node.kcs).map((k) => q(k, 2))))
      break
    }
    case 'words': {
      const line = unit.nodes.find((n) => n.kind === 'line')?.kcs[0]?.slice(2)
      const at = (k: KC) => {
        const key = unit.nodes.filter((n) => n.kind === 'line').map((n) => n.kcs[0].slice(2)).find((x) => wordsOfLine(x).includes(k)) ?? line
        const x = key ? lineByKey.get(key) : undefined
        return x ? { rid: x.r.id, l: x.l } : undefined
      }
      out.push(...node.kcs.map((k) => verseIntro(k, at(k))))
      out.push(...spread(some(shuffle(node.kcs).map((k) => safe(() => verseQuestion(k, 0)))), node.kcs[node.kcs.length - 1]))
      const m = matchFor(shuffle(node.kcs))
      if (m) out.push(m)
      out.push(...some(shuffle(node.kcs).map((k) => safe(() => verseQuestion(k, 2)))))
      out.push(...some(shuffle(node.kcs).map((k) => safe(() => verseQuestion(k, 1)))))
      break
    }
    case 'line': {
      const kc = node.kcs[0]
      const key = kc.slice(2)
      out.push(verseIntro(kc))
      out.push(...some([safe(() => lineOrder(key, 'listen')), safe(() => verseQuestion(kc, 0)), safe(() => lineFill(key)), safe(() => lineOrder(key, 'zh')), safe(() => verseQuestion(kc, 1))]))
      // 这句的词再混着考两个
      out.push(...some(shuffle(wordsOfLine(key)).slice(0, 2).map((k) => safe(() => verseQuestion(k, 2)))))
      break
    }
    case 'recite': {
      const lines = unit.nodes.filter((n) => n.kind === 'line').map((n) => n.kcs[0])
      for (const level of [2, 3, 4] as const) out.push(...lines.map((kc) => ({ kind: 'recite' as const, kc, level, listen: level === 2 })))
      break
    }
    case 'review': {
      const kcs = unit.nodes.filter((n) => n.kind !== 'talk' && n.kind !== 'review').flatMap((n) => n.kcs)
      if (unit.track === 'spell') {
        const pick = shuffle(kcs).slice(0, 10)
        const m = matchFor(shuffle(kcs.filter((k) => isLetter(k) || k.startsWith('CV:'))))
        out.push(...some(pick.slice(0, 5).map((k) => (isLetter(k) || k.startsWith('CV:') ? soundPick(k, known) : undefined) ?? q(k, 1))))
        if (m) out.push(m)
        out.push(...some(pick.slice(5).map((k) => q(k, 2))))
        out.push(...shuffle(kcs.filter(isLetter)).slice(0, 2).map((k) => writeQuestion(k.slice(2), false)))
      } else {
        const ws = kcs.filter((k) => k.startsWith('G:'))
        const lines = kcs.filter((k) => k.startsWith('J:'))
        const m = matchFor(shuffle(ws))
        if (m) out.push(m)
        out.push(...some(shuffle(ws).slice(0, 4).map((k) => safe(() => verseQuestion(k)))))
        out.push(...some(lines.map((k) => safe(() => lineFill(k.slice(2))))))
        out.push(...lines.map((kc) => ({ kind: 'recite' as const, kc, level: 4 as const })))
      }
      break
    }
  }
  return { questions: out, known }
}

// ───── 复习（到期的，自动判分） ─────

const endOfToday = () => new Date(new Date().setHours(23, 59, 59, 999)).getTime()
const retired = (k: KC) => k.startsWith('F:') || k.startsWith('B:') || k.startsWith('X:')

export async function dueCount() {
  await loadVerses().catch(() => {})
  const rows = await db.cards.where('due').belowOrEqual(endOfToday()).toArray()
  return rows.filter((r) => !retired(r.kc) && (!/^[GJ]:/.test(r.kc) || inCourse(r.kc))).length
}

/** 到期复习一课：最多 15 个，最早到期的先来。字母每隔几次凭记忆写一次，偈颂句用背诵 */
export async function buildReview(cap = 15): Promise<Question[]> {
  await loadVerses().catch(() => {})
  const rows = (await db.cards.where('due').belowOrEqual(endOfToday()).toArray())
    .filter((r) => !retired(r.kc) && (!/^[GJ]:/.test(r.kc) || inCourse(r.kc)))
    .sort((a, b) => a.due - b.due)
    .slice(0, cap)
  const out: Question[] = []
  let writes = 0
  for (const r of rows) {
    const kc = r.kc
    const reps = reviveCard(r.card).reps
    let x: Question | undefined
    if (isLetter(kc) && reps % 3 === 2 && writes < 3) {
      writes++
      x = writeQuestion(kc.slice(2), false)
    } else if ((isLetter(kc) || kc.startsWith('CV:')) && reps % 2) x = soundPick(kc)
    else if (kc.startsWith('J:')) x = reps % 2 ? safe(() => lineFill(kc.slice(2))) ?? { kind: 'recite', kc, level: 3 } : { kind: 'recite', kc, level: reps > 4 ? 4 : 3 }
    else if (kc.startsWith('G:')) x = safe(() => verseQuestion(kc))
    else if (kc.startsWith('A:') && reps % 3 === 1) x = safe(() => chatFor(kc))
    x ??= safe(() => questionFor(kc, reps))
    if (x) out.push(x)
  }
  return shuffle(out)
}
