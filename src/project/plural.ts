// A count with its noun, for every layer (src/app/format.ts re-exports it for the screens).

/** “1 scene”, “2 scenes”: the one place a count gets its plural. */
export const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
