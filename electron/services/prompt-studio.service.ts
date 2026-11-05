import { app } from 'electron';
import path from 'node:path';
import { JsonFileStore } from './json-file-store';

/**
 * 提示词工作台数据文件。
 * 主进程不解析业务结构，只保证原子写入与版本号；结构由渲染层类型约束。
 */
export interface PromptStudioData {
  schemaVersion: number;
  projects: unknown[];
  versions: unknown[];
  runs: unknown[];
  /** 用户自定义规则文本；只做透传，不校验字段 */
  rules: Record<string, unknown>;
  /** 自定义规则对应的版本号，用于判断是否仍适用 */
  rulesVersion?: number;
  /** 生成/优化会话快照，结构由渲染层维护 */
  sessions: unknown[];
  /** 上次打开的会话 */
  activeSessionId: string | null;
}

/** 可对外传入的数据（不含 schemaVersion，由存储层补齐） */
export type PromptStudioFile = Omit<PromptStudioData, 'schemaVersion'> & { schemaVersion?: number };

const CURRENT_SCHEMA_VERSION = 1;

let store: JsonFileStore<PromptStudioData> | null = null;

/** 懒加载存储实例：确保调用时 app 已完成初始化 */
function getStore(): JsonFileStore<PromptStudioData> {
  if (!store) {
    store = new JsonFileStore<PromptStudioData>({
      filePath: path.join(app.getPath('userData'), 'prompt-studio.json'),
      currentVersion: CURRENT_SCHEMA_VERSION,
      createDefault: () => ({
        schemaVersion: CURRENT_SCHEMA_VERSION,
        projects: [],
        versions: [],
        runs: [],
        rules: {},
        sessions: [],
        activeSessionId: null,
      }),
      migrate: (raw, _fromVersion) => {
        const record = (raw && typeof raw === 'object' ? raw : {}) as Partial<PromptStudioData>;
        return {
          schemaVersion: CURRENT_SCHEMA_VERSION,
          projects: Array.isArray(record.projects) ? record.projects : [],
          versions: Array.isArray(record.versions) ? record.versions : [],
          runs: Array.isArray(record.runs) ? record.runs : [],
          rules:
            record.rules && typeof record.rules === 'object' && !Array.isArray(record.rules)
              ? (record.rules as Record<string, unknown>)
              : {},
          rulesVersion: typeof record.rulesVersion === 'number' ? record.rulesVersion : undefined,
          sessions: Array.isArray(record.sessions) ? record.sessions : [],
          activeSessionId: typeof record.activeSessionId === 'string' ? record.activeSessionId : null,
        };
      },
      logger: console,
    });
  }
  return store;
}

/** 读取工作台数据；文件损坏时由 JsonFileStore 回退到备份或空数据 */
export function loadPromptStudio(): PromptStudioData {
  return getStore().load();
}

/** 保存工作台数据；先写临时文件再原子替换 */
export function savePromptStudio(data: PromptStudioFile): void {
  getStore().save({
    schemaVersion: CURRENT_SCHEMA_VERSION,
    projects: Array.isArray(data.projects) ? data.projects : [],
    versions: Array.isArray(data.versions) ? data.versions : [],
    runs: Array.isArray(data.runs) ? data.runs : [],
    rules:
      data.rules && typeof data.rules === 'object' && !Array.isArray(data.rules)
        ? (data.rules as Record<string, unknown>)
        : {},
    rulesVersion: typeof data.rulesVersion === 'number' ? data.rulesVersion : undefined,
    sessions: Array.isArray(data.sessions) ? data.sessions : [],
    activeSessionId: typeof data.activeSessionId === 'string' ? data.activeSessionId : null,
  });
}
