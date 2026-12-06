import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { access, constants, copyFile, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import type { UpdateStoragePathResult } from '@omphalos/contracts';

const execFileAsync = promisify(execFile);

export const STORAGE_CONFIG_FILENAME = '.omphalos-storage.json';

interface StorageConfigFile {
  dataDir: string;
  updatedAt: string;
}

export function resolveStorageRoot(repoRoot: string, defaultRoot: string): { storageRoot: string; configFilePath: string; envOverride: boolean } {
  const configFilePath = path.join(repoRoot, STORAGE_CONFIG_FILENAME);
  const envDir = process.env.OMPHALOS_DATA_DIR?.trim();
  if (envDir) {
    return { storageRoot: path.resolve(expandHome(envDir)), configFilePath, envOverride: true };
  }
  if (existsSync(configFilePath)) {
    try {
      const raw = JSON.parse(readFileSync(configFilePath, 'utf8')) as Partial<StorageConfigFile>;
      if (typeof raw.dataDir === 'string' && raw.dataDir.trim()) {
        return { storageRoot: path.resolve(expandHome(raw.dataDir.trim())), configFilePath, envOverride: false };
      }
    } catch {
      // Fall back to default root if config file is malformed.
    }
  }
  return { storageRoot: path.resolve(defaultRoot), configFilePath, envOverride: false };
}

export function expandHome(inputPath: string): string {
  if (inputPath === '~') return os.homedir();
  if (inputPath.startsWith('~/') || inputPath.startsWith('~\\')) {
    return path.join(os.homedir(), inputPath.slice(2));
  }
  return inputPath;
}

export async function pickSystemDirectory(initialPath?: string): Promise<{ cancelled: boolean; path: string | null }> {
  if (process.platform !== 'darwin') {
    throw new Error('仅 macOS 桌面环境支持系统目录选择弹窗，请直接输入服务器目录路径。');
  }
  const safeInit = initialPath?.trim() ? path.resolve(expandHome(initialPath.trim())) : os.homedir();
  const defaultLoc = existsSync(safeInit) ? safeInit : os.homedir();
  const script = `POSIX path of (choose folder with prompt "选择 Omphalos 数据存储目录" default location POSIX file ${JSON.stringify(defaultLoc)})`;
  try {
    const { stdout } = await execFileAsync('osascript', ['-e', script], { timeout: 120_000 });
    const picked = stdout.trim().replace(/\/+$/, '') || '/';
    return { cancelled: false, path: picked };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes('-128') || msg.toLowerCase().includes('user canceled')) {
      return { cancelled: true, path: null };
    }
    throw new Error('无法打开系统目录选择窗口，请直接输入目录路径。');
  }
}

function isNestedPath(parentDir: string, childDir: string): boolean {
  const rel = path.relative(parentDir, childDir);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

async function copyDirectoryRecursive(srcDir: string, destDir: string): Promise<number> {
  if (!existsSync(srcDir)) return 0;
  await mkdir(destDir, { recursive: true });
  let count = 0;
  const entries = await readdir(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      count += await copyDirectoryRecursive(srcPath, destPath);
    } else if (entry.isFile()) {
      await copyFile(srcPath, destPath);
      count += 1;
    }
  }
  return count;
}

export async function updateStorageRoot(input: {
  currentRoot: string;
  targetPath: string;
  migrate: boolean;
  configFilePath: string;
  envOverride: boolean;
}): Promise<UpdateStoragePathResult> {
  if (input.envOverride) {
    throw new Error('当前通过环境变量 OMPHALOS_DATA_DIR 指定了存储目录，请先移除该环境变量后再从界面修改。');
  }
  const trimmed = input.targetPath.trim();
  if (!trimmed) throw new Error('请输入有效的存储目录路径。');
  const expanded = expandHome(trimmed);
  if (!path.isAbsolute(expanded)) {
    throw new Error('存储目录必须是绝对路径（或以 ~/ 开头的用户目录路径）。');
  }
  const resolvedTarget = path.resolve(expanded);
  const resolvedCurrent = path.resolve(input.currentRoot);
  if (resolvedTarget === resolvedCurrent) {
    throw new Error('新路径与当前存储目录相同。');
  }
  if (input.migrate && (isNestedPath(resolvedCurrent, resolvedTarget) || isNestedPath(resolvedTarget, resolvedCurrent))) {
    throw new Error('迁移时目标目录不能与当前存储目录存在嵌套关系。');
  }

  await mkdir(resolvedTarget, { recursive: true });
  await access(resolvedTarget, constants.R_OK | constants.W_OK);

  let copiedFiles = 0;
  if (input.migrate) {
    const currentDbPath = path.join(resolvedCurrent, 'omphalos.sqlite');
    const targetDbPath = path.join(resolvedTarget, 'omphalos.sqlite');
    if (existsSync(targetDbPath)) {
      throw new Error('目标目录已存在 omphalos.sqlite，为防止覆盖已有数据，请先清空目标目录或取消勾选自动迁移。');
    }

    const currentPackagesDir = path.join(resolvedCurrent, 'packages');
    const targetPackagesDir = path.join(resolvedTarget, 'packages');
    copiedFiles += await copyDirectoryRecursive(currentPackagesDir, targetPackagesDir);

    const currentBrokerKey = path.join(resolvedCurrent, '.broker-key');
    if (existsSync(currentBrokerKey)) {
      await copyFile(currentBrokerKey, path.join(resolvedTarget, '.broker-key'));
      copiedFiles += 1;
    }

    if (existsSync(currentDbPath)) {
      const sourceDb = new DatabaseSync(currentDbPath);
      try {
        const escaped = targetDbPath.replace(/'/g, "''");
        sourceDb.exec(`VACUUM INTO '${escaped}'`);
      } finally {
        sourceDb.close();
      }
      copiedFiles += 1;

      // Rewrite package_path references from old storage root to new storage root
      const targetDb = new DatabaseSync(targetDbPath);
      try {
        const rows = targetDb.prepare('SELECT id, package_path FROM skill_versions').all() as Array<{ id: string; package_path: string }>;
        const updateStmt = targetDb.prepare('UPDATE skill_versions SET package_path = ? WHERE id = ?');
        const oldPrefix = resolvedCurrent.endsWith(path.sep) ? resolvedCurrent : `${resolvedCurrent}${path.sep}`;
        for (const row of rows) {
          if (row.package_path.startsWith(oldPrefix)) {
            const rel = row.package_path.slice(oldPrefix.length);
            const nextPath = path.join(resolvedTarget, rel);
            if (!existsSync(nextPath)) {
              await rm(targetDbPath, { force: true });
              throw new Error(`迁移一致性校验失败：缺少包文件 ${rel}`);
            }
            updateStmt.run(nextPath, row.id);
          }
        }
      } finally {
        targetDb.close();
      }
    }
  }

  const config: StorageConfigFile = {
    dataDir: resolvedTarget,
    updatedAt: new Date().toISOString(),
  };
  await writeFile(input.configFilePath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');

  return {
    path: resolvedTarget,
    migrated: input.migrate,
    copiedFiles,
    requiresRestart: true,
  };
}
