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

      <span v-if="payload" class="ml-auto shrink-0 text-[10px] text-text-muted">
        {{ payload.result.changes.length }} 处改动
      </span>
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
        这条反馈没有产生可安全应用的改动。
      </p>
      <p v-else class="px-4 py-3 text-[11px] leading-5 text-text-muted">在左侧发送反馈后，这里会显示可应用的改动。</p>
    </div>

    <!-- 优化结果：可编辑正文 + 变量 / 本地检查 -->
    <template v-else>
      <textarea
        :value="content"
        class="min-h-0 flex-1 resize-none bg-app-bg px-4 py-3 font-mono text-[13px] leading-6 text-text-primary placeholder-text-muted focus:outline-none"
        placeholder="应用建议后，优化结果会写回这里；也可以直接手动修改。"
        spellcheck="false"
        @input="emit('update:content', ($event.target as HTMLTextAreaElement).value)"
      />

      <div class="shrink-0 border-t border-border-subtle bg-surface px-3 py-1.5">
        <div class="flex items-center gap-2 text-[10px] text-text-muted">
          <span>变量 {{ variables.length ? variables.join('、') : '无' }}</span>
          <span class="ml-auto">{{ content.length }} 字</span>
        </div>
        <ul v-if="issues.length" class="mt-1 space-y-0.5">
          <li
            v-for="issue in issues.slice(0, 3)"
            :key="issue.id"
            class="truncate text-[10px]"
            :class="issue.level === 'warn' ? 'text-amber-400' : 'text-text-muted'"
            :title="`${issue.message} — ${issue.hint}`"
          >
            · {{ issue.message }}
          </li>
        </ul>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
/** 优化模式右侧：质量分析 / 优化建议 / 优化结果，与生成模式的页签结构保持一致 */
import { computed } from 'vue'
import { LoaderCircle } from 'lucide-vue-next'
import { extractVariables, lintPrompt } from '../services/promptLint'
import type { OptimizePayload, OptimizeStageKey } from '../types'

const props = defineProps<{
  payload: OptimizePayload | null
  activeStage: OptimizeStageKey
  content: string
  /** 正在分析的页签，用于显示 loading */
  loadingStage?: OptimizeStageKey | null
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

const variables = computed(() => extractVariables(props.content))
const issues = computed(() => lintPrompt(props.content))
</script>
