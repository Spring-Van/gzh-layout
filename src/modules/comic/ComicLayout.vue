/**
 * Comic 模块布局组件
 * 包含浮动侧边栏 + Toast 注册 + 路由出口
 * 所有 comic 模块的子路由都在此布局下渲染
 */
<template>
  <div class="h-full flex flex-col overflow-hidden">
    <main class="flex-1 overflow-hidden relative">
      <!-- 项目主页面（长篇项目）缓存起来：跳「导出发布」等子页面再返回时不卸载，
           既保留章节/页签/绘图阶段，也避免整页卸载时 teleport 子节点在目标容器拆除后重复卸载 -->
      <router-view v-slot="{ Component }">
        <keep-alive include="ComicLongProject">
          <component :is="Component" />
        </keep-alive>
      </router-view>
    </main>
    <Toast ref="toastRef" />
  </div>
</template>

<script setup lang="ts">
defineOptions({ name: 'ComicLayout' });
import { ref, onMounted } from 'vue';
import Toast from './components/Toast.vue';
import { registerToast } from './composables/useToast';

const toastRef = ref<InstanceType<typeof Toast> | null>(null);

onMounted(() => {
  if (toastRef.value) {
    registerToast(toastRef.value);
  }
});
</script>
