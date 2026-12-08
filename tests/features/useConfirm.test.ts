import { describe, expect, it } from 'vitest';
import { askConfirm, settleConfirm, showAlert, useConfirmState } from '../../src/hooks/useConfirm';

/**
 * 应用内确认框的 Promise 契约：
 * 业务代码都是 `if (!(await askConfirm(...))) return;` 这种写法，
 * 这里保证「确认 → true / 取消 → false / alert 只有一个按钮」不会退化。
 */
describe('useConfirm：应用内确认框', () => {
  it('askConfirm 打开弹窗并等待，确认后 resolve true', async () => {
    const state = useConfirmState();
    const pending = askConfirm({ message: '确定要删除这个模型吗？', tone: 'danger' });

    expect(state.visible).toBe(true);
    expect(state.message).toBe('确定要删除这个模型吗？');
    expect(state.tone).toBe('danger');
    // 破坏性操作默认标题/按钮都给「删除」口径
    expect(state.title).toBe('确认删除');
    expect(state.confirmText).toBe('确认删除');
    expect(state.alertOnly).toBe(false);

    settleConfirm(true);
    await expect(pending).resolves.toBe(true);
    expect(state.visible).toBe(false);
  });

  it('取消返回 false，并且可以带自定义按钮文案', async () => {
    const state = useConfirmState();
    const pending = askConfirm({
      title: '放弃未保存的修改？',
      message: '当前有未保存的修改，确定放弃并离开吗？',
      confirmText: '放弃修改',
      cancelText: '继续编辑',
      tone: 'danger',
    });

    expect(state.confirmText).toBe('放弃修改');
    expect(state.cancelText).toBe('继续编辑');

    settleConfirm(false);
    await expect(pending).resolves.toBe(false);
  });

  it('showAlert 只渲染一个按钮，且 resolve undefined', async () => {
    const state = useConfirmState();
    const pending = showAlert('封面模板需要 3 张图片，请先添加素材。');

    expect(state.alertOnly).toBe(true);
    expect(state.message).toBe('封面模板需要 3 张图片，请先添加素材。');

    settleConfirm(true);
    await expect(pending).resolves.toBeUndefined();
    expect(state.visible).toBe(false);
  });

  it('并发打开时，前一个按「取消」收敛，不会两个弹窗叠着', async () => {
    const state = useConfirmState();
    const first = askConfirm({ message: '第一个' });
    const second = askConfirm({ message: '第二个' });

    await expect(first).resolves.toBe(false);
    expect(state.visible).toBe(true);
    expect(state.message).toBe('第二个');

    settleConfirm(false);
    await expect(second).resolves.toBe(false);
    expect(state.visible).toBe(false);
  });
});
