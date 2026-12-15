<script setup lang="ts">
import type { Arc, COBEOptions, Globe, Marker } from 'cobe'
import type { ComponentPublicInstance } from 'vue'
import type { NodeData } from '@/stores/nodes'
import { Icon } from '@iconify/vue'
import {
  useDocumentVisibility,
  useElementSize,
  useElementVisibility,
  useMediaQuery,
  useRafFn,
} from '@vueuse/core'
// cobe 已被本地补丁改造以支持逐条 arc 透明度，详见 patches/README.md
import createGlobe from 'cobe'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useAppStore } from '@/stores/app'
import { useNodesStore } from '@/stores/nodes'
import { getCoordByCode, getCountryCodeFromRegion } from '@/utils/geoHelper'
import { formatBytesPerSecondSplit } from '@/utils/helper'

const props = defineProps<{
  nodes?: NodeData[]
}>()

const appStore = useAppStore()
const nodesStore = useNodesStore()

const displayNodes = computed(() => props.nodes ?? nodesStore.earthNodes)

const containerRef = ref<HTMLDivElement>()
const canvasRef = ref<HTMLCanvasElement>()
const { width: containerWidth, height: containerHeight } = useElementSize(containerRef)

const documentVisibility = useDocumentVisibility()
const elementVisible = useElementVisibility(containerRef)
const shouldRender = computed(() => documentVisibility.value === 'visible' && elementVisible.value)
const shouldAutoRotate = computed(() => appStore.earthViewMode !== 'earth-stop')

let globe: Globe | null = null
const INITIAL_THETA = 0.22
const MIN_THETA = -0.65
const MAX_THETA = 0.65
const CHINA_COORD = getCoordByCode('CN') ?? [35.8617, 104.1954]
const DEFAULT_PHI = normalizePhi(-Math.PI / 2 - CHINA_COORD[1] * Math.PI / 180)
const GLOBE_RADIUS = 0.8
const GLOBE_SCALE = 1
const MARKER_ELEVATION = 0
let phi = DEFAULT_PHI
let targetPhi = phi
let theta = INITIAL_THETA
let targetTheta = INITIAL_THETA
let isPointerDown = false
let lastPointerX = 0
let lastPointerY = 0
let staticRedrawUntil = 0

const BASE_ARC_WIDTH = 1.04
// 桌面端连线细 30%，移动端细 20%（在 BASE 上乘算；BASE 1.04 = 0.8 × 1.3，即整体加粗 30%）
const DESKTOP_ARC_WIDTH_SCALE = 0.7
const MOBILE_ARC_WIDTH_SCALE = 0.8
const ARC_BLINK_ROLL_INTERVAL_MS = 1000
// 亮起时长区间从主题设置读取（earthArcBlinkDurationMin / Max，单位秒，默认 0.5-5）
const ARC_BLINK_FADE_MS = 400

function nowMs(): number {
  return typeof performance === 'undefined' ? Date.now() : performance.now()
}

function normalizePhi(value: number): number {
  const circle = Math.PI * 2
  let next = value % circle
  if (next <= -Math.PI)
    next += circle
  if (next > Math.PI)
    next -= circle
  return next
}

function clampTheta(value: number): number {
  return Math.min(Math.max(value, MIN_THETA), MAX_THETA)
}

function resetStoppedView() {
  phi = DEFAULT_PHI
  targetPhi = DEFAULT_PHI
  theta = INITIAL_THETA
  targetTheta = INITIAL_THETA
}

function triggerStaticRedrawWindow(duration = 1500) {
  staticRedrawUntil = nowMs() + duration
}

function shouldKeepStaticRedraw(): boolean {
  return nowMs() < staticRedrawUntil
}

// 减少高采样导致的性能问题
function getCappedDpr(): number {
  if (typeof window === 'undefined')
    return 1
  return Math.min(window.devicePixelRatio || 1, 2)
}

interface RegionCluster {
  code: string
  coord: [number, number]
  servers: number
  onlineServers: number
}

function clusterKey(c: RegionCluster) {
  return `${c.code}:${c.servers}:${c.onlineServers}`
}

