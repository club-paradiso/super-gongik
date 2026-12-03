import { handleSearch } from "@/lib/institutions/search-handler";

/**
 * GET /api/institutions/search?q=성북구
 *
 * 병무청 복무기관 목록에서 기관명을 찾는다. 서비스 키(DATA_GO_KR_KEY)는 서버에만
 * 있고 응답에 들어가지 않는다. 입력한 기관명은 이 서버로만 오며 저장·기록하지
 * 않는다. 키가 없거나 병무청 API가 안 되면 NOT_CONFIGURED / UNAVAILABLE 을 주고,
 * 앱은 기존의 등록 기관 조회와 직접 입력으로 계속 동작한다.
 */
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return handleSearch(request);
}
