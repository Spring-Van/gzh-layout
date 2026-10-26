<template>
  <Teleport to="body">
    <!-- 遮罩层 -->
    <Transition name="fade">
      <!-- 生图配置抽屉：z-[130]/[131] 高于资产全屏抽屉（z-[101]）、低于大图预览（z-[200]） -->
      <div v-if="modelValue" class="fixed inset-0 z-[130] bg-black/60 backdrop-blur-sm" @click="handleClose" />
    </Transition>

    <!-- 抽屉：浮动卡片，右侧滑入。宽度与分镜绘图配置抽屉一致，共用属性才能左右分栏 -->
    <Transition name="slide-right">
      <div v-if="modelValue" class="fixed bottom-0 right-0 top-0 z-[131] flex w-[min(920px,96vw)] flex-col overflow-hidden p-4">
        <div class="flex flex-1 flex-col overflow-hidden rounded-xl border border-border-subtle bg-surface shadow-2xl shadow-black/40">
          <header class="flex shrink-0 items-center justify-between border-b border-border-subtle px-6 py-4">
            <div class="flex items-center gap-2">
              <svg class="h-5 w-5 text-cyan-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 6V4m0 2a2 2 0 100 4m0-4a2 2 0 110 4m-6 8a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4m6 6v10m6-2a2 2 0 100-4m0 4a2 2 0 110-4m0 4v2m0-6V4" />
              </svg>
              <h2 class="text-base font-semibold text-text-primary">{{ typeLabel }}生图配置</h2>
            </div>
            <button
              class="flex h-7 w-7 items-center justify-center rounded-lg text-text-muted transition-colors hover:bg-elevated hover:text-text-primary"
              title="关闭"
              @click="handleClose"
            >
              <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </header>

          <!--
            配置分组（绘画模型 / 共用属性 / 版式）。
            **没有类型 tab**：配置哪一类由外部传入的 `type` 决定 —— 工作台按「当前选中的资产」打开，
            标题、版式标题、拼接口径全部跟着那一类走。
          -->
          <div class="flex shrink-0 items-center gap-1 border-b border-border-subtle px-6 pb-0 pt-3">
            <button
              v-for="tab in tabs"
              :key="tab.key"
              class="relative -mb-px px-4 py-2.5 text-sm font-medium transition-colors"
              :class="activeTab === tab.key ? 'border-b-2 border-cyan-400 text-cyan-400' : 'text-text-secondary hover:text-text-primary'"
              @click="activeTab = tab.key"
            >
              {{ tab.label }}
            </button>
          </div>

          <div class="custom-scrollbar relative min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
            <!-- 绘画模型 Tab：模型 / 比例 / 分辨率 / 质量，选项取该类型所选模型自身支持的范围 -->
            <template v-if="activeTab === 'model'">
              <div>
                <label class="mb-2 block text-xs text-text-secondary">图片生成模型（{{ typeLabel }}）</label>
                <div class="relative">
                  <select
                    v-model="draft.imageModelId"
                    class="w-full cursor-pointer appearance-none rounded-lg border border-border-subtle bg-input-bg py-2 pl-3 pr-8 text-sm text-text-primary transition-colors focus:border-cyan-500/30 focus:outline-none"
                    @change="onImageModelChange"
                  >
                    <option value="" class="bg-surface">请选择模型</option>
                    <option v-for="model in imageModels" :key="model.id" :value="model.id" class="bg-surface">{{ model.name }}</option>
                  </select>
                  <svg class="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7" />
                  </svg>
                </div>
              </div>

              <div>
                <label class="mb-2 block text-xs text-text-secondary">图片比例</label>
                <div class="relative">
                  <select
                    v-model="draft.aspectRatio"
                    class="w-full cursor-pointer appearance-none rounded-lg border border-border-subtle bg-input-bg py-2 pl-3 pr-8 text-sm text-text-primary transition-colors focus:border-cyan-500/30 focus:outline-none"
                  >
                    <option value="" class="bg-surface">默认</option>
                    <option v-for="ratio in availableAspectRatios" :key="ratio" :value="ratio" class="bg-surface">{{ ratio }}</option>
                  </select>
                  <svg class="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7" />
                  </svg>
                </div>
              </div>

              <div>
                <label class="mb-2 block text-xs text-text-secondary">分辨率</label>
                <div class="relative">
                  <select
                    v-model="draft.resolution"
                    class="w-full cursor-pointer appearance-none rounded-lg border border-border-subtle bg-input-bg py-2 pl-3 pr-8 text-sm text-text-primary transition-colors focus:border-cyan-500/30 focus:outline-none"
                  >
                    <option value="" class="bg-surface">默认</option>
                    <option v-for="item in availableResolutions" :key="item" :value="item" class="bg-surface">{{ item }}</option>
                  </select>
                  <svg class="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7" />
                  </svg>
                </div>
              </div>

              <div v-if="availableQualities.length > 0">
                <label class="mb-2 block text-xs text-text-secondary">图片质量</label>
                <div class="relative">
                  <select
                    v-model="draft.quality"
                    class="w-full cursor-pointer appearance-none rounded-lg border border-border-subtle bg-input-bg py-2 pl-3 pr-8 text-sm text-text-primary transition-colors focus:border-cyan-500/30 focus:outline-none"
                  >
                    <option value="" class="bg-surface">默认</option>
                    <option v-for="item in availableQualities" :key="item" :value="item" class="bg-surface">{{ item }}</option>
                  </select>
                  <svg class="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7" />
                  </svg>
                </div>
              </div>
            </template>

            <!-- 共用属性 Tab：**每个类型各一份**，左右分栏（插入最前 / 插入最后） -->
            <template v-if="activeTab === 'blocks'">
              <div class="flex shrink-0 items-center justify-between">
                <p class="text-[11px] text-text-secondary">
                  {{ typeLabel }}共用 {{ sharedImageCount }} 张参考图
                  <span class="mx-1.5 text-text-muted">|</span>
                  左：提示词最前 · 右：提示词最后（不支持参考图）
                </p>
              </div>

              <div class="blocks-split-layout" style="display: flex; flex-direction: row; align-items: flex-start; gap: 16px; width: 100%">
                <!-- 左：插入最前 -->
                <div
                  class="blocks-split-col"
                  style="flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; gap: 8px; padding: 12px; border-radius: 12px; border: 1px solid rgba(34, 211, 238, 0.15); background: rgba(34, 211, 238, 0.03)"
                >
                  <div class="flex items-center gap-2 text-[11px] text-text-secondary">
                    <span class="rounded border border-cyan-500/20 bg-cyan-500/10 px-1.5 py-0.5 text-cyan-400">插入最前</span>
                    <span class="text-text-muted">排在绘画提示词之前</span>
                    <span class="text-text-muted">{{ frontBlocks.length }} 项</span>
                    <button
                      class="ml-auto rounded-lg border border-cyan-500/20 px-2 py-0.5 text-[11px] text-cyan-400 transition-colors hover:bg-cyan-500/10"
                      @click="addBlock('front')"
                    >+ 添加属性</button>
                  </div>
                  <div v-if="!frontBlocks.length" class="rounded-lg border border-dashed border-border-subtle py-8 text-center text-[11px] text-text-muted">暂无属性</div>
                  <div v-for="block in frontBlocks" :key="block.id" class="space-y-2.5 rounded-xl border border-border-subtle bg-surface p-3">
                    <BlockCard
                      :block="block"
                      :image-numbers="imageNumberMap.get(block.id) || []"
                      :style-templates="styleTemplates"
                      :is-uploading="uploadingBlockId === block.id"
                      @update="(patch) => updateBlock(block.id, patch)"
                      @remove="removeBlock(block.id)"
                      @move-up="moveBlock(block.id, 'up')"
                      @move-down="moveBlock(block.id, 'down')"
                      @upload="triggerUpload(block.id)"
                      @remove-image="(i) => removeBlockImage(block.id, i)"
                      @preview-image="(i) => previewBlockImage(block.id, i)"
                      @style-template-change="(tid) => handleStyleTemplateChange(block.id, tid)"
                    />
                  </div>
                </div>

                <!-- 右：插入最后 -->
                <div
                  class="blocks-split-col"
                  style="flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; gap: 8px; padding: 12px; border-radius: 12px; border: 1px solid rgba(251, 191, 36, 0.15); background: rgba(251, 191, 36, 0.03)"
                >
                  <div class="flex items-center gap-2 text-[11px] text-text-secondary">
                    <span class="rounded border border-amber-500/20 bg-amber-500/10 px-1.5 py-0.5 text-amber-400">插入最后</span>
                    <span class="text-text-muted">排在绘画提示词之后</span>
                    <span class="text-text-muted">{{ backBlocks.length }} 项</span>
                    <button
                      class="ml-auto rounded-lg border border-amber-500/20 px-2 py-0.5 text-[11px] text-amber-400 transition-colors hover:bg-amber-500/10"
                      @click="addBlock('back')"
                    >+ 添加属性</button>
                  </div>
                  <div v-if="!backBlocks.length" class="rounded-lg border border-dashed border-border-subtle py-8 text-center text-[11px] text-text-muted">暂无属性</div>
                  <div v-for="block in backBlocks" :key="block.id" class="space-y-2.5 rounded-xl border border-border-subtle bg-surface p-3">
                    <BlockCard
                      :block="block"
                      :image-numbers="[]"
                      :style-templates="styleTemplates"
                      :is-uploading="uploadingBlockId === block.id"
                      @update="(patch) => updateBlock(block.id, patch)"
                      @remove="removeBlock(block.id)"
                      @move-up="moveBlock(block.id, 'up')"
                      @move-down="moveBlock(block.id, 'down')"
                      @style-template-change="(tid) => handleStyleTemplateChange(block.id, tid)"
                    />
                  </div>
                </div>
              </div>

              <input ref="fileInputRef" type="file" accept="image/*" multiple class="hidden" @change="handleFileUpload" />
            </template>

            <!-- 版式 Tab：**一个输入框**，只属于当前类型；生图前拼在共用属性（插入最前）之后、绘画提示词之前 -->
            <template v-if="activeTab === 'layout'">
              <div class="rounded-lg border border-border-subtle bg-surface p-4">
                <div class="mb-2 flex items-center justify-between gap-2">
                  <span class="text-[11px] text-text-secondary">{{ typeLabel }}版式</span>
                  <div class="flex shrink-0 items-center gap-2">
                    <span class="text-[11px] text-text-muted">留空 = {{ typeLabel }}不拼接版式</span>
                    <!-- 恢复入口（2026-10-26）：版式清空后无法再拿回推荐文本（'' 不是空值、不会预填），
                         误改或被「同步到」覆盖（旧版连版式一起拷）时只能手写 —— 给一颗一键还原。 -->
                    <button
                      class="rounded border border-border-subtle px-1.5 py-0.5 text-[11px] text-text-secondary transition-colors hover:border-cyan-500/40 hover:text-cyan-400"
                      :title="`把输入框替换成「${typeLabel}」的推荐版式（只改草稿，点保存才生效）`"
                      @click="fillRecommendedLayout"
                    >恢复推荐版式</button>
                  </div>
                </div>
                <textarea
                  v-model="draft.layoutPrompt"
                  rows="10"
                  class="custom-scrollbar w-full resize-y rounded-md border border-border-subtle bg-input-bg px-2.5 py-2 text-xs leading-relaxed text-text-primary outline-none focus:border-cyan-500/50"
                  :placeholder="`${typeLabel}设定图的版式声明（拼在共用属性之后、绘画提示词之前）`"
                />
                <p class="mt-2 text-[11px] leading-5 text-text-muted">
                  版式只在生图那一刻拼接，不写进绘画提示词，所以改这里**不用重跑提示词**。
                  场景的「机位图」提示词条也不会拼这段（3×3 九宫格规则写在它自己那条正文里）。
                </p>
              </div>
            </template>

            <div class="h-px bg-elevated" />

            <div class="rounded-lg border border-cyan-500/10 bg-cyan-500/5 p-3">
              <div class="flex items-start gap-2">
                <svg class="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                <p class="text-xs leading-relaxed text-text-secondary">
                  这里只配置「{{ typeLabel }}」这一类：模型、比例、共用属性与版式都只跟着人物 / 场景 / 道具各自的那一套走，
                  保存后仍存在当前项目，只供资产生图使用，与分镜「绘图配置」互不影响。
                  发送提示词 = {{ typeLabel }}插入最前的属性 + 参考描述 + {{ typeLabel }}版式 + 绘画提示词 + {{ typeLabel }}插入最后的属性，
                  每一段都带【】标签（图号行除外）；参考图序号按属性顺序与上传顺序计算。
                </p>
              </div>
            </div>
          </div>

          <!-- 页脚：保存范围说明 + 「同步到」（把这一类的整份配置深拷贝给别的类型，取消则整体不生效） -->
          <footer class="relative flex shrink-0 flex-wrap items-center justify-end gap-3 border-t border-border-subtle px-6 py-4">
            <div class="mr-auto flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-text-muted">
              <span>只保存「{{ typeLabel }}」这一类，其它两类保持不变</span>
              <span class="h-3 w-px bg-border-subtle" />
              <!-- 同步范围写全：模型四项 + 共用属性（含图）；版式跟类型强绑定，绝不跨类型复制 -->
              <span title="同步内容：生图模型 / 图片比例 / 分辨率 / 图片质量 / 共用属性（含共用属性里的参考图）。版式与并发不复制。">同步到</span>
              <button
                v-for="field in syncTargets"
                :key="field.type"
                class="rounded-md border px-1.5 py-0.5 transition-colors"
                :class="pendingSync.includes(field.type)
                  ? 'border-cyan-500/50 bg-cyan-500/10 text-cyan-300'
                  : 'border-border-subtle text-text-secondary hover:border-cyan-500/40 hover:text-cyan-400'"
                :title="`把「${typeLabel}」的绘画模型与共用属性复制给「${field.label}」，保存后生效（版式各自保留，不会互相覆盖）`"
                @click="syncTo(field.type)"
              >{{ field.label }}{{ pendingSync.includes(field.type) ? ' ✓' : '' }}</button>
              <span class="text-text-muted/60">（绘画模型 + 共用属性，版式不复制）</span>
            </div>
            <button class="rounded-lg px-4 py-2 text-sm text-text-secondary transition-colors hover:bg-elevated hover:text-text-primary" @click="handleClose">取消</button>
            <button
              class="rounded-lg bg-accent-gradient px-5 py-2 text-sm font-medium text-white shadow-lg shadow-cyan-500/20 transition-opacity hover:opacity-90"
              @click="handleSave"
            >保存配置</button>
          </footer>
        </div>
      </div>
    </Transition>

    <!-- 块参考图预览 -->
    <ImagePreviewModal v-model="showImagePreview" :images="previewImages" :image-index="previewImageIndex" alt="共用属性参考图" />
  </Teleport>