interface RegionRate {
  up: number
  down: number
}

// 节点按地区聚合
const regionClusters = computed<RegionCluster[]>(() => {
  const map = new Map<string, RegionCluster>()
  for (const node of displayNodes.value) {
    const code = getCountryCodeFromRegion(node.region)
    if (!code)
      continue
    const coord = getCoordByCode(code)
    if (!coord)
      continue

    let entry = map.get(code)
    if (!entry) {
      entry = { code, coord, servers: 0, onlineServers: 0 }
      map.set(code, entry)
    }
    entry.servers += 1
    if (node.online)
      entry.onlineServers += 1
  }
  return Array.from(map.values()).sort((a, b) => b.servers - a.servers)
})

const regionRates = computed<Map<string, RegionRate>>(() => {
  const map = new Map<string, RegionRate>()
  for (const node of displayNodes.value) {
    if (!node.online)
      continue
    const code = getCountryCodeFromRegion(node.region)
    if (!code)
      continue
    let entry = map.get(code)
    if (!entry) {
      entry = { up: 0, down: 0 }
      map.set(code, entry)
    }
    entry.up += node.net_out || 0
    entry.down += node.net_in || 0
  }
  return map
})

const arcsEnabled = computed(() => appStore.visitorInfoCardEnabled && appStore.visitorCountryCode != null)
const userCoord = computed<[number, number] | null>(() => {
  if (!appStore.visitorInfoCardEnabled)
    return null
  return getCoordByCode(appStore.visitorCountryCode)
})

const clusterOverlayEls = new Map<string, HTMLDivElement>()
const clusterOverlayRefBinders = new Map<string, (el: Element | ComponentPublicInstance | null) => void>()

function coordToGlobePoint([lat, lon]: [number, number]): [number, number, number] {
  const latRad = lat * Math.PI / 180
  const lonRad = lon * Math.PI / 180 - Math.PI
  const cosLat = Math.cos(latRad)
  return [
    -cosLat * Math.cos(lonRad),
    Math.sin(latRad),
    cosLat * Math.sin(lonRad),
  ]
}

function getRenderSize() {
  const width = containerWidth.value || canvasRef.value?.clientWidth || 320
  const height = containerHeight.value || canvasRef.value?.clientHeight || width
  return { width, height }
}

// iOS Safari 对 cobe 内部 marker anchor 的 DOM/style 行为不稳定，
// overlay 改为组件内自行投影定位，避免回落到容器左上角。
function syncClusterOverlayPosition(cluster: RegionCluster, el: HTMLDivElement) {
  const { width, height } = getRenderSize()
  if (width <= 0 || height <= 0) {
    el.style.opacity = '0'
    el.style.filter = 'blur(20px)'
    return
  }

  const aspect = width / height
  const cosTheta = Math.cos(theta)
  const sinTheta = Math.sin(theta)
  const cosPhi = Math.cos(phi)
  const sinPhi = Math.sin(phi)
  const markerRadius = GLOBE_RADIUS + MARKER_ELEVATION
  const visibleThreshold = GLOBE_RADIUS * GLOBE_RADIUS
  const [baseX, baseY, baseZ] = coordToGlobePoint(cluster.coord)
  const x = baseX * markerRadius
  const y = baseY * markerRadius
  const z = baseZ * markerRadius
  const screenX = cosPhi * x + sinPhi * z
  const screenY = sinPhi * sinTheta * x + cosTheta * y - cosPhi * sinTheta * z
  const visible = (
    -sinPhi * cosTheta * x + sinTheta * y + cosPhi * cosTheta * z >= 0
    || screenX * screenX + screenY * screenY >= visibleThreshold
  )
  const xPx = ((screenX / aspect) * GLOBE_SCALE + 1) * width / 2
  const yPx = ((-screenY) * GLOBE_SCALE + 1) * height / 2

  el.style.transform = `translate3d(${xPx}px, ${yPx}px, 0)`
  el.style.opacity = visible ? '1' : '0'
  el.style.filter = visible ? 'blur(0px)' : 'blur(20px)'
}

