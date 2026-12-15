import { nextTick, onUnmounted } from 'vue'
import { useAppStore } from '@/stores/app'
import { isBackgroundImageReady, loadBackgroundImage } from '@/utils/backgroundImageLoader'

/**
 * 日夜切换过渡：卡片毛玻璃、文字、背景遮罩、背景图一起从旧画面过渡到新画面，没有额外的整屏遮罩。
 *
 * 用 View Transitions：浏览器给旧画面拍快照、新画面实时渲染，交叉淡化在合成线程完成。
 * 实测对比（1500 个元素、多张毛玻璃卡片）：逐元素 CSS 颜色过渡每帧都要重算样式并重新模糊毛玻璃，
 * 主线程每帧卡 110~320ms；交叉淡化没有长任务。
 * 注：背景不能单独成组暂停——整页快照含画布底色，会把压在下面的背景组整个挡住；
 * 让内容单独成组又会把毛玻璃的 backdrop-filter 隔断。所以背景留在整页快照里，由 Background.vue 配合：
 *
 * 0. 先暂停地球自转与连线闪烁（appStore.scenePaused），旧快照与新画面里的地球角度一致，淡化时不重影
 * 1. 在视图过渡回调里同时切换 isDark 与地球配色（globe.update 即时重绘，不重建 WebGL）；
 *    新画面临时关闭卡片自带的底色过渡，直接呈现终态
 * 2. 目标背景图已就绪（data-theme-vt=instant）：新画面直接换上新背景，交叉淡化一并完成，常规速度
 * 3. 未就绪（data-theme-vt=fade）：新画面里背景仍是旧图；交叉淡化以 SLOW_RATE 慢速推进（卡片、文字、遮罩缓慢过渡，
 *    背景看起来不动）。背景图就绪后交叉淡化 updatePlaybackRate(1) 从当前进度按常规速度播完（不重播），
 *    Background.vue 同时在实时的新画面里以常规速度淡入新背景——两者一起完成
 * 4. 全部结束后恢复地球自转，从同一角度继续
 *
 * 「减弱过渡动画」开启或浏览器不支持 View Transitions 时：等背景图就绪后一次性切换，不做渐变。
 */
const SLOW_RATE = 0.1 // 慢速段：300ms 的淡化被拉长到约 3 秒
const MAX_WAIT_MS = 10_000 // 背景图迟迟不到时的兜底
const SETTLE_TIMEOUT_MS = 6_000 // 过渡收尾的上限，防止任何意外让切换流程挂起

interface ViewTransitionLike {
  ready: Promise<void>
  finished: Promise<void>
}
type StartViewTransition = (update: () => Promise<void> | void) => ViewTransitionLike

function wait(ms: number) {
  return new Promise<void>(resolve => setTimeout(resolve, ms))
}

// 等一帧绘制；后台标签页不跑 rAF，100ms 兜底
function nextFrame() {
  return new Promise<void>((resolve) => {
    requestAnimationFrame(() => resolve())
    setTimeout(resolve, 100)
  })
}

function viewTransitionAnimations(): Animation[] {
  return document.getAnimations().filter((animation) => {
    const pseudo = (animation.effect as KeyframeEffect | null)?.pseudoElement
    return typeof pseudo === 'string' && pseudo.startsWith('::view-transition')
  })
}

export function useThemeTransition() {
  const appStore = useAppStore()

  // 与 Background.vue 的显示规则一致：SVG 背景 / 自定义图片背景 / 默认 WebP；视频背景返回空（无法预先确认）
  function backgroundSrcFor(dark: boolean): string {
    if (appStore.useSvgBackground)
      return appStore.backgroundEnabled ? '' : dark ? '/images/blackIceDark.svg' : '/images/blackIce.svg'
    if (appStore.backgroundEnabled) {
      const url = dark ? appStore.darkBackgroundUrl : appStore.lightBackgroundUrl
      if (url)
        return appStore.backgroundType === 'image' ? url : ''
    }
    return dark ? '/images/blackIceDark.webp' : '/images/blackIce.webp'
  }

  // 一次性切换：临时关掉全站过渡（卡片自带底色过渡），提交样式后恢复
  async function applyInstantly(apply: () => void) {
    const root = document.documentElement
    root.classList.add('theme-switching-instant')
    try {
      apply()
      await nextTick()
      void getComputedStyle(root).color
      await nextFrame()
    }
    finally {
      root.classList.remove('theme-switching-instant')
    }
  }

  async function transition(targetDark: boolean, apply: () => void, applyScene: () => void) {
    const src = backgroundSrcFor(targetDark)
    const imageReady = !src || isBackgroundImageReady(src)
    const loading = src ? loadBackgroundImage(src) : Promise.resolve(true)
    const waitForImage = () => Promise.race([loading, wait(MAX_WAIT_MS)])
    const startViewTransition = (document as Document & { startViewTransition?: StartViewTransition })
      .startViewTransition
      ?.bind(document)

    // 减弱过渡动画 / 不支持 View Transitions：等图就绪，一次性切换
    if (appStore.disablePageAnimation || !startViewTransition) {
      if (!imageReady)
        await waitForImage()
      await applyInstantly(() => {
        apply()
        applyScene()
      })
      return
    }

    const root = document.documentElement
    // 告诉 Background.vue 背景怎么换：已就绪直接换（由交叉淡化过渡），未就绪则等图到后在新画面里淡入
    root.dataset.themeVt = imageReady ? 'instant' : 'fade'
    appStore.setScenePaused(true) // 先停住地球，旧快照截到的就是这一帧
    try {
      const vt = startViewTransition(async () => {
        root.classList.add('theme-switching-instant') // 新画面直接是终态，不叠加卡片自带的底色过渡
        apply()
        applyScene() // 地球换色随整页一起交叉淡化
        await nextTick() // Provider 切换 .dark、遮罩、地球配色等随之更新
        if (imageReady) {
          await loading // 让 Background.vue 在新画面截取前换上新图
          await nextTick()
        }
      })
      try {
        await vt.ready
      }
      catch {
        // 页面不可见等情况下浏览器会跳过视图过渡（回调仍会执行），继续后续流程即可
      }
      root.classList.remove('theme-switching-instant') // 恢复后，新背景图的淡入才能在新画面里播放

      if (!imageReady) {
        const animations = viewTransitionAnimations()
        for (const animation of animations) animation.playbackRate = SLOW_RATE
        await waitForImage()
        for (const animation of animations) {
          if (animation.playState === 'running' || animation.playState === 'paused')
            animation.updatePlaybackRate(1) // 从当前进度继续，不重播
        }
      }

      await Promise.race([vt.finished.catch(() => {}), wait(SETTLE_TIMEOUT_MS)])
    }
    finally {
      delete root.dataset.themeVt
      root.classList.remove('theme-switching-instant')
      applyScene() // 兜底：回调未执行时（异常）也保证地球换色
      appStore.setScenePaused(false)
    }
  }

  /** 在页面内容首次显示后调用：此前（首屏加载、设置到达）的模式变化立即生效，不走过渡 */
  function enable() {
    appStore.setThemeSwitchGate(transition)
  }

  onUnmounted(() => {
    appStore.setThemeSwitchGate(null)
  })

  return { enable }
}
