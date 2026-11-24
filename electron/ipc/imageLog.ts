/**
 * 绘图请求日志 IPC。
 *
 * 渲染层负责脱敏，主进程只做落盘与筛选；写入失败返回错误由渲染层吞掉，
 * 不影响生图主流程。
 */
import { ipcMain } from 'electron';
import { imageRequestLogService } from '../services/image-request-log.service';

export function registerImageRequestLogIpc(): void {
  ipcMain.handle('image-request-log:append', (_event, record) => {
    imageRequestLogService.append(record);
  });

  ipcMain.handle('image-request-log:update', (_event, record) => {
    imageRequestLogService.update(record);
  });

  ipcMain.handle('image-request-log:list', (_event, query) => {
    return imageRequestLogService.list(query);
  });

  ipcMain.handle('image-request-log:get', (_event, id: string) => {
    return imageRequestLogService.get(id);
  });

  ipcMain.handle('image-request-log:remove', (_event, id: string) => {
    imageRequestLogService.remove(id);
  });

  ipcMain.handle('image-request-log:clear', () => {
    imageRequestLogService.clear();
  });
}
