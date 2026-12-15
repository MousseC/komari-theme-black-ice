<script setup lang="ts">
import type { SummaryCardKey } from '@/stores/app'
import type { NodeData } from '@/stores/nodes'
import type { CurrencyCode } from '@/utils/financeHelper'
import type { TopNodeMetric } from '@/utils/nodeHelpers'
import { Icon } from '@iconify/vue'
import { useElementSize, useMediaQuery, useNow } from '@vueuse/core'
import { computed, defineAsyncComponent, onMounted, ref } from 'vue'
import NodeEarthGlobe from '@/components/NodeEarthGlobe.vue'
import { CardX } from '@/components/ui/card-x'
import { DataTooltip } from '@/components/ui/data-tooltip'
import { usePageEntrance } from '@/composables/usePageEntrance'
import { useAppStore } from '@/stores/app'
import { useNodesStore } from '@/stores/nodes'
import * as financeHelper from '@/utils/financeHelper'
import { formatBytesPerSecondSplit, formatBytesSplit } from '@/utils/helper'
import { getConnectionCount, getHighLoadMetrics, getRealtimeTotalSpeed, getTopNodeBy, getTrafficUsed, isExpiringNode, isHighLoadNode, isTrafficWarningNode } from '@/utils/nodeHelpers'
import { getRegionDisplayName } from '@/utils/regionHelper'

const props = defineProps<{
  nodes?: NodeData[]
  globeNodes?: NodeData[]
  transitionKey?: string
}>()

const NodeEarthMaps = defineAsyncComponent(() => import('@/components/NodeEarthMaps.vue'))

const appStore = useAppStore()
const vPageEnter = usePageEntrance()
const nodesStore = useNodesStore()
const exchangeRates = ref(financeHelper.DEFAULT_EXCHANGE_RATES)
const exchangeRateBaseCurrency = ref<CurrencyCode>('CNY')
const excludeFreeNodes = ref(true)
const financeRateCurrencies: readonly CurrencyCode[] = financeHelper.DISPLAY_FINANCE_CURRENCIES
const summaryNodes = computed(() => props.nodes ?? nodesStore.nodes)
const summaryTransitionKey = computed(() => props.transitionKey ?? 'all')
const metricSwitchTransitionProps = computed(() => ({
  ...(appStore.disablePageAnimation
    ? { css: false }
    : { name: 'metric-switch', mode: 'out-in' as const }),
}))

const openFinanceCard = ref(false)

function getMetricSwitchStyle(index: number): Record<string, string> {
  return {
    '--metric-switch-delay': `${index * 35}ms`,
  }
}

function setExchangeRateBaseCurrency(event: Event): void {
  const target = event.target as HTMLSelectElement
  exchangeRateBaseCurrency.value = financeHelper.normalizeCurrency(target.value)
  financeHelper.setStoredFinanceCurrency(exchangeRateBaseCurrency.value)
}

const totalSpeed = computed(() => {
  const onlineNodes = summaryNodes.value.filter(node => node.online)
  const up = onlineNodes.reduce((sum, node) => sum + (node.net_out || 0), 0)
  const down = onlineNodes.reduce((sum, node) => sum + (node.net_in || 0), 0)
  return { up, down }
})

const onlineNodeCount = computed(() => summaryNodes.value.filter(node => node.online).length)
const totalNodeCount = computed(() => summaryNodes.value.length)

const totalTraffic = computed(() => {
  const up = summaryNodes.value.reduce((sum, node) => sum + (node.net_total_up || 0), 0)
  const down = summaryNodes.value.reduce((sum, node) => sum + (node.net_total_down || 0), 0)
  return { up, down }
})

const formattedTrafficUp = computed(() => formatBytesSplit(totalTraffic.value.up, appStore.byteDecimals))
const formattedTrafficDown = computed(() => formatBytesSplit(totalTraffic.value.down, appStore.byteDecimals))
const totalTrafficTooltip = computed(() => formatBytesSplit(totalTraffic.value.up + totalTraffic.value.down, appStore.byteDecimals))

const formattedSpeedUp = computed(() => formatBytesPerSecondSplit(totalSpeed.value.up, appStore.byteDecimals))
const formattedSpeedDown = computed(() => formatBytesPerSecondSplit(totalSpeed.value.down, appStore.byteDecimals))

// ==================== 内存 / 硬盘 汇总 ====================
// 离线节点的 ram / disk 为 0，不影响 used 求和；mem_total / disk_total 是静态库存信息，按全量统计
const totalMemory = computed(() => {
  let used = 0
  let total = 0
  for (const node of summaryNodes.value) {
    used += node.ram || 0
    total += node.mem_total || 0
  }
  return { used, total }
})

