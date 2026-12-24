/** Small settings that outlive a visit. Storage can be blocked or full, and losing one is not worth an error. */
export function recall(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function remember(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch { /* the default will do next time */ }
}
