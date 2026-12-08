// Parses the public web preview of a channel (https://t.me/s/<channel>).
// Real markup notes are in docs/data-notes.md.
import * as cheerio from 'cheerio';
import { parseCount } from './views.js';

export interface ParsedPost {
  postId: number;
  /** page's own spelling, e.g. "City_Konkur/176269" */
  dataPost: string;
  textRaw: string | null;
  hasText: boolean;
  /** ISO string in UTC, from the datetime attribute of the date link */
  postedAt: string;
  views: number;
  reactions: number;
  authorSignature: string | null;
  isAlbum: boolean;
}

export interface ParsedPage {
  subscribers: number | null;
  posts: ParsedPost[];
}

export function parseChannelPage(html: string): ParsedPage {
  const $ = cheerio.load(html);

  let subscribers: number | null = null;
  $('.tgme_channel_info_counter').each((_, el) => {
    const type = $(el).find('.counter_type').text().trim().toLowerCase();
    if (type.startsWith('subscriber') || type.startsWith('member')) {
      subscribers = parseCount($(el).find('.counter_value').text());
    }
  });

  const posts: ParsedPost[] = [];
  $('.tgme_widget_message[data-post]').each((_, el) => {
    const msg = $(el);
    // service messages ("channel created", pinned, ...) have no views and are skipped
    if (msg.hasClass('service_message')) return;
    const dataPost = msg.attr('data-post') ?? '';
    const postId = Number.parseInt(dataPost.split('/')[1] ?? '', 10);
    if (!Number.isFinite(postId)) return;

    // The first <time> in a message can be a video duration; the post date is
    // the one inside the date link.
    const datetime = msg.find('.tgme_widget_message_date time[datetime]').attr('datetime');
    if (!datetime) return;
    const posted = new Date(datetime);
    if (Number.isNaN(posted.getTime())) return;

    const textEl = msg.find('.tgme_widget_message_text').first();
    const text = textEl.length ? htmlToText(textEl.html() ?? '') : '';

    let reactions = 0;
    msg.find('.tgme_widget_message_reactions .tgme_reaction').each((_, r) => {
      const rr = $(r).clone();
      rr.find('i, b, .emoji').remove();
      reactions += parseCount(rr.text()) ?? 0;
    });

    const sig = msg.find('.tgme_widget_message_from_author').first().text().trim();

    posts.push({
      postId,
      dataPost,
      textRaw: text || null,
      hasText: text.length > 0,
      postedAt: posted.toISOString(),
      views: parseCount(msg.find('.tgme_widget_message_views').first().text()) ?? 0,
      reactions,
      authorSignature: sig || null,
      isAlbum: msg.find('.tgme_widget_message_grouped_wrap').length > 0,
    });
  });

  return { subscribers, posts };
}

function htmlToText(inner: string): string {
  const $ = cheerio.load(`<div id="r">${inner.replace(/<br\s*\/?>/gi, '\n')}</div>`);
  return $('#r').text().replace(/[ \t]+\n/g, '\n').trim();
}
