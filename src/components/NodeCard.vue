<script setup lang="ts">
import type { NodeData } from '@/stores/nodes'
import { Icon } from '@iconify/vue'
import { computed } from 'vue'
import { Badge } from '@/components/ui/badge'
import { CardX } from '@/components/ui/card-x'
import { DataTooltip } from '@/components/ui/data-tooltip'
import { ProgressThin } from '@/components/ui/progress-thin'
import { useNodeFormatters } from '@/composables/useNodeFormatters'
import { useNodePingDisplay } from '@/composables/useNodePingDisplay'
import { usePageEntrance } from '@/composables/usePageEntrance'
import { useAppStore } from '@/stores/app'
import { formatDateTime, getStatus } from '@/utils/helper'
import { getCustomTags, getDiskPercentage, getMemPercentage, getTrafficUsed, getTrafficUsedPercentage, hasRegion, showTrafficProgress } from '@/utils/nodeHelpers'
import { getOSImage, getOSName } from '@/utils/osImageHelper'
import { getFlagSrc, getRegionDisplayName } from '@/utils/regionHelper'

const props = defineProps<{ node: NodeData }>()

const emit = defineEmits<{
  click: []
  pingClick: [node: NodeData]
}>()

const { formatBytes, formatBytesPerSecond, formatUptime } = useNodeFormatters()

const offlineTime = computed(() => formatDateTime(props.node.time))

const appStore = useAppStore()
const vPageEnter = usePageEntrance()

// 紧凑卡片模式（视图模式之一）：字体大小不变，标签上移、在线/速率并排、行距缩小 30%
const compact = computed(() => appStore.nodeViewMode === 'compact')
// 网络质量文字（延迟/速率/丢包）是否跟随三网质量语义色，默认关闭
const followSemantic = computed(() => appStore.networkQualityTextFollowSemanticColor)

const cpuStatus = computed(() => getStatus(props.node.cpu ?? 0, appStore.loadThresholdWarn, appStore.loadThresholdCrit))
const memPercentage = computed(() => getMemPercentage(props.node))
const memStatus = computed(() => getStatus(memPercentage.value, appStore.loadThresholdWarn, appStore.loadThresholdCrit))
const diskPercentage = computed(() => getDiskPercentage(props.node))
const diskStatus = computed(() => getStatus(diskPercentage.value, appStore.loadThresholdWarn, appStore.loadThresholdCrit))

const { pingNetworkPanels, offlineFallbackPanels } = useNodePingDisplay(() => props.node.uuid)

const trafficUsedPercentage = computed(() => getTrafficUsedPercentage(props.node))
const trafficUsed = computed(() => getTrafficUsed(props.node))
const customTags = computed(() => getCustomTags(props.node))

function openPingDialog() {
  emit('pingClick', props.node)
}
</script>

