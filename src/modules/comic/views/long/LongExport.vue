<template>
  <div class="flex h-full flex-col overflow-hidden bg-app-bg">
    <main class="relative flex min-h-0 flex-1 flex-col">
      <!-- 顶栏 -->
      <div class="flex h-14 shrink-0 items-center gap-3 border-b border-border-subtle px-4">
        <button
          class="flex items-center gap-1.5 text-sm text-text-secondary transition-colors hover:text-text-primary"
          @click="goBack"
        >
          <ArrowLeft :size="15" />
          上一步
        </button>
        <span class="h-4 w-px bg-border-subtle" />
        <h1 class="min-w-0 truncate text-sm font-semibold text-text-primary">{{ projectName || '长篇导出' }}</h1>
        <span class="shrink-0 rounded bg-cyan-500/10 px-1.5 py-0.5 text-[10px] text-cyan-400">导出发布</span>
        <div class="flex-1" />
        <span class="text-xs text-text-muted">
          本章 {{ rows.length }} 张 · 已选 {{ selectedRows.length }}
        </span>
      </div>

      <!-- 章节切换：导出只作用于当前章节，水印/页码也跟着这一章走 -->
      <div class="custom-scrollbar flex h-11 shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border-subtle px-4">
        <span class="shrink-0 text-[10px] text-text-muted">导出章节</span>
        <button
          v-for="(chapter, index) in chapters"
          :key="chapter.id"
          class="flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] transition-colors"
          :class="chapter.id === activeChapterId
            ? 'border-cyan-500/50 bg-cyan-500/10 text-text-primary'
            : 'border-border-subtle text-text-secondary hover:border-border-default hover:text-text-primary'"
          :title="`${chapter.name} · ${chapter.rows.length} 张`"
          @click="switchChapter(chapter.id)"
        >
          <span class="max-w-[150px] truncate">{{ index + 1 }}. {{ chapter.name }}</span>
          <span class="shrink-0 text-[10px] text-text-muted">{{ chapter.rows.length }}</span>
        </button>
        <span v-if="!chapters.length" class="text-[11px] text-text-muted">还没有生成成图的章节</span>
      </div>

      <div v-if="loading" class="flex flex-1 items-center justify-center text-sm text-text-secondary">正在加载成图…</div>

      <div v-else class="flex min-h-0 flex-1 gap-3 p-3">
        <ExportImageGrid
          class="min-w-0"
          :items="gridItems"
          :selected-ids="selected"
          :effect-summary="effectSummary"
          :chapter-name="activeChapter?.name ?? ''"
          :cover="coverCard"
          @toggle="togglePanel"
          @zoom="openZoom"
          @preview="openPreviewAt"
          @back-to-storyboard="goBack"
          @make-cover="openCoverStudio"
          @edit-cover="openCoverStudio"
        />

        <ExportSettingsPanel
          :settings="settings"
          :chapter-name="activeChapter?.name ?? ''"
          :total-count="rows.length"
          :selected-count="selectedRows.length"
          :exporting="exporting"
          :progress="progress"
          :presets="presets"
          :active-preset-id="activePresetId"
          @select-all="selectAll"
          @select-none="selectNone"
          @preview="openPreviewLayer"
          @export="startExport"
          @apply-preset="applyPreset"
          @drop-preset="dropPreset"
          @select-custom="selectCustom"
          @save-preset="savePreset"
          @delete-preset="askDeletePreset"
        />
      </div>
    </main>

    <!-- 放大看图（不改任何东西，纯查看） -->
    <ImagePreviewModal v-model="zoomVisible" :images="zoomImages" :image-index="zoomIndex" alt="成图预览" />

    <CoverStudioDialog
      v-model="coverStudioVisible"
      :initial-cover="settings.cover"
      :default-ratio="settings.cover?.ratio ?? '3:4'"
      :assets="projectAssets"
      :chapter-images="chapterCoverImages"
      :image-models="imageModels"
      :default-model-id="projectDefaultsModelId"
      @save="handleCoverSave"
      @materials="handleCoverMaterials"
    />

    <ExportPreviewDialog
      v-model="previewVisible"
      v-model:index="previewIndex"
      v-model:focus="previewFocus"
      :items="previewItems"
      :settings="settings"
    />

    <ConfirmDialog
      v-model="presetDeleteVisible"
      title="删除方案"
      :content="`删除方案「${presetDeleteName || ''}」？只删这份，图片与章节设置都不动。`"
      confirm-text="删除"
      @confirm="confirmDeletePreset"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, toRaw, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowLeft } from 'lucide-vue-next'
