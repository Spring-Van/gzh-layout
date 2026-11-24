<template>
  <div class="flex min-h-0 flex-1 flex-col gap-3">
    <div class="flex shrink-0 items-center gap-1.5">
      <button
        v-for="tab in tabs"
        :key="tab.id"
        class="rounded-md border px-2.5 py-1 text-[11px] transition-colors"
        :class="activeTab === tab.id
          ? 'border-cyan-500/50 bg-cyan-500/10 text-text-primary'
          : 'border-border-subtle text-text-secondary hover:border-border-default'"
        @click="activeTab = tab.id"
      >{{ tab.label }}</button>
      <div class="flex-1" />
      <span class="text-[10px] text-text-muted">已选 {{ images.length + (baseImage ? 1 : 0) }} 张</span>
    </div>

    <div
      class="custom-scrollbar min-h-0 flex-1 rounded-lg border border-border-subtle bg-surface p-3"
      :class="activeTab === 'ai' ? 'overflow-hidden' : 'overflow-y-auto'"
    >
      <!-- 本地上传：虚线添加框 + 已上传网格（勾选方式与本章结果图一致） -->
      <div v-show="activeTab === 'upload'" class="custom-scrollbar flex h-full min-h-0 flex-col gap-2 overflow-y-auto pr-1">
        <div class="grid grid-cols-[repeat(auto-fill,minmax(112px,1fr))] gap-2">
          <button
            class="flex aspect-[3/4] flex-col items-center justify-center gap-1.5 rounded-lg border-2 border-dashed border-border-default text-text-muted transition-colors hover:border-cyan-500/50 hover:text-cyan-400"
            @click="uploadInput?.click()"
            @dragover.prevent
            @drop.prevent="handleDrop"
          >
            <Upload :size="20" />
            <span class="text-[11px]">上传图片</span>
            <span class="text-[9px]">支持拖入 · 可多张</span>
          </button>

          <div
            v-for="url in uploadedImages"
            :key="url"
            class="group relative aspect-[3/4] cursor-zoom-in overflow-hidden rounded-lg border-2 bg-elevated transition-colors"
            :class="images.includes(url) ? 'border-cyan-400' : 'border-border-subtle hover:border-border-default'"
            @click="openPreview(url, '上传素材')"
          >
            <img :src="url" alt="上传的封面素材" class="h-full w-full object-cover" />
            <span class="pointer-events-none absolute left-1 top-1 rounded bg-black/55 px-1.5 py-0.5 text-[9px] leading-none text-white/90">上传</span>
            <button
              class="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full border-2"
              :class="images.includes(url) ? 'border-cyan-400 bg-cyan-500' : 'border-white/40 bg-black/40'"
              :title="images.includes(url) ? '移出素材' : '加入素材'"
              @click.stop="toggleImage(url)"
            >
              <Check v-if="images.includes(url)" :size="9" :stroke-width="3.5" class="text-white" />
            </button>
            <div class="absolute inset-x-0 bottom-0 flex items-center justify-end bg-gradient-to-t from-black/70 to-transparent px-1 pb-1 pt-4 opacity-0 transition-opacity group-hover:opacity-100">
              <button
                class="flex h-6 w-6 items-center justify-center rounded text-white/85 transition-colors hover:bg-white/15 hover:text-white"
                :title="images.includes(url) ? '移出素材' : '加入素材'"
                @click.stop="toggleImage(url)"
              >
                <ImagePlus :size="13" />
              </button>
              <button
                class="flex h-6 w-6 items-center justify-center rounded text-white/85 transition-colors hover:bg-red-500/70 hover:text-white"
                title="删除"
                @click.stop="removeUploaded(url)"
              >
                <Trash2 :size="13" />
              </button>
            </div>
          </div>
        </div>
        <p v-if="!uploadedImages.length" class="text-[10px] leading-4 text-text-muted">
          上传的图会保存到本章封面素材，下次进来还能继续用。
        </p>
        <input ref="uploadInput" type="file" accept="image/*" multiple class="hidden" @change="handleUpload" />
      </div>

      <!-- 资产库：内嵌浏览，勾选方式与本章结果图一致 -->
      <div v-show="activeTab === 'assets'" class="flex h-full min-h-0 flex-col gap-2">
        <div class="flex shrink-0 items-center gap-3 border-b border-border-subtle pb-1.5">
          <button
            v-for="tab in ASSET_SCOPES"
            :key="tab.key"
            class="border-b-2 px-0.5 pb-1 text-[11px] transition-colors"
            :class="assetScope === tab.key ? 'border-cyan-400 font-medium text-cyan-400' : 'border-transparent text-text-muted hover:text-text-primary'"
            @click="assetScope = tab.key"
          >{{ tab.label }}<span class="ml-1 text-[9px]">({{ assetsOf(tab.key).length }})</span></button>
        </div>

        <div class="flex shrink-0 items-center gap-1">
          <button
            v-for="tab in ASSET_TYPES"
            :key="tab.key"
            class="rounded-md px-2 py-1 text-[10px] transition-colors"
            :class="assetType === tab.key ? 'bg-cyan-500/15 text-cyan-300' : 'text-text-muted hover:bg-app-bg hover:text-text-secondary'"
            @click="assetType = tab.key"
          >{{ tab.label }}<span class="ml-1 text-[9px]">({{ assetsOf(assetScope, tab.key).length }})</span></button>
        </div>

        <div v-if="scopedAssets.length" class="custom-scrollbar flex max-h-24 shrink-0 flex-wrap gap-1.5 overflow-y-auto">
          <button
            v-for="asset in scopedAssets"
            :key="asset.id"
            class="flex h-7 max-w-full items-center gap-1.5 rounded-lg px-2.5 text-[11px] transition-colors"
            :class="activeAsset?.id === asset.id ? 'bg-cyan-500/15 text-cyan-300' : 'text-text-muted hover:bg-app-bg hover:text-text-secondary'"
            :title="asset.name"
            @click="activeAssetId = asset.id"
          >
            <span class="max-w-40 truncate">{{ asset.name }}</span>
            <span class="shrink-0 text-[9px] text-text-muted">{{ assetImageCount(asset) }}</span>
          </button>
        </div>

        <div class="custom-scrollbar min-h-0 flex-1 overflow-y-auto">
          <template v-if="activeAsset">
            <div v-for="group in activeAssetGroups" :key="group.id" class="mb-2">
              <p class="mb-1.5 text-[10px] text-text-secondary">{{ group.name }}<span class="ml-1.5 text-text-muted">{{ group.images.length }} 张</span></p>
              <div v-if="group.images.length" class="grid gap-1.5" style="grid-template-columns: repeat(auto-fill, minmax(104px, 1fr))">
                <div
                  v-for="url in group.images"
                  :key="url"
                  class="group relative cursor-zoom-in overflow-hidden rounded-lg border-2 bg-elevated"
                  :class="images.includes(url) ? 'border-cyan-500/70' : 'border-border-subtle hover:border-border-default'"
                  @click="openPreview(url, `${group.name}素材`)"
                >
                  <div class="aspect-[3/4] w-full overflow-hidden">
                    <img :src="url" class="h-full w-full object-cover" loading="lazy" alt="" />
                  </div>
                  <button
                    class="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full border-2"
                    :class="images.includes(url) ? 'border-cyan-400 bg-cyan-500' : 'border-white/40 bg-black/40'"
                    :title="images.includes(url) ? '移出素材' : '加入素材'"
                    @click.stop="toggleImage(url)"
                  >
                    <Check v-if="images.includes(url)" :size="9" :stroke-width="3.5" class="text-white" />
                  </button>
                  <div class="absolute inset-x-0 bottom-0 flex items-center justify-end bg-gradient-to-t from-black/70 to-transparent px-1 pb-1 pt-4 opacity-0 transition-opacity group-hover:opacity-100">
                    <button
                      class="flex h-6 w-6 items-center justify-center rounded text-white/85 transition-colors hover:bg-white/15 hover:text-white"
                      :title="images.includes(url) ? '移出素材' : '加入素材'"
                      @click.stop="toggleImage(url)"
                    >
                      <ImagePlus :size="13" />
                    </button>
                  </div>
                </div>
              </div>
              <p v-else class="py-1 text-[10px] text-text-muted">暂无生成图</p>
            </div>
          </template>
          <p v-else class="py-10 text-center text-xs text-text-muted">该分类下还没有资产</p>
        </div>
      </div>

      <!-- 本章结果图 -->
      <div v-show="activeTab === 'chapter'">
        <p v-if="!chapterImages.length" class="py-10 text-center text-xs text-text-muted">本章还没有结果图</p>
        <div v-else class="grid gap-2" style="grid-template-columns: repeat(auto-fill, minmax(112px, 1fr))">
          <div
            v-for="item in chapterImages"
            :key="item.id"
            class="group relative cursor-zoom-in overflow-hidden rounded-lg border-2 bg-elevated"
            :class="images.includes(item.url) ? 'border-cyan-500/70' : 'border-border-subtle hover:border-border-default'"
            @click="openPreview(item.url, item.label)"
          >
            <div class="aspect-[3/4] w-full overflow-hidden">
              <img :src="item.url" :alt="item.label" class="h-full w-full object-cover" loading="lazy" />
            </div>
            <span class="pointer-events-none absolute left-1 top-1 rounded bg-black/60 px-1 py-0.5 text-[9px] text-white">{{ item.label }}</span>
            <button
              class="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full border-2"
              :class="images.includes(item.url) ? 'border-cyan-400 bg-cyan-500' : 'border-white/40 bg-black/40'"
              :title="images.includes(item.url) ? '移出素材' : '加入素材'"
              @click.stop="toggleImage(item.url)"
            >
              <Check v-if="images.includes(item.url)" :size="9" :stroke-width="3.5" class="text-white" />
            </button>
            <div class="absolute inset-x-0 bottom-0 flex items-center justify-end bg-gradient-to-t from-black/70 to-transparent px-1 pb-1 pt-4 opacity-0 transition-opacity group-hover:opacity-100">
              <button
                class="flex h-6 w-6 items-center justify-center rounded text-white/85 transition-colors hover:bg-white/15 hover:text-white"
                :title="images.includes(item.url) ? '移出素材' : '加入素材'"
                @click.stop="toggleImage(item.url)"
              >
                <ImagePlus :size="13" />
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- AI 生成：左侧参数/提示词，右侧结果展示（对齐生图工作台）；v-show 常驻，切分类不打断正在生成的卡片 -->
      <div v-show="activeTab === 'ai'" class="flex h-full min-h-0 flex-col gap-3">
        <!-- 底部输入框（对齐首页生图工作台）：DOM 在前，视觉上 order-2 放到底部 -->
        <aside class="order-2 flex w-full shrink-0 flex-col gap-2 rounded-xl border border-border-subtle bg-surface p-3 shadow-lg">
          <!-- 参考图：与生图工作台一致（缩略图可点开大图，× 常驻，右侧切换存储方式） -->
          <div class="flex flex-wrap items-center gap-2">
            <div
              v-for="(url, index) in refImages"
              :key="`ref-${index}`"
              class="relative h-10 w-10 shrink-0 cursor-zoom-in overflow-hidden rounded-md border border-border-subtle"
              title="点击查看大图"
              @click="openPreview(url, '参考图')"
            >
              <img :src="url" alt="参考图" class="h-full w-full object-cover" />
              <button
                class="absolute right-0 top-0 flex h-4 w-4 items-center justify-center rounded-bl-md bg-black/60 text-white transition-colors hover:bg-red-500/80"
                title="移除"
                @click.stop="removeRefImage(url)"
              >
                <X :size="9" />
              </button>
            </div>

            <!-- 添加参考图：实线圆角方块 + 加号（上传中在方块内转圈） -->
            <button
              class="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-border-subtle transition-colors"
              :class="refUploading
                ? 'cursor-wait border-cyan-500/50 bg-cyan-500/5 text-cyan-400'
                : 'text-text-muted hover:border-cyan-500/50 hover:text-cyan-400'"
              :disabled="refUploading"
              :title="refUploading ? '上传中…' : '添加参考图（也可直接拖进来）'"
              @click="refUploadInput?.click()"
              @dragover.prevent
              @drop.prevent="handleRefDrop"
            >
              <LoaderCircle v-if="refUploading" :size="14" class="animate-spin" />
              <Plus v-else :size="16" />
            </button>

            <!-- 显式把已选素材加入参考图（不会自动带入） -->
            <button
              v-if="images.length"
              class="flex h-10 shrink-0 items-center gap-1 rounded-md border border-border-subtle px-2 text-[10px] text-text-secondary transition-colors hover:border-cyan-500/50 hover:text-cyan-400"
              title="把当前已选素材加入参考图"
              @click="useSelectedAsRefs"
            >
              <ImagePlus :size="12" />
              用已选 {{ images.length }}
            </button>

            <!-- 清空全部参考图：同尺寸虚线占位框 + 删除图标 -->
            <button
              v-if="refImages.length > 0"
              class="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-dashed border-border-default text-text-muted transition-colors hover:border-red-500/60 hover:text-red-400"
              title="清空参考图"
              @click="clearRefImages"
            >
              <Trash2 :size="15" />
            </button>

            <div class="ml-auto flex items-center gap-2">
              <div
                class="inline-flex h-6 items-center rounded-md border border-border-subtle bg-elevated p-0.5"
                title="上传存储方式：本地 = 转 base64 直存；云端 = 上传图床拿链接"
              >
                <button
                  v-for="mode in STORAGE_MODES"
                  :key="mode.value"
                  class="h-full rounded px-1.5 text-[10px] transition-colors"
                  :class="storageMode === mode.value ? 'bg-surface text-cyan-400 shadow-sm' : 'text-text-muted hover:text-text-primary'"
                  @click="storageMode = mode.value"
                >{{ mode.label }}</button>
              </div>
            </div>
            <input ref="refUploadInput" type="file" accept="image/*" multiple class="hidden" @change="handleRefUpload" />
          </div>

          <!-- 提示词 -->
          <textarea
            v-model="prompt"
            rows="3"
            class="custom-scrollbar w-full resize-none rounded-lg border border-border-subtle bg-app-bg px-2.5 py-2 text-xs leading-5 text-text-primary outline-none transition-colors placeholder:text-text-muted focus:border-cyan-500/50"
            placeholder="描述你想要生成的封面…（Ctrl / ⌘ + Enter 生成）"
            @keydown.ctrl.enter.prevent="generate"
            @keydown.meta.enter.prevent="generate"
          />

          <!-- 控制条：模型 / 尺寸（弹窗） / 质量 -->
          <div class="flex flex-wrap items-center gap-1.5">
            <select v-model="modelId" class="xp-input h-7 text-[10px]" title="模型">
              <option v-if="!imageModels.length" value="">未配置生图模型</option>
              <option v-for="model in imageModels" :key="model.id" :value="model.id">{{ model.name }}</option>
            </select>

            <!-- 尺寸：点开弹窗设置（自动 / 按比例 / 自定义宽高） -->
            <button
              class="flex h-7 max-w-[190px] items-center gap-1 rounded-md px-2 text-[10px] text-text-secondary transition-colors hover:bg-elevated hover:text-text-primary"
              title="设置图像尺寸"
              @click="sizeDialogVisible = true"
            >
              <span class="shrink-0 text-text-muted">尺寸</span>
              <span class="truncate">{{ requestedSize.label }}</span>
            </button>

            <select v-if="qualityOptions.length" v-model="quality" class="xp-input h-7 text-[10px]" title="质量">
              <option v-for="option in qualityOptions" :key="option" :value="option">{{ option }}</option>
            </select>
            <div class="flex-1" />
            <span class="text-[9px] text-text-muted">{{ prompt.length }}/2000</span>
            <!-- 生成中可以继续发下一条（并发），停止按钮只管当前所有请求 -->
            <button
              v-if="generating"
              class="flex h-7 w-7 items-center justify-center rounded-full border border-border-subtle text-text-secondary transition-colors hover:text-red-400"
              title="停止全部生成"
              @click="stopGenerate"
            >
              <Square :size="10" />
            </button>
            <button
              class="flex h-7 w-7 items-center justify-center rounded-full bg-cyan-500 text-white transition-opacity hover:opacity-90 disabled:opacity-40"
              :title="generating ? '再发一条生成' : '生成封面'"
              :disabled="!modelId || !prompt.trim()"
              @click="generate"
            >
              <ArrowUp :size="14" />
            </button>
          </div>

          <p v-if="!!generateError" class="text-[9px] leading-4 text-red-400">{{ generateError }}</p>
        </aside>

        <section class="order-1 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-border-subtle bg-app-bg">
          <div class="custom-scrollbar min-h-0 flex-1 overflow-y-auto p-3">
            <div class="flex min-h-full w-full flex-col gap-2">
              <div
                v-if="candidates.length || generating"
                class="grid gap-2"
                :style="{ gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))' }"
              >
                <div
                  v-for="(url, index) in candidates"
                  :key="`${index}-${url.slice(-24)}`"
                  class="group relative overflow-hidden rounded-lg border-2 bg-elevated transition-colors"
                  :class="images.includes(url) ? 'border-cyan-400' : 'border-border-subtle hover:border-border-default'"
                >
                  <button class="block w-full cursor-zoom-in" title="点击查看大图" @click="openPreview(url, `AI 候选 ${index + 1}`)">
                    <div class="w-full overflow-hidden" :style="{ aspectRatio: candidateRatioCss }">
                      <img :src="url" alt="生成候选" class="h-full w-full object-cover" @error="markCandidateBroken(url)" />
                    </div>
                    <span
                      v-if="brokenCandidates.includes(url)"
                      class="absolute inset-0 flex items-center justify-center bg-black/60 px-2 text-center text-[10px] leading-4 text-red-300"
                    >图片加载失败</span>
                  </button>

                  <span class="pointer-events-none absolute left-1 top-1 rounded bg-black/55 px-1.5 py-0.5 text-[9px] leading-none text-white/90 backdrop-blur-sm">候选 {{ index + 1 }}</span>
                  <button
                    class="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full border-2"
                    :class="images.includes(url) ? 'border-cyan-400 bg-cyan-500' : 'border-white/40 bg-black/40'"
                    :title="images.includes(url) ? '移出素材' : '加入素材'"
                    @click="toggleImage(url)"
                  >
                    <Check v-if="images.includes(url)" :size="9" :stroke-width="3.5" class="text-white" />
                  </button>

                  <!-- 悬停操作条（与生图工作台一致） -->
                  <div class="absolute inset-x-0 bottom-0 flex items-center justify-end gap-0.5 bg-gradient-to-t from-black/70 via-black/40 to-transparent px-1 pb-1 pt-4 opacity-0 transition-opacity group-hover:opacity-100">
                    <button
                      class="flex h-6 w-6 items-center justify-center rounded text-white/85 transition-colors hover:bg-white/15 hover:text-white"
                      :title="images.includes(url) ? '移出素材' : '加入素材'"
                      @click="toggleImage(url)"
                    >
                      <ImagePlus :size="13" />
                    </button>
                    <button
                      class="flex h-6 w-6 items-center justify-center rounded text-white/85 transition-colors hover:bg-red-500/70 hover:text-white"
                      title="删除"
                      @click="removeCandidate(url)"
                    >
                      <Trash2 :size="13" />
                    </button>
                  </div>
                </div>

                <!-- 生成中：每条进行中的请求各占一张占位卡（并发几条就有几张） -->
                <div
                  v-for="index in pendingCount"
                  :key="`pending-${index}`"
                  class="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-cyan-500/30 bg-cyan-500/5"
                  :style="{ aspectRatio: ratioCss }"
                >
                  <LoaderCircle :size="20" class="animate-spin text-cyan-400" />
                  <span class="text-[9px] text-cyan-400">生成中…</span>
                </div>
              </div>

              <div v-else class="flex flex-1 flex-col items-center justify-center gap-2 text-center">
                <ImageIcon :size="30" class="text-text-muted/40" />
                <p class="text-xs text-text-secondary">还没有生成结果</p>
                <p class="text-[10px] text-text-muted">下方填好提示词，点「生成封面」；结果会按当前比例展示</p>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>

    <!-- 尺寸设置弹窗（与生图工作台一致） -->
    <CoverSizeDialog
      v-model:open="sizeDialogVisible"
      :ratio="sizeRatio"
      :preset="sizePreset"
      :model-resolutions="selectedModel?.resolutions"
      :model-ratios="selectedModel?.aspectRatios"
      @confirm="applySize"
    />

    <!-- 素材大图预览：右键可复制 / 下载（与分镜成图一致） -->
    <Teleport to="body">
      <div
        v-if="preview"
        class="fixed inset-0 z-[140] flex cursor-zoom-out items-center justify-center bg-black/70 p-6 backdrop-blur-sm"
        @click="preview = null"
      >
        <img
          :src="preview.url"
          class="max-h-full max-w-full rounded-lg object-contain shadow-2xl"
          alt="素材预览"
          @contextmenu.prevent.stop="openImageMenu"
        />
        <span class="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full bg-black/55 px-3 py-1 text-[11px] text-white/85">
          {{ preview.name }} · 右键可复制或下载
        </span>
      </div>
    </Teleport>

    <!-- 预览图右键菜单：复制到剪贴板 / 下载 -->
    <ImageContextMenu
      v-model:visible="menuVisible"
      :x="menuX"
      :y="menuY"
      @copy="copyImage(preview?.url)"
      @download="downloadImage(preview?.url, preview?.name)"
    />
  </div>
