# patches/

本目录存放由 `bun patch` 生成、`bun install` 自动应用的依赖补丁。
在 `package.json` 的 `patchedDependencies` 中登记。**这些文件必须提交**，
否则依赖会以未打补丁的状态安装，功能静默退化且不报错。

---

## cobe@2.0.1.patch

给 `cobe` 2.0.1 的弧线（arc）渲染加上**逐条真实透明度**。

### 为什么需要

地球连线需要「半透明 + 每条独立淡入淡出闪烁」。上游 cobe 做不到：

- arc 的片元着色器把 alpha 写死为 `gl_FragColor = vec4(color, 1.0)`
- 逐条数据里只有一个 `color`（vec3），没有 alpha 通道

值得注意的是，**其余条件本来就已经满足**：绘制 arc 前已启用
`blendFunc(SRC_ALPHA, ONE_MINUS_SRC_ALPHA)`，canvas 也是 `alpha: true` +
`clearColor(0,0,0,0)`。也就是说唯一的障碍就是那句写死的 `1.0` —— alpha
一旦可变，真透明立刻成立，不需要改混合模式或画布配置。

### 改了什么（两处）

1. **arc 片元着色器**：不再在「逐条颜色」和「全局 `arcColor` uniform」之间
   二选一，改为直接输出 `vec4(逐条颜色, 那个标志位)`。
2. **arc 实例缓冲**：每条 arc 12 个 float 的最后一位，上游写入的是
   `color ? 1 : 0` 这个「有没有逐条颜色」的标志位，改为写入调用方给的
   `arc.opacity ?? 1`。

`dist/index.d.ts` 里同步给 `Arc` 补了 `opacity?: number`。

### 为什么复用标志位，而不是新增第 13 个 float

复用标志位只需要上面两处字符串替换。新增字段则要同时改动：缓冲区长度、
stride（48 → 52）、实例属性绑定表、顶点着色器的 attribute/varying 声明、
片元着色器的 varying 声明 —— 而且这些都要在**压缩后的单行 bundle** 里手改。

之所以敢复用：调用方永远给每条 arc 传 `color`，所以「有没有逐条颜色」这个
标志位对本项目恒为真，是冗余信息，正好腾出来当 alpha。

### 副作用（重要）

着色器不再回退到全局 `arcColor` uniform。**每条 arc 必须自带 `color`**，
否则会以黑色渲染。本项目的 `buildArcs()` 一直是这么做的。

`opacity` 为 `0` 是合法值（完全透明），所以补丁里用的是 `?? 1` 而不是
`|| 1` —— 后者会把 0 吞成 1。

### 为什么把 cobe 锁死在 2.0.1

`package.json` 里是精确版本 `2.0.1`，不是 `^2.0.1`。

补丁是对压缩产物做的字符串替换。用 caret 范围时，将来某个 2.x 版本装上后
补丁会**静默失配**：连线退回完全不透明，不透明度滑块和闪烁全部失效，
而且不报任何错。

升级 cobe 前必须重做补丁，并在浏览器里实际确认连线透明度。

### 失效时怎么判断

- **连线完全不透明、调不透明度没反应** → 补丁没被应用。检查
  `patches/cobe@2.0.1.patch` 是否已提交、`package.json` 的
  `patchedDependencies` 是否还在、cobe 版本是否仍是 2.0.1。
- **一条连线都画不出来，但地球正常** → arc 着色器编译或链接失败。
  cobe 在 arc program 为 null 时会跳过整个 arc pass 且不报错，属于静默失败。

### 重新生成

```bash
bun patch cobe            # 编辑 node_modules/cobe
bun patch --commit node_modules/cobe
```

### 上游

cobe 是 MIT 许可，仓库 <https://github.com/shuding/cobe>。
上游源码里对应的文件是 `src/arc.glslx`（着色器）和 `src/index.js`
（`updateArcs` 里的缓冲写入），可读性远好于这里被补丁的压缩产物。
