// The eight-word gate of section 5. Whitelisted official phrases are removed from both texts first.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizeText } from './normalize.js';
import { longestCommonRun } from './similarity.js';

export const MAX_SHARED_RUN = 8;

export function readWhitelist(path = join(process.env.PROJECT_ROOT ?? process.cwd(), 'config', 'whitelist.json')): string[] {
  return (JSON.parse(readFileSync(path, 'utf8')) as { phrases: string[] }).phrases;
}

/** Normalized words with whitelisted phrases cut out (longest phrases first). */
export function removeWhitelisted(text: string, phrases: string[], side = 'a'): string[] {
  let s = ` ${normalizeText(text)} `;
  for (const p of [...phrases].sort((a, b) => b.length - a.length)) {
    const n = normalizeText(p);
    if (n) s = s.split(` ${n} `).join(' \u0000 ');
  }
  // A removed phrase leaves a marker that never matches the other text, so it also splits runs.
  let k = 0;
  return s.trim().split(/\s+/).filter(Boolean).map((w) => (w === '\u0000' ? `\u0000${side}${k++}` : w));
}

export interface GateResult { pass: boolean; longest: number; againstPermalink?: string }

export function copyGate(draftText: string, sources: { permalink: string; text: string | null }[], whitelist: string[]): GateResult {
  const draft = removeWhitelisted(draftText, whitelist);
  let worst: GateResult = { pass: true, longest: 0 };
  for (const src of sources) {
    if (!src.text) continue;
    const run = longestCommonRun(draft, removeWhitelisted(src.text, whitelist, 'b'));
    if (run > worst.longest) worst = { pass: run <= MAX_SHARED_RUN, longest: run, againstPermalink: src.permalink };
  }
  return worst;
}