</template>

<script setup lang="ts">
/**
 * 封面素材面板：本地上传 / 资产库 / 本章结果图 / AI 生成。
 *
 * AI 生成只负责产出候选；选中哪张由父级拿着 `baseImage` 决定。
 * 参考图在面板内单独维护（可上传或用已选素材显式加入），不自动等于已选素材。
 */
import { computed, ref, watch } from 'vue'
import { ArrowUp, Check, Image as ImageIcon, ImagePlus, LoaderCircle, Plus, Square, Trash2, Upload, X } from 'lucide-vue-next'
import CoverSizeDialog from '@comic/components/long-export/CoverSizeDialog.vue'
import ImageContextMenu from '@comic/components/common/ImageContextMenu.vue'
import { useImageContextMenu } from '@comic/composables/useImageContextMenu'
import { useToast } from '@comic/composables/useToast'
import { imageGenerationService } from '@comic/services/imageGenerationService'
import { processImage, type ImageStorageMode } from '@comic/services/uploadService'
import { effectiveVariantRefImages } from '@comic/services/panelPromptService'
import { fileToDataUrl, type CoverSourceImage } from '@comic/services/coverStudio'
import { resolveSize, type SizeMode } from '@/shared/image/sizeMath'
import type { LongExportCoverRatio, LongProjectAsset, LongProjectAssetType, ModelConfig } from '@comic/types'

