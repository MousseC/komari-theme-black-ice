import type { MaybeRefOrGetter } from 'vue'
import type { NodePingHistoryPoint, NodePingPerTaskStat } from '@/composables/useNodePingStats'
import { computed, toValue } from 'vue'
import { NODE_PING_BAR_COUNT, useNodePingStats } from '@/composables/useNodePingStats'
import { useAppStore } from '@/stores/app'
import { formatDateTime } from '@/utils/helper'

export type NodePingMetric = 'latency' | 'loss'

// getRecords 在新版主控中返回的是近期可用样本，不保证覆盖完整 1 小时。
const RECENT_PING_RECORDS_QUERY_HOURS = 1

// 三网延迟固定展示的记录数量
const PING_NETWORK_DISPLAY_COUNT = 3

export interface NodePingBar {
  key: string
  className: string
  tooltip: string
}

interface NodePingNetworkDisplay {
  name: string
  latency: string
  toneClass: string
}

export interface NodePingNetworkPanel {
  taskId: number
  name: string
  latencyDisplay: string
  latencyToneClass: string
  lossDisplay: string
  lossToneClass: string
  latencyBars: NodePingBar[]
  lossBars: NodePingBar[]
  latencyTooltip: string
  lossTooltip: string
}

interface UseNodePingDisplayOptions {
  enabled?: MaybeRefOrGetter<boolean>
  loadingDisplayText?: string
  emptyDisplayText?: string
  loadingPanelTooltipText?: Partial<Record<NodePingMetric, string>>
  emptyPanelTooltipText?: Partial<Record<NodePingMetric, string>>
}

// 墨冰三网色阶（两模式统一语义：最优最深 → 逐级减淡发黄 → 差黄 → 劣红）：
// 优 = --ping-excellent（默认跟随主题 --success）、良/中 = --ping-fair / --ping-mid、
// 差/劣 = --ping-warn / --ping-bad、无数据 = --ping-nodata（默认跟随主题次要文字色）
// （main.css 令牌，均可被主题设置运行时覆盖）。
// 各档阈值同样来自主题设置（延迟毫秒 / 丢包 %），默认 60/120/180/240 与 1/3/6/9。
export function getPingToneClass(value: number): string {
  if (!value)
    return 'text-ping-nodata'
  const appStore = useAppStore()
  if (value <= appStore.pingLatencyExcellentMax)
    return 'text-ping-excellent'
  if (value <= appStore.pingLatencyFairMax)
    return 'text-ping-fair'
  if (value <= appStore.pingLatencyMidMax)
    return 'text-ping-mid'
  if (value <= appStore.pingLatencyWarnMax)
    return 'text-ping-warn'
  return 'text-ping-bad'
}

function getLatencyToneClass(latency: number): string {
  const appStore = useAppStore()
  if (latency <= appStore.pingLatencyExcellentMax)
    return 'bg-ping-excellent'
  if (latency <= appStore.pingLatencyFairMax)
    return 'bg-ping-fair'
  if (latency <= appStore.pingLatencyMidMax)
    return 'bg-ping-mid'
  if (latency <= appStore.pingLatencyWarnMax)
    return 'bg-ping-warn'
  return 'bg-ping-bad'
}

function getLossToneClass(loss: number): string {
  const appStore = useAppStore()
  if (loss <= appStore.pingLossExcellentMax)
    return 'bg-ping-excellent'
  if (loss <= appStore.pingLossFairMax)
    return 'bg-ping-fair'
  if (loss <= appStore.pingLossMidMax)
    return 'bg-ping-mid'
  if (loss <= appStore.pingLossWarnMax)
    return 'bg-ping-warn'
  return 'bg-ping-bad'
}

// 丢包文字语义色（供「网络质量文字跟随语义色」开关使用）
function getLossTextToneClass(loss: number): string {
  const appStore = useAppStore()
  if (loss <= appStore.pingLossExcellentMax)
    return 'text-ping-excellent'
  if (loss <= appStore.pingLossFairMax)
    return 'text-ping-fair'
  if (loss <= appStore.pingLossMidMax)
    return 'text-ping-mid'
  if (loss <= appStore.pingLossWarnMax)
    return 'text-ping-warn'
  return 'text-ping-bad'
}

function toNetworkDisplay(stat: NodePingPerTaskStat): NodePingNetworkDisplay {
  return {
    name: stat.name,
    latency: stat.avgLatency >= 0 ? `${Math.round(stat.avgLatency)}ms` : '- ms',
    toneClass: stat.avgLatency >= 0 ? getPingToneClass(stat.avgLatency) : 'text-red-600',
  }
}

