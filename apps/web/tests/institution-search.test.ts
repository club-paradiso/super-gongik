import { describe, expect, it, vi } from "vitest";

import {
  buildIndex,
  createRosterStore,
  fetchFullRoster,
  parseRosterPage,
  ROSTER_STALE_MS,
  ROSTER_TTL_MS,
  searchIndex,
  type MmaInstitution,
} from "@/lib/institutions/mma-roster";
import { handleSearch } from "@/lib/institutions/search-handler";

const item = (code: string, name: string, extra = "") =>
  `<item><bmgigwanCd>${code}</bmgigwanCd><bokmuGgm>${name}</bokmuGgm><dpBokmuGgm>서울특별시성북구청</dpBokmuGgm><ssggdaeBr>사회복지시설</ssggdaeBr><gtcdNm>서울</gtcdNm><drmJuso>서울 성북구${extra}</drmJuso></item>`;
const page = (total: number, items: string[], code = "00") =>
  `<response><header><resultCode>${code}</resultCode><resultMsg>x</resultMsg></header><body><items>${items.join("")}</items><totalCount>${total}</totalCount></body></response>`;

const rec = (code: string, name: string): MmaInstitution => ({
  code,
  name,
  parent: null,
  category: null,
  office: null,
  address: null,
});

describe("parseRosterPage", () => {
  it("reads rows and decodes entities", () => {
    const parsed = parseRosterPage(page(1, [item("1", "A&amp;B 센터")]));
    expect(parsed.total).toBe(1);
    expect(parsed.items[0]).toMatchObject({
      code: "1",
      name: "A&B 센터",
      category: "사회복지시설",
      office: "서울",
    });
  });
  it("rejects a non-00 result code", () => {
    expect(() => parseRosterPage(page(0, [], "30"))).toThrow(/code 30/);
  });
  it("skips rows without a name", () => {
    const xml = page(2, [
      item("1", "가나"),
      "<item><bmgigwanCd>2</bmgigwanCd></item>",
    ]);
    expect(parseRosterPage(xml).items).toHaveLength(1);
  });
});

describe("searchIndex", () => {
  const index = buildIndex([
    rec("1", "서울특별시 성북구청"),
    rec("2", "성북구"),
    rec("3", "성북구립도서관"),
    rec("4", "강북구청"),
  ]);
  it("ranks exact, then prefix, then contains", () => {
    expect(searchIndex(index, "성북구").map((r) => r.code)).toEqual([
      "2",
      "3",
      "1",
    ]);
  });
  it("ignores spaces and punctuation like the registry lookup", () => {
    expect(searchIndex(index, " 서울특별시-성북구청 ")[0]?.code).toBe("1");
  });
  it("returns nothing for one syllable", () => {
    expect(searchIndex(index, "성")).toEqual([]);
  });
  it("caps results", () => {
    expect(searchIndex(index, "구", 1)).toEqual([]);
    expect(searchIndex(index, "구청", 1)).toHaveLength(1);
  });
});

describe("fetchFullRoster", () => {
  it("pages through every row and never leaks the key in errors", async () => {
    const rows = Array.from({ length: 1500 }, (_, i) =>
      item(String(i), `기관${i}`),
    );
    const urls: string[] = [];
    const fetcher = async (url: string) => {
      urls.push(url);
      const pageNo = Number(new URL(url).searchParams.get("pageNo"));
      const slice = rows.slice((pageNo - 1) * 1000, pageNo * 1000);
      return { ok: true, status: 200, text: async () => page(1500, slice) };
    };
    const all = await fetchFullRoster("a+b/c=", fetcher);
    expect(all).toHaveLength(1500);
    expect(urls[0]).toContain("serviceKey=a%2Bb%2Fc%3D");

    const failing = async () => ({
      ok: true,
      status: 200,
      text: async () => page(0, [], "30"),
    });
    await expect(fetchFullRoster("SECRETKEY", failing)).rejects.not.toThrow(
      /SECRETKEY/,
    );
  });
  it("fails when rows are missing", async () => {
    const fetcher = async () => ({
      ok: true,
      status: 200,
      text: async () => page(5, [item("1", "가나")]),
    });
    await expect(fetchFullRoster("k", fetcher)).rejects.toThrow(/1 of 5/);
  });
});

describe("createRosterStore", () => {
  it("shares one download and caches within the TTL", async () => {
    const load = vi.fn(async () => [rec("1", "가나다")]);
    const store = createRosterStore(load);
    await Promise.all([store.get(1000), store.get(1000)]);
    await store.get(1000 + ROSTER_TTL_MS - 1);
    expect(load).toHaveBeenCalledTimes(1);
  });
  it("serves the old copy when a refresh fails, then gives up", async () => {
    let fail = false;
    const load = vi.fn(async () => {
      if (fail) throw new Error("down");
      return [rec("1", "가나다")];
    });
    const store = createRosterStore(load);
    await store.get(0);
    fail = true;
    const stale = await store.get(ROSTER_TTL_MS + 1);
    expect(stale.index).toHaveLength(1);
    await new Promise((r) => setTimeout(r, 0));
    // Backing off: no new download for a minute.
    await store.get(ROSTER_TTL_MS + 2);
    expect(load).toHaveBeenCalledTimes(2);
    await expect(store.get(ROSTER_STALE_MS + 10)).rejects.toThrow("down");
  });
  it("fails closed with no copy", async () => {
    const store = createRosterStore(async () => {
      throw new Error("down");
    });
    await expect(store.get(0)).rejects.toThrow("down");
    await expect(store.get(10)).rejects.toThrow("down");
  });
});

describe("handleSearch", () => {
  const req = (q: string) =>
    new Request(`http://x/api/institutions/search?q=${encodeURIComponent(q)}`);
  const store = createRosterStore(async () => [
    rec("1", "서울특별시 성북구청"),
  ]);

  it("answers OK with matches and no-store", async () => {
    const res = await handleSearch(req("성북구"), { key: "k", store });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(body.status).toBe("OK");
    expect(body.results[0].name).toBe("서울특별시 성북구청");
    expect(JSON.stringify(body)).not.toContain('k"');
  });
  it("rejects short queries without touching the roster", async () => {
    const res = await handleSearch(req("성"), { key: "k", store });
    expect((await res.json()).status).toBe("TOO_SHORT");
  });
  it("reports NOT_CONFIGURED without a key", async () => {
    const res = await handleSearch(req("성북구"), { key: undefined });
    expect(res.status).toBe(503);
    expect((await res.json()).status).toBe("NOT_CONFIGURED");
  });
  it("reports UNAVAILABLE when the roster fails", async () => {
    const down = createRosterStore(async () => {
      throw new Error("boom");
    });
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await handleSearch(req("성북구"), { key: "k", store: down });
    expect(res.status).toBe(502);
    expect((await res.json()).status).toBe("UNAVAILABLE");
    expect(JSON.stringify(spy.mock.calls)).not.toContain("성북구");
    spy.mockRestore();
  });
});