const props = defineProps<{
  assets: LongProjectAsset[]
  chapterImages: CoverSourceImage[]
  imageModels: ModelConfig[]
  ratio: LongExportCoverRatio
  /** 已选素材（不含 AI 底图） */
  images: string[]
  /** AI 生成后选中的底图（空 = 没用 AI） */
  baseImage: string
  /** 默认模型 id（项目绘图配置里的那个） */
  defaultModelId?: string
  /** 本地上传过的素材（按章持久化） */
  uploadedImages: string[]
  /** AI 生成过的候选（按章持久化） */
  aiImages: string[]
  /** AI 候选生成时用的比例（按章持久化）；候选卡按它展示，重进不会跟着封面比例变 */
  aiRatio?: string
}>()

const emit = defineEmits<{
  (e: 'update:images', value: string[]): void
  (e: 'update:baseImage', value: string): void
  (e: 'update:uploadedImages', value: string[]): void
  (e: 'update:aiImages', value: string[]): void
  (e: 'update:aiRatio', value: string): void
}>()

const toast = useToast()
const tabs = [
  { id: 'upload', label: '本地上传' },
  { id: 'assets', label: '资产库' },
  { id: 'chapter', label: '本章结果图' },
  { id: 'ai', label: 'AI 生成' },
] as const
type TabId = typeof tabs[number]['id']

