/**
 * 离线使用：App 本身（界面、字母和拼读的录音、颂词库）由 Service Worker 预先缓存。
 * 会话教材的录音、课文图片和偈颂词的发音一共约 100 MB，不预先缓存，
 * 而是在后台照 offline-files.json（构建时生成，见 vite.config.ts）一个个下载。
 * 下载走 Service Worker，它按 runtimeCaching 的规则存进 amdo、verse-audio 两个缓存，之后断网也能放。
 */

type Item = [path: string, bytes: number]
export type OfflineState = {
  /** 还没查过 */
  known: boolean
  total: number
  done: number
  totalBytes: number
  doneBytes: number
  running: boolean
  /** 上次下载为什么停了 */
  error?: string
}

const CACHES = ['amdo', 'verse-audio']
const PARALLEL = 4

let state: OfflineState = { known: false, total: 0, done: 0, totalBytes: 0, doneBytes: 0, running: false }
const listeners = new Set<(s: OfflineState) => void>()
const set = (s: Partial<OfflineState>) => {
  state = { ...state, ...s }
  listeners.forEach((f) => f(state))
}
export const offlineState = () => state
export function onOffline(f: (s: OfflineState) => void) {
  listeners.add(f)
  return () => void listeners.delete(f)
}

let items: Item[] | null = null
async function list() {
  if (!items) {
    const r = await fetch('./offline-files.json', { cache: 'no-cache' })
    if (!r.ok) throw new Error('offline-files.json ' + r.status)
    items = (await r.json()) as Item[]
  }
  return items
}

const pathOf = (p: string) => new URL('./' + p, location.href).pathname

/** 已经存好的文件（按网址路径） */
async function cached() {
  const have = new Set<string>()
  if (!('caches' in window)) return have
  for (const name of CACHES) {
    if (!(await caches.has(name))) continue
    for (const req of await (await caches.open(name)).keys()) have.add(new URL(req.url).pathname)
  }
  return have
}

async function missing() {
  const all = await list()
  const have = await cached()
  const todo = all.filter(([p]) => !have.has(pathOf(p)))
  const sum = (xs: Item[]) => xs.reduce((a, [, b]) => a + b, 0)
  set({ known: true, total: all.length, done: all.length - todo.length, totalBytes: sum(all), doneBytes: sum(all) - sum(todo) })
  return todo
}

/** 查一下下载了多少（设置页打开时用）；断网查不到清单就不更新 */
export async function checkOffline() {
  try {
    await missing()
  } catch {
    /* 断网时拿不到清单 */
  }
}

/** Service Worker 接管页面之后，下载才会被存起来 */
function swReady() {
  const sw = navigator.serviceWorker
  if (!sw) return Promise.resolve(false)
  if (sw.controller) return Promise.resolve(true)
  return new Promise<boolean>((res) => {
    sw.addEventListener('controllerchange', () => res(true), { once: true })
    setTimeout(() => res(!!sw.controller), 30_000)
  })
}

let stopFlag = false
/** 把还没存的都下载下来；已经在下载就不重复开始 */
export async function downloadAll() {
  if (state.running) return
  stopFlag = false
  set({ running: true, error: undefined })
  try {
    if (!(await swReady())) throw new Error('这个浏览器不支持离线缓存')
    const todo = await missing()
    let i = 0
    let failed = 0
    const worker = async () => {
      while (!stopFlag && i < todo.length) {
        const [p, bytes] = todo[i++]
        try {
          const r = await fetch('./' + p)
          if (!r.ok) throw new Error(String(r.status))
          await r.arrayBuffer()
          set({ done: state.done + 1, doneBytes: state.doneBytes + bytes })
        } catch {
          // 断网了就停下，下次再接着下
          if (!navigator.onLine) stopFlag = true
          failed++
        }
      }
    }
    await Promise.all(Array.from({ length: PARALLEL }, worker))
    if (failed) set({ error: navigator.onLine ? `${failed} 个文件没下载成功，可以再点一次` : '断网了，联网后会接着下载' })
  } catch (e) {
    set({ error: (e as Error).message.includes('offline-files') || !navigator.onLine ? '现在没联网，联网后再下载' : (e as Error).message })
  } finally {
    set({ running: false })
  }
}

export function pauseDownload() {
  stopFlag = true
}

/**
 * 打开 App 时在后台自动下载。用手机流量或开了省流量时不自动下（在设置里手动点）。
 * 等几秒再开始，免得和刚打开时要用的东西抢网速。
 */
export function autoDownload() {
  if (import.meta.env.DEV) return
  const c = (navigator as Navigator & { connection?: { saveData?: boolean; type?: string } }).connection
  if (c?.saveData || c?.type === 'cellular') return
  setTimeout(() => {
    if (navigator.onLine) void downloadAll()
  }, 5000)
  // 断网后又联网了，接着下
  window.addEventListener('online', () => setTimeout(() => void downloadAll(), 3000))
}