function syncClusterOverlayPositions() {
  for (const cluster of regionClusters.value) {
    const el = clusterOverlayEls.get(cluster.code)
    if (!el)
      continue
    syncClusterOverlayPosition(cluster, el)
  }
}

function setClusterOverlayEl(code: string, el: Element | ComponentPublicInstance | null) {
  if (el instanceof HTMLDivElement) {
    el.style.willChange = 'transform, opacity, filter'
    clusterOverlayEls.set(code, el)

    const cluster = regionClusters.value.find(item => item.code === code)
    if (cluster) {
      syncClusterOverlayPosition(cluster, el)
    }
    else {
      el.style.opacity = '0'
      el.style.filter = 'blur(20px)'
    }
    return
  }

  clusterOverlayEls.delete(code)
}

function bindClusterOverlayRef(code: string): (el: Element | ComponentPublicInstance | null) => void {
  const existingBinder = clusterOverlayRefBinders.get(code)
  if (existingBinder)
    return existingBinder

  const binder = (el: Element | ComponentPublicInstance | null) => setClusterOverlayEl(code, el)
  clusterOverlayRefBinders.set(code, binder)
  return binder
}

const markers = computed<Marker[]>(() => {
  return regionClusters.value.map(cluster => ({
    location: cluster.coord,
    size: 0, // 不渲染圆点
  }))
})

// hex 解析用正则提升到模块作用域，避免每次调用重复编译（e18e/prefer-static-regex）
const HEX_LONG_RE = /^#([0-9a-f]{6})$/i
const HEX_SHORT_RE = /^#([0-9a-f]{3})$/i

// 把 hex 颜色解析为 cobe 需要的 0~1 RGB 三元组；非法/非 hex 返回 null（回落默认连线色）。
// 面板取色器只产出 hex，这里不再支持其它 CSS 颜色写法
function hexToRgb01(hex: string): [number, number, number] | null {
  const trimmed = hex.trim()
  const long = HEX_LONG_RE.exec(trimmed)?.[1]
  if (long !== undefined) {
    const n = Number.parseInt(long, 16)
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
  }
  const short = HEX_SHORT_RE.exec(trimmed)?.[1]
  if (short !== undefined) {
    const r = Number.parseInt(short.charAt(0) + short.charAt(0), 16)
    const g = Number.parseInt(short.charAt(1) + short.charAt(1), 16)
    const b = Number.parseInt(short.charAt(2) + short.charAt(2), 16)
    return [r / 255, g / 255, b / 255]
  }
  return null
}

// 默认连线色（面板色卡与兜底共用）：浅色 #0880a6、深色 #40c7e6
const DEFAULT_ARC_COLOR_LIGHT: [number, number, number] = [0.03, 0.50, 0.65]
const DEFAULT_ARC_COLOR_DARK: [number, number, number] = [0.25, 0.78, 0.90]

const themeColors = computed(() => {
  if (appStore.sceneDark) {
    return {
      dark: 1,
      // 墨冰夜间观感：点阵更亮、光环偏冰青
      mapBrightness: 8,
      diffuse: 0.5,
      baseColor: [0.95, 0.95, 0.98] as [number, number, number],
      markerColor: [0.13, 0.83, 0.93] as [number, number, number],
      glowColor: [0.15, 0.50, 0.68] as [number, number, number],
      // 自定义地球连线色（v1.2.12）：总闸开启且填了合法 hex 时生效，否则用默认色
      arcColor: hexToRgb01(appStore.earthArcColorDark) ?? DEFAULT_ARC_COLOR_DARK,
    }
  }
  return {
    dark: 0,
    mapBrightness: 6,
    diffuse: 1.2,
    baseColor: [1, 1, 1] as [number, number, number],
    markerColor: [0.02, 0.71, 0.83] as [number, number, number],
    glowColor: [0.58, 0.86, 0.93] as [number, number, number],
    arcColor: hexToRgb01(appStore.earthArcColorLight) ?? DEFAULT_ARC_COLOR_LIGHT,
  }
})

interface NodePoint {
  uuid: string
  name: string
  coord: [number, number]
}

interface ArcEntry {
  id: string
  from: [number, number]
  to: [number, number]
}

