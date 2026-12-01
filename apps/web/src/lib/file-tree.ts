import { File as FileIcon, FileCode2, FileJson, FileText, Image as ImageIcon } from 'lucide-vue-next';

export interface FileTreeItem {
  path: string;
  size: number;
  previewable?: boolean;
  badge?: 'added' | 'modified' | 'removed' | 'unchanged';
}

export interface FileTreeFileNode {
  type: 'file';
  name: string;
  path: string;
  size: number;
  previewable: boolean;
  badge?: 'added' | 'modified' | 'removed' | 'unchanged';
}

export interface FileTreeDirectoryNode {
  type: 'directory';
  name: string;
  path: string;
  children: FileTreeNode[];
}

export type FileTreeNode = FileTreeFileNode | FileTreeDirectoryNode;
export interface VisibleFileTreeRow { node: FileTreeNode; depth: number }

export function buildFileTree(items: FileTreeItem[]): FileTreeDirectoryNode {
  const root: FileTreeDirectoryNode = { type: 'directory', name: '', path: '', children: [] };
  for (const item of items) {
    const parts = item.path.split('/').filter(Boolean);
    if (!parts.length) continue;
    let directory = root;
    for (const part of parts.slice(0, -1)) {
      const nextPath = directory.path ? `${directory.path}/${part}` : part;
      let child = directory.children.find((node): node is FileTreeDirectoryNode => node.type === 'directory' && node.path === nextPath);
      if (!child) {
        child = { type: 'directory', name: part, path: nextPath, children: [] };
        directory.children.push(child);
      }
      directory = child;
    }
    directory.children.push({
      type: 'file',
      name: parts.at(-1)!,
      path: item.path,
      size: item.size,
      previewable: item.previewable ?? true,
      badge: item.badge,
    });
  }
  const sortNodes = (nodes: FileTreeNode[]): void => {
    nodes.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
      if (a.type === 'file' && b.type === 'file' && a.name === 'SKILL.md') return -1;
      if (a.type === 'file' && b.type === 'file' && b.name === 'SKILL.md') return 1;
      return a.name.localeCompare(b.name, 'zh-CN', { numeric: true, sensitivity: 'base' });
    });
    for (const node of nodes) if (node.type === 'directory') sortNodes(node.children);
  };
  sortNodes(root.children);
  return root;
}

export function collectDirectoryPaths(root: FileTreeDirectoryNode): string[] {
  const paths: string[] = [];
  const visit = (nodes: FileTreeNode[]): void => {
    for (const node of nodes) if (node.type === 'directory') { paths.push(node.path); visit(node.children); }
  };
  visit(root.children);
  return paths;
}

export function flattenVisibleTree(root: FileTreeDirectoryNode, expanded: Set<string>): VisibleFileTreeRow[] {
  const rows: VisibleFileTreeRow[] = [];
  const visit = (nodes: FileTreeNode[], depth: number): void => {
    for (const node of nodes) {
      rows.push({ node, depth });
      if (node.type === 'directory' && expanded.has(node.path)) visit(node.children, depth + 1);
    }
  };
  visit(root.children, 0);
  return rows;
}

export function isImageFile(filePath: string): boolean {
  return /\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)$/i.test(filePath);
}

export function fileTypeIcon(name: string) {
  const ext = name.toLowerCase().split('.').at(-1) ?? '';
  if (isImageFile(name)) return ImageIcon;
  if (ext === 'json') return FileJson;
  if (['md', 'markdown', 'txt', 'rst'].includes(ext)) return FileText;
  if (['py', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'sh', 'bash', 'zsh', 'sql', 'yaml', 'yml', 'toml', 'css', 'html', 'vue'].includes(ext)) return FileCode2;
  return FileIcon;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
