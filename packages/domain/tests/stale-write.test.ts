import { describe, expect, it } from "vitest";

import {
  STORAGE_KEYS,
  createMemoryStorage,
  createUserDataRepository,
  createUserDataStore,
  deleteLeaveAdjustment,
  deleteServiceEvent,
  editProfile,
  isLive,
  restoreServiceEvent,
  saveAttendanceMonth,
  updateServiceEvent,
  versionOf,
  type ServiceEvent,
  type UserData,
} from "../src/index";
import { fullDocument } from "./fixtures";

/**
 * OPERATION LIBERATION 02-B · SG-DATA-04. An editor opened on an older
 * version of a record must not silently overwrite a newer one, whether the
 * newer one came from another tab, another device via sync, or a restore.
 */

let tick = 0;
const context = {
  now: () => new Date(Date.UTC(2026, 10, 30, 0, 0, tick++)).toISOString(),
  createId: () => `id-${tick++}`,
};

function twoTabs(doc: UserData = fullDocument()) {
  const shared = createMemoryStorage({
    [STORAGE_KEYS.current]: JSON.stringify(doc),
  });
  const make = () =>
    createUserDataStore({
      repository: createUserDataRepository(shared, context),
      createId: context.createId,
    });
  return { shared, a: make(), b: make() };
}

function draftOf(event: ServiceEvent, note: string) {
  return {
    eventType: event.eventType,
    startDate: event.startDate,
    endDate: event.endDate,
    timing: event.timing,
    title: event.title,
    note,
    ...(event.sickLeaveCategory
      ? { sickLeaveCategory: event.sickLeaveCategory }
      : {}),
  };
}

function snapshotData(store: ReturnType<typeof twoTabs>["a"]): UserData {
  const snapshot = store.getSnapshot();
  if (snapshot.phase !== "READY") throw new Error("not ready");
  return snapshot.data;
}

function storedEvent(
  shared: ReturnType<typeof twoTabs>["shared"],
  id: string,
): ServiceEvent {
  const doc = JSON.parse(shared.dump()[STORAGE_KEYS.current]!) as UserData;
  return doc.events.find((event) => event.id === id)!;
}

function manualEvent(data: UserData): ServiceEvent {
  return data.events.find(
    (event) => isLive(event) && event.source.kind === "MANUAL",
  )!;
}

describe("stale editor across tabs (the audited scenario)", () => {
  it("refuses A's save of a form opened before B's edit, and keeps B's edit", async () => {
    const { shared, a, b } = twoTabs();
    await a.load();
    await b.load();
    const event = manualEvent(snapshotData(a));
    const openedAt = versionOf(event); // tab A opens the editor

    const rb = await b.run((data, ctx) =>
      updateServiceEvent(
        data,
        event.id,
        draftOf(event, "B's important correction"),
        ctx,
        versionOf(event),
      ),
    );
    expect(rb.ok).toBe(true);

    const ra = await a.run((data, ctx) =>
      updateServiceEvent(
        data,
        event.id,
        draftOf(event, "A's note (form opened before B edited)"),
        ctx,
        openedAt,
      ),
    );
    expect(ra.ok).toBe(false);
    if (ra.ok) return;
    expect(ra.errors[0]?.code).toBe("STALE_RECORD");
    expect(ra.errors[0]?.message).toContain("덮어쓰지 않았어요");
    expect(storedEvent(shared, event.id).note).toBe("B's important correction");
  });

  it("a save from a fresh form (current version) still succeeds", async () => {
    const { shared, a } = twoTabs();
    await a.load();
    const event = manualEvent(snapshotData(a));
    const result = await a.run((data, ctx) =>
      updateServiceEvent(
        data,
        event.id,
        draftOf(event, "fresh"),
        ctx,
        versionOf(event),
      ),
    );
    expect(result.ok).toBe(true);
    expect(storedEvent(shared, event.id).note).toBe("fresh");
    expect(storedEvent(shared, event.id).revision).toBe(event.revision + 1);
  });

  it("two editors in a row on the same tab: the second must reopen", async () => {
    const { a } = twoTabs();
    await a.load();
    const event = manualEvent(snapshotData(a));
    const opened = versionOf(event);
    const first = await a.run((data, ctx) =>
      updateServiceEvent(data, event.id, draftOf(event, "one"), ctx, opened),
    );
    expect(first.ok).toBe(true);
    const second = await a.run((data, ctx) =>
      updateServiceEvent(data, event.id, draftOf(event, "two"), ctx, opened),
    );
    expect(second.ok).toBe(false);
  });
});

