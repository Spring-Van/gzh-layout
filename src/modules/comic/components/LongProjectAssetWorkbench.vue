<template>
  <div class="flex h-full flex-col overflow-hidden">
    <!-- 主体：左列表 + 右详情 -->
    <div class="flex min-h-0 flex-1">
      <aside class="flex w-56 shrink-0 flex-col border-r border-border-subtle">
        <!--
          类型 tab（人物 / 场景 / 道具）钉在左侧顶部：列表只显示当前类型，不再把三段竖着堆在同一列里。
          🔴 tab 条必须在滚动区**外面** —— 跟着列表滚走就失去「切换」的意义。
          计数用该类型的**真实总数**（不受「缺图」筛选影响），否则勾上筛选后数字变 0 会让人以为没有资产。
        -->
        <div class="shrink-0 space-y-1 px-2 pb-1 pt-2">
          <div class="flex items-center gap-0.5 rounded-md bg-app-bg p-0.5">
            <button
              v-for="group in visibleGroups"
              :key="group.type"
              class="flex h-6 min-w-0 flex-1 items-center justify-center gap-1 rounded px-1 text-[11px] transition-colors"
              :class="activeType === group.type ? 'bg-cyan-500/15 text-cyan-300' : 'text-text-muted hover:bg-surface hover:text-text-secondary'"
              :title="group.busy ? `只看${group.label}（${group.total} 个资产 / ${group.variantTotal} 个视觉状态）· 有资产正在生成` : `只看${group.label}（${group.total} 个资产 / ${group.variantTotal} 个视觉状态）`"
              @click="selectType(group.type)"
            >
              <component :is="group.icon" :size="11" class="shrink-0" />
              <span class="truncate">{{ group.label }}</span>
              <!-- 该类有资产在生成时把数字染青（不换图标：tab 只有 70px 宽，加转圈会挤掉类型名） -->
              <span class="shrink-0 text-[10px]" :class="group.busy ? 'text-cyan-400' : 'opacity-70'">{{ group.total }}</span>
            </button>
          </div>
          <!--
            进度行（2026-10-26 重规划）：原来的「资产 · 22/22」是**全章跨类型**的可见数/总数，
            未勾筛选时两个数恒等、且与当前 tab 的条数对不上 —— 等于一句废话。
            现在只报**当前类型**的进度，而且走**视觉状态口径**（生图的真实单位，一个资产可能好几个状态）；
            tab 上的数字仍是**资产**数（它数的是「列表会有几行」），两层各自标注、互不冒充。
            「缺图 N」也是状态数：勾上筛选后列表条数会小于 N（一个资产可能缺 2 个状态），
            差异由每行尾部的「有图/总」摊开解释。
          -->
          <div class="flex items-center justify-between gap-1 px-1">
            <p class="min-w-0 truncate text-[11px]" :class="progressClass" :title="progressTitle">{{ progressText }}</p>
            <label
              class="flex shrink-0 cursor-pointer items-center gap-1 rounded px-1 text-[11px] transition-colors"
              :class="filterMissing ? 'bg-cyan-500/15 text-cyan-300' : 'text-text-secondary hover:text-text-primary'"
              :title="`只看还有视觉状态缺图的资产（本类共 ${activeGroup.variantMissing} 个状态缺图）`"
            >
              <input v-model="filterMissing" type="checkbox" class="h-3 w-3 accent-cyan-400" />
              <span>缺图</span>
              <span v-if="activeGroup.variantMissing" class="tabular-nums">{{ activeGroup.variantMissing }}</span>
            </label>
          </div>
        </div>
        <div class="custom-scrollbar min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        <button
          v-if="orphanCount"
          class="mx-1 mb-1.5 flex w-[calc(100%-0.5rem)] items-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-700 transition-colors hover:bg-amber-500/20 dark:text-amber-300"
          title="项目范围内没有任何章节引用（也没有分镜绑定）的视觉状态与章节资产，多为反复提取累积下来的死数据；点击查看并清理"
          @click="emit('clear-orphans')"
        >
          <Eraser :size="12" class="shrink-0" />
          <span class="min-w-0 flex-1 truncate">清理孤儿数据</span>
          <span class="shrink-0 font-medium">{{ orphanCount }}</span>
        </button>
        <button
          v-for="item in activeGroup.items"
          :key="item.asset.id"
          class="mb-0.5 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors"
          :class="selectedAssetId === item.asset.id ? 'bg-cyan-500/10 text-cyan-400' : 'text-text-secondary hover:bg-app-bg'"
          @click="selectedAssetId = item.asset.id"
        >
          <!--
            状态点：橙 = 该资产有状态缺成品图，绿 = 全部齐图。
            **正在生成时换成转圈**（用户要求）：生图是异步的，切到别的资产继续看时，
            原来那一行还得能看出「谁在跑」→ 判定必须读工作台级的 busy 集合，不能只看当前卡片。
            点与转圈都套在 12×12 定宽盒子里：标记切换时资产名不左右跳。
          -->
          <span class="flex h-3 w-3 shrink-0 items-center justify-center">
            <LoaderCircle
              v-if="busyAssetIds.has(item.asset.id)"
              :size="11"
              class="animate-spin text-cyan-400"
              :title="busyAssetTitle(item.asset)"
            />
            <span v-else class="h-1.5 w-1.5 rounded-full" :class="item.missing ? 'bg-amber-400' : 'bg-emerald-400'" :title="item.missing ? `${item.missingCount} 个视觉状态缺成品图` : '所有视觉状态都已出图'" />
          </span>
          <span class="min-w-0 flex-1 truncate">{{ item.asset.name }}</span>
          <!--
            行尾「有图状态 / 总状态」：原来只显示状态数（裸一个数字、没有标签），
            看不出这条资产到底还差几张图。逐行相加 = 上面进度行的分子分母。
          -->
          <span
            v-if="item.variantCount"
            class="shrink-0 text-[11px] tabular-nums"
            :class="item.missing ? 'text-amber-500 dark:text-amber-400' : 'text-text-muted'"
            :title="`${item.variantCount} 个视觉状态，${item.doneCount} 个已出图${item.missingCount ? `，${item.missingCount} 个缺图` : ''}`"
          >{{ item.doneCount }}/{{ item.variantCount }}</span>
        </button>
        <p v-if="!activeGroup.items.length" class="px-2 py-4 text-xs text-text-muted">{{ !activeGroup.total ? `暂无${activeGroup.label}资产` : `本类资产都已出图` }}</p>
        </div>
      </aside>

      <div v-if="selectedItem" class="flex min-w-0 flex-1 flex-col overflow-hidden">
        <!--
          资产头：类型图标 + 名称 + **视觉状态 tab 跟在同一行**（不再独占一行 —— 省掉一整条横带）。
          🔴 行高**固定** `h-10`、tab 高度压在 `h-6`：有没有 tab 这一条都一样高，
          不能因为多出一排 tab 就把中栏顶下去（用户实报「有 tab 比没 tab 高一些」）。
          名称定宽不参与挤压，多出来的宽度全给 tab 并横向滚动；只有一个状态时没有 tab，改显状态数。
        -->
        <div class="flex h-10 shrink-0 items-center gap-2 overflow-hidden border-b border-border-subtle px-4">
          <component :is="typeIcon(selectedItem.asset.type)" :size="16" class="shrink-0 text-text-muted" />
          <h3 class="min-w-0 max-w-[15rem] shrink-0 truncate text-sm font-medium text-text-primary">{{ selectedItem.asset.name }}</h3>

          <template v-if="selectedItem.asset.variants.length > 1">
            <span class="h-4 w-px shrink-0 bg-border-subtle" />
            <!-- 状态点 = 是否已有生成图；切换只换下面这张卡片，状态本身不作为独立一行 -->
            <div class="custom-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
              <button
                v-for="variant in selectedItem.asset.variants"
                :key="variant.id"
                class="flex h-6 shrink-0 items-center gap-1 rounded-md px-2 text-[11px] leading-none transition-colors"
                :class="selectedVariant?.id === variant.id ? 'bg-cyan-500/15 text-cyan-300' : 'text-text-muted hover:bg-app-bg hover:text-text-secondary'"
                @click="selectedVariantId = variant.id"
              >
                <LoaderCircle v-if="promptBusyIds.has(variant.id) || genBusyIds.has(variant.id)" :size="10" class="shrink-0 animate-spin text-cyan-400" />
                <span
                  v-else
                  class="h-1 w-1 shrink-0 rounded-full"
                  :class="(variant.generatedImageIds ?? []).length ? 'bg-emerald-400' : 'bg-amber-400'"
                  :title="(variant.generatedImageIds ?? []).length ? '已有生成图' : '缺生成图'"
                />
                <span class="max-w-40 truncate">{{ variant.name }}</span>
              </button>
            </div>
          </template>
          <span v-else class="shrink-0 text-xs text-text-muted">{{ selectedItem.asset.variants.length }} 个视觉状态</span>

          <!--
            右侧工具（用户指定的位置：资产头这一行的最右）：
            「生图配置」按**当前资产类型**打开配置（三类各一套模型 / 比例 / 共用属性 / 版式）。
            ⚠️ 「机位图」入口**不在这里** —— 2026-10-25 起它是卡片里的一条提示词
            （场景有成品图后，在输入框上方的按钮组最左点「机位图」选一张参考图），不再新建视觉状态。
          -->
          <div class="ml-auto flex shrink-0 items-center gap-1.5">
            <button
              class="secondary-button h-7 gap-1 px-2 text-[11px]"
              :title="`${typeLabelOf(selectedItem.asset.type)}生图配置：只改这一类的模型 / 比例 / 共用属性 / 版式`"
              @click="configDrawerVisible = true"
            >
              <Settings2 :size="12" class="shrink-0" />
              {{ typeLabelOf(selectedItem.asset.type) }}生图配置
            </button>
          </div>
        </div>

        <!-- 当前视觉状态卡片（单卡片展示，随 tab 切换） -->
        <div class="custom-scrollbar min-h-0 flex-1 overflow-y-auto p-4">
          <!-- key 绑视觉状态 id：切 tab 时重建卡片，避免上一个状态的提示词草稿/编辑弹窗状态渗到下一个状态 -->
          <AssetVariantCard
            v-if="selectedVariant"
            :key="selectedVariant.id"
            :variant="selectedVariant"
            :asset-type="selectedItem.asset.type"
            :usage="usage?.variants.get(selectedVariant.id)"
            :shared-image-count="sharedRefImageCount"
            :prompt-busy="promptBusyIds.has(selectedVariant.id)"
            :gen-busy="genBusyIds.has(selectedVariant.id)"
            :can-delete-images="selectedCanDeleteImages"
            :linked-chapter-name="selectedLinkedChapterName"
            :detach-visible="selectedDetachVisible"
            @update:prompt="(value) => updatePrompt(selectedItem!.asset, selectedVariant!, value)"
            @update:slots="(slots, activeId) => updateGenSlots(selectedItem!.asset, selectedVariant!, slots, activeId)"
            @rewrite-prompt="(v) => openRewriteModal(selectedItem!.asset, v)"
            @view-prompt="(v) => openPromptModal(selectedItem!.asset, v)"
            @generate="(v) => generateImage(selectedItem!.asset, v)"
            @add-asset-image="(payload) => addAssetImage(selectedItem!.asset, payload)"
            @remove-asset-image="(payload) => requestDeleteAssetImage(selectedItem!.asset, payload)"
            @link-chapter="(v) => emit('link-chapter', { asset: selectedItem!.asset, variant: v })"
            @detach-chapter="(v) => emit('detach-chapter', { asset: selectedItem!.asset, variant: v })"
            @remove-image="(payload) => removeImage(selectedItem!.asset, payload)"
            @add-image="(payload) => addImage(selectedItem!.asset, payload)"
            @clear-camera-base="(v) => clearCameraBaseImage(selectedItem!.asset, v)"
            @pick-images="(v) => openAssetPicker(selectedItem!.asset, v)"
            @preview="(payload) => openPreview(payload)"
          />
          <!--
            空壳资产兜底：只有字段、没有视觉状态（提取时模型漏写 `### 视觉状态：` 块）。
            生图的单位是状态，这里没状态就整块空白 —— 必须给出原因与去处，不能让用户对着白屏猜。
          -->
          <div v-else class="flex h-full flex-col items-center justify-center px-6 text-center">
            <Boxes :size="26" class="mb-3 text-text-muted" />
            <p class="text-sm text-text-secondary">这条资产还没有视觉状态</p>
            <p class="mt-1.5 max-w-xs text-xs leading-5 text-text-muted">生图、资产提示词与分镜绑定都以视觉状态为单位。到「信息」页重新确认一次提取即可补上（确认时会自动补一个「全章默认」状态）。</p>
          </div>
        </div>
      </div>
      <div v-else class="flex min-w-0 flex-1 flex-col items-center justify-center text-center">
        <Boxes :size="26" class="mb-3 text-text-muted" />
        <p class="text-sm text-text-secondary">{{ workAssets.length ? '选择左侧资产查看视觉状态' : '本章暂无资产' }}</p>
        <p v-if="!workAssets.length" class="mt-1.5 max-w-xs text-xs leading-5 text-text-muted">资产按章节归属：请先在「信息」页完成本章资产提取并确认，本章的视觉状态才会出现在这里。</p>
      </div>
    </div>

    <!-- 批量提示词弹窗（配置 + 提示词区 + 进度条都在同一弹窗内；始终全部重新生成） -->
    <AssetPromptGenerateModal
      ref="promptModalRef"
      v-model="promptModalVisible"
      :llm-models="llmModels"
      :templates="assetPromptTemplates"
      :default-model-id="assetGenConfig?.promptModelId"
      :default-template-id="assetGenConfig?.promptTemplateId"
      :target-count="totalVariantCount"
      allow-send-mode
      :busy="promptBatchBusy"
      :build-prompt="buildPromptPreview"
      :build-items="buildPromptItems"
      :save-results="savePromptResults"
      @confirm="runBatchPrompts"
      @retry="retryFailedPrompts"
      @import-request="promptImportVisible = true"
    />

    <!-- 单条提示词确认弹窗 -->
    <AssetPromptGenerateModal
      v-model="rewriteModalVisible"
      :llm-models="llmModels"
      :templates="assetPromptTemplates"
      :default-model-id="assetGenConfig?.promptModelId"
      :default-template-id="assetGenConfig?.promptTemplateId"
      :target-count="1"
      :busy="rewriteBusy"
      :build-prompt="buildRewritePreview"
      @confirm="runRewritePrompt"
    />

    <!-- 外部 AI 代跑结果导入（一次性发送）：与内置模型同一解析器、同一核对/填充流程 -->
    <ManualResultImportDialog
      :visible="promptImportVisible"
      title="导入外部 AI 生成的绘画提示词"
      placeholder="粘贴外部 AI 按清单生成的结果，格式为逐条「## 资产名｜状态名」标题 + 提示词正文…"
      z-index-class="z-[140]"
      :busy="promptImporting"
      :parse="parsePromptImportPreview"
      @confirm="confirmPromptImport"
      @close="promptImportVisible = false"
    />

    <!-- 生图配置抽屉：只配置「当前选中资产所属类型」那一套（模型 / 共用属性 / 版式），
         存在 assetGenConfig.byType[type] 里，与分镜绘图配置不互通 -->
    <AssetImageGenDrawer
      v-model="configDrawerVisible"
      :image-models="imageModels"
      :config="assetGenConfig"
      :type="selectedItem?.asset.type"
      @save="saveGenConfig"
    />

    <!-- 最终生图提示词查看弹窗：与 generateImage 发送内容完全同源。
         挂到 #app：#app-shell 与 ComicLayout 都是 overflow:hidden，Teleport 到 body 的 fixed 弹层
         会被裁在视口外，点击后看不见。不用 Transition：目标组件没有 fade 过渡样式时，
         进入态会停在 opacity:0。 -->
    <Teleport to="#app">
      <div
        v-if="finalPromptModalVisible"
        class="fixed inset-0 z-[150] flex items-center justify-center bg-black/70 p-6"
        @click.self="finalPromptModalVisible = false"
      >
          <div class="flex max-h-[82vh] w-[min(760px,92vw)] flex-col overflow-hidden rounded-xl border border-border-subtle bg-surface shadow-2xl">
            <div class="flex shrink-0 items-center justify-between border-b border-border-subtle px-5 py-3.5">
              <h2 class="text-sm font-semibold text-text-primary">最终生图提示词 · {{ finalPromptModalTarget?.asset.name }} · {{ finalPromptModalTarget?.variant.name }}</h2>
              <button
                class="flex h-7 w-7 items-center justify-center rounded-lg text-text-muted transition-colors hover:bg-elevated hover:text-text-primary"
                @click="finalPromptModalVisible = false"
              ><X :size="15" /></button>
            </div>
            <pre class="custom-scrollbar min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words p-4 text-xs leading-relaxed text-text-primary">{{ finalPromptModalText }}</pre>
            <div class="flex shrink-0 items-center justify-between gap-3 border-t border-border-subtle px-5 py-3">
              <p class="text-[10px] text-text-muted">共 {{ finalPromptModalText.length.toLocaleString() }} 字符 · 与「生成图片」发送内容一致</p>
              <div class="flex items-center gap-2">
                <button
                  class="flex items-center gap-1.5 rounded-lg border border-border-subtle px-3 py-1.5 text-[11px] text-text-secondary transition-colors hover:border-border-default hover:text-text-primary"
                  @click="copyPromptModalText"
                >
                  <Check v-if="finalPromptModalCopied" :size="12" class="text-emerald-400" />
                  <Copy v-else :size="12" />
                  {{ finalPromptModalCopied ? '已复制' : '复制' }}
                </button>
                <button
                  class="rounded-lg bg-cyan-500 px-4 py-1.5 text-[11px] font-medium text-white transition-opacity hover:opacity-90"
                  @click="finalPromptModalVisible = false"
                >关闭</button>
              </div>
            </div>
          </div>
      </div>
    </Teleport>

    <!-- 大图预览：纯查看（removable=false）—— 删除入口只在卡片图块上，且仅原章节可用 -->
    <AssetImagePreviewModal
      v-model="previewVisible"
      :images="previewImages"
      :image-index="previewIndex"
      :alt="previewAlt"
      :removable="false"
    />

    <!-- 资产图选择弹窗：从资产库勾选图片追加为参考图，并在同一处写「参考描述」 -->
    <!-- 图源只有各状态的 AI 生成图（上传的参考图不进列表）；描述与图一次提交、一处写库 -->
    <AssetImagePickerModal
      v-model="pickerVisible"
      :assets="pickerAssets"
      :current-images="pickerTarget?.variant.referenceImageIds ?? []"
      :number-base="pickerBaseImageCount"
      :asset-type="pickerTarget?.asset.type"
      :scope-hint="pickerTarget?.asset.scope === 'project' ? 'project' : 'chapter'"
      :reference-note="pickerTarget?.variant.referenceNote ?? ''"
      append
      @confirm="appendAssetImages"
    />

    <!-- 删除成品图确认（z-[210] 压过大图预览 z-[200]，预览内删除时可见）。
         被其他章节引用时，正文会列出受影响的章节并说明会同步消失。 -->
    <ConfirmDialog
      v-model="deleteConfirmVisible"
      :title="deleteConfirmTitle"
      :content="deleteConfirmContent"
      confirm-text="确认删除"
      z-index-class="z-[210]"
      @confirm="confirmDeleteImage"
    />
  </div>
