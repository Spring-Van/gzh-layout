<template>
  <button
    class="flex items-center gap-1 rounded-md border border-border-subtle px-2 py-0.5 text-[10px] transition-colors hover:text-text-primary disabled:opacity-40"
    :class="scoreColor"
    :disabled="disabled || (!content.trim() && !state.rounds.length)"
    :title="flow.stale.value ? '正文已修改，请重新评分' : '查看 AI 评分和优化记录'"
    @click="flow.openReview"
  >
    <LoaderCircle v-if="flow.busy.value" class="h-3 w-3 shrink-0 animate-spin" />
    <Sparkles v-else class="h-3 w-3 shrink-0" />
    {{ label }}
  </button>
  <PromptReviewDialog
    v-if="flow.open.value"
    :review="flow.state.value.review"
    :reviewing="flow.reviewing.value"
    :error="flow.error.value"
    :stale="flow.stale.value"
    :has-context="Boolean(flow.state.value.context)"
    :round="flow.round.value"
    :rounds="flow.state.value.rounds"
    :busy="flow.busy.value || disabled"
    :conflict="flow.conflict.value"
    @close="flow.open.value = false"
    @refresh="flow.refresh"
    @optimize="flow.optimize()"
    @continue="flow.optimize(true)"
    @retry="flow.retry"
    @adopt="flow.adopt"
    @keep="flow.keep"
    @select-round="flow.selectedId.value = $event"
  />
</template>

<script setup lang="ts">
/** 评分入口与弹窗控制器，两种工作台模式均通过同一宿主插槽使用。 */
import { computed, onBeforeUnmount, watch } from 'vue'
import { LoaderCircle, Sparkles } from 'lucide-vue-next'
import type { PromptReviewState, PromptVersionSource } from '../types'
import { usePromptReviewFlow } from '../services/usePromptReviewFlow'
import PromptReviewDialog from './PromptReviewDialog.vue'

const props = defineProps<{
  state: PromptReviewState
  content: string
  sessionId: string | null
  projectId: string | null
  origin: PromptVersionSource
  disabled: boolean
  adopt: (id: string) => Promise<void>
}>()
const emit = defineEmits<{
  'update:state': [state: PromptReviewState]
  busy: [value: boolean]
}>()
const flow = usePromptReviewFlow(props, next => emit('update:state', next), id => props.adopt(id))
watch(flow.busy, value => emit('busy', value), { immediate: true, flush: 'sync' })
/**
 * 卸载时补一次 false：宿主用同一个 reviewBusy 锁正文编辑，
 * 如果本组件在评分途中被卸载（换会话会让结果面板按 key 重建），true 会永久留下。
 */
onBeforeUnmount(() => emit('busy', false))
const scoreColor = computed(() => {
  if (flow.stale.value) return 'text-amber-500'
  const total = flow.state.value.review?.total
  return total === undefined ? 'text-text-secondary'
    : total >= 75 ? 'text-emerald-500' : total >= 60 ? 'text-amber-500' : 'text-rose-500'
})
const label = computed(() => {
  if (flow.busy.value) return flow.reviewing.value ? '评分中…' : '优化复评中…'
  const review = flow.state.value.review
  return review ? `评分 ${review.total} · ${flow.stale.value ? '已过期' : review.level}` : 'AI 评分'
})
</script>
