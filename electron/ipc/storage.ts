import { ipcMain } from 'electron';
import { cleanImageStorage, scanImageStorage } from '../services/image-storage.service';

/** 磁盘图片占用统计与孤儿清理（系统设置 · 存储与上传） */
export function registerStorageIpc() {
  ipcMain.handle('image-storage:usage', () => scanImageStorage());
  ipcMain.handle('image-storage:clean', () => cleanImageStorage());
}