</template>

<script setup lang="ts">
/**
 * 长篇章节资产生图工作台：批量/单条提示词生成 + 批量/单张参考图生图 + 本地上传 + 资产库选图。
 * 数据（assets / assetGenConfig，含资产生图自己的共用属性）由父组件传入并回写持久化；本组件只编排交互。
 * 资产生图的共用属性存在 `assetGenConfig.byType[type].sharedBlocks`（**按类型各一份**），
 * 与分镜绘图配置的 imageGenConfig.sharedBlocks 不是同一份。
 * 右侧视觉状态多状态时以 tab 切换展示，单卡片不再上下滚动。
 */
import { computed, nextTick, reactive, ref, toRaw, watch } from 'vue'
import { Boxes, Check, Copy, Eraser, LoaderCircle, MapPin, Package, Settings2, UserRound, X } from 'lucide-vue-next'
import AssetVariantCard from './AssetVariantCard.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import AssetPromptGenerateModal, { type AssetPromptRetryPayload, type AssetPromptRunItem, type AssetPromptRunResult } from './AssetPromptGenerateModal.vue'
import ManualResultImportDialog from './common/ManualResultImportDialog.vue'
import AssetImageGenDrawer from './AssetImageGenDrawer.vue'
import AssetImagePreviewModal from './AssetImagePreviewModal.vue'
import AssetImagePickerModal from './AssetImagePickerModal.vue'
import { useToast } from '@comic/composables/useToast'
import { notifyGenWarning } from '@/shared/ui/genWarningNotice'
import { imageGenerationService } from '@comic/services/imageGenerationService'
import { buildSharedBlockSection, storyboardVariantImages } from '@comic/services/panelPromptService'
import { getSharedRefImages } from '@comic/utils/sharedBlocks'
import { buildRefNoteSection } from '@comic/services/assetRefManifest'
import { ASSET_DESCRIPTION_TITLES, ASSET_LAYOUT_TITLES } from '@comic/services/assetSectionTitles'
import { buildOverwriteActiveSlotPatch, resolveActiveGenSlot, slotAttachShared } from '@comic/utils/genPromptSlots'
import { resolveBatchConcurrency } from '@comic/utils/batchGenConcurrency'
import { buildAssetPromptPrompt, buildSingleAssetPrompt, buildStyleContext, buildTargetList, generateAssetPrompts, rewriteAssetPrompt, type AssetPromptTarget } from '@comic/services/assetPromptService'
import { AssetPromptParseError, describeParseFailure, parseAssetPromptResponse, type AssetPromptParseDiagnostics } from '@comic/services/assetPromptParser'
import type { AssetUsageIndex } from '@comic/services/assetUsageService'
import { resolveLayoutPrompt } from '@comic/services/assetLayoutSpecs'
import { ASSET_GEN_TYPE_FIELDS, resolveTypeGenConfig } from '@comic/services/assetTypeGenConfig'
import { cameraSheetRefImages, isCameraSheetSlot, isCameraSheetVariant, renderCameraSheetPrompt } from '@comic/services/cameraSheetSpec'
import type { AssetGenConfig, AssetTypeGenConfig, GenPromptSlot, LongProjectAsset, LongProjectAssetType, LongProjectAssetVariant, LongProjectChapterAsset, ModelConfig, PromptTemplate } from '@comic/types'

