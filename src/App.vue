<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { Toaster } from '@/components/ui/sonner'
import { useGlassEffect } from '@/composables/useGlassEffect'
import { providePageEntrance, usePageMotion } from '@/composables/usePageEntrance'
import { useSmoothScroll } from '@/composables/useSmoothScroll'
import { useThemeTransition } from '@/composables/useThemeTransition'
import { useTierColorOverrides } from '@/composables/useTierColorOverrides'
import { useAppStore } from '@/stores/app'
import { destroyInitManager, initApp } from '@/utils/init'
import Background from './components/Background.vue'
import Footer from './components/Footer.vue'
import Header from './components/Header.vue'
import LoadingCover from './components/LoadingCover.vue'
import Provider from './components/Provider.vue'

useSmoothScroll()

useTierColorOverrides()

useGlassEffect()

const vPageEnter = providePageEntrance()
const themeTransition = useThemeTransition()
const animationsEnabled = usePageMotion()
const isReady = ref(false)
const backgroundReady = ref(false)
const appStore = useAppStore()
const settingsResolved = computed(() => !!appStore.publicSettings || isReady.value)
const contentVisible = ref(false)
const pageMounted = ref(false)
const showLoadingIndicator = ref(false)
let revealTimer: ReturnType<typeof setTimeout> | undefined
let loadingTimer: ReturnType<typeof setTimeout> | undefined

watch([isReady, backgroundReady], ([ready, background]) => {
  if (!ready || contentVisible.value)
    return
  clearTimeout(revealTimer)
  const pause = animationsEnabled.value ? 100 : 0
  // 背景请求挂起时也必须允许监控内容继续显示。
  revealTimer = setTimeout(() => {
    contentVisible.value = true
  }, background ? pause : 1500)
})

// 内容显示后才启用日夜切换过渡：首屏加载期间的模式变化（设置到达、本地存储读出）立即生效
watch(contentVisible, (visible) => {
  if (visible)
    themeTransition.enable()
}, { once: true })

onMounted(async () => {
  loadingTimer = setTimeout(() => {
    showLoadingIndicator.value = true
  }, 700)
  try {
    await initApp()
  }
  catch (error) {
    console.error('[App] Initialization failed:', error)
  }
  finally {
    isReady.value = true
  }
})

onUnmounted(() => {
  clearTimeout(revealTimer)
  clearTimeout(loadingTimer)
  destroyInitManager()
})
</script>

<template>
  <Provider>
    <!-- 等主题设置到达（或初始化结束）再挂载背景：否则会先按默认设置下载默认墨冰图，SVG / 自定义背景用户白白多下载约 300KB -->
    <Background v-if="settingsResolved" @ready="backgroundReady = $event" />
    <LoadingCover v-if="!pageMounted && showLoadingIndicator" />
    <Suspense v-if="contentVisible" @resolve="pageMounted = true">
      <div class="contents">
        <Header v-page-enter:header />
        <main class="flex-1">
          <div class="max-w-[1280px] mx-auto">
            <RouterView v-slot="{ Component }">
              <KeepAlive :include="['HomeView']">
                <component :is="Component" />
              </KeepAlive>
            </RouterView>
          </div>
        </main>
        <Footer />
      </div>
    </Suspense>
    <Toaster rich-colors close-button position="top-center" />
  </Provider>
</template>
