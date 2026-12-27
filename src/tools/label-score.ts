// Compares the hand labels with the filter's decisions and prints the accuracy
// table for docs/accuracy.md. Usage: npm run label:score -- labels/labels_200.csv
import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { parseCsv } from '../lib/csv.js';
import { classifyByRules, readPostTypesConfig, POST_TYPES, unwantedTypeReason, isNewsByRules } from '../lib/classify.js';
import { readFiltersConfig, runFilters } from '../lib/filters.js';
import { getPool, closePool } from '../lib/db.js';
import { loadPosts } from '../agents/post-filter.js';

// --live: re-run the current filters (config/filters.json as it is now) on the sampled posts,
// using the database for the duplicate window, instead of the decision stored in the file.
const live = process.argv.includes('--live');
const file = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? 'labels/labels_200.csv';
const [header, ...rows] = parseCsv(readFileSync(file, 'utf8'));
const col = (name: string) => header!.findIndex((h) => h.trim().startsWith(name));
const iD = col('تصمیم فیلتر'), iR = col('دلیل فیلتر'), iL = col('برچسب من'), iLink = col('لینک');
const iT = col('نوع پست'), iText = col('متن'), iCh = col('کانال');

const norm = (s: string) => {
  const t = s.trim();
  if (/^(قبول|ق|accept|a|1)$/i.test(t)) return 'قبول';
  if (/^(رد|ر|reject|r|0)$/i.test(t)) return 'رد';
  return '';
};

if (live) {
  const pool = getPool();
  const ids = new Set(rows.map((r) => Number(r[0])).filter((n) => Number.isFinite(n)));
  const all = await loadPosts(pool, 'true');
  const fcfg = readFiltersConfig(); const tcfg = readPostTypesConfig();
  const decisions = runFilters(all, ids, fcfg, (p) => unwantedTypeReason(p.text, p.channel, tcfg, fcfg.ad), (p) => isNewsByRules(p.text, p.channel, tcfg, fcfg.ad));
  await closePool();
  for (const r of rows) {
    const d = decisions.get(Number(r[0]));
    if (!d) continue;
    r[iD] = d.pass ? 'قبول' : 'رد';
    r[iR] = d.pass ? '' : d.reason;
  }
}

let labelled = 0, agree = 0, tp = 0, fp = 0, fn = 0, tn = 0;
const perFilter: Record<string, { rejected: number; correct: number }> = {};
const mistakes: string[] = [];
for (const r of rows) {
  const human = norm(r[iL] ?? '');
  if (!human) continue;
  labelled++;
  const filt = (r[iD] ?? '').trim();
  const reason = (r[iR] ?? '').trim();
  const kind = reason.startsWith('duplicate') ? 'تکراری' : reason.startsWith('ad') ? 'تبلیغ' : reason.startsWith('off_topic') ? 'خارج از موضوع' : '';
  if (filt === human) agree++;
  else mistakes.push(`- ${r[iLink]}: فیلتر «${filt}»${reason ? ` (${reason})` : ''}، برچسب دستی «${human}»`);
  if (filt === 'رد' && human === 'رد') tp++;
  if (filt === 'رد' && human === 'قبول') fp++;
  if (filt === 'قبول' && human === 'رد') fn++;
  if (filt === 'قبول' && human === 'قبول') tn++;
  if (kind) {
    perFilter[kind] ??= { rejected: 0, correct: 0 };
    perFilter[kind].rejected++;
    if (human === 'رد') perFilter[kind].correct++;
  }
}
const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(1)}٪` : '—');
console.log(`## نتیجهٔ سنجش فیلترها (${file}${live ? '، فیلترهای فعلی' : '، تصمیم ذخیره‌شده در فایل'})\n`);
console.log(`- پست‌های برچسب‌خورده: ${labelled}`);
console.log(`- تطابق کل فیلتر با برچسب دستی: ${pct(agree, labelled)} (هدف: ۸۵٪)`);
console.log(`- رد درست: ${tp}، رد اشتباه: ${fp}، قبول اشتباه: ${fn}، قبول درست: ${tn}\n`);
console.log('| فیلتر | تعداد رد | درست | دقت |\n|---|---|---|---|');
for (const [k, v] of Object.entries(perFilter)) console.log(`| ${k} | ${v.rejected} | ${v.correct} | ${pct(v.correct, v.rejected)} |`);
console.log(`\n### موارد اشتباه (${mistakes.length})\n`);
console.log(mistakes.join('\n'));

// Rule-based post type (section 9) against the hand "نوع پست" column.
const typeCfg = readPostTypesConfig();
const adCfg = readFiltersConfig().ad;
let typed = 0, typeAgree = 0;
const perType: Record<string, { human: number; correct: number }> = {};
const typeMistakes: string[] = [];
for (const r of rows) {
  const human = (r[iT] ?? '').trim();
  if (!(POST_TYPES as readonly string[]).includes(human)) continue;
  typed++;
  const rule = classifyByRules(r[iText] ?? null, (r[iCh] ?? '').trim(), typeCfg, adCfg);
  perType[human] ??= { human: 0, correct: 0 };
  perType[human].human++;
  if (rule === human) { typeAgree++; perType[human].correct++; }
  else typeMistakes.push(`- ${r[iLink]}: قانون «${rule}»، برچسب دستی «${human}»`);
}
if (typed) {
  console.log(`\n## نتیجهٔ سنجش طبقه‌بندی قانونی نوع پست\n`);
  console.log(`- پست‌های دارای برچسب نوع: ${typed}`);
  console.log(`- تطابق کل: ${pct(typeAgree, typed)}`);
  console.log(`- (پست‌هایی که قانون other داده به مدل می‌روند؛ این عدد دقت خود قانون است)\n`);
  console.log('| نوع (برچسب دستی) | تعداد | قانون درست گفت | دقت |\n|---|---|---|---|');
  for (const [k, v] of Object.entries(perType)) console.log(`| ${k} | ${v.human} | ${v.correct} | ${pct(v.correct, v.human)} |`);
  console.log(`\n### موارد اشتباه طبقه‌بندی (${typeMistakes.length})\n`);
  console.log(typeMistakes.join('\n'));
}