const isDesktopViewport = useMediaQuery('(min-width: 768px)')
const arcWidth = computed(
  () => BASE_ARC_WIDTH * (isDesktopViewport.value ? DESKTOP_ARC_WIDTH_SCALE : MOBILE_ARC_WIDTH_SCALE),
)

// 只有能解析出坐标的节点才能参与连线
const nodePoints = computed<NodePoint[]>(() => {
  const points: NodePoint[] = []
  for (const node of displayNodes.value) {
    const code = getCountryCodeFromRegion(node.region)
    if (!code)
      continue
    const coord = getCoordByCode(code)
    if (!coord)
      continue
    points.push({ uuid: node.uuid, name: node.name, coord })
  }
  return points
})

const specifiedCenterUuid = computed<string | null>(() => {
  const name = appStore.earthArcCenterNode
  if (!name)
    return null
  return nodePoints.value.find(point => point.name === name)?.uuid ?? null
})

// 随机中心在节点集合变化后保持不动，否则每次数据刷新都会重抽导致连线抖动
const randomCenterUuid = ref<string | null>(null)

watch(nodePoints, (points) => {
  if (randomCenterUuid.value && points.some(point => point.uuid === randomCenterUuid.value))
    return
  const picked = points[Math.floor(Math.random() * points.length)]
  randomCenterUuid.value = picked ? picked.uuid : null
}, { immediate: true })

// 同一国家/地区的节点共用同一份坐标（COORD_MAP 单一来源），据此做两条约束：
// 1) 端点相同的「自连线」会退化成直上直下的竖线，毫无信息量 —— 直接剔除；
// 2) 同一对地区的多条连线视觉上完全重叠，透明闪烁模式下会叠加出怪异效果 —— 去重，
//    任意两个地区之间最多一条线。
function coordPairKey(a: [number, number], b: [number, number]): string | null {
  if (a[0] === b[0] && a[1] === b[1])
    return null
  const [first, second] = (a[0] < b[0] || (a[0] === b[0] && a[1] < b[1])) ? [a, b] : [b, a]
  return `${first[0]},${first[1]}|${second[0]},${second[1]}`
}

function dedupeArcEntries(raw: ArcEntry[]): ArcEntry[] {
  const seen = new Set<string>()
  const entries: ArcEntry[] = []
  for (const entry of raw) {
    const key = coordPairKey(entry.from, entry.to)
    if (key == null || seen.has(key))
      continue
    seen.add(key)
    entries.push(entry)
  }
  return entries
}

const arcEntries = computed<ArcEntry[]>(() => {
  const mode = appStore.earthArcMode

  if (mode === 'visitor') {
    const clusters = regionClusters.value
    const user = userCoord.value
    if (!arcsEnabled.value || !user || clusters.length === 0)
      return []
    // 访客所在国家本身也是地区之一时，该地区的自连线会被 dedupe 剔除
    return dedupeArcEntries(clusters.map(cluster => ({
      id: `visitor-${cluster.code}`,
      from: cluster.coord,
      to: user,
    })))
  }

  const points = nodePoints.value
  if (points.length === 0)
    return []

  if (mode === 'mesh') {
    const entries: ArcEntry[] = []
    for (let i = 0; i < points.length; i++) {
      for (let j = i + 1; j < points.length; j++) {
        const left = points[i]!
        const right = points[j]!
        entries.push({ id: `mesh-${left.uuid}-${right.uuid}`, from: left.coord, to: right.coord })
      }
    }
    return dedupeArcEntries(entries)
  }

  const centerUuid = mode === 'specified' ? specifiedCenterUuid.value : randomCenterUuid.value
  const center = points.find(point => point.uuid === centerUuid)
  // 指定模式下节点名写错时不猜、不回退，直接不连线
  if (!center)
    return []

  return dedupeArcEntries(points
    .filter(point => point.uuid !== center.uuid)
    .map(point => ({ id: `center-${point.uuid}`, from: point.coord, to: center.coord })))
})