interface Props {
  /** 本章涉及的资产（已按章节引用过滤出相关 variants） */
  assets: LongProjectAsset[]
  /** 项目全部资产（资产图选择弹窗数据源；缺省退回本章工作资产） */
  allAssets?: LongProjectAsset[]
  llmModels: ModelConfig[]
  imageModels: ModelConfig[]
  templates: PromptTemplate[]
  assetGenConfig?: AssetGenConfig
  /** 批量生图并发数（项目级绘图配置，与分镜生图共用；缺省 15） */
  batchConcurrency?: number
  paintingStyle?: string
  /** 接力定位目标（从分镜页跳转时携带，选中具体资产/视觉状态）。 */
  focusTarget?: { assetId: string; variantId?: string } | null
  /** 项目范围孤儿数据条数（没有任何章节引用的视觉状态 + 章节资产），> 0 时左列表顶部显示清理入口。 */
  orphanCount?: number
  /** 资产引用索引（章节引用 + 分镜绑定 + 图片级在用情况），用于显示「被谁引用」。 */
  usage?: AssetUsageIndex
  /** 本章 id：判断「本章是不是该资产的原章节」（决定能否删图，以及本章是否手工引用了某状态）。 */
  chapterId?: string
  /** 项目全部章节引用（判断本章是不是引用方 → 「引用自 X」角标与「移出本章」）。 */
  chapterAssets?: LongProjectChapterAsset[]
  /** 章节 id → 名称（角标与删除影响提示里用可读名）。 */
  chapterNames?: Record<string, string>
  /**
   * 批量回写视觉状态（由容器提供，一次 mutate 写库）。
   * 「填充到资产」可能一次回填十几条，逐条 emit 会逐条全量写盘 —— 必须攒成一批提交。
   * 返回 Promise 让弹窗能 await 写库完成后再显示「已填充」（避免假保存提示）。
   */
  applyVariantPatches?: (payloads: Array<{ assetId: string; variantId: string; patch: Partial<LongProjectAssetVariant> }>) => Promise<void>
}

const props = defineProps<Props>()

const emit = defineEmits<{
  (e: 'update:asset', payload: { assetId: string; variantId: string; patch: Partial<LongProjectAssetVariant> }): void
  (e: 'update:gen-config', config: AssetGenConfig): void
  (e: 'prompt-completed'): void
  /** 清理孤儿数据：由容器执行（需要项目级资产与章节引用，工作台只有本章视图）。 */
  (e: 'clear-orphans'): void
  /** 引用其他章节已生成的图：弹窗与写库由容器负责（它才有全项目章节与引用表）。 */
  (e: 'link-chapter', payload: { asset: LongProjectAsset; variant: LongProjectAssetVariant }): void
  /** 移出本章：只删本章引用条目，不动原章节的图。 */
  (e: 'detach-chapter', payload: { asset: LongProjectAsset; variant: LongProjectAssetVariant }): void
}>()

const toast = useToast()

// ========== 视图状态 ==========
const selectedAssetId = ref<string | null>(props.assets[0]?.id ?? null)
/** 当前选中的视觉状态 id（null = 回退第一个）。 */
const selectedVariantId = ref<string | null>(null)
const filterMissing = ref(false)
const promptModalVisible = ref(false)
const configDrawerVisible = ref(false)
const previewVisible = ref(false)
const previewImages = ref<string[]>([])
const previewIndex = ref(0)
const previewAlt = ref('')
/** 资产图选择弹窗：目标视觉状态（追加参考图）。 */
const pickerVisible = ref(false)
const pickerTarget = ref<{ asset: LongProjectAsset; variant: LongProjectAssetVariant } | null>(null)
const promptBusyIds = reactive(new Set<string>())
const genBusyIds = reactive(new Set<string>())
const promptBatchBusy = ref(false)
const batchBusy = ref(false)
const batchDone = ref(0)
const batchTotal = ref(0)
/** 批量生图取消标记（并行语义：不再取新任务，已在跑的那几张允许跑完）。 */
let batchGenCancelled = false

// ========== 派生数据 ==========

/** 资产类型分组的标签与图标（数组顺序即左列表分组顺序，与审核页左列 / 图片页一致）。 */
const ASSET_TYPE_META: Array<{ type: LongProjectAsset['type']; label: string; icon: typeof Boxes }> = [
  { type: 'character', label: '人物', icon: UserRound },
  { type: 'scene', label: '场景', icon: MapPin },
  { type: 'prop', label: '道具', icon: Package },
]

/**
 * 工作资产：逐条算出「几个视觉状态已有成品图」，缺图标记由状态缺口汇总而来。
 *
 * 🔴 **两个层级必须分开**：列表一行是一个**资产**，但生图的单位是**视觉状态**
 * （一个资产可以有好几个状态，每个状态各出一张图）。进度条走状态口径，
 * 行尾标「有图状态 / 总状态」—— 逐行加起来正好等于上面那行的分子分母。
 *
 * 取图口径用 `storyboardVariantImages`（**排除机位图九宫格产出**）而不是 `effectiveVariantRefImages`：
 * 九宫格是资料图、分镜不会取它，算成「已出图」会让左列表显示绿点、分镜那边照样报「缺参考图」。
 */
const workAssets = computed(() => props.assets.map((asset) => {
  const variants = asset.variants ?? []
  const doneCount = variants.filter((variant) => storyboardVariantImages(variant).length > 0).length
  return {
    asset,
    /** 视觉状态总数（= 这条资产最多要出几张图）。 */
    variantCount: variants.length,
    /** 已有可用成品图的状态数。 */
    doneCount,
    /** 还缺图的状态数。 */
    missingCount: variants.length - doneCount,
    /** 至少有一个状态缺图 —— 「缺图」筛选与橙绿点都用它。 */
    missing: variants.length > doneCount,
  }
}))
const visibleAssets = computed(() => filterMissing.value ? workAssets.value.filter((item) => item.missing) : workAssets.value)

/**
 * 正在跑的资产 id（该资产下任一视觉状态在生图或在生成提示词）。
 *
 * 只有这两个集合是工作台级的（`genBusyIds` / `promptBusyIds`），卡片卸载也不会清 ——
 * 所以「切到别的资产后还能看见谁在生成」只能靠这里算，不能放在卡片内部。
 * 批量生图同样是逐条写这两个集合，因此批次跑到哪一条、左列表就转到哪一条。
 */
const busyAssetIds = computed(() => {
  const ids = new Set<string>()
  for (const { asset } of workAssets.value) {
    if (asset.variants.some((variant) => genBusyIds.has(variant.id) || promptBusyIds.has(variant.id))) ids.add(asset.id)
  }
  return ids
})

/** 左列表转圈的提示语：生图与生成提示词分开口径，同一状态两者都在跑时优先报生图。 */
function busyAssetTitle(asset: LongProjectAsset): string {
  const genCount = asset.variants.filter((variant) => genBusyIds.has(variant.id)).length
  const promptCount = asset.variants.filter((variant) => promptBusyIds.has(variant.id)).length
  const parts: string[] = []
  if (genCount) parts.push(genCount > 1 ? `正在生成图片（${genCount} 个视觉状态）` : '正在生成图片')
  if (promptCount) parts.push(promptCount > 1 ? `正在生成提示词（${promptCount} 个视觉状态）` : '正在生成提示词')
  return parts.length ? parts.join('，') : '正在处理'
}

/**
 * 左列表按类型分组（人物 → 场景 → 道具）。
 * `total` = 该类型的**资产**条数（**不受「缺图」筛选影响**，tab 上的数字要稳定）——
 * tab 数的是「列表会有几行」，所以只能是资产口径；
 * `variantTotal / variantDone / variantMissing` = 该类**视觉状态**总数 / 已出图 / 缺图，进度行用这一套；
 * `items` = 按筛选后的条目 —— 与 `total` 分开，勾上「缺图」时 tab 数字不会跟着变 0；
 * `busy` = 该类有资产正在生成（tab 上把数字染成青色）—— 生成中的资产可能不在当前 tab，
 * 不提示的话切到别的类型就完全看不见「还在跑」。
 */
const visibleGroups = computed(() => ASSET_TYPE_META.map((meta) => {
  const all = workAssets.value.filter((item) => item.asset.type === meta.type)
  return {
    ...meta,
    total: all.length,
    variantTotal: all.reduce((sum, item) => sum + item.variantCount, 0),
    variantDone: all.reduce((sum, item) => sum + item.doneCount, 0),
    variantMissing: all.reduce((sum, item) => sum + item.missingCount, 0),
    items: filterMissing.value ? all.filter((item) => item.missing) : all,
    busy: all.some((item) => busyAssetIds.value.has(item.asset.id)),
  }
}))

/** 左列表当前类型 tab：只显示这一类的资产（不再竖着堆三段）。 */
const activeType = ref<LongProjectAsset['type']>(props.assets[0]?.type ?? 'character')
const activeGroup = computed(() => visibleGroups.value.find((group) => group.type === activeType.value) ?? visibleGroups.value[0])

/**
 * 进度行：**视觉状态口径**（不是资产数）。
 *
 * 一个资产可以有好几个视觉状态、每个状态各出一张图，所以「还要生几张」只能数状态。
 * 全齐时换成一句「已全部生成」，比盯着 `8 / 8` 更快读懂；空类给「暂无视觉状态」。
 */
const progressText = computed(() => {
  const group = activeGroup.value
  if (!group.variantTotal) return '暂无视觉状态'
  if (!group.variantMissing) return '已全部生成'
  return `已生成 ${group.variantDone} / ${group.variantTotal}`
})
/** 只有「全部出图」才染绿；空类是灰字（绿色会被误读成「已完成」）。 */
const progressClass = computed(() => (
  activeGroup.value.variantTotal && !activeGroup.value.variantMissing ? 'text-emerald-500 dark:text-emerald-400' : 'text-text-muted'
))
/** tooltip 把「资产 / 状态」两层都摊开，并说明筛选后列表条数为什么和缺图数不同。 */
const progressTitle = computed(() => {
  const group = activeGroup.value
  const base = `${group.label}：${group.total} 个资产共 ${group.variantTotal} 个视觉状态，${group.variantDone} 个已出图，${group.variantMissing} 个缺图`
  if (!filterMissing.value) return base
  const shown = group.items.length
  return `${base}\n列表已按「缺图」筛选：显示 ${shown} 个资产（含缺图状态的那些）`
})

/** 切类型：列表换类的同时把选中项落到该类第一条，中栏不会停在一个已经看不见的资产上。 */
function selectType(type: LongProjectAsset['type']) {
  activeType.value = type
  const first = visibleGroups.value.find((group) => group.type === type)?.items[0]
  if (first) selectedAssetId.value = first.asset.id
}

/**
 * 机位图（2026-10-25）：**不再新建视觉状态**，而是场景视觉状态里的一条提示词
 * （`GenPromptSlot.label === '机位图'`），入口在卡片内、基准参考图也在卡片内选 ——
 * 工作台只负责拼接时把正文里的 `{基准图}` 渲染成实际图号，并把产出的图记进 `cameraSheetImageIds`。
 */
