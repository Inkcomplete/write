const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

export function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  let id = '';
  for (const b of bytes) id += ALPHABET[b % ALPHABET.length];
  return id;
}

/** Whether `s` has the shape of an id this app makes: twelve lower-case letters and digits. */
export const isAppId = (s: string): boolean => /^[a-z0-9]{12}$/.test(s);
