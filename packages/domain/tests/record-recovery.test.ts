import { describe, expect, it } from "vitest";

import {
  CURRENT_SCHEMA_VERSION,
  STORAGE_KEYS,
  createMemoryStorage,
  createUserDataRepository,
  createUserDataStore,
  parseBackup,
  salvageUserData,
  type KeyValueStorage,
  type UserData,
} from "../src/index";
import { fullDocument } from "./fixtures";

/**
 * OPERATION LIBERATION 02-B · SG-DATA-02 / SG-DATA-06 / SG-DATA-07.
 * One malformed record must not take every other record with it, the
 * original bytes must stay recoverable, and nothing may pretend to be a
 * first launch.
 */

let tick = 0;
const context = {
  now: () => new Date(Date.UTC(2026, 10, 30, 0, 0, tick++)).toISOString(),
  createId: () => `id-${tick++}`,
};

function quarantineKeys(storage: { dump(): Record<string, string> }) {
  return Object.keys(storage.dump())
    .filter((key) => key.startsWith(STORAGE_KEYS.quarantinePrefix))
    .sort();
}

function withBadEvent(index = 0): { doc: UserData; raw: string; id: string } {
  const doc = fullDocument();
  const id = doc.events[index]!.id;
  const broken = structuredClone(doc) as unknown as {
    events: Array<Record<string, unknown>>;
  };
  broken.events[index] = { ...broken.events[index], startDate: "2026-13-40" };
  return { doc, raw: JSON.stringify(broken), id };
}

describe("salvageUserData", () => {
  it("keeps every valid record and reports exactly the one it dropped", () => {
    const { doc, raw, id } = withBadEvent(0);
    const result = salvageUserData(JSON.parse(raw));
    expect(result.kind).toBe("SALVAGED");
    if (result.kind !== "SALVAGED") return;
    expect(result.data.profile).toEqual(doc.profile);
    expect(result.data.events.map((event) => event.id)).toEqual(
      doc.events.slice(1).map((event) => event.id),
    );
    expect(result.data.leaveAdjustments).toEqual(doc.leaveAdjustments);
    expect(result.data.imports).toEqual(doc.imports);
    expect(result.dropped).toHaveLength(1);
    expect(result.dropped[0]).toMatchObject({
      collection: "events",
      index: 0,
      id,
    });
    expect(result.dropped[0]!.reason).toContain("startDate");
  });

  it("drops records from several collections independently", () => {
    const doc = fullDocument();
    const broken = structuredClone(doc) as unknown as Record<
      string,
      Array<Record<string, unknown>>
    >;
    broken.events![1] = { ...broken.events![1], timing: { kind: "NEW_KIND" } };
    broken.events![2] = "not a record" as unknown as Record<string, unknown>;
    expect(doc.leaveAdjustments.length).toBeGreaterThan(0);
    broken.leaveAdjustments![0] = {
      ...broken.leaveAdjustments![0],
      amountMinutes: "many",
    };
    const result = salvageUserData(broken);
    expect(result.kind).toBe("SALVAGED");
    if (result.kind !== "SALVAGED") return;
    expect(
      result.dropped.map((drop) => `${drop.collection}#${drop.index}`),
    ).toEqual(["events#1", "events#2", "leaveAdjustments#0"]);
    expect(result.data.events).toHaveLength(doc.events.length - 2);
    expect(result.data.leaveAdjustments).toHaveLength(
      doc.leaveAdjustments.length - 1,
    );
    expect(result.dropped[1]!.id).toBeNull();
  });

  it("keeps the first of two records with the same id and reports the second", () => {
    const doc = fullDocument();
    const twin = { ...doc.events[0]!, note: "twin" };
    const result = salvageUserData({ ...doc, events: [...doc.events, twin] });
    expect(result.kind).toBe("SALVAGED");
    if (result.kind !== "SALVAGED") return;
    expect(result.data.events).toEqual(doc.events);
    expect(result.dropped).toEqual([
      expect.objectContaining({
        collection: "events",
        index: doc.events.length,
        id: twin.id,
      }),
    ]);
  });

  it("drops a record that belongs to another service profile", () => {
    const doc = fullDocument();
    const foreign = { ...doc.events[0]!, id: "foreign", serviceProfileId: "x" };
    const result = salvageUserData({
      ...doc,
      events: [...doc.events, foreign],
    });
    expect(result.kind).toBe("SALVAGED");
    if (result.kind !== "SALVAGED") return;
    expect(result.data.events).toEqual(doc.events);
    expect(result.dropped[0]).toMatchObject({ id: "foreign" });
  });

  it("refuses to guess when the profile itself is unreadable", () => {
    const doc = fullDocument();
    const result = salvageUserData({
      ...doc,
      profile: { ...doc.profile, callUpDate: "soon" },
    });
    expect(result.kind).toBe("INVALID");
  });

  it("refuses documents from a newer schema and non-documents", () => {
    expect(
      salvageUserData({
        ...fullDocument(),
        schemaVersion: CURRENT_SCHEMA_VERSION + 1,
      }).kind,
    ).toBe("NEWER_VERSION");
    expect(salvageUserData([]).kind).toBe("INVALID");
    expect(salvageUserData({ ...fullDocument(), events: "x" }).kind).toBe(
      "INVALID",
    );
  });

  it("salvages a migrated (v2) document too", () => {
    const doc = fullDocument() as unknown as Record<string, unknown>;
    const v2: Record<string, unknown> = { ...doc, schemaVersion: 2 };
    delete v2.attendanceMonths;
    delete v2.compensationSnapshots;
    const events = structuredClone(v2.events) as Array<Record<string, unknown>>;
    events[0] = { ...events[0], startDate: "nope" };
    const result = salvageUserData({ ...v2, events });
    expect(result.kind).toBe("SALVAGED");
    if (result.kind !== "SALVAGED") return;
    expect(result.migratedFrom).toBe(2);
    expect(result.dropped).toHaveLength(1);
  });

  it("keeps the installation binding of a salvaged document (#112 lineage)", () => {
    const { raw } = withBadEvent(0);
    const bound = { ...JSON.parse(raw), installationId: "phone-a-install" };
    const result = salvageUserData(bound);
    expect(result.kind).toBe("SALVAGED");
    if (result.kind !== "SALVAGED") return;
    expect(result.data.installationId).toBe("phone-a-install");
    expect(result.dropped).toHaveLength(1);
  });
});

