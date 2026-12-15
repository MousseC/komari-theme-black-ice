import { shallowReactive } from 'vue'

/**
 * 背景图加载器：Background.vue（决定何时淡入新背景）与 useThemeTransition（决定何时把日夜过渡恢复到正常速度）
 * 共用同一个加载结果，保证两边在同一时刻得知「图片就绪」，也不会重复下载。
 *
 * Komari 返回图片时不带缓存头，已加载的 Image 对象保留在表里，后续 <img> 使用同一地址时命中内存缓存。
 * 加载失败也按「就绪」处理（resolve false），不阻塞切换。
 *
 * SVG 矢量背景：Komari 对 .svg 不做 gzip，对 .js 会。所以 SVG 以 ?raw 打进按需加载的独立 JS 模块
 * （约 70KB → 传输约 18KB），加载后转成 blob 地址显示。逻辑地址仍是 /images/blackIce*.svg，
 * 仅作为加载表的键；实际显示地址由 backgroundDisplayUrl() 给出。
 */
interface Entry {
  img: HTMLImageElement
  ready: boolean
  promise: Promise<boolean>
}

const entries = new Map<string, Entry>()

const INLINE_SVG: Record<string, () => Promise<{ default: string }>> = {
  '/images/blackIce.svg': () => import('@/assets/backgrounds/blackIce.svg?raw'),
  '/images/blackIceDark.svg': () => import('@/assets/backgrounds/blackIceDark.svg?raw'),
}

// 逻辑地址 → 实际显示地址（SVG 为 blob 地址）；响应式，<img> 在地址就绪后才渲染
const displayUrls = shallowReactive(new Map<string, string>())

/** 背景实际显示地址；SVG 模块尚未就绪时返回空字符串 */
export function backgroundDisplayUrl(src: string): string {
  if (!INLINE_SVG[src])
    return src
  return displayUrls.get(src) ?? ''
}

async function resolveDisplayUrl(src: string): Promise<string> {
  const load = INLINE_SVG[src]
  if (!load)
    return src
  let url = displayUrls.get(src)
  if (url)
    return url
  try {
    const mod = await load()
    url = URL.createObjectURL(new Blob([mod.default], { type: 'image/svg+xml' }))
  }
  catch {
    url = src // 模块加载失败时退回静态文件（dist/images 下仍保留一份）
  }
  displayUrls.set(src, url)
  return url
}

export function isBackgroundImageReady(src: string): boolean {
  return entries.get(src)?.ready === true
}

export function loadBackgroundImage(src: string): Promise<boolean> {
  const existing = entries.get(src)
  if (existing)
    return existing.promise

  const img = new Image()
  img.decoding = 'async'
  const entry = { img, ready: false } as Entry
  entry.promise = new Promise<boolean>((resolve) => {
    img.onload = () => {
      // 预先解码，淡入时不卡顿；decode 失败不影响使用
      img.decode().catch(() => {}).then(() => {
        entry.ready = true
        resolve(true)
      })
    }
    img.onerror = () => {
      entry.ready = true
      resolve(false)
      // 失败的不缓存，下次切换重新尝试
      entries.delete(src)
    }
  })
  entries.set(src, entry)
  resolveDisplayUrl(src).then((url) => {
    img.src = url
  })
  return entry.promise
}
