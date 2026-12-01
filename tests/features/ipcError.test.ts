import { describe, expect, it } from 'vitest';
import { describeIpcError } from '@comic/utils/ipcError';

describe('describeIpcError', () => {
  it('剥掉 Electron IPC 的 "Error invoking remote method" 包装', () => {
    const error = new Error(
      "Error invoking remote method 'comic:db:saveProject': Error: EPERM: operation not permitted, open 'C:\\x\\comic-gen.json.tmp'",
    );
    const text = describeIpcError(error, '项目创建失败');
    expect(text).not.toContain('invoking remote method');
    expect(text).toContain('项目创建失败');
    expect(text).toContain('写入被拒绝');
    expect(text).toContain('EPERM');
  });

  it('EACCES 同样归为写入被拒', () => {
    expect(describeIpcError(new Error('EACCES: permission denied, open x'), '删除项目失败')).toContain('写入被拒绝');
  });

  it('EBUSY / ENOSPC / ENOENT 各自有可读说明', () => {
    expect(describeIpcError(new Error('EBUSY: resource busy, open x'), '删除项目失败')).toContain('被其他程序占用');
    expect(describeIpcError(new Error('ENOSPC: no space left on device'), '删除项目失败')).toContain('磁盘空间不足');
    expect(describeIpcError(new Error("ENOENT: no such file, open 'x'"), '删除项目失败')).toContain('不存在');
  });

  it('未知错误保留原始原因；空值回落到 fallback', () => {
    expect(describeIpcError(new Error('something weird happened'), '项目创建失败')).toBe('项目创建失败：something weird happened');
    expect(describeIpcError(new Error(''), '项目创建失败')).toBe('项目创建失败');
    expect(describeIpcError(undefined, '项目创建失败')).toBe('项目创建失败');
    expect(describeIpcError('plain string', '项目创建失败')).toBe('项目创建失败：plain string');
  });
});
