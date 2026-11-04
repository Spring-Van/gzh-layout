<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-hidden bg-app-bg">
    <header class="flex h-10 shrink-0 items-center gap-2 border-b border-border-subtle bg-surface pl-6 pr-3">
      <h2 class="shrink-0 text-[11px] font-semibold text-text-primary">提示词广场</h2>
      <span class="min-w-0 truncate text-[11px]" :class="assetNote ? 'text-accent' : 'text-text-muted'">
        {{ assetNote || '已保存的提示词与历史版本，点选版本即载入工作台' }}
      </span>
      <button
        class="ml-auto shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] transition-colors"
        :class="
          onlyTemplates
            ? 'border-cyan-500/50 text-accent'
            : 'border-border-subtle text-text-muted hover:text-text-primary'
        "
        title="只看带变量的模板"
        @click="onlyTemplates = !onlyTemplates"
      >
        模板
      </button>
      <button
        class="shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] transition-colors"
        :class="
          onlyFavorites
            ? 'border-amber-500/50 text-amber-400'
            : 'border-border-subtle text-text-muted hover:text-text-primary'
        "
        title="只看已收藏项目"
        @click="onlyFavorites = !onlyFavorites"
      >
        收藏
      </button>
      <div class="flex w-48 shrink-0 items-center gap-1.5 rounded-md border border-border-subtle bg-input-bg px-2 py-0.5">
        <Search class="h-3.5 w-3.5 shrink-0 text-text-muted" />
        <input
          v-model="keyword"
          class="min-w-0 flex-1 bg-transparent text-[11px] text-text-primary placeholder-text-muted focus:outline-none"
          placeholder="搜索项目"
        />
      </div>
      <button
        class="shrink-0 rounded-md border border-border-subtle p-1 text-text-muted transition-colors hover:text-text-primary disabled:opacity-40"
        title="导入资产（JSON，自动换新 ID，不会覆盖本地）"
        @click="fileInput?.click()"
      >
        <Upload class="h-3.5 w-3.5" />
      </button>
      <button
        class="shrink-0 rounded-md border border-border-subtle p-1 text-text-muted transition-colors hover:text-text-primary disabled:opacity-40"
        :disabled="!activeProject"
        title="导出当前项目及全部版本"
        @click="exportAssets(activeProject?.id)"
      >
        <Download class="h-3.5 w-3.5" />
      </button>
      <input ref="fileInput" type="file" accept="application/json,.json" class="hidden" @change="handleImport" />
    </header>

    <div class="flex min-h-0 flex-1">
      <aside class="flex w-72 shrink-0 flex-col border-r border-border-subtle">
        <div class="min-h-0 flex-1 space-y-1 overflow-y-auto p-3">
          <div
            v-for="project in filteredProjects"
            :key="project.id"
            class="w-full cursor-pointer rounded-lg border px-3 py-2 text-left transition-colors"
            :class="
              project.id === activeProject?.id
                ? 'border-cyan-500/40 bg-cyan-500/10'
                : 'border-transparent hover:bg-elevated'
            "
            @click="selectedProjectId = project.id"
          >
            <div class="flex items-center gap-1.5">
              <span class="shrink-0 rounded border px-1 py-0.5 text-[9px]" :class="DOMAIN_META[project.domain].className">
                {{ DOMAIN_META[project.domain].label }}
              </span>
              <span class="min-w-0 flex-1 truncate text-[11px] font-medium text-text-primary">{{ project.title }}</span>
              <span
                v-if="project.isTemplate"
                class="shrink-0 rounded border border-cyan-500/40 px-1 py-0.5 text-[9px] text-accent"
              >
                模板
              </span>
              <button
                class="shrink-0 rounded p-0.5 transition-colors"
                :class="project.favorite ? 'text-amber-400' : 'text-text-muted hover:text-amber-400'"
                :title="project.favorite ? '取消收藏' : '收藏'"
                @click.stop="store.toggleFavorite(project.id)"
              >
                <Star class="h-3.5 w-3.5" :fill="project.favorite ? 'currentColor' : 'none'" />
              </button>
              <button
                class="shrink-0 rounded p-0.5 text-text-muted transition-colors hover:text-text-primary"
                title="克隆项目及全部版本"
                @click.stop="cloneProject(project.id)"
              >
                <Copy class="h-3.5 w-3.5" />
              </button>
            </div>
            <p class="mt-1 text-[11px] text-text-muted">
              {{ versionsOf(project.id).length }} 个版本 · {{ formatTime(project.updatedAt) }}
            </p>
            <p v-if="project.tags.length" class="mt-1 flex flex-wrap gap-1">
              <span
                v-for="tag in project.tags"
                :key="tag"
                class="rounded bg-elevated px-1 py-0.5 text-[9px] text-text-muted"
              >
                #{{ tag }}
              </span>
            </p>
          </div>

          <p v-if="!filteredProjects.length" class="px-2 py-8 text-center text-[11px] text-text-muted">
            {{ store.projects.length ? '没有匹配的项目' : '暂无已保存的提示词，先生成并保存一个版本' }}
          </p>
        </div>
      </aside>

      <section class="flex min-w-0 flex-1 flex-col">
        <div class="flex h-10 shrink-0 items-center gap-2 border-b border-border-subtle px-4">
          <span class="min-w-0 truncate text-[11px] font-medium text-text-primary">{{ activeProject?.title || '选择一个项目' }}</span>
          <span v-if="activeProject" class="shrink-0 text-[11px] text-text-muted">{{ activeVersions.length }} 个版本</span>
          <div v-if="activeProject" class="ml-auto flex min-w-0 items-center gap-1 overflow-x-auto">
            <span
              v-for="tag in activeProject.tags"
              :key="tag"
              class="flex shrink-0 items-center gap-0.5 rounded border border-border-subtle px-1 py-0.5 text-[9px] text-text-muted"
            >
              #{{ tag }}
              <button class="text-text-muted hover:text-rose-400" title="移除标签" @click="removeTag(tag)">
                <X class="h-3 w-3" />
              </button>
            </span>
            <input
              v-model="tagDraft"
              class="w-24 shrink-0 rounded border border-border-subtle bg-input-bg px-1.5 py-0.5 text-[10px] text-text-primary placeholder-text-muted focus:outline-none"
              placeholder="+ 标签"
              @keydown.enter.prevent="addTag"
            />
          </div>
        </div>

        <div class="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
          <button
            v-for="version in activeVersions"
            :key="version.id"
            class="w-full rounded-lg border border-border-subtle bg-surface px-3 py-2.5 text-left transition-colors hover:border-cyan-500/40"
            title="点选后载入工作台"
            @click="useVersion(version)"
          >
            <div class="flex items-center gap-1.5">
              <span class="rounded border border-border-subtle bg-input-bg px-1.5 py-0.5 text-[10px] text-text-secondary">
                {{ store.versionLabel(version.id) }}
              </span>
              <span class="rounded border border-border-subtle px-1.5 py-0.5 text-[10px] text-text-muted">
                {{ VERSION_SOURCE_LABEL[version.source] }}
              </span>
              <span v-if="activeProject?.baselineVersionId === version.id" class="text-[10px] text-amber-400">基线</span>
              <span class="ml-auto shrink-0 text-[10px] text-text-muted">{{ formatTime(version.createdAt) }}</span>
            </div>
            <p v-if="version.note" class="mt-1 text-[11px] text-text-muted">{{ version.note }}</p>
            <pre class="mt-1.5 whitespace-pre-wrap font-mono text-[11px] leading-5 text-text-secondary">{{ preview(version.content) }}</pre>
          </button>

          <p v-if="activeProject && !activeVersions.length" class="py-10 text-center text-[11px] text-text-muted">
            该项目还没有版本，生成或优化后保存即可出现。
          </p>
          <p v-if="!activeProject" class="py-10 text-center text-[11px] text-text-muted">
            左侧选择一个项目查看它的全部版本。
          </p>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
