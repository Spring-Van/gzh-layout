<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-hidden bg-app-bg">
    <!-- 一行到底：左侧标题与计数，右侧「按标题搜索 + 模板/收藏开关」 -->
    <header class="flex h-10 shrink-0 items-center gap-2 border-b border-border-subtle bg-surface pl-6 pr-3">
      <h2 class="shrink-0 text-[11px] font-semibold text-text-primary">提示词广场</h2>
      <span class="min-w-0 truncate text-[11px]" :class="note ? 'text-accent' : 'text-text-muted'">
        {{ headerHint }}
      </span>
      <button
        v-if="!note && isFiltering"
        class="shrink-0 text-[10px] text-text-secondary underline-offset-2 transition-colors hover:text-text-primary hover:underline"
        @click="resetFilters"
      >
        清空条件
      </button>

      <div class="ml-auto flex shrink-0 items-center gap-1.5">
        <div class="relative">
          <Search class="pointer-events-none absolute left-1.5 top-1/2 h-3 w-3 -translate-y-1/2 text-text-muted" />
          <input
            v-model="keyword"
            class="h-6 w-40 rounded border border-border-subtle bg-input-bg pl-6 pr-6 text-[11px] text-text-primary placeholder:text-text-muted focus:border-cyan-500/40 focus:outline-none"
            placeholder="搜索标题"
            aria-label="按标题搜索项目"
          />
          <button
            v-if="keyword"
            class="absolute right-1 top-1/2 -translate-y-1/2 rounded p-0.5 text-text-muted transition-colors hover:text-text-primary"
            title="清空搜索"
            @click="keyword = ''"
          >
            <X class="h-3 w-3" />
          </button>
        </div>

        <button
          class="flex h-6 items-center gap-1 rounded border px-1.5 text-[10px] transition-colors"
          :class="onlyTemplates ? 'border-cyan-500/40 text-accent' : 'border-border-subtle text-text-muted hover:text-text-primary'"
          :title="onlyTemplates ? '取消只看模板' : '只看标记为模板的项目'"
          :aria-pressed="onlyTemplates"
          @click="onlyTemplates = !onlyTemplates"
        >
          模板
        </button>
        <button
          class="flex h-6 items-center gap-1 rounded border px-1.5 text-[10px] transition-colors"
          :class="onlyFavorites ? 'border-amber-500/40 text-amber-400' : 'border-border-subtle text-text-muted hover:text-text-primary'"
          :title="onlyFavorites ? '取消只看收藏' : '只看已收藏的项目'"
          :aria-pressed="onlyFavorites"
          @click="onlyFavorites = !onlyFavorites"
        >
          <Star class="h-3 w-3" :fill="onlyFavorites ? 'currentColor' : 'none'" />
          收藏
        </button>
      </div>
    </header>

    <div class="min-h-0 flex-1 overflow-y-auto p-3">
      <div v-if="filteredProjects.length" class="grid grid-cols-1 gap-3 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
        <article
          v-for="project in filteredProjects"
          :key="project.id"
          class="flex cursor-pointer flex-col gap-1.5 rounded border border-border-subtle bg-surface p-3 transition-colors hover:border-cyan-500/40"
          @click="openDetail(project.id)"
        >
          <div class="flex items-center gap-1.5">
            <span class="shrink-0 rounded border px-1 py-0.5 text-[9px]" :class="DOMAIN_META[project.domain].className">
              {{ DOMAIN_META[project.domain].label }}
            </span>
            <span class="shrink-0 rounded border border-border-subtle bg-input-bg px-1 py-0.5 font-mono text-[9px] text-text-secondary">
              {{ versionTag(project.id) }}
            </span>
            <span
              v-if="project.isTemplate"
              class="shrink-0 rounded border border-cyan-500/40 px-1 py-0.5 text-[9px] text-accent"
            >
              模板
            </span>
            <div class="ml-auto flex shrink-0 items-center gap-0.5">
              <button
                class="rounded p-0.5 transition-colors"
                :class="project.favorite ? 'text-amber-400' : 'text-text-muted hover:text-amber-400'"
                :title="project.favorite ? '取消收藏' : '收藏'"
                @click.stop="store.toggleFavorite(project.id)"
              >
                <Star class="h-3.5 w-3.5" :fill="project.favorite ? 'currentColor' : 'none'" />
              </button>
              <button
                class="rounded p-0.5 text-text-muted transition-colors hover:text-text-primary"
                title="克隆项目及全部版本"
                @click.stop="cloneProject(project.id)"
              >
                <Copy class="h-3 w-3" />
              </button>
            </div>
          </div>

          <h3 class="min-h-[2rem] text-[12px] font-medium leading-4 text-text-primary clamp-2">{{ project.title }}</h3>

          <div class="flex min-h-[1rem] flex-wrap gap-1">
            <span
              v-for="tag in project.tags.slice(0, 3)"
              :key="tag"
              class="rounded bg-elevated px-1 py-0.5 text-[9px] text-text-muted"
            >
              #{{ tag }}
            </span>
            <span v-if="project.tags.length > 3" class="text-[9px] text-text-muted">+{{ project.tags.length - 3 }}</span>
          </div>

          <p class="flex items-center gap-2 text-[10px] text-text-muted">
            <span>{{ versionsOf(project.id).length }} 个版本</span>
            <span v-if="runCount(project.id)">· {{ runCount(project.id) }} 次试跑</span>
            <span class="ml-auto">{{ formatTime(project.updatedAt) }}</span>
          </p>

          <div class="mt-0.5 flex items-center gap-1 border-t border-border-subtle pt-2" @click.stop>
            <button
              class="rounded border border-border-subtle px-1.5 py-0.5 text-[10px] text-text-secondary transition-colors hover:text-text-primary disabled:opacity-40"
              :disabled="!latestVersion(project.id)"
              title="复制最新版全文"
              @click="copyProject(project)"
            >
              复制
            </button>
            <button
              class="rounded border border-border-subtle px-1.5 py-0.5 text-[10px] text-text-secondary transition-colors hover:text-text-primary"
              title="查看全部版本与元信息"
              @click="openDetail(project.id)"
            >
              详情
            </button>
            <button
              class="ml-auto rounded border border-border-subtle px-1.5 py-0.5 text-[10px] text-text-muted transition-colors hover:border-rose-500/40 hover:text-rose-400"
              title="删除项目及其全部版本"
              @click="askDelete(project)"
            >
              删除
            </button>
            <button
              class="rounded bg-accent-gradient px-2 py-0.5 text-[10px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-40"
              :disabled="!latestVersion(project.id)"
              title="以最新版本为原文，到优化里再优化一次"
              @click="loadLatest(project.id)"
            >
              优化
            </button>
          </div>
        </article>
      </div>

      <p v-else class="px-2 py-16 text-center text-[11px] text-text-muted">
        {{ store.projects.length ? '没有匹配的项目' : '暂无已保存的提示词，先生成并保存一个版本' }}
      </p>
    </div>

    <Teleport to="body">
      <div
        v-if="detail"
        class="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-6"
        @click.self="closeDetail"
      >
        <section
          role="dialog"
          aria-modal="true"
          aria-label="提示词项目详情"
          class="square-modal flex max-h-[86vh] w-[min(880px,92vw)] flex-col overflow-hidden rounded-lg border border-border-subtle"
        >
          <header class="flex shrink-0 items-start gap-2 border-b border-border-subtle px-4 py-3">
            <div class="min-w-0 flex-1 space-y-1.5">
              <div class="flex items-center gap-1.5">
                <span class="shrink-0 rounded border px-1 py-0.5 text-[9px]" :class="DOMAIN_META[detail.domain].className">
                  {{ DOMAIN_META[detail.domain].label }}
                </span>
                <span class="rounded border border-border-subtle bg-input-bg px-1 py-0.5 font-mono text-[9px] text-text-secondary">
                  {{ versionTag(detail.id) }}
                </span>
                <span class="text-[10px] text-text-muted">
                  {{ versionsOf(detail.id).length }} 个版本 · {{ runCount(detail.id) }} 次试跑
                </span>
              </div>
              <input
                v-model="draftTitle"
                class="w-full bg-transparent text-[13px] font-semibold text-text-primary placeholder-text-muted focus:outline-none"
                placeholder="项目标题"
                @blur="flushProjectMeta"
                @keydown.enter.prevent="flushProjectMeta"
              />
            </div>
            <button class="shrink-0 rounded p-1 text-text-muted transition-colors hover:text-text-primary" title="关闭" @click="closeDetail">
              <X class="h-4 w-4" />
            </button>
          </header>

          <div class="min-h-0 flex-1 space-y-2 overflow-y-auto px-4 py-3">
            <div v-if="detailVersions.length">
              <!-- 版本 tab：横向可滚，版本多了也不换行挤压 -->
              <div class="flex items-center gap-1 overflow-x-auto border-b border-border-subtle pb-1">
                <button
                  v-for="version in detailVersions"
                  :key="version.id"
                  class="flex shrink-0 items-center gap-1 rounded-t border-b-2 px-2 py-1 text-[10px] transition-colors"
                  :class="
                    activeVersion?.id === version.id
                      ? 'border-cyan-500 text-accent'
                      : 'border-transparent text-text-muted hover:text-text-primary'
                  "
                  :title="`${store.versionLabel(version.id)} · ${VERSION_SOURCE_LABEL[version.source]} · ${formatTime(version.createdAt)}`"
                  @click="activeVersionId = version.id"
                >
                  <span class="font-mono">{{ store.versionLabel(version.id) }}</span>
                  <span class="opacity-70">{{ VERSION_SOURCE_LABEL[version.source] }}</span>
                </button>
              </div>

              <div
                v-if="activeVersion"
                :key="activeVersion.id"
                class="rounded border border-border-subtle bg-surface px-3 py-2"
              >
                <div class="flex items-center gap-1.5">
                  <span class="rounded border border-border-subtle bg-input-bg px-1.5 py-0.5 text-[10px] text-text-secondary">
                    {{ store.versionLabel(activeVersion.id) }}
                  </span>
                  <span class="rounded border border-border-subtle px-1.5 py-0.5 text-[10px] text-text-muted">
                    {{ VERSION_SOURCE_LABEL[activeVersion.source] }}
                  </span>
                  <span class="ml-auto shrink-0 text-[10px] text-text-muted">{{ formatTime(activeVersion.createdAt) }}</span>
                </div>
                <input
                  :value="activeVersion.note ?? ''"
                  class="mt-1.5 w-full rounded border border-transparent bg-transparent px-1 py-0.5 text-[10px] text-text-muted placeholder-text-muted hover:border-border-subtle focus:border-border-subtle focus:outline-none"
                  placeholder="添加版本备注"
                  @change="store.updateVersionNote(activeVersion.id, ($event.target as HTMLInputElement).value)"
                />
                <pre class="mt-1 max-h-[42vh] min-h-[7rem] overflow-y-auto whitespace-pre-wrap rounded bg-input-bg px-2 py-1.5 font-mono text-[10px] leading-4 text-text-secondary">{{ activeVersion.content }}</pre>
              </div>
            </div>
            <p v-else class="py-6 text-center text-[11px] text-text-muted">
              该项目还没有版本，生成或优化后保存即可出现。
            </p>
          </div>

          <footer class="flex shrink-0 items-center gap-1 border-t border-border-subtle px-4 py-2">
            <!-- 版本级操作收在这一条：作用于当前 tab 选中的版本 -->
            <div class="ml-auto flex items-center gap-1">
              <button
                class="rounded border border-border-subtle px-2 py-0.5 text-[10px] text-text-secondary transition-colors hover:text-text-primary disabled:opacity-40"
                :disabled="!activeVersion"
                title="复制当前版本全文"
                @click="activeVersion && copyVersion(activeVersion)"
              >
                复制
              </button>
              <button
                class="rounded border px-2 py-0.5 text-[10px] transition-colors"
                :class="
                  detail.isTemplate
                    ? 'border-cyan-500/40 text-accent'
                    : 'border-border-subtle text-text-muted hover:text-text-primary'
                "
                :title="detail.isTemplate ? '取消模板标记' : '标记为带变量的模板，可在广场用「模板」筛选'"
                @click="store.setTemplate(detail.id, !detail.isTemplate)"
              >
                {{ detail.isTemplate ? '已标记模板' : '标记模板' }}
              </button>
              <button
                class="rounded border border-border-subtle px-2 py-0.5 text-[10px] text-text-secondary transition-colors hover:text-text-primary"
                @click="closeDetail"
              >
                关闭
              </button>
            </div>
          </footer>
        </section>
      </div>
    </Teleport>

    <!-- 删除确认：卡片上的删除入口只有一个，确认后连同版本与试跑记录一起删 -->
    <Teleport to="body">
      <div
        v-if="deleteTarget"
        class="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-6"
        @click.self="deleteTarget = null"
      >
        <section
          role="dialog"
          aria-modal="true"
          aria-label="删除项目确认"
          class="square-modal w-[min(340px,92vw)] rounded border border-border-subtle p-4"
        >
          <h3 class="text-[12px] font-semibold text-text-primary">删除这个项目？</h3>
          <p class="mt-1.5 text-[11px] leading-5 text-text-muted">
            「{{ deleteTarget.title }}」的 {{ versionsOf(deleteTarget.id).length }} 个版本与试跑记录会一起删除，不能恢复。
          </p>
          <div class="mt-3 flex items-center justify-end gap-1">
            <button
              class="rounded border border-border-subtle px-2.5 py-1 text-[11px] text-text-secondary transition-colors hover:text-text-primary"
              @click="deleteTarget = null"
            >
              取消
            </button>
            <button
              class="rounded bg-rose-500 px-2.5 py-1 text-[11px] font-medium text-white transition-colors hover:bg-rose-600"
              @click="confirmDelete"
            >
              删除
            </button>
          </div>
        </section>
      </div>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
