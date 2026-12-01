/**
 * 把 IPC 抛出的错误转成给用户看的一句话。
 *
 * Electron 的 `ipcRenderer.invoke` 把主进程抛出的任何错误都包成
 * `Error invoking remote method 'channel': <原始 message>`，直接弹给用户既冗长又看不出原因。
 * 这里剥掉包装，并对几种常见文件系统拒绝给出可操作的中文说明。
 */
export function describeIpcError(error: unknown, fallback: string): string {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  // 剥掉 "Error invoking remote method 'x': " 前缀（可能嵌套多层 "Error: "）
  const cause = raw
    .replace(/^Error invoking remote method '[^']*':\s*/i, '')
    .replace(/^(?:Error:\s*)+/i, '')
    .trim()
  if (!cause) return fallback

  // 主进程写盘被拒：最常见的是磁盘被安全软件（HIPS / 勒索防护）拦截、文件被占用、磁盘满
  if (/\bEPERM\b|\bEACCES\b/i.test(cause)) {
    return `${fallback}：数据目录写入被拒绝（${cause}）。请检查是否有安全软件拦截了应用写入，或以管理员身份重试。`
  }
  if (/\bEBUSY\b/i.test(cause)) {
    return `${fallback}：数据文件正被其他程序占用，请关闭占用程序后重试。`
  }
  if (/\bENOSPC\b/i.test(cause)) {
    return `${fallback}：磁盘空间不足。`
  }
  if (/\bENOENT\b/i.test(cause)) {
    return `${fallback}：数据文件或目录不存在（${cause}）。`
  }
  return `${fallback}：${cause}`
}