import { comicDb, comicLongExport } from '@/api/comic'
import { useToast } from '@comic/composables/useToast'
import { useTabStore, resolveMatchKey } from '@/stores/tab'
import ImagePreviewModal from '@comic/components/ImagePreviewModal.vue'
import ConfirmDialog from '@comic/components/ConfirmDialog.vue'
import ExportImageGrid, { type ExportGridItem } from '@comic/components/long-export/ExportImageGrid.vue'
import ExportSettingsPanel from '@comic/components/long-export/ExportSettingsPanel.vue'
import ExportPreviewDialog, { type ExportFocus, type ExportPreviewItem } from '@comic/components/long-export/ExportPreviewDialog.vue'
import CoverStudioDialog from '@comic/components/long-export/CoverStudioDialog.vue'
import { collectChapterImages, type CoverSourceImage } from '@comic/services/coverStudio'
import {
  defaultLongExportSettings,
  normalizeLongExportSettings,
  summarizeExportSettings,
  type LongExportSettings,
  type LongExportSourceRow,
} from '@comic/utils/longExport'
import type { ComicProject, LongExportCover, LongExportPreset, LongProjectAsset, ModelConfig } from '@comic/types'

const route = useRoute()
const router = useRouter()
const toast = useToast()
const tabStore = useTabStore()
const tabKey = resolveMatchKey(route)
const projectId = route.params.projectId as string

interface ChapterEntry {
  id: string
  name: string
  rows: LongExportSourceRow[]
}

const loading = ref(true)
const projectName = ref('')
/** 项目级默认设置：新章节第一次进来时用它打底 */
const projectDefaults = ref<LongExportSettings>(defaultLongExportSettings())
const chapters = ref<ChapterEntry[]>([])
const activeChapterId = ref('')
const selected = ref(new Set<string>())
const exporting = ref(false)
const progress = ref<{ phase: 'rendering' | 'packing' | 'done'; done: number; total: number } | null>(null)

/** 设置：父级只持有这一份，表单与预览共用（改哪边都同步）；切章节时整份换掉 */
const settings = reactive<LongExportSettings>(defaultLongExportSettings())

const activeChapter = computed(() => chapters.value.find((item) => item.id === activeChapterId.value) ?? null)
const rows = computed(() => activeChapter.value?.rows ?? [])

// ========== 封面 ==========
/** 封面素材与模型都从项目快照里取，切章节时只换 chapterId */
const projectSnapshot = ref<ComicProject | null>(null)
const projectAssets = ref<LongProjectAsset[]>([])
const imageModels = ref<ModelConfig[]>([])
const coverStudioVisible = ref(false)
const projectDefaultsModelId = computed(() => projectSnapshot.value?.imageGenConfig?.imageModelId ?? '')
const chapterCoverImages = computed<CoverSourceImage[]>(() =>
  projectSnapshot.value && activeChapterId.value
    ? collectChapterImages(projectSnapshot.value, activeChapterId.value)
    : [],
)
const coverCard = computed(() => (
  settings.cover?.coverImage
    ? { imageUrl: settings.cover.coverImage, ratio: settings.cover.ratio }
    : null
))

function openCoverStudio() {
  if (!activeChapterId.value) {
    toast.warning('先选择一个有分镜成图的章节')
    return
  }
  coverStudioVisible.value = true
}

/** 保存封面：立刻落库（不等防抖），并把主进程外置后的地址写回内存。 */
async function handleCoverSave(cover: LongExportCover) {
  settings.cover = cover
  const chapterId = activeChapterId.value
  if (!projectId || !chapterId) {
    toast.success('封面已就绪，导出时会作为第一张')
    return
  }
  try {
    const result = await comicLongExport.saveSettings(projectId, snapshot(settings), chapterId)
    if (!result.success) {
      toast.warning('封面暂存在本地，稍后会自动保存')
      return
    }
    if (result.coverImage && settings.cover) settings.cover.coverImage = result.coverImage
    toast.success('封面已保存，导出时会作为第一张')
  } catch {
    toast.warning('封面暂存在本地，稍后会自动保存')
  }
}

