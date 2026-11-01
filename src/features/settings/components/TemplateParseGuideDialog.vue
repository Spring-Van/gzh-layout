<template>
  <Teleport to="body">
    <div
      v-if="visible && guide"
      class="fixed inset-0 z-[130] flex items-center justify-center bg-black/60 p-5 backdrop-blur-sm"
      @click.self="emit('close')"
    >
      <section class="flex max-h-[min(760px,calc(100vh-3rem))] w-[min(820px,100%)] flex-col overflow-hidden rounded-lg border border-border-subtle bg-surface shadow-2xl">
        <header class="flex shrink-0 items-start justify-between gap-4 border-b border-border-subtle px-5 py-4">
          <div class="min-w-0">
            <h2 class="text-base font-semibold text-text-primary">{{ guide.title }}模板 · 解析结构</h2>
            <p class="mt-1 text-xs leading-5 text-text-secondary">
              程序主要按 # / ## / ### 标题分段：标题行是解析锚点，标题下面的正文由模板规则生成，内容不固定。
            </p>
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

        <div class="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
          <section>
            <div class="mb-2 flex items-center justify-between gap-3">
              <h3 class="text-xs font-semibold text-text-primary">解析结构</h3>
              <button
                type="button"
                class="inline-flex shrink-0 items-center gap-1 rounded border border-border-subtle px-2 py-1 text-[11px] text-text-secondary transition-colors hover:border-cyan-500/40 hover:text-accent"
                title="复制这段解析结构，可直接发给 AI 参考"
                @click="copyStructure"
              >
                <Copy class="h-3 w-3" />
                复制解析结构
              </button>
            </div>
            <pre class="whitespace-pre-wrap rounded-md border border-border-subtle bg-input-bg px-4 py-3 font-mono text-[11px] leading-5 text-text-primary">{{ guide.structure }}</pre>
          </section>

          <section>
            <h3 class="mb-2 text-xs font-semibold text-text-primary">返回样例（仅示意结构，无需照抄内容）</h3>
            <pre class="whitespace-pre-wrap rounded-md border border-border-subtle bg-input-bg px-4 py-3 font-mono text-[11px] leading-5 text-text-primary">{{ guide.sample }}</pre>
            <p v-if="guide.note" class="mt-2 text-[11px] leading-4 text-text-muted">{{ guide.note }}</p>
          </section>
        </div>

        <footer class="flex shrink-0 justify-end border-t border-border-subtle px-5 py-3">
          <button
            type="button"
            class="rounded-md border border-border-subtle px-3 py-1.5 text-xs text-text-secondary transition-colors hover:text-text-primary"
            @click="emit('close')"
          >
            关闭
          </button>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
/**
 * 解析结构弹窗：用占位符形式的 Markdown 骨架说明该环节的返回会被程序怎样拆分，支持复制给外部 AI 参考。
 * 内容来自 `@comic/services/templateParseGuide`，与各环节解析器保持同源。
 */
import { onBeforeUnmount, onMounted } from 'vue';
import { Copy, X } from 'lucide-vue-next';
import { useToast } from '@/hooks/useToast';
import type { TemplateParseGuide } from '@comic/services/templateParseGuide';

const props = defineProps<{
  visible: boolean;
  guide: TemplateParseGuide | null;
}>();

const emit = defineEmits<{
  close: [];
}>();

const { success: toastSuccess, error: toastError } = useToast();

/** 复制解析结构（Markdown 骨架），方便用户连同写作要求一起发给 AI。 */
async function copyStructure() {
  if (!props.guide) return;
  try {
    await navigator.clipboard.writeText(props.guide.structure);
    toastSuccess('已复制解析结构，可粘贴给 AI 参考');
  } catch {
    toastError('复制失败，请手动选中复制');
  }
}

/** Esc 关闭：仅在弹窗可见时响应，避免影响设置页其它操作。 */
function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && props.visible) emit('close');
}

onMounted(() => window.addEventListener('keydown', onKeydown));
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown));
</script>