/** 参考图上传的存储方式（与绘图配置一致：云端 PicGo / 本地 base64） */
const STORAGE_MODES: Array<{ value: ImageStorageMode; label: string; title: string }> = [
  { value: 'local', label: '本地', title: '保存为本地 base64' },
  { value: 'cloud', label: '云端', title: '上传到云端图床' },
]

const activeTab = ref<TabId>('upload')
const uploadInput = ref<HTMLInputElement | null>(null)

// ========== 资产库（内嵌浏览，两层分类：归属 × 类型） ==========
type AssetScope = 'chapter' | 'project'
const ASSET_SCOPES: Array<{ key: AssetScope; label: string }> = [
  { key: 'chapter', label: '章节资产' },
  { key: 'project', label: '公用资产' },
]
const ASSET_TYPES: Array<{ key: LongProjectAssetType; label: string }> = [
  { key: 'character', label: '人物' },
  { key: 'scene', label: '场景' },
  { key: 'prop', label: '道具' },
]

/** 资产归属：`scope` 缺省按章节（历史数据没有这个字段） */
function scopeOf(asset: LongProjectAsset): AssetScope {
  return asset.scope === 'project' ? 'project' : 'chapter'
}

function assetsOf(scope: AssetScope, type?: LongProjectAssetType): LongProjectAsset[] {
  return props.assets.filter((asset) => scopeOf(asset) === scope && (!type || asset.type === type))
}

