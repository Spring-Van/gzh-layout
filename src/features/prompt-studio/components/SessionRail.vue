<template>
  <div
    class="relative flex shrink-0 transition-[width] duration-300 ease-in-out"
    :style="{ width: collapsed ? '0px' : '11rem' }"
  >
    <aside
      class="flex h-full w-full flex-col overflow-hidden bg-surface transition-[border-color] duration-300"
      :class="collapsed ? 'border-r-0' : 'border-r border-border-subtle'"
    >
      <div
        class="flex h-full w-44 shrink-0 flex-col transition-opacity duration-200"
        :class="collapsed ? 'pointer-events-none opacity-0' : 'opacity-100'"
      >
        <div class="flex h-10 shrink-0 items-center gap-1 border-b border-border-subtle px-2">
          <h2 class="min-w-0 flex-1 truncate text-[11px] font-semibold text-text-primary">
            {{ mode === 'optimize' ? '优化会话' : '生成会话' }}
          </h2>
          <button
            class="rounded-md border border-border-subtle p-1 text-text-muted transition-colors hover:text-text-primary disabled:opacity-40"
            title="新建会话"
            :disabled="busy"
            @click="emit('create')"
          >
            <Plus class="h-3.5 w-3.5" />
          </button>
        </div>

        <div class="min-h-0 flex-1 space-y-1 overflow-y-auto p-1.5">
          <div
            v-for="item in sessions"
            :key="item.id"
            class="group rounded-lg border px-2 py-1.5 transition-colors"
            :class="
              item.id === activeId
                ? 'border-cyan-500/40 bg-cyan-500/10'
                : 'border-transparent hover:bg-elevated'
            "
            :title="item.title"
            @click="selectSession(item.id)"
          >
            <div v-if="editingId === item.id" class="flex items-center gap-1" @click.stop>
              <!--
                编辑态必须有「能点得到」的出口：键盘 Enter/Esc + 两个按钮。
                只靠失焦提交时，一旦页面上的按钮都是 disabled（点 disabled 不会移走焦点），就会卡在编辑态出不来。
              -->
              <input
                :ref="bindEditInput"
                v-model="editingTitle"
                class="min-w-0 flex-1 rounded border border-cyan-500/40 bg-input-bg px-1.5 py-0.5 text-[11px] text-text-primary focus:outline-none"
                @click.stop
                @keydown.enter.prevent="commitRename"
                @keydown.esc.prevent="cancelRename"
                @blur="commitRename"
              />
              <button
                class="rounded p-0.5 text-text-muted transition-colors hover:text-emerald-500"
                title="保存名称"
                @mousedown.prevent
                @click.stop="commitRename"
              >
                <Check class="h-3 w-3" />
              </button>
              <button
                class="rounded p-0.5 text-text-muted transition-colors hover:text-rose-400"
                title="取消重命名"
                @mousedown.prevent
                @click.stop="cancelRename"
              >
                <X class="h-3 w-3" />
              </button>
            </div>
            <template v-else>
              <p class="truncate text-[11px] text-text-primary">{{ item.title }}</p>
              <div class="mt-0.5 flex items-center">
                <span class="truncate text-[10px] text-text-muted">{{ formatTime(item.updatedAt) }}</span>
                <div class="ml-auto flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                  <button
                    class="rounded p-0.5 text-text-muted transition-colors hover:text-text-primary disabled:opacity-40"
                    title="重命名会话"
                    :disabled="busy"
                    @click.stop="startRename(item)"
                  >
                    <Pencil class="h-3 w-3" />
                  </button>
                  <button
                    class="rounded p-0.5 text-text-muted transition-colors hover:text-rose-400 disabled:opacity-40"
                    title="删除会话"
                    :disabled="busy"
                    @click.stop="emit('delete', item.id)"
                  >
                    <Trash2 class="h-3 w-3" />
                  </button>
                </div>
              </div>
            </template>
          </div>

          <p v-if="!sessions.length" class="px-2 py-8 text-center text-[11px] leading-relaxed text-text-muted">
            还没有会话<br />点右上角新建一个
          </p>
        </div>
      </div>
    </aside>

    <!-- 抽屉把手：垂直居中，始终半露在左边缘，随展开宽度平移 -->
    <button
      class="absolute top-1/2 z-10 flex h-8 w-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-border-subtle bg-surface text-text-muted shadow-md transition-[left,color] duration-300 ease-in-out hover:bg-elevated hover:text-text-primary"
      :style="{ left: collapsed ? '0px' : '11rem' }"
      :title="collapsed ? '展开会话列表' : '收起会话列表'"
      @click="collapsed = !collapsed"
    >
      <ChevronRight v-if="collapsed" class="h-3.5 w-3.5 translate-x-2" />
      <ChevronLeft v-else class="h-3.5 w-3.5" />
    </button>
  </div>
</template>

<script setup lang="ts">
/**
 * 会话栏：按当前模块列出历史会话，支持新建、切换、重命名与删除。
 * 运行中（busy）禁止切换，避免中断正在流式输出的生成流程。
 */
import { nextTick, ref, watch } from 'vue'
import type { ComponentPublicInstance } from 'vue'
import { Check, Pencil, Plus, ChevronLeft, ChevronRight, Trash2, X } from 'lucide-vue-next'
import type { StudioSession } from '../types'

const props = defineProps<{
  sessions: StudioSession[]
  activeId: string | null
  mode: 'generate' | 'optimize'
  busy: boolean
}>()

const emit = defineEmits<{
  create: []
  select: [id: string]
  delete: [id: string]
  rename: [id: string, title: string]
}>()

const editingId = ref<string | null>(null)
const editingTitle = ref('')
const editInput = ref<HTMLInputElement | null>(null)
/** 默认收起，只保留一个展开箭头 */
const collapsed = ref(true)

/** v-for 内的模板 ref 会变成数组，用函数 ref 始终指向当前编辑框 */
function bindEditInput(el: Element | ComponentPublicInstance | null): void {
  editInput.value = el instanceof HTMLInputElement ? el : null
}

/** 运行中的会话不允许切换，避免把流式内容写进另一条会话 */
function selectSession(id: string): void {
  if (props.busy || id === props.activeId) return
  emit('select', id)
}

/** 会话被删除或切到别的会话时，编辑态必须自己退出来（否则输入框会一直挂着） */
watch(
  () => props.sessions.map(item => item.id).join(','),
  () => {
    if (editingId.value && !props.sessions.some(item => item.id === editingId.value)) editingId.value = null
  },
)
watch(() => props.activeId, () => { editingId.value = null })

async function startRename(session: StudioSession): Promise<void> {
  if (props.busy) return
  editingId.value = session.id
  editingTitle.value = session.title
  await nextTick()
  editInput.value?.focus()
  editInput.value?.select()
}

function commitRename(): void {
  const id = editingId.value
  if (!id) return
  const title = editingTitle.value.trim()
  editingId.value = null
  if (title) emit('rename', id, title)
}

function cancelRename(): void {
  editingId.value = null
}

/** 列表用的相对时间：刚刚 / N 分钟前 / N 小时前 / MM-DD */
function formatTime(timestamp: number): string {
  const diff = Date.now() - timestamp
  const minute = 60_000
  if (diff < minute) return '刚刚'
  if (diff < 60 * minute) return `${Math.floor(diff / minute)} 分钟前`
  if (diff < 24 * 60 * minute) return `${Math.floor(diff / (60 * minute))} 小时前`
  const date = new Date(timestamp)
  return `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}
</script>