// 端点也计入签名：visitor 模式下访客坐标变化不会改变 id，只比对 id 会漏掉重传
const arcGeometrySignature = computed(() => arcEntries.value
  .map(entry => `${entry.id}|${entry.from}|${entry.to}`)
  .join(';'))

interface ArcBlinkState {
  start: number
  duration: number
  nextRollAt: number
}

const arcBlinkStates = new Map<string, ArcBlinkState>()
let arcBlinkActive = false

function arcEnvelope(state: ArcBlinkState, now: number): number {
  if (state.start < 0)
    return 0

  const elapsed = now - state.start
  // 淡入淡出从亮起总时长里切出来，保证整段视觉时长严格等于抽中的区间时长
  const fade = Math.min(ARC_BLINK_FADE_MS, state.duration / 3)
  if (elapsed < fade)
    return elapsed / fade
  if (elapsed > state.duration - fade)
    return Math.max(0, (state.duration - elapsed) / fade)
  return 1
}

// 从主题设置的区间内随机抽一次亮起总时长；下限/上限填反时自动对调，区间退化成单点也允许
function rollBlinkDurationMs(): number {
  const minMs = appStore.earthArcBlinkDurationMin * 1000
  const maxMs = appStore.earthArcBlinkDurationMax * 1000
  const lo = Math.min(minMs, maxMs)
  const hi = Math.max(minMs, maxMs)
  return lo + Math.random() * (hi - lo)
}

function tickArcBlink(now: number): boolean {
  let active = false

  for (const entry of arcEntries.value) {
    let state = arcBlinkStates.get(entry.id)
    if (!state) {
      state = { start: -1, duration: 0, nextRollAt: now + ARC_BLINK_ROLL_INTERVAL_MS }
      arcBlinkStates.set(entry.id, state)
    }

    if (state.start >= 0 && now - state.start >= state.duration) {
      state.start = -1
      state.nextRollAt = now + ARC_BLINK_ROLL_INTERVAL_MS
    }

    // 亮起期间不判定
    if (state.start < 0 && now >= state.nextRollAt) {
      state.nextRollAt = now + ARC_BLINK_ROLL_INTERVAL_MS
      if (Math.random() < appStore.earthArcBlinkProbability) {
        state.start = now
        state.duration = rollBlinkDurationMs()
      }
    }

    if (state.start >= 0)
      active = true
  }

  return active
}

// cobe 打过补丁后支持逐条真实 alpha（缘由见 patches/README.md）。
// earthArcOpacity 是亮起时的峰值：不闪烁时即固定不透明度，
// 闪烁时在 [0, peak] 之间渐变，熄灭态恒为完全透明。
function arcAlpha(id: string, now: number): number {
  const peak = appStore.earthArcOpacity
  if (!appStore.earthArcBlinkEnabled)
    return peak

  const state = arcBlinkStates.get(id)
  if (!state)
    return 0
  return peak * arcEnvelope(state, now)
}

function buildArcs(now = nowMs()): Arc[] {
  const colors = themeColors.value
  return arcEntries.value.map(entry => ({
    id: entry.id,
    from: entry.from,
    to: entry.to,
    // 补丁后着色器不再回退到全局 arcColor，每条 arc 必须自带 color，否则渲染成黑色
    color: colors.arcColor,
    opacity: arcAlpha(entry.id, now),
  }))
}

function pushArcs(now = nowMs()) {
  globe?.update({ arcs: buildArcs(now) })
}

// cobe 把 arcWidth 烘焙进 arc 缓冲，且 update() 内部 arcs 上传早于 arcWidth 赋值，
// 所以改线宽必须拆成两次调用，否则新宽度不会生效。
function pushArcGeometry() {
  if (!globe)
    return
  globe.update({ arcWidth: arcWidth.value })
  pushArcs()
}

const { pause: pauseArcRaf, resume: resumeArcRaf } = useRafFn(
  () => {
    if (!globe)
      return
    const now = nowMs()
    const active = tickArcBlink(now)
    // 熄灭当帧也要重传一次，把连线还原到基准透明度
    if (active || arcBlinkActive)
      pushArcs(now)
    arcBlinkActive = active
  },
  { immediate: false },
)

