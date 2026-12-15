/**
 * 日夜切换的常规时长，读取 main.css 的 --theme-switch-duration，返回毫秒。
 * 注意：生产构建的 CSS 压缩会把 300ms 改写成 .3s，必须按单位换算，不能直接 parseFloat 当毫秒用。
 */
export function themeSwitchDurationMs(fallback = 300): number {
  const raw = getComputedStyle(document.documentElement).getPropertyValue('--theme-switch-duration').trim()
  const value = Number.parseFloat(raw)
  if (!Number.isFinite(value))
    return fallback
  if (raw.endsWith('ms'))
    return value
  if (raw.endsWith('s'))
    return value * 1000
  return value
}
