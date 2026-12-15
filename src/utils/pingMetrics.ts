import type { PingMetricTaskStats, PingRecord } from './rpc'
import { getSharedRpc } from './rpc'

interface MetricPoint {
  time: string
  value: number | null
  count?: number
  tags?: Record<string, string>
  tag?: Record<string, string>
}

interface MetricSeries {
  entity_id?: string
  metric_key: 'ping.latency_ms' | 'ping.loss'
  tags?: Record<string, string>
  tag?: Record<string, string>
  downsampled?: boolean
  downsample_algorithm?: string
  points: MetricPoint[]
}

export interface PingBucket extends PingRecord {
  loss?: boolean
  count?: number
  lost?: number
}

export class UnsupportedPingAggregation extends Error {}

interface Samples {
  client: string
  task_id: number
  time: string
  latency?: MetricPoint
  loss?: MetricPoint
}

// 原始样本按单次处理。聚合数据使用 sum，避免依赖不同版本的 avg 是否已排除失败值。
export function mergePingMetrics(series: MetricSeries[], stats: PingMetricTaskStats[], uuid?: string) {
  const buckets = new Map<string, Samples>()
  for (const s of series) {
    const client = s.entity_id ?? uuid
    if (!client)
      continue
    if (s.downsampled && s.downsample_algorithm !== 'sum')
      throw new UnsupportedPingAggregation('主控未返回 Ping 总和')
    for (const p of s.points ?? []) {
      const taskId = Number(p.tags?.task_id ?? s.tags?.task_id ?? p.tag?.task_id ?? s.tag?.task_id)
      if (!Number.isInteger(taskId) || p.value === null || !Number.isFinite(p.value))
        continue
      if (s.downsampled && !Number.isSafeInteger(p.count))
        throw new UnsupportedPingAggregation('主控未返回 Ping 样本数')
      const key = `${client}:${taskId}:${p.time}`
      const samples: Samples = buckets.get(key) ?? { client, task_id: taskId, time: p.time }
      if (s.metric_key === 'ping.loss')
        samples.loss = p
      else
        samples.latency = p
      buckets.set(key, samples)
    }
  }

  const records: PingBucket[] = []
  const totals = new Map<string, { sum: number, valid: number }>()
  for (const { client, task_id, time, latency, loss } of buckets.values()) {
    const count = latency?.count ?? loss?.count ?? 1
    const lost = loss?.value ?? (latency?.value === -1 && count === 1 ? 1 : 0)
    if (!Number.isInteger(lost) || lost < 0 || lost > count || count <= 0
      || (loss?.count !== undefined && loss.count !== count)) {
      continue
    }
    const valid = count - lost
    // 每次失败在延迟总和中贡献 -1。全丢包保留断点和丢包标记。
    const sum = (latency?.value ?? 0) + lost
    if (valid && (latency?.value == null || sum < 0))
      continue
    records.push({ client, task_id, time, count, lost, loss: lost > 0, value: valid ? sum / valid : -1 })
    const key = `${client}:${task_id}`
    const total = totals.get(key) ?? { sum: 0, valid: 0 }
    if (valid) {
      total.sum += sum
      total.valid += valid
    }
    totals.set(key, total)
  }

  return {
    records,
    stats: stats.map((stat) => {
      const total = totals.get(`${stat.entity_id ?? uuid}:${stat.task_id}`)
      if (!total)
        return stat
      return { ...stat, avg: total.valid ? total.sum / total.valid : undefined }
    }),
  }
}

export async function fetchPingMetrics(hours: number, uuid?: string) {
  const rpc = getSharedRpc()
  const [metrics, stats] = await Promise.all([
    rpc.getClient().call<{ series: MetricSeries[] }>('public:queryMetrics', {
      metric_keys: ['ping.latency_ms', 'ping.loss'],
      entity_id: uuid,
      hours,
      downsample: true,
      max_points: 500,
      aggregation: 'sum',
    }),
    rpc.getPingMetricStats(hours, uuid),
  ])
  return mergePingMetrics(metrics?.series ?? [], stats?.stats ?? [], uuid)
}