const selectedItem = computed(() => workAssets.value.find((item) => item.asset.id === selectedAssetId.value) ?? visibleAssets.value[0] ?? null)
/** 当前选中的视觉状态（id 失效或未选时回退第一个）。 */
const selectedVariant = computed(() => {
  const variants = selectedItem.value?.asset.variants ?? []
  return variants.find((variant) => variant.id === selectedVariantId.value) ?? variants[0] ?? null
})
// 切换资产（含筛选导致回退）时重置视觉状态选中
watch(() => selectedItem.value?.asset.id, () => { selectedVariantId.value = null })

/**
 * tab 与选中项互相对齐（两边都由「当前在看哪条资产」驱动，任一侧变化都要把另一侧拉过去）：
 * - 外部跳转（分镜页「缺参考图」等入口写入 selectedAssetId）→ tab 切到该资产所属类型；
 * - 章节切换 / 筛选后当前 tab 变空 → 落到第一个有内容的类型，不留一个空列表。
 */
watch(() => selectedItem.value?.asset.type, (type) => { if (type) activeType.value = type })
watch(() => props.assets, () => {
  if (visibleGroups.value.find((group) => group.type === activeType.value)?.total) return
  activeType.value = visibleGroups.value.find((group) => group.total)?.type ?? 'character'
}, { immediate: true })

/**
 * 该资产的**原章节**：最早出现它的章节（`sourceChapterIds[0]`）。
 * `scope: 'project'` 的公共资产没有单一归属，视为哪一章都能维护（可删）。
 */
function ownerChapterIdOf(asset: LongProjectAsset): string | undefined {
  if (asset.scope === 'project') return undefined
  return asset.sourceChapterIds[0]
}

/** 本章是不是这条资产的**原章节** —— 只有原章节能删图（引用方章节只读 + 可移出）。 */
const selectedCanDeleteImages = computed(() => {
  const asset = selectedItem.value?.asset
  if (!asset || !props.chapterId) return true
  const owner = ownerChapterIdOf(asset)
  return !owner || owner === props.chapterId
})

/** 本章是引用方时，显示「引用自 X」角标（图只在原章节增删）。 */
const selectedLinkedChapterName = computed(() => {
  const asset = selectedItem.value?.asset
  if (!asset || !props.chapterId || selectedCanDeleteImages.value) return ''
  const owner = ownerChapterIdOf(asset)
  if (!owner) return ''
  return props.chapterNames?.[owner] ?? owner
})

/** 本章引用了这条状态、且本章不是原章节 → 显示「移出本章」。 */
const selectedDetachVisible = computed(() => {
  const asset = selectedItem.value?.asset
  const variant = selectedVariant.value
  if (!asset || !variant || !props.chapterId || selectedCanDeleteImages.value) return false
  return (props.chapterAssets ?? []).some((entry) => entry.chapterId === props.chapterId
    && entry.assetId === asset.id
    && (!entry.variantId || entry.variantId === variant.id))
})

/** 本章的可读名（删除影响提示里排除「自己」用）。 */
const currentChapterName = computed(() => (props.chapterId ? props.chapterNames?.[props.chapterId] ?? '' : ''))
// 接力定位：从分镜页跳转携带的资产/视觉状态，挂载或变化时选中（nextTick 等上面的选中重置跑完再落 variant）
watch(() => props.focusTarget, async (target) => {
  if (!target || !props.assets.some((asset) => asset.id === target.assetId)) return
  selectedAssetId.value = target.assetId
  await nextTick()
  selectedVariantId.value = target.variantId ?? null
}, { immediate: true })
const assetPromptTemplates = computed(() => props.templates.filter((t) => t.type === 'asset-prompt').sort((a, b) => a.sortOrder - b.sortOrder))
/**
 * **按资产类型分开的生图配置**：人物 / 场景 / 道具各有一套模型、比例、分辨率、质量、共用属性、版式。
 * 老项目没有 `byType` 时由 `resolveTypeGenConfig` 回落到旧的扁平字段（升级后行为不变）。
 */
function typeGenConfig(type: LongProjectAssetType): AssetTypeGenConfig {
  return resolveTypeGenConfig(props.assetGenConfig, type)
}
/** 某类型的共用属性块（共用属性随类型分开）。 */
function sharedBlocksOf(type: LongProjectAssetType) {
  return typeGenConfig(type).sharedBlocks ?? []
}
/** 某类型的生图模型（三类可以选不同模型；没有配就是 undefined）。 */
function imageModelOf(type: LongProjectAssetType) {
  return props.imageModels.find((model) => model.id === typeGenConfig(type).imageModelId)
}
/** 类型的中文名（按钮 tooltip / 提示文案用）。 */
function typeLabelOf(type: LongProjectAssetType): string {
  return ASSET_GEN_TYPE_FIELDS.find((field) => field.type === type)?.label ?? '资产'
}
/** 风格上下文（写提示词时的画风约束）：按当前选中资产的类型取共用属性。 */
const styleContext = computed(() => buildStyleContext(sharedBlocksOf(selectedItem.value?.asset.type ?? 'character'), props.paintingStyle ?? ''))
/** 资产图选择弹窗数据源：项目全部资产。 */
const pickerAssets = computed(() => props.allAssets ?? props.assets)
/** 提示词生成目标：全部视觉状态（批量始终全部重新生成，覆盖已有提示词）。 */
const allPromptTargets = computed<AssetPromptTarget[]>(() => props.assets
  .map((asset) => ({
    asset,
    /**
     * 机位图条**不参与批量提示词**：它的九宫格规则就写在那条正文里，
     * 而 `asset-prompt` 模板只写空间字段 —— 重跑会把九宫格规则冲成一段普通空间描述。
     * 判定按「当前选中那条是不是机位图条」（批量只重写当前条）；
     * 历史遗留的「机位图**状态**」同样排除（老数据还在）。
     */
    variants: asset.variants.filter((variant) => !isCameraSheetSlot(activeGenSlot(variant)) && !isCameraSheetVariant(variant.name)),
  }))
  .filter((item) => item.variants.length))
const totalVariantCount = computed(() => allPromptTargets.value.reduce((count, item) => count + item.variants.length, 0))
/** 有可生成目标：本章存在任一视觉状态即可（含全部重写场景），不再因「都有提示词」而禁用。 */
const hasPromptTargets = computed(() => totalVariantCount.value > 0)
/** 生图目标：有提示词但还没有生成图的状态。 */
const genTargets = computed(() => props.assets.flatMap((asset) => asset.variants
  // 用「当前选中那条」的正文判断有没有可发的提示词，与 composeAssetPrompt 同源。
  .filter((v) => activeGenSlot(v).text?.trim() && !(v.generatedImageIds ?? []).length)
  .map((variant) => ({ asset, variant }))))
const hasGenTargets = computed(() => genTargets.value.length > 0)

// ========== 提示词 ==========
/**
 * 「目标生图模型」变量：三类配置各有自己的模型，而批量提示词可能一次跨三类。
 * 这里取**首个目标所属类型**的模型名（它只影响措辞取向，不参与最终拼接），
 * 逐条模式则按每条自己的类型取（见 buildPromptItems）。
 */
const promptTargetModelName = computed(() => {
  const first = allPromptTargets.value[0]
  return first ? imageModelOf(first.asset.type)?.name : undefined
})

/** 构建批量提示词生成用的最终 prompt（供弹窗预览，按所选发送方式取形态；只按模板内容拼）。 */
function buildPromptPreview(template: PromptTemplate, sendMode?: 'once' | 'per-item'): string {
  // 逐条发送：预览首个目标的单条拼装提示词（结果直接取全文回填，不解析）
  if (sendMode === 'per-item') {
    const first = allPromptTargets.value.flatMap(({ asset, variants }) => variants.map((variant) => ({ asset, variant })))[0]
    if (!first) return ''
    return buildSingleAssetPrompt({
      asset: toRaw(first.asset),
      variant: toRaw(first.variant),
      currentPrompt: first.variant.imagePrompt,
      styleContext: styleContext.value,
      targetImageModel: promptTargetModelName.value,
      templateContent: template.content,
    })
  }
  // 一次性发送：返回格式约定写在模板内容里（见模板的【返回格式】段）
  return buildAssetPromptPrompt({
    templateContent: template.content,
    targets: allPromptTargets.value.map(({ asset, variants }) => ({ asset: toRaw(asset), variants: variants.map(toRaw) })),
    styleContext: styleContext.value,
    targetImageModel: promptTargetModelName.value,
  })
}

// ========== 批量提示词：规划 → 执行（弹窗内进度） → 保存回填 ==========

type BatchPromptOptions = { modelId: string; templateId: string; prompt?: string; sendMode?: 'once' | 'per-item' }

/** 批量弹窗实例（用于把逐条执行进度回传到弹窗内的进度视图）。 */
const promptModalRef = ref<InstanceType<typeof AssetPromptGenerateModal> | null>(null)

/** 一次批量执行的上下文（模型 / 模板 / 目标快照），「重新生成」时复用，避免读到已被改动的默认配置。 */
type BatchRun = {
  model: ModelConfig
  template: PromptTemplate
  prompt?: string
  targets: AssetPromptTarget[]
}

/**
 * **按发送方式分别保存**上一次执行上下文。
 * 两种模式可以各跑一次；若只留一份，在 A 模式跑完、B 模式跑完后再切回 A 点「重新生成」，
 * 会错用 B 的目标与模型，把提示词发到错误的对象上。
 */
const batchRuns: Record<'once' | 'per-item', BatchRun | null> = { once: null, 'per-item': null }

const batchItemKey = (assetId: string, variantId: string) => `${assetId}:${variantId}`

/** 记录单条进度并回传弹窗（无弹窗实例时静默跳过）。 */
function reportItemProgress(variantId: string, status: 'running' | 'done' | 'failed', payload: { text?: string; error?: string; items?: AssetPromptRunResult[]; diagnostics?: AssetPromptParseDiagnostics } = {}) {
  promptModalRef.value?.applyProgress({ variantId, status, ...payload })
}

/**
 * 逐条模式的条目清单（含每条按模板拼装的初始文本）：供给弹窗展示与逐条修改。
 * 用户改过的文本会随 confirm 的 perItemPrompts 回传，执行时原样发送。
 */
function buildPromptItems(template: PromptTemplate): Array<AssetPromptRunItem & { prompt: string }> {
  return allPromptTargets.value.flatMap(({ asset, variants }) => variants.map((variant) => ({
    key: batchItemKey(asset.id, variant.id),
    assetId: asset.id,
    variantId: variant.id,
    assetName: asset.name,
    variantName: variant.name,
    prompt: buildSingleAssetPrompt({
      asset: toRaw(asset),
      variant: toRaw(variant),
      currentPrompt: variant.imagePrompt,
      styleContext: styleContext.value,
      targetImageModel: promptTargetModelName.value,
      templateContent: template.content,
    }),
  })))
}

/** 执行前取模板与模型（两者缺一即中止）。 */
function resolveBatchContext(options: BatchPromptOptions) {
  const model = props.llmModels.find((m) => m.id === options.modelId)
  const template = assetPromptTemplates.value.find((t) => t.id === options.templateId)
  return model && template ? { model, template } : null
}

/**
 * 逐条发送：每个视觉状态单独一次请求，失败不中断。
 * 请求文本优先取用户在弹窗内修改后的 perItemPrompts，缺省回落到按模板拼装。
 * 进度实时回传弹窗（含每条的最终文本），用户可在弹窗内逐条查看并修改。
 *
 * ⚠️ **不在这里落库**：结果只回传给弹窗，等用户核对后点「填充到资产」才统一写回，
 * 否则会在用户还没审核时就直接覆盖资产里已有的绘画提示词。
 */
