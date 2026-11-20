/** Best-effort clipboard write; falls back to execCommand on insecure contexts. */
export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

/** Strips common Markdown syntax so a reply can be pasted as plain text. */
export function toPlainText(markdown: string): string {
  let text = markdown;

  // Fenced code blocks keep their contents but lose the fences.
  text = text.replace(/```[^\n]*\n?([\s\S]*?)```/g, (_match, code: string) => `\n${code.trim()}\n`);

  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
  text = text.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)');
  text = text.replace(/`([^`]+)`/g, '$1');
  text = text.replace(/\*\*([^*]+)\*\*/g, '$1');
  text = text.replace(/__([^_]+)__/g, '$1');
  text = text.replace(/\*([^*\n]+)\*/g, '$1');

  text = text
    .split('\n')
    .map((line) => line.replace(/^#{1,6}\s+/, '').replace(/^>\s?/, ''))
    .filter((line) => !/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line))
    .join('\n');

  return text.replace(/\n{3,}/g, '\n\n').trim();
}
