/**
 * 绘图请求日志存储（主进程）。
 *
 * 两级结构，避免列表页把每条几十 KB 的响应体全读进内存：
 * - `index.json`：摘要数组，列表/筛选只读它；
 * - `entries/<id>.json`：单条完整详情，点击详情时才按 id 读取。
 *
 * 日志是只增型数据：写入失败只影响这条日志，绝不能向上抛错影响生图。
 */
import { app } from 'electron';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** 日志保留条数上限，超出后按时间淘汰最旧记录 */
const MAX_LOGS = 2000;

/** 单条记录序列化上限：超出时丢弃往来体，保证索引与详情都可控 */
const MAX_RECORD_CHARS = 512 * 1024;

const SCHEMA_VERSION = 1;

const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;

interface ImageRequestExchange {
  seq: number;
  method: string;
  url: string;
  requestHeaders?: Record<string, string>;
  requestBody?: unknown;
  status?: number;
  responseBody?: unknown;
  startedAt: number;
  durationMs?: number;
  error?: string;
}

interface ImageRequestSnapshot {
  prompt: string;
  aspectRatio?: string;
  resolution?: string;
  quality?: string;
  size?: { label?: string; [key: string]: unknown };
  referenceImages?: unknown[];
  note?: string;
}

export interface ImageRequestLogRecord {
  id: string;
  createdAt: number;
  finishedAt?: number;
  durationMs?: number;
  source?: string;
  projectId?: string;
  projectName?: string;
  model?: { id?: string; name?: string; model?: string; apiSource?: string; baseUrl?: string };
  request?: ImageRequestSnapshot;
  exchanges?: ImageRequestExchange[];
  exchangeCount?: number;
  status?: string;
  error?: string;
  taskId?: string;
  imageUrls?: string[];
  actualParams?: Record<string, unknown>;
  warning?: string;
}

interface ImageRequestLogSummary {
  id: string;
  createdAt: number;
  finishedAt?: number;
  durationMs?: number;
  source: string;
  projectId?: string;
  projectName?: string;
  modelName: string;
  model: string;
  apiSource: string;
  status: string;
  error?: string;
  taskId?: string;
  promptBrief: string;
  sizeLabel?: string;
  quality?: string;
  exchangeCount: number;
}

interface ImageRequestLogQuery {
  keyword?: string;
  status?: string;
  source?: string;
  apiSource?: string;
  from?: number;
  to?: number;
  limit?: number;
  offset?: number;
}

interface IndexFile {
  schemaVersion: number;
  entries: ImageRequestLogSummary[];
}

function dataRoot(): string {
  return path.join(app.getPath('userData'), 'image-request-logs');
}

function indexPath(): string {
  return path.join(dataRoot(), 'index.json');
}

function entryDir(): string {
  return path.join(dataRoot(), 'entries');
}

function entryPath(id: string): string {
  return path.join(entryDir(), `${id}.json`);
}

/**
 * 列表「尺寸 / 质量」列的尺寸文案：与渲染层 formatSizeLabel 保持一致。
 * 只有工作台 / 封面会写尺寸快照，其余来源只写比例 + 分辨率，所以需要兜底，
 * 否则分镜、资产、短篇页面、任务恢复的记录在列表里都是「—」。
 */
function formatSizeLabel(
  sizeLabel?: string,
  aspectRatio?: string,
  resolution?: string,
): string | undefined {
  if (sizeLabel) return sizeLabel;
  const parts = [aspectRatio?.trim(), resolution?.trim()].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : undefined;
}

/** 列表摘要：与渲染层 toRequestLogSummary 保持同一份字段 */
function toSummary(record: ImageRequestLogRecord): ImageRequestLogSummary {
  return {
    id: record.id,
    createdAt: record.createdAt,
    finishedAt: record.finishedAt,
    durationMs: record.durationMs,
    source: record.source || 'unknown',
    projectId: record.projectId,
    projectName: record.projectName,
    modelName: record.model?.name || '未知模型',
    model: record.model?.model || '',
    apiSource: record.model?.apiSource || '',
    status: record.status || 'unknown',
    error: record.error,
    taskId: record.taskId,
    promptBrief: (record.request?.prompt || '').replace(/\s+/g, ' ').slice(0, 160),
    sizeLabel: formatSizeLabel(
      record.request?.size?.label,
      record.request?.aspectRatio,
      record.request?.resolution,
    ),
    quality: record.request?.quality,
    exchangeCount: record.exchangeCount ?? record.exchanges?.length ?? 0,
  };
}

function readIndex(): IndexFile {
  const file = indexPath();
  if (!existsSync(file)) return { schemaVersion: SCHEMA_VERSION, entries: [] };
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<IndexFile>;
    return {
      schemaVersion: SCHEMA_VERSION,
      entries: Array.isArray(parsed.entries) ? (parsed.entries as ImageRequestLogSummary[]) : [],
    };
  } catch {
    // 索引损坏时保留详情文件，列表先空着，避免把用户日志一次清光
    return { schemaVersion: SCHEMA_VERSION, entries: [] };
  }
}