async function runPerItemPrompts(
  context: { model: ModelConfig; template: PromptTemplate; targets: AssetPromptTarget[] },
  userPrompts: Map<string, string>,
  onlyVariantIds?: Set<string>,
) {
  let done = 0
  let failed = 0
  for (const { asset, variants } of context.targets) {
    for (const variant of variants) {
      if (onlyVariantIds && !onlyVariantIds.has(variant.id)) continue
      promptBusyIds.add(variant.id)
      reportItemProgress(variant.id, 'running')
      try {
        const prompt = userPrompts.get(variant.id) || buildSingleAssetPrompt({
          asset: toRaw(asset),
          variant: toRaw(variant),
          currentPrompt: variant.imagePrompt,
          styleContext: styleContext.value,
          targetImageModel: promptTargetModelName.value,
          templateContent: context.template.content,
        })
        const imagePrompt = await rewriteAssetPrompt({ model: context.model, asset: toRaw(asset), variant: toRaw(variant), prompt })
        reportItemProgress(variant.id, 'done', { text: imagePrompt })
        done += 1
      } catch (error) {
        const message = error instanceof Error ? error.message : '生成失败'
        reportItemProgress(variant.id, 'failed', { error: message })
        console.error(`[资产提示词] ${asset.name}·${variant.name} 逐条生成失败:`, error)
        failed += 1
      } finally {
        promptBusyIds.delete(variant.id)
      }
    }
  }
  return { done, failed }
}

/**
 * 生成提示词（弹窗内确认后执行，弹窗保持打开，进度显示在弹窗文本框下方）。
 * - 范围：始终全部视觉状态（覆盖已有提示词）；
 * - 发送方式：一次性（全部状态一份清单一次请求）/ 逐条（每个状态单独请求，失败不中断，文本取弹窗内已修改的每条）；
 * - **两种方式都不自动落库**：结果只回传到弹窗，等用户核对后点「填充到资产」才回填（见 savePromptResults）。
 */
async function runBatchPrompts(options: BatchPromptOptions & { perItemPrompts?: Array<{ variantId: string; prompt: string }> }) {
  const context = resolveBatchContext(options)
  if (!context) return
  const sendMode = options.sendMode === 'per-item' ? 'per-item' : 'once'
  const targets = allPromptTargets.value
  if (!targets.length) {
    toast.error('本章暂无视觉状态')
    batchRuns[sendMode] = null
    return
  }
  batchRuns[sendMode] = { model: context.model, template: context.template, prompt: options.prompt, targets }
  promptBatchBusy.value = true
  try {
    if (sendMode === 'per-item') {
      const userPrompts = new Map((options.perItemPrompts ?? []).map((item) => [item.variantId, item.prompt]))
      const { done, failed } = await runPerItemPrompts({ ...context, targets }, userPrompts)
      // 结果只留在弹窗内，等用户核对后点「填充到资产」才写回（避免直接覆盖已有提示词）
      emit('prompt-completed')
      saveGenConfigSelection(options)
      toast[failed ? 'warning' : 'success'](`逐条发送完成：成功 ${done}，失败 ${failed}，请核对后点「填充到资产」`)
    } else {
      // 一次性发送：全部状态一份清单，一次请求返回全部；完成后展开为逐条可编辑结果
      reportItemProgress('batch-once', 'running')
      const sendTargets = targets.map(({ asset, variants }) => ({ asset: toRaw(asset), variants: variants.map(toRaw) }))
      try {
        const result = await generateAssetPrompts({
          model: context.model,
          template: context.template,
          targets: sendTargets,
          styleContext: styleContext.value,
          targetImageModel: promptTargetModelName.value,
          prompt: options.prompt,
        })
        reportItemProgress('batch-once', 'done', {
          items: result.items.map((item) => ({
            assetId: item.assetId,
            variantId: item.variantId,
            assetName: item.assetName,
            variantName: item.variantName,
            imagePrompt: item.imagePrompt,
            // 非精确命中（模糊匹配 / 顺序兜底）在弹窗里标出来，提醒用户核对归属
            match: item.match,
          })),
        })
        // 结果只留在弹窗内，等用户核对后点「填充到资产」才写回
        emit('prompt-completed')
        saveGenConfigSelection(options)
        // 解析只命中部分状态时明确告警（弹窗进度区也会列出缺失项）
        const expected = targets.reduce((count, item) => count + item.variants.length, 0)
        if (result.items.length < expected) {
          toast.warning(`已生成 ${result.items.length} 条，有 ${expected - result.items.length} 个状态未返回（已在弹窗内标出，可重发或单条 AI 重写）`)
        } else {
          toast.success(`已生成 ${result.items.length} 条提示词，请核对后点「填充到资产」写回`)
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : '提示词生成失败'
        // 解析类失败带上诊断（停在那一层 / 期望条数 / 模型原始返回），供弹窗展示与人工核对
        reportItemProgress('batch-once', 'failed', {
          error: message,
          diagnostics: error instanceof AssetPromptParseError ? error.diagnostics : undefined,
        })
        toast.error(message)
      }
    }
  } finally {
    promptBusyIds.clear()
    promptBatchBusy.value = false
  }
}

/**
 * 重新生成：把弹窗输入框的**当前内容**重新发给大模型。
 * **发送内容一律取弹窗输入框的当前值**（用户改了提示词就按改后的发），不回落到首次发送时的原文。
 * - 逐条发送：按 `payload.scope` 决定「仅重跑失败/未完成项」还是「整批重跑」；
 * - 一次性发送：单次请求无法只补几条，按原范围整批重发。
 * 模式以弹窗回传的 `payload.sendMode` 为准，避免两种模式各跑过一次后错用另一种的上下文。
 */
async function retryFailedPrompts(payload?: AssetPromptRetryPayload) {
  if (promptBatchBusy.value) return
  const mode = payload?.sendMode ?? 'once'
  const run = batchRuns[mode]
  if (!run) { toast.error('未找到上次的执行配置，请重新配置模型与模板后生成'); return }
  const modalItems = promptModalRef.value?.items ?? []
  const failedVariants = modalItems.filter((item) => item.status === 'failed' || item.status === 'pending')
  // 逐条：scope === 'failed' 时只重跑失败/未完成项；'all'（或没传）则整批重跑
  const targetIds = mode === 'per-item' && payload?.scope !== 'all' && failedVariants.length
    ? new Set(failedVariants.map((item) => item.variantId))
    : undefined
  promptBatchBusy.value = true
  try {
    if (mode === 'per-item') {
      // 用弹窗回传的当前文本（含用户修改）；缺失时回落到弹窗内该条文本
      const userPrompts = new Map(
        (payload?.perItemPrompts ?? modalItems.map((item) => ({ variantId: item.variantId, prompt: item.text })))
          .map((item) => [item.variantId, item.prompt]),
      )
      const { done, failed } = await runPerItemPrompts(run, userPrompts, targetIds)
      toast[failed ? 'warning' : 'success'](`重新生成完成：成功 ${done}，失败 ${failed}`)
    } else {
      // 一次性发送：按原范围整批重跑，发送内容取输入框当前文本
      reportItemProgress('batch-once', 'running')
      try {
        const result = await generateAssetPrompts({
          model: run.model,
          template: run.template,
          targets: run.targets.map(({ asset, variants }) => ({ asset: toRaw(asset), variants: variants.map(toRaw) })),
          styleContext: styleContext.value,
          targetImageModel: promptTargetModelName.value,
          prompt: payload?.prompt ?? run.prompt,
        })
        reportItemProgress('batch-once', 'done', {
          items: result.items.map((item) => ({
            assetId: item.assetId,
            variantId: item.variantId,
            assetName: item.assetName,
            variantName: item.variantName,
            imagePrompt: item.imagePrompt,
            // 非精确命中（模糊匹配 / 顺序兜底）在弹窗里标出来，提醒用户核对归属
            match: item.match,
          })),
        })
        const expected = run.targets.reduce((count, item) => count + item.variants.length, 0)
        if (result.items.length < expected) {
          toast.warning(`已生成 ${result.items.length} 条，有 ${expected - result.items.length} 个状态未返回（已在弹窗内标出）`)
        } else {
          toast.success(`已生成 ${result.items.length} 条提示词，请核对后点「填充到资产」写回`)
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : '提示词生成失败'
        // 解析类失败带上诊断（停在那一层 / 期望条数 / 模型原始返回），供弹窗展示与人工核对
        reportItemProgress('batch-once', 'failed', {
          error: message,
          diagnostics: error instanceof AssetPromptParseError ? error.diagnostics : undefined,
        })
        toast.error(message)
      }
    }
  } finally {
    promptBatchBusy.value = false
  }
}

/**
 * 填充到资产：把弹窗内（可能被用户修改过的）生成结果**一次性**回填到视觉状态。
 * **只回填模型产出（含用户在结果视图里的修改）**，绝不拿模板拼装文本顶替；
 * 回填后**不关闭弹窗**（弹窗侧会切到「已填充」态），用户可以继续核对、重新生成或手动关闭。
 *
 * 性能：全部 patch 攒成一批交给容器，只走一次 read-modify-write。
 * 早前逐条 `emit('update:asset')` 的写法，10 条提示词 = 10 次「读整份项目 + 写整份项目」，
 * 长篇项目单次 ≈2.5s，用户看到的就是点一下「填充」后界面卡死几十秒。
 */
async function savePromptResults(results: AssetPromptRunResult[]): Promise<void> {
  const payloads = results
    .filter((result) => result.assetId && result.variantId && result.variantId !== 'batch-once')
    .map((result) => {
      // 覆盖「当前选中条」：该状态建过候选条时只写 imagePrompt 是假写入（界面与生图读的是候选条）
      const variant = props.assets.find((asset) => asset.id === result.assetId)?.variants.find((v) => v.id === result.variantId)
      return {
        assetId: result.assetId,
        variantId: result.variantId,
        patch: buildOverwriteActiveSlotPatch(variant, result.imagePrompt),
      }
    })
  if (!payloads.length) return
  try {
    if (props.applyVariantPatches) {
      await props.applyVariantPatches(payloads)
    } else {
      // 兜底：没接批量入口时退回逐条 emit（容器未升级时仍可用）
      for (const payload of payloads) emit('update:asset', payload)
    }
  } catch (error) {
    toast.error(`填充失败：${error instanceof Error ? error.message : String(error)}`)
    throw error
  }
  emit('prompt-completed')
  toast.success(`已填充 ${payloads.length} 条提示词到资产`)
}

/** 持久化本次使用的模型/模板为项目默认。 */
function saveGenConfigSelection(options: BatchPromptOptions) {
  emit('update:gen-config', { ...(props.assetGenConfig ?? {}), promptModelId: options.modelId, promptTemplateId: options.templateId })
}

// ========== 外部 AI 代跑（仅一次性发送）：复制提示词 → 外部生成 → 导入解析回填 ==========

const promptImportVisible = ref(false)
/** 导入解析进行中：解析 + 回填弹窗是同步重活，先点亮按钮再跑，避免「点了没反应」。 */
const promptImporting = ref(false)

/** 解析外部 AI 返回的逐条提示词：与内置批量共用同一目标清单与同一解析器。 */
function parseImportedAssetPrompts(content: string) {
  const { index, ordered } = buildTargetList(allPromptTargets.value)
  const { items, diagnostics } = parseAssetPromptResponse(content, { index, ordered })
  if (!items.length) throw new Error(describeParseFailure(diagnostics))
  return items
}

/** 导入解析预览（ManualResultImportDialog 的 parse 回调）。 */
function parsePromptImportPreview(content: string) {
  const items = parseImportedAssetPrompts(content)
  return {
    title: `解析到 ${items.length} 条提示词`,
    items: items.map((item) => `${item.assetName} · ${item.variantName}：${item.imagePrompt.slice(0, 40)}${item.imagePrompt.length > 40 ? '…' : ''}`),
  }
}

/**
 * 确认导入：解析结果按「一次性发送」回执写入弹窗（与内置模型返回同一口径），
 * 结果只留在弹窗内，等用户核对后点「填充到资产」才写回。
 * 同时补记执行上下文（模型/模板取项目默认配置），让导入后也能用「重新生成」走内置模型。
 */
async function confirmPromptImport(content: string) {
  if (promptImporting.value) return
  promptImporting.value = true
  // 解析与回填都是同步重活，先让「导入中…」渲染出来再跑
  await nextTick()
  try {
    const items = parseImportedAssetPrompts(content)
    // 解析成功即关闭导入弹窗（解析失败会抛错，弹窗保持打开让用户修改内容）
    promptImportVisible.value = false
    if (!batchRuns.once) {
      const model = props.llmModels.find((m) => m.id === props.assetGenConfig?.promptModelId) ?? props.llmModels[0]
      const template = assetPromptTemplates.value.find((t) => t.id === props.assetGenConfig?.promptTemplateId) ?? assetPromptTemplates.value[0]
      if (model && template) batchRuns.once = { model, template, targets: allPromptTargets.value }
    }
    reportItemProgress('batch-once', 'done', {
      items: items.map((item) => ({
        assetId: item.assetId,
        variantId: item.variantId,
        assetName: item.assetName,
        variantName: item.variantName,
        imagePrompt: item.imagePrompt,
        // 非精确命中（模糊匹配 / 顺序兜底）在弹窗里标出来，提醒用户核对归属
        match: item.match,
      })),
    })
    emit('prompt-completed')
    const expected = totalVariantCount.value
    if (items.length < expected) {
      toast.warning(`已导入 ${items.length} 条，有 ${expected - items.length} 个状态未返回（已在弹窗内标出，可修改后再次导入或单条 AI 重写）`)
    } else {
      toast.success(`已导入 ${items.length} 条提示词，请核对后点「填充到资产」写回`)
    }
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '提示词解析失败')
  } finally {
    promptImporting.value = false
  }
}

// ========== 单条提示词（确认弹窗） ==========
const rewriteModalVisible = ref(false)
const rewriteBusy = ref(false)
const rewriteTarget = ref<{ asset: LongProjectAsset; variant: LongProjectAssetVariant } | null>(null)

/** 打开单条生成/重写确认弹窗。 */
function openRewriteModal(asset: LongProjectAsset, variant: LongProjectAssetVariant) {
  rewriteTarget.value = { asset, variant }
  rewriteModalVisible.value = true
}

/** 构建单条生成/重写的最终 prompt（只按模板内容拼，运行时不追加任何协议段）。 */
function buildRewritePreview(template: PromptTemplate): string {
  const target = rewriteTarget.value
  if (!target) return ''
  return buildSingleAssetPrompt({
    asset: toRaw(target.asset),
    variant: toRaw(target.variant),
    currentPrompt: target.variant.imagePrompt,
    styleContext: styleContext.value,
    targetImageModel: promptTargetModelName.value,
    templateContent: template.content,
  })
}

/** 弹窗确认后执行单条生成/重写。 */
async function runRewritePrompt(options: { modelId: string; templateId?: string; prompt?: string }) {
  const target = rewriteTarget.value
  const model = props.llmModels.find((m) => m.id === options.modelId)
  if (!target || !model) return
  // 确认后立即关闭弹窗，生成进度由对应状态卡片「生成中…」体现
  rewriteModalVisible.value = false
  rewriteBusy.value = true
  promptBusyIds.add(target.variant.id)
  try {
    const prompt = await rewriteAssetPrompt({
      model,
      asset: toRaw(target.asset),
      variant: toRaw(target.variant),
      currentPrompt: target.variant.imagePrompt,
      styleContext: styleContext.value,
      prompt: options.prompt,
    })
    emit('update:asset', { assetId: target.asset.id, variantId: target.variant.id, patch: buildOverwriteActiveSlotPatch(target.variant, prompt) })
    emit('update:gen-config', { ...(props.assetGenConfig ?? {}), promptModelId: options.modelId, promptTemplateId: options.templateId })
    toast.success('提示词已生成')
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '提示词生成失败')
  } finally {
    promptBusyIds.delete(target.variant.id)
    rewriteBusy.value = false
    rewriteModalVisible.value = false
  }
}