const assetScope = ref<AssetScope>('chapter')
const assetType = ref<LongProjectAssetType>('character')
const activeAssetId = ref('')

const scopedAssets = computed(() => assetsOf(assetScope.value, assetType.value))
const activeAsset = computed(() =>
  scopedAssets.value.find((asset) => asset.id === activeAssetId.value) ?? scopedAssets.value[0] ?? null,
)
/** 每个视觉状态一组图（与资产库弹窗同口径：只用 generatedImageIds 那批成品图） */
const activeAssetGroups = computed(() =>
  (activeAsset.value?.variants ?? []).map((variant) => ({
    id: variant.id,
    name: variant.name,
    images: effectiveVariantRefImages(variant),
  })),
)

function assetImageCount(asset: LongProjectAsset): number {
  return asset.variants.reduce((total, variant) => total + effectiveVariantRefImages(variant).length, 0)
}

/** 切换归属后，如果当前类型下没资产，自动跳到第一个有资产的类型 */
function ensureTypeHasAssets() {
  if (assetsOf(assetScope.value, assetType.value).length) return
  const fallback = ASSET_TYPES.find((item) => assetsOf(assetScope.value, item.key).length)
  if (fallback) assetType.value = fallback.key
}

watch(assetScope, ensureTypeHasAssets)

