import { beforeEach, describe, expect, it, vi } from 'vitest';

const { axiosGet } = vi.hoisted(() => ({ axiosGet: vi.fn() }));

vi.mock('axios', () => ({
  default: { get: axiosGet },
}));

import {
  ImageFetchService,
  MAX_REMOTE_IMAGE_BYTES,
} from '../../electron/services/image-fetch.service';

const service = new ImageFetchService();

describe('imageFetchService — 主进程按 URL 取图', () => {
  beforeEach(() => {
    axiosGet.mockReset();
  });

  it('返回 base64 与响应头里的 MIME', async () => {
    axiosGet.mockResolvedValue({
      status: 200,
      data: Buffer.from('png-bytes'),
      headers: { 'content-type': 'image/png; charset=binary' },
    });

    const result = await service.fetchAsBase64('https://www.picgo.net/a.png');

    expect(result).toEqual({
      success: true,
      base64: Buffer.from('png-bytes').toString('base64'),
      mimetype: 'image/png',
    });
  });

  it('非 2xx 不抛错，返回可读原因（上层据此回落或报错）', async () => {
    axiosGet.mockResolvedValue({
      status: 403,
      data: Buffer.from(''),
      headers: {},
    });

    const result = await service.fetchAsBase64('https://cdn.example.com/a.png');

    expect(result.success).toBe(false);
    expect(result.error).toBe('HTTP 403');
  });

  it('空响应报「响应内容为空」，避免发出 0 字节参考图', async () => {
    axiosGet.mockResolvedValue({ status: 200, data: Buffer.alloc(0), headers: {} });

    const result = await service.fetchAsBase64('https://cdn.example.com/empty.png');

    expect(result.success).toBe(false);
    expect(result.error).toBe('响应内容为空');
  });

  it('超过体积上限直接拒绝', async () => {
    axiosGet.mockResolvedValue({
      status: 200,
      data: Buffer.alloc(MAX_REMOTE_IMAGE_BYTES + 1),
      headers: {},
    });

    const result = await service.fetchAsBase64('https://cdn.example.com/huge.png');

    expect(result.success).toBe(false);
    expect(result.error).toContain('图片过大');
  });

  it('HTTPS 被网络层干扰时自动回退 HTTP 入口', async () => {
    axiosGet
      .mockRejectedValueOnce(new Error('timeout of 15000ms exceeded'))
      .mockResolvedValueOnce({
        status: 200,
        data: Buffer.from('png-bytes'),
        headers: { 'content-type': 'image/png' },
      });

    const result = await service.fetchAsBase64('https://img.tuba.ink/a.png');

    expect(result.success).toBe(true);
    expect(axiosGet).toHaveBeenNthCalledWith(
      2,
      'http://img.tuba.ink/a.png',
      expect.anything(),
    );
  });

  it('明确的 HTTP 403 不做 HTTP 回退', async () => {
    axiosGet.mockResolvedValue({ status: 403, data: Buffer.from(''), headers: {} });

    const result = await service.fetchAsBase64('https://cdn.example.com/a.png');

    expect(result.error).toBe('HTTP 403');
    expect(axiosGet).toHaveBeenCalledTimes(1);
  });

  it('只接受 http(s)，本地协议由渲染层处理', async () => {
    const result = await service.fetchAsBase64('app-image://comic/a.png');

    expect(result.success).toBe(false);
    expect(axiosGet).not.toHaveBeenCalled();
  });
});
