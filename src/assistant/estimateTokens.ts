// A rough token count for size checks made before anything is sent.

/** Rough token count: a quarter per ASCII character, one per other character. */
export function estimateTokens(parts: string[]): number {
  let n = 0;
  for (const part of parts) {
    const ascii = part.replace(/[^\x00-\x7f]/g, '').length;
    n += ascii / 4 + (part.length - ascii);
  }
  return n;
}
