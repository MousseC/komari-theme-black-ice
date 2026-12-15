<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { useAppStore } from '@/stores/app'
import { backgroundDisplayUrl, isBackgroundImageReady, loadBackgroundImage } from '@/utils/backgroundImageLoader'
import { themeSwitchDurationMs } from '@/utils/themeSwitch'

const emit = defineEmits<{ ready: [value: boolean] }>()
const appStore = useAppStore()
const isLoaded = ref(false)
const hasError = ref(false)

const useSvgBackground = computed(() => appStore.useSvgBackground)
const showBackground = computed(() => appStore.backgroundEnabled || useSvgBackground.value)
const currentUrl = computed(() => {
  // SVG 背景优先，且与自定义背景互斥
  if (useSvgBackground.value)
    return ''
  // 自定义背景未启用时返回空，使用默认 WebP 背景
  return appStore.backgroundEnabled ? appStore.currentBackgroundUrl : ''
})
const backgroundType = computed(() => appStore.backgroundType)
const hasCustomBackground = computed(() => !useSvgBackground.value && appStore.backgroundEnabled && !!currentUrl.value)

// 背景毛玻璃效果（0~100）：与卡片毛玻璃同一公式，不叠加底色
//   模糊 frost × 0.4px，饱和度 100% + frost × 0.8%，磨砂噪点不透明度 frost × 0.0005
// 仅开启自定义背景时生效：自定义图片 / 视频，以及未填地址时铺的默认图；SVG 背景与真默认（两者都关）不生效
const backgroundFrost = computed(() => (appStore.backgroundEnabled && !useSvgBackground.value ? appStore.backgroundBlur : 0))
const frostStyle = computed(() => {
  const frost = backgroundFrost.value
  if (frost <= 0)
    return { filter: 'none', inset: '0' }
  const blurPx = frost * 0.4
  return {
    filter: `blur(${blurPx}px) saturate(${100 + frost * 0.8}%)`,
    // 模糊会让元素边缘向内变透明：四边各外扩 3 倍模糊半径，屏幕边缘不出现虚边（不缩放画面）
    inset: `${-3 * blurPx}px`,
  }
})
const backgroundStyle = computed(() => ({
  ...frostStyle.value,
  opacity: appStore.backgroundType === 'video' && !isLoaded.value ? 0 : 1,
}))
const grainStyle = computed(() => ({ opacity: backgroundFrost.value * 0.0005 }))

// 遮罩始终渲染（强度 0 时全透明），日夜切换时随卡片一起过渡。
// 单向遮罩：深色模式黑遮罩压暗，浅色模式白遮罩提亮；对默认、SVG、自定义背景都生效
const overlayStyle = computed(() => {
  const overlay = Math.max(0, appStore.backgroundOverlay)
  const [r, g, b] = appStore.isDark ? [0, 0, 0] : [255, 255, 255]
  return { backgroundColor: `rgba(${r}, ${g}, ${b}, ${overlay / 100})` }
})

const showLoadedBackground = computed(() =>
  hasCustomBackground.value && isLoaded.value && !hasError.value,
)

const showMediaBackground = computed(() =>
  hasCustomBackground.value && !hasError.value && (backgroundType.value === 'video' || showLoadedBackground.value),
)

const showDefaultBackground = computed(() => !hasCustomBackground.value && !useSvgBackground.value)

const showSvgBackground = computed(() => useSvgBackground.value && !appStore.backgroundEnabled)

const defaultBackgroundSrc = computed(() => appStore.isDark ? '/images/blackIceDark.webp' : '/images/blackIce.webp')
const svgBackgroundSrc = computed(() => appStore.isDark ? '/images/blackIceDark.svg' : '/images/blackIce.svg')

watch(
  () => [hasCustomBackground.value ? currentUrl.value : useSvgBackground.value ? svgBackgroundSrc.value : defaultBackgroundSrc.value, backgroundType.value],
  () => emit('ready', false),
  { immediate: true, flush: 'sync' },
)