/**
 * 素材池随上传 / AI 生成即时同步到本章设置。
 *
 * 之前池子只在「保存封面」时写库：传完素材直接关掉弹窗（不保存封面）就全丢了。
 * 这里只写素材池，`enabled`/`coverImage` 沿用已有值 —— 没合成封面时它仍不是可导出的封面。
 */
function handleCoverMaterials(payload: { uploadedImages: string[]; aiImages: string[]; aiRatio?: string }) {
  const current = settings.cover
  // 本来就没封面、素材也删光了：不必造一个空封面
  if (!current && !payload.uploadedImages.length && !payload.aiImages.length) return
  settings.cover = {
    enabled: current?.enabled ?? false,
    ratio: current?.ratio ?? '3:4',
    coverImage: current?.coverImage ?? '',
    design: current?.design,
    uploadedImages: payload.uploadedImages.length ? payload.uploadedImages : undefined,
    aiImages: payload.aiImages.length ? payload.aiImages : undefined,
    aiRatio: payload.aiRatio ?? current?.aiRatio,
    updatedAt: Date.now(),
  }
}

// ========== 数据 ==========
function collectChapters(project: ComicProject): ChapterEntry[] {
  const data = project.longProjectData
  if (!data) return []
  const nodes = (data.nodes ?? [])
    .filter((node) => node.type === 'chapter')
    .sort((a, b) => a.order - b.order)
  const artworkMap = new Map((data.panelArtworks ?? []).map((artwork) => [artwork.panelId, artwork]))
  const result: ChapterEntry[] = []
  for (const chapter of nodes) {
    // 与分镜页同口径：本章「最近一次已完成」的分镜 run
    const run = (data.storyboardRuns ?? [])
      .filter((item) => item.chapterId === chapter.id && item.status === 'completed')
      .sort((a, b) => b.updatedAt - a.updatedAt)[0]
    if (!run) continue
    const panels = [...run.panels].sort((a, b) => a.order - b.order)
    const items: LongExportSourceRow[] = []
    for (const panel of panels) {
      const artwork = artworkMap.get(panel.id)
      // 只认「已采纳」的那张：导出的是用户选定的成图，不是最新候选
      const imageUrl = artwork?.selectedImageId
      if (!imageUrl) continue
      items.push({
        panelId: panel.id,
        chapterId: chapter.id,
        chapterName: chapter.name,
        imageUrl,
      })
    }
    if (items.length) result.push({ id: chapter.id, name: chapter.name, rows: items })
  }
  return result
}

/** 页码只按「本章选中顺序」自增：取消选中的那张不占号，每章都从起始值重新数 */
const selectedRows = computed(() => rows.value.filter((row) => selected.value.has(row.panelId)))

const pageNumberMap = computed(() => {
  const map = new Map<string, number>()
  selectedRows.value.forEach((row, index) => {
    map.set(row.panelId, settings.pageNumber.startAt + index * settings.pageNumber.step)
  })
  return map
})

const gridItems = computed<ExportGridItem[]>(() =>
  rows.value.map((row) => ({
    panelId: row.panelId,
    imageUrl: row.imageUrl,
    pageNumber: pageNumberMap.value.get(row.panelId) ?? null,
  })),
)

const effectSummary = computed(() => summarizeExportSettings(settings))

// ========== 选择 ==========
function togglePanel(panelId: string) {
  const next = new Set(selected.value)
  if (next.has(panelId)) next.delete(panelId)
  else next.add(panelId)
  selected.value = next
}

function selectAll() {
  selected.value = new Set(rows.value.map((row) => row.panelId))
}

function selectNone() {
  selected.value = new Set()
}

// ========== 章节切换（设置跟着章节走） ==========
let switching = false

