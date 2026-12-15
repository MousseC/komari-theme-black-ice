<template>
  <div class="loading-cover pointer-events-none fixed inset-x-0 bottom-8 z-20 flex justify-center" role="status">
    <div class="flex items-center gap-2 rounded-full bg-background/80 px-4 py-2 text-foreground glass-blur-node">
      <span
        class="inline-block size-4 animate-spin rounded-full border-2 motion-reduce:animate-none"
        style="border-color: color-mix(in srgb, currentColor 18%, transparent); border-top-color: currentColor;"
        aria-hidden="true"
      />
      <span class="text-xs">正在连接监控数据…</span>
    </div>
  </div>
</template>
