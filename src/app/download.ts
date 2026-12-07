/** Hands the bytes to the browser as a download. Nothing is sent anywhere. */
export function download(bytes: Uint8Array, name: string, type: string): void {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  // Some browsers start the download after click() returns; revoking now could cancel it.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