</template>

<script setup lang="ts">
/**
 * 资产生图配置抽屉：只服务资产生图，与分镜「绘图配置」数据不互通。
 *
 * **2026-10-25 起按资产类型分开**（`AssetGenConfig.byType`）：人物 / 场景 / 道具各一套
 * 模型、比例、分辨率、质量、共用属性、版式，互不影响。
 *
 * 抽屉本身**不选类型**：配置哪一类由外部传入的 `type` 决定（工作台按当前选中的资产打开，
 * 标题就是「人物生图配置 / 场景生图配置 / 道具生图配置」），内部仍是老的三段结构：
 *
 * - 绘画模型：生图模型 / 图片比例 / 分辨率 / 图片质量（选项取所选模型自身支持的范围，不写死）；
 * - 共用属性：左右分栏（插入最前 / 插入最后），编辑的是 `byType[type].sharedBlocks`；
 * - 版式：**只有一个输入框**（`byType[type].layoutPrompt`，标题为「人物版式 / 场景版式 / 道具版式」），
 *   生图前拼在共用属性之后、绘画提示词之前；
 * - 底部「同步到 场景 / 道具」：把当前类型的**绘画模型 + 共用属性**深拷贝给目标类型（之后各改各的，不共享引用）；
 *   🔴 **版式不同步**：三类版式是互斥的物理约束，跨类型复制会被拼进对方最终提示词（从道具同步到人物 =「不出现人物」）。
 *
 * 保存只写回 `byType[type]`（`withTypeGenConfig`），其它两类的配置与提示词弹窗记住的
 * `promptModelId / promptTemplateId` 原样保留 —— 绝不能用「三份草稿一起提交」，否则
 * 打开人物配置点保存会把场景、道具的配置覆盖成打开时的快照。
 *
 * 绘画提示词用的 LLM 与模板不在这里填 —— 那是「批量生成提示词」弹窗的事。
 * 共用属性随「保存配置」一次性写回（不再边改边写），避免取消时已经落库。
 */
