import type { Metadata } from "next";
import Link from "next/link";

import "../privacy.css";

export const metadata: Metadata = {
  title: "개인정보 처리 안내 (초안) | 슈퍼공익",
  description:
    "슈퍼공익이 어떤 정보를 어디에 저장하고, 언제 기기 밖으로 보내는지 설명하는 초안이에요.",
};

/**
 * Privacy disclosure (SG-PRIV-01, OPERATION LIBERATION 02-A).
 *
 * Every statement here describes behaviour verified in the code and the
 * hosted project on 2026-11-30. Items that need the operator or a legal
 * review are marked "운영자 확인 필요" / "법률 검토 필요" and must be filled in
 * before this page is presented as the final 개인정보 처리방침
 * (docs/PRIVACY_POLICY_REVIEW.md).
 */
export default function PrivacyPage() {
  return (
    <main className="privacy-page">
      <p className="privacy-page__back">
        <Link href="/">← 슈퍼공익으로 돌아가기</Link>
      </p>
      <h1>개인정보 처리 안내</h1>
      <div
        className="privacy-page__draft"
        role="note"
        data-testid="privacy-draft-banner"
      >
        <strong>초안이에요.</strong> 운영자 정보와 법률 검토가 끝나기 전까지는
        확정된 개인정보 처리방침이 아니에요. 아래 내용은 지금 앱이 실제로 하는
        일을 그대로 적은 것이고, 표시된 항목은 아직 정해지지 않았어요.
      </div>

      <section aria-labelledby="privacy-basic">
        <h2 id="privacy-basic">기본: 이 기기에만 저장해요</h2>
        <p>
          로그인하지 않으면 입력한 정보는 이 기기에만 저장돼요. 웹에서는 이
          브라우저의 저장소에, iPhone 앱에서는 앱 안의 파일에 저장해요. 이때
          슈퍼공익 서버로는 입력한 정보를 보내지 않아요. 다만 설정에서 복무기관
          이름을 두 글자 이상 입력하면, 그 이름만 기관 검색을 위해 슈퍼공익
          서버로 보내요(아래 「복무기관 검색」).
        </p>
        <p>저장하는 정보는 다음과 같아요.</p>
        <ul>
          <li>
            소집일, 소집해제 예정일, 복무 분야, 복무기관 이름(입력한 경우)
          </li>
          <li>근무 시간·요일, 통근비, 보수 계산에 쓰는 입력값</li>
          <li>
            연가·병가·외출·조퇴 같은 복무 기록과 메모, 달마다 확인한 근무일
          </li>
          <li>
            기관 파일에서 가져온 기록과, 같은 파일을 두 번 가져오지 않도록 쓰는
            파일 식별값
          </li>
        </ul>
        <p>
          병가 기록은 승인된 결근 기록이지만 민감할 수 있어요. 휴대폰을 함께
          쓰는 사람이 있다면 앱 잠금(iPhone)이나 기기 잠금을 써 주세요.
        </p>
      </section>

      <section aria-labelledby="privacy-institution">
        <h2 id="privacy-institution">복무기관 검색</h2>
        <p>
          설정에서 복무기관 이름을 입력하면 슈퍼공익 서버가 병무청
          「사회복무요원 복무기관」 공개 자료(공공데이터포털)에서 같은 이름을
          찾아 보여줘요. 입력한 글자만 서버로 가고, 서버는 그 글자를 저장하거나
          기록에 남기지 않아요. 이름 외의 정보(소집일, 복무 기록 등)는 보내지
          않아요. 검색이 안 돼도 이름을 직접 입력해서 쓸 수 있어요.
        </p>
      </section>

      <section aria-labelledby="privacy-files">
        <h2 id="privacy-files">기관 파일 가져오기와 글자 인식(OCR)</h2>
        <p>
          CSV·엑셀·한글·PDF 파일은 이 기기에서 읽어요. 파일 내용을 서버로 보내지
          않아요.
        </p>
        <p>
          스캔한 PDF의 글자 인식은 동의를 받은 뒤 이 기기에서 해요. 다만 인식
          프로그램과 한국어·영어 언어 데이터를 외부 배포
          서버(cdn.jsdelivr.net)에서 내려받아요. 그 서버는 접속한 IP 주소 같은
          접속 정보를 볼 수 있어요. 스캔한 이미지와 인식한 글자는 보내지 않아요.
        </p>
      </section>

      <section aria-labelledby="privacy-cloud">
        <h2 id="privacy-cloud">로그인과 클라우드 동기화(선택)</h2>
        <p>
          로그인과 클라우드 동기화는 선택이에요. 로그인하지 않아도 모든 기능을
          쓸 수 있어요.
        </p>
        <h3>로그인하면 보내는 정보</h3>
        <ul>
          <li>
            카카오: 닉네임과 프로필 사진 주소 · Google: 이름, 이메일 주소,
            프로필 사진 주소 · 이메일 코드: 이메일 주소
          </li>
          <li>계정을 구분하는 식별값</li>
        </ul>
        <h3>동기화를 켜면 보내는 정보</h3>
        <ul>
          <li>
            위 &lsquo;이 기기에 저장하는 정보&rsquo; 전부(병가 기록과 메모 포함)
          </li>
          <li>직접 올린 클라우드 백업(최근 10개까지 보관)</li>
        </ul>
        <p>
          클라우드는 Supabase 서비스의 서울 리전(ap-northeast-2)을 써요. 저장한
          기록은 종단간 암호화되지 않아요. 따라서 서비스 운영자가 볼 수 있어요.
        </p>
        <p>
          지금은 클라우드 동기화를 잠시 멈췄을 수 있어요. 그 상태에서는 로그인은
          되지만 기록을 올리거나 동기화하지 않아요. 클라우드에 이미 있는
          데이터는 내려받거나 지울 수 있어요.
        </p>
      </section>

      <section aria-labelledby="privacy-delete">
        <h2 id="privacy-delete">지우는 방법</h2>
        <ul>
          <li>
            <strong>이 기기의 모든 데이터 지우기</strong>: 내 정보 → 기기 데이터
            초기화에서 이 기기의 기록을 모두 지워요. 클라우드는 그대로예요.
          </li>
          <li>
            <strong>클라우드 데이터 지우기</strong>: 동기화 기록과 클라우드
            백업을 지워요. 계정과 이 기기의 기록은 그대로예요.
          </li>
          <li>
            <strong>계정 삭제</strong>: 계정과 그 계정의 클라우드 데이터를 모두
            지워요. 이 기기의 기록은 그대로예요. 되돌릴 수 없어요.
          </li>
        </ul>
      </section>

      <section aria-labelledby="privacy-other">
        <h2 id="privacy-other">그 밖의 처리</h2>
        <ul>
          <li>광고, 분석, 추적 도구를 쓰지 않아요.</li>
          <li>
            웹사이트는 Vercel에서 제공해요. 접속할 때 IP 주소와 브라우저 정보
            같은 접속 기록이 남을 수 있어요. 보관 기간:{" "}
            <Todo>운영자 확인 필요</Todo>
          </li>
          <li>
            iPhone의 Face ID와 알림, 위젯은 기기 안에서만 처리해요. 위젯은 앱이
            기기 안에 남긴 요약을 읽어요.
          </li>
        </ul>
      </section>

      <section aria-labelledby="privacy-pending">
        <h2 id="privacy-pending">아직 정해지지 않은 항목</h2>
        <ul>
          <li>
            개인정보 처리자(운영자)와 개인정보 보호책임자, 연락처:{" "}
            <Todo>운영자 확인 필요</Todo>
          </li>
          <li>
            클라우드 정보와 접속 기록의 보유 기간: <Todo>운영자 확인 필요</Todo>
          </li>
          <li>
            처리 근거와 국외 이전(배포 서버·호스팅) 해당 여부:{" "}
            <Todo>법률 검토 필요</Todo>
          </li>
          <li>
            열람·정정·삭제 요구 방법과 처리 기한: <Todo>운영자 확인 필요</Todo>
          </li>
        </ul>
      </section>

      <p className="privacy-page__meta">
        이 안내는 2026년 11월 30일 기준 앱의 실제 동작을 바탕으로 작성한
        초안이에요.
      </p>
    </main>
  );
}

function Todo({ children }: { children: string }) {
  return <mark className="privacy-page__todo">{children}</mark>;
}
