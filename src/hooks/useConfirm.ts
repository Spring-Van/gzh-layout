import { reactive } from 'vue';

/**
 * 应用内确认框（替代 `window.confirm` / `window.alert`）。
 *
 * ⚠️ 为什么不能用原生确认框：
 * Electron 里 `window.confirm` 是**渲染进程同步阻塞**的原生对话框，点完之后窗口会丢掉键盘焦点，
 * 表现就是「弹窗关掉了，但所有输入框都点得进去、打不了字」，必须切走再切回来才恢复。
 * 这类问题只在真实 Electron 窗口里复现，浏览器里跑不出来。
 *
 * 用法（任意 .vue / .ts 里都可以，不需要组件上下文）：
 *   if (!(await askConfirm({ message: '确定删除吗？', tone: 'danger' }))) return;
 *   await showAlert('封面模板需要 3 张图片，请先添加素材。');
 *
 * 真正的弹窗由挂在 App.vue 上的 <AppConfirmDialog /> 渲染，这里只维护一份全局状态。
 */

export type ConfirmTone = 'default' | 'danger';

export interface ConfirmOptions {
  /** 正文（必填） */
  message: string;
  /** 标题，默认「请确认」/「确认删除」/「提示」 */
  title?: string;
  /** 正文下方的小字补充说明 */
  detail?: string;
  confirmText?: string;
  cancelText?: string;
  /** danger：红色确认按钮，用于删除等破坏性操作 */
  tone?: ConfirmTone;
}

export interface ConfirmState {
  visible: boolean;
  title: string;
  message: string;
  detail: string;
  confirmText: string;
  cancelText: string;
  tone: ConfirmTone;
  /** 只显示一个「知道了」按钮（等价于 window.alert） */
  alertOnly: boolean;
  resolve: ((confirmed: boolean) => void) | null;
}

const state = reactive<ConfirmState>({
  visible: false,
  title: '',
  message: '',
  detail: '',
  confirmText: '确定',
  cancelText: '取消',
  tone: 'default',
  alertOnly: false,
  resolve: null,
});

/** 弹窗组件读这份状态（不要在业务代码里直接改） */
export function useConfirmState(): ConfirmState {
  return state;
}

/**
 * 关闭当前弹窗并回传结果。
 * 只应由 <AppConfirmDialog /> 调用（确认按钮 / 取消按钮 / Esc / 点遮罩）。
 */
export function settleConfirm(confirmed: boolean): void {
  const resolve = state.resolve;
  state.resolve = null;
  state.visible = false;
  resolve?.(confirmed);
}

function open(options: ConfirmOptions & { alertOnly: boolean }): Promise<boolean> {
  // 万一有并发调用（比如双击删除按钮），先把上一个按「取消」收敛，避免两个弹窗叠着
  if (state.resolve) settleConfirm(false);

  state.title = options.title ?? (options.alertOnly ? '提示' : options.tone === 'danger' ? '确认删除' : '请确认');
  state.message = options.message;
  state.detail = options.detail ?? '';
  state.confirmText = options.confirmText ?? (options.alertOnly ? '知道了' : options.tone === 'danger' ? '确认删除' : '确定');
  state.cancelText = options.cancelText ?? '取消';
  state.tone = options.tone ?? 'default';
  state.alertOnly = options.alertOnly;

  return new Promise<boolean>((resolve) => {
    state.resolve = resolve;
    state.visible = true;
  });
}

/** 需要用户确认（取消返回 false） */
export function askConfirm(options: ConfirmOptions): Promise<boolean> {
  return open({ ...options, alertOnly: false });
}

/** 只需要告知（等价于 window.alert，但不会阻塞渲染进程、不会丢焦点） */
export function showAlert(input: string | Omit<ConfirmOptions, 'cancelText'>): Promise<void> {
  const options = typeof input === 'string' ? { message: input } : input;
  return open({ ...options, alertOnly: true }).then(() => undefined);
}