/**
 * 提示词广场（内嵌面板）：按卡片浏览已保存项目，最近保存的在前。
 * 卡片信息架构对齐 Y-Prompt：类型徽章 / 版本号 / 模板标记 / 标题 / 标签 / 版本与试跑统计。
 * 卡片点击进详情，底部操作条与卡片点击互不干扰（避免「想看全文却误触优化」）。
 * 顶部只保留「按标题搜索 + 模板/收藏筛选」，排序固定最近保存在前；导入导出已移除。
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { Copy, Search, Star, X } from 'lucide-vue-next'
import { usePromptStudioStore } from '@/stores/promptStudio'
import { DOMAIN_META, VERSION_SOURCE_LABEL, type PromptProject, type PromptVersion } from '../types'

const emit = defineEmits<{ select: [] }>()

const store = usePromptStudioStore()
/** 复制/克隆/删除等一次性操作的回执 */
const note = ref('')
let noteTimer: number | undefined

const detailId = ref<string | null>(null)
const detail = computed(() => store.projects.find(project => project.id === detailId.value) ?? null)
/** 详情里的标题草稿：项目对象是响应式数据，直接 v-model 属性会写到只读快照上 */
const draftTitle = ref('')
/** 打开时的原值：只比「用户改过没」，没改就不落库（避免推高 updatedAt 打乱「最新」） */
const initialTitle = ref('')
/** 待删除的项目：非空时弹确认框 */
const deleteTarget = ref<PromptProject | null>(null)
/** 详情里当前查看的版本（tab 选中项），默认最新一版 */
const activeVersionId = ref<string | null>(null)