const totalDisk = computed(() => {
  let used = 0
  let total = 0
  for (const node of summaryNodes.value) {
    used += node.disk || 0
    total += node.disk_total || 0
  }
  return { used, total }
})

const formattedMemoryUsed = computed(() => formatBytesSplit(totalMemory.value.used, appStore.byteDecimals))
const formattedMemoryTotal = computed(() => formatBytesSplit(totalMemory.value.total, appStore.byteDecimals))
const formattedDiskUsed = computed(() => formatBytesSplit(totalDisk.value.used, appStore.byteDecimals))
const formattedDiskTotal = computed(() => formatBytesSplit(totalDisk.value.total, appStore.byteDecimals))

const remainingValueCNY = computed(() => {
  return financeHelper.calculateTotalRemainingValueCNY(summaryNodes.value, exchangeRates.value, excludeFreeNodes.value)
})
const targetExchangeRate = computed(() => exchangeRates.value[exchangeRateBaseCurrency.value] || 1)
const remainingValue = computed(() => {
  return remainingValueCNY.value * targetExchangeRate.value
})
const formattedRemainingValue = computed(() => {
  return financeHelper.formatFinanceAmount(remainingValue.value, exchangeRateBaseCurrency.value)
})
const totalValueCNY = computed(() => {
  return financeHelper.calculateTotalValueCNY(summaryNodes.value, exchangeRates.value, excludeFreeNodes.value)
})
const totalValue = computed(() => {
  return totalValueCNY.value * targetExchangeRate.value
})
const formattedTotalValue = computed(() => {
  return financeHelper.formatFinanceAmount(totalValue.value, exchangeRateBaseCurrency.value)
})
const monthlyAverageCostCNY = computed(() => {
  return financeHelper.calculateTotalMonthlyAverageCostCNY(summaryNodes.value, exchangeRates.value, excludeFreeNodes.value)
})
const monthlyAverageCost = computed(() => {
  return monthlyAverageCostCNY.value * targetExchangeRate.value
})
const formattedMonthlyAverageCost = computed(() => {
  return financeHelper.formatFinanceAmount(monthlyAverageCost.value, exchangeRateBaseCurrency.value)
})
const financeSummaryItems = computed(() => [
  {
    label: '总价值',
    icon: 'tabler:wallet',
    value: formattedTotalValue.value.value,
    symbol: formattedTotalValue.value.symbol,
    currency: formattedTotalValue.value.currency,
  },
  {
    label: '月均支出',
    icon: 'tabler:receipt-2',
    value: formattedMonthlyAverageCost.value.value,
    symbol: formattedMonthlyAverageCost.value.symbol,
    currency: `${formattedMonthlyAverageCost.value.currency}/月`,
  },
  {
    label: '剩余价值',
    icon: 'tabler:coins',
    value: formattedRemainingValue.value.value,
    symbol: formattedRemainingValue.value.symbol,
    currency: formattedRemainingValue.value.currency,
  },
])
const exchangeRateRows = computed(() => financeRateCurrencies.map((currency) => {
  const baseRate = exchangeRates.value[exchangeRateBaseCurrency.value] || 1
  const targetRate = exchangeRates.value[currency] || 1
  const rate = targetRate / baseRate

  return {
    currency,
    baseCurrency: exchangeRateBaseCurrency.value,
    baseSymbol: financeHelper.CURRENCY_SYMBOLS[exchangeRateBaseCurrency.value],
    targetSymbol: financeHelper.CURRENCY_SYMBOLS[currency],
    rate: new Intl.NumberFormat('zh-CN', {
      maximumFractionDigits: 6,
      minimumFractionDigits: 6,
    }).format(rate),
  }
}))
const showEarth = computed(() => appStore.earthViewMode === 'earth' || appStore.earthViewMode === 'earth-stop')
const showMaps = computed(() => appStore.earthViewMode === 'maps')
const showVisualPanel = computed(() => showEarth.value || showMaps.value)

// ==================== 卡片注册表所需的派生指标 ====================
const onlineNodes = computed(() => summaryNodes.value.filter(node => node.online))
const offlineNodes = computed(() => summaryNodes.value.filter(node => !node.online))

function average(values: number[]): number {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0
}

const avgCpu = computed(() => average(onlineNodes.value.map(node => node.cpu || 0)))
const avgLoad = computed(() => average(onlineNodes.value.map(node => node.load || 0)))
const avgLoad5 = computed(() => average(onlineNodes.value.map(node => node.load5 || 0)))
const avgLoad15 = computed(() => average(onlineNodes.value.map(node => node.load15 || 0)))

