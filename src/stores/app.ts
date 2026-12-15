import type { PublicSettings } from '@/utils/api'
import type { ByteDecimalsConfig } from '@/utils/helper'
import { useNow, useStorageAsync } from '@vueuse/core'
import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'

export type ThemeMode = 'auto' | 'light' | 'dark'
type Lang = 'zh-CN' | 'en-US'
type NodeViewMode = 'card' | 'compact' | 'list'
type RpcTransportMode = 'websocket' | 'http'
type EarthViewMode = 'earth' | 'earth-stop' | 'maps' | 'cards' | 'hide'
type EarthArcMode = 'visitor' | 'specified' | 'random' | 'mesh'

/** 固定的字节精度配置 */
const BYTE_DECIMALS: ByteDecimalsConfig = {
  B: 0,
  KB: 0,
  MB: 1,
  GB: 1,
  TB: 2,
}

/** Auto 主题模式按访问者本地时间判定：20:00 起到次日 08:00 前为暗色 */
const AUTO_DARK_START_HOUR = 20
const AUTO_LIGHT_START_HOUR = 8

function isValidThemeMode(value: unknown): value is ThemeMode {
  return value === 'auto' || value === 'light' || value === 'dark'
}

function isValidEarthViewMode(value: unknown): value is EarthViewMode {
  return value === 'earth' || value === 'earth-stop' || value === 'maps' || value === 'cards' || value === 'hide'
}

function isValidEarthArcMode(value: unknown): value is EarthArcMode {
  return value === 'visitor' || value === 'specified' || value === 'random' || value === 'mesh'
}

/** 把 0-100 的设置值收敛成 0-1 的比例，非法值回退到 fallback */
function readPercentSetting(raw: unknown, fallback: number): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 && raw <= 100)
    return raw / 100
  return fallback
}

// 主题设置里的秒数：限定在 0.3-20 秒，超出或非法值回退默认
function readSecondsSetting(raw: unknown, fallback: number): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0.3 && raw <= 20)
    return raw
  return fallback
}

// 主题设置里的阈值数：限定在 [min, max]，超出或非法值回退默认
function readThresholdSetting(raw: unknown, fallback: number, min: number, max: number): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= min && raw <= max)
    return raw
  return fallback
}

/** 汇总卡片可选指标；按需求排除 GPU 相关、系统分布、虚拟化 */
export const SUMMARY_CARD_KEYS = [
  'currentTime',
  'memory',
  'disk',
  'remainingValue',
  'totalTraffic',
  'uploadSpeed',
  'downloadSpeed',
  'onlineNodes',
  'offlineNodes',
  'avgCpu',
  'avgLoad',
  'swap',
  'processes',
  'connections',
  'cpuCores',
  'trafficQuota',
  'trafficPeak',
  'uploadPeakNode',
  'downloadPeakNode',
  'connectionPeakNode',
  'highLoadNodes',
  'expiringNodes',
  'trafficWarnings',
  'regionDistribution',
  'monthlyCost',
  'yearlyCost',
] as const

export type SummaryCardKey = typeof SUMMARY_CARD_KEYS[number]

const SUMMARY_CARD_KEY_SET = new Set<string>(SUMMARY_CARD_KEYS)

/** 默认 6 张，与改造前的头部保持一致 */
const DEFAULT_SUMMARY_CARD_ORDER: readonly SummaryCardKey[] = [
  'memory',
  'disk',
  'onlineNodes',
  'totalTraffic',
  'uploadSpeed',
  'downloadSpeed',
]

function isSummaryCardKey(value: string): value is SummaryCardKey {
  return SUMMARY_CARD_KEY_SET.has(value)
}

