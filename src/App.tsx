import { useEffect, useState } from 'react'
import { audioStatus, play } from './audio.ts'
import { Icon } from './icons.tsx'
import ProgressView from './Progress.tsx'
import { db, exportData, importData, resetProgress } from './db.ts'
import { migrate } from './migrate.ts'
import Lesson from './Lesson.tsx'
import Review from './Review.tsx'
import Today from './Today.tsx'
import { PathRun, type Run } from './Path.tsx'
import { GOALS, dailyGoal, setDailyGoal } from './path.ts'
import { AlphabetView, Drill } from './Alphabet.tsx'
import { letterAudio } from './course.ts'
import { type Session } from './session.ts'
import AmdoView, { type Part as AmdoPart } from './Amdo.tsx'
import { retention, RETENTION_LEVELS, setRetention, setWylie, wylieOn } from './prefs.ts'
import PronGuide from './PronGuide.tsx'
import RitualView from './Rituals.tsx'
import Feedback from './Feedback.tsx'
import { feedbackName, setFeedbackName, setFeedbackPage } from './feedback.ts'
import { checkOffline, downloadAll, offlineState, onOffline, pauseDownload } from './offline.ts'

/**
 * 界面最多三层：
 * 第一层是底部三个页签：今天（练习 + 学习进度）、仪轨（偈颂逐句逐词）、资料。
 * 第二层是从页签点进去的一页（详细进度、设置、资料里的一项、目录），顶上有返回。
 * 第三层是在第二层里打开的东西（一课课文、一次练习、流利度测验）。
 */
type Tab = 'today' | 'reader' | 'library'
type Page = 'progress' | 'settings' | 'alphabet' | 'pron' | AmdoPart
const TABS: [Tab, string, Parameters<typeof Icon>[0]['name']][] = [
  ['today', '今天', 'today'],
  ['reader', '仪轨', 'book'],
  ['library', '资料', 'library'],
]
const PAGE_TITLE: Record<Page, string> = {
  progress: '详细进度',
  settings: '设置',
  alphabet: '字母表',
  pron: '注音怎么读',
  talk: '安多会话 300 句',
  words: '单词',
  spell: '拼读表',
  lessons: '课文',
}
/** 资料页：一张清单，每项点进去是第二层 */
const SHELF: [Page, string, string][] = [
  ['alphabet', '字母表', '30 个字母、元音、形近字、字母元音组合表'],
  ['talk', '安多会话 300 句', '按组听真人录音，可以单独练一组'],
  ['words', '单词', '教材单词表，按页翻看'],
  ['spell', '拼读表', '教材的拼读表，点格子听录音'],
  ['lessons', '课文', '第 11–36 课，课本页面点哪段播哪段'],
  ['pron', '注音怎么读', '安多拼音和普通话拼音不一样的几处'],
]

