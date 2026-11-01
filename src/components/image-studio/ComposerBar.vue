<template>
  <!--
    生图工作台底部浮层输入区（参考 gpt_image_playground）：
    提示词输入框在上，参数（模型 / 尺寸 / 质量 / 数量 / 参考图）在下方一行，
    右侧是提交按钮。整个面板悬浮在结果网格之上。
  -->
  <div
    ref="composerRef"
    class="pointer-events-auto mx-auto w-full overflow-hidden rounded-2xl border border-border-subtle bg-surface shadow-2xl transition-colors"
    :class="isDragOver ? 'border-cyan-500/60' : 'focus-within:border-cyan-500/40'"
    @dragover.prevent="isDragOver = !uploading"
    @dragleave.prevent="isDragOver = false"
    @drop.prevent="handleDrop"
  >
    <!-- 参考图：输入框上方一行缩略图（参考 gpt_image_playground），点击可查看大图 -->
    <div class="flex flex-wrap items-center gap-2 px-3 pt-2.5">
      <div
        v-for="(img, idx) in store.referenceImages"
        :key="idx"
        class="relative h-10 w-10 shrink-0 cursor-zoom-in overflow-hidden rounded-md border border-border-subtle"
        title="点击查看大图"
        @click="previewImage = img"
      >
        <img :src="toFastDisplayImageUrl(img)" class="h-full w-full object-cover" alt="参考图" />
        <!-- 移除：与仓库一致，× 常驻可见，不依赖悬停 -->
        <button
          class="absolute right-0 top-0 flex h-4 w-4 items-center justify-center rounded-bl-md bg-black/60 text-white transition-colors hover:bg-red-500/80"
          title="移除"
          @click.stop="store.removeReferenceImage(idx)"
        >
          <svg class="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      <!-- 添加参考图：与仓库一致，实线圆角方块 + 加号（上传中在方块内转圈） -->
      <button
        type="button"
        class="relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border-subtle transition-colors"
        :class="uploading
          ? 'cursor-wait border-cyan-500/50 bg-cyan-500/5 text-accent'
          : 'bg-transparent text-text-muted hover:border-cyan-500/50 hover:text-cyan-400'"
        :disabled="uploading"
        :title="uploading ? uploadProgressText : '添加参考图（也可直接拖到面板）'"
        @click="triggerFileInput"
      >
        <svg v-if="uploading" class="h-4 w-4 animate-spin" fill="none" viewBox="0 0 24 24">
          <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3" />
          <path class="opacity-90" fill="currentColor" d="M4 12a8 8 0 018-8v3a5 5 0 00-5 5H4z" />
        </svg>
        <svg v-else class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M12 5v14M5 12h14" />
        </svg>
      </button>

      <!-- 清空全部参考图：与仓库一致，用与上传方块同尺寸的虚线占位框 + 删除图标 -->
      <button
        v-if="store.referenceImages.length > 0"
        type="button"
        class="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-dashed border-border-default text-text-muted transition-colors hover:border-red-500/60 hover:text-red-400"
        title="清空参考图"
        @click="store.clearReferenceImages()"
      >
        <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="1.8"
            d="M3 6h18M8 6V4a1 1 0 011-1h6a1 1 0 011 1v2M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6M10 11v6M14 11v6"
          />
        </svg>
      </button>

      <div class="ml-auto flex items-center gap-2">
        <!-- 上传存储方式：本地 = base64 直存；云端 = 上传图床拿链接 -->
        <div
          class="inline-flex h-6 items-center rounded-md border border-border-subtle bg-elevated p-0.5"
          title="上传存储方式：本地 = 转 base64 直存；云端 = 上传图床拿链接（部分模型限制请求体积，只接受图片链接）"
        >
          <button
            v-for="option in storageOptions"
            :key="option.value"
            class="h-full rounded px-1.5 text-[10px] transition-colors"
            :class="storageMode === option.value ? 'bg-surface text-cyan-400 shadow-sm' : 'text-text-muted hover:text-text-primary'"
            @click="storageMode = option.value"
          >{{ option.label }}</button>
        </div>
      </div>
      <span v-if="uploadError" class="w-full text-[11px] leading-4 text-red-400">{{ uploadError }}</span>
    </div>

    <!-- 提示词（右上角可放大查看） -->
    <div class="relative">
      <textarea
        ref="promptInputRef"
        v-model="store.prompt"
        :rows="promptExpanded ? 18 : 4"
        class="custom-scrollbar w-full resize-none bg-transparent px-3.5 pb-1 pr-10 pt-3 text-sm leading-relaxed text-text-primary placeholder-text-muted focus:outline-none"
        :class="promptExpanded ? 'max-h-[68vh]' : ''"
        placeholder="描述你想要生成的图片…（Ctrl/⌘ + Enter 生成）"
        @keydown.ctrl.enter.prevent="emit('generate')"
        @keydown.meta.enter.prevent="emit('generate')"
      />
      <button
        class="absolute right-2 top-1.5 flex h-6 w-6 items-center justify-center rounded-md text-text-muted transition-colors hover:bg-elevated hover:text-accent"
        :title="promptExpanded ? '收起输入框' : '放大查看输入内容'"
        @click="togglePromptExpanded"
      >
        <svg v-if="promptExpanded" class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7" />
        </svg>
        <svg v-else class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
        </svg>
      </button>
      <!-- 右下角：清空输入 -->
      <button
        class="absolute bottom-1.5 right-2 flex h-6 w-6 items-center justify-center rounded-md text-text-muted transition-colors hover:bg-red-500/10 hover:text-red-400 disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-text-muted"
        :disabled="!store.prompt.trim()"
        title="清空输入内容"
        @click="store.prompt = ''"
      >
        <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6M9 7V4a1 1 0 011-1h4a1 1 0 011 1v3M4 7h16" />
        </svg>
      </button>
    </div>

    <!-- 参数行 -->
    <div class="flex flex-wrap items-center gap-1 px-2.5 pb-2.5">
      <!-- 模型 -->
      <div class="relative">
        <select
          id="studio-model-select"
          v-model="store.selectedModelId"
          class="h-7 max-w-[200px] appearance-none rounded-md bg-transparent pl-2 pr-6 text-xs text-text-secondary transition-colors hover:bg-elevated hover:text-text-primary focus:outline-none disabled:cursor-not-allowed disabled:text-text-muted"
          :disabled="store.imageModels.length === 0"
        >
          <option v-if="store.imageModels.length === 0" value="">尚未配置图片模型</option>
          <option v-for="model in store.imageModels" :key="model.id" :value="model.id">
            {{ model.name }}
          </option>
        </select>
        <svg
          class="pointer-events-none absolute right-1.5 top-1/2 h-3 w-3 -translate-y-1/2 text-text-muted"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 9l6 6 6-6" />
        </svg>
      </div>

      <span class="h-4 w-px bg-border-subtle" />

      <!-- 尺寸设置 -->
      <button
        class="flex h-7 max-w-[190px] items-center gap-1 rounded-md px-2 text-xs text-text-secondary transition-colors hover:bg-elevated hover:text-text-primary"
        :title="sizeModeLabel"
        @click="showSizeDialog = true"
      >
        <span class="shrink-0 text-text-muted">尺寸</span>
        <span class="truncate">{{ store.requestedSize.label }}</span>
        <span v-if="store.requestedSize.normalized" class="shrink-0 text-[10px] text-amber-400">已规整</span>
      </button>

      <!-- 质量 -->
      <div v-if="availableQualities.length > 0" class="relative">
        <select
          v-model="store.quality"
          class="h-7 appearance-none rounded-md bg-transparent pl-2 pr-6 text-xs text-text-secondary transition-colors hover:bg-elevated hover:text-text-primary focus:outline-none"
        >
          <option v-for="q in availableQualities" :key="q" :value="q">{{ q }}</option>
        </select>
        <svg
          class="pointer-events-none absolute right-1.5 top-1/2 h-3 w-3 -translate-y-1/2 text-text-muted"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 9l6 6 6-6" />
        </svg>
      </div>

      <span class="h-4 w-px bg-border-subtle" />

      <!-- 常用提示词 -->
      <button
        ref="promptBtnRef"
        class="flex h-7 w-7 items-center justify-center rounded-md text-text-secondary transition-colors hover:bg-elevated hover:text-accent"
        title="常用提示词"
        @click="togglePromptPopover"
      >
        <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 5a2 2 0 012-2h10a2 2 0 012 2v16l-7-3.5L5 21V5z" />
        </svg>
      </button>
      <button
        class="flex h-7 w-7 items-center justify-center rounded-md text-text-secondary transition-colors hover:bg-elevated hover:text-accent disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-text-secondary"
        title="保存为常用提示词"
        :disabled="!store.prompt.trim()"
        @click="handleSavePrompt"
      >
        <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7H5a2 2 0 00-2 2v9a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-3m-1 4l-3 3m0 0l-3-3m3 3V4" />
        </svg>
      </button>

      <!-- 提交后是否清空输入区（提示词 + 参考图）：图标开关 -->
      <button
        class="flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-elevated"
        :class="store.clearAfterSubmit ? 'text-accent' : 'text-text-muted hover:text-text-secondary'"
        :title="store.clearAfterSubmit ? '提交后清空：已开启（点击关闭）' : '提交后清空：已关闭（点击开启）'"
        @click="store.setClearAfterSubmit(!store.clearAfterSubmit)"
      >
        <Eraser class="h-3.5 w-3.5" />
      </button>

      <span class="flex-1" />

      <!-- 状态 / 取消 -->
      <button
        v-if="store.isGenerating"
        class="shrink-0 text-[11px] text-red-400 transition-colors hover:text-red-300"
        @click="store.cancelAll()"
      >
        取消全部（运行 {{ store.runningTasks.length }}）
      </button>
      <span v-else class="shrink-0 text-[11px] text-text-muted tabular-nums">{{ store.prompt.length }}/2000</span>

      <!-- 提交 -->
      <button
        class="relative flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full text-white transition-all duration-300 disabled:cursor-not-allowed disabled:opacity-50"
        :class="
          store.isGenerating
            ? 'bg-gradient-to-r from-cyan-600 to-blue-600'
            : 'bg-gradient-to-r from-cyan-500 to-blue-500 shadow-lg shadow-cyan-500/20 hover:from-cyan-400 hover:to-blue-400'
        "
        :title="generateButtonText"
        :disabled="store.imageModels.length === 0 || !store.prompt.trim()"
        @click="emit('generate')"
      >
        <!-- 生成中仍然保留发送图标：新提示词会继续入队，不阻塞输入与提交 -->
        <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 19V5m0 0l-6 6m6-6l6 6" />
        </svg>
      </button>
    </div>

    <input
      ref="fileInputRef"
      type="file"
      accept="image/*"
      multiple
      class="hidden"
      @change="handleFileUpload"
    />

    <!-- 常用提示词快速选用面板 -->
    <teleport to="body">
      <div v-if="showPromptPopover">
        <div class="fixed inset-0 z-40" @click="showPromptPopover = false" />
        <div
          class="fixed z-50 w-72 rounded-xl border border-border-subtle bg-surface shadow-xl"
          :style="popoverStyle"
        >
          <div class="flex items-center gap-1 overflow-x-auto border-b border-border-subtle p-2">
            <button
              class="whitespace-nowrap rounded-md px-2 py-1 text-xs transition-colors"
              :class="promptFilterCategoryId === '' ? 'bg-cyan-500/10 text-accent' : 'text-text-secondary hover:bg-elevated'"
              @click.stop="promptFilterCategoryId = ''"
            >
              全部
            </button>
            <button
              v-for="cat in store.promptCategories"
              :key="cat.id"
              class="whitespace-nowrap rounded-md px-2 py-1 text-xs transition-colors"
              :class="promptFilterCategoryId === cat.id ? 'bg-cyan-500/10 text-accent' : 'text-text-secondary hover:bg-elevated'"
              @click.stop="promptFilterCategoryId = cat.id"
            >
              {{ cat.name }}
            </button>
          </div>
          <div class="max-h-64 overflow-y-auto p-1.5">
            <button
              v-for="tpl in filteredPromptTemplates"
              :key="tpl.id"
              class="w-full rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-elevated"
              @click.stop="handleUsePrompt(tpl)"
            >
              <p class="truncate text-xs font-medium text-text-primary">{{ tpl.title }}</p>
              <p class="mt-0.5 truncate text-xs text-text-muted">{{ tpl.content }}</p>
            </button>
            <p v-if="filteredPromptTemplates.length === 0" class="py-6 text-center text-xs text-text-muted">
              暂无常用提示词
            </p>
          </div>
          <div class="border-t border-border-subtle p-1.5">
            <button
              class="w-full rounded-lg py-1.5 text-center text-xs text-accent transition-colors hover:bg-cyan-500/10"
              @click.stop="goToPromptManager"
            >
              管理常用提示词
            </button>
          </div>
        </div>
      </div>
    </teleport>

    <!-- 保存提示词弹窗 -->
    <teleport to="body">
      <div
        v-if="showSavePromptDialog"
        class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm"
        @click="showSavePromptDialog = false"
      >
        <div class="w-80 rounded-2xl border border-border-subtle bg-surface p-5 shadow-2xl" @click.stop>
          <h3 class="mb-4 text-base font-semibold text-text-primary">保存为常用提示词</h3>
          <div class="space-y-3">
            <div>
              <label class="mb-1.5 block text-xs font-medium text-text-secondary">标题（可选）</label>
              <input
                v-model="newPromptTitle"
                type="text"
                class="w-full rounded-lg border border-border-subtle bg-input-bg px-3 py-2 text-sm text-text-primary transition-colors placeholder-text-muted focus:border-cyan-500/50 focus:outline-none"
                placeholder="给这个提示词起个名字"
                @keyup.enter="confirmSavePrompt"
              />
            </div>
            <div>
              <label class="mb-1.5 block text-xs font-medium text-text-secondary">分类</label>
              <select
                v-model="newPromptCategoryId"
                class="w-full rounded-lg border border-border-subtle bg-input-bg px-3 py-2 text-sm text-text-primary transition-colors focus:border-cyan-500/50 focus:outline-none"
              >
                <option v-for="cat in store.promptCategories" :key="cat.id" :value="cat.id">
                  {{ cat.name }}
                </option>
              </select>
            </div>
            <div class="max-h-24 overflow-y-auto rounded-lg border border-border-subtle bg-input-bg px-3 py-2">
              <p class="line-clamp-3 text-xs text-text-muted">{{ store.prompt }}</p>
            </div>
          </div>
          <div class="mt-4 flex gap-2">
            <button
              class="flex-1 rounded-lg border border-border-subtle py-2 text-sm text-text-secondary transition-colors hover:bg-elevated"
              @click="showSavePromptDialog = false"
            >
              取消
            </button>
            <button
              class="flex-1 rounded-lg bg-accent-gradient py-2 text-sm font-medium text-white transition-opacity hover:opacity-90"
              @click="confirmSavePrompt"
            >
              保存
            </button>
          </div>
        </div>
      </div>
    </teleport>

    <!-- 尺寸设置弹窗 -->
    <SizeSettingsDialog v-model:open="showSizeDialog" />

    <!-- 参考图大图预览 -->
    <teleport to="body">
      <div
        v-if="previewImage"
        class="fixed inset-0 z-[70] flex cursor-zoom-out items-center justify-center bg-black/70 p-6 backdrop-blur-sm"
        @click="previewImage = null"
      >
        <img
          :src="toFastDisplayImageUrl(previewImage)"
          class="max-h-full max-w-full rounded-lg object-contain shadow-2xl"
          alt="参考图预览"
        />
      </div>
    </teleport>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { Eraser } from 'lucide-vue-next'
