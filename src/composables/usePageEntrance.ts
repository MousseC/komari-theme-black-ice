import type { Directive, InjectionKey } from 'vue'
import { computed, inject, onUnmounted, provide, watch } from 'vue'
import { useAppStore } from '@/stores/app'

/**
 * 页面入场动画：背景先显示，其余元素按组从下方 10px 淡入上移（300ms），组间与行间各错开 50ms。
 * - 每个元素（group + key）只播一次，实时数据刷新、分组切换不会重播
 * - 详情页等每次进入都要重播的页面，在 setup 中调用 restartPageEntrance([...groups])
 * - 只受主题设置「禁用页面动画」控制，不跟随系统「减少动态效果」（站长要求所有访客都播放）
 */
interface PageEntranceContext {
  directive: Directive<HTMLElement, string | undefined>
  restart: (groups: string[]) => void
}

const entranceKey: InjectionKey<PageEntranceContext> = Symbol('page-entrance')
const groupDelays: Record<string, number> = {
  header: 0,
  earth: 50,
  summary: 50,
  toolbar: 100,
  node: 150,
  footer: 250,
  detailHead: 0,
  detailMetric: 50,
  detailInfo: 100,
  detailChart: 150,
}
// 这些组内的元素按所在行（offsetTop）再错开 50ms，同一行共享一个起点
const rowStaggerGroups = new Set(['node', 'summary', 'detailMetric', 'detailInfo', 'detailChart'])

export function usePageMotion() {
  const appStore = useAppStore()
  return computed(() => !appStore.disablePageAnimation)
}

export function providePageEntrance() {
  const animationsEnabled = usePageMotion()
  const groupStarts = new Map<string, number>()
  const seen = new Set<string>()
  const rows = new Map<string, Map<number, number>>()
  const running = new Map<HTMLElement, Animation>()
  let startedAt: number | undefined

  function cancelAnimations() {
    for (const animation of running.values()) animation.cancel()
    running.clear()
  }

  function restart(groups: string[]) {
    const now = performance.now()
    for (const group of groups) {
      groupStarts.set(group, now + (groupDelays[group] ?? 0))
      rows.delete(group)
      for (const key of seen) {
        if (key.startsWith(`${group}:`))
          seen.delete(key)
      }
    }
  }

  const directive: Directive<HTMLElement, string | undefined> = {
    mounted(el, binding) {
      const group = binding.arg ?? 'node'
      const key = `${group}:${binding.value ?? ''}`
      if (seen.has(key))
        return
      seen.add(key)
      if (!animationsEnabled.value)
        return
      if (el.closest('.node-card-switch-enter-active, .node-row-switch-enter-active'))
        return

      startedAt ??= performance.now()
      let row = 0
      if (rowStaggerGroups.has(group)) {
        const rowElement = el.classList.contains('node-card') || group === 'summary' ? el.parentElement! : el
        const top = rowElement.offsetTop
        const groupRows = rows.get(group) ?? new Map<number, number>()
        if (!groupRows.has(top))
          groupRows.set(top, groupRows.size)
        rows.set(group, groupRows)
        row = groupRows.get(top)!
      }
      if (!groupStarts.has(group))
        groupStarts.set(group, Math.max(startedAt + (groupDelays[group] ?? 0), performance.now()))
      const delay = Math.max(0, groupStarts.get(group)! + Math.min(row, 4) * 50 - performance.now())
      const baseTransform = getComputedStyle(el).transform
      const animation = el.animate([
        { opacity: 0, transform: `translateY(10px) ${baseTransform === 'none' ? '' : baseTransform}` },
        { opacity: 1, transform: baseTransform },
      ], { duration: 300, delay, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'backwards' })
      running.set(el, animation)
      const cleanup = () => {
        if (running.get(el) === animation)
          running.delete(el)
      }
      animation.finished.then(cleanup, cleanup)
    },
    unmounted(el) {
      running.get(el)?.cancel()
      running.delete(el)
    },
  }

  watch(animationsEnabled, (enabled) => {
    if (!enabled)
      cancelAnimations()
  })
  onUnmounted(cancelAnimations)
  provide(entranceKey, { directive, restart })
  return directive
}

export function usePageEntrance() {
  return inject(entranceKey)!.directive
}

/** 在页面组件 setup 中同步调用（须早于子元素指令的 mounted），让指定组在本次进入时重新播放 */
export function restartPageEntrance(groups: string[]) {
  inject(entranceKey)!.restart(groups)
}
