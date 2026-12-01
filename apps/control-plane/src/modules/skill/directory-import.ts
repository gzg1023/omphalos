export interface DirectoryImportEntry { path: string; bytes: Uint8Array }
export interface DirectorySkillGroup { directory: string; files: Array<{ path: string; bytes: Uint8Array }> }

/**
 * Group one selected outer directory into Skill packages. A root SKILL.md
 * makes the whole selection one package; otherwise direct child Skills win,
 * keeping any nested SKILL.md files inside their parent package.
 */
export function groupSkillDirectoryEntries(entries: DirectoryImportEntry[]): DirectorySkillGroup[] {
  if (!entries.length) return [];
  const roots = [...new Set(entries.map(({ path }) => path.split('/')[0]!))];
  if (roots.length !== 1) throw new Error('请选择单个最外层文件夹后导入。');
  const outer = roots[0]!;
  const rootHasSkill = entries.some(({ path }) => path === `${outer}/SKILL.md`);
  const directChildren = [...new Set(entries.flatMap(({ path }) => {
    const parts = path.split('/');
    return parts.length === 3 && parts[0] === outer && parts[2] === 'SKILL.md' ? [`${outer}/${parts[1]}`] : [];
  }))];
  const fallbackRoots = (): string[] => {
    const candidates = [...new Set(entries
      .filter(({ path }) => path.split('/').at(-1) === 'SKILL.md')
      .map(({ path }) => path.slice(0, path.lastIndexOf('/'))))]
      .sort((a, b) => a.length - b.length);
    const outermost: string[] = [];
    for (const candidate of candidates) {
      if (!outermost.some((parent) => candidate.startsWith(`${parent}/`))) outermost.push(candidate);
    }
    return outermost;
  };
  const skillRoots = rootHasSkill
    ? [outer]
    : directChildren.length
      ? directChildren
      : fallbackRoots();
  const sortedRoots = [...skillRoots].sort((a, b) => b.length - a.length);
  const groups = new Map(skillRoots.map((root) => [root, [] as Array<{ path: string; bytes: Uint8Array }>]));
  for (const entry of entries) {
    const root = sortedRoots.find((candidate) => entry.path.startsWith(`${candidate}/`));
    if (!root) continue;
    groups.get(root)?.push({ path: entry.path.slice(root.length + 1), bytes: entry.bytes });
  }
  return [...groups].map(([directory, files]) => ({ directory, files }));
}