import { useImageStudioStore } from '@/stores/imageStudio'
import type { PromptTemplate } from '@/stores/imageStudio'
import { processImage } from '@comic/services/uploadService'
import type { ImageStorageMode } from '@comic/services/uploadService'
import { parseOptionList } from '@/shared/image/sizeMath'
import { toFastDisplayImageUrl } from '@/shared/image/imageUrl'
import SizeSettingsDialog from './SizeSettingsDialog.vue'

defineOptions({ name: 'ComposerBar' })

const store = useImageStudioStore()
const router = useRouter()

const emit = defineEmits<{ generate: []; 'update:expanded': [boolean] }>()

/** 尺寸设置弹窗开关 */
const showSizeDialog = ref(false)

/** 提示词输入框放大态（放大后方便长提示词查看/编辑） */
const promptExpanded = ref(false)

/** 参考图大图预览地址，null = 关闭 */
const previewImage = ref<string | null>(null)

/** 切换输入框放大态，并通知外层同步加宽面板 */
const togglePromptExpanded = () => {
  promptExpanded.value = !promptExpanded.value
  emit('update:expanded', promptExpanded.value)
}

/** 面板根节点：点击面板以外的位置时自动收起放大态 */
const composerRef = ref<HTMLElement | null>(null)

/** 点击外部收起放大：只在放大态生效，命中面板内部（含按钮/输入框）时忽略 */
const handleDocumentPointerDown = (event: PointerEvent) => {
  if (!promptExpanded.value || showSizeDialog.value || previewImage.value) return
  const target = event.target as Node | null
  if (target && composerRef.value?.contains(target)) return
  togglePromptExpanded()
}

