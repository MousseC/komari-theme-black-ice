/**
 * 注册主题的静态资源缓存（public/sw.js）。
 * 只在生产构建、且处于安全上下文（HTTPS 或 localhost）时注册：浏览器规定 Service Worker 只能在安全上下文中使用；
 * 用 http://IP:端口 访问的部署会直接跳过，行为与之前相同（无缓存）。
 */
export function registerThemeServiceWorker(): void {
  if (!import.meta.env.PROD || !window.isSecureContext || !('serviceWorker' in navigator))
    return
  const register = () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch((err) => {
      console.warn('[sw] register failed', err)
    })
  }
  // 等首屏资源加载完再注册，不与首屏抢带宽
  if (document.readyState === 'complete')
    register()
  else
    window.addEventListener('load', register, { once: true })
}