function syncArcRafState() {
  if (globe && shouldRender.value && !appStore.scenePaused && appStore.earthArcBlinkEnabled && arcEntries.value.length > 0) {
    resumeArcRaf()
    return
  }
  pauseArcRaf()
  arcBlinkActive = false
}

function buildInitialOptions(): COBEOptions {
  const colors = themeColors.value
  const { width, height } = getRenderSize()
  return {
    devicePixelRatio: getCappedDpr(),
    width,
    height,
    phi,
    theta,
    dark: colors.dark,
    diffuse: colors.diffuse,
    mapSamples: 10000, // 地图采样点数，默认 16000
    mapBrightness: colors.mapBrightness,
    baseColor: colors.baseColor,
    markerColor: colors.markerColor,
    glowColor: colors.glowColor,
    markers: markers.value,
    arcs: buildArcs(),
    arcColor: colors.arcColor,
    arcWidth: arcWidth.value,
    arcHeight: 0.4,
    markerElevation: MARKER_ELEVATION,
  }
}

function updateGlobeFrame() {
  if (!globe)
    return
  const { width, height } = getRenderSize()
  globe.update({ phi, theta, width, height })
  syncClusterOverlayPositions()
}

// phi 收敛/静止时整帧跳过 globe.update，WebGL + overlay 位置更新双双归零
const ORIENTATION_IDLE_EPSILON = 1e-5
// 自转时间驱动：原 0.002 rad/帧（60fps 基准）≈ 0.12 rad/s。
// 按帧递增会让转速随设备帧率漂移（144Hz 快 2.4 倍），改为按真实帧间隔积分。
const AUTO_ROTATE_RAD_PER_MS = (0.002 * 60) / 1000
// 帧间隔上限：标签页切走再回来、长任务卡顿时不让地球猛跳一格
const AUTO_ROTATE_MAX_FRAME_DELTA_MS = 100
let lastAutoRotateTickMs = 0
const { pause: pauseRaf, resume: resumeRaf } = useRafFn(
  () => {
    if (!globe)
      return
    const prevPhi = phi
    const prevTheta = theta
    if (!isPointerDown && shouldAutoRotate.value) {
      const now = nowMs()
      const deltaMs = lastAutoRotateTickMs
        ? Math.min(now - lastAutoRotateTickMs, AUTO_ROTATE_MAX_FRAME_DELTA_MS)
        : 0
      lastAutoRotateTickMs = now
      targetPhi += AUTO_ROTATE_RAD_PER_MS * deltaMs
    }
    else {
      // 暂停/拖拽期间清零计时，恢复后首帧 delta 从 0 起算
      lastAutoRotateTickMs = 0
    }
    phi += (targetPhi - phi) * 1
    theta += (targetTheta - theta) * 1
    if (
      Math.abs(phi - prevPhi) < ORIENTATION_IDLE_EPSILON
      && Math.abs(theta - prevTheta) < ORIENTATION_IDLE_EPSILON
    ) {
      if (!shouldAutoRotate.value && shouldKeepStaticRedraw())
        updateGlobeFrame()
      return
    }
    updateGlobeFrame()
  },
  { immediate: false }, // , fpsLimit: 30
)

function syncRafState() {
  if (!globe)
    return

  // 日夜切换的视图过渡期间暂停自转（appStore.scenePaused）：旧画面快照与实时新画面里的地球角度一致，
  // 交叉淡化时只有颜色在变，不会出现两个错位地球的重影
  if (shouldRender.value && !appStore.scenePaused && (shouldAutoRotate.value || isPointerDown)) {
    resumeRaf()
    return
  }

  pauseRaf()
  if (shouldRender.value)
    updateGlobeFrame()
}

function startGlobe() {
  if (!canvasRef.value)
    return
  if (appStore.earthViewMode === 'earth-stop') {
    resetStoppedView()
    triggerStaticRedrawWindow()
  }
  globe = createGlobe(canvasRef.value, buildInitialOptions())
  syncClusterOverlayPositions()
  // 静止地球没有自转帧，首帧需要在实际尺寸稳定后主动重绘一次。
  requestAnimationFrame(() => {
    updateGlobeFrame()
  })
  // documentVisibility 同步可读；useElementVisibility 需等 IntersectionObserver 首回调
  // 先按"前台"启动，若实际不可见，shouldRender 的 watch 会在下一帧 pause
  syncRafState()
  syncArcRafState()
}

