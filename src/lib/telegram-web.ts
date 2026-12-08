// Fetching the public preview page of a channel, with polite retries.
export const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/** The channel has turned off its web preview: t.me/s/<name> redirects to t.me/<name>. Retrying does not help. */
export class PreviewUnavailableError extends Error {
  constructor(channel: string) { super(`web preview unavailable for ${channel} (redirected away from /s/)`); }
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface FetchPageOptions {
  fetchImpl?: FetchLike;
  retryDelaysMs?: number[];
  sleep?: (ms: number) => Promise<void>;
}

export const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function previewUrl(channel: string, before?: number): string {
  return `https://t.me/s/${encodeURIComponent(channel)}${before ? `?before=${before}` : ''}`;
}

export async function fetchChannelPage(channel: string, before: number | undefined, opts: FetchPageOptions = {}): Promise<string> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const delays = opts.retryDelaysMs ?? [5_000, 15_000, 45_000];
  const sleep = opts.sleep ?? defaultSleep;
  const url = previewUrl(channel, before);
  let lastErr: unknown;
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    if (attempt > 0) await sleep(delays[attempt - 1]!);
    try {
      const res = await fetchImpl(url, {
        headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'fa,en;q=0.8' },
        redirect: 'follow',
        signal: AbortSignal.timeout(30_000),
      });
      if (res.url && !new URL(res.url).pathname.startsWith('/s/')) throw new PreviewUnavailableError(channel);
      if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status} for ${url}`);
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url} (not retried)`);
      const html = await res.text();
      // A page with no message widgets at all is the non-preview page served with 200.
      if (!html.includes('tgme_channel_history') && !html.includes('tgme_widget_message')) throw new PreviewUnavailableError(channel);
      return html;
    } catch (err) {
      lastErr = err;
      if (err instanceof PreviewUnavailableError) throw err;
      if (err instanceof Error && err.message.includes('(not retried)')) throw err;
    }
  }
  throw lastErr;
}