import { computed, reactive, ref, watch } from 'vue'
import type { AssetGenConfig, AssetTypeGenConfig, LongProjectAssetType, ModelConfig, PromptTemplate, SharedPromptBlock } from '@comic/types'
import { comicDb } from '@/api/comic'
import { processImage, type ImageStorageMode } from '@comic/services/uploadService'
import { useToast } from '@comic/composables/useToast'
import ImagePreviewModal from '@comic/components/ImagePreviewModal.vue'
import BlockCard from '@comic/components/SharedPromptBlockCard.vue'
import { RECOMMENDED_LAYOUT_SPECS } from '@comic/services/assetLayoutSpecs'
import { ASSET_GEN_TYPE_FIELDS, cloneTypeGenConfig, emptyTypeGenConfig, resolveTypeGenConfig, syncTypeGenConfig, withTypeGenConfig } from '@comic/services/assetTypeGenConfig'
import { computeBlockImageNumbers, createEmptyBlock, getBlocksByPosition, getSharedRefImages, reindexBlockSortOrders } from '@comic/utils/sharedBlocks'

interface Props {
  modelValue: boolean
  imageModels: ModelConfig[]
  /** 已保存的资产生图配置（可能还是旧的扁平结构，打开时按类型解析出来）。 */
  config?: AssetGenConfig
  /** 正在配置哪一类资产的生图配置（由工作台按当前选中资产的类型传入）。 */
  type?: LongProjectAssetType
}

