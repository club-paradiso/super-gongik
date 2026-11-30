import { describe, expect, it } from "vitest";

import {
  STORAGE_KEYS,
  createMemoryStorage,
  createServiceEvent,
  createUserDataRepository,
  createUserDataStore,
  type KeyValueStorage,
  type UserData,
  type UserDataStore,
} from "../src/index";
import { fullDocument } from "./fixtures";
import { records } from "./sync-helpers";
import { partial, sequentialIds } from "./helpers";

/**
 * OPERATION LIBERATION 02-B · SG-DATA-05. After a restore, one action must
 * bring back what was there before, and a restore must not start unless the
 * safety copy is verifiably written.
 */

const NOW = "2026-11-30T06:00:00.000Z";

function openStore(storage: KeyValueStorage, prefix = "s") {
  const createId = sequentialIds(prefix);
  return createUserDataStore({
    repository: createUserDataRepository(storage, { now: () => NOW, createId }),
    now: () => new Date(NOW),
    createId,
  });
}

function ready(store: UserDataStore) {
  const snapshot = store.getSnapshot();
  if (snapshot.phase !== "READY") throw new Error("not ready");
  return snapshot;
}

/** Record content without per-version write metadata. */
function withoutStamps(data: UserData) {
  const strip = (items: Array<Record<string, unknown>>) =>
    items.map((item) => {
      const rest = { ...item };
      for (const key of ["revision", "updatedAt", "deviceId", "supersedes"]) {
        delete rest[key];
      }
      return rest;
    });
  const all = records(data) as Record<string, Array<Record<string, unknown>>>;
  return {
    events: strip(all.events!),
    leaveAdjustments: strip(all.leaveAdjustments!),
    attendanceMonths: strip(all.attendanceMonths!),
    leaveSnapshots: all.leaveSnapshots,
    imports: all.imports,
    compensationSnapshots: all.compensationSnapshots,
  };
}

function emptied(data: UserData): UserData {
  return {
    ...data,
    events: [],
    leaveAdjustments: [],
    leaveSnapshots: [],
    imports: [],
    attendanceMonths: [],
    compensationSnapshots: [],
  };
}

async function withData(storage: KeyValueStorage = createMemoryStorage()) {
  const store = openStore(storage);
  await store.load();
  const seeded = await store.restore(fullDocument(), {
    mode: "REPLACE",
    expectedDocumentRevision: 0,
  });
  if (!seeded.ok) throw new Error(seeded.message);
  return store;
}

