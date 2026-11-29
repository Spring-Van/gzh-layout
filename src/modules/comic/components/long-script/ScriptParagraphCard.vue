<template>
  <div class="para-card" :class="{ 'is-locked': locked }">
    <span class="para-no" :title="locked ? `第 ${index + 1} 行 · 已出图（合并 / 拆分 / 删除请在「分镜」页签做）` : `第 ${index + 1} 行`" @click="focusInput">{{ index + 1 }}</span>

    <!-- 始终是同一个 textarea：不再「点一下把 p 换成 textarea」，
         点击定位、光标、换行全部交给浏览器原生处理，没有重建也就没有闪动 -->
    <textarea
      ref="inputRef"
      v-model="draft"
      class="para-input"
      rows="1"
      spellcheck="false"
      aria-label="编辑剧本段落"
      placeholder="空行，输入内容"
      @input="autosize"
      @keydown="onKeydown"
      @blur="commit"
    />

    <div class="para-actions">
      <button
        class="para-act"
        :disabled="!canMerge || mergeLocked"
        :title="mergeLocked ? '这一行或上一行已出图，合并请在「分镜」页签做' : canMerge ? '与上一行合并' : '第一行没有上一行'"
        @click="emit('merge')"
      >
        <CornerLeftUp :size="13" />
      </button>
      <button class="para-act" :disabled="locked" :title="locked ? '这一行已出图，拆分请在「分镜」页签做' : '在光标处拆成两行'" @mousedown.prevent @click="onSplit">
        <Scissors :size="13" />
      </button>
      <button class="para-act" title="在下面插入一行" @click="emit('insert')">
        <Plus :size="13" />
      </button>
      <button class="para-act is-danger" :disabled="locked" :title="locked ? '这一行已出图，删除请在「分镜」页签做' : '删除这一行'" @click="emit('remove')">
        <Trash2 :size="13" />
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 一行剧本 = 表格的一行：左「行号 + 输入框」，右「操作按钮」。
 *
 * 只切分、不解释内容 —— 这一行是什么文字就显示什么文字（`## 场景 S01`、`- 旁白：雨`
 * 都原样显示），不解析 Markdown，不做结构假设。
 *
 * 🔴 **输入框常驻**，没有「阅读态 ⇄ 编辑态」的切换：
 * 早先的实现用 `<p>` 显示、点击后换成 `<textarea>`，会有三个副作用 ——
 * DOM 替换导致高度跳一下（闪动）、hover 浮出的按钮绝对定位压在文字上（鼠标一移就闪）、
 * 换到 textarea 后还得自己算 caret 偏移（点开头常跳到末尾）。
 * 现在点击直接是浏览器原生的 textarea 定位，上面三个问题一并消失。
 *
 * Enter 提交并失焦（Shift+Enter 换行），失焦也提交，Esc 放弃本次修改。
 */
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { CornerLeftUp, Plus, Scissors, Trash2 } from 'lucide-vue-next'
import type { ScriptParagraph } from '@comic/utils/scriptParagraphs'

const props = defineProps<{
  paragraph: ScriptParagraph
  index: number
  canMerge: boolean
  /** 本行对应的分镜已经出图：拆分 / 删除只能在「分镜」页签做（成图要跟着迁移） */
  locked?: boolean
  /** 本行或上一行已出图：合并只能在「分镜」页签做（合并会吃掉其中一页的图） */
  mergeLocked?: boolean
}>()

const emit = defineEmits<{
  (e: 'update-text', text: string): void
  (e: 'merge'): void
  (e: 'split', offset: number): void
  (e: 'insert'): void
  (e: 'remove'): void
}>()

const inputRef = ref<HTMLTextAreaElement | null>(null)
const draft = ref(props.paragraph.text)
/** Esc 放弃：随后的 blur 不要把手上的草稿写回去 */
let reverting = false

function autosize() {
  const el = inputRef.value
  if (!el) return
  el.style.height = 'auto'
  // 🔴 页签是 v-show 切换的：在未激活的页签里挂载时容器还是 display:none，
  // 这时 scrollHeight 读出来是 0，写进去就成了 height:0px（整行文字看不见）。
  // 读不到高度就先不写，等宽度有值（即元素真的可见）时再由 ResizeObserver 补算。
  if (!el.scrollHeight) return
  el.style.height = `${el.scrollHeight}px`
}

/**
 * 宽度变化才重算高度。
 *
 * 只认宽度：autosize 会改高度，若连高度变化也触发就会自激（ResizeObserver loop）。
 * 顺带解决上面那个「挂载时不可见」的问题 —— 页面切过来、宽度从 0 变成正常值时会重算一次。
 */
let observer: ResizeObserver | null = null
let lastWidth = 0

onMounted(() => {
  autosize()
  if (typeof ResizeObserver === 'undefined' || !inputRef.value) return
  observer = new ResizeObserver((entries) => {
    const width = entries[0]?.contentRect.width ?? 0
    if (width === lastWidth) return
    lastWidth = width
    autosize()
  })
  observer.observe(inputRef.value)
})

onBeforeUnmount(() => {
  observer?.disconnect()
  observer = null
})