onMounted(() => {
  document.addEventListener('pointerdown', handleDocumentPointerDown)
})

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', handleDocumentPointerDown)
})

/** 尺寸模式说明：作为尺寸按钮的悬浮提示 */
const sizeModeLabel = computed(() => ({
  auto: '尺寸：自动（由模型决定）',
  ratio: `尺寸：按比例 ${store.resolution || '默认预设'} · ${store.aspectRatio || '1:1'}`,
  custom: '尺寸：自定义宽高',
}[store.sizeMode]))

/** 提交按钮提示文案：运行中只显示 loading 文案（接口不提供真实进度） */
const generateButtonText = computed(() => (store.isGenerating ? '生成中' : '生成'))

const fileInputRef = ref<HTMLInputElement | null>(null)
const promptInputRef = ref<HTMLTextAreaElement | null>(null)
const isDragOver = ref(false)

/** 卡片「编辑」回填提示词后，聚焦输入框方便直接修改 */
watch(
  () => store.focusPromptSignal,
  async (signal) => {
    if (!signal) return
    await nextTick()
    promptInputRef.value?.focus()
    // 光标放到末尾，避免覆盖原有提示词
    const length = promptInputRef.value?.value.length ?? 0
    promptInputRef.value?.setSelectionRange(length, length)
  }
)

