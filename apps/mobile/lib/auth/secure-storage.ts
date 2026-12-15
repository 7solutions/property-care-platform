/** The part of expo-secure-store this adapter uses (injected, so it can be tested in Node). */
export type SecureStoreLike = {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
};

/** The storage interface supabase-js expects for its session. */
export type AsyncStorageLike = {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
};

/**
 * Characters per stored item. SecureStore warns above about 2048 bytes on iOS, and a Supabase
 * session (access token, refresh token, user) is usually larger, so it is split.
 */
export const chunkSize = 1800;

const safeKey = (key: string) => key.replace(/[^A-Za-z0-9._-]/g, "_");

/**
 * The Supabase session in the device's keychain/keystore (expo-secure-store), split into
 * chunks: `<key>` holds the number of chunks, `<key>.0`, `<key>.1`, … the parts. The session
 * is the only thing stored this way; work data goes to SQLite (lib/visit/sql.ts).
 */
export function createChunkedStorage(store: SecureStoreLike): AsyncStorageLike {
  async function count(key: string): Promise<number> {
    const raw = await store.getItemAsync(key);
    const n = raw === null ? 0 : Number.parseInt(raw, 10);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  async function removeChunks(key: string, from: number, to: number) {
    for (let i = from; i < to; i++) await store.deleteItemAsync(`${key}.${i}`);
  }

  return {
    async getItem(rawKey) {
      const key = safeKey(rawKey);
      const n = await count(key);
      if (n === 0) return null;
      const parts: string[] = [];
      for (let i = 0; i < n; i++) {
        const part = await store.getItemAsync(`${key}.${i}`);
        if (part === null) return null;
        parts.push(part);
      }
      return parts.join("");
    },
    async setItem(rawKey, value) {
      const key = safeKey(rawKey);
      const previous = await count(key);
      const parts: string[] = [];
      for (let i = 0; i < value.length; i += chunkSize) parts.push(value.slice(i, i + chunkSize));
      if (parts.length === 0) parts.push("");
      for (let i = 0; i < parts.length; i++) await store.setItemAsync(`${key}.${i}`, parts[i]!);
      await store.setItemAsync(key, String(parts.length));
      await removeChunks(key, parts.length, previous);
    },
    async removeItem(rawKey) {
      const key = safeKey(rawKey);
      const n = await count(key);
      await store.deleteItemAsync(key);
      await removeChunks(key, 0, n);
    },
  };
}
