import { onBeforeUnmount, ref } from "vue";

/**
 * 点击式浮层显隐（收缩侧栏的章节浮层）：
 * - **只由触发按钮 click 切换**，hover 不再弹出 —— hover 弹出会让「移上去已弹出 → 再点一下」变成「关掉」，
 *   用户必须先把鼠标移开再移回来才能再看，实际操作很别扭（用户实报）；
 * - 锚点 `anchorTop` 由调用方传入（触发按钮的 offsetTop），浮层跟随按钮位置；
 * - 外部点击 / Esc 关闭由浮层组件自己处理：只有它知道浮层的 DOM 范围和触发按钮标记。
 */
export function useFlyoutVisibility() {
  const visible = ref(false);
  /** 浮层垂直锚点（触发按钮在侧栏内的 offsetTop）。 */
  const anchorTop = ref(64);

  const open = (top?: number) => {
    if (typeof top === "number") anchorTop.value = top;
    visible.value = true;
  };
  const toggle = (top?: number) => {
    if (typeof top === "number") anchorTop.value = top;
    visible.value = !visible.value;
  };
  const close = () => { visible.value = false; };

  onBeforeUnmount(() => { visible.value = false; });
  return { visible, anchorTop, open, toggle, close };
}