describe("repository load with one malformed record", () => {
  it("loads the profile and the 5 valid events, keeps the original, and says so", async () => {
    const { raw, id } = withBadEvent(0);
    const storage = createMemoryStorage({ [STORAGE_KEYS.current]: raw });
    const outcome = await createUserDataRepository(storage, context).load();

    expect(outcome.kind).toBe("PARTIAL");
    if (outcome.kind !== "PARTIAL") return;
    expect(outcome.data.profile).not.toBeNull();
    expect(outcome.data.events).toHaveLength(5);
    expect(outcome.dropped).toEqual([
      expect.objectContaining({ collection: "events", index: 0, id }),
    ]);
    expect(outcome.quarantineInPlace).toBe(false);
    expect(storage.dump()[outcome.quarantineKey]).toBe(raw);
  });

  it("is shown as a recovered dataset, not as a first launch", async () => {
    const { raw } = withBadEvent(0);
    const storage = createMemoryStorage({ [STORAGE_KEYS.current]: raw });
    const store = createUserDataStore({
      repository: createUserDataRepository(storage, context),
      createId: context.createId,
    });
    await store.load();
    const snapshot = store.getSnapshot();
    expect(snapshot.phase).toBe("READY");
    if (snapshot.phase !== "READY") return;
    expect(snapshot.data.profile).not.toBeNull();
    expect(snapshot.data.events).toHaveLength(5);
    expect(snapshot.notice?.kind).toBe("PARTIAL");
    expect(snapshot.readOnly).toBe(false);
  });

  it("prefers the salvaged newest document over an older previous generation", async () => {
    const { raw } = withBadEvent(0);
    const previous = fullDocument();
    const older = JSON.stringify({
      ...previous,
      documentRevision: previous.documentRevision - 1,
      events: previous.events.slice(0, 2),
    });
    const storage = createMemoryStorage({
      [STORAGE_KEYS.current]: raw,
      [STORAGE_KEYS.previous]: older,
    });
    const outcome = await createUserDataRepository(storage, context).load();
    expect(outcome.kind).toBe("PARTIAL");
    if (outcome.kind !== "PARTIAL") return;
    expect(outcome.data.events).toHaveLength(5);
    expect(outcome.previousAvailable).toBe(true);
  });

  it("the first edit keeps the original bytes and never rotates them into the previous generation", async () => {
    const { raw } = withBadEvent(0);
    const previous = JSON.stringify(fullDocument());
    const storage = createMemoryStorage({
      [STORAGE_KEYS.current]: raw,
      [STORAGE_KEYS.previous]: previous,
    });
    const store = createUserDataStore({
      repository: createUserDataRepository(storage, context),
      createId: context.createId,
    });
    await store.load();
    const result = await store.run((data) => ({
      ok: true,
      value: undefined,
      data: { ...data, events: data.events.slice(1) },
    }));
    expect(result.ok).toBe(true);
    const dump = storage.dump();
    expect(dump[STORAGE_KEYS.previous]).toBe(previous);
    expect(quarantineKeys(storage).map((key) => dump[key])).toContain(raw);
    expect(JSON.parse(dump[STORAGE_KEYS.current]!).events).toHaveLength(4);
  });

  it("blocks writes when no separate copy of the original could be kept", async () => {
    const { raw } = withBadEvent(0);
    const base = createMemoryStorage({ [STORAGE_KEYS.current]: raw });
    const storage: KeyValueStorage = {
      ...base,
      async setItem(key, value) {
        if (key.startsWith(STORAGE_KEYS.quarantinePrefix)) {
          throw Object.assign(new Error("full"), {
            name: "QuotaExceededError",
          });
        }
        return base.setItem(key, value);
      },
    };
    const store = createUserDataStore({
      repository: createUserDataRepository(storage, context),
      createId: context.createId,
    });
    await store.load();
    const snapshot = store.getSnapshot();
    if (snapshot.phase !== "READY") throw new Error("not ready");
    expect(snapshot.notice?.kind).toBe("PARTIAL");
    expect(snapshot.readOnly).toBe(true);
    const result = await store.run((data) => ({
      ok: true,
      value: undefined,
      data: { ...data, events: [] },
    }));
    expect(result.ok).toBe(false);
    expect(base.dump()[STORAGE_KEYS.current]).toBe(raw);
  });

  it("an unreadable profile stays CORRUPT with the original kept (controls)", async () => {
    const doc = fullDocument();
    const raw = JSON.stringify({
      ...doc,
      profile: { ...doc.profile, callUpDate: "soon" },
    });
    const storage = createMemoryStorage({ [STORAGE_KEYS.current]: raw });
    const outcome = await createUserDataRepository(storage, context).load();
    expect(outcome.kind).toBe("CORRUPT");
    if (outcome.kind !== "CORRUPT") return;
    expect(storage.dump()[outcome.quarantineKey]).toBe(raw);
  });

  it("truncated JSON with a readable previous generation still RECOVERS it (control)", async () => {
    const good = JSON.stringify(fullDocument());
    const storage = createMemoryStorage({
      [STORAGE_KEYS.current]: good.slice(0, good.length / 2),
      [STORAGE_KEYS.previous]: good,
    });
    const outcome = await createUserDataRepository(storage, context).load();
    expect(outcome.kind).toBe("RECOVERED");
    expect(outcome.data.events).toHaveLength(6);
  });
});

