<!--
  全局应用内确认框（替代 window.confirm / window.alert）

  App.vue 里挂一次即可，业务代码统一用 src/hooks/useConfirm.ts 的 askConfirm / showAlert。
  不用原生对话框的原因见 useConfirm.ts 顶部注释：Electron 里原生 confirm 是同步阻塞弹窗，
  点完会让窗口丢掉键盘焦点，表现为「所有输入框打不了字」。
-->
<template>
  <Teleport to="body">
    <Transition name="app-confirm">
      <div
        v-if="state.visible"
        class="fixed inset-0 z-[9000] flex items-center justify-center bg-black/50 p-4"
        @click.self="onCancel"
      >
        <div
          class="app-confirm-card w-[380px] max-w-full overflow-hidden rounded-2xl border border-border-subtle bg-surface shadow-2xl shadow-black/30"
          role="alertdialog"
          aria-modal="true"
          :aria-label="state.title"
        >
          <div class="flex items-start gap-3 p-5 pb-1">
            <div
              class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border"
              :class="
                state.tone === 'danger'
                  ? 'border-red-500/25 bg-red-500/10 text-red-500'
                  : 'border-cyan-500/25 bg-cyan-500/10 text-cyan-500'
              "
            >
              <AlertTriangle v-if="state.tone === 'danger'" :size="18" />
              <Info v-else :size="18" />
            </div>
            <div class="min-w-0 flex-1 pt-0.5">
              <h3 class="text-sm font-semibold text-text-primary">{{ state.title }}</h3>
              <p class="mt-1.5 whitespace-pre-wrap break-words text-xs leading-5 text-text-secondary">{{ state.message }}</p>
              <p v-if="state.detail" class="mt-1 text-[11px] leading-4 text-text-muted">{{ state.detail }}</p>
            </div>
          </div>

          <div class="flex items-center justify-end gap-2 px-5 py-4">
            <button
              v-if="!state.alertOnly"
              ref="cancelBtnRef"
              type="button"
              class="app-confirm-btn app-confirm-btn--ghost"
              @click="onCancel"
            >
              {{ state.cancelText }}
            </button>
            <button
              ref="confirmBtnRef"
              type="button"
              class="app-confirm-btn"
              :class="state.tone === 'danger' ? 'app-confirm-btn--danger' : 'app-confirm-btn--primary'"
              @click="onConfirm"
            >
              {{ state.confirmText }}
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { AlertTriangle, Info } from 'lucide-vue-next';
import { settleConfirm, useConfirmState } from '@/hooks/useConfirm';

defineOptions({ name: 'AppConfirmDialog' });

const state = useConfirmState();
const confirmBtnRef = ref<HTMLButtonElement | null>(null);
const cancelBtnRef = ref<HTMLButtonElement | null>(null);

/** 弹窗关闭后要把焦点还给打开前的元素：否则焦点会留在已被卸载的按钮上，键盘输入就「没反应」了 */
let restoreFocus: HTMLElement | null = null;

function onConfirm() {
  settleConfirm(true);
}

function onCancel() {
  settleConfirm(false);
}

function onKeydown(event: KeyboardEvent) {
  if (!state.visible || event.key !== 'Escape') return;
  event.preventDefault();
  event.stopPropagation();
  onCancel();
}

watch(
  () => state.visible,
  async (visible) => {
    if (visible) {
      restoreFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      window.addEventListener('keydown', onKeydown, true);
      await nextTick();
      // 破坏性操作默认把焦点放在「取消」，避免手快回车误删
      const target = state.tone === 'danger' && !state.alertOnly ? cancelBtnRef.value : confirmBtnRef.value;
      target?.focus();
    } else {
      window.removeEventListener('keydown', onKeydown, true);
      restoreFocus?.focus?.();
      restoreFocus = null;
    }
  }
);

onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown, true));
</script>

<style scoped>
.app-confirm-btn {
  display: inline-flex;
  min-width: 76px;
  align-items: center;
  justify-content: center;
  border-radius: 0.5rem;
  padding: 0.5rem 1rem;
  font-size: 0.8125rem;
  font-weight: 500;
  line-height: 1.25rem;
  transition: color 0.15s ease, border-color 0.15s ease, opacity 0.15s ease;
  cursor: pointer;
}

.app-confirm-btn--ghost {
  border: 1px solid var(--border-subtle);
  background: transparent;
  color: var(--text-secondary);
}

.app-confirm-btn--ghost:hover {
  border-color: var(--border-strong);
  color: var(--text-primary);
}

.app-confirm-btn--primary {
  background-image: var(--accent-gradient);
  color: #ffffff;
}

.app-confirm-btn--danger {
  background-image: linear-gradient(135deg, #ef4444 0%, #dc2626 100%);
  color: #ffffff;
}

.app-confirm-btn--primary:hover,
.app-confirm-btn--danger:hover {
  opacity: 0.9;
}

.app-confirm-btn:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.app-confirm-enter-active,
.app-confirm-leave-active {
  transition: opacity 0.16s ease;
}

.app-confirm-enter-active .app-confirm-card,
.app-confirm-leave-active .app-confirm-card {
  transition: opacity 0.16s ease, transform 0.16s ease;
}

.app-confirm-enter-from,
.app-confirm-leave-to {
  opacity: 0;
}

.app-confirm-enter-from .app-confirm-card,
.app-confirm-leave-to .app-confirm-card {
  opacity: 0;
  transform: scale(0.96);
}
</style>
