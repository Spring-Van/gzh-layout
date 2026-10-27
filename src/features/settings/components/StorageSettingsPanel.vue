<template>
  <div class="flex h-full min-h-0 flex-col">
    <header class="shrink-0 border-b border-border-subtle px-6 pb-3 pt-4">
      <h2 class="text-base font-semibold text-text-primary">存储与上传</h2>
      <p class="mt-0.5 text-xs text-text-secondary">导出目录与图床凭据配置</p>
    </header>

    <div class="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
      <section class="space-y-3">
        <div>
          <h3 class="text-sm font-medium text-text-primary">导出路径</h3>
          <p class="mt-1 text-xs leading-relaxed text-text-secondary">
            导出的 ZIP 文件将保存到此目录，留空时使用系统下载目录。
          </p>
        </div>
        <div class="flex items-center gap-2">
          <input
            v-model="exportDir"
            type="text"
            readonly
            placeholder="未配置，默认使用系统下载目录"
            class="field-control min-w-0 flex-1"
          />
          <button
            type="button"
            class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border-subtle bg-elevated text-text-primary transition-colors hover:border-border-strong"
            title="选择文件夹"
            @click="selectExportDir"
          >
            <FolderOpen class="h-4 w-4" />
          </button>
          <button
            type="button"
            class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-gradient text-white transition-opacity hover:opacity-90"
            title="保存导出路径"
            @click="saveExportDir"
          >
            <Save class="h-4 w-4" />
          </button>
          <button
            v-if="exportDir"
            type="button"
            class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border-subtle text-text-muted transition-colors hover:border-red-500/30 hover:text-red-400"
            title="恢复默认下载目录"
            @click="clearExportDir"
          >
            <RotateCcw class="h-4 w-4" />
          </button>
        </div>
      </section>

      <section class="space-y-3 border-t border-border-subtle pt-5">
        <div>
          <h3 class="text-sm font-medium text-text-primary">PicGo API Key</h3>
          <p class="mt-1 text-xs leading-relaxed text-text-secondary">
            用于漫画图片上传，保存后由操作系统凭据服务加密。
          </p>
        </div>
        <div class="flex items-center gap-2">
          <div class="relative min-w-0 flex-1">
            <input
              v-model="picgoApiKey"
              :type="showApiKey ? 'text' : 'password'"
              autocomplete="off"
              placeholder="输入 PicGo API Key"
              class="field-control pr-10"
            />
            <button
              type="button"
              class="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-text-muted hover:text-text-primary"
              :title="showApiKey ? '隐藏密钥' : '显示密钥'"
              @click="showApiKey = !showApiKey"
            >
              <EyeOff v-if="showApiKey" class="h-4 w-4" />
              <Eye v-else class="h-4 w-4" />
            </button>
          </div>
          <button
            type="button"
            class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-gradient text-white transition-opacity hover:opacity-90"
            title="保存 PicGo API Key"
            @click="savePicgoApiKey"
          >
            <Save class="h-4 w-4" />
          </button>
          <button
            v-if="picgoApiKey"
            type="button"
            class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border-subtle text-text-muted transition-colors hover:border-red-500/30 hover:text-red-400"
            title="删除 PicGo API Key"
            @click="clearPicgoApiKey"
          >
            <Trash2 class="h-4 w-4" />
          </button>
        </div>
      </section>

      <section class="space-y-3 border-t border-border-subtle pt-5">
        <div>
          <h3 class="text-sm font-medium text-text-primary">磁盘图片</h3>
          <p class="mt-1 text-xs leading-relaxed text-text-secondary">
            成品图、上传图、参考图与生图历史都保存在本机。孤儿指已经没有任何地方引用的文件，清理后无法恢复。
          </p>
        </div>

        <div class="divide-y divide-border-subtle rounded border border-border-subtle">
          <div
            v-for="bucket in buckets"
            :key="bucket.key"
            class="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-4 px-3 py-2.5"
          >
            <div class="min-w-0">
              <div class="text-xs text-text-primary">{{ bucket.label }}</div>
              <div class="mt-0.5 truncate text-[11px] text-text-muted">{{ bucket.hint }}</div>
            </div>
            <div class="whitespace-nowrap text-xs tabular-nums text-text-secondary">
              {{ bucket.data ? `${bucket.data.files} 个 · ${formatBytes(bucket.data.bytes)}` : '—' }}
            </div>
            <div class="min-w-[7.5rem] text-right">
              <span
                v-if="!bucket.data"
                class="text-[11px] text-text-muted"
              >—</span>
              <span
                v-else-if="!bucket.data.safeToClean"
                class="text-[11px] text-red-400"
              >元数据不可读，已跳过</span>
              <span
                v-else-if="bucket.data.orphanFiles"
                class="inline-block rounded bg-amber-500/10 px-1.5 py-0.5 text-[11px] tabular-nums text-amber-500"
              >孤儿 {{ bucket.data.orphanFiles }} 个 · {{ formatBytes(bucket.data.orphanBytes) }}</span>
              <span v-else class="text-[11px] text-text-muted">无孤儿</span>
            </div>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            class="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border-subtle px-3 text-xs text-text-secondary transition-colors hover:border-border-strong hover:text-text-primary disabled:opacity-50"
            :disabled="loadingUsage || cleaning"
            @click="loadUsage"
          >
            <RefreshCw class="h-3.5 w-3.5" :class="loadingUsage ? 'animate-spin' : ''" />
            刷新占用
          </button>
          <button
            type="button"
            class="inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs transition-colors disabled:opacity-50"
            :class="confirming
              ? 'border-amber-500/50 bg-amber-500/10 text-amber-500'
              : 'border-border-subtle text-text-secondary hover:border-border-strong hover:text-text-primary'"
            :disabled="cleaning || !totalOrphanFiles"
            @click="requestClean"
          >
            <Trash2 class="h-3.5 w-3.5" />
            {{ cleanLabel }}
          </button>
          <span v-if="usage" class="text-[11px] text-text-muted">
            合计 {{ usage.totalFiles }} 个文件 · {{ formatBytes(usage.totalBytes) }}
          </span>
        </div>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { Eye, EyeOff, FolderOpen, RefreshCw, RotateCcw, Save, Trash2 } from 'lucide-vue-next';
