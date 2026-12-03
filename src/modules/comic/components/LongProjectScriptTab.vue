<template>
  <div class="flex min-h-0 flex-1 flex-col">
    <!-- 轻量状态行：来源 / 原文已变更 / 字数 + 模式切换。不设标题、不加外框（外层已有页签栏） -->
    <div class="flex shrink-0 items-center justify-between gap-3 px-6 pb-1 pt-4">
      <div class="flex min-w-0 items-center gap-2">
        <span v-if="scriptDoc?.source === 'manual'" class="shrink-0 rounded border border-violet-400/30 bg-violet-400/10 px-1.5 py-0.5 text-[10px] text-violet-300" title="由外部 AI 生成后手动导入">手动导入</span>
        <span v-else-if="scriptDoc?.source === 'handwritten'" class="shrink-0 rounded border border-violet-400/30 bg-violet-400/10 px-1.5 py-0.5 text-[10px] text-violet-300" title="在应用内直接编写，未经过 AI 生成">手动编写</span>
        <span v-if="sourceChanged" class="shrink-0 rounded border border-amber-400/30 bg-amber-400/10 px-1.5 py-0.5 text-[10px] text-amber-300" title="剧本生成后原文发生过修改，建议重新生成">原文已变更</span>
        <span
          v-if="lockedLineCount"
          class="shrink-0 rounded border border-cyan-400/30 bg-cyan-400/10 px-1.5 py-0.5 text-[10px] text-cyan-600 dark:text-cyan-300"
          title="这些行对应的分镜已经出图：合并 / 拆分 / 删除请在「分镜」页签做，成图会随操作一起迁移；在剧本里直接改会让那一页的图变成孤儿"
        >{{ lockedLineCount }} 行已出图</span>
      </div>
      <div class="flex min-w-0 shrink-0 items-center gap-2">
        <p
          class="min-w-0 truncate text-xs"
          :class="lineLimitExceeded ? 'text-amber-600 dark:text-amber-400' : 'text-text-muted'"
          :title="lineLimitExceeded ? `本章 ${paragraphCount} 行，超过单章上限 ${SCRIPT_MAX_LINES} 行（一行 = 一页 = 一张图）。建议拆成两章，或压缩合并重复情节。` : ''"
        >
          {{ wordCount }} 字 · {{ paragraphCount }} 段<span v-if="lineLimitExceeded"> · 超出单章 {{ SCRIPT_MAX_LINES }} 行上限，建议拆章</span> · 失焦自动保存
        </p>
        <div class="mode-switch">
          <button class="mode-btn" :class="{ on: mode === 'table' }" title="一行一行，左输入右操作" @click="setMode('table')">表格</button>
          <button
            class="mode-btn"
            :class="{ on: mode === 'text' }"
            :disabled="textModeBlocked"
            :title="textModeBlocked ? '本章已有出图的行：整篇文本编辑会绕过成图保护，请用表格逐行编辑' : '整篇纯文本'"
            @click="setMode('text')"
          >纯文本</button>
        </div>
      </div>
    </div>

    <!-- 分析缺失提示：剧本仍可生成，但仅基于原文（script 起笔模式无原文，不提示） -->
    <div v-if="!scriptOnly && !analysisContent.trim()" class="mx-6 mb-1 flex shrink-0 items-center gap-2 rounded border border-amber-400/25 bg-amber-400/10 px-3 py-2 text-xs text-amber-300">
      <TriangleAlert :size="14" class="shrink-0" />
      <span>本章尚未生成原文分析：没有改编策略可依据，剧本只会做忠实切分。</span>
    </div>

    <!-- 模板待更新提示：旧模板写死了「严禁改写」，会把分析给出的改编策略整段压掉（且不报错） -->
    <div v-else-if="templateStale" class="mx-6 mb-1 flex shrink-0 items-center gap-2 rounded border border-amber-400/25 bg-amber-400/10 px-3 py-2 text-xs text-amber-300">
      <TriangleAlert :size="14" class="shrink-0" />
      <span>当前剧本模板还是旧版（只切分、不允许改编）：原文分析的改编策略不会生效。请到「设置 → 提示词模板 → 长篇章节漫画剧本」点「填入推荐模板」。</span>
    </div>

    <!-- 生成中 -->
    <div v-if="scriptDoc?.status === 'running'" class="flex min-h-0 flex-1 flex-col items-center justify-center p-8 text-center">
      <div class="relative mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-lg border border-cyan-500/25 bg-cyan-500/10">
        <span class="absolute inset-0 rounded-lg border border-cyan-400/40 doc-ring" />
        <LoaderCircle :size="22" class="animate-spin text-cyan-400" />
      </div>
      <h3 class="text-sm font-medium text-text-primary">正在生成剧本</h3>
      <p class="mt-2 text-xs text-text-secondary">正在结合原文与原文分析，按场景改编漫画剧本。</p>
      <div class="mt-4 flex items-center gap-1.5 text-xs text-text-muted"><span class="loading-dot" /><span class="loading-dot" /><span class="loading-dot" /><span class="ml-1">大模型生成中</span></div>
    </div>

    <!-- 失败 -->
    <div v-else-if="scriptDoc?.status === 'failed'" class="flex min-h-0 flex-1 flex-col items-center justify-center p-8 text-center">
      <ScrollText :size="26" class="text-red-400" />
      <h3 class="mt-3 text-sm font-medium text-text-primary">剧本生成失败</h3>
      <p class="mt-2 max-w-md text-xs leading-5 text-text-secondary">{{ scriptDoc.error || "请求未能完成，请检查模型配置与提示词后重试。" }}</p>
    </div>

    <!-- 表格模式：一行一段，左输入 / 右操作 -->
    <template v-else-if="mode === 'table'">
      <div class="flex min-h-0 flex-1 flex-col px-6 pb-6">
        <template v-if="doc.paragraphs.length">
          <!-- 🔴 两层：外框只负责边框/圆角（不滚动），表头是它的第一个子项（不滚动），
               滚动只发生在表体 `.para-body` 里 —— 滚动条因此只出现在表体右侧，
               不会从表头那一行旁边竖上去、也不会把表头挤窄。
               列对齐靠「表头右侧多留 --para-sb 的 padding」抵消表体滚动条槽。 -->
          <div class="para-table min-h-0 flex-1">
            <div class="para-head">
              <span class="head-no">#</span>
              <span>剧本内容</span>
              <span class="head-act">操作</span>
            </div>
            <div ref="listRef" class="para-body custom-scrollbar min-h-0 flex-1 overflow-y-auto">
              <ScriptParagraphCard
                v-for="(paragraph, index) in doc.paragraphs"
                :key="paragraph.id"
                :paragraph="paragraph"
                :index="index"
                :can-merge="index > 0"
                :locked="locks[index]?.locked ?? false"
                :merge-locked="locks[index]?.mergeLocked ?? false"
                @update-text="(text: string) => updateText(index, text)"
                @merge="mergeUp(index)"
                @split="(offset: number) => splitAt(index, offset)"
                @insert="insertAfter(index)"
                @remove="removeAt(index)"
              />
            </div>
          </div>
          <button class="add-para" @click="addParagraph">+ 追加一行</button>
        </template>

        <div v-else class="custom-scrollbar flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto text-center">
          <ScrollText :size="26" class="text-text-muted" />
          <h3 class="mt-3 text-sm font-medium text-text-primary">{{ scriptOnly ? "直接编写本章剧本" : "尚未生成剧本" }}</h3>
          <p class="mt-2 max-w-sm text-xs leading-5 text-text-secondary">{{ scriptOnly ? "一行一行写：剧情演出、人物行为与情绪、旁白、对白各占一行。" : "可在顶部执行栏生成、导入，或直接在这里写。一行一条，可单独修改、合并、拆分。" }}</p>
          <button class="mt-4 h-8 rounded border border-border-default px-3 text-xs text-text-secondary transition-colors hover:border-cyan-500/50 hover:text-cyan-400" @click="startWriting">开始编写</button>
        </div>
      </div>
    </template>

    <!-- 纯文本模式：有出图的行时降级为**只读视图**（整篇编辑会绕过逐行锁），给一条明示 + 回表格入口 -->
    <template v-else>
      <div v-if="textModeBlocked" class="mx-6 mb-1 flex shrink-0 items-center justify-between gap-3 rounded border border-amber-400/25 bg-amber-400/10 px-3 py-2 text-xs text-amber-300">
        <span class="min-w-0">本章有 {{ lockedLineCount }} 行已出图：纯文本仅供查看，改文字请切回表格；合并 / 拆分 / 删除请在「分镜」页签做。</span>
        <button class="shrink-0 rounded border border-amber-400/40 px-2 py-0.5 text-[11px] transition-colors hover:bg-amber-400/15" @click="setMode('table')">切回表格</button>
      </div>
      <textarea
        ref="plainRef"
        v-model="plainDraft"
        class="custom-scrollbar min-h-0 flex-1 resize-none bg-transparent px-6 pb-6 pt-1 text-sm leading-7 text-text-primary outline-none placeholder:text-text-muted"
        aria-label="漫画剧本"
        :readonly="textModeBlocked"
        :placeholder="scriptOnly ? '直接编写本章漫画剧本…' : '尚未生成剧本。可在顶部执行栏生成、导入，或直接在这里编写。一行一段。'"
        @input="schedulePersist"
      />
    </template>
  </div>