async function switchChapter(chapterId: string) {
  if (chapterId === activeChapterId.value || switching) return
  const previousId = activeChapterId.value
  switching = true
  try {
    // 先把上一章的改动落库（防抖可能还没触发），再换这一章的设置
    if (previousId) await persist(previousId, settings).catch(() => {})
    activeChapterId.value = chapterId
    const saved = projectId ? await comicLongExport.getSettings(projectId, chapterId) : null
    // 这一章还没存过设置 → 拿项目默认值（= 上一章最后用的那套）打底，改过的东西不会白丢
    Object.assign(settings, normalizeLongExportSettings(saved ?? projectDefaults.value))
    // 每一章默认「本章自定义」：上一章套过哪个方案，跟这一章无关
    activePresetId.value = ''
    selected.value = new Set(rows.value.map((row) => row.panelId))
    // 等一帧再开闸：Object.assign 会触发 deep watch，别把刚读出来的设置原样写回一次
    await nextTick()
  } finally {
    switching = false
  }
}

// ========== 看图 / 预览 ==========
const zoomVisible = ref(false)
const zoomIndex = ref(0)
const zoomImages = computed(() => rows.value.map((row) => row.imageUrl))

function openZoom(item: ExportGridItem) {
  const index = rows.value.findIndex((row) => row.panelId === item.panelId)
  zoomIndex.value = Math.max(0, index)
  zoomVisible.value = true
}

const previewVisible = ref(false)
const previewIndex = ref(0)
const previewFocus = ref<ExportFocus>('watermark')

/** 预览只走「选中的」那批：页码与导出结果一致 */
const previewItems = computed<ExportPreviewItem[]>(() =>
  selectedRows.value.map((row) => ({
    panelId: row.panelId,
    imageUrl: row.imageUrl,
    pageNumber: pageNumberMap.value.get(row.panelId) ?? settings.pageNumber.startAt,
  })),
)

function openPreviewLayer(layer: ExportFocus) {
  if (!previewItems.value.length) {
    toast.warning('先选择要导出的图片')
    return
  }
  previewFocus.value = layer
  previewIndex.value = 0
  previewVisible.value = true
}

function openPreviewAt(item: ExportGridItem) {
  const index = previewItems.value.findIndex((row) => row.panelId === item.panelId)
  // 预览的页码范围与导出完全一致，所以只能看「已选中」的那批；没选就提示一句，
  // 不替用户偷偷勾上（勾上会把后面所有页码往后推，属于改动而非查看）
  if (index < 0) {
    toast.warning('这张还没勾选，先勾上再预览效果')
    return
  }
  previewFocus.value = settings.watermark.enabled ? 'watermark' : 'pageNumber'
  previewIndex.value = index
  previewVisible.value = true
}

// ========== 导出（只导当前章节） ==========
async function startExport() {
  const targets = selectedRows.value
  if (!targets.length || exporting.value) return
  exporting.value = true
  progress.value = { phase: 'rendering', done: 0, total: targets.length }
  try {
    // 封面排在第一位：文件名按 items 下标生成，所以 001 就是封面；
    // 封面是成图，不再套本章水印/页码，正文页的页码仍从 startAt 开始。
    const cover = settings.cover
    const items = [
      ...(cover?.enabled && cover.coverImage
        ? [{ url: cover.coverImage, pageNumber: settings.pageNumber.startAt, skipOverlays: true }]
        : []),
      ...targets.map((row) => ({
        url: row.imageUrl,
        pageNumber: pageNumberMap.value.get(row.panelId) ?? settings.pageNumber.startAt,
      })),
    ]
    progress.value = { phase: 'rendering', done: 0, total: items.length }
    const chapterName = activeChapter.value?.name ?? ''
    // 封面已经作为第一项传过去（主进程只看 items），设置里的封面是成品图 + 工程 JSON，
    // 没必要再跨进程搬一遍（可能有几 MB）
    const exportSettings = JSON.parse(JSON.stringify(toRaw(settings))) as LongExportSettings
    delete exportSettings.cover
    const result = await comicLongExport.run({
      items,
      // 按章导出：文件夹名带上章节，免得导第二章时撞上第一章的目录被加 _2
      folderName: chapterName ? `${projectName.value || '漫画导出'}_${chapterName}` : (projectName.value || '漫画导出'),
      settings: exportSettings,
      // 每次导出一套新的时间/文件名分布：重跑一次不会得到一模一样的文件
      seed: Date.now(),
    })
    if (result.success) {
      toast.success(
        `已导出 ${result.count} 张${result.folderPath ? '到文件夹' : '压缩包'}`
        + (result.failed.length ? `，${result.failed.length} 张失败` : ''),
      )
    } else {
      toast.error(result.error ?? '导出失败')
    }
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '导出失败')
  } finally {
    exporting.value = false
    progress.value = null
  }
}