const useAppStore = defineStore('app', () => {
  const loading = ref<boolean>(true)

  const lang = ref<Lang>('zh-CN')
  const publicSettings = ref<PublicSettings>()
  const nodeSelectedGroup = useStorageAsync<string>('nodeSelectedGroup', 'all', localStorage)
  const isLoggedIn = ref<boolean>(false)
  const connectionError = ref<boolean>(false)

  // 首页滚动位置记忆
  const homeScrollPosition = ref<number>(0)

  // 使用 null 表示未设置，等待主题配置加载后决定
  // （v1.2.8：键名 nodeViewMode → nodeViewModeChoice。旧键废弃——旧版本在首次访问时
  // 把管理端默认值固化进 localStorage，此后管理端改「默认视图模式」对老访客永远不生效；
  // 换键后此处只有访客显式点选才写入，未点选则实时跟随管理端默认。同下方 themeMode 设计）
  const storedViewMode = useStorageAsync<NodeViewMode | null>('nodeViewModeChoice', null, localStorage)
  // 调试模式会话标记：访客本次会话是否手动切换过视图模式（ref 不持久化，F5 自动清零）
  const viewModeSessionOverride = ref(false)

  // 调试模式（v1.2.12）：开启后轮询每次数据更新顺带获取最新主题设置，
  // 设置页改动无需刷新前台即可实时生效。数据更新间隔与 RPC 连接模式不受此开关覆盖
  const debugMode = computed<boolean>(() => {
    const settings = publicSettings.value?.theme_settings
    return settings?.debugMode === true
  })

  // 计算属性：从主题配置获取默认视图模式
  const defaultViewMode = computed<NodeViewMode>(() => {
    const settings = publicSettings.value?.theme_settings
    if (settings && typeof settings.defaultViewMode === 'string') {
      const mode = settings.defaultViewMode
      if (mode === 'card' || mode === 'compact' || mode === 'list') {
        return mode
      }
    }
    return 'card'
  })

  // 调试模式：管理端每次保存导致默认值变化时，清除访客的会话覆盖标记，
  // 让新默认值立即穿透。访客的手动点击只在两次管理员保存之间存活
  watch(defaultViewMode, () => {
    viewModeSessionOverride.value = false
  })

  // 校验视图模式是否为合法值
  function isValidViewMode(value: string | null): value is NodeViewMode {
    return value === 'card' || value === 'compact' || value === 'list'
  }

  // 当前实际使用的视图模式
  const nodeViewMode = computed<NodeViewMode>({
    get: () => {
      // 调试模式：访客本次会话没手动改过 → 跟随管理端最新值；改过 → 用访客的选择
      if (debugMode.value && !viewModeSessionOverride.value)
        return defaultViewMode.value
      // 校验 storedViewMode 是否为合法值，非法值时使用默认值
      if (storedViewMode.value !== null && isValidViewMode(storedViewMode.value)) {
        return storedViewMode.value
      }
      return defaultViewMode.value
    },
    set: (val) => {
      storedViewMode.value = val
      viewModeSessionOverride.value = true
    },
  })

  // 计算属性：从主题配置获取 RPC 连接模式
  const rpcTransportMode = computed<RpcTransportMode>(() => {
    const settings = publicSettings.value?.theme_settings
    if (settings && typeof settings.rpcTransportMode === 'string') {
      const mode = settings.rpcTransportMode
      if (mode === 'websocket' || mode === 'http') {
        return mode
      }
    }
    return 'websocket'
  })

  // 字节格式化精度（固定配置）
  const byteDecimals: ByteDecimalsConfig = { ...BYTE_DECIMALS }

  // 计算属性：公告配置
  const alertEnabled = computed<boolean>(() => {
    const settings = publicSettings.value?.theme_settings
    if (settings && typeof settings.alertEnabled === 'boolean') {
      return settings.alertEnabled
    }
    return false
  })

  const alertTitle = computed<string>(() => {
    const settings = publicSettings.value?.theme_settings
    if (settings && typeof settings.alertTitle === 'string') {
      return settings.alertTitle
    }
    return ''
  })

  const alertContent = computed<string>(() => {
    const settings = publicSettings.value?.theme_settings
    if (settings && typeof settings.alertContent === 'string') {
      return settings.alertContent
    }
    return ''
  })

  const earthViewMode = computed<EarthViewMode>(() => {
    const settings = publicSettings.value?.theme_settings
    if (settings && typeof settings.earthViewMode === 'string' && isValidEarthViewMode(settings.earthViewMode)) {
      return settings.earthViewMode
    }
    return 'earth'
  })

  const visitorInfoCardEnabled = computed<boolean>(() => {
    const settings = publicSettings.value?.theme_settings
    if (settings && typeof settings.visitorInfoCardEnabled === 'boolean') {
      return settings.visitorInfoCardEnabled
    }
    return true
  })

  const visitorCountryCode = ref<string | null>(null)

  // 计算属性：地球连线拓扑模式
  const earthArcMode = computed<EarthArcMode>(() => {
    const settings = publicSettings.value?.theme_settings
    if (settings && typeof settings.earthArcMode === 'string' && isValidEarthArcMode(settings.earthArcMode)) {
      return settings.earthArcMode
    }
    return 'mesh'
  })

  // 计算属性：specified 模式下的中心节点名（精确匹配节点名称）
  const earthArcCenterNode = computed<string>(() => {
    const settings = publicSettings.value?.theme_settings
    if (settings && typeof settings.earthArcCenterNode === 'string') {
      return settings.earthArcCenterNode.trim()
    }
    return ''
  })

  // 计算属性：连线不透明度上限，0 完全透明、1 完全不透明；启用闪烁时即亮起峰值
  const earthArcOpacity = computed<number>(() => {
    const settings = publicSettings.value?.theme_settings
    return readPercentSetting(settings?.earthArcOpacity, 0.6)
  })

  const earthArcBlinkEnabled = computed<boolean>(() => {
    const settings = publicSettings.value?.theme_settings
    if (settings && typeof settings.earthArcBlinkEnabled === 'boolean') {
      return settings.earthArcBlinkEnabled
    }
    return false
  })

  // 计算属性：地球节点上下行速率小浮窗开关（默认开启）
  const earthClusterOverlayEnabled = computed<boolean>(() => {
    const settings = publicSettings.value?.theme_settings
    if (settings && typeof settings.earthClusterOverlayEnabled === 'boolean') {
      return settings.earthClusterOverlayEnabled
    }
    return true
  })

  // 计算属性：未亮起的连线每秒判定一次，命中的概率
  const earthArcBlinkProbability = computed<number>(() => {
    const settings = publicSettings.value?.theme_settings
    return readPercentSetting(settings?.earthArcBlinkProbability, 0.2)
  })

  // 计算属性：连线亮起时长的随机区间下限（秒），默认 0.5
  const earthArcBlinkDurationMin = computed<number>(() => {
    const settings = publicSettings.value?.theme_settings
    return readSecondsSetting(settings?.earthArcBlinkDurationMin, 0.5)
  })

  // 计算属性：连线亮起时长的随机区间上限（秒），默认 2；与下限填反时组件内自动对调
  const earthArcBlinkDurationMax = computed<number>(() => {
    const settings = publicSettings.value?.theme_settings
    return readSecondsSetting(settings?.earthArcBlinkDurationMax, 2)
  })

  // 自定义地球连线色（v1.2.12）：总闸关闭或未填写时返回空字符串，组件回落默认连线色
  const earthArcColorLight = computed<string>(() => {
    const settings = publicSettings.value?.theme_settings
    if (settings?.customEarthArcColorEnabled !== true)
      return ''
    return typeof settings.earthArcColorLight === 'string' ? settings.earthArcColorLight.trim() : ''
  })

  const earthArcColorDark = computed<string>(() => {
    const settings = publicSettings.value?.theme_settings
    if (settings?.customEarthArcColorEnabled !== true)
      return ''
    return typeof settings.earthArcColorDark === 'string' ? settings.earthArcColorDark.trim() : ''
  })

  const hideAdminEntryWhenLoggedOut = computed<boolean>(() => {
    const settings = publicSettings.value?.theme_settings
    if (settings && typeof settings.hideAdminEntryWhenLoggedOut === 'boolean') {
      return settings.hideAdminEntryWhenLoggedOut
    }
    return true
  })

  const disablePageAnimation = computed<boolean>(() => {
    const settings = publicSettings.value?.theme_settings
    if (settings && typeof settings.disablePageAnimation === 'boolean') {
      return settings.disablePageAnimation
    }
    return false
  })

  // ---------- 毛玻璃 v2（v1.2.7）：基础半透明程度与毛玻璃效果分离，头部/节点两组独立 ----------
  // 每组两个键：*BaseOpacity 基础遮罩 0~100（默认 60）；
  // *GlassIntensity 毛玻璃效果 0~100（默认 7，以基础遮罩为起点额外加深不透明度，比例为 25%：
  // 总遮罩 = min(base + frost × 25%, 95%)；模糊/饱和/噪点随 frost 增长）。
  // useGlassEffect 把四个值写成 <html> 上的 --base-* / --frost-* 变量 + data-glass-* 属性，
  // 供 .card-surface-summary / .card-surface-node（main.css）消费。
  // 迁移：旧版保存的是单一 glassIntensity + summaryCardGlass / nodeCardGlass 开关——
  // 新键缺失时按「开关（默认开）? 旧强度 : 0」折算出 frost，base 取默认 60。
  function settingPercent(key: string, fallback: number): number {
    const settings = publicSettings.value?.theme_settings
    const raw = settings ? settings[key] : undefined
    const num = typeof raw === 'number'
      ? raw
      : typeof raw === 'string' && raw.trim() !== ''
        ? Number(raw)
        : Number.NaN
    return Number.isFinite(num) ? Math.min(100, Math.max(0, num)) : fallback
  }

  // 头部组：主页头部统计卡片（含财务详情弹卡）+ 节点详情页文字卡片
  const summaryBaseOpacity = computed<number>(() => settingPercent('summaryBaseOpacity', 60))
  const summaryGlassIntensity = computed<number>(() => {
    const settings = publicSettings.value?.theme_settings
    if (settings && settings.summaryGlassIntensity !== undefined)
      return settingPercent('summaryGlassIntensity', 7)
    const sw = settings && typeof settings.summaryCardGlass === 'boolean' ? settings.summaryCardGlass : true
    return sw ? settingPercent('glassIntensity', 7) : 0
  })

  // 节点组：主页节点列表卡片 + 详情页图表卡片（CPU/内存/磁盘/网络/连接/进程与延迟折线图区）
  const nodeBaseOpacity = computed<number>(() => settingPercent('nodeBaseOpacity', 60))
  const nodeGlassIntensity = computed<number>(() => {
    const settings = publicSettings.value?.theme_settings
    if (settings && settings.nodeGlassIntensity !== undefined)
      return settingPercent('nodeGlassIntensity', 7)
    const sw = settings && typeof settings.nodeCardGlass === 'boolean' ? settings.nodeCardGlass : true
    return sw ? settingPercent('glassIntensity', 7) : 0
  })

  // 三网数值文字（延迟/速率/丢包）是否按三网质量语义色着色。默认开启；关闭=主文字颜色
  const networkQualityTextFollowSemanticColor = computed<boolean>(() => {
    const settings = publicSettings.value?.theme_settings
    if (settings && typeof settings.networkQualityTextFollowSemanticColor === 'boolean') {
      return settings.networkQualityTextFollowSemanticColor
    }
    return false
  })

  // 计算属性：三网延迟显示节点顺序（未配置时返回空数组，保持默认排序）
  const pingNetworkOrder = computed<string[]>(() => {
    const settings = publicSettings.value?.theme_settings
    const raw = settings && typeof settings.pingNetworkOrder === 'string' ? settings.pingNetworkOrder : ''
    const seen = new Set<string>()
    const names: string[] = []

    for (const item of raw.split(',')) {
      const normalized = item.trim()
      if (!normalized || seen.has(normalized))
        continue
      seen.add(normalized)
      names.push(normalized)
    }

    return names
  })

  // 计算属性：头部汇总卡片的显示与顺序，由用户自行填写 key
  const summaryCardOrder = computed<SummaryCardKey[]>(() => {
    const settings = publicSettings.value?.theme_settings
    const raw = settings && typeof settings.summaryCardOrder === 'string' ? settings.summaryCardOrder : ''
    const seen = new Set<SummaryCardKey>()
    const keys: SummaryCardKey[] = []

    for (const item of raw.split(',')) {
      const normalized = item.trim()
      if (!normalized || !isSummaryCardKey(normalized) || seen.has(normalized))
        continue
      seen.add(normalized)
      keys.push(normalized)
    }

    // 整串无效或留空时回到默认 6 张，避免头部整块空白
    return keys.length > 0 ? keys : [...DEFAULT_SUMMARY_CARD_ORDER]
  })

  // 计算属性：离线节点后置（默认顺序下离线节点排到所有节点最后）
  const offlineNodesLast = computed<boolean>(() => {
    const settings = publicSettings.value?.theme_settings
    if (settings && typeof settings.offlineNodesLast === 'boolean') {
      return settings.offlineNodesLast
    }
    return false
  })

  // 计算属性：ICP 备案配置
  const icpEnabled = computed<boolean>(() => {
    const settings = publicSettings.value?.theme_settings
    if (settings && typeof settings.icpEnabled === 'boolean') {
      return settings.icpEnabled
    }
    return false
  })

  const icpNumber = computed<string>(() => {
    const settings = publicSettings.value?.theme_settings
    if (settings && typeof settings.icpNumber === 'string') {
      return settings.icpNumber
    }
    return ''
  })

  const icpUrl = computed<string>(() => {
    const settings = publicSettings.value?.theme_settings
    if (settings && typeof settings.icpUrl === 'string' && settings.icpUrl.trim()) {
      return settings.icpUrl.trim()
    }
    return 'https://beian.miit.gov.cn/'
  })

  // 计算属性：公安备案配置
  const policeEnabled = computed<boolean>(() => {
    const settings = publicSettings.value?.theme_settings
    if (settings && typeof settings.policeEnabled === 'boolean') {
      return settings.policeEnabled
    }
    return false
  })

  const policeNumber = computed<string>(() => {
    const settings = publicSettings.value?.theme_settings
    if (settings && typeof settings.policeNumber === 'string') {
      return settings.policeNumber
    }
    return ''
  })

  const policeUrl = computed<string>(() => {
    const settings = publicSettings.value?.theme_settings
    if (settings && typeof settings.policeUrl === 'string' && settings.policeUrl.trim()) {
      return settings.policeUrl.trim()
    }
    return ''
  })

  // 计算属性：分级总闸（面板「高级自定义 · 自定义分级」开关）。
  // 非 true 时全部分级阈值回到主题默认，面板填写的值不生效
  const customTierThresholdsEnabled = computed<boolean>(() => {
    const settings = publicSettings.value?.theme_settings
    return settings?.customTierThresholdsEnabled === true
  })

  // 计算属性：负载条阈值（百分比）。低于中载阈值为低负载，达到高载阈值为高负载；
  // 两者填反或未保持递增时色阶仍按 if 链工作（部分档位不可达），不额外纠正
  const loadThresholdWarn = computed<number>(() => {
    if (!customTierThresholdsEnabled.value)
      return 60
    const settings = publicSettings.value?.theme_settings
    return readThresholdSetting(settings?.loadThresholdWarn, 60, 1, 99)
  })

  const loadThresholdCrit = computed<number>(() => {
    if (!customTierThresholdsEnabled.value)
      return 80
    const settings = publicSettings.value?.theme_settings
    return readThresholdSetting(settings?.loadThresholdCrit, 80, 1, 100)
  })

  // 计算属性：三网色阶各档上限（延迟毫秒 / 丢包 %）。不超过该档上限即落入该档，
  // 超过最高档（差档上限）为「劣」
  const pingLatencyExcellentMax = computed<number>(() => {
    if (!customTierThresholdsEnabled.value)
      return 30
    const settings = publicSettings.value?.theme_settings
    return readThresholdSetting(settings?.pingLatencyExcellentMax, 30, 1, 10000)
  })

  const pingLatencyFairMax = computed<number>(() => {
    if (!customTierThresholdsEnabled.value)
      return 80
    const settings = publicSettings.value?.theme_settings
    return readThresholdSetting(settings?.pingLatencyFairMax, 80, 1, 10000)
  })

  const pingLatencyMidMax = computed<number>(() => {
    if (!customTierThresholdsEnabled.value)
      return 150
    const settings = publicSettings.value?.theme_settings
    return readThresholdSetting(settings?.pingLatencyMidMax, 150, 1, 10000)
  })

  const pingLatencyWarnMax = computed<number>(() => {
    if (!customTierThresholdsEnabled.value)
      return 240
    const settings = publicSettings.value?.theme_settings
    return readThresholdSetting(settings?.pingLatencyWarnMax, 240, 1, 10000)
  })

  const pingLossExcellentMax = computed<number>(() => {
    if (!customTierThresholdsEnabled.value)
      return 1
    const settings = publicSettings.value?.theme_settings
    return readThresholdSetting(settings?.pingLossExcellentMax, 1, 0, 100)
  })

  const pingLossFairMax = computed<number>(() => {
    if (!customTierThresholdsEnabled.value)
      return 3
    const settings = publicSettings.value?.theme_settings
    return readThresholdSetting(settings?.pingLossFairMax, 3, 0, 100)
  })

  const pingLossMidMax = computed<number>(() => {
    if (!customTierThresholdsEnabled.value)
      return 6
    const settings = publicSettings.value?.theme_settings
    return readThresholdSetting(settings?.pingLossMidMax, 6, 0, 100)
  })

  const pingLossWarnMax = computed<number>(() => {
    if (!customTierThresholdsEnabled.value)
      return 9
    const settings = publicSettings.value?.theme_settings
    return readThresholdSetting(settings?.pingLossWarnMax, 9, 0, 100)
  })

  // 计算属性：自定义背景配置
  const useSvgBackground = computed<boolean>(() => {
    const settings = publicSettings.value?.theme_settings
    // useSvgBackground 和 backgroundEnabled 互斥
    if (settings?.backgroundEnabled === true)
      return false
    if (settings && typeof settings.useSvgBackground === 'boolean') {
      return settings.useSvgBackground
    }
    return false
  })

  const backgroundEnabled = computed<boolean>(() => {
    const settings = publicSettings.value?.theme_settings
    // useSvgBackground 和 backgroundEnabled 互斥
    if (useSvgBackground.value)
      return false
    if (settings && typeof settings.backgroundEnabled === 'boolean') {
      return settings.backgroundEnabled
    }
    // 真默认：自定义背景与 SVG 背景都关闭，使用默认 WebP 背景
    return false
  })

  // 计算属性：平滑滚动（Lenis）开关
  const smoothScrollEnabled = computed<boolean>(() => {
    const settings = publicSettings.value?.theme_settings
    if (settings && typeof settings.smoothScroll === 'boolean') {
      return settings.smoothScroll
    }
    return true
  })

  // 卡片描边（2026-12）：头部 / 节点卡片外圈 1px 细描边，默认开启
  const cardOutlineEnabled = computed<boolean>(() => {
    const settings = publicSettings.value?.theme_settings
    if (settings && typeof settings.cardOutlineEnabled === 'boolean') {
      return settings.cardOutlineEnabled
    }
    return true
  })

  const backgroundType = computed<'image' | 'video'>(() => {
    const settings = publicSettings.value?.theme_settings
    if (settings && typeof settings.backgroundType === 'string') {
      const type = settings.backgroundType
      if (type === 'image' || type === 'video') {
        return type
      }
    }
    return 'image'
  })

  const lightBackgroundUrl = computed<string>(() => {
    const settings = publicSettings.value?.theme_settings
    if (settings && typeof settings.lightBackgroundUrl === 'string') {
      return settings.lightBackgroundUrl.trim()
    }
    // 留空 = 使用主题默认背景图
    return ''
  })

  const darkBackgroundUrl = computed<string>(() => {
    const settings = publicSettings.value?.theme_settings
    if (settings && typeof settings.darkBackgroundUrl === 'string') {
      return settings.darkBackgroundUrl.trim()
    }
    return ''
  })

  const backgroundBlur = computed<number>(() => {
    const settings = publicSettings.value?.theme_settings
    // 背景毛玻璃效果 0~100，与卡片毛玻璃同一公式（Background.vue 换算为模糊与饱和度）
    if (settings && typeof settings.backgroundBlur === 'number' && Number.isFinite(settings.backgroundBlur))
      return Math.min(100, Math.max(0, Math.round(settings.backgroundBlur)))
    return 0
  })

  // 背景遮罩强度按模式分开配置，单向 0-100：浅色=白遮罩提亮（默认 0），深色=黑遮罩压暗（默认 35）；
  // 按当前模式生效的值在 isDark 之后解析（见 resolvedThemeMode 之后）
  const backgroundOverlayLight = computed<number>(() => {
    const settings = publicSettings.value?.theme_settings
    if (settings && typeof settings.backgroundOverlayLight === 'number' && settings.backgroundOverlayLight >= 0 && settings.backgroundOverlayLight <= 100) {
      return settings.backgroundOverlayLight
    }
    return 0
  })

  const backgroundOverlayDark = computed<number>(() => {
    const settings = publicSettings.value?.theme_settings
    if (settings && typeof settings.backgroundOverlayDark === 'number' && settings.backgroundOverlayDark >= 0 && settings.backgroundOverlayDark <= 100) {
      return settings.backgroundOverlayDark
    }
    return 35
  })

  // 故意不把默认视图模式回写进 localStorage：写了就会把管理端的默认值固化在访客本地，
  // 之后管理端改「默认视图模式」对老访客全部失效（v1.2.8 修复：旧版此处的 watch 会回写，
  // 正是「面板选中 compact 后首页毫无变化」的根因）。未显式点选时 getter 实时回落到默认值。

  // 访问者本地存过的主题选择；null 表示从没手动切换过，此时采用管理端设置的默认模式
  const storedThemeMode = useStorageAsync<ThemeMode | null>('themeMode', null, localStorage)

  // 计算属性：管理端配置的默认主题模式
  const defaultThemeMode = computed<ThemeMode>(() => {
    const settings = publicSettings.value?.theme_settings
    if (settings && typeof settings.defaultThemeMode === 'string' && isValidThemeMode(settings.defaultThemeMode)) {
      return settings.defaultThemeMode
    }
    return 'dark'
  })

  // 调试模式会话标记：访客本次会话是否手动切换过主题模式（ref 不持久化，F5 自动清零）
  const themeModeSessionOverride = ref(false)

  // 调试模式：管理端每次保存导致默认主题模式变化时，清除访客的会话覆盖标记
  watch(defaultThemeMode, () => {
    themeModeSessionOverride.value = false
  })

  // 故意不把默认值回写进 localStorage：写了就会把管理端的默认值固化在访问者本地，
  // 之后管理端改设置对老访客全部失效
  const themeMode = computed<ThemeMode>({
    get: () => {
      // 调试模式：访客本次会话没手动改过 → 跟随管理端最新值；改过 → 用访客的选择
      if (debugMode.value && !themeModeSessionOverride.value)
        return defaultThemeMode.value
      return isValidThemeMode(storedThemeMode.value) ? storedThemeMode.value : defaultThemeMode.value
    },
    set: (mode) => {
      storedThemeMode.value = isValidThemeMode(mode) ? mode : null
      themeModeSessionOverride.value = true
    },
  })

  // 每分钟取一次本地时间，跨过 20:00 / 08:00 边界时 auto 模式自动切换，无需刷新页面
  const localClock = useNow({ interval: 60_000 })

  const isAutoDarkByLocalTime = computed(() => {
    const hour = localClock.value.getHours()
    return hour >= AUTO_DARK_START_HOUR || hour < AUTO_LIGHT_START_HOUR
  })

  // 访客 / 管理端 / 自动时钟「请求」的暗色状态
  const requestedDark = computed(() => {
    if (themeMode.value === 'auto')
      return isAutoDarkByLocalTime.value
    return themeMode.value === 'dark'
  })

  // 实际生效的暗色状态（全站 .dark、背景、地球等都读 isDark）。
  // 切换闸门（setThemeSwitchGate，由 useThemeTransition 注册）未注册时立即跟随请求；
  // 注册后由闸门决定何时生效——等目标模式的背景图加载完，再在遮罩下切换，避免卡片先变、背景后变。
  const appliedDark = ref(requestedDark.value)
  const isDark = computed(() => appliedDark.value)

  // 场景层（地球 / 点状地图）的日夜状态：由切换闸门在视图过渡回调里与 isDark 同时翻转，随交叉淡化一起过渡；
  // 闸门未注册时与 isDark 同步
  const sceneDarkState = ref(requestedDark.value)
  const sceneDark = computed(() => sceneDarkState.value)
  // 视图过渡期间暂停地球自转与连线闪烁（旧快照与新画面角度一致，交叉淡化不重影）
  const scenePausedState = ref(false)
  const scenePaused = computed(() => scenePausedState.value)
  function setScenePaused(paused: boolean) {
    scenePausedState.value = paused
  }

  // apply：切换 isDark（卡片、文字、遮罩）；applyScene：切换场景层（地球 / 点状地图配色）
  type ThemeSwitchGate = (targetDark: boolean, apply: () => void, applyScene: () => void) => Promise<void>
  let themeSwitchGate: ThemeSwitchGate | null = null
  let themeSwitching = false

  function setThemeSwitchGate(gate: ThemeSwitchGate | null) {
    themeSwitchGate = gate
  }

  watch(requestedDark, async () => {
    if (themeSwitching)
      return // 过渡进行中：结束后循环会按最新请求补切
    themeSwitching = true
    try {
      while (requestedDark.value !== appliedDark.value) {
        const target = requestedDark.value
        const apply = () => {
          appliedDark.value = target
        }
        const applyScene = () => {
          sceneDarkState.value = target
        }
        if (themeSwitchGate) {
          try {
            await themeSwitchGate(target, apply, applyScene)
          }
          catch (error) {
            console.error('[theme] switch transition failed:', error)
          }
        }
        // 闸门缺失、出错或未调用回调时兜底，保证不会卡在旧模式
        if (appliedDark.value !== target)
          apply()
        if (sceneDarkState.value !== target)
          applyScene()
      }
    }
    finally {
      themeSwitching = false
    }
  })

  const resolvedThemeMode = computed<'light' | 'dark'>(() => isDark.value ? 'dark' : 'light')

  // 计算属性：当前模式生效的背景遮罩强度（浅色/深色分别配置、分别生效）
  const backgroundOverlay = computed<number>(() => isDark.value ? backgroundOverlayDark.value : backgroundOverlayLight.value)

  // 计算属性：当前主题模式下的背景 URL
  const currentBackgroundUrl = computed<string>(() => {
    if (!backgroundEnabled.value) {
      return ''
    }

    if (resolvedThemeMode.value === 'dark') {
      return darkBackgroundUrl.value
    }
    return lightBackgroundUrl.value
  })

  function updateThemeMode(mode?: ThemeMode) {
    if (mode) {
      themeMode.value = isValidThemeMode(mode) ? mode : 'auto'
      return
    }

    const nextMode: Record<ThemeMode, ThemeMode> = {
      auto: 'light',
      light: 'dark',
      dark: 'auto',
    }

    const currentMode = isValidThemeMode(themeMode.value) ? themeMode.value : 'auto'
    themeMode.value = nextMode[currentMode]
  }

  function updateLoginState(loggedIn: boolean) {
    isLoggedIn.value = loggedIn
  }

  return {
    loading,
    themeMode,
    isDark,
    sceneDark,
    scenePaused,
    resolvedThemeMode,
    lang,
    nodeSelectedGroup,
    nodeViewMode,
    defaultViewMode,
    rpcTransportMode,
    byteDecimals,
    alertEnabled,
    alertTitle,
    alertContent,
    earthViewMode,
    visitorInfoCardEnabled,
    visitorCountryCode,
    earthArcMode,
    earthArcCenterNode,
    earthArcOpacity,
    earthArcBlinkEnabled,
    earthClusterOverlayEnabled,
    earthArcBlinkProbability,
    earthArcBlinkDurationMin,
    earthArcBlinkDurationMax,
    earthArcColorLight,
    earthArcColorDark,
    hideAdminEntryWhenLoggedOut,
    disablePageAnimation,
    debugMode,
    summaryBaseOpacity,
    summaryGlassIntensity,
    nodeBaseOpacity,
    nodeGlassIntensity,
    networkQualityTextFollowSemanticColor,
    pingNetworkOrder,
    summaryCardOrder,
    offlineNodesLast,
    icpEnabled,
    icpNumber,
    icpUrl,
    policeEnabled,
    policeNumber,
    policeUrl,
    useSvgBackground,
    backgroundEnabled,
    smoothScrollEnabled,
    cardOutlineEnabled,
    customTierThresholdsEnabled,
    loadThresholdWarn,
    loadThresholdCrit,
    pingLatencyExcellentMax,
    pingLatencyFairMax,
    pingLatencyMidMax,
    pingLatencyWarnMax,
    pingLossExcellentMax,
    pingLossFairMax,
    pingLossMidMax,
    pingLossWarnMax,
    backgroundType,
    lightBackgroundUrl,
    darkBackgroundUrl,
    currentBackgroundUrl,
    backgroundBlur,
    backgroundOverlay,
    isLoggedIn,
    publicSettings,
    connectionError,
    homeScrollPosition,
    updateThemeMode,
    setThemeSwitchGate,
    setScenePaused,
    updateLoginState,
  }
})

export { useAppStore }
