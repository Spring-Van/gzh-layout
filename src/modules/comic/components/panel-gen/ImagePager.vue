<script setup lang="ts">
/**
 * 紧凑的「◀ n/m ▶」翻页器：单图调整里给「当前结果图 / 上一结果图」选具体是哪一张。
 *
 * 只做翻页，不持有状态 —— 索引归调用方管（当前图要同步到项目选中图，
 * 上一结果图只是本次请求的参数，两者的生命周期不一样）。
 * 首尾不给翻：越界由调用方 clamp，这里只是把边界画出来。
 */
import { ChevronLeft, ChevronRight } from 'lucide-vue-next'

defineProps<{
  /** 当前索引（0 起）。 */
  index: number
  /** 候选总数。 */
  total: number
}>()

defineEmits<{
  (e: 'step', direction: -1 | 1): void
}>()
</script>

<template>
  <div class="flex shrink-0 items-center gap-0.5 rounded border border-border-subtle px-0.5 py-[1px]">
    <button
      class="flex h-4 w-4 items-center justify-center rounded-[3px] text-text-muted transition-colors hover:bg-elevated hover:text-text-primary disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent"
      :disabled="index <= 0"
      title="上一张"
      @click="$emit('step', -1)"
    ><ChevronLeft :size="11" /></button>
    <span class="min-w-[26px] text-center text-[10px] tabular-nums text-text-secondary">{{ index + 1 }}/{{ total }}</span>
    <button
      class="flex h-4 w-4 items-center justify-center rounded-[3px] text-text-muted transition-colors hover:bg-elevated hover:text-text-primary disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent"
      :disabled="index >= total - 1"
      title="下一张"
      @click="$emit('step', 1)"
    ><ChevronRight :size="11" /></button>
  </div>
</template>