watch(() => props.paragraph.text, (text) => {
  // 正在输入时父级回写同一份文本不用管，否则会把光标顶掉
  if (inputRef.value && document.activeElement === inputRef.value) return
  draft.value = text
  nextTick(autosize)
})

/** 点行号把光标放到这一行末尾（行号是给鼠标一个落点的，不是正文） */
function focusInput() {
  const el = inputRef.value
  if (!el) return
  el.focus()
  el.setSelectionRange(el.value.length, el.value.length)
}

function commit() {
  if (reverting) {
    reverting = false
    draft.value = props.paragraph.text
    return
  }
  const next = draft.value.replace(/\s+$/, '')
  // 🔴 已出图的行不能被清空：清空 = 删掉这一页，成图会变成孤儿。
  // 删除要走分镜页签（那边会把图一并移除、并给 8 秒撤销）。
  if (props.locked && !next.trim()) {
    draft.value = props.paragraph.text
    return
  }
  if (next !== props.paragraph.text) emit('update-text', next)
  else if (next !== draft.value) draft.value = next
}

function onSplit() {
  const el = inputRef.value
  const length = draft.value.length
  let offset = el?.selectionStart ?? 0
  // 没点进来过（光标停在 0）或光标贴在两端时取中点，否则会拆出一个空行
  if (!el || document.activeElement !== el || offset <= 0 || offset >= length) {
    offset = Math.max(1, Math.floor(length / 2))
  }
  // 先落地当前输入，再按光标拆，否则拆的是旧文本
  const next = draft.value.replace(/\s+$/, '')
  if (next !== props.paragraph.text) emit('update-text', next)
  emit('split', offset)
}

function onKeydown(event: KeyboardEvent) {
  // 输入法组合中的回车是选词，不是提交
  if (event.isComposing) return
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault()
    inputRef.value?.blur()
    return
  }
  if (event.key === 'Escape') {
    reverting = true
    inputRef.value?.blur()
  }
}
</script>

<style scoped>
.para-card {
  display: grid;
  grid-template-columns: 2rem minmax(0, 1fr) auto;
  align-items: start;
  gap: 0.5rem;
  padding: 0.375rem 0.5rem 0.375rem 0.25rem;
  transition: background-color 0.1s ease, box-shadow 0.1s ease;
}
/* 表格：行与行之间一条细线，不再每行一张带圆角的卡。
   底部圆角由 .para-table（overflow:hidden）裁剪，行自己不用管。 */
.para-card + .para-card {
  border-top: 1px solid var(--border-subtle);
}
.para-card:hover,
.para-card:focus-within {
  background: color-mix(in srgb, var(--bg-elevated) 45%, transparent);
}
/* 已出图的行：极淡底色标记（不能太抢眼，但扫列表时能看出哪些行被锁）。
   hover / focus 优先级更高，所以这两个状态下让位给交互底色。 */
.para-card.is-locked:not(:hover):not(:focus-within) {
  background: color-mix(in srgb, #0891b2 6%, transparent);
}
.para-card:focus-within {
  box-shadow: inset 2px 0 0 rgb(6 182 212 / 0.55);
}
.para-no {
  padding-top: 0.25rem;
  font-size: 11px;
  line-height: 1.4;
  text-align: right;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  user-select: none;
}
.para-card:hover .para-no,
.para-card:focus-within .para-no {
  color: var(--text-secondary);
}
.para-input {
  width: 100%;
  min-width: 0;
  /* 兜底：即使高度没算出来（不可见时挂载），也保证有一行的高度，不会整行塌成 0 */
  min-height: 1.7em;
  resize: none;
  overflow: hidden;
  border: none;
  background: transparent;
  padding: 0;
  font-size: 0.875rem;
  line-height: 1.7;
  color: var(--text-primary);
  outline: none;
}
.para-input::placeholder {
  color: var(--text-muted);
}
.para-actions {
  display: flex;
  flex-shrink: 0;
  /* 宽度写死 94px（4×22 + 3×2），表头「操作」列按同一数值留宽，两边列才不会错开 */
  width: 94px;
  gap: 2px;
  padding-top: 0.0625rem;
  /* 常驻但压低对比：不做 hover 才浮出的绝对定位浮层，鼠标移动不会带动画切换 */
  opacity: 0.65;
  transition: opacity 0.1s ease;
}
.para-card:hover .para-actions,
.para-card:focus-within .para-actions {
  opacity: 1;
}
.para-act {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: 3px;
  border: 1px solid transparent;
  color: var(--text-secondary);
  transition: color 0.1s ease, border-color 0.1s ease, background-color 0.1s ease;
}
.para-act:hover:not(:disabled) {
  color: #0891b2;
  border-color: rgb(6 182 212 / 0.35);
  background: var(--bg-surface);
}
.para-act:disabled {
  opacity: 0.3;
  cursor: not-allowed;
}
.para-act.is-danger:hover {
  color: #dc2626;
  border-color: rgb(220 38 38 / 0.35);
}
html.dark .para-act:hover:not(:disabled) {
  color: #22d3ee;
}
</style>
