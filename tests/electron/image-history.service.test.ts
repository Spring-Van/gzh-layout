import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ImageHistoryService } from '../../electron/services/image-history.service';

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map(directory =>
    rm(directory, { recursive: true, force: true }),
  ));
});

async function createRoot(prefix = 'gzh-image-history-') {
  const root = await mkdtemp(path.join(os.tmpdir(), prefix));
  temporaryDirectories.push(root);
  return root;
}

/** 往历史目录里放几个文件；metadata 传字符串时原样写（用于造损坏的 JSON）。 */
async function seedHistory(
  root: string,
  filenames: string[],
  metadata?: unknown | string | null,
) {
  const imagesDir = path.join(root, 'images');
  await mkdir(imagesDir, { recursive: true });
  for (const filename of filenames) {
    await writeFile(path.join(imagesDir, filename), `bytes-of-${filename}`, 'utf8');
  }
  if (metadata !== undefined && metadata !== null) {
    await writeFile(
      path.join(root, 'history.json'),
      typeof metadata === 'string' ? metadata : JSON.stringify(metadata),
      'utf8',
    );
  }
  return imagesDir;
}

describe('ImageHistoryService', () => {
  it('moves embedded image data to disk and reloads metadata', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'gzh-image-history-'));
    temporaryDirectories.push(root);
    const service = new ImageHistoryService(() => root);
    const dataUrl = `data:image/png;base64,${Buffer.from('image-bytes').toString('base64')}`;

    const saved = await service.save([{
      id: 'image-1',
      url: dataUrl,
      referenceImages: [dataUrl],
    }]);

    expect(saved[0].url).toBe('app-image://history/image-1-main.png');
    expect(saved[0].referenceImages).toEqual(['app-image://history/image-1-ref-0.png']);
    expect(await service.load()).toEqual(saved);
    expect(await readFile(path.join(root, 'images', 'image-1-main.png'), 'utf8'))
      .toBe('image-bytes');
  });

  it('rejects paths outside the history image directory', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'gzh-image-history-'));
    temporaryDirectories.push(root);
    const service = new ImageHistoryService(() => root);

    expect(service.resolveImagePath('../secret.png')).toBeNull();
    expect(service.resolveImagePath('nested/secret.png')).toBeNull();
    expect(service.resolveImagePath('safe.png')).toBe(path.join(root, 'images', 'safe.png'));
  });

  it('removes images that are no longer referenced by history metadata', async () => {
    const root = await createRoot();
    const imagesDir = await seedHistory(
      root,
      ['kept-main.png', 'stale-main.png', 'stale-ref-0.png'],
      [{ id: 'kept', url: 'app-image://history/kept-main.png' }],
    );
    const service = new ImageHistoryService(() => root);

    const result = service.pruneOrphanImages({ minAgeMs: 0 });

    expect(result.metadataReadable).toBe(true);
    expect(result.removedFilenames.sort()).toEqual(['stale-main.png', 'stale-ref-0.png']);
    expect(result.removedBytes).toBeGreaterThan(0);
    expect(existsSync(path.join(imagesDir, 'kept-main.png'))).toBe(true);
    expect(existsSync(path.join(imagesDir, 'stale-main.png'))).toBe(false);
  });

  it('counts referenceImages as references too', async () => {
    const root = await createRoot();
    const imagesDir = await seedHistory(
      root,
      ['main.png', 'ref-0.png'],
      [{ id: 'a', url: 'app-image://history/main.png', referenceImages: ['app-image://history/ref-0.png'] }],
    );
    const service = new ImageHistoryService(() => root);

    expect(service.pruneOrphanImages({ minAgeMs: 0 }).removedFilenames).toEqual([]);
    expect(existsSync(path.join(imagesDir, 'ref-0.png'))).toBe(true);
  });

  it('only reports orphans in dryRun', async () => {
    const root = await createRoot();
    const imagesDir = await seedHistory(root, ['stale.png'], { });
    const service = new ImageHistoryService(() => root);

    const result = service.pruneOrphanImages({ minAgeMs: 0, dryRun: true });

    expect(result.removedFilenames).toEqual(['stale.png']);
    expect(existsSync(path.join(imagesDir, 'stale.png'))).toBe(true);
  });

  it('never deletes anything when history metadata is unreadable', async () => {
    const root = await createRoot();
    const imagesDir = await seedHistory(root, ['a-main.png'], '{ this is not json');
    const service = new ImageHistoryService(() => root);

    const result = service.pruneOrphanImages({ minAgeMs: 0 });

    expect(result.metadataReadable).toBe(false);
    expect(result.removedFilenames).toEqual([]);
    expect(existsSync(path.join(imagesDir, 'a-main.png'))).toBe(true);
  });

  it('treats a missing metadata file as an empty history', async () => {
    const root = await createRoot();
    const imagesDir = await seedHistory(root, ['legacy-main.png']);
    const service = new ImageHistoryService(() => root);

    const result = service.pruneOrphanImages({ minAgeMs: 0 });

    expect(result.metadataReadable).toBe(true);
    expect(result.removedFilenames).toEqual(['legacy-main.png']);
    expect(existsSync(path.join(imagesDir, 'legacy-main.png'))).toBe(false);
  });

  it('keeps files written within the protection window', async () => {
    const root = await createRoot();
    const imagesDir = await seedHistory(root, ['fresh-main.png'], []);
    const service = new ImageHistoryService(() => root);

    const result = service.pruneOrphanImages();

    expect(result.removedFilenames).toEqual([]);
    expect(result.skippedRecent).toBe(1);
    expect(existsSync(path.join(imagesDir, 'fresh-main.png'))).toBe(true);
  });

  it('cleans up orphans on save after entries are removed', async () => {
    const root = await createRoot();
    const service = new ImageHistoryService(() => root);
    const dataUrl = `data:image/png;base64,${Buffer.from('first-bytes').toString('base64')}`;

    await service.save([{ id: 'gone', url: dataUrl }]);
    // 保护期在这条用例里没有意义（同一进程内刚写），显式关掉
    service.pruneOrphanImages({ minAgeMs: 0 });
    const imagesDir = path.join(root, 'images');
    expect(existsSync(path.join(imagesDir, 'gone-main.png'))).toBe(true);

    await service.save([]);
    service.pruneOrphanImages({ minAgeMs: 0 });

    expect(existsSync(path.join(imagesDir, 'gone-main.png'))).toBe(false);
  });
});
