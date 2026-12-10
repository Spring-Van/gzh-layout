<template>
  <div class="flex h-full min-h-0 flex-col">
    <header class="shrink-0 border-b border-border-subtle px-6 pb-3 pt-4">
      <h2 class="truncate text-base font-semibold text-text-primary">
        {{ template ? template.name : '添加提示词模板' }}
      </h2>
      <p class="mt-0.5 text-xs text-text-secondary">
        提示词模板 · {{ currentTypeLabel }} · {{ template ? '编辑已保存配置' : '新模板，保存后加入列表' }}
      </p>
    </header>

    <div class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 py-5">
      <div class="grid grid-cols-2 gap-3">
        <SettingsFieldInput v-model="form.name" label="模板名称" placeholder="例如：角色提取模板" />
        <label class="block text-xs text-text-secondary">
          <span class="mb-1.5 block">模板类型</span>
          <select v-model="form.type" class="field-control">
            <optgroup v-for="group in typeGroups" :key="group.key" :label="group.label">
              <option v-for="option in group.items" :key="option.type" :value="option.type">{{ option.label }}</option>
            </optgroup>
          </select>
        </label>
      </div>

      <p class="rounded-md border border-cyan-500/20 bg-cyan-500/5 px-3 py-2 text-xs leading-relaxed text-text-secondary">
        {{ typeHint }}
      </p>

      <!-- 变量状态：当前类型全部可用变量；已插入高亮、未插入灰显、不适配红色警告；点击插入到光标处 -->
      <div v-if="variableSpecs.length || unknownVariables.length" class="shrink-0 text-xs text-text-secondary">
        <span class="mb-1.5 flex items-center justify-between gap-3">
          <span>变量状态</span>
          <span class="text-[11px] text-text-muted">点击 tag 插入到光标处；未插入的变量不会进入提示词</span>
        </span>
        <div class="flex flex-wrap gap-1.5">
          <button
            v-for="spec in variableSpecs"
            :key="spec.name"
            type="button"
            class="rounded border px-2.5 py-0.5 font-mono text-[11px] transition-colors"
            :class="usedVariableNames.has(spec.name)
              ? 'border-cyan-500/50 bg-cyan-500/10 font-medium text-cyan-700'
              : 'border-border-subtle text-text-secondary hover:text-text-primary'"
            :title="spec.desc"
            @click="insertVariable(spec.name)"
          >{{ variableTag(spec.name) }}</button>
          <span
            v-for="name in unknownVariables"
            :key="name"
            class="cursor-not-allowed rounded border border-red-500/50 bg-red-500/10 px-2.5 py-0.5 font-mono text-[11px] text-red-600"
            :title="`「${variableTag(name)}」不适配当前模板类型，构建提示词时将被清理，不会生效`"
          >{{ variableTag(name) }}</span>
        </div>
        <p v-if="unknownVariables.length" class="mt-1.5 text-[11px] leading-4 text-red-500/90">
          红色 tag 为不适配当前类型的变量，构建提示词时将被清理。
        </p>
      </div>

      <label class="flex min-h-[176px] flex-1 flex-col text-xs text-text-secondary">
        <span class="mb-1.5 flex shrink-0 items-center justify-between gap-3">
          <span>提示词内容</span>
          <span class="flex shrink-0 items-center gap-3">
            <button
              v-if="recommendedTemplate"
              type="button"
              class="text-text-muted transition-colors hover:text-cyan-400"
              title="编辑该类型的默认提示词（只改「填入推荐模板」用的默认值，不影响已建好的模板）"
              @click="defaultsDialogVisible = true"
            >编辑默认</button>
            <button v-if="recommendedTemplate" type="button" class="text-cyan-400 hover:text-cyan-300" @click="applyRecommendedTemplate">填入推荐模板</button>
            <!-- 输入框本身可编辑，弹窗只用于「占满屏幕写长文」→ 收成图标按钮（与「编辑绘画提示词」弹窗一致） -->
            <button
              type="button"
              class="secondary-button h-7 w-7 px-0"
              title="放大到弹窗编辑（适合长提示词）"
              aria-label="放大到弹窗编辑"
              @click="openExpanded"
            >
              <Maximize class="h-3.5 w-3.5 shrink-0" />
            </button>
          </span>
        </span>
        <textarea
          ref="contentTextarea"
          v-model="form.content"
          class="min-h-[120px] w-full flex-1 resize-none rounded-lg border border-border-subtle bg-input-bg px-3 py-2 text-sm leading-relaxed text-text-primary placeholder-text-muted focus:outline-none focus:border-cyan-500/50"
          :placeholder="contentPlaceholder"
        />
      </label>

      <!-- 结果会被程序解析的环节：底部一行提示，避免用户改掉内容里的格式约定后无从察觉；右侧可查看程序解析结构 -->
      <div
        v-if="parseHint"
        class="flex shrink-0 items-center justify-between gap-3 text-[11px] leading-4 text-amber-700 dark:text-amber-300"
      >
        <span class="min-w-0">{{ parseHint }}</span>
        <button
          v-if="canShowGuide"
          type="button"
          class="inline-flex shrink-0 items-center gap-1 rounded border border-amber-500/40 px-2 py-0.5 transition-colors hover:bg-amber-500/10 hover:text-amber-800 dark:hover:text-amber-200"
          title="查看可用变量与解析结构，一键复制给 AI 参考"
          @click="guideVisible = true"
        >
          <BookOpen class="h-3 w-3" />
          变量与解析结构
        </button>
      </div>
    </div>

    <footer class="flex shrink-0 items-center justify-between gap-3 border-t border-border-subtle bg-surface px-6 py-3">
      <!-- 带进提示词工作台：内容取当前表单（含未保存编辑），两个动作共用一次交接 -->
      <div class="flex min-w-0 items-center gap-2">
        <button
          type="button"
          class="secondary-button h-8 px-3 text-xs"
          :disabled="!canSendToStudio"
          title="在提示词工作台以本模板为底稿生成：内容预填进对话输入框，点发送即开始"
          @click="sendToStudio('generate')"
        >
          <Sparkles class="h-3.5 w-3.5 shrink-0" />
          去生成
        </button>
        <button
          type="button"
          class="secondary-button h-8 px-3 text-xs"
          :disabled="!canSendToStudio"
          title="在提示词工作台把本模板作为原文优化：内容进优化原文位，填一句优化要求即可跑"
          @click="sendToStudio('optimize')"
        >
          <Wand2 class="h-3.5 w-3.5 shrink-0" />
          代入优化
        </button>
      </div>
      <div class="flex shrink-0 items-center gap-2">
        <button
          type="button"
          class="rounded-md border border-border-subtle px-3 py-1.5 text-xs text-text-secondary transition-colors hover:text-text-primary"
          @click="resetForm"
        >
          重置
        </button>
        <button
          type="button"
          class="rounded-md bg-accent-gradient px-4 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-40"
          :disabled="!canSave"
          @click="submit"
        >
          保存
        </button>
      </div>
    </footer>

    <TemplateParseGuideDialog :visible="guideVisible" :type="form.type" @close="guideVisible = false" />

    <DefaultPromptEditorDialog
      :visible="defaultsDialogVisible"
      :type="form.type"
      @close="defaultsDialogVisible = false"
    />

    <!-- 提示词编辑弹窗：完整查看与修改，不受表单高度限制（布局参考「编辑绘画提示词」弹窗） -->
    <Teleport to="body">
      <div
        v-if="expanded"
        class="fixed inset-0 z-[130] flex items-center justify-center bg-black/60 p-4"
        @click.self="cancelExpanded"
      >
        <section class="flex h-[92vh] w-[min(1080px,100%)] flex-col overflow-hidden rounded-lg border border-border-subtle bg-surface shadow-2xl">
          <header class="flex shrink-0 items-center justify-between border-b border-border-subtle px-5 py-4">
            <div class="min-w-0">
              <h2 class="text-base font-semibold text-text-primary">编辑提示词模板</h2>
              <p class="mt-1 truncate text-xs text-text-muted">
                {{ form.name.trim() || '未命名模板' }} · {{ currentTypeLabel }}
              </p>
            </div>
            <button
              type="button"
              class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-text-secondary transition-colors hover:bg-elevated hover:text-text-primary"
              title="关闭"
              @click="cancelExpanded"
            >
              <X :size="18" />
            </button>
          </header>
          <!-- 输入框独占主体并可滚动，弹窗本身不出现滚动条 -->
          <div class="min-h-0 flex-1 p-5">
            <textarea
              ref="expandedTextarea"
              v-model="draft"
              class="h-full w-full resize-none rounded-md border border-border-subtle bg-input-bg p-3 text-sm leading-relaxed text-text-primary placeholder-text-muted outline-none focus:border-cyan-500/50"
              :placeholder="contentPlaceholder"
            />
          </div>
          <footer class="flex shrink-0 items-center justify-between border-t border-border-subtle px-5 py-3">
            <p class="text-xs text-text-muted">{{ draft.length.toLocaleString() }} 个字符</p>
            <div class="flex items-center gap-3">
              <button type="button" class="secondary-button h-9 px-4 text-xs" @click="cancelExpanded">取消</button>
              <button type="button" class="primary-button h-9 px-4 text-xs" @click="applyExpanded">应用</button>
            </div>
          </footer>
        </section>
      </div>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { BookOpen, Maximize, Sparkles, Wand2, X } from 'lucide-vue-next';