/** 手动编辑提示词回填。 */
function updatePrompt(asset: LongProjectAsset, variant: LongProjectAssetVariant, value: string) {
  emit('update:asset', { assetId: asset.id, variantId: variant.id, patch: { imagePrompt: value } })
}

/** 候选提示词条整体写回（正文 / 开关 / 当前选中）。 */
function updateGenSlots(asset: LongProjectAsset, variant: LongProjectAssetVariant, slots: GenPromptSlot[], activeId: string) {
  emit('update:asset', {
    assetId: asset.id,
    variantId: variant.id,
    patch: { genPrompts: slots, activeGenPromptId: activeId },
  })
}

/**
 * 当前选中的候选提示词条 —— **选哪条就发哪条**。
 * 没建过条时由 `resolveActiveGenSlot` 返回一条「按默认开看待」的槽（正文取 `imagePrompt`）。
 */
function activeGenSlot(variant: LongProjectAssetVariant): GenPromptSlot {
  return resolveActiveGenSlot(variant)
}

// ========== 生图 ==========
/**
 * 最终发送的生图提示词 =
 *   共用属性（插入最前）→ 参考描述 → 本类型版式 → 绘画提示词 → 共用属性（插入最后）。
 * 拼接逻辑与分镜生图同源，但共用属性和版式都取资产自己的 `assetGenConfig`（与分镜不互通）；
 * 「查看提示词」弹窗与实际发送共用此函数。
 *
 * 🔴 **资产侧不拼【动态参考图】清单**（2026-10-24，用户实报）：那是**分镜绘图**的机制
 * （`panelRefManifest` / `composeFinalPrompt`），资产这边拼上会犯两个错：
 * ① 共用属性的图（图1~图5）在属性块里已经用 `图1、图2 = 绘画风格。` 声明过，再列一遍是纯重复噪音；
 * ② 会让人误以为资产侧和分镜侧共用同一套图号清单，改一边另一边跟着变。
 * 资产侧的图号说明只走两条路：共用属性自带的图号行 + 用户手写的「参考描述」（下面那段的 `【人物角色一致性】`）。
 *
 * 🔴 **每一段都带【】标签**（2026-10-24）：
 * `【属性名】`（共用属性标题）/`【人物角色一致性】`（参考描述）/`【人物版式】`/`【人物描述】`。
 * 因为这几段是完全不同性质的东西（全局风格约束 / 用户话术 / 版式声明 / 主体外貌），
 * 裸正文并排时模型分不出哪段在讲什么——最容易发生的是把版式说明当外貌写进画里、
 * 或把外貌细节当结构约束丢掉。标签由 `assetSectionTitles` 统一产出。
 * 注意**只有标题行套【】**：共用属性块里的图号行（`图1、图2 = 绘画风格。`）是一句归属陈述，不套。
 *
 * **整套配置按 `asset.type` 取**（`assetGenConfig.byType[type]`）：共用属性、版式、模型、比例各类型互不影响，
 * 所以「人物拼人物那一套、场景拼场景那一套」。版式空则不拼；
 * 场景的「机位图」状态由 `resolveLayoutPrompt` 直接跳过（那条的九宫格版式写在它自己的绘画提示词里）。
 *
 * **参考描述**（`variant.referenceNote`）：用户在选图弹窗里手写的「这几张图怎么用」，
 * 紧贴共用属性之后（用户指定的位置）。图号由弹窗「插入图号」按确认后的最终数组算好，
 * 所以它永远与实际发送的图片同序，也不需要另起清单。
 * ⚠️ **机位图条不拼这段**（2026-10-26）：机位图只发自己那张基准图，而这段描述里的图号
 * 是按「共用属性图 + 状态参考图」算的 —— 拼上去等于在描述一张不会发出去的图。
 *
 * **只拼当前选中那条**：关掉它的「拼接共用属性」就前后置都不拼（对应的图也从 `genRefImages` 里剔除），
 * 否则提示词会指向一批根本没发出去的图。版式是纯文字、不挂图，因此**不受该开关影响**；
 * 普通条的参考描述同理不受开关影响 —— 本状态自己的图照样发送，那段话就仍然成立。
 */
function composeAssetPrompt(variant: LongProjectAssetVariant, type: LongProjectAssetType): string {
  const slot = activeGenSlot(variant)
  const attachShared = slotAttachShared(slot)
  const sharedBlocks = sharedBlocksOf(type)
  const front = attachShared ? buildSharedBlockSection(sharedBlocks, 'front') : ''
  const back = attachShared ? buildSharedBlockSection(sharedBlocks, 'back') : ''
  // 机位图条跳过场景版式（九宫格规则在正文里）；历史遗留的「机位图状态」也照样豁免
  const slotIsCameraSheet = isCameraSheetSlot(slot)
  const cameraSheet = slotIsCameraSheet || isCameraSheetVariant(variant.name)
  // 参考描述（状态级手写）紧贴共用属性之后。⚠️ **机位图条不拼**：它只发自己那张基准图，
  // 而这段描述里的图号是按「共用属性图 + 状态参考图」算的 —— 拼上去就是在说有张根本没发的图。
  const refNote = slotIsCameraSheet ? '' : buildRefNoteSection(variant.referenceNote, type)
  const layout = sectionWithTitle(resolveLayoutPrompt(props.assetGenConfig, type, cameraSheet), ASSET_LAYOUT_TITLES[type])
  // 机位图条正文里的 `{基准图}` 在这一刻渲染成实际图号（与 `genRefImages` 同序）
  const body = cameraSheet ? renderCameraSheetPrompt(slot.text, cameraSheetRefNumber(variant, type, slot)) : slot.text
  const description = sectionWithTitle(body, ASSET_DESCRIPTION_TITLES[type])
  return [front, refNote, layout, description, back].map((part) => part.trim()).filter(Boolean).join('\n\n')
}

/**
 * 机位图条正文里的基准图图号 = 它在**本次实际发送数组**里的序号（1 起）。
 *
 * 与 `genRefImages` 同源，所以增删参考图、切换「拼接共用属性」后自动跟着变。
 * 返回 0 = 算不出（还没选 / 那张图已被从参考图里删掉）→ 正文降级成「指定的参考图」，
 * 比留一个指向别人的假图号安全。
 */
function cameraSheetRefNumber(variant: LongProjectAssetVariant, type: LongProjectAssetType, slot: GenPromptSlot): number {
  const base = slot.baseImageId
  if (!base) return 0
  const index = genRefImages(variant, type, slot).indexOf(base)
  return index < 0 ? 0 : index + 1
}

/** 给一段正文套标签；正文为空时不产生只有标签的空段。 */
function sectionWithTitle(body: string | undefined | null, title: string): string {
  const text = (body ?? '').trim()
  if (!text) return ''
  return `${title}\n${text}`
}

