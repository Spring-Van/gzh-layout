<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-hidden bg-app-bg">
    <header class="flex h-10 shrink-0 items-center gap-2 border-b border-border-subtle bg-surface pl-6 pr-3">
      <h2 class="shrink-0 text-[11px] font-semibold text-text-primary">提示词广场</h2>
      <span class="min-w-0 truncate text-[11px] text-text-muted">已保存的提示词与历史版本，点选版本即载入工作台</span>
      <div class="ml-auto flex w-48 shrink-0 items-center gap-1.5 rounded-md border border-border-subtle bg-input-bg px-2 py-0.5">
        <Search class="h-3.5 w-3.5 shrink-0 text-text-muted" />
        <input
          v-model="keyword"
          class="min-w-0 flex-1 bg-transparent text-[11px] text-text-primary placeholder-text-muted focus:outline-none"
          placeholder="搜索项目"
        />
      </div>
    </header>

    <div class="flex min-h-0 flex-1">
      <aside class="flex w-72 shrink-0 flex-col border-r border-border-subtle">
        <div class="min-h-0 flex-1 space-y-1 overflow-y-auto p-3">
          <button
            v-for="project in filteredProjects"
            :key="project.id"
            class="w-full rounded-lg border px-3 py-2 text-left transition-colors"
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
            </div>
            <p class="mt-1 text-[11px] text-text-muted">
              {{ versionsOf(project.id).length }} 个版本 · {{ formatTime(project.updatedAt) }}
            </p>
          </button>

          <p v-if="!filteredProjects.length" class="px-2 py-8 text-center text-[11px] text-text-muted">
            {{ store.projects.length ? '没有匹配的项目' : '暂无已保存的提示词，先生成并保存一个版本' }}
          </p>
        </div>
      </aside>

      <section class="flex min-w-0 flex-1 flex-col">
        <div class="flex h-10 shrink-0 items-center gap-2 border-b border-border-subtle px-4">
          <span class="min-w-0 truncate text-[11px] font-medium text-text-primary">{{ activeProject?.title || '选择一个项目' }}</span>
          <span v-if="activeProject" class="shrink-0 text-[11px] text-text-muted">{{ activeVersions.length }} 个版本</span>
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
import { Search } from 'lucide-vue-next'
import { usePromptStudioStore } from '@/stores/promptStudio'
import { DOMAIN_META, VERSION_SOURCE_LABEL, type PromptVersion } from '../types'

const emit = defineEmits<{ select: [] }>()

const store = usePromptStudioStore()
const keyword = ref('')
const selectedProjectId = ref<string | null>(store.activeProjectId)

/** 未手动选择时回落到当前项目或第一个项目 */
const activeProject = computed(
  () =>
    store.projects.find(project => project.id === (selectedProjectId.value ?? store.activeProjectId)) ??
    store.projects[0] ??
    null,
)

const filteredProjects = computed(() => {
  const query = keyword.value.trim().toLowerCase()
  if (!query) return store.projects
  return store.projects.filter(project => project.title.toLowerCase().includes(query))
})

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