const totalSwap = computed(() => {
  let used = 0
  let total = 0
  for (const node of summaryNodes.value) {
    used += node.swap || 0
    total += node.swap_total || 0
  }
  return { used, total }
})
const formattedSwapUsed = computed(() => formatBytesSplit(totalSwap.value.used, appStore.byteDecimals))
const formattedSwapTotal = computed(() => formatBytesSplit(totalSwap.value.total, appStore.byteDecimals))

const totalProcesses = computed(() => onlineNodes.value.reduce((sum, node) => sum + (node.process || 0), 0))
const totalConnectionsTcp = computed(() => onlineNodes.value.reduce((sum, node) => sum + (node.connections || 0), 0))
const totalConnectionsUdp = computed(() => onlineNodes.value.reduce((sum, node) => sum + (node.connections_udp || 0), 0))
const totalCpuCores = computed(() => summaryNodes.value.reduce((sum, node) => sum + (node.cpu_cores || 0), 0))

// 只统计设了流量上限的节点，无限流量的节点不进分母，否则配额恒为 0
const trafficQuota = computed(() => {
  let used = 0
  let limit = 0
  for (const node of summaryNodes.value) {
    if (node.traffic_limit <= 0)
      continue
    used += getTrafficUsed(node)
    limit += node.traffic_limit
  }
  return { used, limit }
})
const trafficQuotaPercentage = computed(() => trafficQuota.value.limit > 0
  ? Math.min(trafficQuota.value.used / trafficQuota.value.limit * 100, 100)
  : 0)

const trafficPeakMetric = computed(() => getTopNodeBy(onlineNodes.value, node => getRealtimeTotalSpeed(node)))
const uploadPeakMetric = computed(() => getTopNodeBy(onlineNodes.value, node => node.net_out || 0))
const downloadPeakMetric = computed(() => getTopNodeBy(onlineNodes.value, node => node.net_in || 0))
const connectionPeakMetric = computed(() => getTopNodeBy(onlineNodes.value, node => getConnectionCount(node)))

const highLoadNodes = computed(() => onlineNodes.value.filter(node => isHighLoadNode(node)))
const expiringNodes = computed(() => summaryNodes.value.filter(node => isExpiringNode(node)))
const trafficWarningNodes = computed(() => summaryNodes.value.filter(node => isTrafficWarningNode(node)))