/** 单张生成：用户上传的参考图作为参数发给模型，结果按比例进入生成预览区。 */
async function generateImage(asset: LongProjectAsset, variant: LongProjectAssetVariant) {
  // 模型 / 比例 / 分辨率 / 质量都取**这个资产类型**的那一套
  const config = typeGenConfig(asset.type)
  const model = imageModelOf(asset.type)
  if (!model) { toast.error(`请先在「${typeLabelOf(asset.type)}生图配置」中选择生图模型`); configDrawerVisible.value = true; return }
  if (!activeGenSlot(variant).text?.trim()) { toast.error('请先生成或填写绘画提示词'); return }
  // 机位图条只发自己那张基准图：没选 → 正文里没有图号可指，画出来的九宫格空间是编的
  if (isCameraSheetSlot(activeGenSlot(variant)) && !activeGenSlot(variant).baseImageId) {
    toast.error('机位图缺少基准参考图，请点「机位图」重新选一张')
    return
  }
  genBusyIds.add(variant.id)
  try {
    const result = await imageGenerationService.generateWithModel(
      model,
      composeAssetPrompt(variant, asset.type),
      genRefImages(variant, asset.type),
      config.aspectRatio,
      config.resolution,
      config.quality ?? '',
      undefined,
      undefined,
      undefined,
      undefined,
      { source: 'comic-asset' },
    )
    if (result.success && result.imageUrl) {
      emit('update:asset', { assetId: asset.id, variantId: variant.id, patch: buildGenResultPatch(asset.id, variant.id, result.imageUrl) })
      // 兼容模式下参考图是链接直发网关，网关可能压根没认（静默忽略）→ 提醒用户核对成图
      notifyGenWarning(toast, result.warning)
    } else {
      toast.error(result.error || '生成失败')
    }
  } catch (error) {
    // 以前只有 finally：取图 / 参数校验抛错会变成静默的未处理拒绝，用户点了没有任何反应
    toast.error(error instanceof Error ? error.message : '生成失败')
  } finally {
    genBusyIds.delete(variant.id)
  }
}

/**
 * 批量生图：**并行**执行，结果进入各状态的生成预览区。
 *
 * 三类资产可以配不同的模型与比例 —— 所以**模型与参数在每张图自己那一轮里按 `asset.type` 现取**，
 * 不能像以前那样在循环外取一次（那会让场景/道具套用人物的模型）。
 *
 * 并发数来自项目级绘图配置（与分镜生图共用一份，缺省 15），且不超过待生成数量。
 * 为什么敢并发：每张图只读自己的 variant、写自己的 patch；落库走 `mutateLongProjectData`
 * 的串行队列（同轮排队还会合批成一次全量写），不同 variant 之间没有共享可变状态。
 */
async function runBatchGen() {
  if (batchBusy.value || !hasGenTargets.value) return
  // 开跑前先检查：所有待生图类型都必须配好模型，缺哪个直接点名（不要跑到一半才失败）
  const missingTypes = [...new Set(genTargets.value.map(({ asset }) => asset.type))]
    .filter((type) => !imageModelOf(type))
  if (missingTypes.length) {
    toast.error(`请先在「人物 / 场景 / 道具生图配置」中为 ${missingTypes.map(typeLabelOf).join(' / ')} 选择生图模型`)
    configDrawerVisible.value = true
    return
  }
  batchBusy.value = true
  batchDone.value = 0
  batchGenCancelled = false
  // 必须先快照：genTargets 依赖 generatedImageIds，出图中会实时缩水
  const queue = [...genTargets.value]
  batchTotal.value = queue.length
  const limit = resolveBatchConcurrency({ concurrency: props.batchConcurrency }, queue.length)
  let failed = 0
  let firstError = ''
  // 兼容模式的参考图提示在批量里每张都一样：只留第一条，结束弹一次（不然刷屏）
  let firstWarning = ''

  const runOne = async (target: { asset: LongProjectAsset; variant: LongProjectAssetVariant }) => {
    const { asset, variant } = target
    const slot = activeGenSlot(variant)
    // 机位图条没选基准图 → 直接算一次失败，别发一个没有空间基准的九宫格请求
    if (isCameraSheetSlot(slot) && !slot.baseImageId) {
      failed += 1
      batchDone.value += 1
      return
    }
    genBusyIds.add(variant.id)
    try {
      const config = typeGenConfig(asset.type)
      const model = imageModelOf(asset.type)!
      const result = await imageGenerationService.generateWithModel(
        model,
        composeAssetPrompt(variant, asset.type),
        genRefImages(variant, asset.type),
        config.aspectRatio,
        config.resolution,
        config.quality ?? '',
        undefined,
        undefined,
        undefined,
        undefined,
        { source: 'comic-asset' },
      )
      if (result.success && result.imageUrl) {
        // 结果补丁按**最新**的 variant 拼（并发期间快照可能已过期）
        emit('update:asset', { assetId: asset.id, variantId: variant.id, patch: buildGenResultPatch(asset.id, variant.id, result.imageUrl) })
        firstWarning ||= result.warning ?? ''
      } else {
        failed += 1
        firstError ||= result.error || '生成失败'
      }
    } catch (error) {
      // 抛错也计入失败数，并留住第一条原因（批量里逐条弹 toast 会刷屏）
      failed += 1
      firstError ||= error instanceof Error ? error.message : '生成失败'
    } finally {
      genBusyIds.delete(variant.id)
      batchDone.value += 1
    }
  }

  /** 固定数量的工人抢队列：谁先出图谁接下一个状态，不等最慢的那张。 */
  const worker = async () => {
    while (queue.length) {
      // 取消后不再取新任务；已在跑的那几张允许自然完成（中断只白花一次调用费）
      if (batchGenCancelled) return
      const target = queue.shift()
      if (!target) return
      await runOne(target)
    }
  }
  await Promise.all(Array.from({ length: limit }, () => worker()))

  batchBusy.value = false
  if (batchGenCancelled) {
    toast.info(`已取消批量生图（完成 ${batchDone.value}/${batchTotal.value}）`)
    return
  }
  // 风险提示排在结果 toast 之前：先说「图可能没用上参考图」，再说成功几张
  notifyGenWarning(toast, firstWarning)
  // 失败原因可能很长（图床错误带完整响应），截一段够定位就行，别把 toast 撑成两行
  const brief = firstError.length > 70 ? `${firstError.slice(0, 70)}…` : firstError
  const detail = failed && brief ? `（首个失败原因：${brief}）` : ''
  toast[failed ? 'error' : 'success'](`批量生图完成：成功 ${batchTotal.value - failed}，失败 ${failed}${detail}，请在各状态预览区查看`)
}

/** 取消批量生图：不再发新请求，已在跑的那几张允许自然完成。 */
function cancelBatchGen() {
  batchGenCancelled = true
}

/**
 * 当前最新的某个视觉状态。
 * 并发生图期间 `genTargets` 里的 variant 是**起始快照**，拼 `generatedImageIds` 必须重新取，
 * 否则后完成的图会用旧数组覆盖先完成的（丢图）。
 */
function latestVariantOf(assetId: string, variantId: string): LongProjectAssetVariant | undefined {
  const fromWork = props.assets.find((item) => item.id === assetId)?.variants.find((item) => item.id === variantId)
  if (fromWork) return fromWork
  return (props.allAssets ?? []).find((item) => item.id === assetId)?.variants.find((item) => item.id === variantId)
}

/**
 * 生图结果补丁：图**照样存进这个视觉状态**（用户要求，图墙里直接能看到九宫格），
 * 但机位图条产出的图再记一笔来源（`cameraSheetImageIds`），
 * 分镜取图（`resolvePanelRefImage`）据此排除 —— 九宫格绝不能当场景参考图塞进漫画格。
 */
function buildGenResultPatch(assetId: string, variantId: string, imageUrl: string): Partial<LongProjectAssetVariant> {
  const variant = latestVariantOf(assetId, variantId)
  const patch: Partial<LongProjectAssetVariant> = {
    generatedImageIds: [...(variant?.generatedImageIds ?? []), imageUrl],
  }
  // 机位图条产出的九宫格单独记一笔来源，分镜取图据此排除；取不到最新状态就不记
  if (variant && isCameraSheetSlot(activeGenSlot(variant))) {
    patch.cameraSheetImageIds = [...(variant.cameraSheetImageIds ?? []), imageUrl]
  }
  return patch
}

/**
 * 资产生图实际发送的参考图，顺序决定图号（与提示词里的「图N」一致）：
 * 1. 共用属性「插入最前」且启用参考图的图（按属性顺序、块内上传顺序）；
 * 2. 普通条：这个视觉状态自己上传的参考图接在后面；
 *    **机位图条**：只接它自己那一张基准图（`slot.baseImageId`）—— 状态参考图不发，
 *    否则九宫格会被一批正文没引用的图干扰（用户 2026-10-26 拍板）。
 * 「插入最后」的共用属性不参与取图。
 */
function genRefImages(variant: LongProjectAssetVariant, type: LongProjectAssetType, slot: GenPromptSlot = activeGenSlot(variant)): string[] {
  // 关掉「拼接共用属性」时共用属性图也不发，本状态的图直接从「图1」起（与卡片角标同一口径）。
  const shared = slotAttachShared(slot) ? getSharedRefImages(sharedBlocksOf(type)) : []
  if (isCameraSheetSlot(slot)) return cameraSheetRefImages(shared, slot)
  return [...shared, ...variant.referenceImageIds]
}

/** 共用属性参考图张数（按当前资产的类型）：本状态上传图的图号从这之后续编（图 N+1 起）。 */
const sharedRefImageCount = computed(() => {
  const type = selectedItem.value?.asset.type
  return type ? getSharedRefImages(sharedBlocksOf(type)).length : 0
})

/**
 * 选图弹窗的图号起点：与 `genRefImages` 同口径 —— 关掉「拼接共用属性」时共用属性图不发，
 * 本状态的图从「图1」起。弹窗靠它把选中图片的图号算给「插入图号」按钮。
 */
const pickerBaseImageCount = computed(() => {
  const target = pickerTarget.value
  if (!target) return 0
  if (!slotAttachShared(activeGenSlot(target.variant))) return 0
  return getSharedRefImages(sharedBlocksOf(target.asset.type)).length
})

/** 保存生图配置。 */
function saveGenConfig(config: AssetGenConfig) {
  emit('update:gen-config', config)
  toast.success('生图配置已保存')
}

// ========== 最终生图提示词查看弹窗 ==========
const finalPromptModalVisible = ref(false)
const finalPromptModalCopied = ref(false)
const finalPromptModalTarget = ref<{ asset: LongProjectAsset; variant: LongProjectAssetVariant } | null>(null)
const finalPromptModalText = computed(() => (finalPromptModalTarget.value ? composeAssetPrompt(finalPromptModalTarget.value.variant, finalPromptModalTarget.value.asset.type) : ''))

/** 查看某视觉状态拼接后的最终生图提示词（与 generateImage 发送内容同源）。 */
function openPromptModal(asset: LongProjectAsset, variant: LongProjectAssetVariant) {
  finalPromptModalTarget.value = { asset, variant }
  finalPromptModalCopied.value = false
  finalPromptModalVisible.value = true
}