// cobe 不会清理自己创建的 wrapper，这里手动收尾。
function stopGlobe() {
  pauseRaf()
  pauseArcRaf()
  globe?.destroy()
  globe = null
  if (canvasRef.value && containerRef.value) {
    const cobeWrapper = canvasRef.value.parentElement
    if (cobeWrapper && cobeWrapper !== containerRef.value) {
      // 必须放回原位（模板里 canvas 是第一个子节点），不能 appendChild：
      // 挪到末尾会让 canvas 排在覆盖层之后，重建 globe 时地球就盖住国旗和速率标签
      containerRef.value.prepend(canvasRef.value)
      cobeWrapper.remove()
    }
  }
}

onMounted(() => {
  startGlobe()
})

onBeforeUnmount(() => {
  stopGlobe()
})

// 切换主题时重建 globe
// 切换日夜：直接把新配色推给运行中的 globe（cobe 的 update 会立即重绘一帧），不再销毁重建 WebGL——
// 重建要占住主线程几百毫秒。连线颜色在上传时就写进缓冲（见 patches），需用新颜色重新上传一次
watch(() => appStore.sceneDark, () => {
  if (!globe)
    return
  const colors = themeColors.value
  const { width, height } = getRenderSize()
  globe.update({
    dark: colors.dark,
    mapBrightness: colors.mapBrightness,
    diffuse: colors.diffuse,
    baseColor: colors.baseColor,
    markerColor: colors.markerColor,
    glowColor: colors.glowColor,
    arcColor: colors.arcColor,
    phi,
    theta,
    width,
    height,
  })
  pushArcs()
  syncClusterOverlayPositions()
})

// 视图过渡期间暂停 / 恢复自转与连线闪烁；清零自转计时，恢复后从同一角度继续，不跳帧
watch(() => appStore.scenePaused, () => {
  lastAutoRotateTickMs = 0
  syncRafState()
  syncArcRafState()
})

watch(
  [containerWidth, containerHeight],
  ([width, height]) => {
    if (!globe || width <= 0 || height <= 0)
      return
    updateGlobeFrame()
  },
)

watch(
  () => appStore.earthViewMode,
  (mode) => {
    if (mode === 'earth-stop')
      resetStoppedView()
    triggerStaticRedrawWindow()
    syncRafState()
  },
)

watch(
  () => regionClusters.value.map(clusterKey).join(','),
  async () => {
    if (!globe)
      return
    globe.update({ markers: markers.value })
    await nextTick()
    syncClusterOverlayPositions()
    if (!shouldAutoRotate.value)
      triggerStaticRedrawWindow(600)
  },
)

// 拓扑或基准外观变化：清掉旧闪烁状态重传一次，再按新设置决定闪烁 RAF 是否运行
watch(
  [
    arcGeometrySignature,
    () => appStore.earthArcOpacity,
    () => appStore.earthArcBlinkEnabled,
    () => appStore.earthArcColorLight,
    () => appStore.earthArcColorDark,
  ],
  () => {
    arcBlinkStates.clear()
    arcBlinkActive = false
    pushArcs()
    syncArcRafState()
    if (!shouldAutoRotate.value)
      triggerStaticRedrawWindow(600)
  },
)

watch(isDesktopViewport, () => {
  pushArcGeometry()
})

watch(shouldRender, () => {
  if (!globe)
    return
  syncRafState()
  syncArcRafState()
})

function onPointerDown(e: PointerEvent) {
  isPointerDown = true
  lastPointerX = e.clientX
  lastPointerY = e.clientY
  const target = e.currentTarget as HTMLElement
  target.setPointerCapture(e.pointerId)
  syncRafState()
}
function onPointerMove(e: PointerEvent) {
  if (!isPointerDown)
    return
  const deltaX = e.clientX - lastPointerX
  const deltaY = e.clientY - lastPointerY
  lastPointerX = e.clientX
  lastPointerY = e.clientY
  targetPhi += deltaX / 200
  targetTheta = clampTheta(targetTheta + deltaY / 300)
}
function onPointerUp(e: PointerEvent) {
  isPointerDown = false
  const target = e.currentTarget as HTMLElement
  if (target.hasPointerCapture(e.pointerId))
    target.releasePointerCapture(e.pointerId)
  syncRafState()
}