export function useNodePingDisplay(
  uuid: MaybeRefOrGetter<string>,
  options: UseNodePingDisplayOptions = {},
) {
  const appStore = useAppStore()
  // Komari 1.2.6+ uses metric-store retention and keeps the legacy public
  // record fields for compatibility only. They can report records as disabled
  // even when ping metrics are available, so only an explicit caller option
  // should prevent the query.
  const pingStatsEnabled = computed(() => options.enabled === undefined || toValue(options.enabled))

  const pingRecordsQueryHours = computed(() => RECENT_PING_RECORDS_QUERY_HOURS)

  const pingStats = useNodePingStats(uuid, {
    hours: pingRecordsQueryHours,
    enabled: pingStatsEnabled,
  })

  function buildPingBars(points: NodePingHistoryPoint[], metric: NodePingMetric): NodePingBar[] {
    if (!points.length)
      return []

    return points.map((point, index) => {
      const value = point[metric]

      return {
        key: `${point.time}-${index}`,
        className: value === null
          ? 'bg-ping-nodata/15'
          : metric === 'latency'
            ? getLatencyToneClass(value)
            : getLossToneClass(value),
        tooltip: value === null
          ? `${formatDateTime(point.time, 'HH:mm:ss')} N/A`
          : metric === 'latency'
            ? `${formatDateTime(point.time, 'HH:mm:ss')}\n${Math.round(value)} ms`
            : `${formatDateTime(point.time, 'HH:mm:ss')}\n${value.toFixed(1)}%`,
      }
    })
  }

  function buildEmptyPingBars(metric: NodePingMetric): NodePingBar[] {
    const tooltip = pingStats.loading.value
      ? '加载中'
      : pingStats.error.value
        ? '加载失败'
        : !pingStatsEnabled.value
            ? '未启用记录'
            : metric === 'latency'
              ? 'N/A'
              : 'N/A'

    return Array.from({ length: NODE_PING_BAR_COUNT }, (_, index) => ({
      key: `${metric}-empty-${index}`,
      className: 'bg-ping-nodata/10',
      tooltip,
    }))
  }

  const latencyBars = computed(() => buildPingBars(pingStats.history.value, 'latency'))
  const lossBars = computed(() => buildPingBars(pingStats.history.value, 'loss'))
  const latencyRenderBars = computed(() => latencyBars.value.length ? latencyBars.value : buildEmptyPingBars('latency'))
  const lossRenderBars = computed(() => lossBars.value.length ? lossBars.value : buildEmptyPingBars('loss'))

  function toNetworkPanel(stat: NodePingPerTaskStat): NodePingNetworkPanel {
    const hasLatency = stat.avgLatency >= 0
    const taskLatencyBars = buildPingBars(stat.history, 'latency')
    const taskLossBars = buildPingBars(stat.history, 'loss')
    const hasLossData = Number.isFinite(stat.loss)

    return {
      taskId: stat.taskId,
      name: stat.name,
      latencyDisplay: hasLatency ? `${Math.round(stat.avgLatency)} ms` : '- ms',
      latencyToneClass: hasLatency ? getPingToneClass(stat.avgLatency) : 'text-red-600',
      lossDisplay: hasLossData ? `${stat.loss.toFixed(1)}%` : '- %',
      lossToneClass: hasLossData ? getLossTextToneClass(stat.loss) : 'text-red-600',
      latencyBars: taskLatencyBars.length ? taskLatencyBars : buildEmptyPingBars('latency'),
      lossBars: taskLossBars.length ? taskLossBars : buildEmptyPingBars('loss'),
      latencyTooltip: hasLatency
        ? `${stat.name} 平均延迟 ${Math.round(stat.avgLatency)} ms`
        : `${stat.name} 无延迟数据`,
      lossTooltip: hasLossData
        ? `${stat.name} 平均丢包 ${stat.loss.toFixed(1)}%`
        : `${stat.name} 无丢包数据`,
    }
  }

  const latencyDisplay = computed(() => {
    if (pingStats.hasData.value && pingStats.avgLatency.value >= 0)
      return `${Math.round(pingStats.avgLatency.value)} ms`
    if (pingStats.loading.value)
      return options.loadingDisplayText ?? '加载中'
    return options.emptyDisplayText ?? '-'
  })

  const lossDisplay = computed(() => {
    if (pingStats.hasData.value)
      return `${pingStats.avgLoss.value.toFixed(1)}%`
    if (pingStats.loading.value)
      return options.loadingDisplayText ?? '加载中'
    return options.emptyDisplayText ?? '-'
  })

  const latencyPanelTooltip = computed(() => {
    if (!pingStats.hasData.value || pingStats.avgLatency.value < 0) {
      if (pingStats.loading.value)
        return options.loadingPanelTooltipText?.latency ?? ''
      return options.emptyPanelTooltipText?.latency ?? ''
    }
    return `平均延迟 ${Math.round(pingStats.avgLatency.value)} ms`
  })

  const lossPanelTooltip = computed(() => {
    if (!pingStats.hasData.value) {
      if (pingStats.loading.value)
        return options.loadingPanelTooltipText?.loss ?? ''
      return options.emptyPanelTooltipText?.loss ?? ''
    }

    const volatility = pingStats.avgVolatility.value > 0
      ? `，平均波动 ${pingStats.avgVolatility.value.toFixed(2)}`
      : ''
    return `平均丢包 ${pingStats.avgLoss.value.toFixed(1)}%${volatility}`
  })

  const topPingNetworks = computed(() => {
    const perTaskStats = pingStats.perTaskStats.value
    const configuredNames = appStore.pingNetworkOrder

    // 未配置自定义顺序时保持默认行为：按 taskId 顺序取前 3 条
    if (!configuredNames.length)
      return perTaskStats.slice(0, PING_NETWORK_DISPLAY_COUNT).map(toNetworkDisplay)

    const statsByName = new Map(perTaskStats.map(stat => [stat.name, stat]))
    const selected: NodePingPerTaskStat[] = []
    const usedTaskIds = new Set<number>()

    // 按配置顺序精确匹配节点名称，最多取 3 条
    for (const name of configuredNames) {
      if (selected.length >= PING_NETWORK_DISPLAY_COUNT)
        break
      const stat = statsByName.get(name)
      if (stat && !usedTaskIds.has(stat.taskId)) {
        selected.push(stat)
        usedTaskIds.add(stat.taskId)
      }
    }

    // 不足 3 条时用剩余任务（taskId 升序）补位
    for (const stat of perTaskStats) {
      if (selected.length >= PING_NETWORK_DISPLAY_COUNT)
        break
      if (!usedTaskIds.has(stat.taskId)) {
        selected.push(stat)
        usedTaskIds.add(stat.taskId)
      }
    }

    return selected.map(toNetworkDisplay)
  })

  // 卡片视图：严格按配置的名字与顺序逐节点展示，匹配不到就跳过，不做补位；
  // 配置留空时返回空数组，由调用方隐藏整个延迟/丢包区域。
  const pingNetworkPanels = computed<NodePingNetworkPanel[]>(() => {
    const configuredNames = appStore.pingNetworkOrder
    if (!configuredNames.length)
      return []

    const statsByName = new Map(pingStats.perTaskStats.value.map(stat => [stat.name, stat]))
    const usedTaskIds = new Set<number>()
    const panels: NodePingNetworkPanel[] = []

    for (const name of configuredNames) {
      const stat = statsByName.get(name)
      if (!stat || usedTaskIds.has(stat.taskId))
        continue
      usedTaskIds.add(stat.taskId)
      panels.push(toNetworkPanel(stat))
    }

    return panels
  })

  // 离线回退面板：当节点离线且无统计数据时，按配置网络名生成空面板，保证卡片三网区域不消失
  const offlineFallbackPanels = computed<NodePingNetworkPanel[]>(() => {
    if (pingNetworkPanels.value.length > 0)
      return []
    const configuredNames = appStore.pingNetworkOrder
    if (!configuredNames.length)
      return []
    return configuredNames.map((name, index) => ({
      taskId: -(index + 1),
      name,
      latencyDisplay: '- ms',
      latencyToneClass: 'text-red-600',
      lossDisplay: '- %',
      lossToneClass: 'text-red-600',
      latencyBars: buildEmptyPingBars('latency'),
      lossBars: buildEmptyPingBars('loss'),
      latencyTooltip: `${name} 无延迟数据`,
      lossTooltip: `${name} 无丢包数据`,
    }))
  })

  return {
    pingStats,
    pingStatsEnabled,
    pingRecordsQueryHours,
    latencyRenderBars,
    lossRenderBars,
    latencyDisplay,
    lossDisplay,
    latencyPanelTooltip,
    lossPanelTooltip,
    perTaskStats: pingStats.perTaskStats,
    topPingNetworks,
    pingNetworkPanels,
    offlineFallbackPanels,
  }
}
