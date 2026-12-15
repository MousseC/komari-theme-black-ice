import Lenis from 'lenis'
import { watch } from 'vue'
import { useAppStore } from '@/stores/app'

/**
 * 平滑滚动（Lenis）：由主题设置 smoothScroll 开关控制。
 * 配置沿用管理员提供的调优参数：
 * - lerp 0.23：值越大越“跟手”，滚轮停转后滑行时间短，接近“说停就停”
 * - wheelMultiplier 1.0：滚轮步进乘数保持默认
 * - smoothTouch false：手机触控保持原生手感
 *
 * 内部独立滚动容器（弹窗、小卡片）不希望被接管，
 * 对应元素已加 data-lenis-prevent 属性放行。
 */

let lenis: Lenis | null = null
let rafId = 0

/** 获取当前 Lenis 实例（未启用时为 null），供返回顶部等场景改走平滑通道 */
export function getLenis(): Lenis | null {
  return lenis
}

function startLenis() {
  if (lenis)
    return

  const instance = new Lenis({
    lerp: 0.23,
    wheelMultiplier: 1,
    // 触控保持原生手感：lenis 1.x 中 syncTouch 默认 false，即原 smoothTouch: false
  })
  lenis = instance

  const raf = (time: number) => {
    if (lenis !== instance)
      return
    instance.raf(time)
    rafId = requestAnimationFrame(raf)
  }
  rafId = requestAnimationFrame(raf)
}

function stopLenis() {
  if (rafId) {
    cancelAnimationFrame(rafId)
    rafId = 0
  }
  lenis?.destroy()
  lenis = null
}

export function useSmoothScroll() {
  const appStore = useAppStore()

  watch(() => appStore.smoothScrollEnabled, (enabled) => {
    if (enabled)
      startLenis()
    else
      stopLenis()
  }, { immediate: true })
}