// ---------- 墨冰默认背景 / SVG 背景：新图加载完成前保持旧图不动，完成后淡入 ----------
// baseSrc 是当前铺着的底图；incomingSrc 是已加载完、正在其上淡入的新图，淡入结束后成为新的底图。
// 日夜切换的视图过渡（useThemeTransition）会在 <html data-theme-vt> 上标明背景该怎么换：
//   instant —— 图已就绪，由视图过渡的交叉淡化完成背景过渡，这里直接换图
//   fade    —— 图在过渡中途才到，这里在实时的新画面里以常规速度淡入，与整页剩余的淡化同时进行
const showImageBackground = computed(() => showDefaultBackground.value || showSvgBackground.value)
const targetImageSrc = computed(() => showSvgBackground.value ? svgBackgroundSrc.value : defaultBackgroundSrc.value)
const baseSrc = ref(targetImageSrc.value)
const incomingSrc = ref<string | null>(null)
const incomingRef = ref<HTMLImageElement | null>(null)
let imageSwitchToken = 0
let incomingAnimation: Animation | null = null
let incomingTimer: ReturnType<typeof setTimeout> | undefined

function settleIncoming() {
  clearTimeout(incomingTimer)
  incomingAnimation = null
  if (!incomingSrc.value)
    return
  baseSrc.value = incomingSrc.value
  incomingSrc.value = null
}

function cancelIncoming() {
  clearTimeout(incomingTimer)
  incomingAnimation?.cancel()
  incomingAnimation = null
  incomingSrc.value = null
}

loadBackgroundImage(baseSrc.value)

watch(targetImageSrc, async (src) => {
  const token = ++imageSwitchToken
  if (src === baseSrc.value) {
    // 新图还没淡入就切回了原模式：撤掉淡入层，底图本来就是对的
    cancelIncoming()
    emit('ready', true)
    return
  }
  await loadBackgroundImage(src)
  if (token !== imageSwitchToken)
    return
  settleIncoming() // 上一张还在淡入时直接落定，再开始这一张

  const mode = document.documentElement.dataset.themeVt
  if (mode === 'instant' || appStore.disablePageAnimation) {
    baseSrc.value = src
    emit('ready', true)
    return
  }

  incomingSrc.value = src
  await nextTick() // 淡入层已插入（CSS 起始不可见），立即开始淡入，与整页淡化恢复常规速度同时
  const img = incomingRef.value
  if (token !== imageSwitchToken || !img) {
    settleIncoming()
    return
  }
  emit('ready', true)
  // 用 Web Animations 淡入，按动画自身的完成信号落定（不依赖 transitionend），并留定时兜底
  const duration = themeSwitchDurationMs()
  const animation = img.animate([{ opacity: 0 }, { opacity: 1 }], { duration, easing: 'ease', fill: 'forwards' })
  incomingAnimation = animation
  animation.finished.then(() => {
    if (incomingAnimation === animation)
      settleIncoming()
  }, () => {})
  incomingTimer = setTimeout(() => {
    if (incomingAnimation === animation)
      settleIncoming()
  }, duration + 500)
})

// ---------- 自定义图片 / 视频背景 ----------
function loadImage(url: string) {
  // 已就绪（日夜切换过渡已提前加载过）则直接显示，不闪出加载占位层
  if (isBackgroundImageReady(url)) {
    isLoaded.value = true
    hasError.value = false
    emit('ready', true)
    return
  }
  isLoaded.value = false
  hasError.value = false
  loadBackgroundImage(url).then((ok) => {
    if (currentUrl.value !== url)
      return
    isLoaded.value = ok
    hasError.value = !ok
    emit('ready', true)
  })
}

const showLoadingBackground = computed(() =>
  hasCustomBackground.value && !isLoaded.value && !hasError.value,
)

const showFallbackBackground = computed(() =>
  hasCustomBackground.value && hasError.value,
)

const videoRef = ref<HTMLVideoElement | null>(null)

function resetBackgroundState() {
  if (videoRef.value) {
    videoRef.value.pause()
    videoRef.value.removeAttribute('src')
    videoRef.value.load()
  }

  isLoaded.value = false
  hasError.value = false
}