const props = defineProps<Props>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'save', config: AssetGenConfig): void
}>()

const toast = useToast()

/** 当前配置的类型（缺省按人物，抽屉不会因此改到别的类型 —— 保存只写这一类）。 */
const currentType = computed<LongProjectAssetType>(() => props.type ?? 'character')
const typeLabel = computed(() => ASSET_GEN_TYPE_FIELDS.find((field) => field.type === currentType.value)?.label ?? '资产')
/** 可以同步过去的类型（排除当前这一类）。 */
const syncTargets = computed(() => ASSET_GEN_TYPE_FIELDS.filter((field) => field.type !== currentType.value))

/**
 * 单份草稿：真正可写，打开抽屉时按 `byType[type]`（或旧扁平字段）初始化，点「保存配置」才写回。
 *
 * ⚠️ 必须是 `reactive` 对象、模板直接 `v-model="draft.xxx"`：
 * 换成 `computed({ get })` 返回对象后，模板对 setupState 会 unref，赋值只落到 getter 返回的临时对象，
 * setter 永不触发 → 编辑静默丢失（这个抽屉栽过一次）。
 */
const draft = reactive<AssetTypeGenConfig>(emptyTypeGenConfig())

/** 待同步的目标类型：保存时一起深拷贝过去（不在点同步时立刻落库，取消仍然整体不生效）。 */
const pendingSync = ref<LongProjectAssetType[]>([])

