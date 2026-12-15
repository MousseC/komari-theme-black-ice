import antfu from '@antfu/eslint-config'

export default antfu({
  formatters: true,
  vue: true,
  ignores: [
    // build-manifest.py 生成的面板 HTML（压缩内联），不参与 lint
    'admin/config-raw.html',
  ],
})