const modelId = ref(props.defaultModelId ?? props.imageModels[0]?.id ?? '')
const prompt = ref('')
/** 候选图累积：父级按章持久化，这里直接读写 props，重进还能看到 */
const candidates = computed(() => props.aiImages)
/** 加载失败的候选地址（远程链接过期/被拦时给个明确提示，而不是空白卡片） */
const brokenCandidates = ref<string[]>([])

function appendCandidates(urls: string[]) {
  emit('update:aiImages', [...new Set([...props.aiImages, ...urls])])
}

function markCandidateBroken(url: string) {
  if (!brokenCandidates.value.includes(url)) brokenCandidates.value = [...brokenCandidates.value, url]
}

/** 删除候选：已选入素材的也一并撤掉，避免留下失效地址 */
function removeCandidate(url: string) {
  emit('update:aiImages', props.aiImages.filter((item) => item !== url))
  if (props.images.includes(url)) emitImages(props.images.filter((item) => item !== url))
  if (props.baseImage === url) emit('update:baseImage', '')
}

/** 进行中的请求数（允许多条并发，生成按钮不锁） */
const pendingCount = ref(0)
const generating = computed(() => pendingCount.value > 0)
/** 单条请求最长等待时间（服务端不返回完成状态时兜底中止） */
const GENERATE_TIMEOUT_MS = 5 * 60 * 1000
const progress = ref(0)
const progressText = ref('')
const generateError = ref('')
const controllers = new Set<AbortController>()

