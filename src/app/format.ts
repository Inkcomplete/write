/** "1 word", "1,203 words". */
export const formatWords = (n: number): string => `${n.toLocaleString('en-US')} ${n === 1 ? 'word' : 'words'}`;

/** “1 scene”, “2 scenes”: the one place a count gets its plural. */
export const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
