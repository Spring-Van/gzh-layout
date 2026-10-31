import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notifyGenWarning, resetGenWarningNotice } from '../../src/shared/ui/genWarningNotice';

/** 记录调用参数的最小 toast 替身 */
function createNotifier() {
  const calls: Array<{ message: string; duration?: number }> = [];
  return {
    calls,
    warning: (message: string, duration?: number) => {
      calls.push({ message, duration });
      return calls.length;
    },
  };
}

describe('notifyGenWarning — 生图风险提示去重', () => {
  beforeEach(() => {
    resetGenWarningNotice();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-30T10:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('没有 warning 时什么都不做', () => {
    const notifier = createNotifier();
    expect(notifyGenWarning(notifier, '')).toBe(false);
    expect(notifyGenWarning(notifier, undefined)).toBe(false);
    expect(notifier.calls).toHaveLength(0);
  });

  it('同一句话在一轮批量里只弹一次', () => {
    const notifier = createNotifier();
    const warning = '已按兼容模式把 2 张参考图以链接直发网关…';

    for (let i = 0; i < 12; i += 1) notifyGenWarning(notifier, warning);

    expect(notifier.calls).toHaveLength(1);
  });

  it('过了 60 秒窗口后同一句话会再提醒（不能永久静音）', () => {
    const notifier = createNotifier();
    const warning = '已按兼容模式把 2 张参考图以链接直发网关…';

    notifyGenWarning(notifier, warning);
    vi.setSystemTime(new Date('2026-10-30T10:00:30Z'));
    notifyGenWarning(notifier, warning);
    expect(notifier.calls).toHaveLength(1);

    vi.setSystemTime(new Date('2026-10-30T10:01:01Z'));
    notifyGenWarning(notifier, warning);
    expect(notifier.calls).toHaveLength(2);
  });

  it('文案不同则立即提示，且给足阅读时长', () => {
    const notifier = createNotifier();

    notifyGenWarning(notifier, '已按兼容模式把 1 张参考图以链接直发网关…');
    notifyGenWarning(notifier, '已按兼容模式把 3 张参考图以链接直发网关…');

    expect(notifier.calls).toHaveLength(2);
    expect(notifier.calls[0].duration).toBe(9000);
  });
});
