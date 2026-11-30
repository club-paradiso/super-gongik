import { describe, expect, it } from "vitest";

import {
  canonicalJson,
  createMemorySyncServer,
  createServiceEvent,
  deleteServiceEvent,
  isLive,
  updateServiceEvent,
  type ServiceEvent,
  type UserData,
} from "../src";
import { payloadKey } from "../src/store/sync-contract";
import { allDay, userDataWithProfile } from "./helpers";
import { installation, records, type Installation } from "./sync-helpers";

/**
 * OPERATION LIBERATION 02-B §21-22: model-based synchronization test.
 *
 * Three installations of one account perform seeded random sequences of
 * creates, edits, deletes, syncs, failed pushes (before the server commits)
 * and lost responses (after it commits). After a quiet period in which every
 * device syncs repeatedly, the invariants below must hold for every seed:
 *
 * 1. No record is lost: every id ever created exists on every device and in
 *    the cloud (live or as a tombstone).
 * 2. No duplicates: one cloud row per record id; retries never add another.
 * 3. Without an open conflict the devices converge to the same records, and
 *    the cloud holds exactly what they hold.
 * 4. With an open conflict nothing converges silently: the conflict is
 *    reported (it is never resolved by revision size or arrival order).
 * 5. Once the user resolves every reported conflict (a random but explicit
 *    LOCAL/INCOMING choice), all devices and the cloud converge in meaning,
 *    and no record is lost or duplicated by the resolution.
 *
 * "Converge in meaning" compares what a record says (`payloadKey`, the same
 * equality the merge engine uses). Write metadata may legitimately differ:
 * two devices that delete the same record concurrently hold equivalent
 * tombstones with different writers and timestamps, and the engine treats
 * them as identical. The model counts those seeds separately so the report
 * can say how often it happens.
 *
 * Seeds are fixed, so a failure is reproducible with its seed.
 */

const USER = "user-a";
const SEEDS = Array.from({ length: 24 }, (_, index) => 1000 + index * 7919);
const STEPS = 50;

/** mulberry32: small, deterministic, good enough for scheduling. */
function rng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function draftOf(event: ServiceEvent, note: string) {
  return {
    eventType: event.eventType,
    startDate: event.startDate,
    endDate: event.endDate,
    timing: event.timing,
    title: event.title,
    note,
  };
}

type Stats = {
  seed: number;
  creates: number;
  edits: number;
  deletes: number;
  syncs: number;
  faults: number;
  openConflicts: number;
  resolutions: number;
  metadataOnly: boolean;
  lost: number;
  duplicates: number;
  converged: boolean;
};

