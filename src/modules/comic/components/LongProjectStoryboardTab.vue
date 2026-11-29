<template>
  <!-- 单根节点：保证父页面 v-show 页签切换生效 -->
  <div class="flex h-full min-h-0 flex-col overflow-hidden bg-app-bg text-text-primary">
    <!-- 顶部操作区：Teleport 到主页面 tab 行右侧容器（#storyboard-actions）
         动作组由内容阶段决定（页签行「分镜」下拉 / 右栏「分镜 | 绘画」共用同一状态）；资产常驻。
         分镜阶段的绑定**不需要用户操作**：资产提取时每个状态已标好出处，落库后自动对位；
         顶栏只留「批量推导画面」与可选的「重判绑定」（觉得默认绑定不准时才点）。 -->
    <Teleport v-if="actionsTarget" :to="actionsTarget">
      <!-- 分镜阶段：「重判绑定」是工具、「推导画面」是主流程。默认绑定走出处对位，
           这一组按钮存在感要低（secondary），别让人以为绑定必须手点一遍 -->
      <template v-if="stage === 'storyboard'">
        <button
          class="secondary-button h-9 shrink-0 px-3 text-xs"
          data-cast-batch
          :disabled="!panels.length || castBusy || batchPromptBusy || !castRosterAssets.length"
          :title="castBatchTitle"
          @click="castModalVisible = true"
        >
          <LoaderCircle v-if="castBusy" :size="14" class="animate-spin" />
          <Users v-else :size="14" />
          批量绑定资产{{ castBusy ? ` ${castDone}/${castTotal}` : '' }}
        </button>
        <button
          class="secondary-button h-9 shrink-0 px-3 text-xs"
          :disabled="!panels.length || castBusy || batchPromptBusy"
          title="清掉本章的 AI 判定结果，完全按资产出处重新绑定（手选的绑定不变）。跑「批量绑定资产」之后觉得判错了，用这个退回出处结论。"
          @click="reapplyEvidenceBindings"
        >
          <RotateCcw :size="14" />
          按出处重算
        </button>
        <button v-if="castBusy" class="secondary-button h-9 shrink-0 px-3 text-xs" @click="castRun.cancel()">取消</button>
        <button
          class="secondary-button h-9 shrink-0 px-3 text-xs"
          :disabled="!panels.length || batchPromptBusy || castBusy"
          :title="!panels.length ? '本章暂无分镜' : '依次推导缺失分镜的画面描述（一次一条，前后自动关联）'"
          @click="promptModalVisible = true"
        >
          <LoaderCircle v-if="batchPromptBusy" :size="14" class="animate-spin" />
          <Sparkles v-else :size="14" />
          批量推导画面
        </button>
      </template>
      <!-- 绘画阶段：绘图配置（绘画模型 + 共用属性，紧贴批量生图便于生图前调参）→ 批量生图 → 导出 -->
      <template v-else>
        <!-- 外部 AI 代跑「整章一次生成」的导入入口收进批量推导弹窗（一次性发送时展示） -->
        <button
          class="secondary-button h-9 shrink-0 px-3 text-xs"
          title="设置绘画模型与共用属性（风格提示词/参考图）"
          @click="configDrawerVisible = true"
        ><SlidersHorizontal :size="14" />绘图配置</button>
        <button
          class="primary-button h-9 shrink-0 px-3 text-xs"
          :disabled="!genTargets.length || batchGenBusy"
          :title="!genTargets.length ? '没有可生图的分镜（需先有画面描述且未成图）' : `并行生成 ${genTargets.length} 个分镜画面（最多 ${batchConcurrency} 路同时进行，可在绘图配置里调整）`"
          @click="runBatchGen"
        >
          <LoaderCircle v-if="batchGenBusy" :size="14" class="animate-spin" />
          批量生图{{ batchGenBusy ? ` ${batchGenDone}/${batchGenTotal}` : genTargets.length ? `（${genTargets.length}）` : '' }}
        </button>
        <button v-if="batchGenBusy" class="secondary-button h-9 shrink-0 px-3 text-xs" @click="cancelBatchGen">取消</button>

        <button
          class="flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 text-xs text-emerald-300 transition-colors hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-40"
          :disabled="!completedCount"
          :title="!completedCount ? '还没有已采纳的成图' : '打开导出发布页：预览全部成图，批量加水印 / 页码 / 纹理后再导出'"
          @click="openExportPage"
        >
          <Download :size="14" />
          导出发布
        </button>
      </template>
    </Teleport>

    <!-- 资产接力引导条：有分镜但本章资产未就绪 → 一键跳转同级「资产」页签提取（固定视觉，保证分镜间画面一致） -->
    <div
      v-if="showAssetHandoff"
      class="flex shrink-0 items-center justify-between gap-3 border-b border-amber-400/25 bg-amber-400/10 px-4 py-2"
    >
      <p class="min-w-0 truncate text-xs text-amber-300">本章分镜已就绪，但资产尚未提取 —— 建议先固定人物 / 场景 / 道具的视觉状态，再生成画面</p>
      <button
        class="flex shrink-0 items-center gap-1 rounded-lg border border-amber-400/40 px-2.5 py-1 text-xs text-amber-300 transition-colors hover:bg-amber-400/15"
        @click="emit('go-assets')"
      >去提取资产 <ArrowRight :size="13" /></button>
    </div>

    <!-- 分镜视图：左列表 + 中预览 + 右（分镜 = 剧本行编辑 / 绘画 = 画面描述 + 单镜操作） -->
    <div class="flex min-h-0 flex-1 gap-3 p-3">
      <!-- 左：分镜列表（右键合并/拆分/复制） -->
      <div class="w-[20%] min-w-[220px] max-w-[280px] shrink-0 overflow-hidden rounded-xl border border-border-subtle bg-surface shadow-lg shadow-black/20">
        <PanelListSidebar
          :items="panelItems"
          :current-index="currentIndex"
          @select="currentIndex = $event"
          @contextmenu="onPanelContextMenu"
        />
      </div>

      <!-- 中：成图预览（上）+ 资产绑定三 tab（下） -->
      <div
        class="flex flex-1 flex-col overflow-hidden rounded-xl border border-border-subtle bg-surface shadow-lg shadow-black/20"
        style="max-width: 24%; min-width: 260px"
      >
        <template v-if="currentPanel">
          <div class="min-h-0 flex-1 overflow-hidden">
            <PanelPreview
              :panel="currentPanel"
              :artwork="currentArtwork"
              :is-generating="currentPanelGenerating"
              :asset-count="currentPanelCastCount"
              @switch-image="switchPanelImage"
              @delete-image="deleteCurrentGenImage"
              @preview="openPreview"
              @edit-image="openImageAdjust"
              @open-assets="openPanelAssets(currentIndex)"
            />
          </div>
          <div class="h-52 shrink-0 border-t border-border-subtle">
            <PanelAssetTabs
              :panel="currentPanel"
              :assets="assets"
              :chapter-id="chapterId"
              :chapter-orders="chapterOrders"
              :ref-manifest="currentSlotRefManifest"
              :binding-fixes="currentPanelBindingFixes"
              @set-binding-images="setBindingImages"
              @set-binding-variant="setBindingVariant"
              @fix-binding="applyBindingFix"
              @preview="openPreview"
            />
          </div>
        </template>
        <div v-else class="flex flex-1 flex-col items-center justify-center p-8 text-center">
          <ListTree :size="26" class="text-text-muted" />
          <p class="mt-3 text-xs text-text-secondary">生图后在此预览成图</p>
        </div>
      </div>

      <!-- 右：分镜 = 剧本行文本编辑 + 本页操作；绘画 = 画面描述 + 单镜操作 -->
      <div
        class="flex flex-1 shrink-0 flex-col overflow-hidden rounded-xl border border-border-subtle bg-surface shadow-lg shadow-black/20"
        style="min-width: 440px"
      >
        <div class="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border-subtle px-4">
          <p class="min-w-0 truncate text-xs text-text-secondary">{{ stage === 'storyboard' ? '分镜' : '绘画' }}</p>
          <div class="flex shrink-0 items-center gap-3">
            <p v-if="scriptSyncBusy" class="text-[11px] text-cyan-400">同步中…</p>
            <p v-else class="text-[11px] text-text-muted">{{ stage === 'storyboard' ? `${panels.length} 页` : `${describedCount}/${panels.length} 已描述` }}</p>
            <!-- 内容切换：与主页面页签行「分镜」下拉共用同一个 stage（v-model） -->
            <div class="flex items-center gap-0.5 rounded-lg border border-border-subtle bg-app-bg p-0.5">
              <button
                v-for="tab in stageTabs"
                :key="tab.id"
                class="rounded-md px-2.5 py-1 text-[11px] transition-colors"
                :class="stage === tab.id ? 'bg-cyan-500/15 text-cyan-300' : 'text-text-muted hover:text-text-secondary'"
                @click="stage = tab.id"
              >{{ tab.label }}</button>
            </div>
          </div>
        </div>

        <!-- 阶段内容：分镜 / 绘画 互斥。用 TabPanel 包一层 —— 任一阶段渲染出错
             不会中断父页面补丁（否则会出现内容空白、页签藏不住、下拉浮层关不掉） -->
        <TabPanel>
          <PanelContentEditor
            v-if="stage === 'storyboard'"
            :panel="currentPanel"
            :run-status="latestChapterRun?.status"
            :ops-locked="opsLocked"
            :cast-count="currentPanelCastCount"
            :cast-busy="castBusy"
            :cast-disabled="!castRosterAssets.length"
            @save-panel="savePanelEdit"
            @cast-single="castSingleVisible = true"
            @edit-assets="openPanelAssets(currentIndex)"
          />
          <PanelPromptPanel
            v-else-if="currentPanel"
            :panel="currentPanel"
            :artwork="currentArtwork"
            :assets="assets"
            :prompt-busy="promptBusyIds.has(currentPanel.id)"
            :generating="currentPanelGenerating"
            :repairing-bindings="repairBindingsBusy"
            :ref-groups="currentRefGroups"
            :ref-manifest="currentRefManifest"
            :shared-blocks="sharedBlocks"
            :generated-image="currentArtwork?.selectedImageId ?? currentArtwork?.generatedImageIds?.at(-1) ?? null"
            @infer="singleModalVisible = true"
            @save="savePromptEdit"
            @update-slots="updatePanelGenSlots"
            @repair-bindings="repairCurrentPanelBindings"
            @single-generate="runSingleGenerate"
          />
          <div v-else class="flex h-full items-center justify-center text-xs text-text-muted">先去「剧本」页签写行，这里会一页一行跟上</div>
        </TabPanel>
      </div>
    </div>

    <!-- 分镜右键菜单（合并/拆分/复制） -->
    <StoryboardContextMenu
      :visible="panelMenu.visible && !!panelMenu.panel"
      :x="panelMenu.x"
      :y="panelMenu.y"
      :panel="panelMenu.panel!"
      :total="panels.length"
      :max-merge="3"
      @close="panelMenu.visible = false"
      @action="handlePanelMenuAction"
    />

    <!-- 合并确认弹窗 -->
    <StoryboardMergeDialog
      v-model="mergeDialogVisible"
      :panels="mergeSelectedPanels"
      :artwork-map="artworkMap"
      :assets="assets"
      @confirm="applyMerge"
    />

    <!-- 拆分弹窗（把这一页对应的剧本行拆成多行） -->
    <StoryboardSplitDialog
      v-model="splitDialogVisible"
      :panel="splitTargetPanel ?? undefined"
      @confirm="applySplit"
    />

    <!-- 删除单页确认弹窗（系统通用删除确认样式）。
         z-[150]：压过手动导入弹窗的 z-[140]，避免确认框被遮罩盖住点不到。
         分镜不再有「覆盖生成 / 覆盖导入」，因此这里只剩删除这一条破坏性确认。 -->
    <ConfirmDialog
      v-model="deleteDialogVisible"
      title="删除这一页"
      :content="deleteDialogContent"
      confirm-text="确认删除"
      z-index-class="z-[150]"
      @confirm="confirmDeletePanel"
    />

    <!-- 合并/拆分撤销条（8 秒内可撤销） -->
    <Transition name="fade">
      <div
        v-if="storyboardUndoAvailable"
        class="fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-lg border border-cyan-500/30 bg-surface px-4 py-2 shadow-xl shadow-black/30"
      >
        <span class="text-xs text-text-secondary">{{ storyboardUndoLabel }}</span>
        <button class="flex items-center gap-1 text-xs text-cyan-400 transition-colors hover:text-cyan-300" @click="undoStoryboardOp">
          <Undo2 :size="13" />
          撤销
        </button>
      </div>
    </Transition>

    <!-- 批量判定出场资产（panel-cast）：整章分批，只写绑定 -->
    <PanelCastGenerateModal
      v-model="castModalVisible"
      :llm-models="llmModels"
      :templates="castTemplates"
      :default-model-id="config.castModelId"
      :default-template-id="config.castTemplateId"
      mode="batch"
      :total-count="panels.length"
      :unbound-count="castUnboundCount"
      :only-unbound="castOnlyUnbound"
      :busy="castBusy"
      :build-prompt="buildBatchCastPromptPreview"
      :create-template="createPanelPromptTemplate"
      @update:only-unbound="castOnlyUnbound = $event"
      @confirm="runBatchCast"
    />

    <!-- 单镜判定出场资产（右栏「分镜」底部「判定本镜资产」） -->
    <PanelCastGenerateModal
      v-model="castSingleVisible"
      :llm-models="llmModels"
      :templates="castTemplates"
      :default-model-id="config.castModelId"
      :default-template-id="config.castTemplateId"
      mode="single"
      :panel-order="currentPanel?.order ?? 0"
      :busy="castBusy"
      :build-prompt="buildSingleCastPromptPreview"
      :create-template="createPanelPromptTemplate"
      @confirm="runSingleCast"
    />

    <!-- 本镜资产（全章名册）：反查这一镜有什么、补绑没绑过的、换状态、移除绑错的（本地预选 + 一次保存） -->
    <PanelAssetsModal
      v-model="assetsModalVisible"
      :panel="assetsModalPanel"
      :assets="assets"
      :chapter-id="chapterId"
      :chapter-orders="chapterOrders"
      @save="savePanelAssets"
    />

    <!-- 批量推导确认弹窗（逐条 / 一次性 两种发送方式，始终全部重新推导） -->
    <PanelPromptGenerateModal
      v-model="promptModalVisible"
      :llm-models="llmModels"
      :templates="panelPromptTemplates"
      :chapter-templates="chapterPanelPromptTemplates"
      :default-model-id="config.promptModelId"
      :default-template-id="config.promptTemplateId"
      mode="batch"
      :total-count="panels.length"
      :busy="batchPromptBusy"
      :build-prompt="buildBatchPromptPreview"
      :build-chapter-prompt="buildChapterPromptPreview"
      :build-copy-text="buildCopyText"
      :create-template="createPanelPromptTemplate"
      @confirm="runBatchPrompts"
      @import="promptImportVisible = true"
    />

    <!-- 单镜推导确认弹窗 -->
    <PanelPromptGenerateModal
      v-model="singleModalVisible"
      :llm-models="llmModels"
      :templates="panelPromptTemplates"
      :default-model-id="config.promptModelId"
      :default-template-id="config.promptTemplateId"
      mode="single"
      :panel-order="currentPanel?.order ?? 0"
      :busy="currentPanel ? promptBusyIds.has(currentPanel.id) : false"
      :build-prompt="buildSinglePromptPreview"
      :create-template="createPanelPromptTemplate"
      @confirm="runSinglePrompt"
    />

    <!-- 大图预览：分镜成图可删；查看**资产图**（中栏底部）时 removable=false，不提供删除 -->
    <AssetImagePreviewModal
      v-model="previewVisible"
      :images="previewImages"
      :image-index="previewIndex"
      :alt="previewAlt"
      :removable="previewRemovable"
      :entry-index="previewEntryIndex"
      :entry-total="previewEntryTotal"
      @switch-entry="switchPreviewPanel"
      @remove="requestRemovePreviewImage"
    />

    <!-- 预览内删除生成图确认（z-[210] 压过大图预览 z-[200]） -->
    <ConfirmDialog
      v-model="previewDeleteVisible"
      title="删除这张成图"
      content="将删除分镜当前显示的成图，删除后无法恢复，是否确认？"
      confirm-text="确认删除"
      z-index-class="z-[210]"
      @confirm="confirmRemovePreviewImage"
    />

    <!-- 绘图配置抽屉（复用短篇生图页同款组件） -->
    <ImageConfigDrawer
      v-model="configDrawerVisible"
      :image-models="imageModels"
      :initial-config="imageGenConfig"
      :project-id="projectId"
      @save="handleSaveImageConfig"
    />

    <!-- 手动导入画面描述（外部 AI 代跑整章生成）：粘贴 → 按 ## 分镜 N 对位预览 → 确认写入；z-[140] 压过批量推导弹窗 -->
    <ManualResultImportDialog
      :visible="promptImportVisible"
      :busy="promptImportBusy"
      title="手动导入整章画面描述"
      placeholder="粘贴外部 AI 生成的整章画面描述（每镜以 ## 分镜 N 开头）…"
      z-index-class="z-[140]"
      :parse="parsePromptImportPreview"
      @confirm="confirmPromptImport"
      @close="promptImportVisible = false"
    />

    <!-- 单图调整：AI 调整 + 自由编辑。z-[170]，内部确认弹窗 z-[180] -->
    <PanelImageAdjustModal
      v-if="currentPanel"
      v-model:visible="imageAdjustVisible"
      :panel="currentPanel"
      :artwork="currentArtwork"
      :prompt-text="currentActiveSlot.text ?? ''"
      :previous-panel-images="previousPanelImages"
      :generating="currentPanelGenerating"
      :model-summary="imageGenSummary"
      @adjust="runAdjustedGenerate"
      @save-image="saveEditedPanelImage"
      @select-image="selectPanelImage"
    />

  </div>
