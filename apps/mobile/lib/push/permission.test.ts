import { describe, expect, it } from "vitest";
import type { KeyValueStore } from "../profile/service";
import {
  askPermission,
  createPermissionWatch,
  type PermissionApi,
  type PermissionState,
} from "./permission";

function memoryStore(): KeyValueStore {
  const values = new Map<string, string>();
  return {
    get: async (key) => values.get(key) ?? null,
    set: async (key, value) => void values.set(key, value),
    remove: async (key) => void values.delete(key),
  };
}

function phone(initial: PermissionState, answer: PermissionState = initial) {
  let state = initial;
  let requests = 0;
  const api: PermissionApi = {
    get: async () => state,
    request: async () => {
      requests += 1;
      state = answer;
      return state;
    },
  };
  return {
    api,
    set: (next: PermissionState) => void (state = next),
    requests: () => requests,
  };
}

const granted = { granted: true, canAskAgain: true };
const notYet = { granted: false, canAskAgain: true };
const refused = { granted: false, canAskAgain: false };

describe("askPermission", () => {
  it("does not ask when the permission is already there", async () => {
    const p = phone(granted);
    expect(await askPermission(p.api)).toBe(true);
    expect(p.requests()).toBe(0);
  });

  it("asks and answers what the user chose", async () => {
    const yes = phone(notYet, granted);
    expect(await askPermission(yes.api)).toBe(true);
    expect(yes.requests()).toBe(1);
    const no = phone(notYet, refused);
    expect(await askPermission(no.api)).toBe(false);
  });

  it("asks even when canAskAgain says no (Android may report that before the first answer)", async () => {
    const p = phone(refused, granted);
    expect(await askPermission(p.api)).toBe(true);
    expect(p.requests()).toBe(1);
  });

  it("is false when the phone has no notifications at all", async () => {
    const broken: PermissionApi = {
      get: async () => {
        throw new Error("unavailable");
      },
      request: async () => granted,
    };
    expect(await askPermission(broken)).toBe(false);
  });
});

describe("permission watch", () => {
  it("reports a permission given in the phone's settings once, then stays quiet", async () => {
    const p = phone(notYet);
    const watch = createPermissionWatch(memoryStore(), p.api);
    expect(await watch.check()).toEqual({ granted: false, becameGranted: false });
    p.set(granted);
    expect(await watch.check()).toEqual({ granted: true, becameGranted: true });
    expect(await watch.check()).toEqual({ granted: true, becameGranted: false });
  });

  it("counts a first check with the permission as new (an update, a reinstall)", async () => {
    const watch = createPermissionWatch(memoryStore(), phone(granted).api);
    expect((await watch.check()).becameGranted).toBe(true);
  });

  it("reports it again after it was taken away and given back", async () => {
    const p = phone(granted);
    const watch = createPermissionWatch(memoryStore(), p.api);
    await watch.check();
    p.set(refused);
    expect(await watch.check()).toEqual({ granted: false, becameGranted: false });
    p.set(granted);
    expect((await watch.check()).becameGranted).toBe(true);
  });

  it("stays quiet after the app asked and registered itself", async () => {
    const watch = createPermissionWatch(memoryStore(), phone(granted).api);
    await watch.remember(true);
    expect((await watch.check()).becameGranted).toBe(false);
  });

  it("knows whether this phone was ever asked (users signed in before the app asked)", async () => {
    const store = memoryStore();
    const watch = createPermissionWatch(store, phone(notYet).api);
    expect(await watch.wasAsked()).toBe(false);
    await watch.check();
    expect(await watch.wasAsked()).toBe(false);
    await watch.remember(false);
    expect(await watch.wasAsked()).toBe(true);
    expect(await createPermissionWatch(store, phone(notYet).api).wasAsked()).toBe(true);
  });

  it("survives a restart (the state is in the store)", async () => {
    const store = memoryStore();
    const p = phone(notYet);
    await createPermissionWatch(store, p.api).check();
    p.set(granted);
    expect((await createPermissionWatch(store, p.api).check()).becameGranted).toBe(true);
  });
});