// ========== 方案（项目级，跨章节复用） ==========
const presets = ref<LongExportPreset[]>([])
/**
 * 当前章节正在套用的方案 id；空 = 本章自定义。
 *
 * 只活在页面里、不落库：章节设置本身已经存了，方案只是「当初从哪套来的」这一层信息，
 * 切章节再切回来不需要记着。切章节一律清空 —— 默认每一章都是自己的设置。
 */
const activePresetId = ref('')

/**
 * 每章「切到方案之前那套自定义设置」的底稿。
 *
 * 🔴 没有它，套用方案就是**覆盖**：用户调好的文字/位置被方案盖掉，再选回「本章自定义」
 * 只剩下方案的值 —— 下拉写着「自定义」，内容却不是他自己的。
 *
 * 只放内存、不落库：它服务的是「这次进来，切走方案再切回来」。
 * 落库没意义 —— 章节设置本身就是当前生效那套，重开应用后下拉也从「本章自定义」起步。
 */
const customBackup = new Map<string, LongExportSettings>()

/** 把当前设置留作这一章的自定义底稿 */
function backupCustom() {
  const chapterId = activeChapterId.value
  if (chapterId) customBackup.set(chapterId, snapshot(settings))
}

/**
 * 用户从下拉里选回「本章自定义」：把那套调整原样还回来。
 *
 * 和「改参数自动回落」不是一回事 —— 那条路没有旧内容可还原，
 * 现在的值（方案 + 微调）就是新的自定义基线，见 `dropPreset`。
 */
function selectCustom() {
  const saved = activeChapterId.value ? customBackup.get(activeChapterId.value) : undefined
  // 先断开关联：否则下面 Object.assign 会先被 presetMatches 判成「改了参数」
  activePresetId.value = ''
  if (saved) Object.assign(settings, normalizeLongExportSettings(saved))
}

/** 改参数导致的回落：现在这套（方案 + 微调）成为这一章新的自定义基线 */
function dropPreset() {
  if (activePresetId.value) backupCustom()
  activePresetId.value = ''
}

/** 套用方案：整份替换，只保留本项目的文件名前缀 */
function applyPreset(presetId: string) {
  const preset = presets.value.find((item) => item.id === presetId)
  if (!preset) return
  // 从自定义态切过去先把这份留底；已经在某个方案上就直接换，别用方案值污染底稿
  if (!activePresetId.value) backupCustom()
  const next = normalizeLongExportSettings(preset.settings)
  // 前缀是「这个项目怎么命名文件」，不属于视觉方案：套用别的项目存下的方案时，
  // 不该把当前项目的前缀改成别人的（同项目换章节时两边本来就一样，也无感）
  next.namePrefix = settings.namePrefix
  Object.assign(settings, next)
  activePresetId.value = preset.id
  toast.success(`已套用方案「${preset.name}」`)
}

