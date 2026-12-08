// Similarity measures on normalized word arrays.

/** Longest run of consecutive equal words shared by a and b (section 5 gate). */
export function longestCommonRun(a: string[], b: string[]): number {
  let best = 0;
  const dp = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    let prevDiag = 0;
    for (let j = 1; j <= b.length; j++) {
      const temp = dp[j]!;
      dp[j] = a[i - 1] === b[j - 1] ? prevDiag + 1 : 0;
      if (dp[j]! > best) best = dp[j]!;
      prevDiag = temp;
    }
  }
  return best;
}

/** Word trigrams (or single words when the text has fewer than three). */
export function shingles(tokens: string[], n = 3): Set<string> {
  if (tokens.length < n) return new Set(tokens);
  const out = new Set<string>();
  for (let i = 0; i + n <= tokens.length; i++) out.add(tokens.slice(i, i + n).join(' '));
  return out;
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  let inter = 0;
  for (const x of small) if (large.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}
