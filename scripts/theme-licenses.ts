import type { Plugin } from 'vite'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const PACKAGE_NAME = /^(?:@[^/]+\/)?[^/]+/
const NOTICE_FILE = /^(?:licen[cs]e|notice|copyrightnotice)(?:\.(?:txt|md))?$/i
const LICENSE_FILE = /^licen[cs]e/i

// 根据最终 chunk 收集实际分发的依赖，保留每个版本的原始许可和 NOTICE。
export function themeLicenses(): Plugin {
  return {
    name: 'blackice-licenses',
    apply: 'build',
    generateBundle(_, bundle) {
      const packages = new Set(['tailwindcss', 'tw-animate-css'].map(name => resolve('node_modules', name)))
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk')
          continue
        for (const id of Object.keys(chunk.modules)) {
          const path = id.replaceAll('\\', '/')
          const start = path.lastIndexOf('/node_modules/')
          if (start < 0 || path.startsWith('\0'))
            continue
          const prefix = path.slice(0, start + '/node_modules/'.length)
          const name = path.slice(prefix.length).match(PACKAGE_NAME)?.[0]
          if (name)
            packages.add(resolve(prefix, name))
        }
      }

      const emit = (name: string, file: string) => {
        this.emitFile({ type: 'asset', fileName: `licenses/${name}`, source: readFileSync(file) })
      }
      emit('LICENSE.txt', 'LICENSE')
      emit('THIRD-PARTY-NOTICES.txt', 'THIRD-PARTY-NOTICES.txt')
      emit('Pickr-LICENSE.txt', 'admin/vendor/Pickr-LICENSE.txt')
      const included = new Set<string>()
      for (const dir of packages) {
        const { name, version } = JSON.parse(readFileSync(resolve(dir, 'package.json'), 'utf8'))
        const key = `${name.replace('/', '__')}@${version}`
        if (included.has(key))
          continue
        included.add(key)
        const files = readdirSync(dir).filter(f => NOTICE_FILE.test(f))
        if (!files.some(f => LICENSE_FILE.test(f)))
          this.error(`Missing license for ${key}`)
        for (const file of files)
          emit(`${key}/${file}`, resolve(dir, file))
        const extra = resolve(dir, 'licenses')
        if (existsSync(extra)) {
          for (const file of readdirSync(extra, { withFileTypes: true })) {
            if (file.isFile())
              emit(`${key}/licenses/${file.name}`, resolve(extra, file.name))
          }
        }
      }
    },
  }
}