const activeTab = ref<'model' | 'blocks' | 'layout'>('model')
const tabs = computed(() => [
  { key: 'model' as const, label: '绘画模型' },
  { key: 'blocks' as const, label: '共用属性' },
  { key: 'layout' as const, label: `${typeLabel.value}版式` },
])

/**
 * 打开抽屉：把已保存的**当前类型**配置铺进草稿。
 *
 * 版式：`layoutPrompt` 为 `undefined`（从没配过）时预填推荐文本作底稿，用户可见可改；
 * 已经是空串（用户主动清空过）就保持空 —— 否则「清空」会被悄悄填回来。
 */
watch(() => props.modelValue, (visible) => {
  if (!visible) return
  activeTab.value = 'model'
  pendingSync.value = []
  const resolved = cloneTypeGenConfig(resolveTypeGenConfig(props.config, currentType.value))
  resolved.layoutPrompt = resolved.layoutPrompt ?? RECOMMENDED_LAYOUT_SPECS[currentType.value]
  resolved.sharedBlocks = JSON.parse(JSON.stringify(resolved.sharedBlocks ?? []))
  Object.assign(draft, emptyTypeGenConfig(), resolved)
  void loadStyleTemplates()
})

/**
 * 把输入框替换成**当前类型的推荐版式**（`RECOMMENDED_LAYOUT_SPECS[type]`）。
 *
 * 为什么需要这个入口：版式一旦被清空（`''`）就再也回不到推荐文本 —— 打开抽屉的预填只在
 * `undefined`（从没配过）时生效，`''` 是「用户主动清空」必须原样保留；而旧版「同步到」
 * 会把源类型的版式拷过来（人物版式里可能写着「不出现人物」），手改无从下手。
 *
 * 只改草稿，点「保存配置」才落库；不保存关掉抽屉 = 没动过。
 */