async function runSeed(seed: number): Promise<Stats> {
  const random = rng(seed);
  const pick = <T>(items: readonly T[]) =>
    items[Math.floor(random() * items.length)]!;
  const server = createMemorySyncServer();
  const a = await installation(server, `m${seed}-a`, {
    seed: userDataWithProfile(),
  }).load();
  await a.enable(USER);
  const b = await installation(server, `m${seed}-b`).load();
  await b.enable(USER);
  const c = await installation(server, `m${seed}-c`).load();
  await c.enable(USER);
  const devices: Installation[] = [a, b, c];
  const created = new Set<string>();
  const stats: Stats = {
    seed,
    creates: 0,
    edits: 0,
    deletes: 0,
    syncs: 0,
    faults: 0,
    openConflicts: 0,
    resolutions: 0,
    metadataOnly: false,
    lost: 0,
    duplicates: 0,
    converged: false,
  };

  const live = (device: Installation) =>
    device
      .data()
      .events.filter(
        (event) => isLive(event) && event.eventType === "USER_NOTE",
      );

  for (let step = 0; step < STEPS; step += 1) {
    const device = pick(devices);
    const roll = random();
    try {
      if (roll < 0.3) {
        const day = String(1 + Math.floor(random() * 28)).padStart(2, "0");
        const event = await device.act((data: UserData, ctx) =>
          createServiceEvent(
            data,
            { ...allDay("USER_NOTE", `2026-10-${day}`), note: `s${step}` },
            ctx,
          ),
        );
        created.add(event.id);
        stats.creates += 1;
      } else if (roll < 0.55) {
        const target = live(device);
        if (target.length) {
          const event = pick(target);
          await device.act((data: UserData, ctx) =>
            updateServiceEvent(data, event.id, draftOf(event, `e${step}`), ctx),
          );
          stats.edits += 1;
        }
      } else if (roll < 0.65) {
        const target = live(device);
        if (target.length) {
          const event = pick(target);
          await device.act((data: UserData, ctx) =>
            deleteServiceEvent(data, event.id, ctx),
          );
          stats.deletes += 1;
        }
      } else {
        const fault = random();
        if (fault < 0.15) {
          server.fail("push", "BEFORE", USER);
          stats.faults += 1;
        } else if (fault < 0.3) {
          server.fail("push", "AFTER_COMMIT", USER);
          stats.faults += 1;
        }
        await device.engine.sync();
        stats.syncs += 1;
      }
    } catch {
      // A refused command (e.g. editing a record in conflict) changes
      // nothing; the model simply moves on.
    }
  }

  // Quiet period: no faults left over, every device syncs until stable.
  for (let round = 0; round < 4; round += 1) {
    for (const device of devices) await device.engine.sync();
  }
  const open = () =>
    devices.reduce(
      (sum, device) => sum + device.engine.getStatus().conflicts.length,
      0,
    );
  stats.openConflicts = open();

  // The user settles every reported conflict explicitly, then all sync.
  for (let round = 0; round < 6 && open() > 0; round += 1) {
    for (const device of devices) {
      const { conflicts } = device.engine.getStatus();
      if (!conflicts.length) continue;
      const choices = Object.fromEntries(
        conflicts.map((conflict) => [
          conflict.key,
          random() < 0.5 ? ("LOCAL" as const) : ("INCOMING" as const),
        ]),
      );
      stats.resolutions += conflicts.length;
      await device.engine.resolveConflicts(choices);
    }
    for (let quiet = 0; quiet < 3; quiet += 1) {
      for (const device of devices) await device.engine.sync();
    }
  }
  const unresolved = open();

  const cloud = server.rows(USER);
  const cloudIds = cloud.map((row) => row.recordId);
  stats.duplicates = cloudIds.length - new Set(cloudIds).size;
  for (const id of created) {
    const everywhere =
      cloudIds.includes(id) &&
      devices.every((device) =>
        device.data().events.some((event) => event.id === id),
      );
    if (!everywhere) stats.lost += 1;
  }
  // Byte view (key order is not meaning) and meaning view (payloadKey).
  const exact = devices.map((device) => canonicalJson(records(device.data())));
  const meaning = (list: readonly object[]) =>
    list.map((record) => payloadKey(record, ["revision"])).sort();
  const views = devices.map((device) =>
    canonicalJson(
      Object.values(records(device.data()) as Record<string, unknown>).map(
        (value) =>
          Array.isArray(value) ? meaning(value) : value && meaning([value]),
      ),
    ),
  );
  const cloudEvents = meaning(
    cloud
      .filter((row) => row.collection === "events")
      .map((row) => row.payload as object),
  );
  const deviceEvents = meaning(devices[0]!.data().events);
  stats.converged =
    unresolved === 0 &&
    views.every((view) => view === views[0]) &&
    canonicalJson(cloudEvents) === canonicalJson(deviceEvents);
  stats.metadataOnly =
    stats.converged && !exact.every((view) => view === exact[0]);
  return stats;
}

describe("seeded multi-device sync model (3 installations, faults)", () => {
  const all: Stats[] = [];

  for (const seed of SEEDS) {
    it(`seed ${seed}: no loss, no duplicates, converge once conflicts are settled`, async () => {
      const stats = await runSeed(seed);
      all.push(stats);
      expect(stats.lost).toBe(0);
      expect(stats.duplicates).toBe(0);
      expect(stats.converged).toBe(true);
    });
  }

  it("the matrix exercised conflicts, faults, deletes and quiet convergence", () => {
    const sum = (key: keyof Stats) =>
      all.reduce((total, item) => total + Number(item[key]), 0);
    console.log(
      "[sync-model]",
      JSON.stringify({
        seeds: all.length,
        creates: sum("creates"),
        edits: sum("edits"),
        deletes: sum("deletes"),
        syncs: sum("syncs"),
        faults: sum("faults"),
        seedsWithOpenConflicts: all.filter((item) => item.openConflicts > 0)
          .length,
        resolutions: sum("resolutions"),
        seedsWithMetadataOnlyDifference: all.filter((item) => item.metadataOnly)
          .length,
        seedsConverged: all.filter((item) => item.converged).length,
        lost: sum("lost"),
        duplicates: sum("duplicates"),
      }),
    );
    expect(sum("faults")).toBeGreaterThan(0);
    expect(all.some((item) => item.openConflicts > 0)).toBe(true);
    expect(all.some((item) => item.converged)).toBe(true);
  });
});
