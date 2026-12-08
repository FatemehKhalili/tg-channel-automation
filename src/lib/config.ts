import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const VERTICALS = ['nahaei', 'konkoor', 'tizhooshan'] as const;
export type Vertical = (typeof VERTICALS)[number];

export interface SourceRow { channel: string; vertical: Vertical; note: string }

const ROOT = process.env.PROJECT_ROOT ?? process.cwd();

/** Reads config/sources.csv (channel,vertical,note). Notes may contain commas only as the Persian "،". */
export function readSources(path = join(ROOT, 'config', 'sources.csv')): SourceRow[] {
  const lines = readFileSync(path, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const [header, ...rows] = lines;
  if (header?.replace(/^﻿/, '') !== 'channel,vertical,note') {
    throw new Error(`sources.csv: unexpected header "${header}"`);
  }
  const seen = new Set<string>();
  return rows.map((line, i) => {
    const [channelRaw = '', vertical = '', ...rest] = line.split(',');
    const channel = channelRaw.replace(/^@/, '').trim();
    if (!/^[A-Za-z0-9_]{4,32}$/.test(channel)) throw new Error(`sources.csv line ${i + 2}: bad channel "${channelRaw}"`);
    if (!(VERTICALS as readonly string[]).includes(vertical)) throw new Error(`sources.csv line ${i + 2}: bad vertical "${vertical}"`);
    const key = channel.toLowerCase();
    if (seen.has(key)) throw new Error(`sources.csv line ${i + 2}: duplicate channel "${channel}"`);
    seen.add(key);
    return { channel, vertical: vertical as Vertical, note: rest.join(',').trim() };
  });
}