function fillRecommendedLayout() {
  draft.layoutPrompt = RECOMMENDED_LAYOUT_SPECS[currentType.value]
  toast.success(`已填入「${typeLabel.value}」推荐版式，保存后生效`)
}

/** 模型支持范围：逗号分隔字符串拆成选项，与分镜绘图配置同一口径。 */
function splitOptions(raw?: string): string[] {
  if (!raw) return []
  return raw.split(/[,，]/).map((item) => item.trim()).filter(Boolean)
}

const selectedImageModel = computed(() => props.imageModels.find((model) => model.id === draft.imageModelId))
const availableAspectRatios = computed(() => splitOptions(selectedImageModel.value?.aspectRatios))
const availableResolutions = computed(() => splitOptions(selectedImageModel.value?.resolutions))
const availableQualities = computed(() => splitOptions(selectedImageModel.value?.qualities))

/** 换模型后，当前比例 / 分辨率 / 质量若不在新模型支持范围内就清空（回落「默认」）。 */
function onImageModelChange() {
  if (!availableAspectRatios.value.includes(draft.aspectRatio)) draft.aspectRatio = ''
  if (!availableResolutions.value.includes(draft.resolution)) draft.resolution = ''
  if (!availableQualities.value.includes(draft.quality ?? '')) draft.quality = ''
}

