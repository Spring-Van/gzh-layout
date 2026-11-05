<template>
  <div v-if="showSummary" class="space-y-4">
    <div class="grid grid-cols-3 gap-2">
      <div class="rounded-lg border border-border-subtle bg-app-bg px-2.5 py-2">
        <p class="truncate text-[11px] text-text-muted">{{ round.parentRoundId ? '上轮候选稿' : '优化前原稿' }}</p>
        <p class="mt-0.5 text-xl font-semibold text-text-primary">{{ round.sourceReview.total }}<span class="ml-0.5 text-[10px] font-normal text-text-muted">/100</span></p>
        <p class="truncate text-[11px] text-text-secondary">{{ round.sourceReview.level }}</p>
      </div>
      <div class="rounded-lg border border-border-subtle bg-app-bg px-2.5 py-2">
        <p class="truncate text-[11px] text-text-muted">本轮候选稿</p>
        <p class="mt-0.5 text-xl font-semibold text-text-primary">{{ round.candidateReview?.total ?? '—' }}<span class="ml-0.5 text-[10px] font-normal text-text-muted">/100</span></p>
        <p class="truncate text-[11px] text-text-secondary">{{ round.candidateReview?.level ?? '等待复评' }}</p>
      </div>
      <div class="rounded-lg border border-border-subtle bg-app-bg px-2.5 py-2">
        <p class="truncate text-[11px] text-text-muted">总分变化</p>
        <p class="mt-0.5 text-xl font-semibold" :class="deltaColor(delta)">{{ delta === null ? '—' : formatDelta(delta) }}</p>
        <p class="truncate text-[11px] text-text-secondary">{{ delta === null ? '复评后才显示' : delta > 0 ? '分数上升' : delta < 0 ? '分数下降' : '分数持平' }}</p>
      </div>
    </div>

    <section>
      <h3 class="mb-2 text-xs font-semibold text-text-primary">六维评分对比</h3>
      <div class="overflow-hidden rounded-lg border border-border-subtle">
        <table class="w-full table-fixed text-left text-[11px]">
          <thead class="bg-app-bg text-text-muted"><tr><th class="px-2 py-1.5 font-normal">维度</th><th class="px-1 py-1.5 text-center font-normal">优化前</th><th class="px-1 py-1.5 text-center font-normal">候选稿</th><th class="px-1 py-1.5 text-center font-normal">变化</th></tr></thead>
          <tbody>
            <tr v-for="item in dimensions" :key="item.label" class="border-t border-border-subtle text-text-secondary">
              <td class="truncate px-2 py-1.5">{{ item.label }}</td>
              <td class="whitespace-nowrap px-1 py-1.5 text-center">{{ item.before }}/{{ item.max }}</td>
              <td class="whitespace-nowrap px-1 py-1.5 text-center">{{ item.after === null ? '—' : `${item.after}/${item.max}` }}</td>
              <td class="whitespace-nowrap px-1 py-1.5 text-center" :class="deltaColor(item.delta)">{{ item.delta === null ? '—' : formatDelta(item.delta) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section class="rounded-lg border border-border-subtle p-3">
      <h3 class="text-xs font-semibold text-text-primary">优化前的建议与问题</h3>
      <p class="mt-2 text-xs leading-5 text-text-secondary">{{ round.sourceReview.advice }}</p>
      <ul class="mt-2 space-y-2">
        <li v-for="(issue, index) in round.sourceReview.issues" :key="index" class="border-t border-border-subtle pt-2 text-xs">
          <p class="text-text-primary">{{ issue.message }}</p><p v-if="issue.fix" class="mt-1 leading-5 text-text-muted">改法：{{ issue.fix }}</p>
        </li>
      </ul>
      <p v-if="!round.sourceReview.issues.length" class="mt-2 text-xs text-text-muted">本轮优化前没有待改问题。</p>
    </section>
  </div>

  <div v-if="showContent" class="space-y-4">
    <section v-if="round.candidateContent">
      <div class="mb-2 flex flex-wrap items-center gap-2">
        <h3 class="mr-auto text-xs font-semibold text-text-primary">正文对比</h3>
        <button v-for="tab in tabs" :key="tab.key" class="rounded-md border px-2 py-1 text-xs" :class="view === tab.key ? 'border-accent text-accent' : 'border-border-subtle text-text-muted hover:text-text-primary'" @click="view = tab.key">{{ tab.label }}</button>
      </div>
      <template v-if="view === 'diff'">
        <p class="mb-2 text-xs text-text-muted">新增 {{ summary.added }} 行 · 删除 {{ summary.removed }} 行<span v-if="!summary.added && !summary.removed"> · 正文没有变化</span></p>
        <div class="overflow-hidden rounded-lg border border-border-subtle font-mono text-xs leading-5">
          <div v-for="(line, index) in diff" :key="index" class="flex min-w-0 gap-2 px-3" :class="line.type === 'add' ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' : line.type === 'remove' ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400' : 'text-text-secondary'">
            <span class="w-3 shrink-0 select-none">{{ line.type === 'add' ? '+' : line.type === 'remove' ? '−' : ' ' }}</span>
            <span class="min-w-0 whitespace-pre-wrap break-words">{{ line.text || ' ' }}</span>
          </div>
        </div>
      </template>
      <pre v-else class="whitespace-pre-wrap break-words rounded-lg border border-border-subtle bg-app-bg p-3 text-xs leading-5 text-text-secondary">{{ view === 'source' ? round.sourceContent : round.candidateContent }}</pre>
    </section>

    <section class="rounded-lg border border-border-subtle p-3">
      <h3 class="text-xs font-semibold text-text-primary">复评后的建议与待改问题</h3>
      <template v-if="round.candidateReview">
        <section v-if="round.candidateReview.blockers?.length" class="mt-2 rounded-lg border border-rose-500/30 bg-rose-500/5 px-3 py-2">
          <h4 class="text-[11px] font-semibold text-rose-600 dark:text-rose-400">阻塞项</h4>
          <ul class="mt-1 space-y-1">
            <li v-for="(blocker, index) in round.candidateReview.blockers" :key="index" class="text-[11px] leading-5 text-text-secondary">{{ index + 1 }}. {{ blocker }}</li>
          </ul>
        </section>
        <p class="mt-2 text-xs leading-5 text-text-secondary">{{ round.candidateReview.advice }}</p>
        <ul class="mt-2 space-y-2">
          <li v-for="(issue, index) in round.candidateReview.issues" :key="index" class="border-t border-border-subtle pt-2 text-xs">
            <span class="mb-1 inline-block rounded border border-border-subtle px-1.5 py-0.5 text-[10px] text-text-muted">{{ repeated(issue.message) ? '仍需处理' : '本次提出' }}</span>
            <p class="text-text-primary">{{ issue.message }}</p><p v-if="issue.fix" class="mt-1 leading-5 text-text-muted">改法：{{ issue.fix }}</p>
          </li>
        </ul>
        <p v-if="!round.candidateReview.issues.length" class="mt-2 text-xs text-text-muted">本次复评未列出待改问题。</p>
        <p class="mt-3 text-[11px] leading-5 text-text-muted">“仍需处理”按相同问题文本匹配；“本次提出”不一定是新增缺陷，未再提及也不代表已解决。</p>
      </template>
      <p v-else class="mt-2 text-xs text-text-muted">候选稿复评完成后显示。</p>
    </section>
  </div>
</template>

<script setup lang="ts">
/** 本轮正文、六维评分与问题的只读对比；按弹窗左右栏拆分展示，评分下降时同样完整呈现。 */
import { computed, ref, watch } from 'vue'
import type { PromptReviewRound } from '../types'
import { diffPromptLines, summarizeDiff } from '../services/promptDiff'
const props = defineProps<{ round: PromptReviewRound; part?: 'summary' | 'content' }>()
/** 左栏展示分数与评分变化，右栏展示正文差异与复评问题。 */
const showSummary = computed(() => props.part !== 'content')
const showContent = computed(() => props.part !== 'summary')
const view = ref<'diff' | 'source' | 'candidate'>('diff')
const tabs = [{ key: 'diff', label: '改动差异' }, { key: 'source', label: '优化前全文' }, { key: 'candidate', label: '候选稿全文' }] as const
watch(() => props.round.id, () => { view.value = 'diff' })
const diff = computed(() => props.round.candidateContent ? diffPromptLines(props.round.sourceContent, props.round.candidateContent) : [])
const summary = computed(() => summarizeDiff(diff.value))
const delta = computed(() => props.round.candidateReview ? props.round.candidateReview.total - props.round.sourceReview.total : null)
const dimensions = computed(() => props.round.sourceReview.items.map(item => {
  const after = props.round.candidateReview?.items.find(entry => entry.label === item.label)?.score ?? null
  return { label: item.label, before: item.score, after, max: item.max, delta: after === null ? null : after - item.score }
}))
/** 明确保留 +、负值和 0，不把持平或下降包装为提升。 */
function formatDelta(value: number): string { return value > 0 ? `+${value}` : String(value) }
/** 状态颜色只反映评分变化，并不意味着候选稿应被自动采用。 */
function deltaColor(value: number | null): string {
  return value === null || value === 0 ? 'text-text-muted' : value > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
}
/** 只匹配同文问题，不把不同措辞误判为新增或已解决。 */
function repeated(message: string): boolean {
  return props.round.sourceReview.issues.some(issue => issue.message.trim() === message.trim())
}
</script>