import {
  findUnknownVariables,
  getTemplateVariables,
  normalizeTemplateVariables,
} from '@comic/services/promptTemplateRegistry';
import { supportsTemplateGuide } from '@comic/services/templateParseGuide';
import { templateTypeGroups, templateTypeLabel, templateTypeMeta } from '@comic/services/templateTypeMeta';
import type { PromptTemplate, TemplateType } from '@comic/types';
import {
  writeTemplateHandoff,
  type PromptStudioHandoffAction,
} from '../../prompt-studio/services/promptStudioHandoff';
import SettingsFieldInput from './SettingsFieldInput.vue';
import TemplateParseGuideDialog from './TemplateParseGuideDialog.vue';
import DefaultPromptEditorDialog from './DefaultPromptEditorDialog.vue';
import { usePromptDefaultsStore } from '../../../stores/promptDefaults';

export interface TemplateEditorValue {
  name: string;
  type: TemplateType;
  description: string;
  /** 提示词内容，也是唯一的提示词来源（返回格式约定直接写在这里） */
  content: string;
}

const props = defineProps<{
  template: PromptTemplate | null;
}>();

const emit = defineEmits<{
  save: [value: TemplateEditorValue];
  'dirty-change': [dirty: boolean];
}>();

const typeGroups = templateTypeGroups();