/**
 * 快捷手段：把当前类型的**绘画模型 + 共用属性**深拷贝给目标类型（共用属性块也拷成独立对象）。
 * 版式不跟着走（见 `syncTypeGenConfig` 的红线），目标类型保留自己的「人物版式 / 场景版式 / 道具版式」。
 * 只记在 `pendingSync` 里，点「保存配置」时一起写 —— 取消不留痕。
 */
function syncTo(target: LongProjectAssetType) {
  const label = ASSET_GEN_TYPE_FIELDS.find((field) => field.type === target)?.label ?? target
  if (pendingSync.value.includes(target)) {
    pendingSync.value = pendingSync.value.filter((item) => item !== target)
    toast.success(`已取消同步到「${label}」`)
    return
  }
  pendingSync.value = [...pendingSync.value, target]
  toast.success(`已把「${typeLabel.value}」的绘画模型与共用属性同步到「${label}」（版式不复制），保存后生效`)
}

/** 保存：只写回当前类型（其它两类与提示词选择原样保留），待同步的一并深拷贝。 */
function handleSave() {
  let next = withTypeGenConfig(props.config, currentType.value, draft)
  if (pendingSync.value.length) next = syncTypeGenConfig(next, currentType.value, pendingSync.value)
  emit('save', JSON.parse(JSON.stringify(next)) as AssetGenConfig)
  emit('update:modelValue', false)
}


function handleClose() {
  emit('update:modelValue', false)
}

// ========== 共用属性块编辑（每个类型各一份，随「保存配置」一起提交） ==========
const styleTemplates = ref<PromptTemplate[]>([])
const fileInputRef = ref<HTMLInputElement | null>(null)
const uploadingBlockId = ref<string | null>(null)
const pendingUploadBlockId = ref<string | null>(null)
const showImagePreview = ref(false)
const previewImages = ref<string[]>([])
const previewImageIndex = ref(0)

const activeBlocks = computed(() => draft.sharedBlocks ?? [])
const frontBlocks = computed(() => getBlocksByPosition(activeBlocks.value, 'front'))
const backBlocks = computed(() => getBlocksByPosition(activeBlocks.value, 'back'))
const imageNumberMap = computed(() => computeBlockImageNumbers(activeBlocks.value))
/** 当前类型「插入最前」组里已启用的共用参考图张数（`getSharedRefImages` 返回数组，这里必须取 length）。 */
const sharedImageCount = computed(() => getSharedRefImages(activeBlocks.value).length)

/** 写回共用属性（只动当前类型的草稿）。 */
function setBlocks(list: SharedPromptBlock[]) {
  draft.sharedBlocks = reindexBlockSortOrders(list)
}

const loadStyleTemplates = async () => {
  const all = await comicDb.getAllPromptTemplates()
  styleTemplates.value = all.filter((template) => template.type === 'style')
}

/** 风格模板切换：填充 description（与分镜绘图配置同语义）。 */
const handleStyleTemplateChange = (blockId: string, templateId: string) => {
  const tmpl = styleTemplates.value.find((template) => template.id === templateId)
  updateBlock(blockId, { styleTemplateId: templateId, description: tmpl?.content || '' })
}

const updateBlock = (id: string, patch: Partial<SharedPromptBlock>) => {
  const list = [...activeBlocks.value]
  const idx = list.findIndex((block) => block.id === id)
  if (idx < 0) return

  const prev = list[idx]
  let next: SharedPromptBlock = { ...prev, ...patch }

  // 切换插入位置时重新编号
  if (patch.insertPosition && patch.insertPosition !== prev.insertPosition) {
    const targetPos = patch.insertPosition
    const maxOrder = list
      .filter((block) => (targetPos === 'front' ? block.insertPosition === 'front' : block.insertPosition !== 'front'))
      .reduce((max, block) => Math.max(max, block.sortOrder), -1)
    next = { ...next, sortOrder: maxOrder + 1 }
  }

  list[idx] = next
  setBlocks(list)
}

