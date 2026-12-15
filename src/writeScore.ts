/**
 * 写字自动判分（描红和默写共用）。
 *
 * 写的位置、大小不重要，只看样子：把笔迹和标准字各自按外框缩放、居中到同一个 64×64 的格子里，
 * 再允许一点偏差（每个点周围 2 格以内算对上）：
 *   覆盖：标准字的笔画有多少被你的笔迹碰到
 *   准确：你的笔迹有多少落在标准字附近（乱画、多画一大笔会降下来）
 * 门槛故意放得宽：写得歪一点、大一点小一点、偏到一边、粗细不同、笔画稍长稍短都算过；
 * 一条横线、乱涂一团过不了。形近字（ཀ 写成 ཁ）分不太出来，会算“差不多”而不是“写对了”。
 * 门槛是拿 8 个字母试出来的：照字形写的覆盖、准确都在 0.95 上下，横线覆盖不到 0.4，乱涂准确不到 0.5。
 */
const N = 64
const R = 2

export type WriteScore = { cover: number; precise: number; pass: boolean; good: boolean }

/** 一张画布上不透明的点，缩放进 N×N 的格子（保持长宽比，居中） */
function normalize(src: CanvasImageSource & { width: number; height: number }, alphaMin = 40): Uint8Array | null {
  const w = src.width, h = src.height
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d', { willReadFrequently: true })!
  g.drawImage(src, 0, 0)
  const d = g.getImageData(0, 0, w, h).data
  let x0 = w, y0 = h, x1 = -1, y1 = -1
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (d[(y * w + x) * 4 + 3] > alphaMin) {
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
      }
  if (x1 < 0) return null
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1
  const s = (N - 4) / Math.max(bw, bh)
  const ox = (N - bw * s) / 2, oy = (N - bh * s) / 2
  const out = new Uint8Array(N * N)
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++)
      if (d[(y * w + x) * 4 + 3] > alphaMin) {
        const gx = Math.min(N - 1, Math.floor(ox + (x - x0) * s)), gy = Math.min(N - 1, Math.floor(oy + (y - y0) * s))
        out[gy * N + gx] = 1
      }
  return out
}

/** 每个点往外扩 R 格 */
function dilate(a: Uint8Array): Uint8Array {
  const out = new Uint8Array(N * N)
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      if (!a[y * N + x]) continue
      for (let dy = -R; dy <= R; dy++)
        for (let dx = -R; dx <= R; dx++) {
          if (dx * dx + dy * dy > R * R) continue
          const xx = x + dx, yy = y + dy
          if (xx >= 0 && yy >= 0 && xx < N && yy < N) out[yy * N + xx] = 1
        }
    }
  return out
}

/** 把标准字画在一张和笔迹同样大小的画布上（只用来取形状） */
export function glyphCanvas(glyph: string, w: number, h: number, font: string) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d')!
  g.font = font
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillStyle = '#000'
  g.fillText(glyph, w / 2, h / 2)
  return c
}

/** ghost：照着描（标准字垫在下面）时门槛高一点；凭记忆写的放得更宽 */
export function scoreWriting(ink: HTMLCanvasElement, glyph: HTMLCanvasElement, ghost: boolean): WriteScore {
  const a = normalize(ink), b = normalize(glyph)
  if (!a || !b) return { cover: 0, precise: 0, pass: false, good: false }
  const da = dilate(a), db = dilate(b)
  let nb = 0, hitB = 0, na = 0, hitA = 0
  for (let k = 0; k < N * N; k++) {
    if (b[k]) {
      nb++
      if (da[k]) hitB++
    }
    if (a[k]) {
      na++
      if (db[k]) hitA++
    }
  }
  const cover = hitB / Math.max(1, nb), precise = hitA / Math.max(1, na)
  const [c, p, g] = ghost ? [0.65, 0.55, 0.75] : [0.6, 0.5, 0.7]
  return { cover, precise, pass: cover >= c && precise >= p, good: cover >= c && precise >= p && cover * precise >= g }
}