function writeJsonAtomic(file: string, data: unknown): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.tmp`;
  writeFileSync(temp, JSON.stringify(data), 'utf8');
  try {
    renameSync(temp, file);
  } catch {
    // Windows 下目标被占用时退化为直接覆盖
    writeFileSync(file, JSON.stringify(data), 'utf8');
    rmSync(temp, { force: true });
  }
}

function saveIndex(index: IndexFile): void {
  writeJsonAtomic(indexPath(), index);
}

/** 超限记录降级：先丢往来体，仍超限再缩短提示词 */
function capRecord(record: ImageRequestLogRecord): ImageRequestLogRecord {
  if (JSON.stringify(record).length <= MAX_RECORD_CHARS) return record;

  const withoutBodies: ImageRequestLogRecord = {
    ...record,
    exchanges: (record.exchanges || []).map(exchange => ({
      ...exchange,
      requestBody: { __truncated: true },
      responseBody: { __truncated: true },
    })),
  };
  if (JSON.stringify(withoutBodies).length <= MAX_RECORD_CHARS) return withoutBodies;

  return {
    ...withoutBodies,
    request: {
      ...withoutBodies.request,
      prompt: (withoutBodies.request?.prompt || '').slice(0, 2000),
    },
    exchanges: [],
  };
}

function writeEntry(record: ImageRequestLogRecord): void {
  if (!ID_RE.test(record.id)) return;
  const capped = capRecord(record);
  writeJsonAtomic(entryPath(record.id), capped);
}

function pruneEntries(index: IndexFile): IndexFile {
  if (index.entries.length <= MAX_LOGS) return index;
  const removed = index.entries.splice(MAX_LOGS);
  for (const entry of removed) {
    if (!ID_RE.test(entry.id)) continue;
    try {
      unlinkSync(entryPath(entry.id));
    } catch {
      // 文件已不存在或占用：索引已经移除，下次启动不会再展示
    }
  }
  return index;
}

function upsertSummary(index: IndexFile, record: ImageRequestLogRecord): void {
  const summary = toSummary(record);
  index.entries = [summary, ...index.entries.filter(entry => entry.id !== record.id)];
  pruneEntries(index);
  saveIndex(index);
}

function matchesQuery(entry: ImageRequestLogSummary, query: ImageRequestLogQuery): boolean {
  if (query.status && entry.status !== query.status) return false;
  if (query.source && entry.source !== query.source) return false;
  if (query.apiSource && entry.apiSource !== query.apiSource) return false;
  if (query.from && entry.createdAt < query.from) return false;
  if (query.to && entry.createdAt > query.to) return false;
  const keyword = query.keyword?.trim().toLowerCase();
  if (!keyword) return true;
  return [entry.id, entry.promptBrief, entry.modelName, entry.model, entry.taskId, entry.projectName]
    .filter(Boolean)
    .some(value => String(value).toLowerCase().includes(keyword));
}

export const imageRequestLogService = {
  /** 新增一条日志（入口创建时调用） */
  append(record: ImageRequestLogRecord): void {
    writeEntry(record);
    upsertSummary(readIndex(), record);
  },

  /** 覆盖更新（请求结束时状态 / 响应 / 耗时变化） */
  update(record: ImageRequestLogRecord): void {
    this.append(record);
  },

  list(query: ImageRequestLogQuery = {}): { items: ImageRequestLogSummary[]; total: number } {
    const entries = readIndex().entries
      .filter(entry => matchesQuery(entry, query))
      .sort((a, b) => b.createdAt - a.createdAt);
    const offset = Math.max(0, query.offset ?? 0);
    const limit = Math.max(1, Math.min(200, query.limit ?? 50));
    return { items: entries.slice(offset, offset + limit), total: entries.length };
  },

  get(id: string): ImageRequestLogRecord | null {
    if (!ID_RE.test(id)) return null;
    const file = entryPath(id);
    if (!existsSync(file)) return null;
    try {
      return JSON.parse(readFileSync(file, 'utf8')) as ImageRequestLogRecord;
    } catch {
      return null;
    }
  },

  remove(id: string): void {
    if (ID_RE.test(id)) {
      try {
        unlinkSync(entryPath(id));
      } catch {
        // 文件已不存在即可
      }
    }
    const index = readIndex();
    index.entries = index.entries.filter(entry => entry.id !== id);
    saveIndex(index);
  },

  clear(): void {
    saveIndex({ schemaVersion: SCHEMA_VERSION, entries: [] });
    try {
      rmSync(entryDir(), { recursive: true, force: true });
    } catch {
      // 详情目录删不掉时，索引已清空，列表不会再展示任何记录
    }
  },
};