const totalServers = computed(() => displayNodes.value.length)
const onlineServers = computed(() => displayNodes.value.filter(node => node.online).length)
const offlineServers = computed(() => totalServers.value - onlineServers.value)

function rateFor(code: string): RegionRate {
  return regionRates.value.get(code) ?? { up: 0, down: 0 }
}

function formatRate(bytesPerSec: number): string {
  const { value, unit } = formatBytesPerSecondSplit(bytesPerSec, appStore.byteDecimals)
  return `${value} ${unit}`
}
</script>

<template>
  <div ref="containerRef" class="relative aspect-square w-full max-w-md mx-auto -translate-y-6 md:-translate-y-12">
    <canvas
      ref="canvasRef"
      class="earth-globe-canvas absolute inset-0 z-0 w-full h-full select-none touch-none cursor-grab active:cursor-grabbing"
      @pointerdown="onPointerDown" @pointermove="onPointerMove" @pointerup="onPointerUp" @pointercancel="onPointerUp"
    />

    <template v-for="cluster in regionClusters" :key="cluster.code">
      <div
        :ref="bindClusterOverlayRef(cluster.code)"
        class="absolute left-0 z-1 pointer-events-none rounded transition-[opacity,filter] duration-500"
        :class="appStore.earthClusterOverlayEnabled ? '-top-7.5 glass-blur-summary' : '-top-2'"
      >
        <!-- max-w-none 必须保留：关闭速率浮窗后外层 div 无文档流内容收缩为 0 宽，
             preflight 的 img{max-width:100%} 会把国旗钳成 0 宽而消失 -->
        <img
          :src="`/assets/flags/${cluster.code}.svg`" :alt="cluster.code"
          class="size-4 block absolute z-1 max-w-none"
          :class="appStore.earthClusterOverlayEnabled ? '-bottom-2 -left-2' : '-left-2'"
        >
        <div
          v-if="appStore.earthClusterOverlayEnabled"
          class="relative z-2 bg-background/60 rounded py-0.5 px-1 text-xs zoom-80 items-start justify-center text-nowrap"
        >
          <div class="text-uplink flex flex-row items-center gap-0.5">
            <Icon icon="tabler:chevron-up" width="12" height="12" /> {{ formatRate(rateFor(cluster.code).up) }}
          </div>
          <div class="text-downlink flex flex-row items-center gap-0.5">
            <Icon icon="tabler:chevron-down" width="12" height="12" /> {{ formatRate(rateFor(cluster.code).down) }}
          </div>
        </div>
      </div>
    </template>

    <div
      v-if="totalServers > 0"
      class="absolute top-6 md:top-12 left-0 z-1 text-[10px] text-muted-foreground pointer-events-none flex gap-2 items-center glass-blur-summary bg-background/60 rounded px-2 py-0.5"
    >
      <div v-if="onlineServers > 0" class="flex items-center gap-1">
        <span class="inline-block size-1.5 rounded-full bg-globe-online animate-pulse" />
        <span class="text-globe-online">{{ onlineServers }}</span>
      </div>
      <div v-if="offlineServers > 0" class="flex items-center gap-1">
        <span class="inline-block size-1.5 rounded-full bg-globe-offline animate-pulse" />
        <span class="text-globe-offline">{{ offlineServers }}</span>
      </div>
      <!-- <div v-if="totalServers > 0" class="flex items-center gap-1">
        <span class="inline-block size-1.5 rounded-full bg-globe-total animate-pulse" />
        <span class="text-globe-total">{{ totalServers }}</span>
      </div> -->
    </div>
  </div>
</template>

<style scoped>
.earth-globe-canvas {
  contain: layout paint;
}
</style>