async function copyPromptModalText() {
  const text = finalPromptModalText.value.trim()
  if (!text) { toast.warning('提示词为空，请先填写绘画提示词'); return }
  try {
    await navigator.clipboard.writeText(text)
    finalPromptModalCopied.value = true
    setTimeout(() => { finalPromptModalCopied.value = false }, 1600)
  } catch {
    toast.error('复制失败，请手动选择文本复制')
  }
}

// ========== 参考图与生成预览管理 ==========

/** 删除确认弹窗状态：成品图删除一律先确认（卡片右上角叉 / 大图预览内删除两个入口）。 */
const deleteConfirmVisible = ref(false)
const deleteTarget = ref<{ asset: LongProjectAsset; variant: LongProjectAssetVariant; image: string; source: 'generated' | 'uploaded' | 'reference' } | null>(null)
const deleteConfirmTitle = computed(() => (deleteTarget.value?.source === 'reference' ? '删除这张参考图' : '删除这张图'))

/**
 * 删除确认文案。**被别的章节引用时**列出来是哪些章节并说明会同步消失 ——
 * 图只有一份（引用方章节共用同一条状态记录），删掉后引用它的章节也会失去这张图，
 * 分镜里已选它的位置按「显示哪张就用哪张」的口径回落到该状态的第一张。
 */
const deleteConfirmContent = computed(() => {
  const target = deleteTarget.value
  if (!target) return ''
  const kind = target.source === 'generated' ? '生成图' : target.source === 'uploaded' ? '上传图' : '参考图'
  const base = `将删除「${target.asset.name} · ${target.variant.name}」的一张${kind}，删除后无法恢复。`
  if (target.source === 'reference') return `${base}是否确认？`
  const others = (props.usage?.variants.get(target.variant.id)?.chapterNames ?? [])
    .filter((name) => name !== currentChapterName.value)
  if (!others.length) return `${base}是否确认？`
  return `${base}该视觉状态被 ${others.join('、')} 引用，删除后这些章节也会同步失去这张图（分镜里已选它的位置会回落到该状态的第一张）。是否确认？`
})

/**
 * 当前资产区右上角叉：先确认再删除。
 * **图只能在原章节删** —— 引用方章节直接拦下并指路（图由原章节维护）。
 */
function requestDeleteAssetImage(asset: LongProjectAsset, payload: { variant: LongProjectAssetVariant; image: string }) {
  if (!selectedCanDeleteImages.value) {
    toast.warning(`这张图属于「${selectedLinkedChapterName.value || '原章节'}」的资产，请到原章节删除`)
    return
  }
  const source = assetImageSource(payload.variant, payload.image)
  if (!source) return
  deleteTarget.value = { asset, variant: payload.variant, image: payload.image, source }
  deleteConfirmVisible.value = true
}

/** 确认删除：真正执行落库。 */
function confirmDeleteImage() {
  const target = deleteTarget.value
  if (!target) return
  executeDelete(target)
  const previewIndexAt = previewImages.value.indexOf(target.image)
  if (previewIndexAt >= 0) shrinkPreviewAfterDelete(previewIndexAt)
  deleteTarget.value = null
}

/** 执行删除落库（update:asset 由父级走 read-modify-write 持久化）。 */
function executeDelete(target: { asset: LongProjectAsset; variant: LongProjectAssetVariant; image: string; source: 'generated' | 'uploaded' | 'reference' }) {
  if (target.source === 'reference') {
    removeImage(target.asset, { variant: target.variant, index: target.variant.referenceImageIds.indexOf(target.image) })
    return
  }
  removeAssetImage(target.asset, { variant: target.variant, image: target.image })
}

/** 预览数组同步收缩，避免显示已删除的图。 */
function shrinkPreviewAfterDelete(index: number) {
  previewImages.value = previewImages.value.filter((_, i) => i !== index)
  if (previewIndex.value >= previewImages.value.length) {
    previewIndex.value = Math.max(0, previewImages.value.length - 1)
  }
}

/** 当前资产区：上传成品图（进 `uploadedImageIds`，与生成图一样可被分镜取用）。 */
function addAssetImage(asset: LongProjectAsset, payload: { variant: LongProjectAssetVariant; url: string }) {
  const next = [...(payload.variant.uploadedImageIds ?? []), payload.url]
  emit('update:asset', { assetId: asset.id, variantId: payload.variant.id, patch: { uploadedImageIds: next } })
}

/** 这张成品图归哪个数组（生成图 / 自上传图）；都不是则 null。 */
function assetImageSource(variant: LongProjectAssetVariant, image: string): 'generated' | 'uploaded' | null {
  if ((variant.generatedImageIds ?? []).includes(image)) return 'generated'
  if ((variant.uploadedImageIds ?? []).includes(image)) return 'uploaded'
  return null
}

/** 按 URL 从对应数组里摘掉一张成品图。 */
function removeAssetImage(asset: LongProjectAsset, payload: { variant: LongProjectAssetVariant; image: string }) {
  const source = assetImageSource(payload.variant, payload.image)
  if (!source) return
  const patch: Partial<LongProjectAssetVariant> = source === 'generated'
    ? { generatedImageIds: (payload.variant.generatedImageIds ?? []).filter((url) => url !== payload.image) }
    : { uploadedImageIds: (payload.variant.uploadedImageIds ?? []).filter((url) => url !== payload.image) }
  // 这张图正好是某条「机位图」的基准参考图 → 一并清掉（用户 2026-10-26 明确要求）：
  // 原图没了就没有空间基准可指，正文降级成「指定的参考图」，生图前会提示重新选一张。
  const slots = withoutCameraBase(payload.variant, payload.image)
  if (slots) patch.genPrompts = slots
  emit('update:asset', { assetId: asset.id, variantId: payload.variant.id, patch })
}

/** 清掉「把这张图当基准参考图」的提示词条（`baseImageId`）；没有条用它时返回 null。 */
function withoutCameraBase(variant: LongProjectAssetVariant, image: string): GenPromptSlot[] | null {
  const slots = variant.genPrompts ?? []
  if (!slots.some((slot) => slot.baseImageId === image)) return null
  return slots.map((slot) => (slot.baseImageId === image ? { ...slot, baseImageId: undefined } : slot))
}

function removeImage(asset: LongProjectAsset, payload: { variant: LongProjectAssetVariant; index: number }) {
  const removed = payload.variant.referenceImageIds[payload.index]
  const next = payload.variant.referenceImageIds.filter((_, index) => index !== payload.index)
  const patch: Partial<LongProjectAssetVariant> = { referenceImageIds: next }
  // 历史数据里机位图的基准图曾并进参考图（现在不并了）：删掉它时要一并清 `baseImageId`，
  // 否则正文永远停在降级措辞、「机位图」按钮还显示已选。
  const slots = removed ? withoutCameraBase(payload.variant, removed) : null
  if (slots) patch.genPrompts = slots
  emit('update:asset', { assetId: asset.id, variantId: payload.variant.id, patch })
}

function addImage(asset: LongProjectAsset, payload: { variant: LongProjectAssetVariant; url: string }) {
  emit('update:asset', { assetId: asset.id, variantId: payload.variant.id, patch: { referenceImageIds: [...payload.variant.referenceImageIds, payload.url] } })
}

/**
 * 参考图整体替换已废弃（机位图的基准图不再并进参考图）。
 * 现在只保留「清掉某条的基准参考图」：用户在参考图区删掉那一张时走这里。
 */
function clearCameraBaseImage(asset: LongProjectAsset, variant: LongProjectAssetVariant) {
  const slots = variant.genPrompts ?? []
  if (!slots.some((slot) => isCameraSheetSlot(slot))) return
  emit('update:asset', {
    assetId: asset.id,
    variantId: variant.id,
    patch: { genPrompts: slots.map((slot) => (isCameraSheetSlot(slot) ? { ...slot, baseImageId: undefined } : slot)) },
  })
}

function openPreview(payload: { images: string[]; index: number }) {
  previewImages.value = [...payload.images]
  previewIndex.value = payload.index
  previewAlt.value = previewImageAlt()
  previewVisible.value = true
}

/** 通过图片反查所属视觉状态及其所在区域（当前资产区 / 参考图区）。 */
function findImageOwner(image: string): { asset: LongProjectAsset; variant: LongProjectAssetVariant; source: 'generated' | 'uploaded' | 'reference' } | null {
  for (const item of workAssets.value) {
    for (const variant of item.asset.variants) {
      const source = assetImageSource(variant, image)
      if (source) return { asset: item.asset, variant, source }
      if (variant.referenceImageIds.includes(image)) return { asset: item.asset, variant, source: 'reference' }
    }
  }
  return null
}

function previewImageAlt(): string {
  const image = previewImages.value[previewIndex.value]
  const found = image ? findImageOwner(image) : null
  if (!found) return '图片'
  const label = found.source === 'generated' ? '生成图' : found.source === 'uploaded' ? '上传图' : '参考图'
  return `${found.asset.name} · ${found.variant.name} · ${label}`
}

// ========== 资产图选择（追加为参考图 + 参考描述） ==========

/** 打开资产图选择弹窗：从项目资产库勾选图片追加为该视觉状态的参考图，并编辑参考描述。 */
function openAssetPicker(asset: LongProjectAsset, variant: LongProjectAssetVariant) {
  pickerTarget.value = { asset, variant }
  pickerVisible.value = true
}

/**
 * 弹窗确认：一次写库完成两件事 —— 追加去重后的参考图、更新参考描述。
 *
 * 图与描述合并成一个 patch，避免两次 `mutateLongProjectData`（写放大红线）。
 * 描述为空串时写 `undefined`（JSON 落库时被丢掉，不留空壳字段）。
 */
function appendAssetImages(payload: { images: string[]; note: string }) {
  const target = pickerTarget.value
  if (!target?.variant) return
  const existing = target.variant.referenceImageIds
  const additions = payload.images.filter((url) => !existing.includes(url))
  const note = payload.note.trim()
  const noteChanged = note !== (target.variant.referenceNote ?? '').trim()
  if (!additions.length && !noteChanged) return
  const patch: Partial<LongProjectAssetVariant> = { referenceNote: note || undefined }
  if (additions.length) patch.referenceImageIds = [...existing, ...additions]
  emit('update:asset', { assetId: target.asset.id, variantId: target.variant.id, patch })
  if (additions.length) toast.success(`已加入 ${additions.length} 张参考图`)
}

function typeIcon(type: LongProjectAsset['type']) {
  return type === 'character' ? UserRound : type === 'scene' ? MapPin : Package
}

// 暴露给父容器（Tab 顶部工具行）使用的批量操作状态与入口
defineExpose({
  promptBatchBusy,
  batchBusy,
  batchDone,
  batchTotal,
  hasPromptTargets,
  hasGenTargets,
  openPromptModal: () => { promptModalVisible.value = true },
  openConfigDrawer: () => { configDrawerVisible.value = true },
  /** 外部（新增机位图状态后）直接定位到某个视觉状态：切资产会重置选中，所以要等一拍再落 variant。 */
  selectVariant: (assetId: string, variantId: string) => {
    selectedAssetId.value = assetId
    nextTick(() => { selectedVariantId.value = variantId })
  },
  runBatchGen,
  cancelBatchGen,
})
</script>

<style>
/* 不加 scoped：弹窗 Teleport 到 body，scoped 选择器匹配不上。
   缺这段过渡时，Vue 会把进入态停在 opacity:0，弹窗在但看不见，看起来像按钮没反应。 */
.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.2s ease;
}
.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}
</style>
