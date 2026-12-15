/**
 * 用户反馈：App 里的反馈按钮把一句话发到负责人的 Google 表单（免登录）。
 * 两个字段：反馈内容、附带信息（名字、页面、正在看的内容、版本、设备）。
 * 没网或发送失败时先存在本机队列，联网（online 事件）和下次打开时自动补发。
 */

// 表单「藏文学习 App 反馈」。字段编号来自表单的预填链接
const FORM_ID = '1FAIpQLScBACLsUP5z_W_PaVsDK4OK0KdPIEndi3i9SJFXSN6AwkpAdQ'
const ENTRY_TEXT = '319823495'
const ENTRY_INFO = '1199262923'

const QUEUE_KEY = 'feedback-queue'
const NAME_KEY = 'feedback-name'

type Item = { text: string; info: string }

/** 正在看的东西：页面由 App 设，具体内容（题目、仪轨）由各页设 */
const ctx = { page: '', item: '' }
export const setFeedbackPage = (page: string) => {
  ctx.page = page
  ctx.item = ''
}
export const setFeedbackItem = (item: string) => {
  ctx.item = item
}

export const feedbackName = () => localStorage.getItem(NAME_KEY) ?? ''
export const setFeedbackName = (n: string) => localStorage.setItem(NAME_KEY, n.trim())

function info() {
  const ua = navigator.userAgent
  const device = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : 'other'
  const standalone = matchMedia('(display-mode: standalone)').matches ? ' 主屏幕' : ''
  return [
    `名字：${feedbackName() || '（未填）'}`,
    `页面：${ctx.page || '（未知）'}`,
    ctx.item && `内容：${ctx.item}`,
    `版本：${__BUILD__}`,
    `设备：${device}${standalone} ${innerWidth}×${innerHeight}`,
    `UA：${ua}`,
  ]
    .filter(Boolean)
    .join('\n')
}

const readQueue = (): Item[] => {
  try {
    return JSON.parse(localStorage.getItem(QUEUE_KEY) ?? '[]') as Item[]
  } catch {
    return []
  }
}
const writeQueue = (q: Item[]) => (q.length ? localStorage.setItem(QUEUE_KEY, JSON.stringify(q)) : localStorage.removeItem(QUEUE_KEY))

async function post(it: Item) {
  if (!FORM_ID) throw new Error('feedback form not configured')
  const body = new URLSearchParams()
  body.append(`entry.${ENTRY_TEXT}`, it.text)
  body.append(`entry.${ENTRY_INFO}`, it.info)
  // no-cors：看不到回应，只要请求发出去了就算成功；断网时 fetch 会抛错
  await fetch(`https://docs.google.com/forms/d/e/${FORM_ID}/formResponse`, { method: 'POST', mode: 'no-cors', body })
}

let flushing = false
/** 把队列里没发出去的补发 */
export async function flushFeedback() {
  if (flushing || !navigator.onLine) return
  flushing = true
  try {
    let q = readQueue()
    while (q.length) {
      await post(q[0])
      q = readQueue().slice(1)
      writeQueue(q)
    }
  } catch {
    /* 下次再发 */
  } finally {
    flushing = false
  }
}

/** 记下一条反馈并尝试发送。返回 true 表示已发出，false 表示先存着、联网后再发 */
export async function sendFeedback(text: string): Promise<boolean> {
  writeQueue([...readQueue(), { text: text.trim(), info: info() }])
  await flushFeedback()
  return readQueue().length === 0
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => void flushFeedback())
  void flushFeedback()
}
