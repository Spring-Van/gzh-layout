<template>
  <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/80 px-4 backdrop-blur-sm">
    <section class="flex h-[min(720px,calc(100vh-3rem))] w-[min(840px,100%)] flex-col overflow-hidden rounded-xl border border-border-subtle bg-dialog shadow-2xl">
      <header class="flex shrink-0 items-center justify-between border-b border-border-subtle px-5 py-3">
        <div>
          <h2 class="text-sm font-semibold text-text-primary">规则设置</h2>
          <p class="mt-0.5 text-[11px] text-text-muted">
            {{ mode === 'optimize' ? '优化流程规则' : '生成流程规则' }} · 修改只影响本机；默认规则始终保留，可随时恢复
          </p>
        </div>
        <button class="rounded-md p-1 text-text-muted hover:text-text-primary" title="关闭" @click="emit('close')">
          <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </header>

      <div class="flex shrink-0 flex-wrap gap-1 border-b border-border-subtle px-4 py-2">
        <button
          v-for="rule in visibleRules"
          :key="rule.id"
          class="rounded-md px-2.5 py-1 text-[11px] transition-colors"
          :class="
            activeRule === rule.id
              ? 'bg-cyan-500/10 text-accent'
              : 'text-text-secondary hover:bg-elevated hover:text-text-primary'
          "
          @click="activeRule = rule.id"
        >
          {{ rule.title }}
        </button>
      </div>

      <div class="min-h-0 flex-1 px-4 py-3">
        <p class="mb-1.5 text-[11px] text-text-muted">{{ activeDescription }}</p>
        <textarea
          v-model="draft[activeRule]"
          class="h-full min-h-0 w-full resize-none rounded-lg border border-border-subtle bg-app-bg px-3 py-2 font-mono text-[12px] leading-5 text-text-primary focus:border-cyan-500/50 focus:outline-none"
          spellcheck="false"
        />
      </div>

      <footer class="flex shrink-0 items-center gap-2 border-t border-border-subtle px-5 py-3">
        <p v-if="error" class="text-[11px] text-rose-400">{{ error }}</p>
        <button
          class="ml-auto rounded-md border border-border-subtle px-3 py-1.5 text-xs text-text-secondary transition-colors hover:text-text-primary"
          @click="handleReset"
        >
          恢复默认
        </button>
        <button
          class="rounded-md bg-accent-gradient px-4 py-1.5 text-xs font-medium text-white transition-opacity hover:opacity-90"
          @click="handleSave"
        >
          保存规则
        </button>
      </footer>
    </section>
  </div>
</template>

<script setup lang="ts">
/** 规则设置：按生成/优化模式展示相关规则，generate 规则支持 {{SEGMENTS}} 占位 */
import { computed, reactive, ref } from 'vue'
import { usePromptStudioStore } from '@/stores/promptStudio'
import { DEFAULT_RULES, PROMPT_RULES } from '../rules'
import type { PromptRuleSettings } from '../types'

const props = defineProps<{ mode: 'generate' | 'optimize' }>()
const emit = defineEmits<{ close: [] }>()

/** 生成与优化只展示各自会用到的规则，避免在无关规则里改来改去 */
const visibleRules = computed(() =>
  props.mode === 'optimize'
    ? PROMPT_RULES.filter(rule => rule.id === 'system' || rule.id === 'optimize')
    : PROMPT_RULES.filter(rule => rule.id !== 'optimize'),
)

const store = usePromptStudioStore()
const activeRule = ref<keyof PromptRuleSettings>(props.mode === 'optimize' ? 'optimize' : 'guidance')
const draft = reactive<PromptRuleSettings>({ ...store.rules })
const error = ref('')

const activeDescription = computed(
  () => visibleRules.value.find(rule => rule.id === activeRule.value)?.description ?? '',
)

/** 校验当前模式下可见的规则非空后整体保存 */
function handleSave(): void {
  const emptyKey = visibleRules.value.find(rule => !draft[rule.id]?.trim())
  if (emptyKey) {
    error.value = `「${emptyKey.title}」不能为空`
    activeRule.value = emptyKey.id
    return
  }
  store.saveRules({ ...draft })
  emit('close')
}

/** 只重置草稿，点保存后才真正落盘 */
function handleReset(): void {
  Object.assign(draft, DEFAULT_RULES)
  error.value = ''
}
</script>
