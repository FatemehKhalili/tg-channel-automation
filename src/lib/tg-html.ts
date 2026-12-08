// Turns a Telegram message (text + entities) back into HTML, so an edited draft keeps its links and bold text.
import { escapeHtml } from './render.js';

export interface Entity { type: string; offset: number; length: number; url?: string }

const TAGS: Record<string, [string, string]> = {
  bold: ['<b>', '</b>'], italic: ['<i>', '</i>'], underline: ['<u>', '</u>'],
  strikethrough: ['<s>', '</s>'], code: ['<code>', '</code>'], spoiler: ['<tg-spoiler>', '</tg-spoiler>'],
};

export function entitiesToHtml(text: string, entities: Entity[] = []): string {
  const opens = new Map<number, string[]>();
  const closes = new Map<number, string[]>();
  for (const e of [...entities].sort((a, b) => a.offset - b.offset || b.length - a.length)) {
    let pair = TAGS[e.type];
    if (e.type === 'text_link' && e.url) pair = [`<a href="${escapeHtml(e.url)}">`, '</a>'];
    if (!pair) continue;
    (opens.get(e.offset) ?? opens.set(e.offset, []).get(e.offset)!).push(pair[0]);
    (closes.get(e.offset + e.length) ?? closes.set(e.offset + e.length, []).get(e.offset + e.length)!).unshift(pair[1]);
  }
  let out = '';
  for (let i = 0; i <= text.length; i++) {
    out += (closes.get(i) ?? []).join('') + (opens.get(i) ?? []).join('');
    if (i < text.length) out += escapeHtml(text[i]!);
  }
  return out;
}