<template>
  <CardX
    v-page-enter:node="props.node.uuid"
    hoverable
    class="node-card card-surface-node h-full w-full cursor-pointer border-none shadow-[0_0_0_1px] shadow-transparent transition-all duration-200 rounded-md hover:shadow-cyan-600/10 hover:shadow-[0_0_20px,0_0_0_1px] hover:-translate-y-0.5 hover:z-1"
    :class="!props.node.online && 'shadow-[0_0_0_1px] !shadow-red-600/20'"
    :header-class="compact ? 'pb-[10px]' : ''"
    @click="emit('click')"
  >
    <template #header>
      <div class="flex gap-2 min-w-0 items-center">
        <div class="size-2 rounded-full relative" :class="[props.node.online ? 'bg-cyan-500' : 'bg-red-600']">
          <div
            class="animate-ping absolute inset-0 rounded-full opacity-50"
            :class="[props.node.online ? 'bg-cyan-500' : 'bg-red-600']"
          />
        </div>
        <div class="text-md font-bold flex-1 min-w-0 truncate">
          {{ props.node.name }}
        </div>
      </div>
    </template>

    <template #header-extra>
      <div class="flex items-center" :class="compact ? 'flex-wrap justify-end gap-1' : 'gap-2'">
        <template v-if="compact">
          <Badge
            v-for="(tag, index) in customTags" :key="`h-${index}`" variant="outline"
            class="!text-[11px] rounded text-muted-foreground border-muted-foreground/10 px-1.5"
          >
            {{ tag }}
          </Badge>
        </template>
        <img :src="getOSImage(props.node.os)" :alt="getOSName(props.node.os)" class="size-4">
        <img
          v-if="hasRegion(props.node.region)" :src="getFlagSrc(props.node.region)"
          :alt="getRegionDisplayName(props.node.region)" class="size-5 shrink-0"
        >
      </div>
    </template>

    <template #default>
      <div class="flex flex-col" :class="compact ? 'gap-[7px]' : 'gap-3'">
        <div class="gap-x-3 grid grid-cols-2" :class="compact ? 'gap-y-[2px]' : 'gap-y-1'">
          <!-- CPU -->
          <div class="flex flex-col" :class="compact ? 'gap-[3px]' : 'gap-1'">
            <div class="w-full text-xs flex flex-row justify-between">
              <span class="text-muted-foreground">
                CPU
              </span>
              <span>{{ (props.node.cpu ?? 0).toFixed(1) }}%</span>
            </div>
            <ProgressThin :percentage="props.node.cpu ?? 0" :status="cpuStatus" :height="4" />
            <div class="text-[11px] text-muted-foreground truncate">
              {{ props.node.load.toFixed(2) ?? 0 }}, {{ props.node.load5.toFixed(2) ?? 0 }}, {{
                props.node.load15.toFixed(2) ?? 0 }}
            </div>
          </div>

          <!-- 内存 -->
          <div class="flex flex-col" :class="compact ? 'gap-[3px]' : 'gap-1'">
            <div class="w-full text-xs flex flex-row justify-between">
              <span class="text-muted-foreground">
                内存
              </span>
              <span>{{ memPercentage.toFixed(1) }}%</span>
            </div>
            <ProgressThin :percentage="memPercentage" :status="memStatus" :height="4" />
            <DataTooltip placement="top" class="block" :content-class="[!props.node.swap && '!hidden']">
              <div class="text-[11px] text-muted-foreground truncate">
                {{ formatBytes(props.node.ram ?? 0) }} / {{ formatBytes(props.node.mem_total ?? 0) }}
              </div>
              <template #content>
                <div class="flex items-center justify-between gap-3 whitespace-nowrap">
                  <span class="text-background/70">Swap</span>
                  <span>{{ formatBytes(props.node.swap ?? 0) }}</span>
                </div>
              </template>
            </DataTooltip>
          </div>

          <!-- 硬盘 -->
          <div class="flex flex-col" :class="compact ? 'gap-[3px]' : 'gap-1'">
            <div class="w-full text-xs flex flex-row justify-between">
              <span class="text-muted-foreground">
                硬盘
              </span>
              <span>{{ diskPercentage.toFixed(1) }}%</span>
            </div>
            <ProgressThin :percentage="diskPercentage" :status="diskStatus" :height="4" />
            <div class="text-[11px] text-muted-foreground truncate">
              {{ formatBytes(props.node.disk ?? 0) }} / {{ formatBytes(props.node.disk_total ?? 0) }}
            </div>
          </div>

          <!-- 流量进度条 -->
          <div class="flex flex-col" :class="compact ? 'gap-[3px]' : 'gap-1'">
            <div class="w-full text-xs flex flex-row justify-between">
              <span class="text-muted-foreground">
                流量
              </span>
              <span>{{ trafficUsedPercentage.toFixed(1) }}%</span>
            </div>
            <ProgressThin :percentage="trafficUsedPercentage" status="success" :height="4" />
            <DataTooltip placement="top" class="block">
              <div class="whitespace-pre-wrap text-[11px] text-muted-foreground truncate">
                {{ formatBytes(trafficUsed) }} /
                <template v-if="showTrafficProgress(props.node)">
                  {{ formatBytes(props.node.traffic_limit) }}
                </template>
                <template v-else>
                  ∞
                </template>
              </div>
              <template #content>
                <div class="flex items-center justify-between gap-3 whitespace-nowrap">
                  <div class="text-[11px] flex flex-col">
                    <div class="flex flex-row items-center gap-1">
                      <Icon icon="tabler:chevron-up" width="12" height="12" />
                      {{ formatBytes(props.node.net_total_up ?? 0) }}
                    </div>
                    <div class="flex flex-row items-center gap-1">
                      <Icon icon="tabler:chevron-down" width="12" height="12" />
                      {{ formatBytes(props.node.net_total_down ?? 0) }}
                    </div>
                  </div>
                </div>
              </template>
            </DataTooltip>
          </div>
        </div>
        <div class="text-[11px] text-muted-foreground">
          <div class="flex flex-col" :class="compact ? 'gap-y-[6px]' : 'gap-y-2'">
            <!-- 速率与在线：紧凑模式双栏并排占一行（离线时在线栏显示红色「离线」与离线时间点），默认两行 -->
            <div :class="compact ? 'grid grid-cols-2 gap-x-3' : 'flex flex-col gap-y-2'">
              <!-- 紧凑模式：空间不足时自动隐藏「速率」标签，只保留上下行实际值 -->
              <div class="flex items-center min-w-0 overflow-hidden" :class="compact && 'justify-end'">
                <span v-if="!compact" class="truncate shrink-0 min-w-0">
                  速率
                </span>
                <div v-if="!compact" class="border-t-2 border-dotted border-gray-500/10 mx-2 min-w-2 flex-1" />
                <div class="truncate flex flex-row gap-1 shrink-0">
                  <div class="flex flex-row items-center gap-1" :class="followSemantic ? 'text-uplink' : 'text-foreground/85'">
                    <Icon icon="tabler:chevron-up" width="12" height="12" />
                    {{ formatBytesPerSecond(props.node.net_out ?? 0) }}
                  </div>
                  <div class="flex flex-row items-center gap-1" :class="followSemantic ? 'text-downlink' : 'text-foreground/85'">
                    <Icon icon="tabler:chevron-down" width="12" height="12" />
                    {{ formatBytesPerSecond(props.node.net_in ?? 0) }}
                  </div>
                </div>
              </div>
              <!-- 紧凑模式：空间不足时自动隐藏「在线/离线」标签，只保留时间 -->
              <div class="flex items-center justify-between min-w-0">
                <span v-if="!compact" class="truncate" :class="!props.node.online && 'font-medium text-red-600'">
                  {{ props.node.online ? '在线' : '离线' }}
                </span>
                <div v-if="!compact" class="border-t-2 border-dotted border-gray-500/10 mx-2 min-w-2 flex-1" />
                <span class="truncate shrink-0" :class="!props.node.online && 'text-red-600'">
                  {{ props.node.online ? (props.node.uptime > 0 ? formatUptime(props.node.uptime) : '') : offlineTime }}
                </span>
              </div>
            </div>
            <div
              v-for="panel in (pingNetworkPanels.length > 0 ? pingNetworkPanels : offlineFallbackPanels)" :key="panel.taskId"
              class="grid grid-cols-6 gap-x-3"
            >
              <!-- 节点延迟 -->
              <div
                role="button" tabindex="0"
                class="group/panel relative col-span-3 flex h-6 cursor-pointer flex-col gap-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                :title="panel.latencyTooltip" :aria-label="`${props.node.name} ${panel.name} 延迟`"
                @click.stop="openPingDialog"
                @keydown.enter.stop.prevent="openPingDialog" @keydown.space.stop.prevent="openPingDialog"
              >
                <div class="flex items-center justify-between text-[11px] leading-none relative">
                  <span class="text-muted-foreground min-w-0 truncate">{{ panel.name }}</span>
                  <div class="border-t-2 border-dotted border-gray-500/10 mx-2 min-w-2 flex-1" />
                  <span class="shrink-0 font-medium" :class="followSemantic ? panel.latencyToneClass : 'text-foreground/85'">{{ panel.latencyDisplay }}</span>
                </div>
                <div
                  class="grid h-full items-end gap-[1px]"
                  :style="{ gridTemplateColumns: `repeat(${panel.latencyBars.length}, minmax(0, 1fr))` }"
                >
                  <DataTooltip
                    v-for="bar in panel.latencyBars" :key="bar.key" placement="top" :content="bar.tooltip"
                    class="h-full w-full" content-class="whitespace-pre-wrap w-max px-1.5 !leading-[1.2] text-[11px]"
                  >
                    <span
                      class="block h-full w-full rounded-[1px] transition-transform duration-150 group-hover/data-tooltip:scale-y-200"
                      :class="bar.className"
                    />
                  </DataTooltip>
                </div>
              </div>
              <!-- 丢包 -->
              <div
                role="button" tabindex="0"
                class="group/panel relative col-span-3 flex h-6 cursor-pointer flex-col gap-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                :title="panel.lossTooltip" :aria-label="`${props.node.name} ${panel.name} 丢包`"
                @click.stop="openPingDialog"
                @keydown.enter.stop.prevent="openPingDialog" @keydown.space.stop.prevent="openPingDialog"
              >
                <div class="flex items-center justify-between text-[11px] leading-none">
                  <span class="text-muted-foreground">丢包</span>
                  <div class="border-t-2 border-dotted border-gray-500/10 mx-2 min-w-2 flex-1" />
                  <span class="font-medium" :class="followSemantic ? panel.lossToneClass : 'text-foreground/85'">{{ panel.lossDisplay }}</span>
                </div>
                <div
                  class="grid h-full items-end gap-[1px]"
                  :style="{ gridTemplateColumns: `repeat(${panel.lossBars.length}, minmax(0, 1fr))` }"
                >
                  <DataTooltip
                    v-for="bar in panel.lossBars" :key="bar.key" placement="top" :content="bar.tooltip"
                    class="h-full w-full" content-class="whitespace-pre-wrap w-max px-1.5 !leading-[1.2] text-[11px]"
                  >
                    <span
                      class="block h-full w-full rounded-[1px] transition-transform duration-150 group-hover/data-tooltip:scale-y-200"
                      :class="bar.className"
                    />
                  </DataTooltip>
                </div>
              </div>
            </div>
          </div>
        </div>
        <!-- 标签行：紧凑模式已上移到头部（系统 logo 之前），此处不再重复 -->
        <div v-if="customTags.length > 0 && !compact" class="flex shrink-0 flex-wrap gap-1 items-center">
          <Badge
            v-for="(tag, index) in customTags" :key="index" variant="outline"
            class="!text-[11px] rounded text-muted-foreground border-muted-foreground/10 px-1.5"
          >
            {{ tag }}
          </Badge>
        </div>
      </div>
    </template>
  </CardX>
</template>

<style scoped>
.node-card {
  position: relative;
}
</style>
