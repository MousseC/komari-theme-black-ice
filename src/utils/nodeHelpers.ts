import type { NodeData, TrafficLimitType } from '@/stores/nodes'
import { formatDateTime } from '@/utils/helper'
import { formatPriceWithCycle, getDaysUntilExpired, getExpireStatus, getExpireTextClass, parseTags } from '@/utils/tagHelper'

export interface PriceTagItem {
  text: string
  highlight?: boolean
}

export function hasRegion(region: string | null | undefined): boolean {
  return Boolean(region?.trim())
}

export function calculateTrafficUsed(upload: number, download: number, type: TrafficLimitType): number {
  switch (type) {
    case 'up': return upload
    case 'down': return download
    case 'min': return Math.min(upload, download)
    case 'max': return Math.max(upload, download)
    case 'sum':
    default: return upload + download
  }
}

export function showTrafficProgress(node: NodeData): boolean {
  return node.traffic_limit > 0
}

export function getTrafficUsed(node: NodeData): number {
  const { net_total_up = 0, net_total_down = 0, traffic_limit_type } = node
  return calculateTrafficUsed(net_total_up, net_total_down, traffic_limit_type)
}

export function getTrafficUsedPercentage(node: NodeData): number {
  if (node.traffic_limit <= 0)
    return 0
  const used = getTrafficUsed(node)
  return Math.min((used / node.traffic_limit) * 100, 100)
}

export function getPriceTags(node: NodeData, lang: 'zh-CN' | 'en-US'): PriceTagItem[] {
  const tags: PriceTagItem[] = []
  const days = getDaysUntilExpired(node.expired_at)
  const status = getExpireStatus(node.expired_at)
  const priceText = formatPriceWithCycle(node.price, node.billing_cycle, node.currency, lang)
  if (node.price !== 0)
    tags.push({ text: priceText })
  if (status === 'long_term')
    tags.push({ text: lang === 'zh-CN' ? '长期' : 'Long-term' })
  else if (lang === 'zh-CN')
    tags.push({ text: `${days >= 0 ? '+' : ''}${days}天`, highlight: true })
  else
    tags.push({ text: `${days >= 0 ? '+' : ''}${days}d`, highlight: true })
  return tags
}

export function getRemainingTimeTagClass(node: NodeData): string {
  if (node.price === 0)
    return ''
  return getExpireTextClass(node.expired_at)
}

export function getCustomTags(node: NodeData): string[] {
  return parseTags(node.tags).map(t => t.text)
}

export function formatOfflineTime(node: NodeData): string {
  return formatDateTime(node.time)
}

export function getMemPercentage(node: NodeData): number {
  return (node.ram ?? 0) / (node.mem_total || 1) * 100
}

export function getDiskPercentage(node: NodeData): number {
  return (node.disk ?? 0) / (node.disk_total || 1) * 100
}

export interface TopNodeMetric {
  node: NodeData
  value: number
}

export interface HighLoadMetric {
  label: string
  percentage: number
}

export const HIGH_LOAD_THRESHOLD = 80
export const EXPIRING_SOON_DAYS = 30
export const TRAFFIC_WARNING_THRESHOLD = 80

export function getRealtimeTotalSpeed(node: NodeData): number {
  return (node.net_in || 0) + (node.net_out || 0)
}

export function getConnectionCount(node: NodeData): number {
  return (node.connections || 0) + (node.connections_udp || 0)
}

export function getHighLoadMetrics(node: NodeData, threshold = HIGH_LOAD_THRESHOLD): HighLoadMetric[] {
  if (!node.online)
    return []

  const metrics: HighLoadMetric[] = []
  const cpu = node.cpu || 0
  const memory = getMemPercentage(node)
  const disk = getDiskPercentage(node)

  if (cpu >= threshold)
    metrics.push({ label: 'CPU', percentage: cpu })
  if (memory >= threshold)
    metrics.push({ label: '内存', percentage: memory })
  if (disk >= threshold)
    metrics.push({ label: '硬盘', percentage: disk })

  return metrics
}

export function isHighLoadNode(node: NodeData, threshold = HIGH_LOAD_THRESHOLD): boolean {
  return getHighLoadMetrics(node, threshold).length > 0
}

export function isExpiringNode(node: NodeData, days = EXPIRING_SOON_DAYS): boolean {
  if (node.price === 0 || !node.expired_at)
    return false
  return getDaysUntilExpired(node.expired_at) <= Math.max(1, days)
}

export function isTrafficWarningNode(node: NodeData, threshold = TRAFFIC_WARNING_THRESHOLD): boolean {
  // 无流量上限的节点 getTrafficUsedPercentage 恒为 0，天然不会命中预警
  return getTrafficUsedPercentage(node) >= threshold
}

export function getTopNodeBy(nodes: readonly NodeData[], selector: (node: NodeData) => number): TopNodeMetric | null {
  let topNode: NodeData | null = null
  let topValue = -Infinity

  for (const node of nodes) {
    const value = selector(node)
    if (!Number.isFinite(value))
      continue
    if (value > topValue) {
      topValue = value
      topNode = node
    }
  }

  return topNode ? { node: topNode, value: Math.max(0, topValue) } : null
}
