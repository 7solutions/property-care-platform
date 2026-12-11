import { describe, expect, it } from "vitest";
import { chunkSize, createChunkedStorage, type SecureStoreLike } from "./secure-storage";

function memoryStore() {
  const values = new Map<string, string>();
  const store: SecureStoreLike = {
    getItemAsync: async (key) => {
      if (!/^[A-Za-z0-9._-]+$/.test(key)) throw new Error(`invalid key ${key}`);
      return values.get(key) ?? null;
    },
    setItemAsync: async (key, value) => {
      if (!/^[A-Za-z0-9._-]+$/.test(key)) throw new Error(`invalid key ${key}`);
      values.set(key, value);
    },
    deleteItemAsync: async (key) => {
      values.delete(key);
    },
  };
  return { store, values };
}

describe("chunked secure storage", () => {
  it("stores a long session in chunks and reads it back", async () => {
    const { store, values } = memoryStore();
    const storage = createChunkedStorage(store);
    const session = "x".repeat(chunkSize * 2 + 10);
    await storage.setItem("sb-abc-auth-token", session);
    expect([...values.values()].every((v) => v.length <= chunkSize)).toBe(true);
    expect(values.size).toBe(4); // count + 3 chunks
    expect(await storage.getItem("sb-abc-auth-token")).toBe(session);
  });

  it("removes chunks a shorter value no longer needs", async () => {
    const { store, values } = memoryStore();
    const storage = createChunkedStorage(store);
    await storage.setItem("k", "y".repeat(chunkSize * 3));
    await storage.setItem("k", "short");
    expect(await storage.getItem("k")).toBe("short");
    expect(values.size).toBe(2);
  });

  it("removes every chunk", async () => {
    const { store, values } = memoryStore();
    const storage = createChunkedStorage(store);
    await storage.setItem("k", "z".repeat(chunkSize + 1));
    await storage.removeItem("k");
    expect(values.size).toBe(0);
    expect(await storage.getItem("k")).toBeNull();
  });

  it("reads a value with a missing chunk as no value", async () => {
    const { store, values } = memoryStore();
    const storage = createChunkedStorage(store);
    await storage.setItem("k", "z".repeat(chunkSize + 1));
    values.delete("k.1");
    expect(await storage.getItem("k")).toBeNull();
  });

  it("replaces characters SecureStore does not allow in keys", async () => {
    const { store, values } = memoryStore();
    const storage = createChunkedStorage(store);
    await storage.setItem("sb:abc/auth token", "v");
    expect(await storage.getItem("sb:abc/auth token")).toBe("v");
    expect([...values.keys()].every((k) => /^[A-Za-z0-9._-]+$/.test(k))).toBe(true);
  });
});
