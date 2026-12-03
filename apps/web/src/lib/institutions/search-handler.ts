import {
  RosterUnavailableError,
  searchIndex,
  sharedRosterStore,
  type RosterStore,
} from "./mma-roster";

/**
 * GET /api/institutions/search?q=성북구
 *
 * 병무청 복무기관 목록에서 기관명을 찾는다. 서비스 키(DATA_GO_KR_KEY)는 서버에만
 * 있고 응답에 들어가지 않는다. 입력한 기관명은 이 서버로만 오며 저장·기록하지
 * 않는다. 키가 없거나 병무청 API가 안 되면 NOT_CONFIGURED / UNAVAILABLE 을 주고,
 * 앱은 기존의 등록 기관 조회와 직접 입력으로 계속 동작한다.
 */
const NO_STORE = { "Cache-Control": "no-store" } as const;
const MAX_QUERY_LENGTH = 40;

export type InstitutionSearchResponse =
  | {
      status: "OK";
      results: Array<{
        code: string;
        name: string;
        parent: string | null;
        category: string | null;
        office: string | null;
        address: string | null;
      }>;
      source: "mma-open-api";
      loadedAt: string;
    }
  | { status: "TOO_SHORT" | "NOT_CONFIGURED" | "UNAVAILABLE"; results: [] };

function json(body: InstitutionSearchResponse, status = 200) {
  return Response.json(body, { status, headers: NO_STORE });
}

export async function handleSearch(
  request: Request,
  deps: { key: string | undefined; store?: RosterStore } = {
    key: process.env.DATA_GO_KR_KEY?.trim() || undefined,
  },
): Promise<Response> {
  const raw = new URL(request.url).searchParams.get("q") ?? "";
  const query = raw.trim().slice(0, MAX_QUERY_LENGTH);
  if ([...query.replace(/\s/g, "")].length < 2) {
    return json({ status: "TOO_SHORT", results: [] });
  }
  if (!deps.key) return json({ status: "NOT_CONFIGURED", results: [] }, 503);
  const store = deps.store ?? sharedRosterStore(deps.key);
  try {
    const { index, loadedAt } = await store.get();
    return json({
      status: "OK",
      results: searchIndex(index, query),
      source: "mma-open-api",
      loadedAt: new Date(loadedAt).toISOString(),
    });
  } catch (error) {
    // Log the reason (it never contains the key), not the user's query.
    console.error(
      "institution roster unavailable:",
      error instanceof RosterUnavailableError ? error.message : "unexpected",
    );
    return json({ status: "UNAVAILABLE", results: [] }, 502);
  }
}
