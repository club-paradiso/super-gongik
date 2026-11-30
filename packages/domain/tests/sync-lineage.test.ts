import { describe, expect, it } from "vitest";

import {
  STORAGE_KEYS,
  createMemoryStorage,
  createMemorySyncServer,
  createServiceEvent,
  descendsFrom,
  forkLineage,
  updateServiceEvent,
  type ServiceEvent,
  type UserData,
} from "../src";
import { allDay, userDataWithProfile } from "./helpers";
import { installation } from "./sync-helpers";

/**
 * OPERATION LIBERATION 02-B · SG-SYNC-01 / SG-SYNC-02. A `deviceId` is a
 * proof of linear history only while exactly one writer uses it. A cloned
 * installation or a REPLACE restore breaks that; both must end in an
 * explicit conflict, never in one edit silently replacing another.
 */

const USER = "user-a";
const add = (data: UserData, ctx: Parameters<typeof createServiceEvent>[2]) =>
  createServiceEvent(
    data,
    { ...allDay("ANNUAL_LEAVE", "2026-09-10"), note: "v1" },
    ctx,
  );
const edit =
  (id: string, note: string) =>
  (data: UserData, ctx: Parameters<typeof updateServiceEvent>[3]) =>
    updateServiceEvent(
      data,
      id,
      { ...allDay("ANNUAL_LEAVE", "2026-09-10"), note },
      ctx,
    );
const eventOf = (data: UserData, id: string) =>
  data.events.find((event) => event.id === id) as ServiceEvent;
const cloudNote = (
  server: ReturnType<typeof createMemorySyncServer>,
  id: string,
) =>
  (
    server.rows(USER).find((row) => row.recordId === id)!.payload as {
      note: string | null;
    }
  ).note;

/** Copy every key except the host's installation marker (Keychain). */
async function cloneStorage(from: ReturnType<typeof createMemoryStorage>) {
  const to = createMemoryStorage();
  for (const key of await from.keys!()) {
    await to.setItem(key, (await from.getItem(key))!);
  }
  return to;
}

describe("cloned installation (SG-SYNC-01)", () => {
  it("a copied store on a new installation forks its lineage, so concurrent edits conflict instead of being lost", async () => {
    const server = createMemorySyncServer();
    const oldStorage = createMemoryStorage();
    const oldPhone = await installation(server, "phone-a", {
      seed: userDataWithProfile(),
      storage: oldStorage,
      installationId: "install-old",
    }).load();
    const id = (await oldPhone.act(add)).id;
    await oldPhone.enable(USER);

    // Device migration: every stored byte is copied, the device-bound
    // installation marker is not.
    const newPhone = await installation(server, "phone-a-new", {
      storage: await cloneStorage(oldStorage),
      installationId: "install-new",
    }).load();
    expect(newPhone.data().deviceId).not.toBe(oldPhone.data().deviceId);

    const newEngine = newPhone.signIn(USER);
    await newEngine.init();
    await newPhone.act(edit(id, "NEW-PHONE-EDIT"));
    await newEngine.sync();
    await oldPhone.act(edit(id, "old-a"));
    await oldPhone.act(edit(id, "old-b"));
    const oldStatus = await oldPhone.engine.sync();
    const newStatus = await newEngine.sync();

    // Neither edit may silently win: the conflict is surfaced, and the
    // new phone's edit is still on the new phone.
    expect(oldStatus.conflicts.length + newStatus.conflicts.length).toBe(1);
    expect(eventOf(newPhone.data(), id).note).toBe("NEW-PHONE-EDIT");
    expect(eventOf(oldPhone.data(), id).note).toBe("old-b");
    expect(cloudNote(server, id)).toBe("NEW-PHONE-EDIT");
  });

  it("the same installation reopening keeps its lineage (control)", async () => {
    const server = createMemorySyncServer();
    const storage = createMemoryStorage();
    const first = await installation(server, "phone-a", {
      seed: userDataWithProfile(),
      storage,
      installationId: "install-1",
    }).load();
    await first.act(add);
    const deviceId = first.data().deviceId;
    const again = await installation(server, "phone-a-again", {
      storage,
      installationId: "install-1",
    }).load();
    expect(again.data().deviceId).toBe(deviceId);
  });

  it("an existing document without a binding is bound, not forked (upgrade path)", async () => {
    const server = createMemorySyncServer();
    const storage = createMemoryStorage();
    const legacy = await installation(server, "phone-a", {
      seed: userDataWithProfile(),
      storage,
    }).load();
    const id = (await legacy.act(add)).id;
    const deviceId = legacy.data().deviceId;
    const upgraded = await installation(server, "phone-a-upgraded", {
      storage,
      installationId: "install-1",
    }).load();
    expect(upgraded.data().deviceId).toBe(deviceId);
    await upgraded.act(edit(id, "after upgrade"));
    const stored = JSON.parse(storage.dump()[STORAGE_KEYS.current]!) as {
      installationId?: string;
    };
    expect(stored.installationId).toBe("install-1");
  });
});