describe("quarantine retention (SG-DATA-07)", () => {
  it("keeps the first unreadable copy and the two newest, never more", async () => {
    const storage = createMemoryStorage({});
    for (let i = 0; i < 5; i += 1) {
      await storage.setItem(STORAGE_KEYS.current, `{bad ${i}`);
      await createUserDataRepository(storage, context).load();
    }
    const kept = quarantineKeys(storage).map((key) => storage.dump()[key]);
    expect(kept).toHaveLength(3);
    expect(kept).toEqual(["{bad 0", "{bad 3", "{bad 4"]);
  });

  it("does not count an identical copy twice", async () => {
    const storage = createMemoryStorage({});
    for (let i = 0; i < 4; i += 1) {
      await storage.setItem(STORAGE_KEYS.current, "{same");
      await createUserDataRepository(storage, context).load();
    }
    expect(quarantineKeys(storage)).toHaveLength(1);
  });
});

describe("pre-migration original (SG-DATA-06)", () => {
  function v2Raw() {
    const v2 = {
      ...fullDocument(),
      schemaVersion: 2,
    } as unknown as Record<string, unknown>;
    delete v2.attendanceMonths;
    delete v2.compensationSnapshots;
    return JSON.stringify(v2);
  }

  it("keeps the v2 original under its own key after later edits", async () => {
    const raw = v2Raw();
    const storage = createMemoryStorage({ [STORAGE_KEYS.current]: raw });
    const store = createUserDataStore({
      repository: createUserDataRepository(storage, context),
      createId: context.createId,
    });
    await store.load();
    for (let i = 0; i < 3; i += 1) {
      const result = await store.run((data) => ({
        ok: true,
        value: undefined,
        data: { ...data, events: data.events.slice(1) },
      }));
      expect(result.ok).toBe(true);
    }
    expect(storage.dump()[`${STORAGE_KEYS.preMigrationPrefix}2`]).toBe(raw);
  });

  it("is removed with the other recovery copies when everything is wiped", async () => {
    const storage = createMemoryStorage({ [STORAGE_KEYS.current]: v2Raw() });
    const store = createUserDataStore({
      repository: createUserDataRepository(storage, context),
      createId: context.createId,
    });
    await store.load();
    const wiped = await store.wipeAll();
    expect(wiped.ok).toBe(true);
    expect(storage.dump()[`${STORAGE_KEYS.preMigrationPrefix}2`]).toBe(
      undefined,
    );
  });
});

describe("restoring a raw stored document through the backup flow", () => {
  it("accepts the pre-restore copy and the quarantined original as restore sources", () => {
    const doc = fullDocument();
    const parsed = parseBackup(JSON.stringify(doc));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.info.source).toBe("STORED_DOCUMENT");
    expect(parsed.info.integrity).toBe("NOT_PRESENT");
    expect(parsed.info.dropped).toEqual([]);
    expect(parsed.data.events).toEqual(doc.events);
  });

  it("restores the readable part of a quarantined original and lists what it left out", () => {
    const { raw, id } = withBadEvent(2);
    const parsed = parseBackup(raw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.data.events).toHaveLength(5);
    expect(parsed.info.dropped).toEqual([
      expect.objectContaining({ collection: "events", id }),
    ]);
  });

  it("still rejects foreign JSON and real backups keep their checksum rules (control)", () => {
    expect(parseBackup('{"a":1}')).toMatchObject({
      ok: false,
      kind: "FOREIGN_FILE",
    });
  });
});
