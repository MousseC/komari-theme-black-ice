import type { Plugin } from 'vite'
import { execSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { relative, resolve, sep } from 'node:path'
import { fileURLToPath, URL } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import vue from '@vitejs/plugin-vue'
import { zipSync } from 'fflate'
import { defineConfig } from 'vite'
import { viteStaticCopy } from 'vite-plugin-static-copy'

import vueDevTools from 'vite-plugin-vue-devtools'
import { themeLicenses } from './scripts/theme-licenses'

const require = createRequire(import.meta.url)

function getCommitHash(): string {
  // 源码包和首次提交前的目录可能没有可对应的主题提交。
  if (!existsSync(resolve(__dirname, '.git')))
    return 'unknown'
  try {
    execSync('git cat-file -e HEAD:komari-theme.json', { stdio: 'ignore' })
    return execSync('git rev-parse --short HEAD', { encoding: 'utf-8' }).trim()
  }
  catch {
    return 'unknown'
  }
}

function shouldIgnoreRollupWarning(warning: { code?: string, id?: string }): boolean {
  return warning.code === 'INVALID_ANNOTATION'
    && warning.id?.includes('/node_modules/@vueuse/core/dist/index.js') === true
}

/**
 * Vite 插件：构建后打包 Komari 主题 Zip
 * theme.zip
 * ├── komari-theme.json
 * ├── preview.png
 * └── dist/
 */
function komariThemeZip(): Plugin {
  let written = false
  return {
    name: 'komari-theme-zip',
    apply: 'build',
    buildStart() {
      written = false
    },
    writeBundle() {
      written = true
    },
    closeBundle() {
      if (!written)
        return
      const commitHash = getCommitHash()
      const zipFileName = `komari-theme-blackice-build-${commitHash}.zip`
      const distDir = resolve(__dirname, 'dist')
      const themeJsonPath = resolve(__dirname, 'komari-theme.json')
      const previewPath = resolve(__dirname, 'docs/preview.png')
      const outputPath = resolve(__dirname, zipFileName)

      if (!existsSync(distDir)) {
        console.log('[komari-theme-zip] dist directory not found, skipping zip creation')
        return
      }

      const files: Record<string, Uint8Array> = {
        'komari-theme.json': readFileSync(themeJsonPath),
        'preview.png': readFileSync(previewPath),
      }
      for (const entry of readdirSync(distDir, { recursive: true, withFileTypes: true })) {
        if (entry.isFile()) {
          const path = resolve(entry.parentPath, entry.name)
          const name = relative(distDir, path).split(sep).join('/')
          files[`dist/${name}`] = readFileSync(path)
        }
      }

      const zip = zipSync(files, { level: 9 })
      writeFileSync(outputPath, zip)
      const sizeMB = (zip.length / 1024 / 1024).toFixed(2)
      console.log(`[komari-theme-zip] Created ${zipFileName} (${sizeMB} MB)`)
    },
  }
}

const packageJson = require('./package.json')

export default defineConfig({
  define: {
    __BUILD_VERSION__: JSON.stringify(packageJson.version),
    __BUILD_GIT_HASH__: JSON.stringify(getCommitHash()),
  },
  plugins: [
    vue(),
    vueDevTools(),
    tailwindcss(),
    viteStaticCopy({
      targets: [
        // SVG 背景前台走 JS 模块（可被 gzip），这里另存一份静态文件供后台设置页预览使用
        {
          src: 'src/assets/backgrounds/*.svg',
          dest: 'images',
        },
      ],
    }),
    themeLicenses(),
    komariThemeZip(),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    host: '0.0.0.0',
  },
  build: {
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      onwarn(warning, defaultHandler) {
        if (shouldIgnoreRollupWarning(warning))
          return
        defaultHandler(warning)
      },
      output: {
        manualChunks: {
          'vue-vendor': ['vue', 'vue-router', 'pinia'],
          'echarts': ['echarts', 'vue-echarts'],
          'reka-ui': ['reka-ui'],
          'vueuse': ['@vueuse/core'],
        },
      },
    },
  },
})
