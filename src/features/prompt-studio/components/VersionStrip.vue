<template>
  <div class="flex h-10 shrink-0 items-center gap-2 border-t border-border-subtle bg-surface px-3">
    <span class="shrink-0 text-[10px] text-text-muted">版本</span>
    <div class="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
      <button
        v-for="version in store.projectVersions"
        :key="version.id"
        class="shrink-0 rounded-md border px-2 py-0.5 text-[11px] transition-colors"
        :class="
          version.id === store.activeVersionId
            ? 'border-cyan-500/40 bg-cyan-500/10 text-accent'
            : 'border-border-subtle text-text-secondary hover:text-text-primary'
        "
        :title="`${VERSION_SOURCE_LABEL[version.source]}${version.note ? ' · ' + version.note : ''}`"
        :disabled="disabled"
        @click="emit('select', version.id)"
      >
        {{ store.versionLabel(version.id) }}
        <span v-if="store.activeProject?.baselineVersionId === version.id" class="text-amber-400">★</span>
      </button>
      <span v-if="!store.projectVersions.length" class="text-[10px] text-text-muted">暂无版本，保存后出现</span>
    </div>

    <div class="flex shrink-0 items-center gap-1">
      <button
        class="rounded-md border border-border-subtle px-2 py-0.5 text-[11px] text-text-secondary transition-colors hover:text-text-primary disabled:opacity-40"
        :disabled="disabled || !store.activeVersion"
        @click="store.activeVersion && store.setBaseline(store.activeVersion.id)"
      >
        {{ store.activeProject?.baselineVersionId === store.activeVersionId ? '取消基线' : '设为基线' }}
      </button>
      <button
        class="rounded-md border border-border-subtle px-2 py-0.5 text-[11px] text-text-secondary transition-colors hover:text-text-primary disabled:opacity-40"
        :disabled="disabled || !store.activeVersion || isLatestSelected"
        :title="rollbackTitle"
        @click="store.activeVersion && emit('rollback', store.activeVersion.id)"
      >
        {{ rollbackLabel }}
      </button>
      <button
        class="rounded-md border border-border-subtle px-2 py-0.5 text-[11px] text-text-secondary transition-colors hover:text-text-primary disabled:opacity-40"
        :disabled="store.projectVersions.length < 2"
        @click="emit('compare')"
      >
        对比
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 底部版本条：点选版本、标记基线、回滚（以选中版本内容派生新版本）、对比。
 * 点选与回滚都会替换编辑区草稿，由父级负责未保存编辑的确认。
 */
import { computed } from 'vue'
import { usePromptStudioStore } from '@/stores/promptStudio'
import { VERSION_SOURCE_LABEL } from '../types'

defineProps<{ disabled?: boolean }>()
const emit = defineEmits<{
  select: [id: string]
  rollback: [id: string]
  compare: []
}>()

const store = usePromptStudioStore()

/** 选中的是否最新版：对最新版没有可回滚的目标，避免产出与自身相同的无意义版本 */
const isLatestSelected = computed(() => store.projectVersions.at(-1)?.id === store.activeVersionId)

const rollbackLabel = computed(() => {
  const current = store.activeVersion
  return current && !isLatestSelected.value ? `回滚到 ${store.versionLabel(current.id)}` : '回滚'
})

const rollbackTitle = computed(() => {
  const current = store.activeVersion
  if (!current) return ''
  if (isLatestSelected.value) return '先在上方点选要回滚到的历史版本'
  return `以 ${store.versionLabel(current.id)} 的内容新建一个版本，历史版本不会被删除`
})
</script>
