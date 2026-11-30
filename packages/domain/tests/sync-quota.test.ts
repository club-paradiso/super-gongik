import { describe, expect, it } from "vitest";

import {
  DEFAULT_PUSH_BATCH_BYTES,
  SyncTransportError,
  createMemoryStorage,
  createMemorySyncServer,
  createSyncEngine,
  createSyncStateStore,
  createUserDataRepository,
  createUserDataStore,
  pushBatches,
  STORAGE_KEYS,
  type PushItem,
  type SyncTransport,
  type UserData,
} from "../src";
import { largeDocument } from "./fixtures";
import { sequentialIds } from "./helpers";
import { recordCount } from "./sync-helpers";

const USER = "user-a";

const item = (id: string, text: string): PushItem => ({
  collection: "events",
  recordId: id,
  baseSeq: null,
  schemaVersion: 3,
  payload: { id, text },
});

describe("push batches", () => {
  it("splits by item count and by payload bytes, keeping order", () => {
    const items = ["a", "b", "c", "d", "e"].map((id) =>
      item(id, "x".repeat(80)),
    );
    // Each payload is 100 bytes of JSON: {"id":"a","text":"xx…"}.
    expect(JSON.stringify(items[0]!.payload)).toHaveLength(100);

    const byCount = pushBatches(items, 2, 1_000_000);
    expect(byCount.map((batch) => batch.map((x) => x.recordId))).toEqual([
      ["a", "b"],
      ["c", "d"],
      ["e"],
    ]);
    const byBytes = pushBatches(items, 200, 300);
    expect(byBytes.map((batch) => batch.map((x) => x.recordId))).toEqual([
      ["a", "b", "c"],
      ["d", "e"],
    ]);
    expect(pushBatches([], 200, 300)).toEqual([]);
  });

  it("sends an item larger than the budget on its own (the server decides)", () => {
    const items = [
      item("a", "x"),
      item("big", "y".repeat(500)),
      item("c", "z"),
    ];
    expect(
      pushBatches(items, 200, 100).map((batch) => batch.map((x) => x.recordId)),
    ).toEqual([["a"], ["big"], ["c"]]);
  });

  it("counts UTF-8 bytes, not UTF-16 units", () => {
    // 한 = 3 bytes in UTF-8; 😀 = 4 bytes (a surrogate pair in UTF-16).
    const korean = item("k", "한".repeat(100));
    const emoji = item("e", "😀".repeat(100));
    const koreanBytes = JSON.stringify(korean.payload).length + 200;
    const emojiBytes = JSON.stringify(emoji.payload).length + 200;
    expect(pushBatches([korean, korean], 200, 2 * koreanBytes)).toHaveLength(1);
    expect(
      pushBatches([korean, korean], 200, 2 * koreanBytes - 1),
    ).toHaveLength(2);
    expect(pushBatches([emoji, emoji], 200, 2 * emojiBytes)).toHaveLength(1);
    expect(pushBatches([emoji, emoji], 200, 2 * emojiBytes - 1)).toHaveLength(
      2,
    );
  });

  it("defaults to half of the server's 8 MiB request limit", () => {
    expect(DEFAULT_PUSH_BATCH_BYTES).toBe(4 * 1024 * 1024);
  });
});

function engineWith(
  seed: UserData,
  transport: SyncTransport,
  options: { pushBatchBytes?: number } = {},
) {
  const storage = createMemoryStorage({
    [STORAGE_KEYS.current]: JSON.stringify({ ...seed, deviceId: "phone-a" }),
  });
  const createId = sequentialIds("quota");
  const store = createUserDataStore({
    repository: createUserDataRepository(storage, {
      now: () => "2026-11-30T00:00:00.000Z",
      createId,
    }),
    createId,
  });
  const engine = createSyncEngine({
    userId: USER,
    store,
    transport,
    state: createSyncStateStore(storage, USER),
    ...options,
  });
  return { store, engine };
}

async function enable(engine: ReturnType<typeof createSyncEngine>) {
  await engine.init();
  const preview = await engine.previewEnable();
  if (preview.kind !== "READY") throw new Error(preview.kind);
  return engine.enable(preview);
}

describe("sync engine and storage limits", () => {
  it("keeps every request under the byte budget and still uploads everything", async () => {
    const server = createMemorySyncServer();
    const base = server.transport(USER);
    const sizes: number[] = [];
    const transport: SyncTransport = {
      ...base,
      push: (request) => {
        sizes.push(
          request.items.reduce(
            (sum, x) => sum + JSON.stringify(x.payload).length,
            0,
          ),
        );
        return base.push(request);
      },
    };
    const seed = largeDocument(300);
    const { store, engine } = engineWith(seed, transport, {
      pushBatchBytes: 20_000,
    });
    await store.load();
    const result = await enable(engine);
    expect(result.kind).toBe("ENABLED");
    const snapshot = store.getSnapshot();
    if (snapshot.phase !== "READY") throw new Error("not loaded");
    expect(server.rows(USER)).toHaveLength(recordCount(snapshot.data));
    expect(sizes.length).toBeGreaterThan(1);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(20_000);
  });

  it("a push refused for the storage limit leaves local data untouched and says so", async () => {
    const server = createMemorySyncServer();
    const base = server.transport(USER);
    const transport: SyncTransport = {
      ...base,
      push: () =>
        Promise.reject(
          new SyncTransportError(
            "QUOTA_EXCEEDED",
            "QUOTA_EXCEEDED (SGQ03)",
            "SGQ03",
          ),
        ),
    };
    const seed = largeDocument(20);
    const { store, engine } = engineWith(seed, transport);
    await store.load();
    const before = JSON.stringify(store.getSnapshot());
    await engine.init();
    const preview = await engine.previewEnable();
    if (preview.kind !== "READY") throw new Error(preview.kind);
    await engine.enable(preview);
    const status = engine.getStatus();
    expect(status).toMatchObject({ phase: "ERROR", error: "QUOTA_EXCEEDED" });
    expect(JSON.stringify(store.getSnapshot())).toBe(before);
    expect(server.rows(USER)).toEqual([]);
  });
});
