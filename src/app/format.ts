/** "1 word", "1,203 words". */
export const formatWords = (n: number): string => `${n.toLocaleString('en-US')} ${n === 1 ? 'word' : 'words'}`;
