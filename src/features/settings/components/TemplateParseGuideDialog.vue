<template>
  <Teleport to="body">
    <div
      v-if="visible && guide"
      class="fixed inset-0 z-[130] flex items-center justify-center bg-black/60 p-5 backdrop-blur-sm"
      @click.self="emit('close')"
    >
      <section class="flex max-h-[min(800px,calc(100vh-3rem))] w-[min(820px,100%)] flex-col overflow-hidden rounded-lg border border-border-subtle bg-surface shadow-2xl">
        <header class="flex shrink-0 items-start justify-between gap-4 border-b border-border-subtle px-5 py-4">
          <div class="min-w-0">
            <h2 class="text-base font-semibold text-text-primary">{{ guide.title }}模板 · 变量与解析结构</h2>
            <p class="mt-1 text-xs leading-5 text-text-secondary">{{ guide.summary }}</p>
          </div>
          <button
            type="button"
            title="关闭"
            class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-text-secondary transition-colors hover:text-text-primary hover:bg-elevated"
            @click="emit('close')"
          >
            <X :size="18" />
          </button>
        </header>

        <div class="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <section v-if="variables.length">
            <div class="mb-2 flex items-center justify-between gap-3">
              <h3 class="text-xs font-semibold text-text-primary">可用变量（{{ variables.length }}）</h3>
              <span class="text-[11px] text-text-muted">模板里写 {{ variableTag(variables[0]!.name) }} 才会替换成实际内容</span>
            </div>
            <ul class="space-y-1.5 rounded-md border border-border-subtle bg-input-bg px-4 py-3">
              <li v-for="spec in variables" :key="spec.name" class="flex items-start gap-2 text-[11px] leading-5">
                <code class="shrink-0 rounded border border-cyan-500/30 bg-cyan-500/10 px-1.5 font-mono text-cyan-700">{{ variableTag(spec.name) }}</code>
                <span class="min-w-0 text-text-secondary">{{ spec.desc }}</span>
              </li>
            </ul>
          </section>

          <section>
            <h3 class="mb-2 text-xs font-semibold text-text-primary">解析结构（程序按此读取返回，锚点不能改）</h3>
            <pre class="whitespace-pre-wrap rounded-md border border-border-subtle bg-input-bg px-4 py-3 font-mono text-[11px] leading-5 text-text-primary">{{ guide.structure }}</pre>
          </section>

          <section>
            <h3 class="mb-2 text-xs font-semibold text-text-primary">合规返回样例（仅示意结构，无需照抄内容）</h3>
            <pre class="whitespace-pre-wrap rounded-md border border-border-subtle bg-input-bg px-4 py-3 font-mono text-[11px] leading-5 text-text-primary">{{ guide.sample }}</pre>
            <p v-if="guide.note" class="mt-2 text-[11px] leading-4 text-text-muted">{{ guide.note }}</p>
          </section>
        </div>

        <footer class="flex shrink-0 items-center justify-between gap-3 border-t border-border-subtle px-5 py-3">
          <span class="min-w-0 text-[11px] text-text-muted">复制的文本只包含可用变量与解析规则，可直接粘贴给 AI</span>
          <div class="flex shrink-0 items-center gap-2">
            <button
              type="button"
              class="rounded-md border border-border-subtle px-3 py-1.5 text-xs text-text-secondary transition-colors hover:text-text-primary"
              @click="emit('close')"
            >
              关闭
            </button>
            <button
              type="button"
              class="inline-flex items-center gap-1.5 rounded-md bg-accent-gradient px-4 py-1.5 text-xs font-medium text-white transition-opacity hover:opacity-90"
              @click="copyGuide"
            >
              <Copy class="h-3.5 w-3.5" />
              复制变量与解析规则
            </button>
          </div>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
/**
 * 变量与解析结构弹窗：展示当前模板类型的可用变量、程序解析结构与合规样例，
 * 并支持一键复制「变量 + 解析规则」的简短说明，交给外部 AI 参考。
 */
import { computed, onBeforeUnmount, onMounted } from 'vue';
import { Copy, X } from 'lucide-vue-next';
import { useToast } from '@/hooks/useToast';
import { buildTemplateGuidePrompt, templateParseGuide } from '@comic/services/templateParseGuide';
import { getTemplateVariables } from '@comic/services/promptTemplateRegistry';
import type { TemplateType } from '@comic/types';

const props = defineProps<{
  visible: boolean;
  type: TemplateType;
}>();

const emit = defineEmits<{
  close: [];
}>();

const { success: toastSuccess, error: toastError } = useToast();

const guide = computed(() => templateParseGuide(props.type));

const variables = computed(() => getTemplateVariables(props.type));

/** 变量 tag 文本：模板插值里不能写裸 {{ }}，统一由此函数生成。 */
function variableTag(name: string) {
  return `{{${name}}}`;
}

/** 复制可用变量与解析规则。 */
async function copyGuide() {
  try {
    await navigator.clipboard.writeText(buildTemplateGuidePrompt(props.type));
    toastSuccess('已复制变量与解析规则');
  } catch {
    toastError('复制失败，请手动选中复制');
  }
}

/** Esc 关闭：仅在弹窗可见时响应。 */
function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && props.visible) emit('close');
}

onMounted(() => window.addEventListener('keydown', onKeydown));
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown));
</script>