/** 提示词广场（内嵌面板）：按项目浏览已保存版本，点选版本即载入工作台 */
import { computed, ref } from 'vue'
import { Copy, Download, Search, Star, Upload, X } from 'lucide-vue-next'
import { usePromptStudioStore } from '@/stores/promptStudio'
import {
  DOMAIN_META,
  VERSION_SOURCE_LABEL,
  type PromptAssetBundle,
  type PromptVersion,
} from '../types'

const emit = defineEmits<{ select: [] }>()

const store = usePromptStudioStore()
const keyword = ref('')
/** 只看标记为模板的项目 */
const onlyTemplates = ref(false)
/** 只看已收藏项目 */
const onlyFavorites = ref(false)
const selectedProjectId = ref<string | null>(store.activeProjectId)
const tagDraft = ref('')
const fileInput = ref<HTMLInputElement | null>(null)
/** 导入/克隆等一次性操作的回执 */
const assetNote = ref('')
let noteTimer: number | undefined

/** 未手动选择时回落到当前项目或第一个项目 */
const activeProject = computed(
  () =>
    store.projects.find(project => project.id === (selectedProjectId.value ?? store.activeProjectId)) ??
    store.projects[0] ??
    null,
)

const filteredProjects = computed(() => {
  const query = keyword.value.trim().toLowerCase()
  return store.projects.filter(project => {
    if (onlyTemplates.value && !project.isTemplate) return false
    if (onlyFavorites.value && !project.favorite) return false
    return !query || project.title.toLowerCase().includes(query)
  })
})