const removeBlock = (id: string) => {
  setBlocks(activeBlocks.value.filter((block) => block.id !== id))
}

/** 同组内上下移动。 */
const moveBlock = (id: string, dir: 'up' | 'down') => {
  const list = [...activeBlocks.value]
  const block = list.find((item) => item.id === id)
  if (!block) return

  const group = list.filter((item) => item.insertPosition === block.insertPosition).sort((a, b) => a.sortOrder - b.sortOrder)
  const groupIndex = group.findIndex((item) => item.id === id)
  const swapIndex = dir === 'up' ? groupIndex - 1 : groupIndex + 1
  if (swapIndex < 0 || swapIndex >= group.length) return

  const current = group[groupIndex]
  const target = group[swapIndex]
  const order = current.sortOrder
  current.sortOrder = target.sortOrder
  target.sortOrder = order

  setBlocks(list)
}

const addBlock = (position: 'front' | 'back') => {
  const list = [...activeBlocks.value]
  const groupCount = list.filter((block) => (position === 'front' ? block.insertPosition === 'front' : block.insertPosition !== 'front')).length
  list.push(createEmptyBlock({
    name: `自定义属性${list.length + 1}`,
    insertPosition: position,
    sortOrder: groupCount,
    contentSource: 'manual',
  }))
  setBlocks(list)
}

const triggerUpload = (blockId: string) => {
  if (uploadingBlockId.value) return
  pendingUploadBlockId.value = blockId
  fileInputRef.value?.click()
}

const handleFileUpload = async (e: Event) => {
  const input = e.target as HTMLInputElement
  const files = input.files
  const blockId = pendingUploadBlockId.value
  pendingUploadBlockId.value = null
  if (!files || files.length === 0 || !blockId) return

  const block = activeBlocks.value.find((item) => item.id === blockId)
  if (!block) {
    input.value = ''
    return
  }
  // 插入最后的属性不参与取图（与分镜口径一致：后置图会与图号错位）
  if (block.insertPosition !== 'front') {
    toast.warning('「插入最后」的属性不支持参考图')
    input.value = ''
    return
  }

  uploadingBlockId.value = blockId
  const mode: ImageStorageMode = block.storageMode || 'local'
  const images = [...(block.referenceImages || [])]

  const results = await Promise.all(Array.from(files).map(async (file) => {
    const result = await processImage(file, mode)
    return result.success && result.url ? { ok: true as const, url: result.url } : { ok: false as const, url: '' }
  }))

  let successCount = 0
  let failCount = 0
  for (const result of results) {
    if (result.ok) {
      images.push(result.url)
      successCount += 1
    } else {
      failCount += 1
    }
  }

  if (successCount > 0) updateBlock(blockId, { referenceImages: images, enableRefImages: true })

  uploadingBlockId.value = null
  input.value = ''

  if (successCount > 0) toast.success(`已添加 ${successCount} 张参考图，保存配置后生效`)
  if (failCount > 0) toast.error(`${failCount} 张图片处理失败，请重试`)
}

const removeBlockImage = (blockId: string, idx: number) => {
  const block = activeBlocks.value.find((item) => item.id === blockId)
  if (!block) return
  const images = [...(block.referenceImages || [])]
  images.splice(idx, 1)
  updateBlock(blockId, { referenceImages: images })
}

const previewBlockImage = (blockId: string, idx: number) => {
  const block = activeBlocks.value.find((item) => item.id === blockId)
  if (!block?.referenceImages?.length) return
  previewImages.value = [...block.referenceImages]
  previewImageIndex.value = idx
  showImagePreview.value = true
}
</script>

<style scoped>
.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.25s ease;
}
.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}
.slide-right-enter-active,
.slide-right-leave-active {
  transition: transform 0.35s cubic-bezier(0.25, 0.46, 0.45, 0.94);
}
.slide-right-enter-from,
.slide-right-leave-to {
  transform: translateX(100%);
}
</style>