</template>

<script setup lang="ts">
/**
 * 长篇项目「分镜」顶级页签（原独立生图工作台并入主页面，资产已拆分至同级「资产」页签）。
 *
 * 🔴 **分镜 = 剧本行的投影（2026-11-25 定稿）**：一行剧本 = 一页，`panel.content` 就是那一行原文。
 * 这里**没有「生成分镜」**——不调 LLM 拆页、不写「画面：／对白：／出场资产：」页块、不分格。
 * 剧本改动（改字 / 插入 / 删除 / 合并 / 拆分）→ `watch` 触发 `syncStoryboardFromScript` 按行重建，
 * 认页规则是「文本优先 + 行号兜底」（见 `services/storyboardSync`），所以成图与画面描述不会错位。
 * 分镜侧的结构操作（右键合并 / 拆分 / 删除）本质都是**改剧本那些行**，一次 mutate 同时写剧本与 panels。
 *
 * 布局：左列分镜列表（一页 = 一行原文）→ 中列成图预览 + 资产绑定三 tab
 * → 右列随「内容阶段」切换（分镜 = 编辑剧本那一行；绘画 = 画面描述 + 单镜操作）。
 * 内容阶段由主页面页签行的「分镜」下拉持有（默认分镜，可下拉切绘图），经 v-model 注入；
 * 右栏标题栏的「分镜 | 绘画」两个按钮与其共用同一状态，两处入口永远一致。
 * 顶部操作区 Teleport 到主页面 tab 行右侧（#storyboard-actions）：分镜阶段是「重判绑定（可选）+ 批量推导画面」
 * （同步由剧本 watch 自动做，不给手动入口），绘画阶段是「绘图配置 + 批量生图 + 导出发布」。
 *
 * **绑定默认走出处对位**（`services/panelEvidenceService`）：资产提取时每个视觉状态已标好
 * 「出自哪一镜、原文哪一句」，确认落库后 `syncPanelsAutoBindings` 先按它查表 —— 零成本、状态确定、
 * 合并/拆分/删除后随文本自动重算，用户不需要点任何「绑定」按钮。
 * panel-cast（`services/panelCastService` + `composables/usePanelCastRun`）**降级为重判工具**：
 * 分镜大改之后、或觉得默认绑定不准时手动跑一次，结果记 `model` 来源压在上面（仍只写
 * `panel.assetBindings`，**绝不进 imagePrompt** —— 绑定信息混进画面描述会随生图正文一起发出去）。
 * 镜头 / 景别 / 分格 / 台词归属这些**画面语言由画面描述环节生成**（落 `artwork.imagePrompt`），不回写剧本原文。
 * 画面描述按「依次推导」执行（滑动窗口携带前文），生图自动携带绑定资产参考图。
 */
import { computed, nextTick, onBeforeUnmount, onDeactivated, onMounted, reactive, ref, toRaw, watch, type Ref } from 'vue'
import { v4 as uuidv4 } from 'uuid'
import { ArrowRight, Download, ListTree, LoaderCircle, RotateCcw, SlidersHorizontal, Sparkles, Undo2, Users } from 'lucide-vue-next'
import { useRouter } from 'vue-router'
import { comicDb } from '@/api/comic'
import { useToast } from '@comic/composables/useToast'
import ManualResultImportDialog from '@comic/components/common/ManualResultImportDialog.vue'
import { imageGenerationService } from '@comic/services/imageGenerationService'
import { RECOMMENDED_TEMPLATES } from '@comic/services/promptTemplateRegistry'
import {
  DEFAULT_PREV_PANEL_WINDOW,
  bindingScanPrompt,
  buildChapterOutline,
  buildChapterPanelPromptPrompt,
  buildPanelPromptPrompt,
  composeFinalPrompt,
  inferPanelPrompt,
  parseChapterPanelPrompts,
  slotRefManifest,
  type PrevPanelContextEntry,
  type RuntimeRefManifest,
} from '@comic/services/panelPromptService'
import { buildPanelRefManifest, groupManifestByType } from '@comic/services/panelRefManifest'
import { buildCastRoster, buildCastTargets, buildPanelCastPrompt, formatCastBindings, mergeCastBindings, type CastTargetPanel } from '@comic/services/panelCastService'
import { defaultVariant } from '@comic/services/storyboardService'
import { buildEvidenceRoster, findPanelsWithoutAssets, findPanelsWithoutScene } from '@comic/services/panelEvidenceService'
import { resetModelBindings } from '@comic/services/assetExtractionConfirm'
import { DEFAULT_CAST_BATCH_SIZE, usePanelCastRun, type PanelCastPatch, type PanelCastRunResult } from '@comic/composables/usePanelCastRun'
import { resolveActiveGenSlot, slotAttachShared, slotUseAssetRefs } from '@comic/utils/genPromptSlots'
import { auditPanelAssetBindings, bindingIdentityKey, buildAssetNameIndex, buildPanelBindingFixes, formatPanelBindingAuditIssues, reapplyVariantContinuation, syncPanelsAutoBindings, type PanelBindingFix } from '@comic/services/promptAssetService'
import { auditPanelRefReadiness, formatPanelRefReadinessIssues } from '@comic/services/panelRefReadiness'
import { readScriptLines, syncPanelsFromScript, updateScriptLine, upsertScriptDoc } from '@comic/services/storyboardSync'
import { useStoryboardOps } from '@comic/composables/useStoryboardOps'
import PanelListSidebar from '@comic/components/panel-gen/PanelListSidebar.vue'
import PanelPreview from '@comic/components/panel-gen/PanelPreview.vue'
import PanelAssetTabs from '@comic/components/panel-gen/PanelAssetTabs.vue'
import PanelAssetsModal from '@comic/components/panel-gen/PanelAssetsModal.vue'
import PanelContentEditor, { type PanelEditPayload } from '@comic/components/panel-gen/PanelContentEditor.vue'
import TabPanel from '@comic/components/common/TabPanel.vue'
import PanelPromptPanel, { type PanelRefConfig, type TypedRefGroup } from '@comic/components/panel-gen/PanelPromptPanel.vue'
import PanelPromptGenerateModal from '@comic/components/panel-gen/PanelPromptGenerateModal.vue'
import PanelCastGenerateModal from '@comic/components/panel-gen/PanelCastGenerateModal.vue'
import PanelImageAdjustModal from '@comic/components/panel-gen/PanelImageAdjustModal.vue'
import StoryboardContextMenu, { type StoryboardMenuAction } from '@comic/components/StoryboardContextMenu.vue'
import StoryboardMergeDialog from '@comic/components/StoryboardMergeDialog.vue'
import StoryboardSplitDialog from '@comic/components/StoryboardSplitDialog.vue'
import ConfirmDialog from '@comic/components/ConfirmDialog.vue'
import AssetImagePreviewModal from '@comic/components/AssetImagePreviewModal.vue'
import ImageConfigDrawer from '@comic/components/ImageConfigDrawer.vue'
import { migrateLegacyImageGenConfig } from '@comic/utils/sharedBlocks'
import { resolveBatchConcurrency } from '@comic/utils/batchGenConcurrency'
import { buildAdjustDescription, buildAdjustExtras, type PanelAdjustPayload } from '@comic/utils/panelImageAdjust'
import { notifyGenWarning } from '@/shared/ui/genWarningNotice'
import type { PanelListItem } from '@comic/components/panel-gen/PanelListSidebar.vue'
import { LONG_CHAPTER_STAGE_ORDER, type ComicProject, type GenPromptSlot, type ImageGenConfig, type LongProjectAsset, type LongProjectNode, type LongProjectPanelArtwork, type LongProjectStoryboardAssetBinding, type LongProjectStoryboardPanel, type ModelConfig, type PromptTemplate, type TemplateType } from '@comic/types'

const props = defineProps<{
  projectId: string
  /** 当前章节 ID（由主页面侧栏章节树决定）。 */
  chapterId: string
  /** 主页面共享的项目数据（含 loading 后的完整状态）。 */
  project: ComicProject | null
  models: ModelConfig[]
  templates: PromptTemplate[]
  mutateLongProjectData: (mutate: (data: NonNullable<ComicProject['longProjectData']>) => void) => Promise<void>
}>()

const toast = useToast()
/** 导出发布是独立页面：这里只负责跳转，不在这里做处理 */
const router = useRouter()

const emit = defineEmits<{
  /** 绘图配置已直接写库（imageGenConfig 在 longProjectData 之外），父页面需重载项目数据。 */
  (e: 'image-config-saved'): void
  /** 提示词模板已直接写库（一键新建画面描述模板），父页面需重载模板列表。 */
  (e: 'templates-changed'): void
  /** 跳转主页面同级「资产」页签（可携带定位目标：直达工作台具体资产/视觉状态）。 */
  (e: 'go-assets', payload?: { assetId: string; variantId?: string }): void
}>()

/** 主页面共享的项目数据（computed 保持 .value 读写习惯；只读）。 */
const project = computed(() => props.project) as Ref<ComicProject | null>
const chapterId = computed(() => props.chapterId)
const projectId = computed(() => props.projectId)

/**
 * 顶部动作区的 Teleport 目标元素。
 *
 * 必须等组件挂载后再解析：#storyboard-actions 与当前组件可能在**同一次渲染**里首次落地
 * （带 `?stage=draw` 冷启动、刷新后从导出页点「上一步」等），此时父级 section 的子树
 * 还没插入文档，按选择器解析只能拿到 null。Vue 对 Teleport 目标只解析一次，target 为
 * null 后动作按钮永远不会渲染，后续更新还会在空 target 上 patch 抛错，导致整个绘图页签
 * 点不动（切分镜、切换阶段都无效）。放到 onMounted（DOM 已插入）再解析即可。
 */
const actionsTarget = ref<HTMLElement | null>(null)
const resolveActionsTarget = () => {
  actionsTarget.value = document.querySelector<HTMLElement>('#storyboard-actions')
}

// ========== 页面状态 ==========

const currentIndex = ref(0)

/** 生图/推导配置：localStorage 按项目持久化。 */
interface PanelGenConfig {
  imageModelId: string
  aspectRatio: string
  resolution: string
  quality: string
  promptModelId?: string
  promptTemplateId?: string
  /** 资产绑定判定用 LLM（独立于画面描述，避免两件事互抢记忆） */
  castModelId?: string
  /** 资产绑定判定模板（panel-cast） */
  castTemplateId?: string
}
const config = reactive<PanelGenConfig>({
  imageModelId: '',
  aspectRatio: '3:4',
  resolution: '1K',
  quality: '',
  promptModelId: '',
  promptTemplateId: '',
  castModelId: '',
  castTemplateId: '',
})

/** 推导中的分镜（panelId 集合）。 */
const promptBusyIds = reactive(new Set<string>())
const repairBindingsBusy = ref(false)
const batchPromptBusy = ref(false)
const batchGenBusy = ref(false)
const batchGenDone = ref(0)
const batchGenTotal = ref(0)
let batchGenCancelled = false

/**
 * 「生图中」的权威来源（渲染层，本页持有）。
 *
 * 为什么不能只看 `artwork.genStatus === 'running'`：运行态以前只写在项目数据的内存补丁上，
 * 而任何一次落库（补绑同步、其他页面自动保存、生图结果写回）都会用 DB 数据整体替换 project，
 * 顺手把这个补丁冲掉 —— 于是「生图中」提前消失，但真正的生图还要跑十几秒才出图。
 * 生图进度是渲染层的瞬时状态、不是业务数据，因此放在页面自己手里：
 * 只要本页还在等这次生图，标记就在，不受任何落库影响。
 */
const runningPanelIds = reactive(new Set<string>())

/** 是否正在为某镜生图：渲染层标记优先，兼容历史数据里的 running。 */
function isPanelGenerating(panelId: string): boolean {
  return runningPanelIds.has(panelId) || artworkMap.value.get(panelId)?.genStatus === 'running'
}

/**
 * 「当前显示第几张」的渲染层覆盖（panelId → 图片）。
 *
 * 切图是高频浏览动作，而一次落库要整库重写（长篇项目实测秒级）。若切图直接写数据，
 * 一是连点箭头每次都要等写盘、卡成幻灯片，二是写盘完成时 `project` 被整体替换，
 * 会把切换期间的新选择打回旧值。所以**显示以本覆盖为准**，数据落库在后台慢慢追，
 * 追上后覆盖自动消散（见 syncSelectedImageOverlay）。
 */
const selectedImageOverlay = reactive(new Map<string, string>())
/** 待落库的切图：浏览期间攒着，停手后合并成一次写盘。 */
const pendingSelectedImages = new Map<string, string>()
let selectedImageFlushTimer: ReturnType<typeof setTimeout> | null = null

const promptModalVisible = ref(false)
const singleModalVisible = ref(false)

// ========== 内容阶段（由主页面页签行的「分镜」下拉持有，双向同步） ==========

/**
 * 分镜：右栏编辑的就是剧本那一行（顶部无动作按钮，同步靠剧本 watch 自动做）；
 * 绘画：顶部是「批量推导画面 + 绘图配置 + 批量生图 + 导出发布」，右栏编辑画面描述，底部为单镜操作。
 * 状态由父页面 LongProject.vue 的页签行下拉（分镜 / 绘图）持有并传入；右栏「分镜 | 绘画」
 * 两个按钮写的是同一个 v-model，因此两处入口永远一致。
 */
const stage = defineModel<'storyboard' | 'draw'>('stage', { default: 'storyboard' })
const stageTabs = [
  { id: 'storyboard' as const, label: '分镜' },
  { id: 'draw' as const, label: '绘画' },
]

const configDrawerVisible = ref(false)

/** 项目级绘图配置（绘画模型 + 共用属性），与短篇生图页共用存储。 */
const imageGenConfig = ref<ImageGenConfig>(migrateLegacyImageGenConfig(null))
const previewVisible = ref(false)
const previewImages = ref<string[]>([])
const previewIndex = ref(0)
const previewAlt = ref('')
/**
 * 预览的是否为「分镜成图」。
 * 同一个弹窗也用于查看资产参考图（removable=false），那时不该出现 ↑/↓ 分镜切换。
 */
const previewAsPanel = ref(true)
/** 大图预览内删除的二次确认。 */
const previewDeleteVisible = ref(false)
const previewDeleteIndex = ref(0)

// ========== 派生数据 ==========

