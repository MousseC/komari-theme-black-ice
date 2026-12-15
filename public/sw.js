/* BlackIce 主题静态资源缓存（Service Worker）
 *
 * Komari 返回静态文件时不带任何缓存头，浏览器每次访问都会重新下载脚本、样式和背景图。
 * 这里只接管两类请求，其余（接口、WebSocket、后台页面、首页 HTML 等）一律不碰：
 *   1. /assets/ 下带内容哈希的 js / css：内容变了文件名就变，缓存优先，永久有效
 *   2. /images/ 下的主题背景图：先用缓存立即显示，同时后台向服务器取最新版本更新缓存
 * 页面只在安全上下文（HTTPS 或 localhost）下注册本文件，见 src/utils/serviceWorker.ts。
 *
 * 主题被卸载或换成其他主题后：/sw.js 不再是本文件（Komari 会返回首页 HTML），
 * 页面导航时每小时最多自检一次，发现不是本主题即注销自己并清空缓存。
 */
const MARKER = 'blackice-theme-sw'
const ASSET_CACHE = 'blackice-assets-v1'
const IMAGE_CACHE = 'blackice-images-v1'
const KNOWN_CACHES = [ASSET_CACHE, IMAGE_CACHE]
const MAX_ASSET_ENTRIES = 80
const SELF_CHECK_INTERVAL_MS = 60 * 60 * 1000

const HASHED_ASSET = /^\/assets\/[^/]+-[\w-]{8}\.(?:js|css)$/
const THEME_IMAGE = /^\/images\/blackIce(?:Dark)?\.(?:webp|svg)$/

let lastSelfCheck = 0
let retired = false // 已判定主题被换掉：不再拦截、不再写缓存

globalThis.addEventListener('install', () => {
  globalThis.skipWaiting()
})

globalThis.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys()
    await Promise.all(names.filter(n => n.startsWith('blackice-') && !KNOWN_CACHES.includes(n)).map(n => caches.delete(n)))
    await globalThis.clients.claim()
  })())
})

// Komari 对不存在的路径返回首页 HTML（状态 200），只缓存类型对得上的响应
function isExpectedType(response, pathname) {
  const type = (response.headers.get('content-type') || '').toLowerCase()
  if (pathname.endsWith('.js'))
    return type.includes('javascript')
  if (pathname.endsWith('.css'))
    return type.includes('css')
  if (pathname.endsWith('.webp'))
    return type.includes('image/webp')
  if (pathname.endsWith('.svg'))
    return type.includes('svg')
  return false
}

function cacheable(response, pathname) {
  return !retired && response && response.ok && response.type === 'basic' && isExpectedType(response, pathname)
}

async function trimAssetCache(cache) {
  const keys = await cache.keys()
  const extra = keys.length - MAX_ASSET_ENTRIES
  for (let i = 0; i < extra; i++) await cache.delete(keys[i])
}

async function cacheFirst(request, pathname) {
  const cache = await caches.open(ASSET_CACHE)
  const hit = await cache.match(request)
  if (hit)
    return hit
  const response = await fetch(request)
  if (cacheable(response, pathname)) {
    await cache.put(request, response.clone())
    trimAssetCache(cache)
  }
  return response
}

async function staleWhileRevalidate(event, pathname) {
  const cache = await caches.open(IMAGE_CACHE)
  const hit = await cache.match(event.request)
  const refresh = fetch(event.request).then(async (response) => {
    if (cacheable(response, pathname))
      await cache.put(event.request, response.clone())
    return response
  })
  if (hit) {
    event.waitUntil(refresh.catch(() => {}))
    return hit
  }
  return refresh
}

async function selfCheck() {
  const now = Date.now()
  if (now - lastSelfCheck < SELF_CHECK_INTERVAL_MS)
    return
  lastSelfCheck = now
  try {
    const response = await fetch('/sw.js', { cache: 'no-store' })
    if (!response.ok)
      return // 网络或服务端异常时不做判断，下次再查
    const text = await response.text()
    if (text.includes(MARKER))
      return
    retired = true
    await globalThis.registration.unregister() // 当前页面离开后生效，下次访问不再受控
    const names = await caches.keys()
    await Promise.all(names.filter(n => n.startsWith('blackice-')).map(n => caches.delete(n)))
  }
  catch {
    // 离线等情况，下次再查
  }
}

globalThis.addEventListener('fetch', (event) => {
  const request = event.request
  if (retired || request.method !== 'GET')
    return
  const url = new URL(request.url)
  if (url.origin !== globalThis.location.origin)
    return

  if (request.mode === 'navigate') {
    event.waitUntil(selfCheck()) // 不拦截页面本身，只顺带自检
    return
  }
  if (HASHED_ASSET.test(url.pathname)) {
    event.respondWith(cacheFirst(request, url.pathname))
    return
  }
  if (THEME_IMAGE.test(url.pathname))
    event.respondWith(staleWhileRevalidate(event, url.pathname))
})
