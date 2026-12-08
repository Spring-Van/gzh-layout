<template>
  <Teleport to="body">
  <div
    v-if="visible"
    class="fixed inset-0 bg-slate-900/40 z-50 flex items-center justify-center"
    @click.self="$emit('close')"
  >
    <div
      class="bg-white w-full h-full overflow-hidden flex flex-col"
    >
      <!-- 头部 -->
      <div
        class="px-6 py-4 border-b border-slate-100 flex justify-between items-center bg-slate-50 flex-shrink-0"
      >
        <h3 class="font-bold text-slate-800">排版模板全局配置</h3>
        <button
          class="text-slate-400 hover:text-slate-600"
          @click="$emit('close')"
        >
          <svg
            class="w-5 h-5"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              d="M6 18L18 6M6 6l12 12"
            ></path>
          </svg>
        </button>
      </div>

      <!-- 内容区域 -->
      <div class="flex-1 overflow-hidden flex">
        <!-- 左侧：模板列表 -->
        <div class="w-64 border-r border-slate-200 bg-slate-50 flex flex-col">
          <div class="p-4 border-b border-slate-200">
            <button
              @click="handleNewTemplate"
              class="w-full bg-primary text-white text-sm font-medium py-2 rounded-lg hover:bg-primary-hover transition flex items-center justify-center gap-2"
            >
              <svg
                class="w-4 h-4"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="2"
                  d="M12 4v16m8-8H4"
                ></path>
              </svg>
              新建模板
            </button>
          </div>
          <div class="flex-1 overflow-y-auto p-3 space-y-2">
            <div
              v-for="template in sortedTemplates"
              :key="template.id"
              class="p-3 border border-slate-200 rounded-lg cursor-pointer hover:border-primary transition"
              :class="{
                'border-primary bg-blue-50': selectedTemplateId === template.id,
              }"
              @click="selectTemplate(template.id)"
            >
              <div class="flex items-center gap-2">
                <p class="text-sm font-medium text-slate-800 truncate flex-1">
                  {{ template.name }}
                </p>
                <span
                  v-if="template.isDefault"
                  class="text-[10px] px-1.5 py-0.5 bg-primary text-white rounded font-medium"
                >
                  默认
                </span>
              </div>
              <p class="text-xs text-slate-500 truncate mt-1">
                {{ template.description || "无描述" }}
              </p>
              <div class="flex justify-between items-center mt-2">
                <span class="text-[10px] text-slate-400">{{
                  formatDate(template.updatedAt)
                }}</span>
                <div class="flex gap-1">
                  <button
                    @click.stop="editTemplate(template)"
                    class="text-slate-400 hover:text-primary transition"
                  >
                    <svg
                      class="w-4 h-4"
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        stroke-width="2"
                        d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"
                      ></path>
                    </svg>
                  </button>
                  <button
                    @click.stop="deleteTemplate(template.id)"
                    class="text-slate-400 hover:text-red-500 transition"
                  >
                    <svg
                      class="w-4 h-4"
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        stroke-width="2"
                        d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
                      ></path>
                    </svg>
                  </button>
                </div>
              </div>
            </div>
            <p
              v-if="templateStore.customTemplates.length === 0"
              class="text-sm text-slate-500 text-center py-4"
            >
              暂无自定义模板
            </p>
          </div>
        </div>

        <!-- 右侧：编辑器或预览 -->
        <div class="flex-1 overflow-hidden">
          <TemplateEditor
            v-if="templateStore.showEditor || editingTemplate"
            :template="editingTemplate"
            @save="handleSaveTemplate"
            @cancel="handleCancelEdit"
          />
          <div
            v-else-if="selectedTemplate"
            class="w-full h-full flex items-center justify-center p-4 lg:p-8 relative overflow-hidden bg-slate-100/50"
          >
            <PhoneMockup>
              <h1
                class="text-[22px] font-bold mb-3 leading-snug text-slate-900"
              >
                {{ selectedTemplate.name || "标题加载中..." }}
              </h1>
              <div
                class="flex items-center gap-2 text-sm text-slate-500 mb-6 font-medium"
              >
                <span class="text-[#576b95]">{{
                  selectedTemplate.description || "模板描述"
                }}</span>
              </div>

              <div v-html="selectedTemplatePreview" class="template-preview-reset"></div>
              <div class="mt-16 mb-8 text-center text-slate-400 text-xs">
                — 预览到底部了 —
              </div>
            </PhoneMockup>
          </div>
          <div v-else class="w-full h-full flex items-center justify-center">
            <div class="text-center">
              <svg
                class="w-12 h-12 text-slate-300 mx-auto mb-3"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="2"
                  d="M4 5a1 1 0 011-1h14a1 1 0 011 1v2a1 1 0 01-1 1H5a1 1 0 01-1-1V5zM4 13a1 1 0 011-1h6a1 1 0 011 1v6a1 1 0 01-1 1H5a1 1 0 01-1-1v-6zM16 13a1 1 0 011-1h2a1 1 0 011 1v6a1 1 0 01-1 1h-2a1 1 0 01-1-1v-6z"
                ></path>
              </svg>
              <p class="text-slate-500 text-sm">点击新建模板开始创建</p>
              <p class="text-slate-400 text-xs mt-1">
                或从左侧选择一个模板进行预览
              </p>
            </div>
          </div>
        </div>
      </div>

      <!-- 底部 -->
      <!-- <div
        v-if="!templateStore.showEditor && !editingTemplate"
        class="px-6 py-4 bg-slate-50 border-t border-slate-100 flex justify-end gap-3 flex-shrink-0"
      >
        <button
          class="px-4 py-2 text-sm text-slate-600 hover:bg-slate-200 rounded"
          @click="$emit('close')"
        >
          关闭
        </button>
        <button
          v-if="selectedTemplateId"
          class="px-4 py-2 text-sm bg-primary text-white rounded hover:bg-primary-hover transition"
          @click="handleSelectTemplate"
        >
          选择此模板
        </button>
      </div> -->
    </div>
  </div>
  </Teleport>