const regionDistribution = computed(() => {
  const counts = new Map<string, number>()
  for (const node of summaryNodes.value) {
    const name = node.region?.trim()
      ? getRegionDisplayName(node.region, appStore.lang === 'en-US' ? 'en' : 'zh')
      : '未知'
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  return Array.from(counts.entries()).sort((left, right) => right[1] - left[1])
})

// 年费用直接由已有的月均支出换算，不重复实现一套财务计算
const yearlyCost = computed(() => monthlyAverageCost.value * 12)
const formattedYearlyCost = computed(() => financeHelper.formatFinanceAmount(yearlyCost.value, exchangeRateBaseCurrency.value))

// useNow 会在组件 scope 销毁时自动停表；未被选中的卡片不会触发重渲染，因为 computed 是惰性的
const clockNow = useNow({ interval: 1000 })

// ==================== 卡片文案格式化 ====================
function formatCount(value: number): string {
  return Math.round(value).toLocaleString('zh-CN')
}

function formatDecimal(value: number, digits = 1): string {
  return Number.isFinite(value) ? value.toFixed(digits) : '0'
}

function formatSpeedText(bytesPerSecond: number): string {
  const formatted = formatBytesPerSecondSplit(bytesPerSecond, appStore.byteDecimals)
  return `${formatted.value} ${formatted.unit}`
}

// tooltip 最多列 8 台，超出只报数量，避免气泡过长
function formatNodeNames(nodes: NodeData[], formatter?: (node: NodeData) => string, max = 8): string {
  if (nodes.length === 0)
    return '暂无节点'

  const lines = nodes.slice(0, max).map(node => formatter ? formatter(node) : node.name)
  if (nodes.length > max)
    lines.push(`… 还有 ${nodes.length - max} 台`)
  return lines.join('\n')
}

function formatPeakSpeed(metric: TopNodeMetric | null): { value: string, unit?: string, tooltip?: string } {
  if (!metric || metric.value <= 0)
    return { value: '-' }

  const formatted = formatBytesPerSecondSplit(metric.value, appStore.byteDecimals)
  return {
    value: formatted.value,
    unit: formatted.unit,
    tooltip: `${metric.node.name}\n↑ ${formatSpeedText(metric.node.net_out || 0)}\n↓ ${formatSpeedText(metric.node.net_in || 0)}`,
  }
}

interface SummaryCard {
  key: SummaryCardKey
  label: string
  icon: string
  value: string
  unit?: string
  tooltip?: string
  action?: 'financeDetails'
}

function getCardDefinition(key: SummaryCardKey): SummaryCard {
  switch (key) {
    case 'currentTime':
      return {
        key,
        label: '当前时间',
        icon: 'tabler:clock',
        value: clockNow.value.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }),
        tooltip: clockNow.value.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' }),
      }
    case 'memory':
      return {
        key,
        label: '内存用量',
        icon: 'tabler:cash',
        value: formattedMemoryUsed.value.value,
        unit: `${formattedMemoryUsed.value.unit} / ${formattedMemoryTotal.value.value} ${formattedMemoryTotal.value.unit}`,
      }
    case 'disk':
      return {
        key,
        label: '硬盘用量',
        icon: 'tabler:server-2',
        value: formattedDiskUsed.value.value,
        unit: `${formattedDiskUsed.value.unit} / ${formattedDiskTotal.value.value} ${formattedDiskTotal.value.unit}`,
      }
    case 'remainingValue':
      return {
        key,
        label: '剩余价值',
        icon: 'tabler:coins',
        value: `${formattedRemainingValue.value.symbol}${formattedRemainingValue.value.value}`,
        unit: formattedRemainingValue.value.currency,
        tooltip: `总价值 ${formattedTotalValue.value.symbol}${formattedTotalValue.value.value}\n月均支出 ${formattedMonthlyAverageCost.value.symbol}${formattedMonthlyAverageCost.value.value}`,
        action: 'financeDetails',
      }
    case 'totalTraffic':
      return {
        key,
        label: '累计流量',
        icon: 'tabler:download',
        value: totalTrafficTooltip.value.value,
        unit: totalTrafficTooltip.value.unit,
        tooltip: `↑ ${formattedTrafficUp.value.value} ${formattedTrafficUp.value.unit}\n↓ ${formattedTrafficDown.value.value} ${formattedTrafficDown.value.unit}`,
      }
    case 'uploadSpeed':
      return {
        key,
        label: '实时上行',
        icon: 'tabler:chevrons-up',
        value: formattedSpeedUp.value.value,
        unit: formattedSpeedUp.value.unit,
      }
    case 'downloadSpeed':
      return {
        key,
        label: '实时下行',
        icon: 'tabler:chevrons-down',
        value: formattedSpeedDown.value.value,
        unit: formattedSpeedDown.value.unit,
      }
    case 'onlineNodes':
      return {
        key,
        label: '节点在线',
        icon: 'tabler:circle-check',
        value: formatCount(onlineNodeCount.value),
        unit: `在线 / ${formatCount(totalNodeCount.value)} 总数`,
      }
    case 'offlineNodes':
      return {
        key,
        label: '离线节点',
        icon: 'tabler:plug-connected-x',
        value: formatCount(offlineNodes.value.length),
        unit: `/ ${formatCount(totalNodeCount.value)}`,
        tooltip: formatNodeNames(offlineNodes.value),
      }
    case 'avgCpu':
      return {
        key,
        label: '平均 CPU',
        icon: 'tabler:cpu',
        value: formatDecimal(avgCpu.value),
        unit: '%',
      }
    case 'avgLoad':
      return {
        key,
        label: '平均负载',
        icon: 'tabler:chart-line',
        value: formatDecimal(avgLoad.value, 2),
        tooltip: `1m ${formatDecimal(avgLoad.value, 2)}\n5m ${formatDecimal(avgLoad5.value, 2)}\n15m ${formatDecimal(avgLoad15.value, 2)}`,
      }
    case 'swap':
      return {
        key,
        label: '交换内存',
        icon: 'icon-park-outline:switch',
        value: formattedSwapUsed.value.value,
        unit: `${formattedSwapUsed.value.unit} / ${formattedSwapTotal.value.value} ${formattedSwapTotal.value.unit}`,
      }
    case 'processes':
      return {
        key,
        label: '进程总数',
        icon: 'tabler:list-numbers',
        value: formatCount(totalProcesses.value),
      }
    case 'connections':
      return {
        key,
        label: '连接数',
        icon: 'tabler:plug-connected',
        value: formatCount(totalConnectionsTcp.value + totalConnectionsUdp.value),
        tooltip: `TCP ${formatCount(totalConnectionsTcp.value)}\nUDP ${formatCount(totalConnectionsUdp.value)}`,
      }
    case 'cpuCores':
      return {
        key,
        label: 'CPU 核心',
        icon: 'tabler:chip',
        value: formatCount(totalCpuCores.value),
        unit: 'Core',
      }
    case 'trafficQuota':
      return {
        key,
        label: '流量配额',
        icon: 'tabler:gauge',
        value: trafficQuota.value.limit > 0 ? formatDecimal(trafficQuotaPercentage.value) : '-',
        unit: trafficQuota.value.limit > 0 ? '%' : undefined,
        tooltip: trafficQuota.value.limit > 0
          ? `${formatBytesSplit(trafficQuota.value.used, appStore.byteDecimals).value} ${formatBytesSplit(trafficQuota.value.used, appStore.byteDecimals).unit} / ${formatBytesSplit(trafficQuota.value.limit, appStore.byteDecimals).value} ${formatBytesSplit(trafficQuota.value.limit, appStore.byteDecimals).unit}`
          : '无限流量',
      }
    case 'trafficPeak':
      return { key, label: '实时峰值', icon: 'tabler:activity', ...formatPeakSpeed(trafficPeakMetric.value) }
    case 'uploadPeakNode':
      return { key, label: '上行最高', icon: 'tabler:arrow-big-up-lines', ...formatPeakSpeed(uploadPeakMetric.value) }
    case 'downloadPeakNode':
      return { key, label: '下行最高', icon: 'tabler:arrow-big-down-lines', ...formatPeakSpeed(downloadPeakMetric.value) }
    case 'connectionPeakNode':
      return {
        key,
        label: '连接峰值',
        icon: 'tabler:plug-connected',
        value: connectionPeakMetric.value ? formatCount(connectionPeakMetric.value.value) : '-',
        tooltip: connectionPeakMetric.value
          ? `${connectionPeakMetric.value.node.name}\nTCP ${formatCount(connectionPeakMetric.value.node.connections || 0)}\nUDP ${formatCount(connectionPeakMetric.value.node.connections_udp || 0)}`
          : undefined,
      }
    case 'highLoadNodes':
      return {
        key,
        label: '高负载节点',
        icon: 'tabler:alert-triangle',
        value: formatCount(highLoadNodes.value.length),
        unit: `/ ${formatCount(onlineNodeCount.value)}`,
        tooltip: formatNodeNames(highLoadNodes.value, node => `${node.name}: ${getHighLoadMetrics(node).map(metric => `${metric.label} ${formatDecimal(metric.percentage)}%`).join(' / ')}`),
      }
    case 'expiringNodes':
      return {
        key,
        label: '即将到期',
        icon: 'tabler:calendar-exclamation',
        value: formatCount(expiringNodes.value.length),
        unit: '台',
        tooltip: formatNodeNames(expiringNodes.value),
      }
    case 'trafficWarnings':
      return {
        key,
        label: '流量预警',
        icon: 'tabler:traffic-cone',
        value: formatCount(trafficWarningNodes.value.length),
        unit: '台',
        tooltip: formatNodeNames(trafficWarningNodes.value),
      }
    case 'regionDistribution':
      return {
        key,
        label: '地区分布',
        icon: 'tabler:map-pin',
        value: formatCount(regionDistribution.value.length),
        unit: '个',
        tooltip: regionDistribution.value.length
          ? regionDistribution.value.map(([name, count]) => `${name} ${count}`).join('\n')
          : '暂无节点',
      }
    case 'monthlyCost':
      return {
        key,
        label: '月费用估算',
        icon: 'tabler:calendar-dollar',
        value: `${formattedMonthlyAverageCost.value.symbol}${formattedMonthlyAverageCost.value.value}`,
        unit: `${formattedMonthlyAverageCost.value.currency}/月`,
      }
    case 'yearlyCost':
      return {
        key,
        label: '年费用估算',
        icon: 'tabler:receipt-2',
        value: `${formattedYearlyCost.value.symbol}${formattedYearlyCost.value.value}`,
        unit: `${formattedYearlyCost.value.currency}/年`,
      }
  }
}