function handleVideoLoaded() {
  isLoaded.value = true
  hasError.value = false
  emit('ready', true)
}
function handleVideoError() {
  isLoaded.value = false
  hasError.value = true
  emit('ready', true)
}

watch([showBackground, currentUrl, backgroundType, useSvgBackground], ([enabled, url, type, useSvg]) => {
  if (useSvg) {
    resetBackgroundState()
    return
  }

  if (!enabled || !url) {
    resetBackgroundState()
    return
  }

  if (url && type === 'image') {
    loadImage(url)
  }
  else if (url && type === 'video') {
    isLoaded.value = false
    hasError.value = false
  }
}, { immediate: true })

onUnmounted(() => {
  cancelIncoming()
  resetBackgroundState()
})
</script>

<template>
  <div class="background-container">
    <Transition name="fade">
      <div
        v-if="showImageBackground"
        class="background-default"
        :style="frostStyle"
      >
        <!-- 墨冰默认背景（WebP）/ SVG 矢量背景，按深浅模式切换。图片缺失时透出底下的渐变兜底 -->
        <!-- SVG 背景的实际地址是 JS 模块转出的 blob 地址，就绪前不渲染 -->
        <img
          v-if="backgroundDisplayUrl(baseSrc)"
          :src="backgroundDisplayUrl(baseSrc)" alt="" aria-hidden="true" draggable="false"
          class="absolute inset-0 h-full w-full object-cover"
          @load="emit('ready', true)"
          @error="emit('ready', true)"
        >
        <img
          v-if="incomingSrc"
          ref="incomingRef"
          :src="backgroundDisplayUrl(incomingSrc)" alt="" aria-hidden="true" draggable="false"
          class="background-incoming absolute inset-0 h-full w-full object-cover"
        >
      </div>
    </Transition>
    <Transition name="fade">
      <div v-if="showLoadingBackground" class="background-loading" />
    </Transition>
    <Transition name="fade">
      <div v-if="showFallbackBackground" class="background-loading" />
    </Transition>
    <Transition name="fade">
      <div v-if="showMediaBackground" class="background-media" :style="backgroundStyle">
        <div
          v-if="backgroundType === 'image'"
          class="background-image"
          :style="{ backgroundImage: `url(${currentUrl})` }"
        />
        <video
          v-else-if="backgroundType === 'video'"
          ref="videoRef"
          class="background-video"
          :src="currentUrl ?? undefined"
          autoplay
          loop
          muted
          preload="auto"
          playsinline
          @loadeddata="handleVideoLoaded"
          @canplay="handleVideoLoaded"
          @error="handleVideoError"
        />
      </div>
    </Transition>
    <div v-if="backgroundFrost > 0" class="background-grain" :style="grainStyle" />
    <div class="background-overlay" :style="overlayStyle" />
  </div>
</template>

<style scoped>
.background-container {
  position: fixed;
  inset: 0;
  z-index: -1;
  overflow: hidden;
}

.background-default {
  /* 定位层：开启背景毛玻璃时 filter 会让它成为内部图片的定位基准，必须铺满（外扩由 frostStyle 注入） */
  position: absolute;
  inset: 0;
}

.background-loading {
  position: fixed;
  inset: 0;
  background-color: var(--background);
}

.background-media {
  position: fixed;
  inset: 0;
  /* filter 与外扩的 inset 由 backgroundStyle 按毛玻璃效果动态注入 */
  transition: opacity 0.8s ease;
}

.background-image {
  width: 100%;
  height: 100%;
  background-size: cover;
  background-position: center;
  background-repeat: no-repeat;
}

.background-video {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.background-grain {
  position: fixed;
  inset: 0;
  pointer-events: none;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='120'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='120' height='120' filter='url(%23n)'/%3E%3C/svg%3E");
  background-size: 120px 120px;
}

.background-overlay {
  position: fixed;
  inset: 0;
  pointer-events: none;
}

/* 新背景图在其上淡入（Web Animations 驱动，起始不可见） */
.background-incoming {
  opacity: 0;
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.8s ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}
</style>
