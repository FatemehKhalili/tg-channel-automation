// The page's own script: filters, charts and tables over the data written into the page. It asks no server for
// anything. Every text from the database is set as text, never as HTML.
(() => {
  const D = JSON.parse(document.getElementById('data').textContent);
  const NOW = Date.parse(D.builtAt); const H = 3600e3; const DAY = 24 * H;
  const TYPES = { official_news: 'خبر رسمی', deadline: 'مهلت', study_content: 'محتوای درسی', guide: 'راهنما', motivation: 'انگیزشی', social: 'اجتماعی', other: 'دیگر' };
  const STATUS = { approved: 'تأییدشده، در صف', pending: 'منتظر تصمیم', rejected: 'ردشده', blocked: 'کنار گذاشته‌شده', expired: 'بی‌پاسخ، منقضی', published: 'منتشرشده' };
  const REASONS = { ad: 'تبلیغ', duplicate: 'تکراری', material: 'جزوه یا فایل درسی', no_text: 'بدون متن', too_short: 'خیلی کوتاه', no_vertical_keyword: 'بی‌ربط به موضوع', closure: 'تعطیلی مدارس', greeting: 'تبریک و مناسبت', motivation: 'انگیزشی', grade: 'پایهٔ دیگر', out_of_scope: 'خارج از مخاطب', religious: 'مذهبی', other: 'دیگر' };
  const WEEK = ['شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنجشنبه', 'جمعه'];
  const name = Object.fromEntries(D.channels.map((c) => [c.slug, c.name])); const color = (s) => `var(--${s})`;
  const state = { channel: 'all', days: 30, test: false, heat: 'count', sort: 'publishedAt', shown: 15, draftsShown: 15 };

  const nf = new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 1 });
  const n = (x) => (x === null || x === undefined ? '—' : nf.format(x));
  const pct = (x) => (x === null || !Number.isFinite(x) ? '—' : `${nf.format(Math.round(x * 1000) / 10)}٪`);
  const fmt = (o) => new Intl.DateTimeFormat('fa-IR-u-ca-persian', { timeZone: 'Asia/Tehran', ...o });
  const fShort = fmt({ day: 'numeric', month: 'short' }); const parts = fmt({ weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const when = (t) => { if (!t) return '—'; const p = Object.fromEntries(parts.formatToParts(new Date(t)).map((x) => [x.type, x.value])); return `${p.weekday} ${p.day} ${p.month}، ${p.hour}:${p.minute}`; };
  const tehran = (t) => new Date(Date.parse(t) + 3.5 * H);
  const dayKey = (t) => tehran(t).toISOString().slice(0, 10);
  const short = (d) => { const p = Object.fromEntries(fShort.formatToParts(d).map((x) => [x.type, x.value])); return `${p.day} ${p.month}`; };
  const dayLabel = (k) => short(new Date(`${k}T08:00:00Z`));
  const weekday = (t) => (tehran(t).getUTCDay() + 1) % 7; const hour = (t) => tehran(t).getUTCHours();
  const sum = (xs) => xs.reduce((a, b) => a + b, 0); const avg = (xs) => (xs.length ? sum(xs) / xs.length : null);
  const median = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

  function h(tag, attrs, ...kids) {
    const svg = ['svg', 'g', 'path', 'line', 'rect', 'circle', 'text'].includes(tag);
    const el = svg ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
    for (const [k, v] of Object.entries(attrs ?? {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else if (k === 'style') el.style.cssText = v; else el.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
    return el;
  }
  const link = (url, text) => (/^https:\/\//.test(url ?? '') ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, text) : text);
  const chTag = (s) => h('span', { style: 'white-space:nowrap' }, h('span', { class: 'dot', style: `background:${color(s)}` }), name[s] ?? s);

  // one tooltip for every mark, on hover and on keyboard focus
  const tip = h('div', { id: 'tip', role: 'status' }); document.body.append(tip);
  function showTip(x, y, head, lines) {
    tip.replaceChildren(h('b', {}, head), ...lines.map((l) => h('div', {}, l))); tip.style.display = 'block';
    const r = tip.getBoundingClientRect();
    tip.style.left = `${Math.max(8, Math.min(innerWidth - r.width - 8, x - r.width / 2))}px`; tip.style.top = `${y - r.height - 14 < 4 ? y + 18 : y - r.height - 14}px`;
  }
  const hideTip = () => { tip.style.display = 'none'; };
  const tips = (head, lines) => ({ tabindex: 0, 'aria-label': [head, ...lines].join('، '), onpointermove: (e) => showTip(e.clientX, e.clientY, head, lines), onpointerleave: hideTip, onblur: hideTip,
    onfocus: (e) => { const r = e.target.getBoundingClientRect(); showTip(r.left + r.width / 2, r.top, head, lines); } });

  const table = (heads, rows) => h('div', { class: 'scroll' }, h('table', { class: 'list' }, h('thead', {}, h('tr', {}, heads.map((x) => h('th', {}, x)))), h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c) => h('td', {}, c)))))));
  const asTable = (heads, rows) => h('details', { class: 'data' }, h('summary', {}, 'همین عددها در جدول'), table(heads, rows));
  const empty = (text) => h('div', { class: 'empty' }, text);
  const legend = (slugs) => (slugs.length > 1 ? h('div', { class: 'legend' }, slugs.map(chTag)) : null);
  /** Card with a title, what the chart is for, and a body drawn once its width is known. */
  const later = [];
  function card(title, use, body, wide) {
    const box = h('div', {}); const el = h('section', { class: `card${wide ? ' wide' : ''}` }, h('h3', {}, title), h('div', { class: 'use' }, use), box);
    later.push(() => box.replaceChildren(...[body(Math.max(260, box.clientWidth))].flat().filter(Boolean))); return el;
  }

  function niceMax(v) { for (let p = 1; ; p *= 10) for (const m of [4, 8, 12, 16, 20]) if (m * p >= v) return m * p; }
  function frame(w, ht, max, min = 0) {
    const m = { l: 46, r: 14, t: 12, b: 28 }; const svg = h('svg', { width: w, height: ht, viewBox: `0 0 ${w} ${ht}`, role: 'group' });
    const y = (v) => ht - m.b - ((v - min) / (max - min || 1)) * (ht - m.t - m.b);
    for (let i = 0; i <= 4; i++) { const v = min + ((max - min) * i) / 4; svg.append(h('line', { x1: m.l, x2: w - m.r, y1: y(v), y2: y(v), stroke: 'var(--line)' }), h('text', { x: m.l - 8, y: y(v) + 4, 'text-anchor': 'end' }, n(v))); }
    return { svg, m, y };
  }

  /** Columns per day, stacked by channel. rows: [{ key, label, parts: { slug: value } }] */
  function columns(w, rows, slugs, unit) {
    const max = niceMax(Math.max(...rows.map((r) => sum(slugs.map((s) => r.parts[s] ?? 0)))));
    const { svg, m, y } = frame(w, 230, max); const band = (w - m.l - m.r) / rows.length; const bw = Math.min(24, band * 0.7);
    const every = Math.ceil(rows.length / Math.max(2, Math.floor((w - 60) / 62)));
    rows.forEach((r, i) => {
      const x = m.l + band * i + band / 2; let base = 0; const live = slugs.filter((s) => r.parts[s]);
      live.forEach((s, k) => {
        const y1 = y(base) - (k ? 2 : 0); base += r.parts[s]; const y0 = Math.min(y(base), y1 - 1); const top = k === live.length - 1; const c = top ? Math.min(4, y1 - y0) : 0;
        svg.append(h('path', { fill: color(s), d: `M${x - bw / 2},${y1}V${y0 + c}q0,${-c} ${c},${-c}H${x + bw / 2 - c}q${c},0 ${c},${c}V${y1}Z` }));
      });
      if ((rows.length - 1 - i) % every === 0) svg.append(h('text', { x, y: 222, 'text-anchor': 'middle' }, r.label));
      if (live.length) svg.append(h('rect', { x: m.l + band * i, y: m.t, width: band, height: 230 - m.t - m.b, fill: 'transparent', ...tips(`${n(base)} ${unit}`, [r.label, ...(slugs.length > 1 ? live.map((s) => `${name[s]}: ${n(r.parts[s])}`) : [])]) }));
    });
    return svg;
  }

  /** Lines. series: [{ slug, points: [[x, y]] }]; ticks: [[x, label]] */
  function lines(w, series, ticks, unit, fromZero, xLabel) {
    const all = series.flatMap((s) => s.points); const ys = all.map((p) => p[1]); const xs = all.map((p) => p[0]);
    let max = niceMax(Math.max(...ys)); let min = 0;
    if (!fromZero) { const lo = Math.min(...ys); const hi = Math.max(...ys); let step = 1; for (let p = 1; ; p *= 10) { const k = [1, 2, 5].find((q) => Math.floor(lo / (q * p)) * q * p + 4 * q * p >= hi); if (k) { step = k * p; break; } } min = Math.floor(lo / step) * step; max = min + step * 4; }
    const { svg, m, y } = frame(w, 230, max, min); const x0 = Math.min(...xs); const x1 = Math.max(...xs); const r = w - m.r - 10;
    const x = (v) => (x1 === x0 ? (m.l + r) / 2 : m.l + 8 + ((v - x0) / (x1 - x0)) * (r - m.l - 8));
    let lastX = -99; for (const [v, label] of ticks) if (v >= x0 && v <= x1 && x(v) - lastX > 48) { lastX = x(v); svg.append(h('text', { x: lastX, y: 222, 'text-anchor': 'middle' }, label)); }
    for (const s of series) {
      svg.append(h('path', { fill: 'none', stroke: color(s.slug), 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', d: s.points.map((p, i) => `${i ? 'L' : 'M'}${x(p[0])},${y(p[1])}`).join('') }));
      const e = s.points[s.points.length - 1]; svg.append(h('circle', { cx: x(e[0]), cy: y(e[1]), r: 4, fill: color(s.slug), stroke: 'var(--surface)', 'stroke-width': 2 }));
    }
    const cross = h('line', { y1: m.t, y2: 230 - m.b, stroke: 'var(--ink2)', visibility: 'hidden' }); svg.append(cross);
    const stops = [...new Set(xs)].sort((a, b) => a - b);
    const at = (v, cx, cy) => { cross.setAttribute('x1', x(v)); cross.setAttribute('x2', x(v)); cross.setAttribute('visibility', 'visible');
      showTip(cx, cy, xLabel(v), series.flatMap((s) => { const p = s.points.find((q) => q[0] === v); return p ? [`${name[s.slug]}: ${n(p[1])} ${unit}`] : []; })); };
    const off = () => { cross.setAttribute('visibility', 'hidden'); hideTip(); }; let cur = stops.length - 1;
    const focusAt = () => { const b = svg.getBoundingClientRect(); at(stops[cur], b.left + x(stops[cur]), b.top + 40); };
    svg.append(h('rect', { x: m.l, y: 0, width: w - m.l, height: 230, fill: 'transparent', tabindex: 0, 'aria-label': 'نمودار خطی؛ با کلیدهای چپ و راست حرکت کنید', onpointerleave: off, onblur: off, onfocus: focusAt,
      onkeydown: (e) => { if (e.key === 'ArrowLeft') cur = Math.max(0, cur - 1); else if (e.key === 'ArrowRight') cur = Math.min(stops.length - 1, cur + 1); else return; e.preventDefault(); focusAt(); },
      onpointermove: (e) => { const px = e.clientX - svg.getBoundingClientRect().left; at(stops.reduce((a, b) => (Math.abs(x(b) - px) < Math.abs(x(a) - px) ? b : a)), e.clientX, e.clientY); } }));
    return svg;
  }

  function bars(rows, fill = 'var(--one)') {
    const max = Math.max(...rows.map((r) => r.value), 1);
    return h('div', { class: 'hbar' }, rows.flatMap((r) => [h('div', {}, r.label), h('div', { class: 'track', ...tips(`${n(r.value)}`, [r.plain ?? r.label, ...(r.tip ?? [])]) },
      h('div', { class: 'bar', style: `width:${(r.value / max) * 82}%;background:${r.fill ?? fill}` }), h('span', {}, n(r.value)))]));
  }

  function scatter(w, points, slugs) {
    const maxY = niceMax(Math.max(...points.map((p) => p.y))); const maxX = Math.max(2, Math.ceil(Math.max(...points.map((p) => p.x)))); const { svg, m, y } = frame(w, 260, maxY);
    const x = (v) => m.l + 8 + (v / maxX) * (w - m.l - m.r - 20); const step = Math.max(1, Math.ceil(maxX / 6));
    for (let i = 0; i <= maxX; i += step) svg.append(h('text', { x: x(i), y: 252, 'text-anchor': 'middle' }, `×${n(i)}`));
    svg.append(h('line', { x1: x(1), x2: x(1), y1: m.t, y2: 260 - m.b, stroke: 'var(--ink2)', 'stroke-width': 1.5, 'stroke-dasharray': '6 4' }), h('text', { x: x(1) + 6, y: m.t + 10 }, 'معمول کانال مرجع'));
    for (const s of slugs) for (const p of points.filter((q) => q.slug === s)) svg.append(h('circle', { cx: x(p.x), cy: y(p.y), r: 5, fill: color(s), stroke: 'var(--surface)', 'stroke-width': 2 }),
      h('circle', { cx: x(p.x), cy: y(p.y), r: 13, fill: 'transparent', ...tips(`${n(p.y)} بازدید ما`, [p.title, `مرجع: ${p.src}، ${n(p.x)} برابر معمول آن کانال`]) }));
    return svg;
  }

  // ---- the slice every chart and table below the filter row uses
  const since = () => NOW - state.days * DAY; const inCh = (s) => state.channel === 'all' || s === state.channel;
  const slugs = () => D.channels.map((c) => c.slug).filter(inCh);
  const posts = () => D.posts.filter((p) => inCh(p.channel) && (state.test || !p.test) && Date.parse(p.publishedAt) >= since());
  const days = () => { const out = []; for (let t = NOW - (state.days - 1) * DAY; t <= NOW + 1000; t += DAY) out.push(dayKey(new Date(t).toISOString())); return out; };
  const noPosts = 'هنوز داده‌ای نیست. در این بازه پستی با این فیلتر منتشر نشده است.';

  /** Views of a post at an age in hours, from its readings; null if it is not that old or was not read by then. */
  function viewsAt(p, age) {
    if ((NOW - Date.parse(p.publishedAt)) / H < age) return null;
    let v = null; for (const [t, views] of p.curve) if (t <= age + 0.6) v = views; return v;
  }

  function tiles() {
    const ps = posts(); const seen = ps.filter((p) => p.views !== null); const views = sum(seen.map((p) => p.views)); const re = seen.filter((p) => p.reactions !== null);
    const members = slugs().map((s) => D.members.filter((m) => m.channel === s).at(-1)?.count).filter((x) => x !== undefined);
    const dec = [...D.posts, ...D.drafts].filter((d) => inCh(d.channel) && d.decidedAt && Date.parse(d.decidedAt) >= Math.max(since(), NOW - 14 * DAY) && ['approved', 'rejected', 'published'].includes(d.status));
    const t = (label, value, note) => h('div', { class: 'card' }, h('div', { class: 'muted' }, label), h('div', { class: 'n' }, value), h('div', { class: 'muted' }, note));
    return h('div', { class: 'tiles' },
      t('پست منتشرشده', n(ps.length), `${n(state.days)} روز اخیر`), t('مجموع بازدید', seen.length ? n(views) : '—', seen.length ? `میانگین هر پست ${n(views / seen.length < 100 ? views / seen.length : Math.round(views / seen.length))}` : 'هنوز خوانده نشده'),
      t('مجموع واکنش', re.length ? n(sum(re.map((p) => p.reactions))) : '—', 'از صفحهٔ عمومی کانال'), t('نرخ واکنش', re.length ? pct(sum(re.map((p) => p.reactions)) / sum(re.map((p) => p.views))) : '—', 'واکنش به بازدید'),
      t('عضو', members.length ? n(sum(members)) : '—', 'آخرین شمارش'), t('پیش‌نویس تأییدشده', dec.length ? pct(dec.filter((d) => d.status !== 'rejected').length / dec.length) : '—', dec.length ? `از ${n(dec.length)} تصمیم، تا ۱۴ روز` : 'تصمیمی ثبت نشده'));
  }

  const viewsByDay = () => card('بازدید پست‌ها بر اساس روز انتشار', 'اگر دو هفته پشت هم پایین آمد، قالب پست را عوض کنید.', (w) => {
    const ps = posts().filter((p) => p.views !== null); if (!ps.length) return empty(noPosts); const sl = slugs();
    const rows = days().map((k) => ({ key: k, label: dayLabel(k), parts: Object.fromEntries(sl.map((s) => [s, sum(ps.filter((p) => p.channel === s && dayKey(p.publishedAt) === k).map((p) => p.views))])) }));
    return [legend(sl), columns(w, rows, sl, 'بازدید'), asTable(['روز', ...sl.map((s) => name[s])], rows.filter((r) => sum(Object.values(r.parts))).map((r) => [r.label, ...sl.map((s) => n(r.parts[s]))]))];
  });

  const growth = () => card('رشد بازدید بعد از انتشار', 'میانهٔ پست‌ها در هر ساعت. جایی که خط صاف می‌شود، وقت پست بعدی است.', (w) => {
    const marks = [1, 2, 3, 6, 9, 12, 18, 24, 36, 48, 60, 72]; const ps = posts();
    const series = slugs().map((s) => ({ slug: s, points: marks.flatMap((a) => { const vs = ps.filter((p) => p.channel === s).map((p) => viewsAt(p, a)).filter((v) => v !== null); return vs.length ? [[a, median(vs)]] : []; }) })).filter((s) => s.points.length);
    if (!series.some((s) => s.points.length > 1)) return empty('هنوز داده‌ای نیست. چند ساعت بعد از انتشار اولین پست‌ها، این خط شکل می‌گیرد.');
    return [legend(series.map((s) => s.slug)), lines(w, series, [1, 6, 12, 24, 36, 48, 60, 72].map((a) => [a, `${n(a)} س`]), 'بازدید', true, (v) => `${n(v)} ساعت بعد از انتشار`),
      asTable(['ساعت', ...series.map((s) => name[s.slug])], marks.map((a) => [n(a), ...series.map((s) => n(s.points.find((p) => p[0] === a)?.[1]))]))];
  });

  const members = () => card('رشد عضو کانال‌ها', 'مهم‌ترین عدد داشبورد. اگر رشد نمی‌کند، پیش از هر کار دیگری سراغ همین بروید.', (w) => {
    const series = slugs().map((s) => ({ slug: s, points: D.members.filter((m) => m.channel === s && Date.parse(`${m.day}T08:00:00Z`) >= since()).map((m) => [Date.parse(`${m.day}T08:00:00Z`), m.count]) })).filter((s) => s.points.length);
    if (!series.some((s) => s.points.length > 1)) return empty(series.length ? `نمودار از روز دوم شمارش کشیده می‌شود. امروز: ${series.map((s) => `${name[s.slug]} ${n(s.points[0][1])} عضو`).join('، ')}` : 'هنوز داده‌ای نیست. تعداد عضو روزی یک بار ثبت می‌شود.');
    const ds = [...new Set(series.flatMap((s) => s.points.map((p) => p[0])))].sort((a, b) => a - b); const label = (v) => short(new Date(v));
    return [legend(series.map((s) => s.slug)), lines(w, series, ds.map((d) => [d, label(d)]), 'عضو', false, label), asTable(['روز', ...series.map((s) => name[s.slug])], ds.map((d) => [label(d), ...series.map((s) => n(s.points.find((p) => p[0] === d)?.[1]))]))];
  });

  const byType = () => card('کدام نوع پست بهتر دیده می‌شود', 'میانگین بازدید ۲۴ ساعته. از نوعی که بالاتر است، بیشتر انتخاب کنید.', () => {
    const ps = posts().filter((p) => p.v24 !== null); if (!ps.length) return empty('هنوز داده‌ای نیست. اولین عدد، ۲۴ ساعت بعد از انتشار ثبت می‌شود.');
    const rows = [...new Set(ps.map((p) => p.type))].map((t) => { const xs = ps.filter((p) => p.type === t); return { label: TYPES[t] ?? t, value: Math.round(avg(xs.map((p) => p.v24))), tip: [`${n(xs.length)} پست`], k: xs.length }; }).sort((a, b) => b.value - a.value);
    return [bars(rows), asTable(['نوع', 'میانگین بازدید ۲۴ ساعته', 'تعداد پست'], rows.map((r) => [r.label, n(r.value), n(r.k)]))];
  });

  const heat = () => card('روزها و ساعت‌های انتشار', 'ساعتی که بازدیدش بالاتر است، نوبت ثابت آن کانال شود.', () => {
    const ps = posts(); const pick = h('div', { class: 'seg', style: 'margin-bottom:10px' }, [['count', 'تعداد پست'], ['v24', 'میانگین بازدید ۲۴ ساعته']].map(([k, t]) => h('button', { 'aria-pressed': String(state.heat === k), onclick: () => { state.heat = k; draw(); } }, t)));
    if (!ps.length) return [pick, empty(noPosts)];
    const hours = [...new Set([...D.channels.filter((c) => inCh(c.slug)).flatMap((c) => c.slots.map((s) => Number(s.slice(0, 2)))), ...ps.map((p) => hour(p.publishedAt))])].sort((a, b) => a - b);
    const cell = (d, hr) => { const xs = ps.filter((p) => weekday(p.publishedAt) === d && hour(p.publishedAt) === hr); const v = xs.filter((p) => p.v24 !== null).map((p) => p.v24); return { k: xs.length, v24: v.length ? Math.round(avg(v)) : null }; };
    const val = (c) => (state.heat === 'count' ? c.k || null : c.v24); const grid = WEEK.map((_, d) => hours.map((hr) => cell(d, hr))); const max = Math.max(1, ...grid.flat().map((c) => val(c) ?? 0));
    if (state.heat === 'v24' && !grid.flat().some((c) => c.v24 !== null)) return [pick, empty('هنوز داده‌ای نیست. اولین عدد، ۲۴ ساعت بعد از انتشار ثبت می‌شود.')];
    return [pick, h('div', { class: 'scroll' }, h('table', { class: 'heat', style: `min-width:${76 + hours.length * 44}px` }, h('thead', {}, h('tr', {}, h('th', {}, ''), hours.map((x) => h('th', {}, `ساعت ${n(x)}`)))),
      h('tbody', {}, WEEK.map((wd, d) => h('tr', {}, h('th', {}, wd), hours.map((hr, i) => { const c = grid[d][i]; const v = val(c); const share = v === null ? 0 : 12 + (v / max) * 76;
        return v === null ? h('td', {}, '') : h('td', { style: `background:color-mix(in srgb, var(--one) ${share}%, var(--surface))`, ...tips(`${n(c.k)} پست`, [`${wd}، ساعت ${n(hr)}`, `میانگین بازدید ۲۴ ساعته: ${n(c.v24)}`]) }, n(v)); })))))),
      h('div', { class: 'muted', style: 'margin-top:8px' }, `نوبت‌های برنامه: ${D.channels.filter((c) => inCh(c.slug)).map((c) => `${c.name} ${c.slots.map((s) => s.replace(/\d/g, (x) => nf.format(x))).join('، ')}`).join(' · ')}`)];
  }, true);

  const compare = () => card('پست مرجع در برابر پست ما', 'اگر پست‌هایی که در کانال مرجع بالاتر از معمول بودند برای ما هم بهتر دیده می‌شوند، انتخاب‌ها درست است.', (w) => {
    const pts = posts().filter((p) => p.v24 !== null && p.source.lift !== null).map((p) => ({ slug: p.channel, x: p.source.lift, y: p.v24, title: p.title, src: p.source.channel }));
    if (!pts.length) return empty('هنوز داده‌ای نیست. هر پست ۲۴ ساعت بعد از انتشار این‌جا اضافه می‌شود.'); const sl = slugs();
    return [legend(sl), h('div', { class: 'muted' }, 'عمودی: بازدید ۲۴ ساعتهٔ ما · افقی: بازدید مرجع نسبت به معمول کانال خودش'), scatter(w, pts, sl),
      asTable(['پست', 'مرجع', 'بازدید مرجع نسبت به معمول', 'بازدید ۲۴ ساعتهٔ ما'], pts.map((p) => [p.title, p.src, `${n(p.x)} برابر`, n(p.y)]))];
  }, true);

  const funnel = () => card('از پست مرجع تا انتشار', 'هر جا افت ناگهانی بود، مشکل همان مرحله است.', () => {
    const rows = D.intake.filter((r) => inCh(r.vertical) && Date.parse(`${r.day}T20:30:00Z`) >= since()); const read = sum(rows.map((r) => r.read));
    if (!read) return empty('هنوز داده‌ای نیست.'); const chosen = sum(rows.map((r) => r.chosen));
    const steps = [['خوانده‌شده از کانال‌های مرجع', read], ['ردنشده در پالایش', read - sum(rows.map((r) => r.rejected))], ['انتخاب‌شده', chosen], ['منتشرشده', posts().length]];
    return [bars(steps.map(([label, value]) => ({ label, value, tip: [`${pct(value / read)} از خوانده‌شده‌ها`] }))), asTable(['مرحله', 'تعداد', 'از خوانده‌شده‌ها'], steps.map(([a, v]) => [a, n(v), pct(v / read)]))];
  });

  const rejects = () => card('پست‌های مرجع چرا رد شدند', 'اگر دلیلی یک‌باره زیاد شد، قانون پالایش همان دلیل را بازبینی کنید.', () => {
    const by = {}; for (const r of D.rejects) if (inCh(r.vertical) && Date.parse(`${r.day}T20:30:00Z`) >= since()) by[r.reason] = (by[r.reason] ?? 0) + r.n;
    const all = Object.entries(by).sort((a, b) => b[1] - a[1]); if (!all.length) return empty('هنوز داده‌ای نیست.');
    return [bars(all.slice(0, 8).map(([k, v]) => ({ label: REASONS[k] ?? k, value: v }))), asTable(['دلیل', 'تعداد'], all.map(([k, v]) => [REASONS[k] ?? k, n(v)]))];
  });

  const by = (d) => (d.decidedBy === 'auto' ? 'خودکار' : d.decidedBy === 'human' ? (d.reversed ? 'انسان، برخلاف تصمیم خودکار' : 'انسان') : '—');
  const dl = (rows) => h('dl', {}, rows.filter(Boolean).flatMap(([a, b]) => [h('dt', {}, a), h('dd', {}, b)]));
  function detail(d) {
    const s = d.source;
    return h('div', { class: 'detail' },
      h('div', {}, h('h4', {}, 'متن ما'), h('p', {}, d.text)),
      h('div', {}, h('h4', {}, 'پیش از انتشار: مرجع و امتیاز'), dl([['پست مرجع', link(s.url, `@${s.channel}`)], ['انتشار مرجع', when(s.postedAt)], ['بازدید مرجع', n(s.views)], ['واکنش مرجع', n(s.reactions)],
        ['نسبت به معمول آن کانال', s.lift === null ? '—' : `${n(s.lift)} برابر`], ['امتیاز اینگیجمنت', n(s.e)], ['امتیاز ارتباط', n(s.r)], ['امتیاز نهایی', n(s.score)]]), h('p', { class: 'muted', style: 'margin-top:6px' }, s.text ?? 'متن مرجع ذخیره نشده')),
      h('div', {}, h('h4', {}, 'مسیر پست'), dl([['نوع', TYPES[d.type] ?? d.type], ['نوشته شدن', when(d.createdAt)], ['تصمیم', d.decidedAt ? when(d.decidedAt) : '—'], ['تصمیم‌گیرنده', by(d)], d.reason && ['دلیل', d.reason], ['اطمینان مدل', d.confidence === null ? '—' : pct(d.confidence)],
        ['پیش‌بینی بازدید', d.predicted === null ? 'داده کافی نیست' : n(d.predicted)], d.publishedAt && ['انتشار', when(d.publishedAt)], d.slot && ['نوبت تقریبی', when(d.slot)], d.readAt && ['آخرین خواندن آمار', when(d.readAt)]]),
        d.curve?.length > 1 && h('div', { style: 'margin-top:10px' }, h('h4', {}, 'بازدید ساعت به ساعت'), lines(300, [{ slug: d.channel, points: d.curve.map((c) => [c[0], c[1]]) }], [1, 3, 6, 12, 24, 48, 72, 168, 360, 720].map((a) => [a, `${n(a)} س`]), 'بازدید', true, (v) => `${n(v)} ساعت بعد`))));
  }
  function rowsWithDetail(list, cells, cols) {
    return list.flatMap((d) => {
      const more = h('tr', { hidden: true }, h('td', { colspan: cols })); const btn = h('button', { class: 'link', 'aria-expanded': 'false', onclick: () => { more.hidden = !more.hidden; btn.setAttribute('aria-expanded', String(!more.hidden)); if (!more.firstChild.firstChild) more.firstChild.append(detail(d)); } }, d.title);
      return [h('tr', {}, cells(d, btn)), more];
    });
  }
  const num = (x) => h('td', { class: 'num' }, x);
  const moreBtn = (total, key) => (total > state[key] ? h('button', { class: 'more', onclick: () => { state[key] += 30; draw(); } }, `نمایش بیشتر (${n(total - state[key])} مورد دیگر)`) : null);

  const postTable = () => card('همهٔ پست‌های منتشرشده', 'روی عنوان بزنید تا متن، مرجع، امتیاز، تصمیم و رشد ساعتی همان پست باز شود. روی سرستون‌ها بزنید تا مرتب شود.', () => {
    const get = { publishedAt: (p) => Date.parse(p.publishedAt), views: (p) => p.views, v24: (p) => p.v24, v72: (p) => p.v72, reactions: (p) => p.reactions, rate: (p) => (p.views ? (p.reactions ?? 0) / p.views : null), src: (p) => p.source.views, score: (p) => p.source.score };
    const ps = posts().sort((a, b) => (get[state.sort](b) ?? -1) - (get[state.sort](a) ?? -1)); if (!ps.length) return empty(noPosts);
    const sorter = (k, t) => h('th', state.sort === k ? { 'aria-sort': 'descending' } : {}, h('button', { onclick: () => { state.sort = k; draw(); } }, t, state.sort === k ? ' ↓' : ''));
    return [h('div', { class: 'scroll' }, h('table', { class: 'list' }, h('thead', {}, h('tr', {}, h('th', {}, 'پست'), h('th', {}, 'کانال'), sorter('publishedAt', 'انتشار'), sorter('views', 'بازدید الان'), sorter('v24', '۲۴ ساعت'), sorter('v72', '۷۲ ساعت'), sorter('reactions', 'واکنش'), sorter('rate', 'نرخ واکنش'), h('th', {}, 'پیش‌بینی'), h('th', {}, 'مرجع'), sorter('src', 'بازدید مرجع'), sorter('score', 'امتیاز'))),
      h('tbody', {}, rowsWithDetail(ps.slice(0, state.shown), (p, btn) => [h('td', { class: 'title' }, btn, p.url && h('div', { class: 'muted' }, link(p.url, 'دیدن در تلگرام'), p.test ? ' · کانال تست' : '')), h('td', {}, chTag(p.channel)), num(when(p.publishedAt)), num(n(p.views)), num(n(p.v24)), num(n(p.v72)), num(n(p.reactions)), num(p.views ? pct((p.reactions ?? 0) / p.views) : '—'), num(n(p.predicted)), h('td', {}, link(p.source.url, `@${p.source.channel}`)), num(n(p.source.views)), num(n(p.source.score))], 12)))), moreBtn(ps.length, 'shown')];
  }, true);

  const draftTable = () => card('پیش از انتشار: صف و پیش‌نویس‌ها', 'صف انتشار و پیش‌نویس‌های ۱۴ روز اخیر، با آمار پست مرجع. اگر صف خالی است، برای نوبت بعدی پستی نیست.', () => {
    const order = { approved: 0, pending: 1 }; const ds = D.drafts.filter((d) => inCh(d.channel)).sort((a, b) => (order[a.status] ?? 2) - (order[b.status] ?? 2) || (a.slot && b.slot ? Date.parse(a.slot) - Date.parse(b.slot) : Date.parse(b.createdAt) - Date.parse(a.createdAt)));
    if (!ds.length) return empty('هنوز داده‌ای نیست. الان پیش‌نویسی در صف نیست.');
    return [h('div', { class: 'scroll' }, h('table', { class: 'list' }, h('thead', {}, h('tr', {}, ['پیش‌نویس', 'کانال', 'وضعیت', 'نوبت تقریبی', 'تصمیم‌گیرنده', 'دلیل رد', 'مرجع', 'بازدید مرجع', 'نسبت به معمول', 'امتیاز'].map((x) => h('th', {}, x)))),
      h('tbody', {}, rowsWithDetail(ds.slice(0, state.draftsShown), (d, btn) => [h('td', { class: 'title' }, btn), h('td', {}, chTag(d.channel)), h('td', {}, h('span', { class: 'tag' }, STATUS[d.status] ?? d.status)), num(d.slot ? when(d.slot) : '—'), h('td', {}, by(d)), h('td', {}, d.reason ?? '—'), h('td', {}, link(d.source.url, `@${d.source.channel}`)), num(n(d.source.views)), num(d.source.lift === null ? '—' : `${n(d.source.lift)} برابر`), num(n(d.source.score))], 10)))), moreBtn(ds.length, 'draftsShown')];
  }, true);

  const sources = () => card('کانال‌های مرجع', '۳۰ روز اخیر. کانالی که زیاد خوانده می‌شود و پستی از آن منتشر نمی‌شود، جایش را به کانال دیگری بدهد.', () => {
    const ss = D.sources.filter((s) => inCh(s.vertical)).sort((a, b) => b.published - a.published || b.chosen - a.chosen || b.read - a.read); if (!ss.length) return empty('هنوز داده‌ای نیست.');
    return table(['کانال', 'موضوع', 'عضو', 'بازدید معمول', 'خوانده‌شده', 'ردشده', 'انتخاب‌شده', 'پیش‌نویس', 'منتشرشده', 'میانگین بازدید ۲۴ ساعتهٔ ما', 'آخرین خواندن'],
      ss.map((s) => [link(`https://t.me/${s.channel}`, `@${s.channel}`), chTag(s.vertical), n(s.subscribers), n(s.median), n(s.read), s.read ? pct(s.rejected / s.read) : '—', n(s.chosen), n(s.drafts), n(s.published), n(s.ownViews), s.active ? (s.readAt ? when(s.readAt) : 'خوانده نشده') : 'غیرفعال']));
  }, true);

  const app = document.getElementById('app');
  const seg = (key, opts) => h('div', { class: 'seg', role: 'group' }, opts.map(([v, t]) => h('button', { 'aria-pressed': String(state[key] === v), onclick: () => { state[key] = v; state.shown = 15; draw(); } }, t)));
  function draw() {
    hideTip(); later.length = 0; const y = scrollY;
    const hasTest = D.posts.some((p) => p.test);
    app.replaceChildren(
      h('div', { class: 'filters' }, seg('days', [[7, '۷ روز'], [30, '۳۰ روز'], [90, '۹۰ روز']]), seg('channel', [['all', 'همهٔ کانال‌ها'], ...D.channels.map((c) => [c.slug, c.name])]), hasTest && seg('test', [[false, 'فقط کانال واقعی'], [true, 'همراه کانال تست']])),
      tiles(),
      h('h2', {}, 'بعد از انتشار'), h('div', { class: 'grid' }, viewsByDay(), growth(), members(), byType()),
      h('h2', {}, 'روز و ساعت انتشار'), h('div', { class: 'grid' }, heat()),
      h('h2', {}, 'پست‌ها'), h('div', { class: 'grid' }, postTable()),
      h('h2', {}, 'پیش از انتشار'), h('div', { class: 'grid' }, draftTable(), compare(), funnel(), rejects()),
      h('h2', {}, 'مرجع‌ها'), h('div', { class: 'grid' }, sources()),
      h('p', { class: 'muted' }, 'بازدید و واکنش هر ساعت از صفحهٔ عمومی کانال خوانده می‌شود؛ پست‌های قدیمی‌تر از سه روز، روزی یک بار تا سی روز. تلگرام تعداد فوروارد را در این صفحه نشان نمی‌دهد.'));
    for (const f of later) f(); scrollTo(0, y);
  }
  draw();
  let width = innerWidth; addEventListener('resize', () => { if (innerWidth !== width) { width = innerWidth; draw(); } });
})();
