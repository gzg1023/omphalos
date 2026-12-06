export interface ParsedSkillDocument {
  frontMatter: Record<string, string>;
  body: string;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function stripFrontMatter(markdown: string): ParsedSkillDocument {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!match) return { frontMatter: {}, body: markdown.trim() };
  const frontMatter: Record<string, string> = {};
  const lines = match[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const kv = lines[i]!.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1]!.toLowerCase();
    const value = kv[2]!.trim();
    if (/^[|>][+-]?$/.test(value)) {
      const blockLines: string[] = [];
      while (i + 1 < lines.length && (/^\s+/.test(lines[i + 1]!) || lines[i + 1]!.trim() === '')) {
        i += 1;
        blockLines.push(lines[i]!.trim());
      }
      frontMatter[key] = blockLines.filter(Boolean).join(value.startsWith('>') ? ' ' : '\n');
    } else if (value) {
      frontMatter[key] = value.replace(/^['"]|['"]$/g, '');
    }
  }
  return { frontMatter, body: markdown.slice(match[0].length).trim() };
}

function renderInline(raw: string): string {
  const slots: string[] = [];
  const stash = (html: string): string => {
    const index = slots.length;
    slots.push(html);
    return `\u0000SLOT${index}\u0000`;
  };
  let text = escapeHtml(raw).replace(/`([^`\n]+)`/g, (_match, code: string) => stash(`<code>${code}</code>`));
  text = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_match, label: string, href: string) => {
    const safeHref = /^(https?:|mailto:|#)/i.test(href) ? href : '';
    if (!safeHref) return `<span>${label}</span>`;
    const external = /^https?:/i.test(safeHref) ? ' target="_blank" rel="noopener noreferrer"' : '';
    return stash(`<a href="${safeHref}"${external}>${label}</a>`);
  });
  text = text.replace(/(^|[\s(])((?:https?:\/\/)[^\s)<]+)/g, (_match, lead: string, rawUrl: string) => {
    const clean = rawUrl.replace(/[.,;:!?]+$/, '');
    const trailing = rawUrl.slice(clean.length);
    return `${lead}${stash(`<a href="${clean}" target="_blank" rel="noopener noreferrer">${clean}</a>`)}${trailing}`;
  });
  text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
  text = text.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  return text.replace(/\u0000SLOT(\d+)\u0000/g, (_match, idx: string) => slots[Number(idx)] ?? '');
}

function splitTableRow(line: string): string[] {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const cells = splitTableRow(line);
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function isCjkChar(char: string | undefined): boolean {
  return Boolean(char && /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/.test(char));
}

function joinSoftLines(rawLines: string[]): string {
  let result = '';
  for (let idx = 0; idx < rawLines.length; idx += 1) {
    const raw = rawLines[idx]!;
    const trimmedStart = idx === 0 ? raw.trim() : raw.trimStart();
    const clean = trimmedStart.replace(/\\$/, '').trimEnd();
    const rendered = renderInline(clean);
    if (idx === 0) {
      result = rendered;
      continue;
    }
    const prevRaw = rawLines[idx - 1]!;
    const prevClean = prevRaw.replace(/\\$/, '').trimEnd();
    if (/ {2,}$|\\$/.test(prevRaw)) {
      result += `<br />${rendered}`;
    } else if (isCjkChar(prevClean.slice(-1)) && isCjkChar(clean[0])) {
      result += rendered;
    } else {
      result += ` ${rendered}`;
    }
  }
  return result;
}

function isBlockStarter(lines: string[], index: number): boolean {
  const trimmed = lines[index]!.trim();
  if (!trimmed) return true;
  if (
    trimmed.startsWith('```')
    || /^#{1,6}\s+/.test(trimmed)
    || trimmed.startsWith('>')
    || /^[-*+]\s+/.test(trimmed)
    || /^\d+\.\s+/.test(trimmed)
    || /^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)
  ) {
    return true;
  }
  return trimmed.includes('|') && index + 1 < lines.length && isTableSeparator(lines[index + 1]!);
}

export function renderMarkdown(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const html: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    const trimmed = line.trim();

    if (!trimmed) { i += 1; continue; }

    // Fenced code block
    const fence = trimmed.match(/^```([A-Za-z0-9_+-]*)/);
    if (fence) {
      const lang = escapeHtml(fence[1] || '');
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i]!.trim().startsWith('```')) {
        codeLines.push(lines[i]!);
        i += 1;
      }
      if (i < lines.length) i += 1;
      const langBadge = lang ? `<div class="md-code-lang">${lang}</div>` : '';
      html.push(`<div class="md-code-block">${langBadge}<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre></div>`);
      continue;
    }

    // Horizontal rule
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      html.push('<hr />');
      i += 1;
      continue;
    }

    // Heading
    const heading = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      const level = Math.min(6, Math.max(1, heading[1]!.length));
      html.push(`<h${level}>${renderInline(heading[2]!)}</h${level}>`);
      i += 1;
      continue;
    }

    // GFM Table
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]!)) {
      const headers = splitTableRow(line);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i]!.trim().includes('|') && lines[i]!.trim() !== '') {
        bodyRows.push(splitTableRow(lines[i]!));
        i += 1;
      }
      const headHtml = `<thead><tr>${headers.map((cell) => `<th>${renderInline(cell)}</th>`).join('')}</tr></thead>`;
      const bodyHtml = bodyRows.length
        ? `<tbody>${bodyRows.map((row) => `<tr>${headers.map((_, colIdx) => `<td>${renderInline(row[colIdx] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody>`
        : '';
      html.push(`<div class="md-table-wrap"><table>${headHtml}${bodyHtml}</table></div>`);
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i]!.trim().startsWith('>')) {
        quoteLines.push(lines[i]!.trim().replace(/^>\s?/, ''));
        i += 1;
      }
      html.push(`<blockquote>${quoteLines.map((item) => `<p>${renderInline(item)}</p>`).join('')}</blockquote>`);
      continue;
    }

    // Unordered / Ordered list (supports soft-wrapped continuation lines)
    const isUl = /^[-*+]\s+/.test(trimmed);
    const isOl = !isUl && /^\d+\.\s+/.test(trimmed);
    if (isUl || isOl) {
      const markerPattern = isUl ? /^[-*+]\s+/ : /^\d+\.\s+/;
      const items: string[] = [];
      while (i < lines.length && markerPattern.test(lines[i]!.trim())) {
        const itemLines: string[] = [lines[i]!.trim().replace(markerPattern, '')];
        i += 1;
        while (i < lines.length && !isBlockStarter(lines, i)) {
          itemLines.push(lines[i]!);
          i += 1;
        }
        items.push(`<li>${joinSoftLines(itemLines)}</li>`);
      }
      html.push(isUl ? `<ul>${items.join('')}</ul>` : `<ol>${items.join('')}</ol>`);
      continue;
    }

    // Paragraph (consume until blank line or block starter)
    const paraLines: string[] = [line];
    i += 1;
    while (i < lines.length && !isBlockStarter(lines, i)) {
      paraLines.push(lines[i]!);
      i += 1;
    }
    html.push(`<p>${joinSoftLines(paraLines)}</p>`);
  }

  return html.join('\n');
}
