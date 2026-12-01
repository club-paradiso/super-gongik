"use client";

import { Download, Undo2 } from "lucide-react";
import { useEffect, useState } from "react";

import {
  STORAGE_KEYS,
  type RestorePoint,
  type UserDataStore,
} from "@super-gongik/domain";

import { Button } from "@/components/ui/button";
import { downloadTextFile } from "@/lib/download";
import { restoreErrorTitle } from "@super-gongik/app-model/restore-copy";

/**
 * Undo for the latest restore (OPERATION LIBERATION 02-B, SG-DATA-05). Shows
 * the restore point kept on this device before the latest restore and puts
 * it back in one confirmed step. Retention is limited and stated: the newest
 * two restore points, removed by 기기 데이터 초기화.
 */
export function RestorePointControls({
  store,
  documentRevision,
}: {
  store: UserDataStore;
  /** Re-reads the restore point whenever the live document changes. */
  documentRevision: number;
}) {
  const [point, setPoint] = useState<RestorePoint | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<
    { ok: true } | { ok: false; title: string; body: string } | null
  >(null);

  useEffect(() => {
    let active = true;
    void store.lastRestorePoint().then((next) => {
      if (active) setPoint(next);
    });
    return () => {
      active = false;
    };
  }, [store, documentRevision]);

  if (!point && !result) return null;

  async function undo() {
    if (busy) return;
    setBusy(true);
    const outcome = await store.undoLastRestore(documentRevision);
    setBusy(false);
    setConfirming(false);
    setResult(
      outcome.ok
        ? { ok: true }
        : {
            ok: false,
            title: restoreErrorTitle(outcome.code),
            body: outcome.message,
          },
    );
  }

  async function download() {
    const raw = await store.readRaw(STORAGE_KEYS.preRestore).catch(() => null);
    if (raw) {
      downloadTextFile(
        "super-gongik-before-restore.json",
        raw,
        "application/json",
      );
    }
  }

  return (
    <div className="restore-point" role="group" aria-label="복원 되돌리기">
      {result?.ok ? (
        <p className="save-message" role="status">
          복원하기 전 상태로 되돌렸어요. 방금 전 상태는 다시 되돌릴 수 있게
          보관했어요.
        </p>
      ) : null}
      {result && !result.ok ? (
        <div className="issue-list issue-list--warning" role="alert">
          <strong>{result.title}</strong> {result.body}
        </div>
      ) : null}
      {point ? (
        <>
          <p>
            <strong>마지막 복원 직전 상태</strong>
            <br />
            {point.savedAt
              ? `${new Date(point.savedAt).toLocaleString("ko-KR")} 저장`
              : "저장 시각 알 수 없음"}{" "}
            · 복무 기록 {point.summary.events}건
          </p>
          <p className="field-hint">
            이 기기에는 최근 두 번의 복원 직전 상태만 보관하고, 기기 데이터
            초기화 때 함께 지워요. 오래 보관하려면 내려받아 두세요.
          </p>
          {confirming ? (
            <div className="issue-list issue-list--warning" role="alert">
              <p>
                지금 이 기기의 기록을 복원 직전 상태로 바꿔요. 지금 상태는
                되돌릴 수 있게 보관해요.
              </p>
              <Button disabled={busy} onClick={() => void undo()} type="button">
                되돌리기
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
            <>
              <Button
                onClick={() => {
                  setResult(null);
                  setConfirming(true);
                }}
                type="button"
                variant="outline"
              >
                <Undo2 aria-hidden="true" size={18} />
                복원 전으로 되돌리기
              </Button>
              <Button
                onClick={() => void download()}
                type="button"
                variant="ghost"
              >
                <Download aria-hidden="true" size={18} />
                복원 직전 상태 내려받기
              </Button>
            </>
          )}
        </>
      ) : null}
    </div>
  );
}
