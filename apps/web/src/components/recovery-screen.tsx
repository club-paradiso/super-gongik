"use client";

import { RotateCcw } from "lucide-react";
import { useState } from "react";

import type { UserData, UserDataStore } from "@super-gongik/domain";

import { BackupPanel } from "@/components/backup-panel";
import { BrandMark } from "@/components/ui/brand-mark";
import { Button } from "@/components/ui/button";
import type { RecoveryReason } from "@/lib/recovery-copy";

const COPY: Record<RecoveryReason, { title: string; body: string }> = {
  UNREADABLE: {
    title: "저장된 기록을 불러오지 못했어요",
    body: "이 기기에 기록이 있지만 읽을 수 없었어요. 원본은 지우지 않고 기기에 따로 보관했어요. 백업 파일이 있으면 복원하고, 없으면 원본을 내려받아 보관해 주세요.",
  },
  NEWER_VERSION: {
    title: "더 새로운 앱에서 저장한 기록이에요",
    body: "기록을 지키려고 이 화면에서는 아무것도 바꾸지 않아요. 페이지를 새로고침해 최신 버전을 받아 주세요.",
  },
  UNAVAILABLE: {
    title: "기기 저장소를 열 수 없어요",
    body: "브라우저가 이 사이트의 저장소를 막고 있을 수 있어요. 개인 정보 보호 모드나 쿠키·사이트 데이터 차단 설정을 확인한 뒤 새로고침해 주세요. 기록을 새로 만들지 않았어요.",
  },
};

export function RecoveryScreen({
  reason,
  data,
  store,
  notice,
  onStartFresh,
}: {
  reason: RecoveryReason;
  data: UserData;
  store: UserDataStore;
  notice: React.ReactNode;
  onStartFresh: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const copy = COPY[reason];

  return (
    <main className="onboarding" aria-labelledby="recovery-title">
      <div className="onboarding__inner">
        <section className="onboarding__hero">
          <div className="onboarding__brand">
            <BrandMark size={64} />
            <span className="onboarding__lockup">
              <span className="brand-wordmark">SUPER-GONGIK</span>
              <span className="onboarding__caption">슈퍼공익</span>
            </span>
          </div>
          <div className="onboarding__intro">
            <h1 id="recovery-title">{copy.title}</h1>
            <p>{copy.body}</p>
          </div>
        </section>

        <div className="onboarding__main">
          {notice}
          <Button
            onClick={() => window.location.reload()}
            type="button"
            variant="outline"
          >
            <RotateCcw aria-hidden="true" size={18} />
            새로고침
          </Button>

          {reason === "UNREADABLE" ? (
            <>
              <h2>백업 파일로 복원하기</h2>
              <BackupPanel compact data={data} ledger={null} store={store} />

              <h2>새로 시작하기</h2>
              {confirming ? (
                <div className="issue-list issue-list--warning" role="alert">
                  <p>
                    새로 시작해도 읽지 못한 원본은 기기에 그대로 남아요. 다만
                    화면은 빈 상태에서 시작하고, 원본은 위 안내의 내려받기로만
                    꺼낼 수 있어요.
                  </p>
                  <Button onClick={onStartFresh} type="button">
                    빈 상태로 시작
                  </Button>
                  <Button
                    onClick={() => setConfirming(false)}
                    type="button"
                    variant="ghost"
                  >
                    취소
                  </Button>
                </div>
              ) : (
                <Button
                  onClick={() => setConfirming(true)}
                  type="button"
                  variant="outline"
                >
                  복원 없이 새로 시작하기
                </Button>
              )}
            </>
          ) : null}
        </div>
      </div>
    </main>
  );
}
