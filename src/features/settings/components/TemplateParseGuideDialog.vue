<template>
  <Teleport to="body">
    <div
      v-if="visible && guide"
      class="fixed inset-0 z-[130] flex items-center justify-center bg-black/60 p-5"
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
              <span class="text-[11px] text-text-muted">模板里写这些 tag 才会替换成实际内容</span>
            </div>
            <div class="flex flex-wrap gap-1.5 rounded-md border border-border-subtle bg-input-bg px-4 py-3">
              <code
                v-for="spec in variables"
                :key="spec.name"
                class="rounded border border-cyan-500/30 bg-cyan-500/10 px-1.5 font-mono text-[11px] leading-5 text-cyan-700"
              >{{ variableTag(spec.name) }}</code>
            </div>
          </section>

          <section>
            <h3 class="mb-2 text-xs font-semibold text-text-primary">解析结构（程序按此读取返回，锚点不能改）</h3>
            <pre class="code-block" v-html="structureHtml"></pre>
          </section>

          <section>
            <h3 class="mb-2 text-xs font-semibold text-text-primary">合规返回样例（仅示意结构，无需照抄内容）</h3>
            <pre class="code-block" v-html="sampleHtml"></pre>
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
import { highlightCodeBlock } from '@comic/utils/codeHighlight';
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

/** 解析结构 / 合规样例的高亮 HTML（JSON 上 token 色，纯文本骨架只上标题色）。 */
const structureHtml = computed(() => highlightCodeBlock(guide.value?.structure ?? ''));
const sampleHtml = computed(() => highlightCodeBlock(guide.value?.sample ?? ''));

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

<style scoped>
/**
 * 代码块：JSON 协议与样例的可读性全靠这一块。
 * 配色不写死，取 theme/tokens.css 的 --code-*（明暗两套各有取值，跟随 html.dark 切换）。
 * token 是 v-html 注入的，不带 scoped 属性，选择器必须走 :deep()。
 */
.code-block {
  margin: 0;
  padding: 0.75rem 1rem;
  border: 1px solid var(--border-subtle);
  border-radius: 0.375rem;
  background: var(--bg-input);
  color: var(--text-primary);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  /* 12px 起才看得清：11px 的等宽中文（协议里全是中文键）笔画会糊在一起 */
  font-size: 12px;
  line-height: 1.7;
  /* 值里有很长的中文句子，折行读比横向滚动舒服；缩进仍由 pre-wrap 保留 */
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  tab-size: 2;
}

.code-block :deep(.tok-key) {
  /* 键只靠颜色 + 轻微加粗区分：加底色时一行 8 个键会连成色块，比不加更难扫 */
  color: var(--code-key);
  font-weight: 500;
}
.code-block :deep(.tok-string) { color: var(--code-string); }
.code-block :deep(.tok-number) { color: var(--code-number); }
.code-block :deep(.tok-literal) { color: var(--code-literal); }
.code-block :deep(.tok-punct) { color: var(--code-punct); }
.code-block :deep(.tok-heading) { color: var(--code-heading); font-weight: 600; }
</style>
