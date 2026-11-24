/**
 * 主进程取图服务：按 URL 下载图片并返回 base64。
 *
 * 为什么需要它：渲染进程 `fetch()` 远端图片受同源策略约束，图床 / CDN 没回
 * `Access-Control-Allow-Origin` 时只会抛一句 **"Failed to fetch"**；而 `<img>` 显示
 * 完全不受影响 —— 于是表现为「图在界面上看得见，一生成就报参考图转换失败」。
 * openai 的 `/v1/images/edits` 必须把参考图读成文件再 multipart 上传，正好踩这个坑
 * （2026-10-30 用户实报：picgo.net 的云端参考图 = 没有 ACAO 头）。
 *
 * 主进程没有同源策略，也不受渲染层的 CSP 约束，所以这条链路能取到图；
 * 顺带还能吃系统代理设置（企业网络里渲染进程可能压根连不上图床）。
 */

import axios from 'axios';

/** 单张远端参考图的体积上限：超过基本可以确定不是要发的参考图（也防呆循环） */
export const MAX_REMOTE_IMAGE_BYTES = 32 * 1024 * 1024;

export interface RemoteImageResult {
  success: boolean;
  /** base64（不含 data URL 前缀） */
  base64?: string;
  /** 响应头里的 MIME，取不到时回落 image/png */
  mimetype?: string;
  error?: string;
}

/** 判断是否网络层失败（而不是明确的 HTTP 状态/体积问题） */
function isTransportError(error?: string): boolean {
  if (!error) return false;
  return /timeout|timed out|ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up|network|TLS|SSL|certificate|连接/i.test(error);
}

export class ImageFetchService {
  async fetchAsBase64(url: string): Promise<RemoteImageResult> {
    if (!/^https?:\/\//i.test(url)) {
      return { success: false, error: '只支持 http(s) 图片地址' };
    }

    const result = await this.download(url, 15_000);
    // 只有网络层失败才尝试 HTTP：HTTP 403/404、空响应等问题换协议也没用
    if (result.success || !/^https:\/\//i.test(url) || !isTransportError(result.error)) return result;

    // 部分 CDN 的 HTTPS 入口会被网络层干扰（TLS 握手超时），但 HTTP 入口正常
    // （2026-11-17 实报：img.tuba.ink 的 https 超时、http 200）。图床图片不含凭证，
    // 这里对同一地址做一次 HTTP 回退，避免生成成功却读不到图。
    const httpUrl = `http://${url.slice('https://'.length)}`;
    const fallback = await this.download(httpUrl);
    if (fallback.success) return fallback;

    return {
      ...result,
      error: `${result.error || '下载失败'}；HTTP 回退也失败：${fallback.error || '未知原因'}`,
    };
  }

  /** 实际下载：主进程直连，不受渲染层 CORS 限制 */
  private async download(url: string, timeoutMs = 30_000): Promise<RemoteImageResult> {
    try {
      const response = await axios.get<ArrayBuffer>(url, {
        responseType: 'arraybuffer',
        timeout: timeoutMs,
        maxContentLength: MAX_REMOTE_IMAGE_BYTES,
        maxBodyLength: Infinity,
        validateStatus: () => true,
        headers: {
          // 部分图床/CDN 拒绝无 UA 的请求
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) ComicStudio/1.0',
          Accept: 'image/*,*/*;q=0.8',
        },
      });

      if (response.status < 200 || response.status >= 300) {
        return { success: false, error: `HTTP ${response.status}` };
      }

      const buffer = Buffer.from(response.data);
      if (!buffer.length) {
        return { success: false, error: '响应内容为空' };
      }
      if (buffer.length > MAX_REMOTE_IMAGE_BYTES) {
        return {
          success: false,
          error: `图片过大（${(buffer.length / 1024 / 1024).toFixed(1)}MB）`,
        };
      }

      const contentType = String(response.headers['content-type'] || '');
      const mimetype = contentType.split(';')[0].trim() || 'image/png';

      return { success: true, base64: buffer.toString('base64'), mimetype };
    } catch (error: any) {
      return { success: false, error: error?.message || '下载图片失败' };
    }
  }
}

export const imageFetchService = new ImageFetchService();