const detailVersions = computed(() => (detail.value ? versionsOf(detail.value.id) : []))
/** tab 选中的版本；版本被外部删掉时回落到最新一版，避免空白面板 */
const activeVersion = computed(
  () => detailVersions.value.find(version => version.id === activeVersionId.value) ?? detailVersions.value[0] ?? null,
)

/** 项目列表：最近保存的在前 */
const sortedProjects = computed(() => [...store.projects].sort((a, b) => b.updatedAt - a.updatedAt))

/** 搜索词：只匹配标题（说明字段已不展示，不参与搜索） */
const keyword = ref('')
/** 只看模板 / 只看收藏 */
const onlyTemplates = ref(false)
const onlyFavorites = ref(false)

const isFiltering = computed(() => Boolean(keyword.value.trim()) || onlyTemplates.value || onlyFavorites.value)

/** 过滤后的卡片列表：三种条件叠加，排序不变 */
const filteredProjects = computed(() => {
  const query = keyword.value.trim().toLowerCase()
  return sortedProjects.value.filter(project => {
    if (onlyTemplates.value && !project.isTemplate) return false
    if (onlyFavorites.value && !project.favorite) return false
    if (query && !project.title.toLowerCase().includes(query)) return false
    return true
  })
})

/** 清空全部过滤条件，回到完整列表 */
function resetFilters(): void {
  keyword.value = ''
  onlyTemplates.value = false
  onlyFavorites.value = false
}