import { comicDb, comicImageStorage } from '@/api/comic';
import { selectFolder } from '@/api/native';
import { useToast } from '@/hooks/useToast';
import type { ImageStorageUsage } from '@/types/imageStorage';

const exportDir = ref('');
const picgoApiKey = ref('');
const showApiKey = ref(false);
const { success: toastSuccess, error: toastError, toast } = useToast();

// ===== 磁盘图片 =====

const usage = ref<ImageStorageUsage | null>(null);
const loadingUsage = ref(false);
const cleaning = ref(false);
/** 清理是两段式：第一下只亮成「确认清理」，第二下才真删（删文件不可恢复） */
const confirming = ref(false);
let confirmTimer: number | null = null;

const totalOrphanFiles = computed(() => usage.value?.totalOrphanFiles ?? 0);

const buckets = computed(() => [
  {
    key: 'comic',
    label: '项目图片',
    hint: '生成 / 上传 / 参考图',
    data: usage.value?.comic ?? null,
  },
  {
    key: 'history',
    label: '图片历史',
    hint: '生图工作台的历史记录',
    data: usage.value?.history ?? null,
  },
]);

const cleanLabel = computed(() => {
  if (cleaning.value) return '清理中…';
  if (!totalOrphanFiles.value) return '没有可清理的孤儿';
  if (confirming.value) {
    return `确认清理 ${totalOrphanFiles.value} 个（${formatBytes(usage.value?.totalOrphanBytes ?? 0)}）`;
  }
  return `清理孤儿图片 · ${formatBytes(usage.value?.totalOrphanBytes ?? 0)}`;
});

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

async function loadUsage() {
  if (loadingUsage.value) return;
  loadingUsage.value = true;
  try {
    usage.value = await comicImageStorage.getUsage();
  } catch (error) {
    console.warn('[settings] 读取磁盘图片占用失败', error);
    toastError('读取磁盘占用失败');
  } finally {
    loadingUsage.value = false;
  }
}

function requestClean() {
  if (!totalOrphanFiles.value || cleaning.value) return;
  if (!confirming.value) {
    confirming.value = true;
    if (confirmTimer) window.clearTimeout(confirmTimer);
    confirmTimer = window.setTimeout(() => { confirming.value = false; }, 6000);
    return;
  }
  void runClean();
}

async function runClean() {
  if (confirmTimer) {
    window.clearTimeout(confirmTimer);
    confirmTimer = null;
  }
  confirming.value = false;
  cleaning.value = true;
  try {
    const result = await comicImageStorage.cleanOrphans();
    usage.value = result;
    if (result.removedFiles > 0) {
      toastSuccess(`已清理 ${result.removedFiles} 个孤儿文件，释放 ${formatBytes(result.removedBytes)}`);
    } else {
      toast('没有可清理的孤儿文件');
    }
  } catch (error) {
    console.warn('[settings] 清理孤儿图片失败', error);
    toastError('清理失败，请稍后再试');
  } finally {
    cleaning.value = false;
  }
}

async function loadSettings() {
  const settings = await comicDb.getAppSettings();
  exportDir.value = settings.exportDir || '';
  picgoApiKey.value = settings.picgoApiKey || '';
}

async function selectExportDir() {
  const folder = await selectFolder();
  if (folder) exportDir.value = folder;
}

async function saveExportDir() {
  await comicDb.saveAppSettings({ exportDir: exportDir.value.trim() || undefined });
  toastSuccess('导出路径已保存');
}

async function clearExportDir() {
  exportDir.value = '';
  await comicDb.saveAppSettings({ exportDir: undefined });
  toastSuccess('已恢复默认下载目录');
}

async function savePicgoApiKey() {
  const apiKey = picgoApiKey.value.trim();
  if (!apiKey) return;
  await comicDb.saveAppSettings({ picgoApiKey: apiKey });
  picgoApiKey.value = apiKey;
  showApiKey.value = false;
  toastSuccess('PicGo API Key 已加密保存');
}

async function clearPicgoApiKey() {
  picgoApiKey.value = '';
  await comicDb.saveAppSettings({ picgoApiKey: undefined });
  toastSuccess('PicGo API Key 已删除');
}

onBeforeUnmount(() => {
  if (confirmTimer) window.clearTimeout(confirmTimer);
});

onMounted(() => {
  void loadSettings();
  void loadUsage();
});
</script>

<style scoped>
.field-control {
  width: 100%;
  border-radius: 0.5rem;
  border: 1px solid var(--border-subtle);
  background: var(--bg-input);
  padding: 0.5rem 0.75rem;
  color: var(--text-primary);
  font-size: 0.875rem;
  outline: none;
}

.field-control:focus {
  border-color: rgb(6 182 212 / 0.5);
}
</style>
