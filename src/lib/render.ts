// Renders writer fields into the final Telegram HTML (section 10, "رندر و محدودیت‌های تلگرام").
// The model never writes the source line or the signature; this code adds them.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Charter } from './scoring.js';

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Visible length as Telegram counts it (tags removed, entities decoded). */
export function visibleLength(html: string): number {
  return html.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').length;
}

export function countEmoji(s: string): number {
  return (s.match(/\p{Extended_Pictographic}/gu) ?? []).length;
}

export interface SourceRef { url: string; name: string }

export type OfficialSources = Record<string, string>;
export function readOfficialSources(path = join(process.env.PROJECT_ROOT ?? process.cwd(), 'config', 'official_sources.json')): OfficialSources {
  return (JSON.parse(readFileSync(path, 'utf8')) as { domains: OfficialSources }).domains;
}

/**
 * Section 5, "ارجاع": an official source link wins; otherwise the source channel's post.
 */
export function sourceRef(officialUrl: string | null, permalink: string, channel: string, official: OfficialSources): SourceRef {
  if (officialUrl) {
    try {
      const host = new URL(officialUrl).hostname.replace(/^www\./, '');
      const name = Object.entries(official).find(([d]) => host === d || host.endsWith(`.${d}`))?.[1];
      if (name) return { url: officialUrl, name };
    } catch { /* not a URL: fall through to the channel */ }
  }
  return { url: permalink, name: `@${channel}` };
}

export interface RenderFields { hook: string; body: string; takeaway: string }

export function render(fields: RenderFields, charter: Charter, source: SourceRef | null): string {
  const parts: string[] = [];
  for (const section of charter.layout) {
    switch (section) {
      case 'hook': parts.push(`<b>${escapeHtml(fields.hook.trim())}</b>`); break;
      case 'body': parts.push(escapeHtml(fields.body.trim())); break;
      case 'takeaway': parts.push(escapeHtml(fields.takeaway.trim())); break;
      case 'source': if (source) parts.push(`منبع: <a href="${escapeHtml(source.url)}">${escapeHtml(source.name)}</a>`); break;
      case 'signature': parts.push(escapeHtml(charter.signature)); break;
      default: throw new Error(`charter ${charter.slug}: unknown layout section "${section}"`);
    }
  }
  return parts.join('\n\n');
}

/** Field limits of section 10, checked in code. Returns the problems found (empty when fine). */
export function checkFields(fields: RenderFields, rendered: string, charter: Charter): string[] {
  const problems: string[] = [];
  const sentences = (s: string) => s.split(/[.!?؟…]+/).map((x) => x.trim()).filter(Boolean).length;
  const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;
  if (words(fields.hook) >= 12) problems.push(`hook has ${words(fields.hook)} words; it must be under 12`);
  if (sentences(fields.hook) !== 1) problems.push('hook must be one sentence');
  const b = sentences(fields.body);
  if (b < 2 || b > 4) problems.push(`body has ${b} sentences; it must have 2 to 4`);
  if (sentences(fields.takeaway) !== 1) problems.push('takeaway must be one sentence');
  const emoji = countEmoji(`${fields.hook} ${fields.body} ${fields.takeaway}`);
  if (emoji > 2) problems.push(`${emoji} emoji; at most 2`);
  const len = visibleLength(rendered);
  if (len > charter.max_chars) problems.push(`rendered post is ${len} characters; the limit is ${charter.max_chars}`);
  return problems;
}
