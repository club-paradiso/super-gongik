import { describe, expect, it } from "vitest";

import {
  createMemoryStorage,
  createMemorySyncServer,
  createServiceEvent,
  type UserData,
} from "../src";
import { allDay, userDataWithProfile } from "./helpers";
import { installation } from "./sync-helpers";

/**
 * OPERATION LIBERATION 02-B · Workstream L (SG-PRIV-04). Records synced with
 * one account must never be uploaded into another account that signs in on
 * the same device, unless that user explicitly says so after being told.
 */

const add =
  (date: string) =>
  (data: UserData, ctx: Parameters<typeof createServiceEvent>[2]) =>
    createServiceEvent(data, allDay("ANNUAL_LEAVE", date), ctx);

async function sharedDevice() {
  const server = createMemorySyncServer();
  const storage = createMemoryStorage();
  const device = await installation(server, "shared", {
    seed: userDataWithProfile(),
    storage,
  }).load();
  await device.act(add("2026-09-10"));
  await device.enable("user-a");
  device.signOut();
  return { server, storage, device };
}

describe("a second account on a shared device", () => {
  it("the enable preview says the local records belong to another account", async () => {
    const { device } = await sharedDevice();
    const engine = device.signIn("user-b");
    await engine.init();
    const preview = await engine.previewEnable();
    expect(preview.kind).toBe("READY");
    if (preview.kind !== "READY") return;
    expect(preview.localOwner).toBe("OTHER_ACCOUNT");
  });

  it("does not upload account A's records into account B without an explicit confirmation", async () => {
    const { server, device } = await sharedDevice();
    const engine = device.signIn("user-b");
    await engine.init();
    const preview = await engine.previewEnable();
    const result = await engine.enable(preview);
    expect(result).toEqual({ kind: "CONFIRMATION_REQUIRED" });
    expect(server.rows("user-b")).toHaveLength(0);
    expect((await engine.init()).phase).toBe("DISABLED");
  });

  it("uploads only after the user explicitly confirms, and then the records are B's", async () => {
    const { server, device } = await sharedDevice();
    const engine = device.signIn("user-b");
    await engine.init();
    const preview = await engine.previewEnable();
    const result = await engine.enable(preview, { otherAccountData: true });
    expect(result.kind).toBe("ENABLED");
    expect(server.rows("user-b").length).toBeGreaterThan(0);
    // From now on the device's records belong to B.
    const again = await engine.previewEnable();
    expect(again.kind === "READY" && again.localOwner).toBe("THIS_ACCOUNT");
  });

  it("keeps each account's checkpoint separate: B never inherits A's", async () => {
    const { device } = await sharedDevice();
    const engine = device.signIn("user-b");
    expect((await engine.init()).phase).toBe("DISABLED");
    const back = device.signIn("user-a");
    expect((await back.init()).phase).toBe("IDLE");
  });
});

describe("devices that were syncing before ownership was recorded", () => {
  it("record the owner on their next successful sync, so a later account is warned", async () => {
    const { device, storage } = await sharedDevice();
    await storage.removeItem("super-gongik:sync-owner:v1"); // pre-upgrade state
    const a = device.signIn("user-a");
    await a.init();
    await a.sync();
    device.signOut();
    const b = device.signIn("user-b");
    await b.init();
    const preview = await b.previewEnable();
    expect(preview.kind === "READY" && preview.localOwner).toBe(
      "OTHER_ACCOUNT",
    );
  });
});

describe("controls", () => {
  it("guest records (never synced) are offered to the account as a normal upload preview", async () => {
    const server = createMemorySyncServer();
    const device = await installation(server, "guest", {
      seed: userDataWithProfile(),
    }).load();
    await device.act(add("2026-09-10"));
    const engine = device.signIn("user-a");
    await engine.init();
    const preview = await engine.previewEnable();
    expect(preview.kind === "READY" && preview.localOwner).toBe("NONE");
    expect((await engine.enable(preview)).kind).toBe("ENABLED");
  });

  it("the same account signing back in needs no extra confirmation", async () => {
    const { device } = await sharedDevice();
    const engine = device.signIn("user-a");
    await engine.init();
    const preview = await engine.previewEnable();
    expect(preview.kind === "READY" && preview.localOwner).toBe("THIS_ACCOUNT");
  });

  it("wiping the device's data also forgets which account owned it", async () => {
    const { device, storage } = await sharedDevice();
    expect((await device.store.wipeAll()).ok).toBe(true);
    expect(
      Object.keys(storage.dump()).filter((key) => key.includes("owner")),
    ).toEqual([]);
  });
});
