import { afterEach, describe, expect, it } from "vitest";

import { STORAGE_KEYS } from "@super-gongik/domain";

import { fullDocument } from "../../domain/tests/fixtures";
import type { NativeHost } from "../src/host";
import { createNativeRuntime } from "../src/runtime";

/**
 * OPERATION LIBERATION 02-B (SG-SYNC-01): the native host may supply an
 * installation id that a device migration never copies. A document written
 * by another installation then continues as a new writer.
 */

function memoryHost(
  values: Map<string, string>,
  installationId?: () => string | null,
): NativeHost {
  let seed = 1;
  return {
    kvGet: (key) => values.get(key) ?? null,
    kvSet: (key, value) => {
      values.set(key, value);
      return null;
    },
    kvRemove: (key) => {
      values.delete(key);
      return null;
    },
    kvKeys: () => [...values.keys()],
    kvCompareAndSet: (key, expected, value) => {
      if ((values.get(key) ?? null) !== expected) return false;
      values.set(key, value);
      return true;
    },
    randomBytes: (count) =>
      Array.from({ length: count }, () => (seed = (seed * 31 + 7) % 256)),
    log: () => undefined,
    ...(installationId ? { installationId } : {}),
  };
}

function stored(values: Map<string, string>) {
  return JSON.parse(values.get(STORAGE_KEYS.current)!) as {
    deviceId: string;
    installationId?: string;
  };
}

afterEach(() => {
  globalThis.__sgHost = undefined;
});

describe("native installation binding", () => {
  it("forks the writer when the document was written by another installation", async () => {
    const values = new Map([
      [
        STORAGE_KEYS.current,
        JSON.stringify({ ...fullDocument(), installationId: "old-phone" }),
      ],
    ]);
    globalThis.__sgHost = memoryHost(values, () => "new-phone");
    const snapshot = JSON.parse(await createNativeRuntime().open()) as {
      data: { deviceId: string };
    };
    expect(snapshot.data.deviceId).not.toBe("device-fixture");
    expect(stored(values)).toMatchObject({
      deviceId: snapshot.data.deviceId,
      installationId: "new-phone",
    });
  });

  it("keeps the writer on the same installation (control)", async () => {
    const values = new Map([
      [
        STORAGE_KEYS.current,
        JSON.stringify({ ...fullDocument(), installationId: "phone" }),
      ],
    ]);
    globalThis.__sgHost = memoryHost(values, () => "phone");
    const snapshot = JSON.parse(await createNativeRuntime().open()) as {
      data: { deviceId: string };
    };
    expect(snapshot.data.deviceId).toBe("device-fixture");
  });

  it("a host without the function, or one that cannot read it, changes nothing", async () => {
    for (const installationId of [undefined, () => null]) {
      const values = new Map([
        [
          STORAGE_KEYS.current,
          JSON.stringify({ ...fullDocument(), installationId: "old-phone" }),
        ],
      ]);
      globalThis.__sgHost = memoryHost(values, installationId);
      const snapshot = JSON.parse(await createNativeRuntime().open()) as {
        data: { deviceId: string };
      };
      expect(snapshot.data.deviceId).toBe("device-fixture");
    }
  });
});
