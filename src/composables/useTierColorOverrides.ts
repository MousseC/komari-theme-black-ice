import { watchEffect } from 'vue'
import { useAppStore } from '@/stores/app'

/**
 * 主题颜色覆盖：由主题设置驱动，写入 <html> 的内联 CSS 变量。
 *
 * - 覆盖层变量（--load-low/mid/high、--ping-excellent/fair/mid/warn/bad/nodata、
 *   --uplink/--downlink、--globe-online/offline）默认在 main.css 的 :root 里
 *   给出（黑白两模式同一份默认值）；这里只在管理员填了合法颜色时改写，
 *   留空/非法值则移除覆盖、回到主题默认。
 * - 每个变量有一对设置键：`<键名>Light`（浅色模式生效）与 `<键名>Dark`（深色模式生效），
 *   运行时按 appStore.isDark 选取当前模式对应的键值，实现黑白配色分开填写。
 * - 字体颜色组（v1.2.9）与前四组的差别：--muted-foreground / --foreground 是基础
 *   调色板变量而非专用覆盖层变量，覆盖后全站常规（灰）/ 高对比（黑白反色）文字随之
 *   变化。--ping-nodata 与常规文字色彻底分离（v1.2.12）：默认值在 main.css 里直接
 *   抄录主题默认次要文字色值，常规文字色设置不再牵动三网无数据色；无数据色此后只受
 *   本文件 customPingColorEnabled 组内「无数据」专项覆盖的影响。
 * - 颜色总闸（方案 B）：每个颜色组各有一个开关键（customLoadColorEnabled /
 *   customPingColorEnabled / customUplinkColorEnabled / customGlobeColorEnabled /
 *   customFontColorEnabled），
 *   开关未开启（非 true）时该组全部变量移除覆盖 = 前台恢复主题默认色，
 *   与面板「开启才展开始终生效」的语义一致。
 * - 内联样式写在 documentElement 上，优先级高于 :root 与 .dark 的样式表声明。
 * - 合法性用 CSS.supports('color', value) 校验，接受 hex / rgb() / oklch() 等任意 CSS 颜色。
 */

interface ColorGroup {
  /** 总闸开关键名；开关未开启时整组变量不覆盖 */
  gateKey: string
  /** [lightKey, darkKey, cssVar] 三元组 */
  pairs: ReadonlyArray<readonly [string, string, string]>
}

const COLOR_GROUPS: ReadonlyArray<ColorGroup> = [
  {
    gateKey: 'customLoadColorEnabled',
    pairs: [
      ['loadColorLowLight', 'loadColorLowDark', '--load-low'],
      ['loadColorMidLight', 'loadColorMidDark', '--load-mid'],
      ['loadColorHighLight', 'loadColorHighDark', '--load-high'],
    ],
  },
  {
    gateKey: 'customPingColorEnabled',
    pairs: [
      ['pingColorExcellentLight', 'pingColorExcellentDark', '--ping-excellent'],
      ['pingColorFairLight', 'pingColorFairDark', '--ping-fair'],
      ['pingColorMidLight', 'pingColorMidDark', '--ping-mid'],
      ['pingColorWarnLight', 'pingColorWarnDark', '--ping-warn'],
      ['pingColorBadLight', 'pingColorBadDark', '--ping-bad'],
      ['pingColorNoDataLight', 'pingColorNoDataDark', '--ping-nodata'],
    ],
  },
  {
    gateKey: 'customUplinkColorEnabled',
    pairs: [
      ['uplinkColorLight', 'uplinkColorDark', '--uplink'],
      ['downlinkColorLight', 'downlinkColorDark', '--downlink'],
    ],
  },
  {
    gateKey: 'customGlobeColorEnabled',
    pairs: [
      ['globeOnlineColorLight', 'globeOnlineColorDark', '--globe-online'],
      ['globeOfflineColorLight', 'globeOfflineColorDark', '--globe-offline'],
    ],
  },
  {
    // 字体颜色（v1.2.9）：常规文字色 = --muted-foreground（灰），
    // 高对比字体 = --foreground（黑白反色）。均为基础调色板变量，覆盖即全站生效
    gateKey: 'customFontColorEnabled',
    pairs: [
      ['normalTextColorLight', 'normalTextColorDark', '--muted-foreground'],
      ['contrastTextColorLight', 'contrastTextColorDark', '--foreground'],
    ],
  },
]

export function useTierColorOverrides() {
  const appStore = useAppStore()

  watchEffect(() => {
    const settings = appStore.publicSettings?.theme_settings
    const root = document.documentElement
    for (const group of COLOR_GROUPS) {
      // 颜色总闸：非 true 时整组恢复主题默认（不写覆盖）
      const gate = settings?.[group.gateKey] === true
      for (const [lightKey, darkKey, cssVar] of group.pairs) {
        const raw = gate ? settings?.[appStore.isDark ? darkKey : lightKey] : undefined
        const value = typeof raw === 'string' ? raw.trim() : ''
        if (value && CSS.supports('color', value))
          root.style.setProperty(cssVar, value)
        else
          root.style.removeProperty(cssVar)
      }
    }
  })
}