</template>

<script setup lang="ts">
import { ref, computed, watch } from "vue";
import { useToast } from "../../hooks/useToast";
import { useTemplateStore } from "../../stores/template";
import TemplateEditor from "../common/TemplateEditor.vue";
import PhoneMockup from "../common/PhoneMockup.vue";
import { askConfirm } from "../../hooks/useConfirm";
import type { CustomTemplate } from "../../types";

interface Props {
  visible: boolean;
}

const props = defineProps<Props>();
defineEmits<{
  (e: "close"): void;
  (e: "select", templateId: string): void;
}>();
const { success } = useToast();

const templateStore = useTemplateStore();
const selectedTemplateId = ref<string>("");
const editingTemplate = ref<CustomTemplate | undefined>(undefined);

watch(
  () => props.visible,
  (newVal) => {
    if (newVal) {
      if (templateStore.customTemplates.length === 0) {
        templateStore.openEditor();
      } else {
        selectedTemplateId.value = sortedTemplates.value[0]?.id || "";
      }
    }
  },
  { immediate: true },
);

const sortedTemplates = computed(() => {
  return [...templateStore.customTemplates].sort((a, b) => {
    if (a.isDefault && !b.isDefault) return -1;
    if (!a.isDefault && b.isDefault) return 1;
    return 0;
  });
});

const selectedTemplate = computed<CustomTemplate | undefined>(() => {
  if (!selectedTemplateId.value) return undefined;
  return templateStore.customTemplates.find(
    (t) => t.id === selectedTemplateId.value,
  );
});

const selectedTemplatePreview = computed(() => {
  if (!selectedTemplate.value) return "";
  let html = selectedTemplate.value.html;
  html = html.replace(
    /`https:\/\/toai\.art\/b1\.png`/g,
    "https://via.placeholder.com/400x500",
  );
  html = html.replace(/`/g, "");
  return html;
});

function formatDate(dateString: string): string {
  const date = new Date(dateString);
  return date.toLocaleDateString("zh-CN");
}

function selectTemplate(templateId: string) {
  selectedTemplateId.value = templateId;
  if (editingTemplate.value || templateStore.showEditor) {
    const template = templateStore.customTemplates.find(
      (t) => t.id === templateId,
    );
    if (template) {
      editingTemplate.value = { ...template };
      templateStore.closeEditor();
    }
  }
}

function editTemplate(template: CustomTemplate) {
  editingTemplate.value = { ...template };
  templateStore.closeEditor();
}

function handleNewTemplate() {
  editingTemplate.value = undefined;
  selectedTemplateId.value = "";
  templateStore.openEditor();
}

function handleSaveTemplate(template: CustomTemplate) {
  if (editingTemplate.value) {
    templateStore.updateTemplate(template);
    success("模板更新成功");
  } else {
    templateStore.addTemplate(template);
    success("模板保存成功");
  }
  selectedTemplateId.value = template.id;
  editingTemplate.value = { ...template };
}

function handleCancelEdit() {
  editingTemplate.value = undefined;
  templateStore.closeEditor();
}

async function deleteTemplate(templateId: string) {
  if (await askConfirm({ title: "删除模板", message: "确定要删除此模板吗？", tone: "danger" })) {
    await templateStore.deleteTemplate(templateId);
    if (selectedTemplateId.value === templateId) {
      selectedTemplateId.value = "";
    }
    if (editingTemplate.value?.id === templateId) {
      editingTemplate.value = undefined;
    }
    success("模板已删除");
  }
}
</script>

<style scoped>
.template-preview-reset {
  all: initial;
  display: block;
}

.template-preview-reset :deep(p) {
  margin: 1em 0;
}
.template-preview-reset :deep(h1),
.template-preview-reset :deep(h2),
.template-preview-reset :deep(h3),
.template-preview-reset :deep(h4),
.template-preview-reset :deep(h5),
.template-preview-reset :deep(h6) {
  margin: 0.67em 0;
  font-weight: bold;
}
.template-preview-reset :deep(h1) { font-size: 2em; }
.template-preview-reset :deep(h2) { font-size: 1.5em; }
.template-preview-reset :deep(h3) { font-size: 1.17em; }
.template-preview-reset :deep(h4) { font-size: 1em; }
.template-preview-reset :deep(h5) { font-size: 0.83em; }
.template-preview-reset :deep(h6) { font-size: 0.67em; }
.template-preview-reset :deep(blockquote),
.template-preview-reset :deep(figure),
.template-preview-reset :deep(ul),
.template-preview-reset :deep(ol),
.template-preview-reset :deep(dl),
.template-preview-reset :deep(dd),
.template-preview-reset :deep(pre) {
  margin: 1em 0;
}
</style>