describe("REPLACE restore of an own older backup (SG-SYNC-02)", () => {
  it("an edit made after the restore is not silently undone by the next sync", async () => {
    const server = createMemorySyncServer();
    const a = await installation(server, "phone-a", {
      seed: userDataWithProfile(),
    }).load();
    const id = (await a.act(add)).id;
    await a.enable(USER);
    const backup = a.data();
    await a.act(edit(id, "v2"));
    await a.act(edit(id, "v3"));
    await a.engine.sync();

    const restored = await a.store.restore(backup, {
      mode: "REPLACE",
      expectedDocumentRevision: a.data().documentRevision,
      confirmDestructive: true,
    });
    expect(restored.ok).toBe(true);
    await a.act(edit(id, "IMPORTANT-after-restore"));
    await a.engine.requestFullResync();
    const status = await a.engine.sync();

    expect(status.conflicts).toHaveLength(1);
    expect(eventOf(a.data(), id).note).toBe("IMPORTANT-after-restore");
    expect(cloudNote(server, id)).toBe("v3");
  });

  it("a restored record that the cloud changed since the backup is a conflict, not a silent revert", async () => {
    const server = createMemorySyncServer();
    const a = await installation(server, "phone-a", {
      seed: userDataWithProfile(),
    }).load();
    const id = (await a.act(add)).id;
    await a.enable(USER);
    const backup = a.data();
    await a.act(edit(id, "v2"));
    await a.engine.sync();

    await a.store.restore(backup, {
      mode: "REPLACE",
      expectedDocumentRevision: a.data().documentRevision,
      confirmDestructive: true,
    });
    await a.engine.requestFullResync();
    const status = await a.engine.sync();
    expect(status.conflicts).toHaveLength(1);
    expect(eventOf(a.data(), id).note).toBe("v1");
  });

  it("records the cloud never changed since the backup sync quietly (control)", async () => {
    const server = createMemorySyncServer();
    const a = await installation(server, "phone-a", {
      seed: userDataWithProfile(),
    }).load();
    await a.act(add);
    await a.enable(USER);
    const backup = a.data();
    await a.store.restore(backup, {
      mode: "REPLACE",
      expectedDocumentRevision: a.data().documentRevision,
      confirmDestructive: true,
    });
    await a.engine.requestFullResync();
    const status = await a.engine.sync();
    expect(status.conflicts).toHaveLength(0);
  });

  it("restoring into an empty installation adopts the backup as is (control)", async () => {
    const server = createMemorySyncServer();
    const source = await installation(server, "phone-a", {
      seed: userDataWithProfile(),
    }).load();
    await source.act(add);
    const backup = source.data();
    const fresh = await installation(server, "phone-b").load();
    const restored = await fresh.store.restore(backup, {
      mode: "REPLACE",
      expectedDocumentRevision: fresh.data().documentRevision,
    });
    expect(restored.ok).toBe(true);
    expect(fresh.data().events).toEqual(backup.events);
  });
});

describe("forkLineage", () => {
  it("re-stamps every versioned record as a new writer's version that descends from the old one", () => {
    const data = userDataWithProfile();
    const created = createServiceEvent(
      data,
      allDay("ANNUAL_LEAVE", "2026-09-10"),
      {
        now: "2026-09-24T00:00:00.000Z",
        deviceId: "phone-a",
        createId: () => "e1",
      },
    );
    if (!created.ok) throw new Error("fixture");
    const forked = forkLineage(created.data, {
      now: "2026-09-25T00:00:00.000Z",
      deviceId: "fork-1",
    });
    const before = created.data.events[0]!;
    const after = forked.events[0]!;
    expect(forked.deviceId).toBe("fork-1");
    expect(after.deviceId).toBe("fork-1");
    expect(descendsFrom(after, before)).toBe(true);
    expect(descendsFrom(before, after)).toBe(false);
    expect({
      ...after,
      revision: 0,
      updatedAt: "",
      deviceId: "",
      supersedes: undefined,
    }).toEqual({
      ...before,
      revision: 0,
      updatedAt: "",
      deviceId: "",
      supersedes: undefined,
    });
  });
});
