import { describe, expect, it } from "vitest";

import {
  SyncTransportError,
  canonicalJson,
  createMemorySyncServer,
  createServiceEvent,
  deleteServiceEvent,
  isLive,
  updateServiceEvent,
  type MemorySyncServer,
  type ServiceEvent,
  type SyncTransport,
  type UserData,
} from "../src";
import { allDay, userDataWithProfile } from "./helpers";
import { installation, records, type Installation } from "./sync-helpers";

/**
 * OPERATION LIBERATION 02-B §22: transport failure rows of the sync matrix
 * that the scenario tests in sync-engine.test.ts do not cover on their own:
 * a pull that fails part-way through its pages, rows delivered out of order
 * within a page, and a session that expires between pull and push.
 *
 * Each case reports conflicts, lost records and duplicate cloud rows, and
 * requires the devices to converge once the transport behaves again.
 */

const USER = "user-a";

type Wrap = (inner: SyncTransport) => SyncTransport;

/** The shared server, but this installation's transport goes through `wrap`. */
function through(server: MemorySyncServer, wrap: Wrap): MemorySyncServer {
  return { ...server, transport: (user) => wrap(server.transport(user)) };
}

/** Small pages, so one sync needs several pull requests. */
const smallPages =
  (size: number, before?: () => void): Wrap =>
  (inner) => ({
    ...inner,
    pull: async (request) => {
      before?.();
      return inner.pull({ ...request, limit: Math.min(request.limit, size) });
    },
  });

async function note(device: Installation, day: string, text: string) {
  return device.act((data: UserData, ctx) =>
    createServiceEvent(
      data,
      { ...allDay("USER_NOTE", `2026-10-${day}`), note: text },
      ctx,
    ),
  );
}

async function edit(device: Installation, event: ServiceEvent, text: string) {
  const current = device.data().events.find((item) => item.id === event.id)!;
  await device.act((data: UserData, ctx) =>
    updateServiceEvent(
      data,
      current.id,
      {
        eventType: current.eventType,
        startDate: current.startDate,
        endDate: current.endDate,
        timing: current.timing,
        title: current.title,
        note: text,
      },
      ctx,
    ),
  );
}

function outcome(
  server: MemorySyncServer,
  devices: Installation[],
  created: string[],
) {
  const cloudIds = server.rows(USER).map((row) => row.recordId);
  const views = devices.map((device) => canonicalJson(records(device.data())));
  return {
    conflicts: devices.reduce(
      (sum, device) => sum + device.engine.getStatus().conflicts.length,
      0,
    ),
    lost: created.filter(
      (id) =>
        !cloudIds.includes(id) ||
        devices.some(
          (device) => !device.data().events.some((event) => event.id === id),
        ),
    ).length,
    duplicates: cloudIds.length - new Set(cloudIds).size,
    converged: views.every((view) => view === views[0]),
  };
}

describe("sync matrix: partial, out-of-order and interrupted transport", () => {
  it("a pull that fails on its second page changes nothing, then completes", async () => {
    const server = createMemorySyncServer();
    const a = await installation(server, "phone-a", {
      seed: userDataWithProfile(),
    }).load();
    await a.enable(USER);
    // Once armed, count pull requests and fail the second one.
    let armed: number | null = null;
    const b = await installation(
      through(
        server,
        smallPages(2, () => {
          if (armed === null) return;
          armed += 1;
          if (armed === 2) {
            armed = null;
            throw new SyncTransportError("NETWORK", "connection reset");
          }
        }),
      ),
      "phone-b",
    ).load();
    await b.enable(USER);

    const created: string[] = [];
    for (const day of ["01", "02", "03", "04", "05"]) {
      created.push((await note(a, day, `a${day}`)).id);
    }
    await a.engine.sync();

    const before = canonicalJson(b.data());
    armed = 0;
    const interrupted = await b.engine.sync();
    expect(interrupted.phase).toBe("OFFLINE");
    // Page 1 arrived, page 2 did not: nothing from the half-read pull lands.
    expect(canonicalJson(b.data())).toBe(before);

    await b.engine.sync();
    expect(outcome(server, [a, b], created)).toEqual({
      conflicts: 0,
      lost: 0,
      duplicates: 0,
      converged: true,
    });
  });

  it("rows delivered out of order within each page still converge", async () => {
    const server = createMemorySyncServer();
    const a = await installation(server, "phone-a", {
      seed: userDataWithProfile(),
    }).load();
    await a.enable(USER);
    const reversed: Wrap = (inner) => {
      const paged = smallPages(3)(inner);
      return {
        ...paged,
        pull: async (request) => {
          const page = await paged.pull(request);
          return page.kind === "OK"
            ? { ...page, rows: [...page.rows].reverse() }
            : page;
        },
      };
    };
    const b = await installation(through(server, reversed), "phone-b").load();
    await b.enable(USER);

    const created: ServiceEvent[] = [];
    for (const day of ["01", "02", "03", "04", "05", "06", "07"]) {
      created.push(await note(a, day, `a${day}`));
    }
    await a.engine.sync();
    await edit(a, created[1]!, "edited once");
    await a.engine.sync();
    await edit(a, created[1]!, "edited twice");
    await a.act((data: UserData, ctx) =>
      deleteServiceEvent(data, created[4]!.id, ctx),
    );
    await a.engine.sync();

    await b.engine.sync();
    await b.engine.sync();
    const result = outcome(
      server,
      [a, b],
      created.map((event) => event.id),
    );
    expect(result).toEqual({
      conflicts: 0,
      lost: 0,
      duplicates: 0,
      converged: true,
    });
    const onB = b.data().events.filter(isLive);
    expect(onB.find((event) => event.id === created[1]!.id)?.note).toBe(
      "edited twice",
    );
    expect(onB.some((event) => event.id === created[4]!.id)).toBe(false);
  });

  it("a session that expires between pull and push keeps the edit and sends it once after sign-in", async () => {
    const server = createMemorySyncServer();
    const a = await installation(server, "phone-a", {
      seed: userDataWithProfile(),
    }).load();
    await a.enable(USER);
    let expirePush = false;
    const expiring: Wrap = (inner) => ({
      ...inner,
      push: async (request) => {
        if (expirePush) {
          expirePush = false;
          throw new SyncTransportError("AUTH", "session expired");
        }
        return inner.push(request);
      },
    });
    const b = await installation(through(server, expiring), "phone-b").load();
    await b.enable(USER);

    const shared = await note(a, "10", "from a");
    await a.engine.sync();
    await b.engine.sync();
    const mine = await note(b, "11", "from b");
    await edit(b, shared, "b edited");

    expirePush = true;
    const blocked = await b.engine.sync();
    expect(blocked).toMatchObject({
      phase: "BLOCKED",
      block: { reason: "AUTH" },
    });
    expect(b.data().events.find((event) => event.id === mine.id)?.note).toBe(
      "from b",
    );
    expect(server.rows(USER).some((row) => row.recordId === mine.id)).toBe(
      false,
    );

    // Signing in again resumes from the kept checkpoint.
    const engine = b.signIn(USER);
    expect((await engine.init()).phase).toBe("IDLE");
    await engine.sync();
    await a.engine.sync();
    expect(outcome(server, [a, b], [shared.id, mine.id])).toEqual({
      conflicts: 0,
      lost: 0,
      duplicates: 0,
      converged: true,
    });
    expect(a.data().events.find((event) => event.id === shared.id)?.note).toBe(
      "b edited",
    );
  });
});