const visibleCards = computed<SummaryCard[]>(() => appStore.summaryCardOrder.map(getCardDefinition))
const cardCount = computed(() => visibleCards.value.length)
// 超过 6 张：卡片区放宽到 7/12 幅宽、外层高度按卡片行数精确给定（地球随之拉伸），移动端仍排在地球下方
const hasExtraCards = computed(() => cardCount.value > 6)

// Tailwind 扫不到动态拼接的类名，跨度与列数一律按张数查表取字面量
const PANEL_CARD_SPAN_CLASS: Record<number, string> = {
  4: 'col-span-6',
  5: 'col-span-4',
  6: 'col-span-4',
  7: 'col-span-4 md:col-span-3',
  8: 'col-span-6 md:col-span-3',
  9: 'col-span-4 md:col-span-4',
  10: 'col-span-6 md:col-span-3',
  11: 'col-span-4 md:col-span-3',
  12: 'col-span-4 md:col-span-3',
}
const PLAIN_MOBILE_COLS_CLASS: Record<number, string> = { 2: 'grid-cols-2', 3: 'grid-cols-3' }
// 桌面端列数规则：4 张固定 2×2；其余在 2/3/4 列中先取最少行数、行数相同取留空最少
// （8 张→2 行 4 列、9 张→3 行 3 列、12 张→3 行 4 列、7 张→2 行 4 列留 1 空、5/6 张→2 行 3 列）
const PLAIN_DESKTOP_COLS_CLASS: Record<number, string> = {
  1: 'md:grid-cols-1',
  2: 'md:grid-cols-2',
  3: 'md:grid-cols-3',
  4: 'md:grid-cols-2',
  5: 'md:grid-cols-3',
  6: 'md:grid-cols-3',
  7: 'md:grid-cols-4',
  8: 'md:grid-cols-4',
  9: 'md:grid-cols-3',
  10: 'md:grid-cols-4',
  11: 'md:grid-cols-4',
  12: 'md:grid-cols-4',
}