/** 生图尺寸：与首页工作台同口径（自动 / 按比例 / 自定义宽高） */
const sizeDialogVisible = ref(false)
const sizeMode = ref<SizeMode>('ratio')
const sizePreset = ref('2K')
/** 重进时沿用上次生成用的比例，没有才跟着封面比例 */
const sizeRatio = ref(props.aiRatio || props.ratio)
const customWidth = ref(1080)
const customHeight = ref(1440)
/** 素材大图预览（地址 + 下载用文件名）；null = 关闭 */
const preview = ref<{ url: string; name: string } | null>(null)

function openPreview(url: string, name: string) {
  preview.value = { url, name }
}

/** 预览图右键：复制到剪贴板 / 下载（与分镜成图同一套行为） */
const { menuVisible, menuX, menuY, openImageMenu, copyImage, downloadImage } = useImageContextMenu()

const requestedSize = computed(() => resolveSize({
  mode: sizeMode.value,
  preset: sizePreset.value,
  ratio: sizeRatio.value,
  customWidth: customWidth.value,
  customHeight: customHeight.value,
}))

/** 模型自定义参数（与绘图配置同源：模型配置里的 qualities） */
const quality = ref('')
const selectedModel = computed(() => props.imageModels.find((item) => item.id === modelId.value) ?? null)

function parseOptions(raw?: string): string[] {
  return (raw ?? '').split(/[,，\s]+/).map((item) => item.trim()).filter(Boolean)
}

const qualityOptions = computed(() => parseOptions(selectedModel.value?.qualities))

/** 换模型时把质量与基准分辨率切回该模型支持的第一项（避免发出模型不认的分辨率） */
watch(selectedModel, (model) => {
  quality.value = parseOptions(model?.qualities)[0] ?? ''
  const presets = parseOptions(model?.resolutions).filter((item) => /^(1k|2k|4k)$/i.test(item))
  if (!presets.includes(sizePreset.value)) sizePreset.value = presets[0] ?? '1K'
}, { immediate: true })

/** 尺寸弹窗确认：一次性写回四个字段（取消则不动） */
function applySize(payload: { mode: SizeMode; preset: string; ratio: string; width: number; height: number }) {
  sizeMode.value = payload.mode
  sizePreset.value = payload.preset
  sizeRatio.value = payload.ratio
  customWidth.value = payload.width
  customHeight.value = payload.height
}

/** 参考图补充上传 */
const refUploadInput = ref<HTMLInputElement | null>(null)
const refUploading = ref(false)
const storageMode = ref<ImageStorageMode>('local')

/** 封面比例变化时，若尺寸仍在「按比例」模式就跟着切 */
watch(() => props.ratio, (value) => {
  if (sizeMode.value === 'ratio') sizeRatio.value = value
})

/** 生成中占位按当前生成比例展示（`3:4` → `3 / 4`） */
const ratioCss = computed(() => (requestedSize.value.ratio || props.ratio).replace(':', ' / '))
/** 已生成的候选按「生成时的比例」展示：重进不会被封面比例带跑 */
const candidateRatioCss = computed(() => (props.aiRatio || requestedSize.value.ratio || props.ratio).replace(':', ' / '))

watch(() => props.imageModels, (models) => {
  if (!modelId.value && models.length) modelId.value = models[0].id
}, { deep: false })

function emitImages(next: string[]) {
  emit('update:images', next)
}

function toggleImage(url: string) {
  emitImages(props.images.includes(url) ? props.images.filter((item) => item !== url) : [...props.images, url])
  // 本章结果图里取消勾选时，如果它正是 AI 底图，一并撤回（否则会出现「底图还在、素材没了」）
  if (props.baseImage === url) emit('update:baseImage', '')
}

/** 参考图与「编辑素材」彻底分开：这里只影响生图输入，不参与拼贴 */
const refImages = ref<string[]>([])

/** 把当前已选素材复制进参考图（显式操作，避免选图后自动变成参考图） */
function useSelectedAsRefs() {
  refImages.value = [...new Set([...refImages.value, ...props.images])]
}