describe("other stale operations", () => {
  it("does not delete a record that changed after the user looked at it", async () => {
    const { shared, a, b } = twoTabs();
    await a.load();
    await b.load();
    const event = manualEvent(snapshotData(a));
    const seen = versionOf(event);
    await b.run((data, ctx) =>
      updateServiceEvent(
        data,
        event.id,
        draftOf(event, "edited"),
        ctx,
        versionOf(event),
      ),
    );
    const result = await a.run((data, ctx) =>
      deleteServiceEvent(data, event.id, ctx, seen),
    );
    expect(result.ok).toBe(false);
    expect(isLive(storedEvent(shared, event.id))).toBe(true);
  });

  it("does not let an open editor save over a record deleted elsewhere", async () => {
    const { shared, a, b } = twoTabs();
    await a.load();
    await b.load();
    const event = manualEvent(snapshotData(a));
    const opened = versionOf(event);
    await b.run((data, ctx) =>
      deleteServiceEvent(data, event.id, ctx, versionOf(event)),
    );
    const result = await a.run((data, ctx) =>
      updateServiceEvent(data, event.id, draftOf(event, "late"), ctx, opened),
    );
    expect(result.ok).toBe(false);
    expect(isLive(storedEvent(shared, event.id))).toBe(false);
  });

  it("does not restore over a record restored and edited elsewhere", async () => {
    const { a, b } = twoTabs();
    await a.load();
    await b.load();
    const event = manualEvent(snapshotData(a));
    await a.run((data, ctx) =>
      deleteServiceEvent(data, event.id, ctx, versionOf(event)),
    );
    await b.refresh();
    const deleted = snapshotData(b).events.find((e) => e.id === event.id)!;
    const seenInA = versionOf(deleted);
    await b.run((data, ctx) =>
      restoreServiceEvent(data, event.id, ctx, versionOf(deleted)),
    );
    const again = await a.run((data, ctx) =>
      restoreServiceEvent(data, event.id, ctx, seenInA),
    );
    expect(again.ok).toBe(false);
  });

  it("refuses a profile edit made on an older profile", async () => {
    const { a, b } = twoTabs();
    await a.load();
    await b.load();
    const profile = snapshotData(a).profile!;
    const seen = versionOf(profile);
    const input = { ...profile } as Parameters<typeof editProfile>[1];
    const first = await b.run((data, ctx) =>
      editProfile(
        data,
        { ...input, institutionName: "B 기관" } as typeof input,
        ctx,
        versionOf(profile),
      ),
    );
    expect(first.ok).toBe(true);
    const stale = await a.run((data, ctx) =>
      editProfile(
        data,
        { ...input, institutionName: "A 기관" } as typeof input,
        ctx,
        seen,
      ),
    );
    expect(stale.ok).toBe(false);
  });

  it("refuses an attendance confirmation saved over a newer one", async () => {
    const { a, b } = twoTabs();
    await a.load();
    await b.load();
    const month = {
      month: "2026-08",
      nonWorkingDates: [],
      dayOverrides: [],
      hadNonPayableAbsence: false,
    } as Parameters<typeof saveAttendanceMonth>[1];
    const created = await b.run((data, ctx) =>
      saveAttendanceMonth(data, month, ctx, null),
    );
    expect(created.ok).toBe(true);
    // Tab A's editor opened when the month had no confirmation yet.
    const stale = await a.run((data, ctx) =>
      saveAttendanceMonth(data, month, ctx, null),
    );
    expect(stale.ok).toBe(false);
  });

  it("refuses deleting a leave adjustment that changed since it was shown", () => {
    const data = fullDocument();
    const adjustment = data.leaveAdjustments.find(isLive)!;
    const result = deleteLeaveAdjustment(
      data,
      adjustment.id,
      { now: context.now(), deviceId: "d", createId: context.createId },
      { revision: adjustment.revision + 1, updatedAt: adjustment.updatedAt },
    );
    expect(result.ok).toBe(false);
  });
});

describe("undo after delete (calendar undo bar)", () => {
  it("restores with the version the delete returned", async () => {
    const { shared, a } = twoTabs();
    await a.load();
    const event = manualEvent(snapshotData(a));
    const deleted = await a.run((data, ctx) =>
      deleteServiceEvent(data, event.id, ctx, versionOf(event)),
    );
    expect(deleted.ok).toBe(true);
    if (!deleted.ok) return;
    const undone = await a.run((data, ctx) =>
      restoreServiceEvent(data, event.id, ctx, versionOf(deleted.value)),
    );
    expect(undone.ok).toBe(true);
    expect(isLive(storedEvent(shared, event.id))).toBe(true);
  });

  it("is refused with the pre-delete version (the bug the undo bar must avoid)", async () => {
    const { a } = twoTabs();
    await a.load();
    const event = manualEvent(snapshotData(a));
    await a.run((data, ctx) =>
      deleteServiceEvent(data, event.id, ctx, versionOf(event)),
    );
    const undone = await a.run((data, ctx) =>
      restoreServiceEvent(data, event.id, ctx, versionOf(event)),
    );
    expect(undone.ok).toBe(false);
  });
});

describe("controls: callers that do not pass a version keep working", () => {
  it("update, delete and restore without a version behave as before (native callers)", () => {
    const data = fullDocument();
    const ctx = {
      now: context.now(),
      deviceId: "d",
      createId: context.createId,
    };
    const event = manualEvent(data);
    const updated = updateServiceEvent(
      data,
      event.id,
      draftOf(event, "x"),
      ctx,
    );
    expect(updated.ok).toBe(true);
    if (!updated.ok) return;
    const deleted = deleteServiceEvent(updated.data, event.id, ctx);
    expect(deleted.ok).toBe(true);
    if (!deleted.ok) return;
    expect(restoreServiceEvent(deleted.data, event.id, ctx).ok).toBe(true);
  });
});

describe("a write refused before any save is still visible (failure transparency)", () => {
  it("sets lastError when storage cannot be read at write time", async () => {
    const base = createMemoryStorage({
      [STORAGE_KEYS.current]: JSON.stringify(fullDocument()),
    });
    let broken = false;
    const store = createUserDataStore({
      repository: createUserDataRepository(
        {
          ...base,
          async getItem(key) {
            if (broken) throw new Error("SecurityError");
            return base.getItem(key);
          },
        },
        context,
      ),
      createId: context.createId,
    });
    await store.load();
    broken = true;
    const result = await store.run((data) => ({
      ok: true,
      value: undefined,
      data: { ...data, events: [] },
    }));
    expect(result.ok).toBe(false);
    const snapshot = store.getSnapshot();
    if (snapshot.phase !== "READY") throw new Error("not ready");
    expect(snapshot.lastError).toContain("저장소를 읽지 못해");
  });
});