// 移动端列数规则：能被 3 整除优先一行 3 张，其次能被 2 整除一行 2 张，都不行回退 3 张
function mobileColsFor(count: number): number {
  if (count % 3 === 0)
    return 3
  if (count % 2 === 0)
    return 2
  return 3
}

const plainMobileCols = computed(() => PLAIN_MOBILE_COLS_CLASS[mobileColsFor(cardCount.value)] ?? 'grid-cols-2')
// 桌面端列数按新规则查表；超过 12 张时回退 4 列（规则推导：n>=10 恒为 4 列，与表一致）
const plainDesktopCols = computed(() => PLAIN_DESKTOP_COLS_CLASS[cardCount.value] ?? 'md:grid-cols-4')
const panelCardSpanClass = computed(() => PANEL_CARD_SPAN_CLASS[cardCount.value]
  ?? `${mobileColsFor(cardCount.value) === 3 ? 'col-span-4' : 'col-span-6'} md:col-span-3`)

// 桌面端列数（新规则）：4 张固定 2 列；其余在 2/3/4 列中先取最少行数，行数相同取留空最少
function desktopColsFor(count: number): number {
  if (count <= 1)
    return 1
  if (count === 4)
    return 2
  let best = 2
  for (let c = 2; c <= 4; c++) {
    const rows = Math.ceil(count / c)
    const empty = rows * c - count
    const bestRows = Math.ceil(count / best)
    const bestEmpty = bestRows * best - count
    if (rows < bestRows || (rows === bestRows && empty < bestEmpty))
      best = c
  }
  return best
}

// 桌面端行数按实际列数得出（7rem 行高 + 0.5rem 间距）；外层高度按行数精确给定，
// 让地球格子拉伸到与卡片区等高——否则地球（正方形按宽度撑高）会成为行高的决定者，
// 卡片只有两行填不满，卡片与节点列表之间就会凭空多出一大块空隙
const desktopCardRows = computed(() => Math.ceil(cardCount.value / desktopColsFor(cardCount.value)))

const wrapperStyle = computed(() => {
  if (!showVisualPanel.value || !hasExtraCards.value)
    return undefined
  return { '--cards-rows': String(desktopCardRows.value) }
})

// >6 张时卡片区从半幅放宽到 7/12，地球收窄到 5/12 并右移，给一行 4 张的卡片让出约两个字符的宽度
const visualPanelClass = computed(() => hasExtraCards.value
  ? 'col-span-12 col-start-1 md:col-span-5 md:col-start-8'
  : 'col-span-12 col-start-1 md:col-span-6 md:col-start-7')

// 仅卡片模式（无地球/地图）的桌面端列数：按容器实际宽度决定能放几列，避免卡片被拉得过宽。
// 一行放得下就全部排成一行；放不下时沿用「先取最少行数、行数相同取留空最少」的规则，列数上限由宽度给出。
// 窄桌面（约 768px）下自然退回原来的排法（4 张 2×2、6 张 3×2），移动端仍用 plainMobileCols
const PLAIN_MIN_CARD_WIDTH = 180
const PLAIN_CARD_GAP = 8
const plainGridRef = ref<HTMLElement>()
const { width: plainGridWidth } = useElementSize(plainGridRef)
const isDesktop = useMediaQuery('(min-width: 768px)')