const nodes = computed(() => project.value?.longProjectData?.nodes ?? [])
const chapters = computed(() =>
  nodes.value.filter((node) => node.type === 'chapter').sort((a, b) => a.order - b.order || a.createdAt - b.createdAt),
)
const currentChapter = computed(() => chapters.value.find((chapter) => chapter.id === chapterId.value) ?? null)
const assets = computed(() => project.value?.longProjectData?.assets ?? [])
/** 资产名称索引（审计 / 自动绑定共用；按资产库变化缓存，避免每次渲染重建）。 */
const assetNameIndex = computed(() => buildAssetNameIndex(assets.value))
const panelArtworks = computed(() => project.value?.longProjectData?.panelArtworks ?? [])
const storyboardRuns = computed(() => project.value?.longProjectData?.storyboardRuns ?? [])

/** 本章最近一次已完成分镜（生图工作台只消费完成态分镜）。 */
const currentRun = computed(() => {
  const chapter = currentChapter.value
  if (!chapter) return undefined
  return storyboardRuns.value
    .filter((run) => run.chapterId === chapter.id && run.status === 'completed')
    .sort((a, b) => b.updatedAt - a.updatedAt)[0]
})
const panels = computed(() => currentRun.value?.panels ?? [])
const chapterOutline = computed(() => buildChapterOutline(panels.value))

// ========== 资产接力引导（有分镜但本章资产未就绪 → 引导去资产 tab） ==========

/** 本章章节资产引用（确认提取后写入）。 */
const chapterAssetEntries = computed(() =>
  (project.value?.longProjectData?.chapterAssets ?? []).filter((entry) => entry.chapterId === chapterId.value))
/** 本章最近一次资产提取 run（含手动导入）。 */
const latestAssetExtractRun = computed(() =>
  (project.value?.longProjectData?.assetExtractionRuns ?? [])
    .filter((run) => run.chapterId === chapterId.value)
    .sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? null)
/** 资产接力引导条：有分镜、无章节资产引用且最近提取未确认（提取进行中不打扰）。 */
const showAssetHandoff = computed(() =>
  panels.value.length > 0
  && chapterAssetEntries.value.length === 0
  && latestAssetExtractRun.value?.status !== 'confirmed'
  && latestAssetExtractRun.value?.status !== 'running')

/** 本章最近一次分镜 run（含 running/failed，右栏「分镜」状态条数据源）。 */
const latestChapterRun = computed(() => {
  const chapter = currentChapter.value
  if (!chapter) return undefined
  return storyboardRuns.value
    .filter((run) => run.chapterId === chapter.id)
    .sort((a, b) => b.updatedAt - a.updatedAt)[0]
})

/** panelId → artwork 映射（仅本章）。切图的显示覆盖（selectedImageOverlay）在这里生效。 */
const artworkMap = computed(() => {
  const map = new Map<string, LongProjectPanelArtwork>()
  if (!currentChapter.value) return map
  for (const artwork of panelArtworks.value) {
    if (artwork.chapterId !== currentChapter.value.id) continue
    const override = selectedImageOverlay.get(artwork.panelId)
    map.set(
      artwork.panelId,
      override && override !== artwork.selectedImageId ? { ...artwork, selectedImageId: override } : artwork,
    )
  }
  return map
})

/** 落库追上后撤掉切图覆盖（覆盖只负责"还没写进库"的那段时间）。 */
watch(panelArtworks, () => {
  for (const [panelId, imageId] of [...selectedImageOverlay]) {
    const artwork = panelArtworks.value.find((item) => item.panelId === panelId)
    if (!artwork || artwork.selectedImageId === imageId) selectedImageOverlay.delete(panelId)
  }
})

const panelItems = computed<PanelListItem[]>(() =>
  panels.value.map((panel) => ({
    panel,
    artwork: artworkMap.value.get(panel.id),
    // 左栏状态也吃渲染层的生图标记，避免落库把 running 冲掉后列表提前变「已成图」
    generating: runningPanelIds.has(panel.id),
  })),
)
const currentPanel = computed(() => panels.value[currentIndex.value] ?? panels.value[0])
const currentArtwork = computed(() => (currentPanel.value ? artworkMap.value.get(currentPanel.value.id) : undefined))
/** 当前镜是否在生图（中栏预览与右栏面板共用，见 isPanelGenerating 的说明）。 */
const currentPanelGenerating = computed(() => (currentPanel.value ? isPanelGenerating(currentPanel.value.id) : false))

/** 章节顺序表（章节 ID → 序号），视觉状态章节范围默认值计算用。 */
const chapterOrders = computed(() => Object.fromEntries(chapters.value.map((item) => [item.id, item.order])))

const scriptDoc = computed(() => (project.value?.longProjectData?.chapterScripts ?? []).find((doc) => doc.chapterId === chapterId.value))


const completedCount = computed(() => panelItems.value.filter((item) => item.artwork?.selectedImageId).length)
/** 已推导画面描述的分镜数（右栏绘图阶段进度徽标）。 */
const describedCount = computed(() => panelItems.value.filter((item) => item.artwork?.imagePrompt?.trim()).length)

const llmModels = computed(() => props.models.filter((model) => model.category === 'llm'))
const imageModels = computed(() => props.models.filter((model) => model.category === 'image'))

const panelPromptTemplates = computed(() =>
  props.templates.filter((template) => template.type === 'panel-prompt').sort((a, b) => a.sortOrder - b.sortOrder),
)
/** 「整章一次生成」模板（panel-prompt-chapter）：变量与输出协议都与逐镜模板不同。 */
const chapterPanelPromptTemplates = computed(() =>
  props.templates.filter((template) => template.type === 'panel-prompt-chapter').sort((a, b) => a.sortOrder - b.sortOrder),
)
/** 分镜资产绑定判定模板（panel-cast）：同样没有内置文案，由用户自带。 */
const castTemplates = computed(() =>
  props.templates.filter((template) => template.type === 'panel-cast').sort((a, b) => a.sortOrder - b.sortOrder),
)
/** 本章参与判定的资产名册：章节引用优先（提取确认后写入），没有引用时退回全部已确认资产。 */
const castRosterAssets = computed(() => {
  const referenced = new Set(chapterAssetEntries.value.map((entry) => entry.assetId))
  const scoped = assets.value.filter((asset) => referenced.has(asset.id))
  return scoped.length ? scoped : assets.value.filter((asset) => asset.status === 'confirmed')
})

/** 绘图配置的共用属性（前置/后置共用属性的唯一来源）。 */
const sharedBlocks = computed(() => project.value?.imageGenConfig?.sharedBlocks ?? [])
/** 项目级「参考图用途描述」模板（按资产类型）；资产自带 refUsage 时在清单层覆盖。 */
const refUsageByType = computed(() => project.value?.imageGenConfig?.refUsage)
const imageModelName = computed(() => imageModels.value.find((model) => model.id === config.imageModelId)?.name)
/**
 * 单图调整弹窗里展示的「这次用的是谁、什么参数」：模型名 · 比例 · 分辨率 · 质量。
 * 与 `generatePanelImage` 实际发给 `imageGenerationService` 的四个入参同源，
 * 只做展示（用户不用再开「绘图配置 → 绘画模型」核对）。质量为空时按「不发该字段」省略。
 */
const imageGenSummary = computed(() =>
  [imageModelName.value || '未选择模型', config.aspectRatio, config.resolution, config.quality]
    .filter((part) => Boolean(part))
    .join(' · '),
)

/** 当前分镜选中的候选提示词条（右栏选中哪条就是哪条；没建过条时回落到 imagePrompt）。 */
const currentActiveSlot = computed(() => resolveActiveGenSlot(currentArtwork.value))

/** 批量生图目标：当前选中条有正文、未成图、未在生成中。 */
const genTargets = computed(() =>
  panels.value.filter((panel) => {
    const artwork = artworkMap.value.get(panel.id)
    // 「有没有提示词」按当前选中那条判断，与单独生成 / 批量生成实际发送的正文同源。
    return Boolean(resolveActiveGenSlot(artwork).text?.trim()) && !artwork?.selectedImageId && artwork?.genStatus !== 'running'
  }),
)

/** 批量生图的并发数（项目级绘图配置，缺省 15，不超过待生成镜数）。 */
const batchConcurrency = computed(() => resolveBatchConcurrency(imageGenConfig.value, genTargets.value.length))

/** 当前分镜参考图清单（唯一图号来源，生图 / 分组 / 提示词 / 中栏图N角标四处同源）。 */
function refManifestOf(panel: LongProjectStoryboardPanel) {
  return buildPanelRefManifest({
    panel: toRaw(panel),
    assets: assets.value.map(toRaw),
    sharedBlocks: sharedBlocks.value,
    // 参考图用途描述：资产自带 refUsage 优先，其次项目级按类型的三段配置
    refUsage: refUsageByType.value,
  })
}

/** 当前分镜清单（中栏资产绑定的「图N」角标与说明用）。 */
const currentRefManifest = computed(() => (currentPanel.value ? refManifestOf(currentPanel.value) : undefined))

/**
 * 中栏资产区用的清单：**按当前选中条的开关裁剪并重编图号**，所以那里的「图N」角标
 * 与这次实际发送的图片数组同序（关掉「拼接共用属性」就整体前移）。
 *
 * 右栏（PanelPromptPanel）拿的仍是**完整清单**，它自己按本地草稿的开关裁剪 ——
 * 若两边都裁，防抖窗口内会出现「父级已裁、子级再裁一次」的错位。
 */
const currentSlotRefManifest = computed(() => {
  const panel = currentPanel.value
  if (!panel) return undefined
  return slotRefManifest(refManifestOf(panel), {
    attachShared: slotAttachShared(currentActiveSlot.value),
    useAssetRefs: slotUseAssetRefs(currentActiveSlot.value),
  })
})

/**
 * 当前镜的绑定待核对项：审计问题 → 带候选的一键动作，常驻展示在中间资产区顶部。
 * 审计文本带上画面描述（描述里提到的资产也是真实出场），否则会漏报；
 * 但过期描述（stale）不算数，它写的是别的画面。
 */
const currentPanelBindingFixes = computed<PanelBindingFix[]>(() => {
  const panel = currentPanel.value
  if (!panel) return []
  const scanPrompt = bindingScanPrompt(artworkMap.value.get(panel.id))
  return buildPanelBindingFixes(
    scanPrompt ? { ...panel, imagePrompt: scanPrompt } : panel,
    assetNameIndex.value,
  )
})

/** 当前分镜参考图分组（兼容右栏资产统计；实际发送顺序由 currentRefManifest.entries 决定）。 */
const currentRefGroups = computed<TypedRefGroup[]>(() => {
  const panel = currentPanel.value
  if (!panel) return []
  return groupManifestByType(refManifestOf(panel)).map((group) => ({
    type: group.type,
    images: group.images,
    numbers: group.entries.map((entry) => entry.index),
  }))
})

// ========== 持久化 ==========

/** 新增/更新分镜画面记录。 */
function upsertArtwork(panelId: string, patch: Partial<LongProjectPanelArtwork>) {
  const chapter = currentChapter.value
  const panel = panels.value.find((item) => item.id === panelId)
  if (!chapter || !panel) return Promise.resolve()
  return props.mutateLongProjectData((data) => {
    data.panelArtworks ??= []
    const index = data.panelArtworks.findIndex((item) => item.panelId === panelId)
    const now = Date.now()
    if (index >= 0) {
      data.panelArtworks[index] = { ...data.panelArtworks[index], ...patch, updatedAt: now }
    } else {
      data.panelArtworks.push({
        panelId,
        chapterId: chapter.id,
        promptStatus: 'none',
        genStatus: 'none',
        ...patch,
        updatedAt: now,
      })
    }
  })
}

/**
 * 批量新增/更新分镜画面记录：合并为**一次** read-modify-write。
 *
 * 逐条 await upsertArtwork 会让每条都走一遍「DB 全量读 → 两次全量深拷贝 → 全量写回」，
 * 整章 34 镜就是 34 次全量 IO，导入会卡死界面；批量场景一律用本函数。
 */
function upsertArtworksBatch(items: Array<{ panelId: string; patch: Partial<LongProjectPanelArtwork> }>) {
  const chapter = currentChapter.value
  const panelIds = new Set(panels.value.map((item) => item.id))
  if (!chapter || !items.length) return Promise.resolve()
  return props.mutateLongProjectData((data) => {
    data.panelArtworks ??= []
    const now = Date.now()
    for (const { panelId, patch } of items) {
      // 分镜可能已被删除（导入/推导期间结构变动），跳过不存在镜
      if (!panelIds.has(panelId)) continue
      const index = data.panelArtworks.findIndex((item) => item.panelId === panelId)
      if (index >= 0) {
        data.panelArtworks[index] = { ...data.panelArtworks[index], ...patch, updatedAt: now }
      } else {
        data.panelArtworks.push({
          panelId,
          chapterId: chapter.id,
          promptStatus: 'none',
          genStatus: 'none',
          ...patch,
          updatedAt: now,
        })
      }
    }
  })
}

/**
 * 画面记录的**内存快速补丁**：只改 project 响应式数据，不走「读库 + 克隆 + 全量落库」链。
 *
 * 用途是高频小状态位（如生图 running）—— 落库链每次都要 IPC 全量读 + JSON 深克隆 + 整个
 * 存储文件全量重写，长篇项目下是秒级卡顿；状态位不值得。最终态（done/failed + 结果）
 * 仍由 upsertArtwork 正式落库，崩溃后内存 running 自然消失、无需恢复。
 * 注意：并发落库任务会以 DB 数据整体替换 project，可能短暂冲掉本补丁，由正式落库收敛。
 */
function patchArtworkInMemory(panelId: string, patch: Partial<LongProjectPanelArtwork>) {
  const artworks = props.project?.longProjectData?.panelArtworks
  if (!artworks) return
  const index = artworks.findIndex((item) => item.panelId === panelId)
  const now = Date.now()
  if (index >= 0) {
    artworks[index] = { ...artworks[index], ...patch, updatedAt: now }
  } else {
    artworks.push({
      panelId,
      chapterId: currentChapter.value?.id ?? '',
      promptStatus: 'none',
      genStatus: 'none',
      ...patch,
      updatedAt: now,
    })
  }
}

/**
 * 设定本镜使用的参考图（**单选**，见 `resolvePanelRefImage`）。
 * 传空数组表示回到"未选"状态 —— 即取该视觉状态的第一张，不在绑定里留快照，
 * 这样资产里的图换序或删掉第一张后本镜能自动跟随。
 *
 * 视觉状态本身不在这里改：它由分镜文本自动绑定推导（沿用上一镜 → 章节范围默认）。
 */
/** 保存某条绑定（资产+状态）的本镜参考图单选；variantId 缺省时作用于该资产全部绑定（兼容旧调用）。 */
function setBindingImages(payload: { panelId: string; assetId: string; variantId?: string; imageIds: string[] }) {
  const run = currentRun.value
  if (!run) return
  const imageIds = payload.imageIds.slice(0, 1)
  const hit = (binding: LongProjectStoryboardAssetBinding) =>
    binding.assetId === payload.assetId
    && (payload.variantId === undefined || binding.visualVersionId === payload.variantId)
  void props.mutateLongProjectData((data) => {
    data.storyboardRuns = (data.storyboardRuns ?? []).map((item) => item.id === run.id
      ? {
          ...item,
          panels: item.panels.map((panel) => panel.id === payload.panelId
            ? {
                ...panel,
                assetBindings: panel.assetBindings.map((binding) => hit(binding)
                  ? { ...binding, selectedImageIds: imageIds.length ? [...imageIds] : undefined }
                  : binding),
              }
            : panel),
          updatedAt: Date.now(),
        }
      : item)
  })
}