/**
 * 参考图上传的存储方式：本地 = 转 base64 直存（默认，与漫画资产卡一致）；
 * 云端 = 上传图床换成链接。部分模型（如 duomi）限制请求体体积，只接受图片链接，
 * 这类模型必须选「云端」。
 */
const storageMode = ref<ImageStorageMode>('local')
const storageOptions: Array<{ value: ImageStorageMode; label: string }> = [
  { value: 'local', label: '本地' },
  { value: 'cloud', label: '云端' },
]
/** 上一次上传失败的原因（按存储方式不同，失败话术不一样，直接显示原文更有用） */
const uploadError = ref('')
/** 上传进度：云端模式要逐张传图床，没有可视反馈会以为卡死 */
const uploading = ref(false)
const uploadDone = ref(0)
const uploadTotal = ref(0)
const uploadProgressText = computed(() => {
  if (!uploadTotal.value) return storageMode.value === 'cloud' ? '正在上传到图床…' : '正在处理图片…'
  return `${storageMode.value === 'cloud' ? '上传中' : '处理中'} ${Math.min(uploadDone.value + 1, uploadTotal.value)}/${uploadTotal.value}`
})

// ===== 常用提示词 =====
const showPromptPopover = ref(false)
const promptFilterCategoryId = ref('')
const promptBtnRef = ref<HTMLButtonElement | null>(null)
const popoverStyle = ref<Record<string, string>>({})
const showSavePromptDialog = ref(false)
const newPromptTitle = ref('')
const newPromptCategoryId = ref('default')

