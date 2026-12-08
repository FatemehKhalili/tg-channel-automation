// Converts Telegram's abbreviated counters ("12.5K", "1.2M", "980", Persian/Arabic digits) to integers.

const DIGIT_MAP: Record<string, string> = {
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '٫': '.', '٬': ',', '،': ',',
};

const SUFFIX: Record<string, number> = { K: 1_000, M: 1_000_000, B: 1_000_000_000 };

export function toAsciiDigits(s: string): string {
  return s.replace(/[۰-۹٠-٩٫٬،]/g, (ch) => DIGIT_MAP[ch] ?? ch);
}

/** Returns the integer value, or null if the text is not a counter. */
export function parseCount(raw: string | null | undefined): number | null {
  if (raw == null) return null;
  const s = toAsciiDigits(raw).trim().replace(/\s+/g, '').toUpperCase();
  const m = /^(\d+(?:[.,]\d+)?)([KMB])?$/.exec(s);
  if (!m) return null;
  const numPart = m[1]!;
  const suffix = m[2];
  if (!suffix) {
    // without a suffix a comma is a thousands separator: "1,234" -> 1234
    return Number.parseInt(numPart.replace(/[.,]/g, ''), 10);
  }
  return Math.round(Number.parseFloat(numPart.replace(',', '.')) * SUFFIX[suffix]!);
}
