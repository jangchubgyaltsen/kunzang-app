/**
 * 照多邻国加的几种题（全部自动判分）：
 *   配对（字母 ↔ 录音、偈颂词 ↔ 意思、口语词 ↔ 意思）
 *   看字选声音（选项是录音）
 *   偈颂排句（听整句或看汉义，用词块排出藏文）、填空
 *   补全对话（会话教材的上一句 → 选下一句）
 */
import { CV_PRON, PRON } from './pron.ts'
import { cvItem, letterItem, optionsFor } from './alphabet.ts'
import { shuffle, type KC, type Scored } from './course.ts'
import { amdoSets, amdoWordById, sentenceById } from './amdo.ts'
import { courseWords, learnable, lineAudio, lineByKey, wordAudio, wordByT } from './verses.ts'

/** 配对题：3–5 对。答对不进复习记录，只是练手；凑不够 3 对就不出 */
export function matchFor(kcs: KC[], ask?: string): Scored | undefined {
  const pairs: { left: string; right: string; audio?: string; rightAudio?: string }[] = []
  const used = new Set<string>()
  for (const kc of kcs) {
    const [t, v] = [kc.slice(0, kc.indexOf(':')), kc.slice(kc.indexOf(':') + 1)]
    let p: (typeof pairs)[number] | undefined
    if (t === 'L' && PRON[v]) p = { left: v, right: v, rightAudio: letterItem(v).audio }
    else if (t === 'CV' && CV_PRON[v]) p = { left: v, right: v, rightAudio: cvItem(v).audio }
    else if (t === 'G') {
      const w = wordByT.get(v)
      if (w?.g) p = { left: v, right: w.g, audio: wordAudio(w.a) }
    } else if (t === 'D') {
      const w = amdoWordById.get(v)
      if (w) p = { left: w.tib, right: w.zh, audio: w.audio }
    }
    // 右边一样的（两个词意思相同）分不出来，只留一个
    if (p && !used.has(p.right) && !used.has('L' + p.left)) {
      used.add(p.right)
      used.add('L' + p.left)
      pairs.push(p)
    }
    if (pairs.length >= 5) break
  }
  if (pairs.length < 3) return undefined
  const sound = pairs.every((p) => p.rightAudio)
  return {
    kind: 'match', kc: kcs[0], ask: ask ?? (sound ? '把字和录音配起来（点右边先听）' : '把词和意思配起来'),
    pairs, answer: '', explain: '',
  }
}

/** 看字选声音：选项是几段录音，点一下先听再选。字母、字母元音组合用 */
export function soundPick(kc: KC, known?: Set<string>): Scored | undefined {
  const it = kc.startsWith('L:') ? letterItem(kc.slice(2)) : kc.startsWith('CV:') ? cvItem(kc.slice(3)) : undefined
  if (!it) return undefined
  const opts = optionsFor(it, 'hear', known)
  if (opts.length < 2) return undefined
  return {
    kind: 'glyph2wylie', kc, ask: '这个怎么读？点选项先听，再选', prompt: it.tib, answer: it.tib,
    options: opts.map((x) => x.tib), optAudio: Object.fromEntries(opts.map((x) => [x.tib, x.audio])),
    audio: it.audio, explain: `${it.tib} 读 ${it.pron}${it.hanzi ? '（' + it.hanzi + '）' : ''}`,
  }
}

/** 同一部仪轨里的词（当干扰项），不够再从学习线上首音节相同的词里补 */
function wordPool(rid: string, not: string[]) {
  const x = [...lineByKey.values()].filter((y) => y.r.id === rid).flatMap((y) => y.l.w.filter(learnable).map((w) => w.t))
  return [...new Set(x)].filter((t) => !not.includes(t) && courseWords.has(t))
}

/**
 * 偈颂排句。mode listen：听整句（逐词连着放），按顺序点出词；zh：看汉义，用藏文词块拼出这句。
 * 多给 1–2 个同一部仪轨里的词当干扰项。
 */
