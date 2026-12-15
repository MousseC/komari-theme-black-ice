import { watch } from 'vue'
import { useAppStore } from '@/stores/app'

/**
 * 毛玻璃 v2（v1.2.7）：基础半透明程度与毛玻璃效果分离，头部/节点卡片两组独立控制。
 * 把四个 0~100 数值写成 <html> 上的无量纲 CSS 变量，并用 data-glass-* 标记「frost > 0」，
 * 供 .card-surface-summary / .card-surface-node（main.css）消费：
 * - 遮罩：min(base + frost × 25%, 95%) —— frost 以 base 为起点额外加深不透明度，最多 +25pp
 * - hover：两种状态都再 +8pp（封顶 95%），修复旧版「关闭时 hover 变实色 / 开启时 hover 无反馈」
 * - 模糊：frost × 0.4px（0~40px）；饱和：100% + frost × 0.8%（仅 data-glass-*="1" 时启用）
 * - 噪点 / 边缘高光 / 投影随 frost 显现
 */
export function useGlassEffect() {
  const appStore = useAppStore()

  watch(
    () => [
      appStore.summaryBaseOpacity,
      appStore.summaryGlassIntensity,
      appStore.nodeBaseOpacity,
      appStore.nodeGlassIntensity,
    ] as const,
    ([summaryBase, summaryFrost, nodeBase, nodeFrost]) => {
      const root = document.documentElement
      root.style.setProperty('--base-summary', String(summaryBase))
      root.style.setProperty('--frost-summary', String(summaryFrost))
      root.style.setProperty('--base-node', String(nodeBase))
      root.style.setProperty('--frost-node', String(nodeFrost))
      root.dataset.glassSummary = summaryFrost > 0 ? '1' : '0'
      root.dataset.glassNode = nodeFrost > 0 ? '1' : '0'
    },
    { immediate: true },
  )

  // 卡片描边开关：写成 html[data-card-outline]，由 main.css 消费
  watch(
    () => appStore.cardOutlineEnabled,
    (enabled) => {
      document.documentElement.dataset.cardOutline = enabled ? '1' : '0'
    },
    { immediate: true },
  )
}