export default function App() {
  const [tab, setTab] = useState<Tab>('today')
  const [page, setPage] = useState<Page | null>(null)
  // 第一次打开：先看一屏欢迎页
  const [welcome, setWelcome] = useState(() => localStorage.getItem('welcomed') !== '1')
  const [session, setSession] = useState<Session | null>(null)
  // 字母页手动开的字卡。负数表示 150 张全部过一遍
  const [drill, setDrill] = useState(0)
  // 路径上正在做的一课（或到期复习）
  const [run, setRun] = useState<Run | null>(null)
  // 首页从练习回来时重新读一遍清单
  const [homeKey, setHomeKey] = useState(0)
  const busy = session !== null || drill !== 0 || run !== null

  // 仪轨页打开的是哪一部（null 是列表）
  const [ritualId, setRitualId] = useState<string | null>(null)
  useEffect(() => {
    db.settings.get('ritual-open').then((r) => r && setRitualId((r.value as string | null) ?? null))
  }, [])
  const openRitual = (id: string | null) => {
    setRitualId(id)
    db.settings.put({ key: 'ritual-open', value: id })
    window.scrollTo(0, 0)
  }

  const go = (t: Tab) => {
    setTab(t)
    setPage(null)
    window.scrollTo(0, 0)
  }
  const open = (p: Page) => {
    setPage(p)
    window.scrollTo(0, 0)
  }

  // 反馈附带“当前页面”
  const where = run ? ('review' in run ? '到期复习' : `一课：${run.node.id}`) : drill !== 0 ? '字母字卡' : session ? ('level' in session ? `关卡 ${session.level}` : `练习：${session.title ?? ''}`) : page ? PAGE_TITLE[page] : TABS.find((t) => t[0] === tab)![1]
  useEffect(() => setFeedbackPage(where), [where])

  if (welcome)
    return (
      <div className="app">
        <main>
          <Welcome
            onStart={() => {
              localStorage.setItem('welcomed', '1')
              setWelcome(false)
            }}
          />
        </main>
      </div>
    )

  const show = !busy
  return (
    <div className="app">
      <main>
        {session !== null &&
          ('level' in session ? (
            <Lesson level={session.level} onExit={() => setSession(null)} />
          ) : (
            <Lesson questions={session.questions} title={session.title} onFinish={session.onFinish} onExit={() => setSession(null)} />
          ))}
        {run && (
          <PathRun
            key={'review' in run ? 'review' : run.node.id}
            run={run}
            onExit={() => {
              setRun(null)
              setHomeKey((k) => k + 1)
              go('today')
            }}
            onNext={(node) => {
              setRun({ node })
              window.scrollTo(0, 0)
            }}
          />
        )}
        {drill !== 0 && <Drill key={drill} all={drill < 0} onExit={() => setDrill(0)} />}

        {show && page && (
          <header className="sub-head">
            <button className="back" onClick={() => setPage(null)} aria-label="返回">
              <Icon name="back" size={22} />
              <span>{tab === 'today' ? '今天' : '资料'}</span>
            </button>
            <h1>{PAGE_TITLE[page]}</h1>
          </header>
        )}
        {show && page === 'progress' && (
          <ProgressView
            onRead={(id) => {
              openRitual(id)
              go('reader')
            }}
          />
        )}
        {show && page === 'settings' && <SettingsView onStart={setSession} />}
        {show && page === 'alphabet' && <AlphabetView key={drill} onStart={(all) => setDrill(all ? -Date.now() : Date.now())} />}
        {show && page === 'pron' && <PronGuide open />}
        {show && (page === 'talk' || page === 'words' || page === 'spell' || page === 'lessons') && <AmdoView part={page} onStart={setSession} />}

        {show && !page && tab === 'today' && <Today key={homeKey} onOpen={(node) => setRun({ node })} onReview={() => setRun({ review: true })} onDetail={() => open('progress')} onSettings={() => open('settings')} />}
        {show && !page && tab === 'reader' && <RitualView ritualId={ritualId} onOpen={openRitual} />}
        {show && !page && tab === 'library' && <Library onOpen={open} />}
      </main>
      {show && (
        <nav className="tabs">
          {TABS.map(([k, label, icon]) => (
            <button key={k} className={tab === k ? 'on' : ''} aria-current={tab === k ? 'page' : undefined} onClick={() => go(k)}>
              <Icon name={icon} size={24} />
              <span>{label}</span>
            </button>
          ))}
        </nav>
      )}
      <Feedback />
    </div>
  )
}