</template>

<script setup lang="ts">
/**
 * 长篇章节「剧本」页签：表格模式（一行一段，左输入右操作）⇄ 纯文本模式。
 *
 * 剧本是**纯文本，一行一段**。表格只切分、不解释内容 ——
 * 卡里显示的就是那一段文字，没有 markdown 标题、没有字段名。
 *
 * 🔴 库里的 `scriptDoc.content` 始终是这一个字符串，表格是它的视图：
 * 改动一律 `serializeParagraphs` 回写，分镜/提示词/导出零感知。
 * 往返必须逐字节一致（见 `utils/scriptParagraphs.ts`）。
 *
 * 不并排展示章节原文（原文在「原文」页签），也不做 Markdown 预览。
 *
 * 🔴 **已出图的行不许在这里改结构**（`imageLines` 由主页面按分镜成图算出来）：
 * 合并 / 拆分 / 删除会让某一页的成图变成孤儿，这类操作只能去「分镜」页签做
 * （那边会把图并集迁移、把过期描述标 stale、给 8 秒撤销）。改文字仍然可以，图不动。
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { LoaderCircle, ScrollText, TriangleAlert } from 'lucide-vue-next'
import ScriptParagraphCard from '@comic/components/long-script/ScriptParagraphCard.vue'
import { resolveScriptLineLock } from '@comic/services/storyboardSync'
import { SCRIPT_MAX_LINES, exceedsScriptLineLimit } from '@comic/utils/scriptLineWeight'
import type { LongProjectChapterDoc } from '@comic/types'
import {
  appendParagraph,
  insertParagraphAfter,
  mergeParagraphUp,
  paragraphWordCount,
  parseParagraphs,
  removeParagraph,
  serializeParagraphs,
  setParagraphText,
  splitParagraph,
  type ScriptParagraphDoc,
} from '@comic/utils/scriptParagraphs'

const props = withDefaults(defineProps<{
  /** 原文分析内容（可能为空，为空时黄条提示） */
  analysisContent: string;
  /** 本章漫画剧本文档（可能不存在） */
  scriptDoc?: LongProjectChapterDoc;
  /** 剧本生成后原文是否已变更 */
  sourceChanged: boolean;
  /** script 起笔模式：本章无原文，隐藏分析提示 */
  scriptOnly?: boolean;
  /**
   * 当前剧本模板是否还是「零改写」旧版（父级按模板内容判断）。
   * 旧模板会把原文分析的改编策略压掉，必须点名让用户换成推荐模板。
   */
  templateStale?: boolean;
  /**
   * 已出图的行号（0 基）。
   *
   * 这些行对应的分镜已经有成图，**合并 / 拆分 / 删除只能在「分镜」页签做** ——
   * 只有那边会把图并集迁移到保留页、把过期描述标 stale、给 8 秒撤销。
   * 在剧本页签直接改结构，被吃掉的那一页的图会变成孤儿（界面上再也看不到）。
   * 改文字不受限制（同步按行号兜底认回同一页，图不动）。
   */
  imageLines?: number[];
}>(), { scriptOnly: false, templateStale: false, imageLines: () => [] });