describe("undo the last restore (SG-DATA-05)", () => {
  it("brings back the exact records from before an accidental REPLACE, in one action", async () => {
    const storage = createMemoryStorage();
    const store = await withData(storage);
    const before = ready(store).data;

    const replaced = await store.restore(emptied(before), {
      mode: "REPLACE",
      expectedDocumentRevision: before.documentRevision,
      confirmDestructive: true,
    });
    expect(replaced.ok).toBe(true);
    expect(ready(store).data.events).toHaveLength(0);

    const point = await store.lastRestorePoint();
    expect(point).not.toBeNull();
    expect(point!.summary.events).toBe(
      before.events.filter((event) => event.deletedAt === null).length,
    );

    const undone = await store.undoLastRestore(
      ready(store).data.documentRevision,
    );
    expect(undone.ok).toBe(true);
    // Same records; undo is a REPLACE over existing data, so the records are
    // re-stamped by a new writer (SG-SYNC-02) but their content is identical.
    expect(withoutStamps(ready(store).data)).toEqual(withoutStamps(before));
    expect(ready(store).data.profile).toEqual(before.profile);
  });

  it("can be undone again (undo of the undo returns the restored state)", async () => {
    const store = await withData();
    const before = ready(store).data;
    await store.restore(emptied(before), {
      mode: "REPLACE",
      expectedDocumentRevision: before.documentRevision,
      confirmDestructive: true,
    });
    await store.undoLastRestore(ready(store).data.documentRevision);
    expect(ready(store).data.events).toHaveLength(before.events.length);
    const redo = await store.undoLastRestore(
      ready(store).data.documentRevision,
    );
    expect(redo.ok).toBe(true);
    expect(ready(store).data.events).toHaveLength(0);
  });

  it("a MERGE restore can be undone too", async () => {
    const store = await withData();
    const before = ready(store).data;
    const added = createServiceEvent(
      before,
      partial("OUTING", "2026-08-03", 30),
      {
        now: NOW,
        deviceId: "other",
        createId: sequentialIds("bk"),
      },
    );
    if (!added.ok) throw new Error("fixture");
    const merged = await store.restore(added.data, {
      mode: "MERGE",
      expectedDocumentRevision: before.documentRevision,
    });
    expect(merged.ok).toBe(true);
    expect(ready(store).data.events).toHaveLength(before.events.length + 1);
    const undone = await store.undoLastRestore(
      ready(store).data.documentRevision,
    );
    expect(undone.ok).toBe(true);
    expect(withoutStamps(ready(store).data)).toEqual(withoutStamps(before));
  });

  it("keeps the older restore point when a second restore follows", async () => {
    const storage = createMemoryStorage();
    const store = await withData(storage);
    const original = storage.dump()[STORAGE_KEYS.current];
    const first = ready(store).data;
    await store.restore(emptied(first), {
      mode: "REPLACE",
      expectedDocumentRevision: first.documentRevision,
      confirmDestructive: true,
    });
    const second = ready(store).data;
    await store.restore(fullDocument(), {
      mode: "REPLACE",
      expectedDocumentRevision: second.documentRevision,
      confirmDestructive: true,
    });
    expect(storage.dump()[STORAGE_KEYS.preRestoreOlder]).toBe(original);
  });

  it("refuses to undo when the data changed since the restore point was shown", async () => {
    const store = await withData();
    const before = ready(store).data;
    await store.restore(emptied(before), {
      mode: "REPLACE",
      expectedDocumentRevision: before.documentRevision,
      confirmDestructive: true,
    });
    const shownAt = ready(store).data.documentRevision;
    await store.run((data, ctx) =>
      createServiceEvent(data, partial("OUTING", "2026-08-04", 30), ctx),
    );
    const undone = await store.undoLastRestore(shownAt);
    expect(undone).toMatchObject({ ok: false, code: "STALE_PREVIEW" });
    expect(ready(store).data.events).toHaveLength(1);
  });

  it("says so when there is nothing to undo, and writes nothing", async () => {
    const storage = createMemoryStorage();
    const store = openStore(storage);
    await store.load();
    const before = storage.dump();
    expect(await store.lastRestorePoint()).toBeNull();
    const undone = await store.undoLastRestore(0);
    expect(undone).toMatchObject({ ok: false, code: "NO_RESTORE_POINT" });
    expect(storage.dump()).toEqual(before);
  });

  it("refuses an unreadable restore point instead of restoring part of it", async () => {
    const storage = createMemoryStorage();
    const store = await withData(storage);
    await storage.setItem(STORAGE_KEYS.preRestore, "{broken");
    expect(await store.lastRestorePoint()).toBeNull();
    const before = storage.dump();
    const undone = await store.undoLastRestore(
      ready(store).data.documentRevision,
    );
    expect(undone).toMatchObject({ ok: false, code: "NO_RESTORE_POINT" });
    expect(storage.dump()).toEqual(before);
  });

  it("a full wipe removes both restore points", async () => {
    const storage = createMemoryStorage();
    const store = await withData(storage);
    const data = ready(store).data;
    await store.restore(emptied(data), {
      mode: "REPLACE",
      expectedDocumentRevision: data.documentRevision,
      confirmDestructive: true,
    });
    await store.restore(fullDocument(), {
      mode: "REPLACE",
      expectedDocumentRevision: ready(store).data.documentRevision,
      confirmDestructive: true,
    });
    expect((await store.wipeAll()).ok).toBe(true);
    expect(storage.dump()[STORAGE_KEYS.preRestore]).toBeUndefined();
    expect(storage.dump()[STORAGE_KEYS.preRestoreOlder]).toBeUndefined();
  });
});

describe("the safety copy is verified before a restore starts", () => {
  it("does not restore when the safety copy reads back different (a silently failing write)", async () => {
    const inner = createMemoryStorage();
    let lying = false;
    const storage: KeyValueStorage & { dump(): Record<string, string> } = {
      ...inner,
      async setItem(key, value) {
        if (lying && key === STORAGE_KEYS.preRestore) {
          return inner.setItem(key, value.slice(0, 10));
        }
        return inner.setItem(key, value);
      },
      dump: () => inner.dump(),
    };
    const store = await withData(storage);
    const before = storage.dump()[STORAGE_KEYS.current];
    lying = true;
    const result = await store.restore(emptied(ready(store).data), {
      mode: "REPLACE",
      expectedDocumentRevision: ready(store).data.documentRevision,
      confirmDestructive: true,
    });
    expect(result).toMatchObject({ ok: false, code: "PRESERVE_FAILED" });
    expect(storage.dump()[STORAGE_KEYS.current]).toBe(before);
  });
});
