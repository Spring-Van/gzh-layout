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
        <span v-if="payload" class="text-[10px] text-text-muted">{{
          payload.result.mode === 'rebuild' ? '整体重写' : `${payload.result.changes.length} 处改动`
        }}</span>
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
      <!-- 结构不成立时整篇重写，不再逐段对照 -->
      <div v-if="payload?.result.mode === 'rebuild'" class="min-h-0 flex-1 overflow-y-auto bg-app-bg px-3 py-3">
        <div class="rounded-lg border border-border-subtle bg-surface px-3 py-2">
          <p class="text-[11px] font-medium text-text-primary">整体重写 · 原结构不成立</p>
          <p class="mt-1 text-[11px] leading-5 text-text-secondary">
            {{ payload.result.summary || '已按决策点重排，原有约束与变量保留。' }}
          </p>
          <p class="mt-1 text-[10px] text-text-muted">结果已写入「优化结果」页，可编辑后保存为新版本。</p>
        </div>
        <p v-if="payload.result.diagnosis.length" class="mt-2 text-[10px] text-text-muted">
          诊断 {{ payload.result.diagnosis.length }} 条，见「质量分析」页。
        </p>
      </div>
      <div v-else-if="payload?.result.changes.length" class="min-h-0 flex-1 space-y-2 overflow-y-auto bg-app-bg px-3 py-3">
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
        这次没有产生可应用的改动，诊断见「质量分析」页。换一种说法描述问题，或直接要求「按决策点整体重写」都可以。
      </p>
      <p v-else class="px-4 py-3 text-[11px] leading-5 text-text-muted">在左侧发送反馈后，这里会显示可应用的改动。</p>
    </div>

    <!-- 优化结果：可编辑正文 + 与生成模式一致的底部字数条 -->
    <template v-else>
      <template v-if="contentVisible">
        <textarea
          :value="content"
          class="min-h-0 flex-1 resize-none bg-app-bg px-4 py-3 font-mono text-[13px] leading-6 text-text-primary placeholder-text-muted focus:outline-none"
          placeholder="应用建议后，优化结果会写回这里；也可以直接手动修改。"
          spellcheck="false"
          @input="emit('update:content', ($event.target as HTMLTextAreaElement).value)"
        />

        <!-- 底部只显示字数；本地校验与交付等级已移除（2026-11-06） -->
        <div class="flex h-6 shrink-0 items-center justify-end border-t border-border-subtle bg-surface px-3 text-[10px] text-text-muted">
          {{ charCount.toLocaleString() }} 字
        </div>
      </template>
      <!-- 刚载入（还没发出反馈）时不预填正文，避免把原文当成已完成的优化结果 -->
      <p v-else class="min-h-0 flex-1 bg-app-bg px-4 py-3 text-[11px] leading-5 text-text-muted">
        还没有优化结果：在左侧描述问题后发送，诊断与结果会出现在这里。
      </p>
    </template>
  </div>
</template>

<script setup lang="ts">
/** 优化模式右侧：质量分析 / 优化建议 / 优化结果，与生成模式的页签结构保持一致 */
import { computed } from 'vue'
import { LoaderCircle } from 'lucide-vue-next'
import type { OptimizePayload, OptimizeStageKey } from '../types'

const props = withDefaults(defineProps<{
  payload: OptimizePayload | null
  activeStage: OptimizeStageKey
  content: string
  /** 正在分析的页签，用于显示 loading */
  loadingStage?: OptimizeStageKey | null
  /** 是否展示正文；从广场「优化」载入且还没跑出结果时为 false（三个页签都留空） */
  contentVisible?: boolean
}>(), {
  contentVisible: true,
})

const emit = defineEmits<{
  'update:activeStage': [key: OptimizeStageKey]
  'update:content': [value: string]
}>()

const TABS: Array<{ key: OptimizeStageKey; label: string }> = [
  { key: 'analysis', label: '质量分析' },
  { key: 'advice', label: '优化建议' },
  { key: 'final', label: '优化结果' },
]

/** 字数：不计空白，换行与缩进不算 */
const charCount = computed(() => props.content.replace(/\s/g, '').length)
</script>
