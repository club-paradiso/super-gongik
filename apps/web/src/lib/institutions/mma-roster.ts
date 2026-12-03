/**
 * 병무청 「사회복무요원 복무기관」 open API (data.go.kr 3066757), server only.
 *
 * The API is only known (scripts/fetch-mma-service-institutions.cjs) to accept
 * serviceKey/numOfRows/pageNo, so this module does not guess a name filter: it
 * pages through the whole list (~22k rows), keeps it in memory for a day and
 * searches that copy. The service key stays on the server.
 */

export const MMA_ENDPOINT = "https://apis.data.go.kr/1300000/bmggJeongBo/list";
const PAGE_SIZE = 1000;
const MAX_PAGES = 60;
export const ROSTER_TTL_MS = 24 * 60 * 60 * 1000;
/** After a failed refresh, serve the old copy this long before giving up. */
export const ROSTER_STALE_MS = 7 * 24 * 60 * 60 * 1000;
const FAILURE_BACKOFF_MS = 60 * 1000;

export type MmaInstitution = {
  /** bmgigwanCd */
  code: string;
  /** bokmuGgm: 복무기관 */
  name: string;
  /** dpBokmuGgm: 대표 복무기관 */
  parent: string | null;
  /** ssggdaeBr: 분류 (사회복지시설, 공공단체, …) */
  category: string | null;
  /** gtcdNm: 관할 지방병무청 */
  office: string | null;
  /** drmJuso: 소재지 */
  address: string | null;
};

export type InstitutionMatch = MmaInstitution;

export class RosterUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RosterUnavailableError";
  }
}

function decodeXml(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .trim();
}

