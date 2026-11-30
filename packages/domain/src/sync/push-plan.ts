import type { ServiceProfile } from "../service/profile";
import { CURRENT_SCHEMA_VERSION, type UserData } from "../store/schema";
import { descendsFrom, profileDigest } from "../store/sync-contract";
import {
  contentDigest,
  localRecords,
  recordDigest,
  toWirePayload,
  type ShadowEntry,
  type SyncRecord,
  type SyncRecordKey,
} from "./remote";
import type { PushItem } from "./transport";

/**
 * Which local records to send, and the remote `seq` each write replaces.
 *
 * A record is pushed only when the remote copy is absent or provably an
 * ancestor of the local one. A remote version that is newer or concurrent is
 * never overwritten: it is the merge engine's job (and, for concurrent
 * versions, the user's). The server re-checks `baseSeq`, so a remote change
 * that lands after the pull is refused rather than overwritten.
 *
 * Records without a revision:
 * - profile: pushed when it records (in `supersedes`) the remote content it
 *   replaced;
 * - leave snapshots / import records: their content never changes; only
 *   their derived liveness is pushed, and only when it matches what the
 *   merge engine itself derives from the (synced) events, so two devices
 *   cannot flip it back and forth.
 */
export function planPush(input: {
  data: UserData;
  shadow: Readonly<Record<SyncRecordKey, ShadowEntry>>;
  /** Keys with an open conflict: never pushed. */
  conflicted: ReadonlySet<SyncRecordKey>;
  /** Keys the user just resolved explicitly: pushed over the known remote. */
  forced?: ReadonlySet<SyncRecordKey>;
}): PushItem[] {
  const { data, shadow, conflicted } = input;
  const forced = input.forced ?? new Set<SyncRecordKey>();
  const derivation = liveness(data);
  const items: PushItem[] = [];

  for (const { collection, key, record } of localRecords(data)) {
    if (conflicted.has(key)) continue;
    const remote = shadow[key];
    const push = () =>
      items.push({
        collection,
        recordId: record.id,
        baseSeq: remote?.s ?? null,
        schemaVersion: CURRENT_SCHEMA_VERSION,
        payload: toWirePayload(record),
      });
    if (!remote) {
      push();
      continue;
    }
    if (recordDigest(record) === remote.d) continue;
    if (forced.has(key)) {
      push();
      continue;
    }
    if (shouldPush(collection, record, remote, derivation)) push();
  }
  return items;
}

type Derivation = {
  batchHasEvents: Set<string>;
  batchHasLiveEvents: Set<string>;
  batchHasSnapshots: Set<string>;
  batchHasLiveSnapshots: Set<string>;
};

function liveness(data: UserData): Derivation {
  const result: Derivation = {
    batchHasEvents: new Set(),
    batchHasLiveEvents: new Set(),
    batchHasSnapshots: new Set(),
    batchHasLiveSnapshots: new Set(),
  };
  for (const event of data.events) {
    if (event.source.kind !== "IMPORT") continue;
    result.batchHasEvents.add(event.source.batchId);
    if (event.deletedAt === null) {
      result.batchHasLiveEvents.add(event.source.batchId);
    }
  }
  for (const snapshot of data.leaveSnapshots) {
    result.batchHasSnapshots.add(snapshot.importBatchId);
    if (snapshot.deletedAt === null) {
      result.batchHasLiveSnapshots.add(snapshot.importBatchId);
    }
  }
  return result;
}

function shouldPush(
  collection: string,
  record: SyncRecord,
  remote: ShadowEntry,
  derivation: Derivation,
): boolean {
  switch (collection) {
    case "profile": {
      const profile = record as ServiceProfile;
      return (
        remote.p !== undefined &&
        (profile.supersedes ?? []).includes(remote.p) &&
        profileDigest(profile) !== remote.p
      );
    }
    case "leaveSnapshots": {
      const snapshot = record as UserData["leaveSnapshots"][number];
      if (contentDigest("leaveSnapshots", snapshot) !== remote.c) return false;
      const live = snapshot.deletedAt === null;
      if (live === remote.l) return false;
      const batch = snapshot.importBatchId;
      // Same rule the merge engine applies to an incoming snapshot.
      return live
        ? derivation.batchHasLiveEvents.has(batch)
        : !derivation.batchHasLiveEvents.has(batch);
    }
    case "imports": {
      const item = record as UserData["imports"][number];
      if (contentDigest("imports", item) !== remote.c) return false;
      const active = item.status === "ACTIVE";
      if (active === remote.l) return false;
      const live =
        derivation.batchHasLiveEvents.has(item.id) ||
        derivation.batchHasLiveSnapshots.has(item.id);
      const hasRecords =
        derivation.batchHasEvents.has(item.id) ||
        derivation.batchHasSnapshots.has(item.id);
      return active ? live : hasRecords && !live;
    }
    default: {
      if (remote.r === undefined || remote.v === undefined) return false;
      const local = record as {
        revision: number;
        deviceId: string;
        supersedes?: Record<string, number>;
      };
      const remoteStamp = {
        revision: remote.r,
        deviceId: remote.v,
        supersedes: remote.a,
      };
      return (
        descendsFrom(local, remoteStamp) && !descendsFrom(remoteStamp, local)
      );
    }
  }
}

/** Default byte budget of one push request (half the server's 8 MiB limit). */
export const DEFAULT_PUSH_BATCH_BYTES = 4 * 1024 * 1024;

/** UTF-8 length of a string, without TextEncoder (absent in JavaScriptCore). */
function utf8Length(text: string): number {
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index);
    if (unit < 0x80) bytes += 1;
    else if (unit < 0x800) bytes += 2;
    else if (unit >= 0xd800 && unit <= 0xdbff && index + 1 < text.length) {
      // A surrogate pair is one 4-byte code point.
      bytes += 4;
      index += 1;
    } else bytes += 3;
  }
  return bytes;
}

/**
 * Split push items into requests of at most `maxItems` items and, where
 * possible, `maxBytes` of payload JSON. Order is kept; an item larger than
 * `maxBytes` on its own goes alone (the server decides on it).
 */
export function pushBatches(
  items: readonly PushItem[],
  maxItems: number,
  maxBytes: number,
): PushItem[][] {
  const batches: PushItem[][] = [];
  let current: PushItem[] = [];
  let currentBytes = 0;
  for (const item of items) {
    const bytes = utf8Length(JSON.stringify(item.payload));
    if (
      current.length > 0 &&
      (current.length >= maxItems || currentBytes + bytes > maxBytes)
    ) {
      batches.push(current);
      current = [];
      currentBytes = 0;
    }
    current.push(item);
    currentBytes += bytes;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}