const typeHint = computed(() => templateTypeMeta(form.value.type)?.hint ?? '');
const currentTypeLabel = computed(() => templateTypeLabel(form.value.type));

const contentPlaceholder = '输入提示词内容，可用 {{变量}} 占位';

const form = ref({
  name: '',
  type: 'extract' as TemplateType,
  description: '',
  content: '',
});

let snapshot = '';

const canSave = computed(() => Boolean(form.value.name.trim() && form.value.content.trim()));

// ========== 变量状态 ==========

/** 当前类型的可用变量定义（style/story 等类型为空数组）。 */
const variableSpecs = computed(() => getTemplateVariables(form.value.type));

/** 归一化后的内容（旧英文占位符视为对应中文变量，保证存量模板也能正确高亮）。 */
const normalizedContent = computed(() => normalizeTemplateVariables(form.value.content, form.value.type));

/** 已插入模板的变量名集合（高亮判定）。 */
const usedVariableNames = computed(() => {
  const used = new Set<string>();
  for (const spec of variableSpecs.value) {
    if (normalizedContent.value.includes(`{{${spec.name}}}`)) used.add(spec.name);
  }
  return used;
});

/** 不适配当前类型的占位符（红色警告，构建时会被清理）。 */
const unknownVariables = computed(() => findUnknownVariables(normalizedContent.value, form.value.type));

const contentTextarea = ref<HTMLTextAreaElement>();

// ========== 弹窗编辑 ==========

/** 编辑弹窗是否可见；弹窗内改的是草稿，点「应用」才写回表单，取消/Esc 直接丢弃。 */
const expanded = ref(false);

/** 弹窗内草稿内容（与「编辑绘画提示词」弹窗一致：编辑期间不直接改表单）。 */
const draft = ref('');

const expandedTextarea = ref<HTMLTextAreaElement>();

/** 打开编辑弹窗：用当前内容初始化草稿，并把焦点交给大输入框。 */
async function openExpanded() {
  draft.value = form.value.content;
  expanded.value = true;
  await nextTick();
  expandedTextarea.value?.focus();
}

/** 取消编辑：丢弃草稿并关闭。 */
function cancelExpanded() {
  expanded.value = false;
}

/** 应用草稿：写回提示词内容并关闭。 */
function applyExpanded() {
  form.value.content = draft.value;
  expanded.value = false;
}

/** Esc 关闭编辑弹窗，避免与其它弹窗/面板的输入冲突。 */
function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && expanded.value) cancelExpanded();
}

onMounted(() => window.addEventListener('keydown', onKeydown));
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown));