async function savePreset(name: string) {
  if (!projectId) return
  // 封面属于章节内容：方案只复用画布/水印/页码等设置，套用方案不能改别的章节的封面
  const presetSettings = snapshot(settings)
  delete presetSettings.cover
  const preset: LongExportPreset = {
    id: `preset-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: name.slice(0, 24),
    createdAt: Date.now(),
    settings: presetSettings,
  }
  // 新的排最前：下拉里最近存的在最上面
  const next = [preset, ...presets.value].slice(0, 40)
  const result = await comicLongExport.savePresets(projectId, next)
  if (!result.success) {
    toast.error('方案没能保存')
    return
  }
  presets.value = next
  // 存方案前的那套就是现在这套：留个底，「选别的方案再选回自定义」时能还原
  backupCustom()
  // 下拉直接停在新方案上（不是「本章自定义」）
  activePresetId.value = preset.id
  toast.success(`已存为方案「${preset.name}」，别的章节也能选`)
}

const presetDeleteVisible = ref(false)
const presetDeleteId = ref('')
const presetDeleteName = computed(
  () => presets.value.find((item) => item.id === presetDeleteId.value)?.name ?? '',
)

function askDeletePreset(presetId: string) {
  presetDeleteId.value = presetId
  presetDeleteVisible.value = true
}

async function confirmDeletePreset() {
  const id = presetDeleteId.value
  if (!id || !projectId) return
  const next = presets.value.filter((item) => item.id !== id)
  const result = await comicLongExport.savePresets(projectId, next)
  if (!result.success) {
    toast.error('方案删除失败')
    return
  }
  presets.value = next
  if (activePresetId.value === id) {
    // 方案没了，当前这套设置就落成这一章的自定义（不还原旧底稿：用户眼前看到的就是它）
    backupCustom()
    activePresetId.value = ''
  }
  presetDeleteId.value = ''
  toast.success('方案已删除')
}

// ========== 落库（按章节；防抖：调滑杆时不要每一下都写盘） ==========
let saveTimer: number | null = null
let hydrated = false

function snapshot(source: LongExportSettings): LongExportSettings {
  return JSON.parse(JSON.stringify(toRaw(source))) as LongExportSettings
}

async function persist(chapterId: string, source: LongExportSettings) {
  if (!projectId || !chapterId) return
  await comicLongExport.saveSettings(projectId, snapshot(source), chapterId)
}

function scheduleSave() {
  if (!hydrated || switching) return
  if (saveTimer) window.clearTimeout(saveTimer)
  saveTimer = window.setTimeout(() => {
    if (!projectId) return
    const chapterId = activeChapterId.value
    void comicLongExport.saveSettings(projectId, snapshot(settings), chapterId).catch(() => {
      toast.error('导出设置没能保存，下次打开会回到上一次的设置')
    })
  }, 700)
}
watch(settings, scheduleSave, { deep: true })

// ========== 生命周期 ==========
let offProgress: (() => void) | null = null

onMounted(async () => {
  try {
    offProgress = comicLongExport.onProgress((payload) => {
      if (payload.phase === 'done') return
      progress.value = { phase: payload.phase, done: payload.done, total: payload.total }
    })
  } catch {
    // 非 Electron 环境（例如单测）没有这个能力，忽略即可
  }

  if (!projectId) {
    loading.value = false
    return
  }

  try {
    presets.value = (await comicLongExport.getPresets(projectId)) ?? []
  } catch {
    // 读不到方案不影响导出，当没有就行
    presets.value = []
  }

  const project = await comicDb.getProject(projectId)
  if (project) {
    projectSnapshot.value = project
    projectName.value = project.name
    if (project.name) tabStore.setLabel(tabKey, project.name)
    projectDefaults.value = normalizeLongExportSettings(project.exportSettings)
    chapters.value = collectChapters(project)
    const firstChapter = chapters.value[0]
    if (firstChapter) {
      activeChapterId.value = firstChapter.id
      const saved = await comicLongExport.getSettings(projectId, firstChapter.id)
      Object.assign(settings, normalizeLongExportSettings(saved ?? projectDefaults.value))
      if (!settings.namePrefix) settings.namePrefix = project.name.slice(0, 12)
      selected.value = new Set(firstChapter.rows.map((row) => row.panelId))
    }
  }
  loading.value = false
  // 封面弹窗需要资产库与生图模型：失败不影响导出，按「没有」处理
  projectAssets.value = project?.longProjectData?.assets ?? []
  void comicDb.getAllModelConfigs()
    .then((list) => { imageModels.value = (list ?? []).filter((model) => model.category === 'image') })
    .catch(() => {})
  await nextTick()
  hydrated = true
})

onBeforeUnmount(() => {
  offProgress?.()
  if (saveTimer) window.clearTimeout(saveTimer)
  // 离开页面前把最后一次改动落库（防抖可能还没触发）
  if (hydrated && projectId && activeChapterId.value) {
    void persist(activeChapterId.value, settings).catch(() => {})
  }
})

/** 返回长篇项目页：带 `?stage=draw` 直达分镜页签的绘图阶段（导出入口只在绘图阶段出现）。 */
function goBack() {
  router.push(projectId ? `/comic/long-project/${projectId}?stage=draw` : '/comic/projects')
}
</script>
