import { createHash } from 'node:crypto';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

export const MAX_PACKAGE_BYTES = 200 * 1024 * 1024;
export const MAX_FILES = 20_000;
export const MAX_UNPACKED_BYTES = 800 * 1024 * 1024;

export class ValidationError extends Error {}
export interface PackageFile { path: string; contentBase64: string }
export interface ValidPackage { files: Map<string, Uint8Array>; zip: Uint8Array; hash: string }

function validPath(value: string): boolean {
  return value.length > 0 && !value.startsWith('/') && !value.startsWith('\\') && !/^[A-Za-z]:[\\/]/.test(value)
    && !value.includes('\\') && value.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
}

export function sha256(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

export function validateFiles(source: Map<string, Uint8Array>): ValidPackage {
  if (source.size === 0) throw new ValidationError('上传包为空。');
  if (source.size > MAX_FILES) throw new ValidationError(`文件数超过上限 ${MAX_FILES}。`);
  const files = new Map<string, Uint8Array>();
  let total = 0;
  for (const [path, body] of source) {
    const filePath = path.endsWith('/') ? path.slice(0, -1) : path;
    if (!validPath(filePath)) throw new ValidationError(`不允许的包路径：${path}`);
    if (path.endsWith('/')) continue;
    total += body.byteLength;
    if (total > MAX_UNPACKED_BYTES) throw new ValidationError('解压后的总大小超过限制。');
    const normalizedPath = path.toLowerCase() === 'skill.md' && !source.has('SKILL.md') ? 'SKILL.md' : path;
    files.set(normalizedPath, body);
  }
  const skill = files.get('SKILL.md');
  if (!skill) throw new ValidationError('Skill 包必须在根目录包含 SKILL.md。');
  const text = strFromU8(skill);
  const frontMatter = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!frontMatter || !/^name:\s*\S+/m.test(frontMatter[1]) || !/^description:\s*\S+/m.test(frontMatter[1])) {
    throw new ValidationError('SKILL.md 必须包含带 name 和 description 的 YAML front matter。');
  }
  const ordered: Record<string, Uint8Array> = {};
  for (const key of [...files.keys()].sort()) ordered[key] = files.get(key)!;
  const zip = zipSync(ordered, { level: 6 });
  if (zip.byteLength > MAX_PACKAGE_BYTES) throw new ValidationError('压缩包大小超过 200 MB 限制。');
  return { files, zip, hash: sha256(zip) };
}

export function packageFromJson(files: PackageFile[]): ValidPackage {
  if (!Array.isArray(files)) throw new ValidationError('文件列表格式无效。');
  const entries = new Map<string, Uint8Array>();
  for (const file of files) {
    if (!file || typeof file.path !== 'string' || typeof file.contentBase64 !== 'string') throw new ValidationError('包内文件格式无效。');
    if (entries.has(file.path)) throw new ValidationError(`包内文件重复：${file.path}`);
    entries.set(file.path, Uint8Array.from(Buffer.from(file.contentBase64, 'base64')));
  }
  return validateFiles(entries);
}

function isZipBytes(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b
    && ((bytes[2] === 0x03 && bytes[3] === 0x04) || (bytes[2] === 0x05 && bytes[3] === 0x06) || (bytes[2] === 0x07 && bytes[3] === 0x08));
}

function normalizeArchiveEntries(unzipped: Record<string, Uint8Array>): Map<string, Uint8Array> {
  const raw = new Map<string, Uint8Array>();
  for (const [entryPath, body] of Object.entries(unzipped)) {
    const clean = entryPath.endsWith('/') ? entryPath.slice(0, -1) : entryPath;
    if (!validPath(clean)) throw new ValidationError(`不允许的包路径：${entryPath}`);
    if (entryPath === '__MACOSX/' || entryPath.startsWith('__MACOSX/')) continue;
    raw.set(entryPath, body);
  }
  const filePaths = [...raw.keys()].filter((entryPath) => !entryPath.endsWith('/'));
  if (!filePaths.includes('SKILL.md') && filePaths.length > 0) {
    const topDirs = [...new Set(filePaths.map((entryPath) => entryPath.includes('/') ? entryPath.split('/')[0]! : ''))];
    if (topDirs.length === 1 && topDirs[0] && filePaths.includes(`${topDirs[0]}/SKILL.md`)) {
      const prefix = `${topDirs[0]}/`;
      const unwrapped = new Map<string, Uint8Array>();
      for (const [entryPath, body] of raw) {
        if (entryPath === prefix) continue;
        if (entryPath.startsWith(prefix)) unwrapped.set(entryPath.slice(prefix.length), body);
      }
      return unwrapped;
    }
  }
  return raw;
}

export function packageFromZip(zip: Uint8Array): ValidPackage {
  if (zip.byteLength > MAX_PACKAGE_BYTES) throw new ValidationError('上传包大小超过 200 MB 限制。');
  try {
    const unzipped = unzipSync(zip);
    return validateFiles(normalizeArchiveEntries(unzipped));
  } catch (error) {
    if (error instanceof ValidationError) throw error;
    throw new ValidationError('无法读取压缩包，或包含不支持的链接/压缩数据。');
  }
}

export function packageFromSkillUpload(fileName: string, bytes: Uint8Array): ValidPackage {
  if (bytes.byteLength > MAX_PACKAGE_BYTES) throw new ValidationError('上传包大小超过 200 MB 限制。');
  const lower = fileName.toLowerCase();
  if (isZipBytes(bytes)) return packageFromZip(bytes);
  if (lower.endsWith('.skill')) {
    if (bytes.includes(0)) throw new ValidationError('无法读取 .skill 文件，请确认它是有效的 Skill 压缩包或包含 front matter 的文本文件。');
    return validateFiles(new Map([['SKILL.md', bytes]]));
  }
  throw new ValidationError('请上传有效的 .zip 或 .skill 文件。');
}

export function textFile(path: string, text: string): PackageFile {
  return { path, contentBase64: Buffer.from(strToU8(text)).toString('base64') };
}
