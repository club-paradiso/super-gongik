import { z } from "zod";

import {
  attendanceMonthSchema,
  compensationSnapshotSchema,
} from "../compensation/records";
import { serviceEventSchema } from "../events/model";
import {
  importRecordSchema,
  leaveAdjustmentSchema,
  leaveSnapshotSchema,
} from "../leave/records";
import { storedServiceProfileSchema } from "../service/profile";

/**
 * The complete local user document. Every client (web today, native later)
 * persists exactly this shape, so backups and future sync share one contract.
 */
export const CURRENT_SCHEMA_VERSION = 3 as const;

export const userDataSchema = z
  .object({
    schemaVersion: z.literal(CURRENT_SCHEMA_VERSION),
    /** Monotonic write counter used to detect writes from another tab. */
    documentRevision: z.number().int().nonnegative(),
    savedAt: z.string().datetime({ offset: true }).nullable(),
    deviceId: z.string().min(1),
    /**
     * The host installation this document was last written by (02-B,
     * SG-SYNC-01), when the host can supply an id that is never copied to
     * another device. A document opened by a different installation forks
     * its writer lineage. Optional and additive.
     */
    installationId: z.string().min(1).optional(),
    profile: storedServiceProfileSchema.nullable(),
    events: z.array(serviceEventSchema),
    leaveAdjustments: z.array(leaveAdjustmentSchema),
    leaveSnapshots: z.array(leaveSnapshotSchema),
    imports: z.array(importRecordSchema),
    attendanceMonths: z.array(attendanceMonthSchema),
    compensationSnapshots: z.array(compensationSnapshotSchema),
  })
  .superRefine((data, context) => {
    const ownerId = data.profile?.id ?? null;
    const collections = [
      ["events", data.events],
      ["leaveAdjustments", data.leaveAdjustments],
      ["leaveSnapshots", data.leaveSnapshots],
      ["imports", data.imports],
      ["attendanceMonths", data.attendanceMonths],
      ["compensationSnapshots", data.compensationSnapshots],
    ] as const;

    for (const [name, records] of collections) {
      const seen = new Set<string>();
      records.forEach((record, index) => {
        if (seen.has(record.id)) {
          context.addIssue({
            code: "custom",
            path: [name, index, "id"],
            message: `Duplicate ${name} id ${record.id}.`,
          });
        }
        seen.add(record.id);
        if (record.serviceProfileId !== ownerId) {
          context.addIssue({
            code: "custom",
            path: [name, index, "serviceProfileId"],
            message: "Record does not belong to the stored service profile.",
          });
        }
      });
    }

    const liveMonths = new Set<string>();
    data.attendanceMonths.forEach((record, index) => {
      if (record.deletedAt !== null) return;
      if (liveMonths.has(record.month)) {
        context.addIssue({
          code: "custom",
          path: ["attendanceMonths", index, "month"],
          message: `Duplicate live attendance month ${record.month}.`,
        });
      }
      liveMonths.add(record.month);
    });
  });

export type UserData = z.infer<typeof userDataSchema>;

export function createEmptyUserData(deviceId: string): UserData {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    documentRevision: 0,
    savedAt: null,
    deviceId,
    profile: null,
    events: [],
    leaveAdjustments: [],
    leaveSnapshots: [],
    imports: [],
    attendanceMonths: [],
    compensationSnapshots: [],
  };
}

export type DecodeResult =
  | {
      kind: "OK";
      data: UserData;
      migratedFrom: number | null;
      issues: string[];
    }
  | { kind: "NEWER_VERSION"; foundVersion: number }
  | { kind: "INVALID"; reason: string };

type Migration = (value: Record<string, unknown>) => {
  value: Record<string, unknown>;
  issues: string[];
};

/**
 * Document migrations keyed by the version they upgrade *from*. Version 1
 * never existed as a single document (see `legacy.ts`), so the chain starts
 * at 2.
 */
const MIGRATIONS: Record<number, Migration> = {
  // v3 adds month attendance confirmations and compensation snapshots. Both
  // start empty: nothing in a v2 document can be converted into them.
  2: (value) => ({
    value: {
      ...value,
      schemaVersion: 3,
      attendanceMonths: [],
      compensationSnapshots: [],
    },
    issues: [],
  }),
};

export function decodeUserData(value: unknown): DecodeResult {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { kind: "INVALID", reason: "문서가 객체가 아니에요." };
  }

  let current = value as Record<string, unknown>;
  const version = current.schemaVersion;
  if (typeof version !== "number" || !Number.isInteger(version)) {
    return { kind: "INVALID", reason: "schemaVersion이 없어요." };
  }
  if (version > CURRENT_SCHEMA_VERSION) {
    return { kind: "NEWER_VERSION", foundVersion: version };
  }

  const issues: string[] = [];
  for (let from = version; from < CURRENT_SCHEMA_VERSION; from += 1) {
    const migrate = MIGRATIONS[from];
    if (!migrate) {
      return {
        kind: "INVALID",
        reason: `schemaVersion ${version}에서 올릴 수 있는 마이그레이션이 없어요.`,
      };
    }
    const migrated = migrate(current);
    current = migrated.value;
    issues.push(...migrated.issues);
  }

  const parsed = userDataSchema.safeParse(current);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      kind: "INVALID",
      reason: `${first?.path.join(".") || "document"}: ${first?.message ?? "invalid"}`,
    };
  }

  return {
    kind: "OK",
    data: parsed.data,
    migratedFrom: version === CURRENT_SCHEMA_VERSION ? null : version,
    issues,
  };
}

export type SalvageCollection = (typeof SALVAGE_COLLECTIONS)[number][0];

