<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-hidden">
    <!-- 与生成模式一致：页签常驻，按阶段切换 -->
    <div class="flex h-9 shrink-0 items-center gap-1 border-b border-border-subtle bg-surface px-2">
      <button
        v-for="tab in TABS"
        :key="tab.key"
        class="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] transition-colors"
        :class="
          activeStage === tab.key
            ? 'bg-cyan-500/10 text-accent'
            : 'text-text-secondary hover:bg-elevated hover:text-text-primary'
        "
        @click="emit('update:activeStage', tab.key)"
      >
        {{ tab.label }}
        <LoaderCircle v-if="loadingStage === tab.key" class="h-3 w-3 shrink-0 animate-spin" />
      </button>

      <div class="ml-auto flex shrink-0 items-center gap-2">
        <span v-show="activeStage === 'final'"><slot name="review" /></span>
        <span v-if="payload" class="text-[10px] text-text-muted">{{ payload.result.changes.length }} 处改动</span>
      </div>
    </div>

    <!-- 质量分析：诊断问题 -->
    <div v-if="activeStage === 'analysis'" class="min-h-0 flex-1 space-y-2 overflow-y-auto bg-app-bg px-3 py-3">
      <template v-if="payload">
        <template v-if="payload.result.diagnosis.length">
          <div
            v-for="(item, index) in payload.result.diagnosis"
            :key="index"
            class="rounded-lg border border-border-subtle bg-surface px-3 py-2"
          >
            <p class="text-[11px] font-medium text-text-primary">
              <span class="text-accent">{{ item.segment }}</span>
              <span class="text-text-muted"> · {{ item.type }}</span>
            </p>
            <p class="mt-1 text-[11px] leading-5 text-text-secondary">{{ item.issue }}</p>
            <p v-if="item.evidence" class="mt-1 text-[10px] leading-4 text-text-muted">原文：{{ item.evidence }}</p>
          </div>
        </template>
        <p v-else class="text-[11px] text-text-muted">这次反馈没有发现结构性问题。</p>

        <p v-if="payload.result.untouched" class="text-[10px] text-text-muted">
          未改动：{{ payload.result.untouched }}
        </p>
        <p v-if="payload.result.outOfScope.length" class="text-[10px] text-text-muted">
          超出范围：{{ payload.result.outOfScope.join('；') }}
        </p>
      </template>
      <p v-else class="text-[11px] leading-5 text-text-muted">在左侧发送反馈后，这里会显示逐段诊断。</p>
    </div>

    <!-- 优化建议：逐条改动对照 -->
    <div v-else-if="activeStage === 'advice'" class="flex min-h-0 flex-1 flex-col">
      <div v-if="payload?.result.changes.length" class="min-h-0 flex-1 space-y-2 overflow-y-auto bg-app-bg px-3 py-3">
        <div
          v-for="(change, index) in payload.result.changes"
          :key="index"
          class="rounded-lg border border-border-subtle bg-surface px-3 py-2"
        >
          <p class="text-[11px] font-medium text-text-primary">{{ change.segment }} · {{ change.reason }}</p>
          <div class="mt-1.5 space-y-1">
            <pre class="whitespace-pre-wrap rounded border border-rose-500/20 bg-rose-500/5 p-1.5 font-mono text-[11px] leading-5 text-rose-300">{{ change.before }}</pre>
            <pre class="whitespace-pre-wrap rounded border border-emerald-500/20 bg-emerald-500/5 p-1.5 font-mono text-[11px] leading-5 text-emerald-300">{{ change.after }}</pre>
          </div>
        </div>
        <p class="px-1 text-[10px] text-text-muted">确认后在右上角点「应用并保存」。</p>
      </div>
      <p v-else-if="payload" class="px-4 py-3 text-[11px] leading-5 text-text-muted">
        这条反馈没有产生可安全应用的改动。需要调整段落结构或整体重写时，请回「生成」重新跑一遍。
      </p>
      <p v-else class="px-4 py-3 text-[11px] leading-5 text-text-muted">在左侧发送反馈后，这里会显示可应用的改动。</p>
    </div>

    <!-- 优化结果：可编辑正文 + 与生成模式一致的交付门禁底栏 -->
    <template v-else>
      <textarea
        :value="content"
        class="min-h-0 flex-1 resize-none bg-app-bg px-4 py-3 font-mono text-[13px] leading-6 text-text-primary placeholder-text-muted focus:outline-none"
        placeholder="应用建议后，优化结果会写回这里；也可以直接手动修改。"
        spellcheck="false"
        @input="emit('update:content', ($event.target as HTMLTextAreaElement).value)"
      />

      <div class="flex shrink-0 flex-wrap items-center gap-2 border-t border-border-subtle bg-surface px-3 py-1.5 text-[11px]">
        <span class="rounded border px-1.5 py-0.5 text-[10px]" :class="gradeClass">{{ delivery.label }}</span>
        <span class="min-w-0 flex-1 truncate text-text-muted" :title="delivery.reasons.join('；')">
          {{ delivery.reasons[0] || '已满足可交付条件' }}
        </span>
        <span v-if="blocks.length" class="text-rose-600 dark:text-rose-400">{{ blocks[0].message }}</span>
        <span v-else-if="warns.length" class="text-amber-600 dark:text-amber-400">{{ warns[0].message }}</span>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
/** 优化模式右侧：质量分析 / 优化建议 / 优化结果，与生成模式的页签结构保持一致 */
import { computed } from 'vue'
import { LoaderCircle } from 'lucide-vue-next'
import { assessDelivery, lintPrompt } from '../services/promptLint'
import type { FrameworkKey, OptimizePayload, OptimizeStageKey, PromptReview } from '../types'
import { DELIVERY_GRADE_META } from '../types'

const props = defineProps<{
  payload: OptimizePayload | null
  activeStage: OptimizeStageKey
  content: string
  /** 正在分析的页签，用于显示 loading */
  loadingStage?: OptimizeStageKey | null
  /** 与当前正文对应的评分；过期时由父级传 null */
  review?: PromptReview | null
  /** 同一版本是否已有两次以上试跑 */
  verified?: boolean
  /** 当前产物骨架，决定本地检查口径 */
  frameworkKey?: FrameworkKey
}>()

const emit = defineEmits<{
  'update:activeStage': [key: OptimizeStageKey]
  'update:content': [value: string]
}>()

const TABS: Array<{ key: OptimizeStageKey; label: string }> = [
  { key: 'analysis', label: '质量分析' },
  { key: 'advice', label: '优化建议' },
  { key: 'final', label: '优化结果' },
]

const issues = computed(() => lintPrompt(props.content, props.frameworkKey))
const blocks = computed(() => issues.value.filter(issue => issue.level === 'block'))
const warns = computed(() => issues.value.filter(issue => issue.level === 'warn'))
const delivery = computed(() => assessDelivery(props.review ?? null, props.content, Boolean(props.verified), props.frameworkKey))
const gradeClass = computed(() => DELIVERY_GRADE_META[delivery.value.grade].className)
</script>