const emit = defineEmits<{
  (e: "save-script", content: string): void;
}>();

// ========== 视图状态 ==========

const mode = ref<'table' | 'text'>('table')
const doc = ref<ScriptParagraphDoc>({ paragraphs: [], trailing: '' })
const plainDraft = ref('')
const plainRef = ref<HTMLTextAreaElement | null>(null)
const listRef = ref<HTMLElement | null>(null)

/** 自己刚回写的内容：父级把同一份字符串喂回来时不再重解析，避免整表重建导致焦点/滚动跳动。 */
let echoedContent = ''
let persistTimer: ReturnType<typeof setTimeout> | undefined

function load(content: string) {
  doc.value = parseParagraphs(content)
  plainDraft.value = content
}

watch(() => props.scriptDoc?.content, (content) => {
  const value = content ?? ''
  if (value === echoedContent) return
  load(value)
}, { immediate: true })

const paragraphCount = computed(() => doc.value.paragraphs.length)

/** 是否超出单章行数上限（一行 = 一页；超了就是一章塞了太多页，该拆章）。 */
const lineLimitExceeded = computed(() => exceedsScriptLineLimit(paragraphCount.value))

const wordCount = computed(() => {
  if (mode.value === 'text') return plainDraft.value.replace(/\s/g, '').length
  return doc.value.paragraphs.reduce((total, paragraph) => total + paragraphWordCount(paragraph), 0)
})