function tag(xml: string, name: string): string | null {
  const match = xml.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`));
  if (!match) return null;
  const value = decodeXml(match[1]!);
  return value === "" ? null : value;
}

export type RosterPage = { total: number; items: MmaInstitution[] };

/** Parses one XML page; throws on a non-"00" result code. */
export function parseRosterPage(xml: string): RosterPage {
  const code = tag(xml, "resultCode") ?? tag(xml, "returnReasonCode");
  if (code !== "00") {
    const message =
      tag(xml, "resultMsg") ?? tag(xml, "returnAuthMsg") ?? "no message";
    throw new RosterUnavailableError(`code ${code ?? "none"}: ${message}`);
  }
  const total = Number(tag(xml, "totalCount"));
  if (!Number.isInteger(total) || total < 0) {
    throw new RosterUnavailableError("totalCount missing from response");
  }
  const items: MmaInstitution[] = [];
  for (const [, body] of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const code = tag(body!, "bmgigwanCd");
    const name = tag(body!, "bokmuGgm");
    if (!code || !name) continue;
    items.push({
      code,
      name,
      parent: tag(body!, "dpBokmuGgm"),
      category: tag(body!, "ssggdaeBr"),
      office: tag(body!, "gtcdNm"),
      address: tag(body!, "drmJuso"),
    });
  }
  return { total, items };
}

type Fetcher = (url: string) => Promise<{
  ok: boolean;
  status: number;
  text(): Promise<string>;
}>;

async function fetchPage(
  key: string,
  pageNo: number,
  fetcher: Fetcher,
): Promise<RosterPage> {
  // An "Encoding" key is already percent-encoded; a "Decoding" key is not.
  const serviceKey = key.includes("%") ? key : encodeURIComponent(key);
  const url = `${MMA_ENDPOINT}?serviceKey=${serviceKey}&numOfRows=${PAGE_SIZE}&pageNo=${pageNo}`;
  let lastError: unknown;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetcher(url);
      const xml = await response.text();
      return parseRosterPage(xml);
    } catch (error) {
      lastError = error;
      if (attempt < 3) await new Promise((r) => setTimeout(r, 500 * attempt));
    }
  }
  // Never put the URL (it carries the key) into the message.
  const reason = lastError instanceof Error ? lastError.message : "unknown";
  throw new RosterUnavailableError(`page ${pageNo}: ${reason}`);
}

/** Downloads the complete roster; throws unless every row arrived. */
export async function fetchFullRoster(
  key: string,
  fetcher: Fetcher = (url) =>
    fetch(url, { signal: AbortSignal.timeout(15_000), cache: "no-store" }),
): Promise<MmaInstitution[]> {
  const first = await fetchPage(key, 1, fetcher);
  const pages = Math.ceil(first.total / PAGE_SIZE);
  if (pages > MAX_PAGES) {
    throw new RosterUnavailableError(`unexpected size ${first.total}`);
  }
  const rest = await Promise.all(
    Array.from({ length: Math.max(0, pages - 1) }, (_, index) =>
      fetchPage(key, index + 2, fetcher),
    ),
  );
  const records = [first, ...rest].flatMap((page) => page.items);
  if (records.length !== first.total) {
    throw new RosterUnavailableError(
      `got ${records.length} of ${first.total} rows`,
    );
  }
  return records;
}

// Same normalisation as normalizeInstitutionName in packages/rules.
export const normalizeName = (name: string): string =>
  name
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, "");

type Indexed = { record: MmaInstitution; key: string };

export type RosterIndex = readonly Indexed[];

export function buildIndex(records: readonly MmaInstitution[]): RosterIndex {
  return records.map((record) => ({ record, key: normalizeName(record.name) }));
}

/**
 * Exact name first, then names starting with the query, then names containing
 * it; ties go to the shorter (closer) name. Queries under 2 characters match
 * nothing: one syllable would list thousands of facilities.
 */
export function searchIndex(
  index: RosterIndex,
  query: string,
  limit = 8,
): InstitutionMatch[] {
  const needle = normalizeName(query);
  if ([...needle].length < 2) return [];
  const ranked: Array<{ rank: number; item: Indexed }> = [];
  for (const item of index) {
    const at = item.key.indexOf(needle);
    if (at < 0) continue;
    const rank = item.key === needle ? 0 : at === 0 ? 1 : 2;
    ranked.push({ rank, item });
  }
  ranked.sort(
    (a, b) =>
      a.rank - b.rank ||
      a.item.key.length - b.item.key.length ||
      a.item.record.name.localeCompare(b.item.record.name, "ko") ||
      a.item.record.code.localeCompare(b.item.record.code),
  );
  return ranked.slice(0, limit).map(({ item }) => item.record);
}

type Cache = {
  index: RosterIndex;
  loadedAt: number;
};

export type RosterStore = {
  get(now?: number): Promise<{ index: RosterIndex; loadedAt: number }>;
};

/**
 * Process-local cache. Concurrent callers share one download; a failed
 * refresh keeps serving the previous copy (up to ROSTER_STALE_MS) and is not
 * retried for a minute, so an outage never turns every keystroke into 23 API
 * calls. With no copy at all the error propagates (fail closed).
 */
export function createRosterStore(
  load: () => Promise<MmaInstitution[]>,
): RosterStore {
  let cache: Cache | null = null;
  let inflight: Promise<Cache> | null = null;
  let failedAt = 0;
  let lastError: Error | null = null;

  async function refresh(now: number): Promise<Cache> {
    try {
      const records = await load();
      cache = { index: buildIndex(records), loadedAt: now };
      lastError = null;
      return cache;
    } catch (error) {
      failedAt = now;
      lastError =
        error instanceof Error ? error : new RosterUnavailableError("failed");
      throw lastError;
    } finally {
      inflight = null;
    }
  }

  return {
    async get(now = Date.now()) {
      if (cache && now - cache.loadedAt < ROSTER_TTL_MS) return cache;
      if (inflight) {
        if (cache) return cache;
        return inflight;
      }
      const backingOff = failedAt !== 0 && now - failedAt < FAILURE_BACKOFF_MS;
      if (backingOff) {
        if (cache && now - cache.loadedAt < ROSTER_STALE_MS) return cache;
        throw lastError ?? new RosterUnavailableError("recent failure");
      }
      inflight = refresh(now);
      if (cache && now - cache.loadedAt < ROSTER_STALE_MS) {
        // Serve the old copy now; the refresh finishes in the background.
        inflight.catch(() => undefined);
        return cache;
      }
      return inflight;
    },
  };
}

let sharedStore: RosterStore | null = null;
let sharedKey: string | null = null;

export function sharedRosterStore(key: string): RosterStore {
  if (!sharedStore || sharedKey !== key) {
    sharedKey = key;
    sharedStore = createRosterStore(() => fetchFullRoster(key));
  }
  return sharedStore;
}
