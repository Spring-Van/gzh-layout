<template>
  <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4">
    <section
      class="flex max-h-[min(700px,calc(100vh-3rem))] w-[min(540px,100%)] flex-col overflow-hidden rounded-xl border border-border-subtle bg-white dark:bg-[#111827] shadow-2xl"
    >
      <header class="flex shrink-0 items-start justify-between border-b border-border-subtle px-5 py-3">
        <div>
          <h2 class="text-sm font-semibold text-text-primary">AI 评分</h2>
          <p class="mt-0.5 text-[11px] text-text-muted">
            {{ review?.modelName ? `由 ${review.modelName} 按评分规则评审` : '按评分规则检查结构、约束与可执行性' }}
          </p>
        </div>
        <button class="rounded-md p-1 text-text-muted hover:text-text-primary" title="关闭" @click="emit('close')">
          <svg class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </header>

      <div class="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        <div v-if="reviewing && !review" class="flex items-center justify-center gap-2 py-16 text-[11px] text-text-muted">
          <LoaderCircle class="h-4 w-4 animate-spin" />
          正在评分，可能需要几秒…
        </div>

        <p v-else-if="error && !review" class="rounded-lg border border-rose-500/30 bg-rose-500/5 px-3 py-2 text-[11px] text-rose-400">
          {{ error }}
        </p>

        <template v-else-if="review">
          <div class="flex items-center gap-4">
            <div
              class="flex h-16 w-16 shrink-0 flex-col items-center justify-center rounded-full border-2"
              :class="levelBorder"
            >
              <span class="text-xl font-semibold" :class="levelText">{{ review.total }}</span>
              <span class="text-[10px] text-text-muted">满分 100</span>
            </div>
            <div class="min-w-0 flex-1">
              <p class="text-xs font-medium" :class="levelText">{{ review.level }}</p>
              <p class="mt-0.5 text-[11px] leading-5 text-text-secondary">{{ review.advice }}</p>
              <p v-if="stale" class="mt-1 text-[10px] text-amber-400">正文已修改，这份评分基于修改前的内容</p>
            </div>
          </div>

          <ul class="mt-4 space-y-2">
            <li v-for="item in review.items" :key="item.label">
              <div class="mb-1 flex items-baseline gap-2 text-[10px]">
                <span class="shrink-0 text-text-secondary">{{ item.label }}</span>
                <span class="ml-auto shrink-0" :class="item.score / item.max >= 0.75 ? 'text-emerald-400' : 'text-amber-400'">
                  {{ item.score }}/{{ item.max }}
                </span>
              </div>
              <div class="h-1 w-full overflow-hidden rounded-full bg-elevated">
                <div class="h-full rounded-full bg-accent" :style="{ width: `${(item.score / item.max) * 100}%` }" />
              </div>
              <p v-if="item.comment" class="mt-1 text-[10px] text-text-muted">{{ item.comment }}</p>
            </li>
          </ul>

          <div v-if="review.issues.length" class="mt-4">
            <p class="mb-1 text-[10px] text-text-muted">待修改</p>
            <ul class="space-y-1.5">
              <li
                v-for="(issue, index) in review.issues"
                :key="index"
                class="rounded-lg border border-border-subtle bg-app-bg px-2.5 py-1.5"
              >
                <p class="text-[11px] text-text-primary">{{ issue.message }}</p>
                <p v-if="issue.fix" class="mt-0.5 text-[10px] leading-4 text-text-muted">改法：{{ issue.fix }}</p>
              </li>
            </ul>
          </div>

          <p v-if="error" class="mt-3 text-[10px] text-rose-400">{{ error }}</p>
        </template>
      </div>

      <footer class="flex shrink-0 items-center gap-2 border-t border-border-subtle px-5 py-3">
        <button
          class="rounded-md border border-border-subtle px-3 py-1 text-[11px] text-text-secondary hover:text-text-primary disabled:opacity-40"
          :disabled="reviewing"
          @click="emit('refresh')"
        >
          {{ reviewing ? '评分中…' : review ? '重新评分' : '开始评分' }}
        </button>
        <button
          class="ml-auto rounded-md border border-border-subtle px-3 py-1 text-[11px] text-text-secondary hover:text-text-primary"
          @click="emit('close')"
        >
          关闭
        </button>
        <button
          class="rounded-md bg-accent-gradient px-3 py-1 text-[11px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-40"
          :disabled="!review || reviewing"
          @click="handleOptimize"
        >
          按建议优化
        </button>
      </footer>
    </section>
  </div>
</template>

<script setup lang="ts">
/**
 * AI 评分详情：分数、维度、问题与改法。
 * 「按建议优化」只把评审意见交回生成面板，由它重跑最终稿。
 */
import { computed } from 'vue'
import { LoaderCircle } from 'lucide-vue-next'
import type { PromptReview } from '../types'

const props = defineProps<{
  review: PromptReview | null
  reviewing: boolean
  error: string
  /** 评分后正文又被修改过 */
  stale: boolean
}>()

const emit = defineEmits<{
  close: []
  refresh: []
  optimize: [note: string]
}>()

const levelText = computed(() => {
  const total = props.review?.total ?? 0
  return total >= 75 ? 'text-emerald-400' : total >= 60 ? 'text-amber-400' : 'text-rose-400'
})

const levelBorder = computed(() => {
  const total = props.review?.total ?? 0
  return total >= 75 ? 'border-emerald-500/50' : total >= 60 ? 'border-amber-500/50' : 'border-rose-500/50'
})

/** 把评分结论拼成一段可直接用于重生成的修改意见 */
function handleOptimize(): void {
  const review = props.review
  if (!review) return
  const lines = [
    `请按 AI 评分结果优化当前提示词（当前 ${review.total} 分，${review.level}）。`,
    review.advice ? `总体建议：${review.advice}` : '',
    ...review.issues.map((issue, index) => {
      const fix = issue.fix ? `，改法：${issue.fix}` : ''
      return `${index + 1}. ${issue.message}${fix}`
    }),
    '保留原有结构与可用内容，只针对上述问题修改。',
  ]
  emit('optimize', lines.filter(Boolean).join('\n'))
}
</script>