/** 资料（第一层）：一张清单。具体内容都在第二层 */
function Library({ onOpen }: { onOpen: (p: Page) => void }) {
  return (
    <section className="library">
      <h1>资料</h1>
      <p className="small muted">每天的练习会按进度学到这些。这里用来单独翻看、多练。字母、元音和会话都是安多话真人录音。</p>
      <ul className="shelf">
        {SHELF.map(([k, name, note]) => (
          <li key={k}>
            <button onClick={() => onOpen(k)}>
              <span className="grow">
                <span className="shelf-name">{name}</span>
                <span className="small muted">{note}</span>
              </span>
              <Icon name="chevron" size={18} />
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

function WylieSetting() {
  const [on, setOn] = useState(wylieOn())
  return (
    <>
      <h2>Wylie 转写</h2>
      <p className="small muted">用拉丁字母逐个字母拼写藏文的方法（如 ཀློང་ཆེན 写成 klong chen），写的是字怎么拼，不是安多话怎么念。读音看藏文下面的类拼音注音就行（见“资料 · 注音怎么读”）。Wylie 默认不显示，也不出转写题；查词典、对照别的资料时可以打开。</p>
      <label className="small">
        <input
          type="checkbox"
          checked={on}
          onChange={(e) => {
            setWylie(e.target.checked)
            setOn(e.target.checked)
          }}
        />{' '}
        显示转写、出转写题
      </label>
    </>
  )
}

/** 第一次打开时的欢迎页：一句话说清这个 App 怎么用 */
function Welcome({ onStart }: { onStart: () => void }) {
  return (
    <section className="welcome">
      <div className="tib huge center">ཀུན་བཟང་</div>
      <h1 className="center">仪轨偈颂 · 藏文学习</h1>
      <p>从零开始学安多音的藏文拼读，然后一句一句学常念的仪轨偈颂：每句先把词一个个拆开学，再看整句的意思，最后背下来。每个单元还有一课安多会话。</p>
      <ul>
        <li>
          <b>沿着路一课一课往前走</b>：一课 3–5 分钟，每天做够目标（默认 3 课）就算签到。到期的内容点“复习”。
        </li>
        <li>
          <b>开着声音</b>：读音都靠听。字母、元音和会话是老师的真人录音。
        </li>
        <li>
          <b>答错没关系</b>：第一次答错给一句提示再选一次，还不对就给答案，这一课最后会再练一次。写字和背诵也自动判对错。
        </li>
        <li>
          <b>记录只存在这台设备上</b>：可以在设置里导出备份。
        </li>
      </ul>
      <button className="primary" onClick={onStart}>
        开始第一天
      </button>
    </section>
  )
}

// 没声音时用来排查：确认是不是新版本、点一下能不能出声、失败的原因
function SoundCheck() {
  const [res, setRes] = useState('')
  const test = () => {
    setRes('正在播放…')
    play(letterAudio('ཀ'), () => setRes(audioStatus()))
    setTimeout(() => setRes(audioStatus()), 1500)
  }
  return (
    <>
      <h2>声音</h2>
      <p className="small muted">版本 {__BUILD__}。听不到声音时，先确认侧面静音键没打开、音量不是 0，再点下面的按钮。</p>
      <button onClick={test}>声音测试：读 ཀ</button>
      {res && <p className="small">{res}</p>}
    </>
  )
}

/** 离线使用：录音和课文图片下载了多少，可以手动开始、暂停 */
function OfflineSetting() {
  const [s, setS] = useState(offlineState)
  useEffect(() => {
    void checkOffline()
    return onOffline(setS)
  }, [])
  const mb = (b: number) => Math.round(b / 1024 / 1024)
  const all = s.known && s.done >= s.total
  return (
    <>
      <h2>断网使用</h2>
      <p className="small muted">
        课程、仪轨原文和字母录音已经存在手机上。会话录音、课文图片和偈颂词的发音
        {s.known ? `一共 ${mb(s.totalBytes)} MB，` : '，'}
        联网时会在后台自动下载{s.known && (all ? '，已经全部下载好，断网也能用。' : `，已下载 ${mb(s.doneBytes)} MB（${s.done} / ${s.total} 个）。`)}
        用手机流量时不自动下载，可以点下面的按钮。
      </p>
      {s.known && !all && (
        <div className="offline-bar">
          <div style={{ width: `${(100 * s.doneBytes) / (s.totalBytes || 1)}%` }} />
        </div>
      )}
      {!all &&
        (s.running ? (
          <button onClick={pauseDownload}>暂停下载</button>
        ) : (
          <button onClick={() => void downloadAll()}>{s.done ? '继续下载' : '全部下载'}</button>
        ))}
      {s.error && <p className="small">{s.error}</p>}
    </>
  )
}

/** 名字：发反馈时附带，方便知道是谁说的 */
function NameSetting() {
  const [name, setName] = useState(feedbackName)
  return (
    <>
      <h2>你的名字</h2>
      <input value={name} placeholder="发反馈时附带" onChange={(e) => setName(e.target.value)} onBlur={() => setFeedbackName(name)} />
    </>
  )
}

/** 每日目标：一天做几课（做够就签到） */
function GoalSetting() {
  const [goal, setGoal] = useState(dailyGoal())
  const name: Record<number, string> = { 1: '轻松', 3: '正常', 5: '认真' }
  return (
    <>
      <h2>每日目标</h2>
      <p className="small muted">一课 3–5 分钟。做够这么多课就算签到。</p>
      <div className="ret-seg">
        {GOALS.map((g) => (
          <button
            key={g}
            className={goal === g ? 'on' : ''}
            onClick={() => {
              setDailyGoal(g)
              setGoal(g)
            }}
          >
            <b>{name[g]}</b>
            <span className="small muted">每天 {g} 课</span>
          </button>
        ))}
      </div>
    </>
  )
}

/** 记忆强度：FSRS 的目标记住率 */
function RetentionSetting() {
  const [ret, setRet] = useState(retention())
  return (
    <>
      <h2>记忆强度</h2>
      <p className="small muted">复习间隔按这个目标排：要求越高，每天复习越多，忘得越少。</p>
      <div className="ret-seg">
        {RETENTION_LEVELS.map(([r, name, desc]) => (
          <button
            key={r}
            className={ret === r ? 'on' : ''}
            onClick={() => {
              setRetention(r)
              setRet(r)
            }}
          >
            <b>{name}</b>
            <span className="small muted">{desc}</span>
          </button>
        ))}
      </div>
    </>
  )
}

/** 设置（第二层，首页右上角进来）：多复习一次、记忆强度、显示、数据、标记过的问题 */
function SettingsView({ onStart }: { onStart: (s: Session) => void }) {
  const [persisted, setPersisted] = useState<boolean | null>(null)
  const [msg, setMsg] = useState('')
  useEffect(() => {
    navigator.storage?.persisted?.().then(setPersisted)
  }, [])

  const doExport = async () => {
    const blob = new Blob([JSON.stringify(await exportData(), null, 1)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `kunzang-backup-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    setMsg('已导出备份文件。')
  }

  const doImport = async (file: File) => {
    try {
      await importData(JSON.parse(await file.text()))
      await migrate()
      setMsg('已恢复备份。')
    } catch (e) {
      setMsg('恢复失败：' + (e as Error).message)
    }
  }

  return (
    <section className="settings">
      <Review onStart={onStart} />
      <GoalSetting />
      <RetentionSetting />
      <WylieSetting />
      <SoundCheck />
      <OfflineSetting />
      <NameSetting />
      <h2>学习数据</h2>
      <p className="small muted">学习记录只保存在这台设备上。{persisted === false && '浏览器尚未允许长期保存，建议把 App 添加到主屏幕，并定期导出备份。'}</p>
      <div className="actions col">
        <button onClick={doExport}>导出学习数据</button>
        <label className="button">
          从备份恢复
          <input type="file" accept="application/json" hidden onChange={(e) => e.target.files?.[0] && doImport(e.target.files[0])} />
        </label>
      </div>
      {msg && <p>{msg}</p>}
      <h2>重新开始</h2>
      <p className="small muted">清空全部学习进度：卡片和复习记录、签到。标记的问题保留。建议先导出一份备份。</p>
      <button
        className="danger"
        onClick={async () => {
          if (!confirm('确定要清空全部学习进度吗？清空后无法撤销，除非从备份恢复。')) return
          await resetProgress()
          location.reload()
        }}
      >
        重置学习进度
      </button>
      <h2>关于内容</h2>
      <p className="small muted">
        仪轨偈颂：藏文、汉译和课诵本音译来自喇荣课诵（2024-05-02 版），逐词释义取自「藏汉课诵阅读器」的颂词库，是草稿、还在校对，仅供个人学习。偈颂词的读音：Meta MMS 安多藏语 TTS（mms-tts-adx）合成，按词挑选过。字母、元音和会话是《安多方言会话教材》的真人录音。
      </p>
    </section>
  )
}
