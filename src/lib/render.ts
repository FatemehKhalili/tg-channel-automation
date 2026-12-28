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

const MONTHS = 'فروردین|اردیبهشت|خرداد|تیر|مرداد|شهریور|مهر|آبان|آذر|دی|بهمن|اسفند';
const ORDINAL = '(?:بیست|سی)[\\s\u200c]*و[\\s\u200c]*(?:یکم|دوم|سوم|چهارم|پنجم|ششم|هفتم|هشتم|نهم)|یکم|دوم|سوم|چهارم|پنجم|ششم|هفتم|هشتم|نهم|دهم|یازدهم|دوازدهم|سیزدهم|چهاردهم|پانزدهم|شانزدهم|هفدهم|هجدهم|نوزدهم|بیستم|سی[\u200c]?ام';
/** A date or year spelled in words (بیست‌وششم دی، هزار و چهارصد و پنج). */
export const SPELLED_NUMBER = new RegExp(`(?:${ORDINAL})[\\s\u200c]+(?:${MONTHS})(?![\\p{L}])|هزار[\\s\u200c]+و[\\s\u200c]+(?:سیصد|چهارصد)`, 'u');

export interface RenderFields { hook: string; body: string; takeaway: string }

export function render(fields: RenderFields, charter: Charter, source: SourceRef | null): string {
  const parts: string[] = [];
  for (const section of charter.layout) {
    switch (section) {
      case 'hook': parts.push(`<b>${escapeHtml(fields.hook.trim().replace(/[.。]+$/, ''))}</b>`); break;
      case 'body': parts.push(escapeHtml(fields.body.trim())); break;
      case 'takeaway': if (fields.takeaway.trim()) parts.push(escapeHtml(fields.takeaway.trim())); break;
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
  // dots inside web addresses (my.medu.ir) and numbers (2.5) do not end a sentence
  const sentences = (s: string) => s.replace(/(?:https?:\/\/)?[\w-]+(?:\.[\w-]+)+(?:\/\S*)?/g, 'URL').replace(/(\d)\.(\d)/g, '$1,$2')
    .split(/[.!?؟…]+/).map((x) => x.trim()).filter(Boolean).length;
  const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;
  if (words(fields.hook) >= 12) problems.push(`hook has ${words(fields.hook)} words; it must be under 12`);
  if (sentences(fields.hook) !== 1) problems.push('hook must be one sentence');
  const b = sentences(fields.body);
  if (b < 2 || b > 4) problems.push(`body has ${b} sentences; it must have 2 to 4`);
  // takeaway is optional (client, 2026-12-28): empty, or one sentence
  if (fields.takeaway.trim() && sentences(fields.takeaway) !== 1) problems.push('takeaway must be empty or one sentence');
  if (SPELLED_NUMBER.test(`${fields.hook} ${fields.body} ${fields.takeaway}`)) problems.push('write dates and numbers with Persian digits (۲۶ دی), not in words');
  const emoji = countEmoji(`${fields.hook} ${fields.body} ${fields.takeaway}`);
  if (emoji > 2) problems.push(`${emoji} emoji; at most 2`);
  const all = toAsciiPhone(`${fields.hook} ${fields.body} ${fields.takeaway}`);
  if (/(?:\+98|0098|\b0)?9\d{9}\b|\b0\d{10}\b/.test(all) || /(?<![\w.])@[A-Za-z][A-Za-z0-9_]{3,}/.test(all)) problems.push('no phone number or Telegram handle in the post');
  const len = visibleLength(rendered);
  if (len > charter.max_chars) problems.push(`rendered post is ${len} characters; the limit is ${charter.max_chars}`);
  return problems;
}

const DECISION_WORDS = ['قطعی شد', 'تصویب شد', 'تصمیم گرفته شد', 'ابلاغ شد', 'رسما', 'رسماً', 'نهایی شد', 'تایید شد', 'تأیید شد'];
const ATTRIBUTION_WORDS = ['به گفته', 'گفته', 'گفت', 'خواستار', 'پیشنهاد', 'معتقد', 'به نظر', 'تاکید کرد', 'تأکید کرد', 'اظهار'];

/**
 * A draft must not turn someone's statement into a decision: when no fact is `decided`, the hook and body may
 * not use decision words unless they also name who said it. Returns the problem, or null.
 */
export function certaintyProblem(facts: { certainty?: string }[], fields: RenderFields): string | null {
  const known = facts.filter((f) => f.certainty);
  if (!known.length || known.some((f) => f.certainty === 'decided' || f.certainty === 'resource')) return null;
  const text = `${fields.hook} ${fields.body}`.replace(/\u200c/g, ' ');
  const hit = DECISION_WORDS.find((w) => text.includes(w));
  if (!hit) return null;
  if (ATTRIBUTION_WORDS.some((w) => fields.hook.includes(w))) return null;
  return `the facts are only statements, but the draft says «${hit}» without naming who said it`;
}

function toAsciiPhone(s: string): string {
  return s.replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/(?<=\d)[\s-](?=\d)/g, '');
}