function removeRefImage(url: string) {
  refImages.value = refImages.value.filter((item) => item !== url)
}

/** 清空参考图（只清参考图，已选素材不动） */
function clearRefImages() {
  refImages.value = []
}

async function handleUpload(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  if (!files.length) return
  await appendFiles(files)
}

async function handleDrop(event: DragEvent) {
  const files = Array.from(event.dataTransfer?.files ?? []).filter((file) => file.type.startsWith('image/'))
  if (files.length) await appendFiles(files)
}

async function appendFiles(files: File[]) {
  try {
    const urls = (await Promise.all(files.map((file) => fileToDataUrl(file)))).filter(Boolean)
    if (!urls.length) return
    emit('update:uploadedImages', [...new Set([...props.uploadedImages, ...urls])])
    emitImages([...props.images, ...urls.filter((url) => !props.images.includes(url))])
  } catch {
    toast.error('读取本地图片失败')
  }
}

/** 删除已上传素材：连带取消勾选，避免编辑里残留失效图 */
function removeUploaded(url: string) {
  emit('update:uploadedImages', props.uploadedImages.filter((item) => item !== url))
  if (props.images.includes(url)) emitImages(props.images.filter((item) => item !== url))
  if (props.baseImage === url) emit('update:baseImage', '')
}

// ========== 参考图补充上传（可选存储方式） ==========
async function handleRefUpload(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  if (files.length) await appendRefFiles(files)
}

async function handleRefDrop(event: DragEvent) {
  const files = Array.from(event.dataTransfer?.files ?? []).filter((file) => file.type.startsWith('image/'))
  if (files.length) await appendRefFiles(files)
}

/** 按当前存储方式处理参考图：本地 = base64，云端 = 图床 URL */
async function appendRefFiles(files: File[]) {
  refUploading.value = true
  try {
    const urls: string[] = []
    let firstError = ''
    for (const file of files) {
      const result = await processImage(file, storageMode.value)
      if (result.success && result.url) urls.push(result.url)
      else firstError = firstError || result.error || '上传失败'
    }
    const added = urls.filter((url) => !refImages.value.includes(url))
    if (added.length) refImages.value = [...refImages.value, ...added]
    if (firstError) toast.error(`参考图上传失败：${firstError}`)
  } catch {
    toast.error('参考图上传失败')
  } finally {
    refUploading.value = false
  }
}

/**
 * 一次点击 = 发一条请求。允许在生成中继续发下一条（并发生成），
 * 每条结果单独追加到候选里，用完由用户自己勾选。
 */
async function generate() {
  const model = props.imageModels.find((item) => item.id === modelId.value)
  if (!model) {
    toast.error('请先选择生图模型')
    return
  }
  if (!prompt.value.trim()) {
    toast.warning('先写一句提示词')
    return
  }
  generateError.value = ''
  progress.value = 0
  progressText.value = ''
  const controller = new AbortController()
  controllers.add(controller)
  pendingCount.value += 1
  let timedOut = false
  // 兜底：轮询最长 5 分钟，避免服务端一直不回状态时转圈转到天荒地老
  const timer = window.setTimeout(() => {
    timedOut = true
    controller.abort()
  }, GENERATE_TIMEOUT_MS)
  try {
    const result = await imageGenerationService.generateWithModel(
      model,
      prompt.value.trim(),
      refImages.value,
      requestedSize.value.ratio || '1:1',
      requestedSize.value.preset ?? '',
      quality.value,
      (value, status) => {
        progress.value = value
        progressText.value = status
      },
      undefined,
      controller.signal,
      requestedSize.value,
      { source: 'comic-cover' },
    )
    const urls = result.imageUrls?.length ? result.imageUrls : result.imageUrl ? [result.imageUrl] : []
    if (!urls.length) {
      generateError.value = result.error ?? '生成失败'
      return
    }
    // 记住这批图用的比例：重进时候选按它展示，不会变成封面比例
    emit('update:aiRatio', requestedSize.value.ratio || props.ratio)
    appendCandidates(urls)
    toast.success(`已生成 ${urls.length} 张，点击加入素材`)
  } catch (error) {
    if (controller.signal.aborted) {
      if (timedOut) generateError.value = '生成超时。若后台已完成，可稍后重试或到生图工作台查看结果'
    } else {
      generateError.value = error instanceof Error ? error.message : '生成失败'
    }
  } finally {
    window.clearTimeout(timer)
    controllers.delete(controller)
    pendingCount.value = Math.max(0, pendingCount.value - 1)
  }
}

function stopGenerate() {
  controllers.forEach((item) => item.abort())
  controllers.clear()
  pendingCount.value = 0
}
</script>
