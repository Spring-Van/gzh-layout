<template>
  <div v-if="items.length" class="shrink-0 border-b border-border-subtle bg-surface">
    <div class="flex items-center gap-2 px-3 py-1.5">
      <span class="text-[11px] font-medium text-text-primary">口径确认</span>
      <span
        class="rounded border px-1.5 py-0.5 text-[10px]"
        :class="
          pending
            ? 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400'
            : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
        "
      >
        {{ pending ? `待回答 ${pending} 项` : '已全部确认' }}
      </span>
      <span class="min-w-0 flex-1 truncate text-[10px] text-text-muted">
        {{ paused ? '这些口径会决定产出的写法，定完再往下生成' : '改完点「只更新报告」，会替换报告末尾的口径小节' }}
      </span>
      <button
        class="shrink-0 rounded p-0.5 text-text-muted transition-colors hover:text-text-primary"
        :title="collapsed ? '展开' : '收起'"
        @click="collapsed = !collapsed"
      >
        <ChevronDown class="h-3.5 w-3.5 transition-transform" :class="collapsed ? '-rotate-90' : ''" />
      </button>
    </div>

    <div v-if="!collapsed" class="custom-scrollbar max-h-[190px] space-y-1.5 overflow-y-auto px-3 pb-2">
      <div
        v-for="(item, index) in items"
        :key="index"
        class="rounded-md border border-border-subtle bg-app-bg px-2 py-1.5"
      >
        <div class="flex items-baseline gap-1.5">
          <span class="text-[11px] text-text-primary">{{ index + 1 }}. {{ item.field }}</span>
          <span v-if="item.answer" class="text-[10px] text-emerald-600 dark:text-emerald-400">
            {{ item.answerSource === 'default' ? '采用默认值' : '已确认' }}
          </span>
        </div>
        <p v-if="item.impact" class="mt-0.5 text-[10px] leading-4 text-text-muted">缺失影响：{{ item.impact }}</p>
        <input
          v-model="answers[index]"
          class="mt-1 w-full rounded border border-border-subtle bg-input-bg px-2 py-1 text-[11px] text-text-primary placeholder-text-muted focus:border-cyan-500/50 focus:outline-none disabled:opacity-60"
          :placeholder="`留空则按默认取值：${item.suggest?.trim() || FALLBACK_ANSWER}`"
          :disabled="disabled"
          spellcheck="false"
        />
      </div>
    </div>

    <div v-if="!collapsed" class="flex items-center gap-1.5 px-3 pb-2">
      <button
        class="rounded-md border border-border-subtle px-2 py-0.5 text-[10px] text-text-secondary transition-colors hover:text-text-primary disabled:opacity-40"
        :disabled="disabled"
        :title="`未填写的条目一律采用建议默认值${paused ? '，再继续往下生成' : ''}`"
        @click="apply(true, paused)"
      >
        {{ paused ? '用建议默认值继续' : '全部用默认值' }}
      </button>
      <button
        class="ml-auto rounded-md bg-accent-gradient px-2.5 py-0.5 text-[10px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-40"
        :disabled="disabled"
        :title="paused ? '把口径写入报告，然后继续生成关键指令' : '只更新报告文本，不触发后续生成'"
        @click="apply(false, paused)"
      >
        {{ paused ? '应用回答并继续' : '只更新报告' }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 需求报告的「待确认口径」面板。
 *
 * 报告里的 unknowns 如果没人回答，就会以「先向用户确认」的形式回流进提示词正文，
 * 让产物永远停在提问。所以这里必须给出一条出路：要么用户补一句，要么明确采用默认值，
 * 两者都会把结论写进报告末尾的口径小节，下游只认报告文本。
 */
import { computed, reactive, ref, watch } from 'vue'
import { ChevronDown } from 'lucide-vue-next'
import { answersFor, FALLBACK_ANSWER, unresolvedUnknowns, withAnswers } from '../services/requirementReport'
import type { RequirementAnalysis } from '../types'

const props = defineProps<{
  analysis: RequirementAnalysis | null
  /** 流程正停在「等口径」这一步 */
  paused: boolean
  disabled?: boolean
}>()

const emit = defineEmits<{
  /** 口径已写进需求卡；continueRun 为 true 时父级应继续往下生成 */
  apply: [analysis: RequirementAnalysis, continueRun: boolean]
}>()

const items = computed(() => props.analysis?.card.unknowns ?? [])
const pending = computed(() => unresolvedUnknowns(props.analysis).length)

const answers = reactive<Record<number, string>>({})
const collapsed = ref(false)

/** 打开报告或换了一份报告时，用已有答复回填输入框 */
watch(
  () => props.analysis,
  analysis => {
    for (const key of Object.keys(answers)) delete answers[Number(key)]
    Object.assign(answers, answersFor(analysis))
  },
  { immediate: true },
)

/** 流程停在等口径时默认展开，否则保持用户上次的收起状态 */
watch(
  () => props.paused,
  paused => {
    if (paused) collapsed.value = false
  },
  { immediate: true },
)

function apply(fillDefaults: boolean, continueRun: boolean): void {
  if (!props.analysis || props.disabled) return
  const next = withAnswers(props.analysis, answers, fillDefaults)
  emit('apply', next, continueRun)
}
</script>