/** 变量 tag 显示文本（模板插值里不能写字面 {{ }}，统一由此函数生成）。 */
function variableTag(name: string) {
  return `{{${name}}}`;
}

/** 点击 tag：把变量插入到提示词内容的光标处（无选区时插入在光标位置）。 */
function insertVariable(name: string) {
  const snippet = `{{${name}}}`;
  const el = contentTextarea.value;
  if (!el) {
    form.value.content += snippet;
    return;
  }
  const start = el.selectionStart ?? form.value.content.length;
  const end = el.selectionEnd ?? start;
  form.value.content = form.value.content.slice(0, start) + snippet + form.value.content.slice(end);
  void nextTick(() => {
    el.focus();
    el.setSelectionRange(start + snippet.length, start + snippet.length);
  });
}

// ========== 解析提示 / 推荐模板 ==========

/**
 * 结果会被程序解析的环节：底部只提示一行。
 * 返回格式约定已写进模板内容（推荐模板自带），用户改动内容就可能改坏解析，所以必须提醒。
 */
const PARSE_HINTS: Partial<Record<TemplateType, string>> = {
  extract: '本环节结果按 JSON 解析，请保留上面的 JSON 结构。',
  'asset-prompt': '本环节结果按 Markdown 解析，请保留上面的输出结构。',
  'panel-prompt': '本环节结果按 JSON 解析，请保留上面的 JSON 结构。',
  'panel-prompt-chapter': '本环节结果按 JSON 解析，请保留上面的 JSON 结构。',
  story: '本环节结果按 JSON 解析，请保留上面的 JSON 结构。',
};

const parseHint = computed(() => PARSE_HINTS[form.value.type] ?? '');

/** 当前类型对应的解析结构与样例（仅结果会被程序解析的环节存在，决定是否显示右侧入口）。 */
const canShowGuide = computed(() => supportsTemplateGuide(form.value.type));

const guideVisible = ref(false);

/** 默认提示词编辑弹窗（改的是「填入推荐模板」用的那份默认值，不是当前模板）。 */
const defaultsStore = usePromptDefaultsStore();
const defaultsDialogVisible = ref(false);

/** 当前类型的默认模板：用户改过默认就用改过的，否则用代码内置版本。 */
const recommendedTemplate = computed(() => defaultsStore.effective(form.value.type));

function applyRecommendedTemplate() {
  const recommended = recommendedTemplate.value;
  if (!recommended) return;
  form.value.name = form.value.name.trim() || recommended.name;
  form.value.description = form.value.description.trim() || recommended.description;
  form.value.content = recommended.content;
}

function fillForm() {
  const next = {
    name: props.template?.name ?? '',
    type: props.template?.type ?? ('extract' as TemplateType),
    description: props.template?.description ?? '',
    content: props.template?.content ?? '',
  };
  form.value = next;
  guideVisible.value = false;
  expanded.value = false;
  snapshot = JSON.stringify(form.value);
  emit('dirty-change', false);
}

watch(() => props.template, fillForm, { immediate: true });

watch(form, () => {
  emit('dirty-change', JSON.stringify(form.value) !== snapshot);
}, { deep: true });

function resetForm() {
  fillForm();
}

function submit() {
  if (!canSave.value) return;
  emit('save', { ...form.value });
}

// ========== 带进提示词工作台 ==========

const router = useRouter();

/** 内容为空不给带：两个动作都依赖一段真实的模板内容 */
const canSendToStudio = computed(() => form.value.content.trim().length > 0);

/**
 * 带进工作台：去生成 = 模板预填进对话底稿；代入优化 = 模板进优化原文位。
 * 内容取**当前表单**（含未保存的编辑），所见即所带，不存在「改了没保存就丢」的歧义；
 * 先把旧英文占位符归一化成中文变量，工作台里才能被正确识别与校验。
 */
function sendToStudio(action: PromptStudioHandoffAction) {
  const content = form.value.content.trim();
  if (!content) return;
  writeTemplateHandoff({
    action,
    title: form.value.name.trim() || '未命名模板',
    content: normalizeTemplateVariables(content, form.value.type),
  });
  void router.push('/prompt-studio');
}
</script>

<style scoped>
.field-control {
  width: 100%;
  border-radius: 0.5rem;
  border: 1px solid var(--border-subtle);
  background: var(--bg-input);
  padding: 0.5rem 0.75rem;
  color: var(--text-primary);
  font-size: 0.875rem;
  outline: none;
}

.field-control:focus {
  border-color: rgb(6 182 212 / 0.5);
}
</style>