export function lineOrder(key: string, mode: 'listen' | 'zh'): Scored | undefined {
  const x = lineByKey.get(key)
  if (!x) return undefined
  const ws = x.l.w.map((w) => w.t)
  if (ws.length < 2) return undefined
  const seq = lineAudio(x.l)
  if (mode === 'listen' && !seq.length) return undefined
  if (mode === 'zh' && !x.l.zh) return undefined
  const extra = shuffle(wordPool(x.r.id, ws)).slice(0, ws.length > 6 ? 1 : 2)
  return {
    kind: 'order', kc: 'J:' + key,
    ask: mode === 'listen' ? '听整句，按顺序点出词' : '看意思，用藏文词拼出这一句',
    prompt: mode === 'zh' ? x.l.zh : undefined,
    audio: seq[0] ?? '', seq: mode === 'listen' ? seq : undefined,
    pieces: shuffle([...ws, ...extra]), need: ws.length, answer: ws.join('་'),
    explain: `${x.l.bo}\n${x.l.ph}${x.l.zh ? '\n' + x.l.zh : ''}`,
  }
}

/** 偈颂填空：挖掉一个有意思的词，从同一部仪轨里挑长得像的词当干扰项 */
export function lineFill(key: string): Scored | undefined {
  const x = lineByKey.get(key)
  if (!x) return undefined
  const ws = x.l.w
  const cands = ws.map((w, i) => ({ w, i })).filter(({ w }) => learnable(w) && w.t.length > 2 && ws.filter((v) => v.t === w.t).length === 1)
  if (!cands.length) return undefined
  const { w, i } = cands[Math.floor(Math.random() * cands.length)]
  const pool = wordPool(x.r.id, ws.map((v) => v.t))
  const first = w.t.split('་')[0]
  const near = pool.filter((t) => t.split('་')[0] === first || t.split('་').length === w.t.split('་').length)
  const others = [...new Set([...shuffle(near), ...shuffle(pool)])].slice(0, 2)
  if (others.length < 1) return undefined
  return {
    kind: 'fill', kc: 'G:' + w.t, before: ws.slice(0, i).map((v) => v.t), after: ws.slice(i + 1).map((v) => v.t), zh: x.l.zh,
    options: shuffle([w.t, ...others]), answer: w.t, audio: wordAudio(wordByT.get(w.t)?.a), seq: lineAudio(x.l),
    explain: `${w.t}（${wordByT.get(w.t)?.p ?? ''}）：${w.g}`,
  }
}

/** 会话句在教材里的上一句（同一组里），补全对话用 */
function previous(id: string) {
  for (const s of amdoSets) {
    const k = s.ids.indexOf(id)
    if (k > 0) return { prev: sentenceById.get(s.ids[k - 1])!, set: s.ids }
    if (k === 0) return { prev: undefined, set: s.ids }
  }
  return { prev: undefined, set: [] as string[] }
}

/** 补全对话：对方说上一句（放录音），选怎么接。干扰项用同一组里别的句子 */
export function chatFor(kc: KC): Scored | undefined {
  const id = kc.slice(2)
  const me = sentenceById.get(id)
  const { prev, set } = previous(id)
  if (!me || !prev) return undefined
  const pool = set.filter((x) => x !== id && x !== prev.id).map((x) => sentenceById.get(x)!).filter((s) => s.tib !== me.tib)
  const others = shuffle(pool).slice(0, 2)
  if (others.length < 1) return undefined
  const opts = shuffle([me, ...others])
  return {
    kind: 'chat', kc, other: { tib: prev.tib, zh: prev.zh, audio: prev.audio },
    options: opts.map((s) => s.tib), answer: me.tib, audio: me.audio,
    optAudio: Object.fromEntries(opts.map((s) => [s.tib, s.audio])),
    explain: `${me.tib}\n${me.zh}`,
  }
}