/** 标题右侧那行小字：操作回执优先，其次筛选结果，最后默认说明 */
const headerHint = computed(() => {
  if (note.value) return note.value
  if (isFiltering.value) return `筛出 ${filteredProjects.value.length} / ${sortedProjects.value.length} 个项目`
  return `${sortedProjects.value.length} 个项目 · 点卡片看详情，点「优化」以该版再优化`
})

/** 短暂展示操作结果，避免弹窗打断 */
function flashNote(message: string): void {
  note.value = message
  window.clearTimeout(noteTimer)
  noteTimer = window.setTimeout(() => {
    note.value = ''
  }, 3000)
}

/** 某项目全部版本，新版本在前 */
function versionsOf(projectId: string): PromptVersion[] {
  return store.versions
    .filter(version => version.projectId === projectId)
    .sort((a, b) => b.createdAt - a.createdAt)
}
function latestVersion(projectId: string): PromptVersion | undefined {
  return versionsOf(projectId)[0]
}

function runCount(projectId: string): number {
  return store.runs.filter(run => run.projectId === projectId).length
}

/** 卡片右上角的版本号：取最新版本的 V 序号 */
function versionTag(projectId: string): string {
  const latest = latestVersion(projectId)
  return latest ? store.versionLabel(latest.id) : '—'
}