/** One record left out by `salvageUserData`, with the reason in Korean. */
export type DroppedRecord = {
  collection: SalvageCollection;
  /** Position in the stored array, so the original can be found again. */
  index: number;
  /** The record's own id, when it had a readable one. */
  id: string | null;
  reason: string;
};

export type SalvageResult =
  | {
      kind: "SALVAGED";
      data: UserData;
      migratedFrom: number | null;
      /** Never empty: a document with nothing to drop decodes normally. */
      dropped: DroppedRecord[];
    }
  | { kind: "NEWER_VERSION"; foundVersion: number }
  | { kind: "INVALID"; reason: string };

const SALVAGE_COLLECTIONS = [
  ["events", serviceEventSchema],
  ["leaveAdjustments", leaveAdjustmentSchema],
  ["leaveSnapshots", leaveSnapshotSchema],
  ["imports", importRecordSchema],
  ["attendanceMonths", attendanceMonthSchema],
  ["compensationSnapshots", compensationSnapshotSchema],
] as const;

const documentHeaderSchema = z.object({
  schemaVersion: z.literal(CURRENT_SCHEMA_VERSION),
  documentRevision: z.number().int().nonnegative(),
  savedAt: z.string().datetime({ offset: true }).nullable(),
  deviceId: z.string().min(1),
  // Writer-lineage binding (#112): salvage must keep it, or a recovered
  // document would no longer know which installation wrote it.
  installationId: z.string().min(1).optional(),
  profile: storedServiceProfileSchema.nullable(),
});

function firstIssue(error: z.ZodError): string {
  const issue = error.issues[0];
  const path = issue?.path.join(".");
  return path ? `${path}: ${issue?.message}` : (issue?.message ?? "invalid");
}

/**
 * Record-level recovery for a document that `decodeUserData` rejected
 * (OPERATION LIBERATION 02-B, SG-DATA-02). Keeps every record that is valid on
 * its own and consistent with the rest, and reports each one it leaves out.
 *
 * It never repairs or guesses: a record is kept exactly as stored or not at
 * all. The document header and the profile must be valid, because every
 * record hangs off the profile; if they are not, nothing is salvaged.
 * Callers must keep the original bytes, since dropped records live only there.
 */
export function salvageUserData(value: unknown): SalvageResult {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { kind: "INVALID", reason: "문서가 객체가 아니에요." };
  }
  const version = (value as Record<string, unknown>).schemaVersion;
  if (typeof version !== "number" || !Number.isInteger(version)) {
    return { kind: "INVALID", reason: "schemaVersion이 없어요." };
  }
  if (version > CURRENT_SCHEMA_VERSION) {
    return { kind: "NEWER_VERSION", foundVersion: version };
  }

  let current = value as Record<string, unknown>;
  for (let from = version; from < CURRENT_SCHEMA_VERSION; from += 1) {
    const migrate = MIGRATIONS[from];
    if (!migrate) {
      return {
        kind: "INVALID",
        reason: `schemaVersion ${version}에서 올릴 수 있는 마이그레이션이 없어요.`,
      };
    }
    current = migrate(current).value;
  }

  const header = documentHeaderSchema.safeParse(current);
  if (!header.success) {
    return { kind: "INVALID", reason: firstIssue(header.error) };
  }
  const ownerId = header.data.profile?.id ?? null;

  const dropped: DroppedRecord[] = [];
  const kept: Record<string, unknown[]> = {};
  for (const [name, schema] of SALVAGE_COLLECTIONS) {
    const records = current[name];
    if (!Array.isArray(records)) {
      // A whole collection that is not even a list is structural damage,
      // not one bad record: do not guess what it held.
      return { kind: "INVALID", reason: `${name}: 목록이 아니에요.` };
    }
    const seen = new Set<string>();
    const liveMonths = new Set<string>();
    kept[name] = [];
    records.forEach((record: unknown, index) => {
      const rawId =
        typeof record === "object" &&
        record !== null &&
        typeof (record as { id?: unknown }).id === "string"
          ? (record as { id: string }).id
          : null;
      const drop = (reason: string) =>
        dropped.push({ collection: name, index, id: rawId, reason });

      const parsed = schema.safeParse(record);
      if (!parsed.success) {
        drop(firstIssue(parsed.error));
        return;
      }
      const item = parsed.data as {
        id: string;
        serviceProfileId: string | null;
        deletedAt?: string | null;
        month?: string;
      };
      if (seen.has(item.id)) {
        drop("같은 id의 기록이 앞에 이미 있어요.");
        return;
      }
      if (item.serviceProfileId !== ownerId) {
        drop("저장된 복무 정보와 연결되지 않은 기록이에요.");
        return;
      }
      if (
        name === "attendanceMonths" &&
        item.deletedAt === null &&
        item.month !== undefined
      ) {
        if (liveMonths.has(item.month)) {
          drop(`${item.month} 근무일 확인이 앞에 이미 있어요.`);
          return;
        }
        liveMonths.add(item.month);
      }
      seen.add(item.id);
      kept[name]!.push(parsed.data);
    });
  }

  const candidate = { ...header.data, ...kept };
  const parsed = userDataSchema.safeParse(candidate);
  if (!parsed.success || dropped.length === 0) {
    return {
      kind: "INVALID",
      reason: parsed.success
        ? "문서를 읽을 수 없어요."
        : firstIssue(parsed.error),
    };
  }
  return {
    kind: "SALVAGED",
    data: parsed.data,
    migratedFrom: version === CURRENT_SCHEMA_VERSION ? null : version,
    dropped,
  };
}

export function decodeUserDataText(text: string): DecodeResult {
  try {
    return decodeUserData(JSON.parse(text));
  } catch {
    return { kind: "INVALID", reason: "JSON으로 읽을 수 없어요." };
  }
}
