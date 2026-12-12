const REVOKE_DELAY_MS = 10_000;

/**
 * Trigger a browser download manually using an object URL and hidden anchor.
 * Returns void so FileCard does not rely on its auto-save path.
 */
export function saveBlobAs(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
}