/**
 * 本镜绑定变更的统一写库入口：补绑 / 选状态 / 换绑 / 移除（中栏待绑定占位与抽屉手选状态共用）。
 *
 * **绑定按「资产 + 状态」定位（多状态语义，2026-09-22）**：同一资产在本镜可以同时持有多个视觉状态，
 * 改状态只动指定的那一条（`fromVariantId` / `bindingIndex` 定位），**不抹平其他状态/格级**。
 *
 * **全部读写都在 mutate 回调内取最新数据** —— 连点/重复触发时，上一次写入已落在同一份 data 上，
 * 「已存在同资产+状态」的判断必然命中，不会重复添加（幂等兜底再按 identity 去重一次）。
 *
 * 补绑与选状态都落成 `manual` 绑定 —— manual 会触发其后各镜的状态延续重算，与抽屉里手选状态的语义完全一致。
 * 注意 manual 不是「文本扫描删不掉」的豁免：绑定始终以文本为事实来源，文本里没有的资产会被自动同步移除；
 * 但补绑的前提就是文本已命中该资产名（`missing-binding` 的定义），所以正常路径不会出现「刚补上就没了」。
 * 反向的移除不重算延续链。
 */
function applyBindingFix(payload: {
  panelId: string
  action: 'add' | 'set-variant' | 'rebind' | 'remove' | 'resolve'
  assetId?: string
  /** 目标状态（set-variant / add / resolve） */
  variantId?: string
  /** set-variant / remove 的定位状态：要改掉（或删掉）的那条绑定当前的状态；空串 = 无状态那条 */
  fromVariantId?: string
  bindingIndex?: number
}) {
  const runId = currentRun.value?.id
  if (!runId) return
  void props.mutateLongProjectData((data) => {
    const run = (data.storyboardRuns ?? []).find((item) => item.id === runId)
    if (!run) return
    const target = run.panels.find((panel) => panel.id === payload.panelId)
    if (!target) return

    let changed = false
    let nextBindings = target.assetBindings
    let boundVariant: LongProjectAsset['variants'][number] | undefined
    let boundAssetId: string | undefined
    /** 换绑时被替换的原写法（格级同名未匹配声明随之修正，「出场资产」行回写为真实资产名） */
    let rebindOldName: string | undefined

    if (payload.action === 'remove') {
      // 移除：无主绑定（按页级下标），或指定的「资产+状态」那条
      if (payload.bindingIndex !== undefined) {
        nextBindings = target.assetBindings.filter((_, index) => index !== payload.bindingIndex)
      } else if (payload.assetId) {
        nextBindings = target.assetBindings.filter((binding) =>
          !(binding.assetId === payload.assetId && (binding.visualVersionId ?? '') === (payload.fromVariantId ?? '')))
      } else return
      changed = nextBindings.length !== target.assetBindings.length
    } else {
      const asset = payload.assetId ? assets.value.find((item) => item.id === payload.assetId) : undefined
      if (!asset) return
      const variant = payload.variantId ? asset.variants.find((item) => item.id === payload.variantId) : undefined
      if (payload.variantId && !variant) return
      boundAssetId = asset.id
      boundVariant = variant
      const patch: LongProjectStoryboardAssetBinding = {
        assetId: asset.id,
        assetName: asset.name,
        visualVersionId: variant?.id,
        visualVersionName: variant?.name,
        matchSource: 'manual',
        referenceImageIds: variant ? [...variant.referenceImageIds] : [],
        selectedImageIds: undefined,
      }
      if (payload.action === 'rebind' && payload.bindingIndex !== undefined) {
        // 换绑：整条替换（原绑定没有 assetId，无法按 id 定位）
        rebindOldName = target.assetBindings[payload.bindingIndex]?.assetName?.trim()
        nextBindings = target.assetBindings.map((binding, index) => index === payload.bindingIndex ? patch : binding)
        changed = true
      } else if (payload.action === 'set-variant') {
        // 改指定那条的状态；找不到（格级声明出来的状态还没落到页级）→ 追加一条
        const index = payload.bindingIndex
          ?? target.assetBindings.findIndex((binding) =>
            binding.assetId === asset.id && (binding.visualVersionId ?? '') === (payload.fromVariantId ?? ''))
        const known = index >= 0 && index < target.assetBindings.length
        nextBindings = known
          ? target.assetBindings.map((binding, i) => i === index ? { ...binding, ...patch } : binding)
          : [...target.assetBindings, patch]
        changed = true
      } else if (payload.action === 'resolve') {
        // 状态落定：把该资产**所有未定状态**的绑定（页级 + 格级）落到目标状态，已有状态的绑定不动。
        // 只修页级修不掉格级那条无状态绑定 —— 审计会一直报「状态未定」，占位框永远点不掉（实测踩坑）。
        const fill = (binding: LongProjectStoryboardAssetBinding) => {
          if (binding.assetId !== asset.id || binding.visualVersionId) return binding
          changed = true
          return {
            ...binding,
            visualVersionId: variant?.id,
            visualVersionName: variant?.name,
            matchSource: 'manual' as const,
            referenceImageIds: variant ? [...variant.referenceImageIds] : [],
            selectedImageIds: undefined,
          }
        }
        nextBindings = target.assetBindings.map(fill)
      } else {
        // 补绑 / 新增状态：同「资产+状态」已存在就直接跳过（连点不会重复添加）
        const exists = target.assetBindings.some((binding) =>
          binding.assetId === asset.id && (binding.visualVersionId ?? '') === (variant?.id ?? ''))
        nextBindings = exists ? target.assetBindings : [...target.assetBindings, patch]
        changed = !exists
      }
      // 幂等兜底：同一「资产+状态」只保留一条
      const seen = new Set<string>()
      const deduped = nextBindings.filter((binding) => {
        const key = bindingIdentityKey(binding)
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
      if (deduped.length !== nextBindings.length) changed = true
      nextBindings = deduped
    }

    if (!changed) return
    // 「移除」要留下静音键：否则下一次改剧本，自动层（出处 / 区间 / 扫描）又会把它算回来。
    // 反向：任何被重新绑上的身份都从静音表里划掉（用户改主意了）。
    const nextKeySet = new Set(nextBindings.map(bindingIdentityKey))
    const mutedSet = new Set([...(target.mutedBindingKeys ?? []),
      ...target.assetBindings
        .filter((binding) => binding.assetId && !nextKeySet.has(bindingIdentityKey(binding)))
        .map(bindingIdentityKey)])
    for (const key of nextKeySet) mutedSet.delete(key)
    const mutedKeys = [...mutedSet]
    let withBindings = run.panels.map((panel) =>
      panel.id === payload.panelId
        ? { ...panel, assetBindings: nextBindings, mutedBindingKeys: mutedKeys.length ? mutedKeys : undefined }
        : panel)
    // 状态落定（resolve）时格级的无状态绑定一并落定，「出场资产」行随之回写出状态
    if (payload.action === 'resolve' && boundAssetId && boundVariant) {
      withBindings = withBindings.map((panel) => {
        if (panel.id !== payload.panelId || !panel.cells?.length) return panel
        const cells = panel.cells.map((cell) => {
          if (!cell.assetBindings?.some((binding) => binding.assetId === boundAssetId && !binding.visualVersionId)) return cell
          return {
            ...cell,
            assetBindings: cell.assetBindings.map((binding) =>
              binding.assetId === boundAssetId && !binding.visualVersionId
                ? {
                    ...binding,
                    visualVersionId: boundVariant!.id,
                    visualVersionName: boundVariant!.name,
                    matchSource: 'manual' as const,
                    referenceImageIds: [...boundVariant!.referenceImageIds],
                    selectedImageIds: undefined,
                  }
                : binding),
          }
        })
        return cells !== panel.cells ? { ...panel, cells } : panel
      })
    }
    // 换绑时同步修正格级同名未匹配声明（「出场资产：错误名（…）」→ 真实资产名），文本随之回写
    if (rebindOldName && boundAssetId) {
      const boundAsset = assets.value.find((item) => item.id === boundAssetId)
      withBindings = withBindings.map((panel) => {
        if (panel.id !== payload.panelId) return panel
        const cells = panel.cells?.map((cell) => {
          if (!cell.assetBindings?.some((binding) => !binding.assetId && binding.assetName.trim() === rebindOldName)) return cell
          return {
            ...cell,
            assetBindings: cell.assetBindings.map((binding) =>
              !binding.assetId && binding.assetName.trim() === rebindOldName
                ? {
                    ...binding,
                    assetId: boundAsset!.id,
                    assetName: boundAsset!.name,
                    visualVersionId: boundVariant?.id,
                    visualVersionName: boundVariant?.name,
                    matchSource: 'manual' as const,
                    referenceImageIds: boundVariant ? [...boundVariant.referenceImageIds] : [],
                  }
                : binding),
          }
        })
        return cells && cells !== panel.cells ? { ...panel, cells } : panel
      })
    }
    // 无视觉状态的资产不触发延续重算（延续链以状态为单位）
    const nextPanels = boundVariant && boundAssetId
      ? reapplyVariantContinuation(withBindings, boundAssetId, boundVariant.id, target.order, assets.value) ?? withBindings
      : withBindings
    data.storyboardRuns = (data.storyboardRuns ?? []).map((item) =>
      item.id === run.id ? { ...item, panels: nextPanels, updatedAt: Date.now() } : item)
  })
}

/** 抽屉 / 卡片手选视觉状态：等价于一条「选状态」动作（fromVariantId 定位要改的那条）。 */
function setBindingVariant(payload: { panelId: string; assetId: string; variantId: string; fromVariantId?: string }) {
  applyBindingFix({ panelId: payload.panelId, action: 'set-variant', assetId: payload.assetId, variantId: payload.variantId, fromVariantId: payload.fromVariantId })
}

// ========== 本镜资产弹层（全章名册：反查 + 补绑 + 换状态 + 移除） ==========

const assetsModalVisible = ref(false)
const assetsModalPanelId = ref<string | null>(null)
/** 弹层永远看「当前打开的那一镜」：列表上点哪一镜的标签，就切到哪一镜再开。 */
const assetsModalPanel = computed(() =>
  panels.value.find((panel) => panel.id === assetsModalPanelId.value) ?? currentPanel.value)

function openPanelAssets(index: number) {
  const target = panels.value[index]
  if (!target) return
  currentIndex.value = index
  assetsModalPanelId.value = target.id
  assetsModalVisible.value = true
}

/**
 * 保存「本镜资产」草稿：**一次写库**。
 *
 * - 绑定整份替换（草稿里已是最终态，重复身份由弹层去重）；
 * - 移除过的身份写进 `mutedBindingKeys`，自动层下次重算不会再绑回来；
 * - 状态有变化的资产跑一遍延续链（与中栏「切状态」同一条规则，避免两处行为不一致）。
 */
async function savePanelAssets(payload: {
  panelId: string
  bindings: LongProjectStoryboardAssetBinding[]
  mutedKeys: string[]
}) {
  const runId = currentRun.value?.id
  if (!runId) return
  await props.mutateLongProjectData((data) => {
    const run = (data.storyboardRuns ?? []).find((item) => item.id === runId)
    if (!run) return
    const target = run.panels.find((panel) => panel.id === payload.panelId)
    if (!target) return

    const nextKeys = new Set(payload.bindings.map(bindingIdentityKey))
    const mutedKeys = payload.mutedKeys.filter((key) => !nextKeys.has(key))
    const keyOf = (binding?: LongProjectStoryboardAssetBinding) => (binding ? bindingIdentityKey(binding) : '')
    const sameBindings = payload.bindings.length === target.assetBindings.length
      && payload.bindings.every((binding, index) => keyOf(target.assetBindings[index]) === bindingIdentityKey(binding))
    const sameMuted = (target.mutedBindingKeys ?? []).join('|') === mutedKeys.join('|')
    if (sameBindings && sameMuted) return

    // 只对「这一镜该资产只有一个状态」的情况做延续：多状态镜跟哪一条无从判断（与 reapplyVariantContinuation 的口径一致）
    const singleVariantOf = (bindings: LongProjectStoryboardAssetBinding[]) => {
      const map = new Map<string, string>()
      for (const binding of bindings) {
        if (!binding.assetId || !binding.visualVersionId) continue
        const count = bindings.filter((item) => item.assetId === binding.assetId).length
        if (count === 1) map.set(binding.assetId, binding.visualVersionId)
      }
      return map
    }
    const before = singleVariantOf(target.assetBindings)
    const after = singleVariantOf(payload.bindings)
    const changedStates = [...after].filter(([assetId, variantId]) => before.get(assetId) !== variantId)

    let nextPanels = run.panels.map((panel) => panel.id === payload.panelId
      ? { ...panel, assetBindings: payload.bindings, mutedBindingKeys: mutedKeys.length ? mutedKeys : undefined }
      : panel)
    for (const [assetId, variantId] of changedStates) {
      nextPanels = reapplyVariantContinuation(nextPanels, assetId, variantId, target.order, assets.value) ?? nextPanels
    }
    data.storyboardRuns = (data.storyboardRuns ?? []).map((item) =>
      item.id === run.id ? { ...item, panels: nextPanels, updatedAt: Date.now() } : item)
  })
  toast.success('本镜资产已更新')
}

// ========== 剧本行 ⇄ 分镜 同步（一行一页，没有 AI） ==========

/**
 * 分镜不再「生成」，而是**从剧本派生**：剧本一行 = 一页，`panel.content` 就是那一行原文。
 *
 * 三件事都不在 LLM 里做了：拆页（行就是页）、写画面语言（交给「提示词 → 批量推导画面」）、
 * 声明出场资产（绑定由文本扫描 + 手工勾选维护）。因此这里只有纯数据同步，没有任何模型调用。
 */

/** 同步进行中（防重入：剧本连续落库会连触发，避免叠着写）。 */
const scriptSyncBusy = ref(false)

/** 分镜完成后章节阶段只升不降（避免同步把已到资产/生图阶段的章节打回）。 */
function advanceStoryboardStage(node: LongProjectNode): LongProjectNode {
  return LONG_CHAPTER_STAGE_ORDER.indexOf(node.stage ?? 'empty') < LONG_CHAPTER_STAGE_ORDER.indexOf('storyboard-ready')
    ? { ...node, stage: 'storyboard-ready' as const, updatedAt: Date.now() }
    : { ...node, updatedAt: Date.now() }
}

/**
 * 剧本 → 分镜 单向同步：只写 `storyboardRuns.panels`，**绝不改剧本**（剧本是源）。
 * 认页规则见 `syncPanelsFromScript`：文本优先、行号兜底，所以插入/删除/改字都不会让已有成图错位。
 */
async function syncStoryboardFromScript(force = false) {
  const run = currentRun.value
  const chapter = currentChapter.value
  if (!run || !chapter || scriptSyncBusy.value) return
  // 剧本正在生成/导入：等它落定再同步，否则会把半截内容写成页
  if (scriptDoc.value?.status === 'running') return
  const content = scriptDoc.value?.content ?? ''
  if (!content.trim()) return
  const result = syncPanelsFromScript(readScriptLines(content), run.panels)
  const unchanged = result.panels.length === run.panels.length
    && result.panels.every((panel, index) => {
      const previous = run.panels[index]
      return previous && previous.id === panel.id && previous.content === panel.content && previous.scriptLine === panel.scriptLine
    })
  if (unchanged && !force) return
  scriptSyncBusy.value = true
  try {
    // 文本变过就必须重算绑定：出处对位是「由当前文本算出来的」，不跟着重算就会留下旧状态的参考图。
    // 顺序与 `useStoryboardOps.autoSyncBindings` 一致：先出处、再名字扫描兜底。
    const boundPanels = syncPanelsAutoBindings(
      result.panels,
      assetNameIndex.value,
      (asset) => defaultVariant(asset, chapter.id, chapterOrders.value),
      { evidenceRoster: buildEvidenceRoster(assets.value.map(toRaw), chapter.id) },
    )
    await props.mutateLongProjectData((data) => {
      data.storyboardRuns = (data.storyboardRuns ?? []).map((item) => item.id === run.id
        ? { ...item, panels: boundPanels, sourceContent: chapter.content ?? '', updatedAt: Date.now() }
        : item)
      data.nodes = (data.nodes ?? []).map((node) => node.id === chapter.id ? advanceStoryboardStage(node) : node)
    })
  } finally {
    scriptSyncBusy.value = false
  }
}

/**
 * 首次进入分镜页签：本章还没有分镜时按剧本行建一版；已有分镜走增量同步。
 * 剧本为空什么都不做 —— 空剧本不该产出一堆空页。
 */
async function ensureStoryboardFromScript() {
  const chapter = currentChapter.value
  if (!chapter) return
  if (scriptDoc.value?.status === 'running') return
  if (scriptSyncBusy.value) return
  const content = scriptDoc.value?.content ?? ''
  if (!content.trim()) {
    // 剧本被清空 → 分镜跟着清空，否则会留下一堆没有文本来源的页（成图不删，留作可恢复）
    const run = currentRun.value
    if (run?.panels.length) {
      await props.mutateLongProjectData((data) => {
        data.storyboardRuns = (data.storyboardRuns ?? []).map((item) => item.id === run.id
          ? { ...item, panels: [], updatedAt: Date.now() }
          : item)
      })
    }
    return
  }
  if (currentRun.value) { await syncStoryboardFromScript(); return }
  const lines = readScriptLines(content)
  if (!lines.length) return
  const result = syncPanelsFromScript(lines, [])
  // 首次建页也要按出处对位：常见顺序是「先确认资产提取 → 再进分镜页」，
  // 那时还没有 run，确认阶段无从回填；这一步不补，用户会看到全新分镜「已绑定 0 项」，
  // 还得再点一次「判定本镜资产」。口径与 `syncStoryboardFromScript` 完全一致：先出处、再名字扫描。
  const boundPanels = syncPanelsAutoBindings(
    result.panels,
    assetNameIndex.value,
    (asset) => defaultVariant(asset, chapter.id, chapterOrders.value),
    { evidenceRoster: buildEvidenceRoster(assets.value.map(toRaw), chapter.id) },
  )
  const now = Date.now()
  await props.mutateLongProjectData((data) => {
    data.storyboardRuns = [...(data.storyboardRuns ?? []), {
      id: uuidv4(), chapterId: chapter.id, sourceContent: chapter.content ?? '',
      modelId: '', templateId: '', prompt: '',
      status: 'completed' as const, panels: boundPanels,
      createdAt: now, updatedAt: now,
    }]
    data.nodes = (data.nodes ?? []).map((node) => node.id === chapter.id ? advanceStoryboardStage(node) : node)
  })
}

/** 剧本改过（改字 / 插入行 / 删除行 / 重新生成完成）→ 分镜跟着重建。 */
watch(
  () => [scriptDoc.value?.content, scriptDoc.value?.status, currentChapter.value?.id] as const,
  () => { void ensureStoryboardFromScript() },
  { immediate: true },
)

/** 整章画面描述手动导入（外部 AI 代跑「整章一次生成」后回贴）。 */
const promptImportVisible = ref(false)

/** 导入预览：按分镜标记对位，标出命中的镜号与方式。 */
function parsePromptImportPreview(content: string): { title: string; items: string[] } {
  const parsed = parseChapterPanelPrompts(content, panels.value.map((panel) => ({ id: panel.id, order: panel.order })))
  if (!parsed.entries.length) throw new Error('没有解析出任何分镜描述，请检查内容是否为空。')
  const head = parsed.mode === 'marked' ? `按 ## 分镜 N 对位到 ${parsed.entries.length} 个分镜` : `未找到分镜标记，按顺序对位到 ${parsed.entries.length} 个分镜（请核对序号）`
  const items = parsed.entries.map((entry) => `分镜 ${entry.order}：${entry.prompt.slice(0, 40)}${entry.prompt.length > 40 ? '…' : ''}`)
  if (parsed.missingOrders.length) items.push(`未对上（保持原样）：分镜 ${parsed.missingOrders.join('、')}`)
  return { title: head, items }
}

/** 确认导入整章画面描述：命中即覆盖描述，未命中的分镜保持原样。 */
const promptImportBusy = ref(false)

async function confirmPromptImport(content: string) {
  // 先点亮「导入中…」再让出一帧，随后才进入解析 + 批量写入 + 整章绑定同步的同步重活
  promptImportBusy.value = true
  await nextTick()
  let parsed: ReturnType<typeof parseChapterPanelPrompts>
  try {
    parsed = parseChapterPanelPrompts(content, panels.value.map((panel) => ({ id: panel.id, order: panel.order })))
    if (!parsed.entries.length) {
      toast.error('没有解析出任何分镜描述')
      return
    }
    await upsertArtworksBatch(parsed.entries.map((entry) => ({ panelId: entry.panelId, patch: { imagePrompt: entry.prompt, promptSource: 'manual' as const, promptStatus: 'done' as const } })))
    // 导入的外部描述同样是绑定依据（与推导路径同一口径）
    syncBindingsAfterPromptWrite(new Map(parsed.entries.map((entry) => [entry.panelId, entry.prompt])))
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '导入失败')
    return
  } finally {
    promptImportBusy.value = false
  }
  promptImportVisible.value = false
  toast[parsed.missingOrders.length ? 'warning' : 'success'](
    `已导入 ${parsed.entries.length} 个分镜的画面描述${parsed.missingOrders.length ? `，${parsed.missingOrders.length} 个未对上` : ''}`,
  )
}

// ========== 分镜结构操作（右键合并/拆分/复制/撤销） ==========

/** 批量推导 / 批量生图进行中时锁定结构操作，避免并发写入。 */
const opsLocked = computed(() => batchPromptBusy.value || batchGenBusy.value || castBusy.value)

const {
  panelMenu,
  mergeDialogVisible,
  splitDialogVisible,
  splitTargetPanel,
  storyboardUndoAvailable,
  storyboardUndoLabel,
  mergeSelectedPanels,
  deleteDialogVisible,
  deleteDialogContent,
  confirmDeletePanel,
  openPanelMenu,
  handlePanelMenuAction,
  undoStoryboardOp,
  applyMerge,
  applySplit,
  autoSyncBindings,
  reevaluatePromptStatus,
} = useStoryboardOps({
  mutateLongProjectData: props.mutateLongProjectData,
  notify: (type, message) => toast[type](message),
  currentRun,
  currentChapter,
  panelArtworks,
  artworkMap,
  assets,
  chapterOrders,
  opsLocked,
  // 结构操作（合并/拆分/删除）本质都是改剧本行，必须拿到当前剧本正文
  getScriptContent: () => scriptDoc.value?.content ?? '',
})

/** 左栏分镜右键：打开结构操作菜单。 */
function onPanelContextMenu(payload: { event: MouseEvent; panel: LongProjectStoryboardPanel }) {
  openPanelMenu(payload.event, payload.panel)
}

/**
 * 右栏「分镜内容」编辑保存：**写回剧本对应那一行**，同时更新这一页的 content。
 *
 * 两处必须一次 mutate 写下去（剧本 + 分镜）：否则剧本监听会再跑一遍同步，
 * 在「剧本已改、分镜未改」的中间态上用旧文本重建页。
 *
 * 绑定不再回写任何文本（分镜没有「出场资产：」行可写），行内容变了就按新文本重扫一次，
 * 人工勾选的绑定原样保留（`autoSyncBindings` 只增删 auto-text 来源）。
 */
function savePanelEdit(payload: PanelEditPayload) {
  const run = currentRun.value
  const chapter = currentChapter.value
  if (!run || !chapter) return
  const target = run.panels.find((panel) => panel.id === payload.panelId)
  if (!target) return
  const line = typeof target.scriptLine === 'number' ? target.scriptLine : Math.max(0, target.order - 1)
  const scriptContent = scriptDoc.value?.content ?? ''
  const nextScript = updateScriptLine(scriptContent, line, payload.text)
  const contentChanged = payload.text !== target.content
  const nextPanels = contentChanged
    ? autoSyncBindings(
        run.panels.map((panel) => panel.id === payload.panelId ? { ...panel, content: payload.text } : panel),
        chapter.id,
      )
    : run.panels
  void props.mutateLongProjectData((data) => {
    const nextScriptList = upsertScriptDoc(data.chapterScripts ?? [], chapter.id, nextScript)
    if (data.chapterScripts || nextScriptList.length) data.chapterScripts = nextScriptList
    data.storyboardRuns = (data.storyboardRuns ?? []).map((item) => item.id === run.id ? { ...item, panels: nextPanels, updatedAt: Date.now() } : item)
    if (contentChanged && (data.panelArtworks ?? []).some((item) => item.panelId === payload.panelId && item.imagePrompt?.trim())) {
      data.panelArtworks = (data.panelArtworks ?? []).map((item) => item.panelId === payload.panelId ? { ...item, promptStatus: reevaluatePromptStatus(item, true), updatedAt: Date.now() } : item)
    }
  })
}

/** 分镜数量变化（生成/合并/拆分/撤销）后钳制选中索引，避免越界。 */
watch(
  () => panels.value.length,
  (length) => {
    if (currentIndex.value >= length) currentIndex.value = Math.max(0, length - 1)
  },
)

/** 章节切换（主页面侧栏选章）：重置分镜选中索引，并把待落库的切图冲刷掉。 */
watch(chapterId, () => {
  currentIndex.value = 0
  flushSelectedImage()
})

// ========== 画面描述推导 ==========

/**
 * 模板解析：**本环节没有内置默认模板**（画面描述的拼法由用户自己的模板决定），
 * 空 id / 未命中一律返回 null，由弹窗与调用方提示「去新建模板」。
 */
function resolvePanelTemplate(templateId?: string): PromptTemplate | null {
  if (!templateId) return null
  return panelPromptTemplates.value.find((item) => item.id === templateId) ?? null
}

/** 整章一次生成模式的模板解析（panel-prompt-chapter）。 */
function resolveChapterTemplate(templateId?: string): PromptTemplate | null {
  if (!templateId) return null
  return chapterPanelPromptTemplates.value.find((item) => item.id === templateId) ?? null
}

/**
 * 一键新建画面描述模板：内容直接填入该类型的**推荐模板**，用户随后可在
 * 系统设置 → 提示词模板 里改；这样"模板"永远是用户自己的，而不是藏在代码里的内置文案。
 */
async function createPanelPromptTemplate(type: TemplateType): Promise<PromptTemplate | null> {
  const preset = RECOMMENDED_TEMPLATES[type]
  if (!preset) return null
  const now = Date.now()
  const all = await comicDb.getAllPromptTemplates()
  const maxOrder = all.length ? Math.max(...all.map((item) => item.sortOrder ?? 0)) : 0
  const template: PromptTemplate = {
    id: uuidv4(),
    name: preset.name,
    type,
    description: preset.description,
    content: preset.content,
    sortOrder: maxOrder + 1,
    createdAt: now,
    updatedAt: now,
  }
  const result = await comicDb.savePromptTemplate(template)
  if (!result?.success) {
    toast.error('模板创建失败')
    return null
  }
  emit('templates-changed')
  toast.success(`已新建模板「${template.name}」，可在系统设置 → 提示词模板 中编辑`)
  return template
}

/** 滑动窗口前文：前 K 镜 + 各自已推导描述（批量推导时随进度动态刷新）。 */
function prevEntriesOf(index: number): PrevPanelContextEntry[] {
  const start = Math.max(0, index - DEFAULT_PREV_PANEL_WINDOW)
  const entries: PrevPanelContextEntry[] = []
  for (let i = start; i < index; i++) {
    const panel = panels.value[i]
    if (!panel) continue
    entries.push({ panel, prompt: artworkMap.value.get(panel.id)?.imagePrompt ?? '' })
  }
  return entries
}

/**
 * 拼装单镜推导提示词；LLM 只负责纯画面内容，参考图与共用属性均在生图阶段动态拼接。
 */
function buildPromptForPanel(panel: LongProjectStoryboardPanel, index: number, template: PromptTemplate | null): string {
  if (!template) return ''
  return buildPanelPromptPrompt({
    templateContent: template.content,
    panel: toRaw(panel),
    chapterOutline: chapterOutline.value,
    prevEntries: prevEntriesOf(index),
    targetImageModel: imageModelName.value,
    // 资产名册：描述里必须写库里的规范名，否则生成完按名字绑定对不上（两个环节唯一的共享词汇）
    assets: toRaw(assets.value),
    glossaryPanels: panels.value.map(toRaw),
  })
}

/** 拼装「整章一次生成」提示词：只发送全章分镜内容；无模板返回空串。 */
function buildChapterPromptFor(template: PromptTemplate | null): string {
  if (!template) return ''
  const chapterPanels = panels.value.map(toRaw)
  return buildChapterPanelPromptPrompt({
    templateContent: template.content,
    panels: chapterPanels,
    targetImageModel: imageModelName.value,
    assets: toRaw(assets.value),
  })
}

/** 批量弹窗预览：首个分镜的拼装示例（批量始终全部重新推导）。 */
function buildBatchPromptPreview(template: PromptTemplate | null): string {
  if (!template || !panels.value.length) return ''
  return buildPromptForPanel(panels.value[0], 0, template)
}

/** 整章一次生成弹窗预览：全章提示词（不截断，完整展示模型将收到的内容）。 */
function buildChapterPromptPreview(template: PromptTemplate | null): string {
  if (!panels.value.length) return ''
  return buildChapterPromptFor(template)
}

/**
 * 逐镜批量复制时附加的输出格式要求 —— **只加在复制文本里，不写进模板**：
 * 内置调用是逐镜的、本就知道是哪一镜，不需要标记；写进模板反而污染内置输出。
 */
const COPY_FORMAT_NOTE = `【输出格式要求】
为每一镜各输出一段，逐镜之间用 ## 分镜 N 标题行分段；N 必须与上面的分镜序号一致，按序号递增，不遗漏、不新增、不打乱顺序。
每段只写该镜的纯画面内容：标题下面第一行「漫画版面：」，随后逐格用普通正文行「第1格：」「第2格：」组织（不要用 Markdown 标题），每格写「景别与镜头：」「画面内容：」「表现元素：」「文字元素：」；不要输出参考图清单、图号、共用属性或全局画风。`

/** 复制到外部 AI 的文本：整章一次 → 与内置调用完全一致；逐镜依次 → 全章逐镜拼接 + 输出格式要求。 */
function buildCopyText(template: PromptTemplate | null, source: 'per-panel' | 'chapter'): string {
  if (!template) return ''
  if (source === 'chapter') return buildChapterPromptFor(template)
  const parts = panels.value.map((panel, index) => `## 分镜 ${panel.order}\n${buildPromptForPanel(panel, index, template)}`)
  return [COPY_FORMAT_NOTE, ...parts].join('\n\n')
}

/** 单镜弹窗预览：当前分镜的最终提示词（可在弹窗内编辑）。 */
function buildSinglePromptPreview(template: PromptTemplate | null): string {
  if (!currentPanel.value) return ''
  return buildPromptForPanel(currentPanel.value, currentIndex.value, template)
}

/** 批量推导入口：按发送方式分流到「逐条发送（逐镜依次）」或「一次性发送（整章一次）」。 */
async function runBatchPrompts(options: { modelId: string; templateId: string; source?: 'per-panel' | 'chapter' }) {
  if (options.source === 'chapter') return runChapterPrompts(options)
  generalRunPrompts(options)
}

/** 逐条发送：按分镜顺序依次执行，每镜一次 LLM 调用，前文滑动窗口自动关联。始终全部重新推导（覆盖已有描述）。 */
async function generalRunPrompts(options: { modelId: string; templateId: string }) {
  const model = llmModels.value.find((item) => item.id === options.modelId)
  const template = resolvePanelTemplate(options.templateId)
  if (!model || !template) {
    toast.warning('请先选择一个「分镜画面描述」模板')
    return
  }
  const targets = panels.value.map((panel, index) => ({ panel, index }))
  if (!targets.length) {
    toast.warning('本章暂无分镜')
    return
  }
  promptModalVisible.value = false
  batchPromptBusy.value = true
  config.promptModelId = options.modelId
  config.promptTemplateId = options.templateId
  saveConfig()
  targets.forEach(({ panel }) => promptBusyIds.add(panel.id))
  let failed = 0
  for (const { panel, index } of targets) {
    try {
      await upsertArtwork(panel.id, { promptStatus: 'running' })
      const prompt = buildPromptForPanel(panel, index, template)
      const result = await inferPanelPrompt({ model: toRaw(model), prompt })
      await upsertArtwork(panel.id, { imagePrompt: result, promptSource: 'inferred', promptStatus: 'done' })
    } catch (error) {
      failed += 1
      console.error(`[分镜推导] 分镜${panel.order} 失败:`, error)
      await upsertArtwork(panel.id, { promptStatus: 'failed' })
    } finally {
      promptBusyIds.delete(panel.id)
    }
  }
  batchPromptBusy.value = false
  toast[failed ? 'warning' : 'success'](`推导完成：成功 ${targets.length - failed}，失败 ${failed}`)
}

/**
 * 整章一次：一次 LLM 调用产出全章各镜描述，按 `## 分镜 N` 标题分段对位写回。
 *
 * 与逐镜的差别：调用 1 次（快、便宜、上下文全局一致），但没有滑动窗口的「已生成描述」做
 * 连续性锚点，且长章可能被截断 / 模型漏段 —— 因此对位失败会逐条提示，未对上的镜保持原状、
 * 不覆盖已有描述，用户可直接改用逐镜模式只补这几镜。
 */
async function runChapterPrompts(options: { modelId: string; templateId: string }) {
  const model = llmModels.value.find((item) => item.id === options.modelId)
  const template = resolveChapterTemplate(options.templateId)
  if (!model || !template) {
    toast.warning('请先选择一个「分镜画面描述（整章一次生成）」模板')
    return
  }
  const targets = panels.value.map((panel) => ({ panel }))
  if (!targets.length) {
    toast.warning('本章暂无分镜')
    return
  }
  promptModalVisible.value = false
  batchPromptBusy.value = true
  config.promptModelId = options.modelId
  saveConfig()
  targets.forEach(({ panel }) => promptBusyIds.add(panel.id))
  try {
    const prompt = buildChapterPromptFor(template)
    const raw = await inferPanelPrompt({ model: toRaw(model), prompt })
    const parsed = parseChapterPanelPrompts(raw, panels.value.map((panel) => ({ id: panel.id, order: panel.order })))
    await upsertArtworksBatch([
      ...parsed.entries.map((entry) => ({ panelId: entry.panelId, patch: { imagePrompt: entry.prompt, promptSource: 'inferred' as const, promptStatus: 'done' as const } })),
      // 未对上的镜按失败标记（保留已有描述不动）
      ...parsed.missingOrders
        .map((order) => panels.value.find((item) => item.order === order)?.id)
        .filter((id): id is string => Boolean(id))
        .map((panelId) => ({ panelId, patch: { promptStatus: 'failed' as const } })),
    ])
    // 描述写完立刻回填绑定：描述里提到的资产才是真实出场，否则它们不进参考图清单
    syncBindingsAfterPromptWrite(new Map(parsed.entries.map((entry) => [entry.panelId, entry.prompt])))
    const ok = parsed.entries.length
    if (parsed.mode === 'sequential' && ok) {
      toast.info('模型未输出分镜标记，已按顺序对位，请逐镜核对')
    }
    toast[parsed.missingOrders.length ? 'warning' : 'success'](
      `整章推导完成：成功 ${ok}，未对上 ${parsed.missingOrders.length}`,
    )
  } catch (error) {
    console.error('[分镜推导] 整章生成失败:', error)
    toast.error(error instanceof Error ? error.message : '整章推导失败')
  } finally {
    targets.forEach(({ panel }) => promptBusyIds.delete(panel.id))
    batchPromptBusy.value = false
  }
}

/** 单镜推导：弹窗确认后执行（prompt 可在弹窗内编辑）。 */
async function runSinglePrompt(options: { modelId: string; templateId: string; prompt?: string }) {
  const panel = currentPanel.value
  const model = llmModels.value.find((item) => item.id === options.modelId)
  if (!panel || !model) return
  singleModalVisible.value = false
  config.promptModelId = options.modelId
  config.promptTemplateId = options.templateId
  saveConfig()
  promptBusyIds.add(panel.id)
  try {
    await upsertArtwork(panel.id, { promptStatus: 'running' })
    const prompt =
      options.prompt?.trim() || buildPromptForPanel(panel, currentIndex.value, resolvePanelTemplate(options.templateId))
    const result = await inferPanelPrompt({ model: toRaw(model), prompt })
    await upsertArtwork(panel.id, { imagePrompt: result, promptSource: 'inferred', promptStatus: 'done' })
    // 描述写完立刻回填绑定（与整章推导同一口径）
    syncBindingsAfterPromptWrite(new Map([[panel.id, result]]))
    toast.success('画面描述已生成')
  } catch (error) {
    console.error('[分镜推导] 单镜失败:', error)
    await upsertArtwork(panel.id, { promptStatus: 'failed' })
    toast.error(error instanceof Error ? error.message : '画面描述推导失败')
  } finally {
    promptBusyIds.delete(panel.id)
  }
}

/**
 * 保存候选提示词条。`prompt` 为 null 表示改的不是第 1 条（描述没变），
 * 只写候选条，**不动 imagePrompt** —— 否则切到一条空白候选会把描述清空。
 */
function savePromptEdit(prompt: string | null, slots: GenPromptSlot[], activeId: string) {
  const panel = currentPanel.value
  if (!panel) return
  const patch: Partial<LongProjectPanelArtwork> = { genPrompts: slots, activeGenPromptId: activeId }
  if (prompt !== null) {
    patch.imagePrompt = prompt
    patch.promptSource = 'manual'
    patch.promptStatus = 'done'
    // 描述变了 → 必须并入绑定扫描（「描述里提到的资产就是出场的资产」）。
    // 只改候选条开关 / 上传图时不能触发，那不是描述变更。
    syncBindingsAfterPromptWrite(new Map([[panel.id, prompt]]))
  }
  void upsertArtwork(panel.id, patch)
}

/** 候选条的结构变化（开关 / 增删条 / 上传图 / 切换选中）：只写候选条，**不动 imagePrompt**。 */
function updatePanelGenSlots(slots: GenPromptSlot[], activeId: string) {
  const panel = currentPanel.value
  if (!panel) return
  void upsertArtwork(panel.id, { genPrompts: slots, activeGenPromptId: activeId })
}

/**
 * 画面描述写入后的绑定同步：把最新描述并入扫描文本，重算整章绑定并一次性写回。
 *
 * 「描述里出现的资产就是画面上出场的资产」—— 推导（整章 / 单镜）、导入外部结果、人工编辑
 * 三条写描述的路径都必须走这里；否则这些资产只活在描述文本里，不进绑定、不进参考图清单，
 * 取图时凭空消失（左栏也看不到）。
 * 之所以同步**整章**而不是当前镜：绑定按镜顺序做状态延续，前一镜的变更会影响其后各镜。
 *
 * @param promptOverrides 本批刚写入的描述（panelId → imagePrompt）；artworkMap 刷新前也要能扫到
 */
function syncBindingsAfterPromptWrite(promptOverrides: Map<string, string>) {
  const run = currentRun.value
  const chapter = currentChapter.value
  if (!run || !chapter) return
  const scanPanels = run.panels.map((panel) => {
    // promptOverrides 是本批刚写入的最新描述（必然有效），优先级高于库里的；
    // 库里那一路必须过 bindingScanPrompt，过期描述不得进入绑定依据。
    const imagePrompt = promptOverrides.get(panel.id) ?? bindingScanPrompt(artworkMap.value.get(panel.id)) ?? panel.imagePrompt
    return imagePrompt === panel.imagePrompt ? panel : { ...panel, imagePrompt }
  })
  const syncedPanels = autoSyncBindings(scanPanels, chapter.id)
  const nextPanels = run.panels.map((original, index) => {
    const synced = syncedPanels[index]
    if (synced.assetBindings === scanPanels[index].assetBindings && synced.cells === scanPanels[index].cells) return original
    // imagePrompt 属于 panelArtworks：扫描时临时注入，落库只取绑定与格，避免双份存储
    return { ...original, assetBindings: synced.assetBindings, cells: synced.cells }
  })
  if (!nextPanels.some((panel, index) => panel !== run.panels[index])) return
  void props.mutateLongProjectData((data) => {
    data.storyboardRuns = (data.storyboardRuns ?? []).map((item) =>
      item.id === run.id ? { ...item, panels: nextPanels, updatedAt: Date.now() } : item)
  })
}

// ========== 分镜资产绑定判定（panel-cast） ==========
//
// 流水线顺序：资产提取 → **判定绑定**（这里）→ 推导画面。绑定不再是「画面描述里出现了什么名字」的
// 副产品，而是独立一次判定：拿本章名册问模型「这一镜画面里到底有谁、各是哪个状态」。
// 判定只写 `panel.assetBindings`（`matchSource: 'model'`），**不碰 imagePrompt**，因此不可能漏进生图正文。

const castModalVisible = ref(false)
const castSingleVisible = ref(false)

/** 名册每次执行现算：资产刚改过、刚提取完都能立刻生效。 */
function currentCastRoster() {
  return buildCastRoster(castRosterAssets.value)
}

/** 一批判定结果落库：与**库里最新**绑定合并，只替换 `matchSource: 'model'`（手工绑定保留）。 */
function applyCastPatches(patches: PanelCastPatch[]) {
  const run = currentRun.value
  if (!run || !patches.length) return Promise.resolve()
  const byPanelId = new Map(patches.map((patch) => [patch.panelId, patch.cast]))
  return props.mutateLongProjectData((data) => {
    data.storyboardRuns = (data.storyboardRuns ?? []).map((item) => {
      if (item.id !== run.id) return item
      return {
        ...item,
        panels: item.panels.map((panel) => {
          const cast = byPanelId.get(panel.id)
          if (!cast) return panel
          return { ...panel, assetBindings: mergeCastBindings(panel.assetBindings ?? [], cast) }
        }),
        updatedAt: Date.now(),
      }
    })
  })
}

/** 批量判定：是否只补「一个资产都没绑上」的镜（提取出处漏镜时的兜底，默认补全章）。 */
const castOnlyUnbound = ref(false)
/** 一个资产都没绑上的分镜数（决定补漏开关是否显示）。 */
const castUnboundCount = computed(() => findPanelsWithoutAssets(panels.value).length)

/**
 * 按出处重算本章绑定：清掉 AI 判定层（`model`）后，完全按资产出处重建。
 *
 * 判定的优先级高于出处是刻意的（它就是「觉得默认对位不准时重判一次」的工具），
 * 所以想退回出处结论必须**显式**清掉判定 —— 否则只能去重新确认一次本章资产，
 * 而那会连资产一起重建，代价大得多。手选绑定（`manual`）不动。
 */
async function reapplyEvidenceBindings() {
  const chapter = currentChapter.value
  if (!chapter) return
  let cleared = 0
  let total = 0
  let sceneEmpty: number[] = []
  await props.mutateLongProjectData((data) => {
    const run = (data.storyboardRuns ?? []).find((item) => item.chapterId === chapter.id)
    if (!run) return
    cleared = run.panels.reduce(
      (sum, panel) => sum + (panel.assetBindings ?? []).filter((binding) => binding.matchSource === 'model').length,
      0,
    )
    total = run.panels.length
    const nextPanels = syncPanelsAutoBindings(
      resetModelBindings(run.panels),
      buildAssetNameIndex(data.assets ?? []),
      (asset) => defaultVariant(asset, chapter.id, chapterOrders.value),
      { evidenceRoster: buildEvidenceRoster(data.assets ?? [], chapter.id) },
    )
    // 场景只绑出处写到的分镜，缺口必须报出来，否则用户只会觉得「场景怎么没了」
    sceneEmpty = findPanelsWithoutScene(nextPanels, data.assets ?? [])
    data.storyboardRuns = (data.storyboardRuns ?? []).map((item) =>
      item.id === run.id ? { ...item, panels: nextPanels, updatedAt: Date.now() } : item)
  })
  toast.success(`已按出处重算 ${total} 镜绑定${cleared ? `（清掉 ${cleared} 条 AI 判定）` : ''}`)
  if (sceneEmpty.length) {
    const head = sceneEmpty.slice(0, 12).join('、')
    toast.warning(`有 ${sceneEmpty.length} 个分镜没有场景参考图（第 ${head}${sceneEmpty.length > 12 ? '…' : ''} 镜）：场景出处没写到的分镜不会自动补，补出处再重算，或对这几镜跑「重判绑定」`)
  }
}

const castRun = usePanelCastRun({
  resolveRoster: () => currentCastRoster(),
  resolveFallbackVariant: (asset) => defaultVariant(asset, chapterId.value, chapterOrders.value),
  applyCast: applyCastPatches,
})
const { busy: castBusy, done: castDone, total: castTotal } = castRun

const castBatchTitle = computed(() => {
  if (!panels.value.length) return '本章暂无分镜'
  if (!castRosterAssets.value.length) return '本章还没有可用资产，先去「资产」页签提取'
  return `重判全章绑定：拿本章资产名册再判一遍每一镜的资产与视觉状态（每 ${DEFAULT_CAST_BATCH_SIZE} 镜一批，只写绑定、不改画面描述；手工绑定保留）。`
    + '默认绑定已经按资产提取时记下的「出处」自动完成，这里用于分镜大改之后、或觉得默认绑定不准时重判。'
})

/** 本镜已绑定条数（底部提示；绑定明细在中栏「资产」页签改）。 */
const currentPanelCastCount = computed(() => currentPanel.value?.assetBindings?.length ?? 0)

/** 判定模板解析（panel-cast）：没建过就返回 null，由弹窗提示新建。 */
function resolveCastTemplate(templateId?: string): PromptTemplate | null {
  if (!templateId) return null
  return castTemplates.value.find((item) => item.id === templateId) ?? null
}

function buildCastPromptFor(template: PromptTemplate | null, targets: CastTargetPanel[], prevBindings?: LongProjectStoryboardAssetBinding[]) {
  if (!template || !targets.length) return ''
  return buildPanelCastPrompt({
    templateContent: template.content,
    roster: currentCastRoster(),
    targets,
    prevCastText: prevBindings?.length ? formatCastBindings(prevBindings) : undefined,
    analysisText: chapterOutline.value,
  })
}

/** 批量预览：首批（与执行时第一批完全同源，含「只补空镜」筛选）。 */
function buildBatchCastPromptPreview(template: PromptTemplate | null): string {
  const ordered = [...panels.value].sort((left, right) => left.order - right.order)
  const targets = buildCastTargets(ordered)
  const boundOrders = new Set(
    ordered
      .filter((panel) => (panel.assetBindings ?? []).some((binding) => binding.assetId || binding.assetName))
      .map((panel) => panel.order),
  )
  const scoped = castOnlyUnbound.value
    ? targets.filter((target) => !boundOrders.has(target.panel.order))
    : targets
  return buildCastPromptFor(template, scoped.slice(0, DEFAULT_CAST_BATCH_SIZE))
}

/** 单镜预览：上下文按全章切（只挑出当前这一镜）。 */
function buildSingleCastPromptPreview(template: PromptTemplate | null): string {
  const panel = currentPanel.value
  if (!panel) return ''
  const ordered = [...panels.value].sort((left, right) => left.order - right.order)
  const target = buildCastTargets(ordered).find((item) => item.panel.id === panel.id)
  return target ? buildCastPromptFor(template, [target]) : ''
}

function reportCastResult(result: PanelCastRunResult) {
  const scope = result.total === 1 ? '本镜' : '全章'
  const dropped = result.issues.length
  const message = `${scope}判定完成：成功 ${result.done} 镜，未判定 ${result.failed} 镜${dropped ? `，丢弃 ${dropped} 条（名册外／证据对不上）` : ''}`
  if (!result.done) toast.error(message)
  else if (result.failed || dropped) toast.warning(message)
  else toast.success(message)
}

/** 批量判定：整章分批（每批 15 镜），跨批保留上一镜的状态延续。`onlyUnbound` = 只补没有资产的镜。 */
async function runBatchCast(options: { modelId: string; templateId: string; onlyUnbound?: boolean }) {
  const model = llmModels.value.find((item) => item.id === options.modelId)
  const template = resolveCastTemplate(options.templateId)
  if (!model || !template) {
    toast.warning('请先选择一个「分镜资产绑定」模板')
    return
  }
  if (!castRosterAssets.value.length) {
    toast.warning('本章还没有可用资产，先去「资产」页签提取')
    return
  }
  const targets = panels.value.length
  if (!targets) {
    toast.warning('本章暂无分镜')
    return
  }
  castModalVisible.value = false
  config.castModelId = options.modelId
  config.castTemplateId = options.templateId
  saveConfig()
  const result = await castRun.run({
    model: toRaw(model),
    templateContent: template.content,
    panels: panels.value,
    analysisText: chapterOutline.value,
    onlyUnbound: options.onlyUnbound === true && castUnboundCount.value > 0,
  })
  reportCastResult(result)
}

/** 单镜判定：弹窗里的 prompt 可改（单镜唯一允许手改的路径）。 */
async function runSingleCast(options: { modelId: string; templateId: string; prompt?: string }) {
  const panel = currentPanel.value
  const model = llmModels.value.find((item) => item.id === options.modelId)
  const template = resolveCastTemplate(options.templateId)
  if (!panel || !model || !template) return
  if (!castRosterAssets.value.length) {
    toast.warning('本章还没有可用资产，先去「资产」页签提取')
    return
  }
  castSingleVisible.value = false
  config.castModelId = options.modelId
  config.castTemplateId = options.templateId
  saveConfig()
  const result = await castRun.run({
    model: toRaw(model),
    templateContent: template.content,
    panels: panels.value,
    analysisText: chapterOutline.value,
    panelId: panel.id,
    promptOverride: options.prompt,
  })
  reportCastResult(result)
}

/**
 * 对本章重新执行确定性资产扫描，并写回自动补齐后的格级、页级绑定。
 * 扫描时带上画面描述；当前镜优先使用输入框草稿，避免自动保存窗口造成漏扫。
 */
async function repairCurrentPanelBindings(prompt: string) {
  const run = currentRun.value
  const panel = currentPanel.value
  const chapter = currentChapter.value
  if (!run || !panel || !chapter || repairBindingsBusy.value) return

  repairBindingsBusy.value = true
  try {
    const scanPanels = run.panels.map((item) => ({
      ...item,
      imagePrompt: item.id === panel.id
        ? prompt
        : bindingScanPrompt(artworkMap.value.get(item.id)) ?? item.imagePrompt,
    }))
    const syncedPanels = autoSyncBindings(scanPanels, chapter.id)
    const nextPanels = run.panels.map((original, index) => {
      const synced = syncedPanels[index]
      if (synced.assetBindings === scanPanels[index].assetBindings && synced.cells === scanPanels[index].cells) return original
      return { ...original, assetBindings: synced.assetBindings, cells: synced.cells }
    })
    if (nextPanels.some((item, index) => item !== run.panels[index])) {
      await props.mutateLongProjectData((data) => {
        const targetRun = (data.storyboardRuns ?? []).find((item) => item.id === run.id)
        if (!targetRun) return
        targetRun.panels = nextPanels
        targetRun.updatedAt = Date.now()
      })
    }

    const repairedPanel = nextPanels.find((item) => item.id === panel.id)
    const issues = repairedPanel
      ? auditPanelAssetBindings({ ...repairedPanel, imagePrompt: prompt }, assetNameIndex.value)
      : []
    if (!issues.length) {
      toast.success('资产绑定已重新检查并补齐')
      return
    }

    const labels = formatPanelBindingAuditIssues(issues).join('、')
    const needsVariant = issues.some((issue) => issue.reason === 'missing-variant')
    toast.warning(
      needsVariant
        ? `重新检查后仍需确认：${labels}。中栏资产区已列出待核对项，点一下即可补绑`
        : `重新检查后仍需确认：${labels}。中栏资产区可逐项处理`,
    )
  } catch (error) {
    console.error('[资产绑定] 重新检查失败:', error)
    toast.error(error instanceof Error ? error.message : '资产绑定重新检查失败')
  } finally {
    repairBindingsBusy.value = false
  }
}

// ========== 生图 ==========

/** 开始某镜生图：点亮渲染层标记，并在数据里补一个 running（供刷新/其他视图兜底）。 */
function beginPanelGeneration(panelId: string) {
  runningPanelIds.add(panelId)
  patchArtworkInMemory(panelId, { genStatus: 'running' })
}

/**
 * 结束某镜生图：撤掉渲染层标记，并把数据里残留的 running 还原成进入前的状态。
 * 生图的所有出口（成功 / 失败 / 参数校验不通过）都必须走这里，否则「生图中」会挂住。
 */
function endPanelGeneration(panelId: string, prevStatus: LongProjectPanelArtwork['genStatus']) {
  runningPanelIds.delete(panelId)
  if (artworkMap.value.get(panelId)?.genStatus === 'running') {
    patchArtworkInMemory(panelId, { genStatus: prevStatus })
  }
}

/** 单镜生图：运行时动态拼接共用属性、参考图定义与纯画面描述。 */
async function generatePanelImage(
  panel: LongProjectStoryboardPanel,
  // 用运行时结构而非完整清单：按某条提示词裁剪过的是 RuntimeRefManifest（少 key / image 两个字段）。
  // `description` 是本次要发的候选条正文；不传才回落到 `imagePrompt`（第 1 条）。
  // `skipAudits` 给单图调整用：那次请求**故意不带**项目参考图，绑定审计与缺图体检都不适用。
  options: { manifest?: RuntimeRefManifest; extras?: Array<{ image: string; label: string }>; attachShared?: boolean; description?: string; skipAudits?: boolean } = {},
): Promise<boolean> {
  // 先点亮「生图中」再进入补绑 / 体检 / 拼提示词等同步重活：这些活儿在分镜多时要跑好几秒，
  // 放在设置 running 之后会让 loading 迟迟不出现（用户感觉点了没反应）。
  // 「生图中」的权威来源是渲染层的 runningPanelIds（见 isPanelGenerating）——数据里的 running
  // 会被任何一次落库整体替换冲掉，只作兜底。
  const prevStatus = artworkMap.value.get(panel.id)?.genStatus ?? 'none'
  beginPanelGeneration(panel.id)
  await nextTick()
  // 生图前最后一次确定性补绑，防止旧分镜或外部导入绕过保存事件留下漏绑。
  let effectivePanel = panel
  const chapter = currentChapter.value
  const run = currentRun.value
  if (chapter && run) {
    const syncedPanels = autoSyncBindings(run.panels, chapter.id)
    const syncedPanel = syncedPanels.find((item) => item.id === panel.id)
    if (syncedPanel) {
      effectivePanel = syncedPanel
      if (syncedPanels.some((item, index) => item !== run.panels[index])) {
        await props.mutateLongProjectData((data) => {
          const targetRun = (data.storyboardRuns ?? []).find((item) => item.id === run.id)
          if (targetRun) {
            targetRun.panels = syncedPanels
            targetRun.updatedAt = Date.now()
          }
        })
      }
    }
  }
  const artwork = artworkMap.value.get(panel.id)
  // 单图调整刻意**不发**项目参考图（只有当前图 / 上一结果图 / 自传图），
  // 所以绑定审计与缺图体检都不适用 —— 它们会拿画面描述里的资产名去要求"必须有对应参考图"。
  if (!options.skipAudits) {
    const scanPrompt = bindingScanPrompt(artwork)
    // 实际要发的正文优先：候选条正文不等于 imagePrompt（imagePrompt 只承载第 1 条）。
    const scanText = options.description ?? scanPrompt
    const bindingIssues = auditPanelAssetBindings(
      scanText ? { ...effectivePanel, imagePrompt: scanText } : effectivePanel,
      assetNameIndex.value,
    )
    if (bindingIssues.length) {
      const labels = formatPanelBindingAuditIssues(bindingIssues).join('、')
      toast.warning(`本镜资产绑定需要确认：${labels}。中栏资产区可逐项处理`)
      endPanelGeneration(panel.id, prevStatus)
      return false
    }
    // 缺参考图：**只提示、不拦截**。资产图常排在分镜图之后生成，硬拦会把「资产图排队中」这种
    // 正常中间态锁死（参见 PromptRunBar 硬锁的历史教训）；但必须让用户知道这一镜会少发哪几张图，
    // 否则出图后才发现「这个角色跟别的不一样」，返工成本更高。
    const refIssues = auditPanelRefReadiness(effectivePanel, assets.value)
    if (refIssues.length) {
      toast.warning(`本镜缺参考图：${formatPanelRefReadinessIssues(refIssues).join('、')}。这些图不会被发出，模型会自由发挥，建议先去资产工作台生成`)
    }
  }
  const description = (options.description ?? artwork?.imagePrompt)?.trim()
  if (!description) {
    toast.warning('请先推导或编辑画面描述')
    endPanelGeneration(panel.id, prevStatus)
    return false
  }
  const manifest = options.manifest && effectivePanel === panel ? options.manifest : refManifestOf(effectivePanel)
  const extras = options.extras ?? []
  // 图片顺序、图号定义与最终提示词在同一步生成，资产/共用属性变化后自动同步。
  // attachShared=false 时清单里已没有共用属性图，这里也**不能**再拼前置/后置文字，否则提示词会
  // 指向一批根本没发出去的图。
  const prompt = composeFinalPrompt(description, sharedBlocks.value, manifest, extras, { attachShared: options.attachShared })
  const referenceImages = [...manifest.images, ...extras.map((entry) => entry.image)]
  const model = imageModels.value.find((item) => item.id === config.imageModelId)
  if (!model) {
    toast.error('请先在顶部绘图配置中选择生图模型')
    endPanelGeneration(panel.id, prevStatus)
    return false
  }
  if (!model.apiKey) {
    toast.error('请先在系统设置中配置该模型的 API Key')
    endPanelGeneration(panel.id, prevStatus)
    return false
  }
  try {
    const result = await imageGenerationService.generateWithModel(
      toRaw(model),
      prompt,
      referenceImages,
      config.aspectRatio,
      config.resolution,
      config.quality,
      undefined,
      undefined,
      undefined,
      undefined,
      { source: 'comic-storyboard', projectId: props.projectId },
    )
    if (result.success && result.imageUrl) {
      const latest = artworkMap.value.get(panel.id)
      const patch: Partial<LongProjectPanelArtwork> = {
        generatedImageIds: [...(latest?.generatedImageIds ?? []), result.imageUrl],
        // 生成即显示即使用：新图直接成为当前成图（多张时悬停可切回旧图）
        selectedImageId: result.imageUrl,
        genStatus: 'done',
      }
      // 新图就是新的选中图：把切图覆盖清掉，否则它会用"更高优先级"把新图盖回旧的那张
      selectedImageOverlay.delete(panel.id)
      pendingSelectedImages.delete(panel.id)
      // 先把结果落进内存并撤掉「生图中」：用户**立刻**看到新图，不再干等下面这次整库写盘
      //（长篇项目一次写盘实测数秒，这段时间图已经在手上了，没理由还让界面转圈）。
      patchArtworkInMemory(panel.id, patch)
      endPanelGeneration(panel.id, prevStatus)
      try {
        await upsertArtwork(panel.id, patch)
      } catch (error) {
        // 写盘失败必须回滚内存，否则就是「界面上有图、库里没有」的假保存
        patchArtworkInMemory(panel.id, {
          generatedImageIds: latest?.generatedImageIds,
          selectedImageId: latest?.selectedImageId,
          genStatus: prevStatus,
        })
        console.error('[分镜生图] 结果写盘失败:', error)
        toast.error('图片已生成但保存失败，退出后会丢失，请重试')
        return false
      }
      // 图已到手也落库了：此时才提示「参考图可能没被网关识别」，不打断也不回滚
      notifyGenWarning(toast, result.warning)
      return true
    }
    endPanelGeneration(panel.id, prevStatus)
    await upsertArtwork(panel.id, { genStatus: 'failed' })
    toast.error(result.error || '生成失败')
  } catch (error) {
    console.error('[分镜生图] 失败:', error)
    endPanelGeneration(panel.id, prevStatus)
    await upsertArtwork(panel.id, { genStatus: 'failed' })
    toast.error(error instanceof Error ? error.message : '生成失败')
  }
  return false
}

/**
 * 批量生图：**并行**执行，结果进入各分镜候选区。
 *
 * 并发数取 `config.concurrency`（缺省 4，上限为目标数）。为什么敢并发：
 * - 参考图清单、拼提示词、补绑都是**按镜纯计算**，镜与镜之间没有共享可变状态；
 * - 落库走 `mutateLongProjectData` 的串行队列，且每镜写的是各自 `panelId` 的 artwork，
 *   同一轮事件循环里排队的多条 mutate 还会合批成一次全量写盘（不会产生写覆盖）；
 * - 「生图中」的权威状态是渲染层的 `runningPanelIds`（按 panelId），并行互不干扰。
 *
 * 取消语义：**不再发新请求**，已经在跑的那几张允许自然完成（中断只会白花一次调用费）。
 */
async function runBatchGen() {
  if (batchGenBusy.value || !genTargets.value.length) return
  batchGenBusy.value = true
  batchGenCancelled = false
  batchGenDone.value = 0
  // 必须先快照：genTargets 依赖 genStatus / selectedImageId，出图中会实时缩水。
  const queue = [...genTargets.value]
  batchGenTotal.value = queue.length
  saveConfig()
  // 并发数：项目级绘图配置里的 `concurrency`（缺省 15），且不超过待生成镜数；设 1 可退回串行
  const limit = resolveBatchConcurrency(imageGenConfig.value, queue.length)
  let failed = 0
  const runOne = async (panel: LongProjectStoryboardPanel) => {
    // 每镜各用**它自己记住的那条**提示词（开关与正文），不在批量弹窗里再统一选一次。
    const slot = resolveActiveGenSlot(artworkMap.value.get(panel.id))
    const manifest = slotRefManifest(refManifestOf(panel), {
      attachShared: slotAttachShared(slot),
      useAssetRefs: slotUseAssetRefs(slot),
    })
    const ok = await generatePanelImage(panel, {
      manifest,
      attachShared: slotAttachShared(slot),
      description: slot.text,
    })
    if (!ok) failed += 1
    batchGenDone.value += 1
  }
  /** 固定数量的工人从队列里抢活：谁先出图谁接下一镜，不用等最慢的那张。 */
  const worker = async () => {
    while (queue.length) {
      if (batchGenCancelled) return
      const panel = queue.shift()
      if (!panel) return
      await runOne(panel)
    }
  }
  await Promise.all(Array.from({ length: limit }, () => worker()))
  batchGenBusy.value = false
  if (batchGenCancelled) toast.info(`已取消批量生图（完成 ${batchGenDone.value}/${batchGenTotal.value}）`)
  else toast[failed ? 'warning' : 'success'](`批量生图完成：成功 ${batchGenDone.value - failed}，失败 ${failed}`)
}

function cancelBatchGen() {
  batchGenCancelled = true
}

// ========== 单图调整弹窗（AI 调整 / 自由编辑） ==========

const imageAdjustVisible = ref(false)

/**
 * 上一个分镜的全部成图：本镜只有一张图时，「上一结果图」用它填候选池。
 * 按 run 里的顺序取前一个（不按 order 算，避免跳号/临时目录导致差一格）。
 *
 * 把**它当前选中的那张排到最后**：弹窗默认选池子末尾，这样默认仍是「上一个分镜的当前成图」，
 * 但用户能往左翻到它更早的版本。
 */
const previousPanelImages = computed(() => {
  const panel = currentPanel.value
  const panels = currentRun.value?.panels ?? []
  const index = panel ? panels.findIndex((item) => item.id === panel.id) : -1
  if (index <= 0) return []
  const art = artworkMap.value.get(panels[index - 1].id)
  const list = [...(art?.generatedImageIds ?? [])]
  const selected = art?.selectedImageId
  if (!selected || !list.includes(selected)) return list
  return [...list.filter((url) => url !== selected), selected]
})

/** 打开弹窗：没有成图时先提示，弹窗里没有可调整的基准是空壳。 */
function openImageAdjust() {
  if (!currentPanel.value) return
  if (!(currentArtwork.value?.generatedImageIds?.length ?? 0)) {
    toast.warning('本镜还没有成图，先生成一张再调整')
    return
  }
  imageAdjustVisible.value = true
}

/** 弹窗里切图：与中栏左右切图同一套「覆盖 + 攒批落库」机制，不逐次写库。 */
function selectPanelImage(url: string) {
  const panel = currentPanel.value
  if (!panel || !url) return
  selectedImageOverlay.set(panel.id, url)
  pendingSelectedImages.set(panel.id, url)
  scheduleSelectedImageFlush()
}

/**
 * AI 调整：把「调整要求」拼在提示词条正文之后发一次图生图。
 *
 * - 附加参考图（当前图 / 上一版 / 本次上传）只作用于这一次请求，**不写回提示词条**；
 * - 审计文本用提示词条正文而不是拼了要求的正文 —— 要求里常出现资产名（"把苏梨的衣服改成白色"），
 *   拿它去做绑定扫描会误报「漏绑」并直接拦掉生成。
 */
async function runAdjustedGenerate(payload: PanelAdjustPayload) {
  const panel = currentPanel.value
  if (!panel) return
  // 评论段（【标注评论】）作为第三段拼在「【本次调整要求】」之后 —— 它不在输入框里，
  // 由弹窗单独传过来（输入框里只是只读标记，用户改不了）。
  // payload.currentImage 已经是合成好的「原图 + 标注」副本，这里不需要知道标注的存在。
  const description = buildAdjustDescription(payload.baseDescription, payload.instruction, payload.annotationNote ?? '')
  if (!description) {
    toast.warning('请先填写调整要求')
    return
  }
  // 发哪两张由弹窗决定：用户在参考图行左右翻到哪张，就是哪张（含本镜更早的版本 / 上一分镜的图）
  const extras = buildAdjustExtras({
    current: payload.currentImage,
    previous: payload.previousImage,
    previousIsOtherPanel: payload.previousIsOtherPanel,
    uploads: payload.uploads,
    // 说明段可以不发，但合成图上的框线依然存在 —— 参考图说明必须继续警告别画进成图
    annotated: Boolean(payload.annotated),
  })
  // 调整只发这几张：**不带**项目里的资产图与共用属性图（清单给空、attachShared 关掉），
  // 所以生图前的绑定审计 / 缺图体检也一并跳过 —— 那两项针对的是被刻意排除的那批图。
  await generatePanelImage(panel, {
    manifest: { images: [], entries: [] },
    extras,
    attachShared: false,
    description,
    skipAudits: true,
  })
}

/**
 * 自由编辑「保存为副本」：编辑结果作为**新的一张**追加并选中，原图保留。
 * 与生图结果同一条落库路径（内存先生效、再写库、失败回滚）。
 */
async function saveEditedPanelImage(dataUrl: string) {
  const panel = currentPanel.value
  if (!panel || !dataUrl) return
  const latest = artworkMap.value.get(panel.id)
  const patch: Partial<LongProjectPanelArtwork> = {
    generatedImageIds: [...(latest?.generatedImageIds ?? []), dataUrl],
    selectedImageId: dataUrl,
    genStatus: 'done',
  }
  // 新图就是选中图：清掉切图覆盖，否则它会用更高优先级把新图盖回旧的
  selectedImageOverlay.delete(panel.id)
  pendingSelectedImages.delete(panel.id)
  patchArtworkInMemory(panel.id, patch)
  try {
    await upsertArtwork(panel.id, patch)
    toast.success('已保存为副本，原图保留')
  } catch (error) {
    patchArtworkInMemory(panel.id, {
      generatedImageIds: latest?.generatedImageIds,
      selectedImageId: latest?.selectedImageId,
    })
    console.error('[单图调整] 保存失败:', error)
    toast.error('编辑结果保存失败，请重试')
  }
}

/** 右栏「单独生成」：按当前选中条的正文与开关发送，正文来自候选条本身。 */
async function runSingleGenerate(prompt: string, refConfig: PanelRefConfig) {
  const panel = currentPanel.value
  if (!panel) return
  const extras: Array<{ image: string; label: string }> = []
  const generatedImage = currentArtwork.value?.selectedImageId ?? currentArtwork.value?.generatedImageIds?.at(-1)
  if (refConfig.useGeneratedImage && generatedImage) extras.push({ image: generatedImage, label: '本镜上一版结果图，用于构图与连续性参考' })
  refConfig.customImages.forEach((image, index) => extras.push({ image, label: `自定义参考图 ${index + 1}` }))
  // 按这条提示词自己的开关裁剪清单并重编图号，保证「预览看到的」与「这次真发的」完全一致。
  const manifest = slotRefManifest(refManifestOf(panel), {
    attachShared: refConfig.attachShared,
    useAssetRefs: refConfig.useAssetRefs,
  })
  // ⚠️ 这里**不回写 imagePrompt**：它恒等于第 1 条，用候选条 2 生成时回写会把描述替换掉。
  // 候选条正文在右栏编辑时就已落库，直接用传进来的正文拼即可。
  await generatePanelImage(panel, {
    manifest,
    extras,
    attachShared: refConfig.attachShared,
    description: prompt,
  })
}

/**
 * 导出发布：跳到独立的「导出发布」页（与短篇同款模式）。
 *
 * 以前是在这里循环 `downloadSingle`：没有预览、不能加水印/页码、也没法统一处理参数 ——
 * 成图几十上百张时，用户需要先看整册、定一遍处理参数，再一次性产出。
 * 页面对应路由 `/comic/long-export/:projectId`，**跨章节**汇总全部已采纳成图。
 *
 * 项目页由 ComicLayout 的 keep-alive 缓存（`ComicLongProject`）：跳过去再回来不会卸载本页，
 * 顶栏操作区这个 Teleport 的目标容器也就不会先被拆掉，章节 / 页签 / 分镜阶段都原样保留。
 */
function openExportPage() {
  if (!completedCount.value) {
    toast.warning('还没有已采纳的成图')
    return
  }
  void router.push(`/comic/long-export/${props.projectId}`)
}

// ========== 成图切换与删除（显示哪张就用哪张，导出即当前显示张） ==========

/** 切图落库的合并窗口：停手 600ms 后写入，连点箭头期间一次都不写。 */
const SELECTED_IMAGE_FLUSH_DELAY = 600

function scheduleSelectedImageFlush() {
  if (selectedImageFlushTimer) clearTimeout(selectedImageFlushTimer)
  selectedImageFlushTimer = setTimeout(flushSelectedImage, SELECTED_IMAGE_FLUSH_DELAY)
}

/** 把攒下的切图一次性落库（定时器触发；切镜 / 离开页面时也会强制冲刷）。 */
function flushSelectedImage() {
  if (selectedImageFlushTimer) {
    clearTimeout(selectedImageFlushTimer)
    selectedImageFlushTimer = null
  }
  if (!pendingSelectedImages.size) return
  const entries = [...pendingSelectedImages]
  pendingSelectedImages.clear()
  // 同一轮里的多次写会由持久化层合并成一次整库写盘
  for (const [panelId, imageId] of entries) {
    void upsertArtwork(panelId, { selectedImageId: imageId }).catch((error: unknown) => {
      console.error('[分镜切图] 落库失败:', error)
      toast.error('切换的成图没能保存，退出后会回到上一张')
    })
  }
}

/**
 * 切换成图：方向 -1 上一张 / 1 下一张（循环）。
 *
 * **切换只改内存显示**（selectedImageOverlay），立刻生效、不等写盘；落库合并到停手之后一次。
 * 这样连续浏览多张时既不会每次卡住一两秒，也不会因为写盘回包把选择打回旧值。
 */
function switchPanelImage(direction: -1 | 1) {
  const panel = currentPanel.value
  const artwork = currentArtwork.value
  const list = artwork?.generatedImageIds ?? []
  if (!panel || !artwork || list.length < 2) return
  const index = artwork.selectedImageId ? Math.max(0, list.indexOf(artwork.selectedImageId)) : 0
  const next = list[(index + direction + list.length) % list.length]
  selectedImageOverlay.set(panel.id, next)
  pendingSelectedImages.set(panel.id, next)
  scheduleSelectedImageFlush()
}

/** 删除当前显示的成图（PanelPreview 内已弹窗确认）。 */
function deleteCurrentGenImage() {
  const panel = currentPanel.value
  const artwork = currentArtwork.value
  if (!panel || !artwork?.selectedImageId) return
  removeGenImage((artwork.generatedImageIds ?? []).indexOf(artwork.selectedImageId))
}

/** 删除指定生成图；被删的是显示图时回落到剩余第一张，删空则回到未生成状态。 */
function removeGenImage(index: number) {
  const panel = currentPanel.value
  const artwork = currentArtwork.value
  if (!panel || !artwork || index < 0) return
  const selected = artwork.selectedImageId
  const next = (artwork.generatedImageIds ?? []).filter((_, i) => i !== index)
  const patch: Partial<LongProjectPanelArtwork> = { generatedImageIds: next }
  if (selected && !next.includes(selected)) {
    if (next.length) patch.selectedImageId = next[0]
    else {
      patch.selectedImageId = undefined
      patch.genStatus = 'none'
    }
    // 删掉的正是当前显示的那张：切图覆盖与待落库的切图都指向它，必须一起清掉，
    // 否则界面会去显示一张已经不在列表里的图（或把它又写回库）
    selectedImageOverlay.delete(panel.id)
    pendingSelectedImages.delete(panel.id)
  }
  void upsertArtwork(panel.id, patch)
}

// ========== 大图预览 ==========

/** 预览里是否提供「删除」：分镜自己的成图可删；中栏底部只是**查看资产图**（图由资产页维护），不给删。 */
const previewRemovable = ref(true)

/** 可切换的分镜：只算已有成图的 —— 翻到空分镜只会得到一张黑屏。 */
const previewablePanels = computed(() =>
  panels.value.filter((panel) => (artworkMap.value.get(panel.id)?.generatedImageIds?.length ?? 0) > 0),
)

/** 预览里 ↑/↓ 的序号：只在查看分镜成图时给值（存量一致的资产图预览视为没有上级条目）。 */
const previewEntryTotal = computed(() => (previewAsPanel.value ? previewablePanels.value.length : 0))
const previewEntryIndex = computed(() => {
  if (!previewAsPanel.value) return -1
  const panel = currentPanel.value
  return panel ? previewablePanels.value.findIndex((item) => item.id === panel.id) : -1
})

function openPreview(payload: { images: string[]; index: number; removable?: boolean }) {
  previewImages.value = [...payload.images]
  previewIndex.value = payload.index
  previewAlt.value = `分镜 ${currentPanel.value?.order ?? ''} · 图片`
  previewRemovable.value = payload.removable !== false
  previewAsPanel.value = payload.removable !== false
  previewVisible.value = true
}

/**
 * ↑/↓ 切换相邻分镜：跳过没有成图的分镜，直接预览目标分镜当前选中的那张。
 * 中栏的选中分镜跟着变，关掉预览后看到的就是这张，不会出现「预览翻页了、工作台没动」。
 */
function switchPreviewPanel(direction: -1 | 1) {
  const target = previewablePanels.value[previewEntryIndex.value + direction]
  if (!target) return
  const artwork = artworkMap.value.get(target.id)
  const images = artwork?.generatedImageIds ?? []
  if (!images.length) return
  const selectedId = artwork?.selectedImageId
  const index = selectedId ? images.indexOf(selectedId) : 0
  const panelIndex = panels.value.indexOf(target)
  if (panelIndex < 0) return
  currentIndex.value = panelIndex
  previewImages.value = [...images]
  previewIndex.value = index >= 0 ? index : 0
  previewAlt.value = `分镜 ${target.order} · 图片`
}

/** 大图预览内删除：先弹窗确认，确认后才真正删除（仅支持删除当前分镜的生成图）。 */
function requestRemovePreviewImage(index: number) {
  previewDeleteIndex.value = index
  previewDeleteVisible.value = true
}

function confirmRemovePreviewImage() {
  const index = previewDeleteIndex.value
  const image = previewImages.value[index]
  const artwork = currentArtwork.value
  if (image && artwork?.generatedImageIds?.includes(image)) {
    removeGenImage(artwork.generatedImageIds.indexOf(image))
  }
  previewImages.value = previewImages.value.filter((_, i) => i !== index)
  if (previewIndex.value >= previewImages.value.length) {
    previewIndex.value = Math.max(0, previewImages.value.length - 1)
  }
}

// ========== 配置持久化 ==========

const CONFIG_KEY = computed(() => `comic-panel-gen-config:${props.projectId}`)

function saveConfig() {
  localStorage.setItem(CONFIG_KEY.value, JSON.stringify({ ...config }))
}

function loadConfig() {
  try {
    const raw = localStorage.getItem(CONFIG_KEY.value)
    if (raw) Object.assign(config, JSON.parse(raw) as PanelGenConfig)
  } catch {
    /* 忽略损坏的本地配置 */
  }
}

watch(
  () => [config.imageModelId, config.aspectRatio, config.resolution, config.quality],
  () => saveConfig(),
)

/** 绘图配置抽屉保存：写回项目 imageGenConfig，并同步本页生图参数。 */
async function handleSaveImageConfig(next: ImageGenConfig) {
  const normalized = migrateLegacyImageGenConfig(next)
  const plain = JSON.parse(JSON.stringify(normalized)) as ImageGenConfig
  imageGenConfig.value = plain
  // 同步本页生图参数（模型/比例/分辨率/质量来自抽屉「绘画模型」tab）
  config.imageModelId = plain.imageModelId || config.imageModelId
  config.aspectRatio = plain.aspectRatio || config.aspectRatio
  config.resolution = plain.resolution || config.resolution
  config.quality = plain.quality ?? config.quality
  saveConfig()
  await props.mutateLongProjectData(() => { /* 队列占位，避免与进行中写入并发 */ })
  try {
    const latest = await comicDb.getProject(props.projectId)
    if (!latest) return
    const updated: ComicProject = { ...latest, imageGenConfig: plain, updatedAt: Date.now() }
    const saved = await comicDb.saveProject(updated)
    // 写库时共用属性参考图会被外置成 app-image:// 引用，本地生图配置同步换成外置后的版本，
    // 否则内存里一直压着 base64，每次保存都要重新搬一遍
    if (saved?.project?.imageGenConfig) {
      imageGenConfig.value = saved.project.imageGenConfig
    }
    emit('image-config-saved')
    toast.success('绘图配置已保存到项目')
  } catch (error) {
    console.error('[绘图配置] 保存失败:', error)
    toast.error('绘图配置保存失败，请重试')
  }
}

// ========== 初始化 ==========

onMounted(() => {
  resolveActionsTarget()
  loadConfig()
  // 项目绘图配置（绘画模型 + 共用属性），旧数据自动迁移
  imageGenConfig.value = JSON.parse(
    JSON.stringify(migrateLegacyImageGenConfig(props.project?.imageGenConfig)),
  ) as ImageGenConfig
  // 生图参数兜底：本地未配置时取项目配置
  if (!config.imageModelId && imageGenConfig.value.imageModelId) config.imageModelId = imageGenConfig.value.imageModelId
  if (imageGenConfig.value.aspectRatio) config.aspectRatio = imageGenConfig.value.aspectRatio
  if (imageGenConfig.value.resolution) config.resolution = imageGenConfig.value.resolution
  if (!config.quality && imageGenConfig.value.quality) config.quality = imageGenConfig.value.quality
  // 异常恢复：上次退出时卡在 running 的状态按失败处理
  const artworks = props.project?.longProjectData?.panelArtworks ?? []
  if (artworks.some((item) => item.promptStatus === 'running' || item.genStatus === 'running')) {
    void props.mutateLongProjectData((data) => {
      data.panelArtworks = (data.panelArtworks ?? []).map((item) => ({
        ...item,
        promptStatus: item.promptStatus === 'running' ? 'failed' : item.promptStatus,
        genStatus: item.genStatus === 'running' ? 'failed' : item.genStatus,
      }))
    })
  }
})

// 离开页面 / 被 keep-alive 挂起前，把还在嘴里的切图落库，避免最后一次选择丢失
onDeactivated(flushSelectedImage)
onBeforeUnmount(flushSelectedImage)
</script>

<style scoped>
/* 撤销条淡入淡出 */
.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.3s ease;
}
.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}
</style>