function plainDesktopColsFor(count: number, width: number): number {
  const fit = Math.max(2, Math.floor((width + PLAIN_CARD_GAP) / (PLAIN_MIN_CARD_WIDTH + PLAIN_CARD_GAP)))
  if (count <= fit)
    return Math.max(1, count)
  let best = fit
  for (let c = fit; c >= 2; c--) {
    const rows = Math.ceil(count / c)
    const bestRows = Math.ceil(count / best)
    if (rows > bestRows)
      break
    if (rows * c - count < bestRows * best - count)
      best = c
  }
  return best
}

const plainGridStyle = computed(() => {
  if (showVisualPanel.value || !isDesktop.value || plainGridWidth.value <= 0)
    return undefined
  return { gridTemplateColumns: `repeat(${plainDesktopColsFor(cardCount.value, plainGridWidth.value)}, minmax(0, 1fr))` }
})

const wrapperClass = computed(() => {
  if (!showVisualPanel.value)
    return 'p-4 grid grid-cols-1 gap-2 h-auto'

  return hasExtraCards.value
    ? 'p-4 grid grid-cols-12 gap-2 h-auto md:h-[calc((7rem+0.5rem)*var(--cards-rows)+1.5rem)]'
    : 'p-4 grid grid-cols-12 grid-rows-1 gap-2 h-auto md:h-58'
})

const cardGridClass = computed(() => {
  if (!showVisualPanel.value)
    return `col-span-1 grid gap-2 ${plainMobileCols.value} ${plainDesktopCols.value}`

  return hasExtraCards.value
    ? 'h-auto -mt-42 md:mt-0 col-span-12 row-start-3 z-9 md:h-auto md:col-span-7 md:row-start-1 grid grid-cols-12 auto-rows-[5rem] md:auto-rows-[7rem] gap-2'
    : 'h-42 -mt-42 md:mt-0 col-span-12 row-start-3 z-9 md:h-auto md:col-span-6 md:row-start-1 grid grid-cols-12 grid-rows-2 gap-2'
})

// 头部卡片表面：恒挂 card-surface-summary（毛玻璃 v2）——
// 基础遮罩 / 毛玻璃深度由 --base-summary / --frost-summary 驱动，hover 统一 +8pp
const cardSurfaceClass = 'card-surface-summary'

function getCardCellClass(): string {
  return showVisualPanel.value
    ? `relative w-full h-full ${panelCardSpanClass.value}`
    : 'relative w-full h-full col-span-1 min-h-18 md:min-h-24'
}

function activateCard(card: SummaryCard): void {
  if (card.action === 'financeDetails')
    openFinanceCard.value = !openFinanceCard.value
}

onMounted(async () => {
  exchangeRateBaseCurrency.value = financeHelper.getStoredFinanceCurrency()
  excludeFreeNodes.value = financeHelper.shouldExcludeFreeNodes()

  const { rates } = await financeHelper.getDailyExchangeRates()
  exchangeRates.value = rates
})
</script>