/** 计算面板位置并打开/关闭（fixed 定位，避免被底部面板裁剪） */
const togglePromptPopover = () => {
  if (showPromptPopover.value) {
    showPromptPopover.value = false
    return
  }
  const btn = promptBtnRef.value
  if (btn) {
    const rect = btn.getBoundingClientRect()
    const panelWidth = 288 // w-72
    const left = Math.max(8, Math.min(rect.right - panelWidth, window.innerWidth - panelWidth - 8))
    popoverStyle.value = {
      left: `${left}px`,
      // 输入面板在页面底部，面板往按钮上方展开，避免溢出屏幕
      bottom: `${window.innerHeight - rect.top + 6}px`,
    }
  }
  showPromptPopover.value = true
}

/** 按当前筛选分类过滤的提示词列表 */
const filteredPromptTemplates = computed(() => {
  const list = promptFilterCategoryId.value === ''
    ? store.promptTemplates
    : store.promptTemplates.filter(t => t.categoryId === promptFilterCategoryId.value)
  return [...list].sort((a, b) => b.createdAt - a.createdAt)
})

/** 使用某个提示词模板（覆盖填入提示词框） */
const handleUsePrompt = (tpl: PromptTemplate) => {
  store.usePromptTemplate(tpl)
  showPromptPopover.value = false
}