/** 短暂展示操作结果，避免弹窗打断 */
function flashNote(message: string): void {
  assetNote.value = message
  window.clearTimeout(noteTimer)
  noteTimer = window.setTimeout(() => {
    assetNote.value = ''
  }, 3000)
}

/** 克隆项目并切到副本 */
function cloneProject(projectId: string): void {
  const clone = store.cloneProject(projectId)
  if (!clone) return
  selectedProjectId.value = clone.id
  flashNote(`已克隆为「${clone.title}」`)
}

/** 给当前项目追加标签 */
function addTag(): void {
  const project = activeProject.value
  const tag = tagDraft.value.trim()
  if (!project || !tag) return
  if (!project.tags.includes(tag)) store.updateTags(project.id, [...project.tags, tag])
  tagDraft.value = ''
}

/** 移除当前项目的一个标签 */
function removeTag(tag: string): void {
  const project = activeProject.value
  if (!project) return
  store.updateTags(project.id, project.tags.filter(item => item !== tag))
}

/** 导出项目资产为 JSON 文件 */
function exportAssets(projectId?: string): void {
  if (!projectId) return
  const bundle = store.buildAssetBundle(projectId)
  const name = (activeProject.value?.title ?? 'prompt-assets').replace(/[\\/:*?"<>|]/g, '-')
  const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `${name}-${new Date().toISOString().slice(0, 10)}.json`
  document.body.append(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
  flashNote('已导出 JSON')
}

/** 只做结构校验，导入时全部换新 ID，不会覆盖本地数据 */
function isAssetBundle(value: unknown): value is PromptAssetBundle {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  return record.version === 1 && Array.isArray(record.projects)
}

/** 读取 JSON 资产并合并到本地 */
async function handleImport(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    const parsed: unknown = JSON.parse(await file.text())
    if (!isAssetBundle(parsed)) {
      flashNote('导入失败：不是有效的资产文件')
      return
    }
    const count = store.importAssetBundle(parsed)
    if (!count) {
      flashNote('没有可导入的项目')
      return
    }
    const first = store.projects[0]
    if (first) {
      selectedProjectId.value = first.id
      store.selectProject(first.id)
    }
    flashNote(`已导入 ${count} 个项目`)
  } catch {
    flashNote('导入失败：JSON 解析错误')
  }
}

/** 某项目全部版本，新版本在前 */
function versionsOf(projectId: string): PromptVersion[] {
  return store.versions
    .filter(version => version.projectId === projectId)
    .sort((a, b) => b.createdAt - a.createdAt)
}

const activeVersions = computed(() =>
  activeProject.value ? versionsOf(activeProject.value.id) : [],
)

/** 预览只保留前 8 行，避免卡片过高 */
function preview(content: string): string {
  const lines = content.trim().split('\n')
  return lines.slice(0, 8).join('\n') + (lines.length > 8 ? '\n…' : '')
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** 载入项目与指定版本，交由工作台切换模块 */
function useVersion(version: PromptVersion): void {
  store.selectProject(version.projectId)
  store.selectVersion(version.id)
  emit('select')
}
</script>