<template>
  <div :class="wrapperClass" :style="wrapperStyle">
    <NodeEarthGlobe v-if="showEarth" v-page-enter:earth :nodes="globeNodes" :class="visualPanelClass" />
    <NodeEarthMaps v-else-if="showMaps" v-page-enter:earth :nodes="globeNodes" :class="visualPanelClass" />

    <div ref="plainGridRef" :class="cardGridClass" :style="plainGridStyle">
      <div v-for="(card, index) in visibleCards" :key="card.key" :class="getCardCellClass()">
        <CardX
          v-page-enter:summary="card.key"
          hoverable
          class="group h-full border-none rounded-md transition-all"
          :class="[cardSurfaceClass, card.action && 'cursor-pointer']"
          content-class="h-full !p-3"
          @click="activateCard(card)"
        >
          <div class="flex h-full flex-col justify-between gap-1">
            <div class="flex items-start justify-between">
              <span class="text-xs font-medium tracking-wider text-muted-foreground">{{ card.label }}</span>
              <Icon
                :icon="card.icon" :width="20" :height="20"
                class="text-slate-500/20 group-hover:text-slate-500 transition-colors"
              />
            </div>
            <DataTooltip
              as="span" placement="top" :content="card.tooltip"
              class="min-w-0" content-class="whitespace-pre px-2 py-1 left-0 -translate-x-0 leading-normal"
            >
              <Transition v-bind="metricSwitchTransitionProps">
                <div
                  :key="`${card.key}-${summaryTransitionKey}`" class="flex items-baseline gap-1 min-w-0"
                  :style="getMetricSwitchStyle(index)"
                >
                  <span class="text-md md:text-2xl font-bold leading-none tracking-tight">
                    {{ card.value }}
                  </span>
                  <span v-if="card.unit" class="text-[11px] md:text-xs font-medium text-muted-foreground truncate">
                    {{ card.unit }}
                  </span>
                </div>
              </Transition>
            </DataTooltip>
          </div>
        </CardX>
        <CardX
          v-if="card.action === 'financeDetails'"
          hoverable
          class="card-surface-summary absolute top-0 left-1/2 z-20 h-42 w-[260%] max-w-88 -translate-x-[50%] -translate-y-[25%] rounded-md border-none shadow-[0_0_20px,0_0_0_1px] shadow-cyan-600/10 transition-all"
          :class="openFinanceCard ? 'opacity-100 scale-100  -translate-y-[5%]' : 'opacity-0 pointer-events-none scale-50'"
          content-class="h-full !p-4" @click="openFinanceCard = false"
        >
          <div class="flex h-full min-w-0 flex-col overflow-hidden">
            <div class="shrink-0 grid grid-cols-3 gap-1.5">
              <div v-for="(item, itemIndex) in financeSummaryItems" :key="item.label" class="min-w-0">
                <div class="flex mb-1.5 items-center text-xs font-medium text-muted-foreground">
                  {{ item.label }}
                </div>
                <Transition v-bind="metricSwitchTransitionProps">
                  <div
                    :key="`remaining-value-${summaryTransitionKey}-${exchangeRateBaseCurrency}`" class="flex min-w-0 items-baseline truncate"
                    :style="getMetricSwitchStyle(itemIndex)"
                  >
                    <span class="shrink-0 text-xs mr-0.5 font-semibold leading-none text-muted-foreground">
                      {{ item.symbol }}
                    </span>
                    <span class=" text-sm md:text-lg font-bold leading-none tracking-tight">
                      {{ item.value }}
                    </span>
                  </div>
                </Transition>
              </div>
            </div>
            <div class="flex-1 my-1.5" />
            <div class="shrink-0 flex flex-col flex-1">
              <div class="flex mb-1 items-center justify-between gap-2">
                <div class="flex items-center gap-1 text-xs font-medium tracking-wider text-muted-foreground">
                  今日汇率
                </div>
                <select
                  :value="exchangeRateBaseCurrency"
                  class="shrink-0 rounded-sm border border-border/70 bg-background/70 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus:text-foreground"
                  aria-label="切换汇率基准币种" @click.stop @change.stop="setExchangeRateBaseCurrency"
                >
                  <option v-for="currency in financeRateCurrencies" :key="currency" :value="currency">
                    {{ currency }}
                  </option>
                </select>
              </div>
              <div class="h-15 grid grid-cols-2 gap-y-1 gap-x-4 overflow-auto" data-lenis-prevent>
                <div
                  v-for="(row, rowIndex) in exchangeRateRows" :key="row.currency"
                  class="text-[11px] flex items-center "
                >
                  <Transition v-bind="metricSwitchTransitionProps">
                    <div :key="`remaining-value-${exchangeRateBaseCurrency}`" class="flex-1 flex justify-between" :style="getMetricSwitchStyle(rowIndex)">
                      <span class="text-muted-foreground">
                        {{ row.currency }}
                      </span>
                      <span>
                        {{ row.targetSymbol }}{{ row.rate }}
                      </span>
                    </div>
                  </Transition>
                </div>
              </div>
            </div>
          </div>
        </CardX>
      </div>
    </div>
  </div>
</template>

<style scoped>
.metric-switch-enter-active,
.metric-switch-leave-active {
  transition:
    opacity 160ms ease,
    transform 180ms cubic-bezier(0.22, 1, 0.36, 1),
    filter 180ms ease;
}

.metric-switch-enter-active {
  transition-delay: var(--metric-switch-delay, 0ms);
}

.metric-switch-enter-from {
  opacity: 0;
  transform: translateY(6px);
  filter: blur(3px);
}

.metric-switch-leave-to {
  opacity: 0;
  transform: translateY(-4px);
  filter: blur(2px);
}

@media (prefers-reduced-motion: reduce) {
  .metric-switch-enter-active,
  .metric-switch-leave-active {
    transition: none;
    transition-delay: 0ms;
  }

  .metric-switch-enter-from,
  .metric-switch-leave-to {
    opacity: 1;
    transform: none;
    filter: none;
  }
}
</style>