function cloneProject(projectId: string): void {
  const clone = store.cloneProject(projectId)
  if (!clone) return
  flashNote(`已克隆为「${clone.title}」`)
}

function copyText(content: string, message: string): void {
  navigator.clipboard.writeText(content).then(
    () => flashNote(message),
    () => flashNote('复制失败，请手动复制'),
  )
}

function copyProject(project: PromptProject): void {
  const latest = latestVersion(project.id)
  if (!latest) return
  copyText(latest.content, `已复制「${project.title}」最新版`)
}

function copyVersion(version: PromptVersion): void {
  copyText(version.content, `已复制 ${store.versionLabel(version.id)} 全文`)
}

/** 点卡片载入最新版 */
function loadLatest(projectId: string): void {
  const latest = latestVersion(projectId)
  if (latest) loadVersion(latest)
}

function loadVersion(version: PromptVersion): void {
  store.selectProject(version.projectId)
  store.selectVersion(version.id)
  detailId.value = null
  activeVersionId.value = null
  emit('select')
}

function openDetail(projectId: string): void {
  const project = store.projects.find(item => item.id === projectId)
  if (!project) return
  detailId.value = projectId
  draftTitle.value = project.title
  initialTitle.value = project.title
  activeVersionId.value = versionsOf(projectId)[0]?.id ?? null
}

/** 标题失焦即落库；内容没变就不写，避免推高 updatedAt 影响「最新」排序 */
function flushProjectMeta(): void {
  const project = detail.value
  if (!project) return
  if (draftTitle.value === initialTitle.value) return
  const title = draftTitle.value.trim()
  if (!title || title === project.title) return
  initialTitle.value = title
  store.updateProject(project.id, { title })
}

function closeDetail(): void {
  flushProjectMeta()
  detailId.value = null
  activeVersionId.value = null
}

/** 卡片上的删除：先弹确认框，避免误点直接删掉整条版本线 */
function askDelete(project: PromptProject): void {
  deleteTarget.value = project
}

function confirmDelete(): void {
  const target = deleteTarget.value
  if (!target) return
  deleteTarget.value = null
  if (detailId.value === target.id) {
    detailId.value = null
    activeVersionId.value = null
  }
  store.deleteProject(target.id)
  flashNote(`已删除「${target.title}」`)
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** Esc 关闭弹层：删除确认优先于详情，与其它弹窗保持一致 */
function handleKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return
  if (deleteTarget.value) {
    deleteTarget.value = null
    return
  }
  if (detailId.value) closeDetail()
}

onMounted(() => window.addEventListener('keydown', handleKeydown))
onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown)
  window.clearTimeout(noteTimer)
})
</script>

<style scoped>
/* 弹窗底色必须是实色：--bg-app 在暗色主题是渐变（背景图），不能当背景色用；
   这里直接写死浅色/暗色两档实色，保证任何主题下都不透出背后的内容。 */
.square-modal {
  background-color: #ffffff;
}

html.dark .square-modal {
  background-color: #0f172a;
}

/* Tailwind 的 line-clamp 依赖插件，卡片定高截断直接写 CSS 更稳 */
.clamp-2 {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
</style>
