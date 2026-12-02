<template>
  <div class="flex h-full flex-col overflow-hidden">
    <!-- 内容区：圆角卡片输入框（单一输入框呈现整页） -->
    <div class="flex min-h-0 flex-1 flex-col overflow-hidden p-3">
      <div class="relative min-h-0 flex-1 rounded-xl border border-border-subtle bg-surface p-4 shadow-sm shadow-black/10">
        <textarea
          v-if="panel"
          v-model="draftText"
          data-panel-editor
          class="custom-scrollbar relative h-full w-full resize-none bg-transparent text-xs leading-relaxed text-text-primary outline-none placeholder:text-text-muted focus:outline-none"
          placeholder="这一页就是剧本的一行，直接改字即可：&#10;改完会自动写回剧本对应行，分镜与剧本永远一致。&#10;需要更多页就在光标处拆分，需要少页就与相邻页合并（右键左栏分镜）。&#10;镜头、景别、分格这些画面语言不写在这里 —— 切到「提示词」由画面描述环节生成。"
          @blur="commitDraft"
        />

        <!-- 空态 -->
        <div v-else class="flex h-full flex-col items-center justify-center text-center">
          <LoaderCircle v-if="runStatus === 'running'" :size="26" class="animate-spin text-cyan-400" />
          <ListTree v-else :size="26" class="text-text-muted" />
          <h3 class="mt-3 text-sm font-medium text-text-primary">{{ runStatus === 'running' ? '正在同步剧本…' : '本章还没有剧本行' }}</h3>
          <p class="mt-2 max-w-sm text-xs leading-5 text-text-secondary">{{ runStatus === 'running' ? '正在按剧本行建立分镜，请稍候。' : '先去「剧本」页签写好每一行：剧本有多少行，这里就有多少页。一行 = 一张漫画图。' }}</p>
        </div>
      </div>
    </div>

    <!-- 底部本页信息：结构操作（合并 / 拆分 / 删除）统一收在左栏右键菜单；
         出场资产由画面推导同时产出（不再有单独的判定入口），这里只显示绑定数与明细入口 -->
    <div v-if="panel" class="shrink-0 border-t border-border-subtle p-3">
      <div class="rounded-xl border border-border-subtle bg-surface p-3 shadow-sm shadow-black/10">
        <div class="flex items-center justify-between gap-2">
          <p class="min-w-0 truncate text-[10px] text-text-muted">
            分镜 {{ panel.order }} · 剧本第 {{ (panel.scriptLine ?? panel.order - 1) + 1 }} 行
          </p>
          <p class="shrink-0 text-[10px] text-text-muted">修改自动写回剧本</p>
        </div>
        <div class="mt-2 flex items-center justify-between gap-2 border-t border-border-subtle pt-2">
          <div class="flex min-w-0 flex-1 items-center gap-1">
            <!-- 剧本行字数：只用文字颜色区分（偏长琥珀 / 过长红），不加徽标底色，正常状态是灰字 -->
            <span class="shrink-0 text-[10px] tabular-nums" :class="charCountClass" :title="charCountTitle">{{ charCount }} 字</span>
            <span class="shrink-0 text-[10px] text-text-muted">·</span>
            <button
              class="min-w-0 truncate text-left text-[10px] transition-colors hover:text-cyan-400"
              :class="castCount ? 'text-text-secondary' : 'text-text-muted'"
              title="查看 / 替换本镜资产：打开全章名册，勾选补绑、切换视觉状态、移除绑错的资产（一次保存）"
              @click="emit('edit-assets')"
            >
              已绑定 {{ castCount }} 项资产{{ castCount ? ' · 查看/替换' : '（推导画面后自动带出）' }}
            </button>
          </div>
          <p class="shrink-0 text-[10px] text-text-muted">出场资产随画面推导生成</p>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 生图工作台右栏「分镜内容」模式（分镜阶段）：
 * 主体为当前分镜的**单一文本编辑框**，内容就是这一页对应的**剧本行原文**。
 *
 * 🔴 分镜不再有自己的文本协议（2026-11-25 定稿）：没有 `画面：` / `对白：` / `出场资产：`
 * 页块，没有 cells，也不再解析任何结构。一行剧本 = 一页，框里显示的就是那一行。
 * 在这里改字 = 改剧本那一行，分镜列表与剧本页签同步变化（父级负责落库）。
 *
 * 镜头 / 景别 / 分格 / 台词归属这些**画面语言不写在这里**：它们由「提示词」阶段的
 * 画面描述推导生成，落到 `artwork.imagePrompt`，不回头改剧本原文。
 */
import { computed, ref, watch } from 'vue'
import { ListTree, LoaderCircle } from 'lucide-vue-next'
import {
  describeScriptLineWeight,
  scriptLineCharCount,
  scriptLineWeight,
} from '@comic/utils/scriptLineWeight'
import type { LongProjectStoryboardPanel } from '@comic/types'

/** 分镜编辑保存结果：这一页对应的剧本行新文本。 */
export interface PanelEditPayload {
  panelId: string
  /** 编辑框里的文本（= 该剧本行的新内容） */
  text: string
}

const props = defineProps<{
  /** 当前选中的分镜（可能不存在：本章还没有剧本行） */
  panel?: LongProjectStoryboardPanel
  /** 本章最近一次同步状态（仅用于空态提示） */
  runStatus?: 'running' | 'completed' | 'failed'
  /** 批量任务进行中：锁定编辑（避免同步把正在写的文本冲掉） */
  opsLocked?: boolean
  /** 本镜已绑定资产条数（底部显示，点击打开「本镜资产」弹层改） */
  castCount?: number
}>()

const emit = defineEmits<{
  (e: 'save-panel', payload: PanelEditPayload): void
  /** 打开「本镜资产」弹层：查看 / 补绑 / 换状态 / 移除（父级写库） */
  (e: 'edit-assets'): void
}>()

/** 本页字数（去空白），只作提示。 */
const charCount = computed(() => scriptLineCharCount(props.panel?.content))

/**
 * 字数判级：偏长/过长时把字数染色并给出原因。
 * 切的是剧本，切坏（一段情节压成一行）要等到画面描述或生图才暴露，
 * 所以在这里按字数提前给一个便宜的先兆提示（见 `utils/scriptLineWeight`）。
 */
const charWeight = computed(() => scriptLineWeight(props.panel?.content))
const charCountClass = computed(() =>
  charWeight.value === 'xlong'
    ? 'text-red-600 dark:text-red-400'
    : charWeight.value === 'long'
      ? 'text-amber-600 dark:text-amber-400'
      : '',
)
const charCountTitle = computed(() => describeScriptLineWeight(charWeight.value, charCount.value))

// ========== 行文本草稿（切换分镜/失焦时提交保存） ==========

const draftText = ref('')
/** 草稿对应的分镜 ID（用于切换后回写旧分镜）。 */
const draftPanelId = ref('')
/** 加载草稿时的文本快照（比对是否发生变化，避免无效写入）。 */
let loadedSnapshot = ''

watch(
  () => [props.panel?.id, props.panel?.content],
  () => {
    commitDraft()
    draftPanelId.value = props.panel?.id ?? ''
    loadedSnapshot = props.panel?.content ?? ''
    draftText.value = loadedSnapshot
  },
  { immediate: true },
)

/** 提交当前草稿（失焦或切换分镜时触发，仅在有修改时 emit）。 */
function commitDraft() {
  const id = draftPanelId.value
  if (!id || draftText.value === loadedSnapshot) return
  loadedSnapshot = draftText.value
  emit('save-panel', { panelId: id, text: draftText.value })
}
</script>