// ========== 已出图行的结构锁定 ==========

const lockedLines = computed(() => new Set(props.imageLines))
const lockedLineCount = computed(() => lockedLines.value.size)
/**
 * 有出图的行时禁止切「纯文本」：那是整篇自由编辑，
 * 删个换行就等于合并两行、清掉一行就等于删除 —— 全部绕过成图保护。
 * 逐行编辑（表格模式）才能精确锁住具体行，所以这里只留表格；
 * 已经在纯文本模式下（切页签期间刚好出了图）则降级为**只读视图**，并给「切回表格」入口。
 */
const textModeBlocked = computed(() => lockedLineCount.value > 0)

/** 与段落一一对应的锁定状态（没有出图行时为空数组，等于全部放开）。 */
const locks = computed(() => (lockedLineCount.value
  ? doc.value.paragraphs.map((_, index) => resolveScriptLineLock(lockedLines.value, index))
  : []))

// ========== 保存 ==========

function currentContent(): string {
  return mode.value === 'table' ? serializeParagraphs(doc.value) : plainDraft.value
}

function persistNow() {
  if (persistTimer) {
    clearTimeout(persistTimer)
    persistTimer = undefined
  }
  const content = currentContent()
  if (content === (props.scriptDoc?.content ?? '')) return
  if (!content.trim()) return
  echoedContent = content
  emit('save-script', content)
}

/** 连续操作（合并后再拆、连改几段）合批写库，一次 mutate 落一整份内容。 */
function schedulePersist() {
  if (persistTimer) clearTimeout(persistTimer)
  persistTimer = setTimeout(() => {
    persistTimer = undefined
    persistNow()
  }, 400)
}

onBeforeUnmount(() => {
  if (persistTimer) persistNow()
})

// ========== 模式切换 ==========

async function setMode(next: 'table' | 'text') {
  if (next === mode.value) return
  if (next === 'text') {
    plainDraft.value = currentContent()
    mode.value = 'text'
    await nextTick()
    plainRef.value?.focus()
    return
  }
  doc.value = parseParagraphs(plainDraft.value)
  mode.value = 'table'
}

/** 空态「开始编写」：切纯文本并聚焦，写完切回来就是段落卡。 */
async function startWriting() {
  const content = currentContent()
  if (!content.trim()) {
    // 没有内容时直接给一段，省得用户对着空面板打字后还要切模式
    doc.value = { paragraphs: [{ id: 'p0', text: '', before: '', after: '' }], trailing: '' }
    await nextTick()
    return
  }
  await setMode('text')
}

// ========== 段落操作 ==========

function updateText(index: number, text: string) {
  const paragraph = doc.value.paragraphs[index]
  if (!paragraph) return
  // 已出图的行不能被清空（清空 = 删掉这一页，成图会成孤儿）；卡片里也会把草稿退回去
  if (locks.value[index]?.locked && !text.trim()) return
  if (setParagraphText(paragraph, text)) schedulePersist()
}

/**
 * 合并 / 拆分 / 删除在「有出图的行」上必须被拦下 —— 卡片已经把按钮置灰，
 * 这里是第二道闸（键盘、程序触发、样式失效都不至于绕过）。
 */
function mergeUp(index: number) {
  if (locks.value[index]?.mergeLocked) return
  if (mergeParagraphUp(doc.value, index)) schedulePersist()
}

function splitAt(index: number, offset: number) {
  if (locks.value[index]?.locked) return
  if (splitParagraph(doc.value, index, offset)) schedulePersist()
}

function removeAt(index: number) {
  if (locks.value[index]?.locked) return
  if (removeParagraph(doc.value, index)) schedulePersist()
}

function insertAfter(index: number) {
  if (insertParagraphAfter(doc.value, index)) schedulePersist()
}

async function addParagraph() {
  appendParagraph(doc.value)
  schedulePersist()
  await nextTick()
  listRef.value?.scrollTo({ top: listRef.value.scrollHeight, behavior: 'smooth' })
}
</script>