/** 保存当前提示词为常用 */
const handleSavePrompt = () => {
  if (!store.prompt.trim()) return
  newPromptTitle.value = ''
  newPromptCategoryId.value = 'default'
  showSavePromptDialog.value = true
}

/** 确认保存提示词 */
const confirmSavePrompt = () => {
  if (!store.prompt.trim()) return
  store.savePromptTemplate(newPromptTitle.value, store.prompt.trim(), newPromptCategoryId.value)
  showSavePromptDialog.value = false
}

/** 跳转到提示词管理页面 */
const goToPromptManager = () => {
  showPromptPopover.value = false
  router.push('/prompt-templates')
}

/** 触发文件选择（上传中不响应，避免重复叠加请求） */
const triggerFileInput = () => {
  if (uploading.value) return
  fileInputRef.value?.click()
}

/** 将文件列表按当前存储方式处理并加入参考图：本地→base64 直存，云端→上传图床拿链接 */
const addFiles = async (files: FileList | File[]) => {
  const images = Array.from(files).filter((file) => file.type.startsWith('image/'))
  if (!images.length) return

  uploadError.value = ''
  uploading.value = true
  uploadDone.value = 0
  uploadTotal.value = images.length
  try {
    let firstError = ''
    for (const file of images) {
      const result = await processImage(file, storageMode.value)
      if (!result.success || !result.url) {
        firstError ||= result.error || `${file.name} 处理失败`
      } else {
        store.addReferenceImage(result.url)
      }
      uploadDone.value += 1
    }
    uploadError.value = firstError
  } finally {
    // 无论成功失败都要复位，否则上传按钮会永久停在进度态、点不动
    uploading.value = false
    uploadTotal.value = 0
    uploadDone.value = 0
  }
}

/** 处理文件选择事件，按当前存储方式处理并存入 store */
const handleFileUpload = async (event: Event) => {
  const input = event.target as HTMLInputElement
  if (input.files && input.files.length > 0) {
    await addFiles(input.files)
  }
  // 重置 input 以便重复选择同一文件
  input.value = ''
}

/** 处理拖拽放下（整个输入面板都是投放区） */
const handleDrop = async (event: DragEvent) => {
  isDragOver.value = false
  if (uploading.value) return
  if (event.dataTransfer?.files && event.dataTransfer.files.length > 0) {
    await addFiles(event.dataTransfer.files)
  }
}

/** 当前模型可用的比例 */
const availableRatios = computed(() => parseOptionList(store.currentModel?.aspectRatios))
/** 当前模型可用的分辨率 */
const availableResolutions = computed(() => parseOptionList(store.currentModel?.resolutions))
/** 当前模型可用的质量选项 */
const availableQualities = computed(() => parseOptionList(store.currentModel?.qualities))

/** 切换模型时，若当前选中的参数不在新模型可用列表中，则回退到第一个 */
watch([availableRatios, availableResolutions, availableQualities], () => {
  if (availableRatios.value.length > 0 && !availableRatios.value.includes(store.aspectRatio)) {
    store.aspectRatio = availableRatios.value[0]
  }
  if (availableResolutions.value.length > 0 && !availableResolutions.value.includes(store.resolution)) {
    store.resolution = availableResolutions.value[0]
  }
  if (availableQualities.value.length > 0 && !availableQualities.value.includes(store.quality)) {
    store.quality = availableQualities.value[0]
  }
}, { immediate: true })
</script>