<style scoped>
.mode-switch {
  display: flex;
  flex-shrink: 0;
  overflow: hidden;
  border: 1px solid var(--border-subtle);
  border-radius: 6px;
}
.mode-btn {
  padding: 2px 8px;
  font-size: 11px;
  color: var(--text-secondary);
  transition: background-color 0.12s ease, color 0.12s ease;
}
.mode-btn:hover {
  color: var(--text-primary);
}
.mode-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.mode-btn:disabled:hover {
  color: var(--text-secondary);
}
.mode-btn.on {
  background: color-mix(in srgb, #0891b2 14%, transparent);
  color: #0891b2;
}
.add-para {
  width: 100%;
  margin-top: 0.75rem;
  padding: 0.5rem;
  border: 1px dashed var(--border-subtle);
  border-radius: 6px;
  font-size: 12px;
  color: var(--text-secondary);
  transition: color 0.12s ease, border-color 0.12s ease;
}
.add-para:hover {
  color: #0891b2;
  border-color: rgb(6 182 212 / 0.45);
}
/* 外框只负责边框与圆角：**它不是滚动容器**，滚动交给表体 `.para-body`。
   这样滚动条只出现在表体右侧（从表头下面开始），既不从表头旁边竖上去，
   也不会把表头挤窄留出一条空白。 */
.para-table {
  /* 滚动条槽宽度（与 style.css 里 .custom-scrollbar::-webkit-scrollbar 的 width 一致）。
     表体滚动条槽会把表体挤窄 4px，表头用同样的 padding-right 补回来，两边的列才对得齐。 */
  --para-sb: 4px;
  display: flex;
  flex-direction: column;
  border: 1px solid var(--border-subtle);
  border-radius: 6px;
  background: var(--bg-surface);
  /* 裁上下圆角：表体内容与它的滚动条都被裁进圆角里，表头方角由这里裁成圆角 */
  overflow: hidden;
}
/* 表头是外框的普通子项（不 sticky、不滚动）。上圆角由 .para-table 的 overflow 裁出来。 */
.para-head {
  display: grid;
  flex-shrink: 0;
  grid-template-columns: 2rem minmax(0, 1fr) auto;
  align-items: center;
  gap: 0.5rem;
  /* 右侧多留 --para-sb：表体内容宽度 = 外框内宽 - 滚动条槽，
     表头不扣这一条，所以在这里补回来 —— 两边 grid 的内容盒右边界一致，「操作」列才对得上。 */
  padding: 0.5rem calc(0.5rem + var(--para-sb)) 0.5rem 0.25rem;
  border-bottom: 1px solid var(--border-default);
  /* 表头必须是不透明底色，否则表体行内容会从表头背后透上来。
     语义令牌在明暗两套主题下都是实色（暗色档已改成不透明），直接引用即可。 */
  background: var(--bg-elevated);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.4;
  color: var(--text-secondary);
}
/* 表体：唯一滚动的层。scrollbar-gutter:stable 让滚动条槽**常驻** ——
   否则「内容超出时表体窄 4px、没超出时不窄」，表头那 4px 补偿会一半对一半错。 */
.para-body {
  scrollbar-gutter: stable;
}
.head-no {
  text-align: right;
  font-variant-numeric: tabular-nums;
}
/* 宽度必须与行内按钮组一致（4×22 + 3×2 = 94），否则「内容」列的右边界会与表体错开。
   文字居左：按钮组是从这一列的左边缘开始排的，列名跟着贴左才对得上第一个按钮。 */
.head-act {
  width: 94px;
  text-align: left;
}
.doc-ring { animation: doc-ring 1.8s ease-out infinite; }
.loading-dot { width: 0.3rem; height: 0.3rem; border-radius: 999px; background: #22d3ee; animation: doc-loading-dot 1.2s ease-in-out infinite; }
.loading-dot:nth-child(2) { animation-delay: 0.15s; }
.loading-dot:nth-child(3) { animation-delay: 0.3s; }
@keyframes doc-ring { 0% { opacity: 0.8; transform: scale(0.88); } 100% { opacity: 0; transform: scale(1.28); } }
@keyframes doc-loading-dot { 0%, 100% { transform: translateY(0); opacity: 0.35; } 50% { transform: translateY(-0.2rem); opacity: 1; } }
html.dark .mode-btn.on {
  background: color-mix(in srgb, #22d3ee 18%, transparent);
  color: #22d3ee;
}
</style>
