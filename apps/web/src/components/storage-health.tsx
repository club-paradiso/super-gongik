"use client";

import { DatabaseBackup, HardDrive, ShieldAlert, X } from "lucide-react";
import { useState } from "react";

import type { UserData } from "@super-gongik/domain";

import { downloadFullBackup, saveFullBackup } from "@/components/backup-panel";
import { Button } from "@/components/ui/button";
import {
  useBackupReminder,
  useStorageHealth,
} from "@/hooks/use-storage-health";
import {
  BACKUP_REMINDER_BODY,
  NEAR_QUOTA_BODY,
  NEAR_QUOTA_TITLE,
  PERSISTENCE_COPY,
  STORAGE_PROBLEM_COPY,
  STORAGE_UNAVAILABLE_TITLE,
  backupReminderTitle,
  lastBackupLine,
  storageLimitations,
} from "@/lib/storage-copy";

function hasMeaningfulData(data: UserData) {
  return Boolean(data.profile);
}

/**
 * At most one storage message at a time, most urgent first:
 * 1. storage cannot be written (found by a probe, before the user types);
 * 2. storage almost full;
 * 3. backup overdue (dismissible, snoozed for a week).
 * Write failures and load recovery stay in StorageNotice; while it shows
 * something, the backup reminder waits so warnings do not pile up.
 */
export function StorageHealthNotice({
  data,
  lastError,
  otherNoticeShown,
}: {
  data: UserData;
  lastError: string | null;
  /** StorageNotice is already showing a load notice or a write error. */
  otherNoticeShown: boolean;
}) {
  const hasData = hasMeaningfulData(data);
  const { health } = useStorageHealth({
    hasData,
    revision: data.documentRevision,
    lastError,
  });
  const storageWorks = health.availability.status === "AVAILABLE";
  const reminder = useBackupReminder(hasData, storageWorks);
  const [quotaDismissed, setQuotaDismissed] = useState(false);

  if (health.availability.status === "UNAVAILABLE") {
    return (
      <div
        className="storage-notice storage-notice--danger"
        // StorageNotice already announces the error itself; this adds what
        // to do about it.
        role={lastError ? "status" : "alert"}
      >
        <ShieldAlert aria-hidden="true" size={20} />
        <div>
          <strong>{STORAGE_UNAVAILABLE_TITLE}</strong>
          <p>{STORAGE_PROBLEM_COPY[health.availability.problem]}</p>
        </div>
      </div>
    );
  }

  if (health.nearQuota && !quotaDismissed) {
    return (
      <div className="storage-notice" role="status">
        <HardDrive aria-hidden="true" size={20} />
        <div>
          <strong>{NEAR_QUOTA_TITLE}</strong>
          <p>{NEAR_QUOTA_BODY}</p>
          {hasData ? (
            <div className="storage-notice__actions">
              <Button
                onClick={() => downloadFullBackup(data)}
                size="compact"
                type="button"
                variant="outline"
              >
                백업 내려받기
              </Button>
            </div>
          ) : null}
        </div>
        <button
          aria-label="저장 공간 알림 닫기"
          className="icon-button"
          onClick={() => setQuotaDismissed(true)}
          type="button"
        >
          <X aria-hidden="true" size={18} />
        </button>
      </div>
    );
  }

  if (reminder.state.due && !otherNoticeShown) {
    return (
      <div
        aria-labelledby="backup-reminder-title"
        className="storage-notice storage-notice--info"
        role="region"
      >
        <DatabaseBackup aria-hidden="true" size={20} />
        <div>
          <strong id="backup-reminder-title">
            {backupReminderTitle(reminder.state)}
          </strong>
          <p>{BACKUP_REMINDER_BODY}</p>
          <div className="storage-notice__actions">
            <Button
              onClick={() => void saveFullBackup(data)}
              size="compact"
              type="button"
            >
              지금 백업하기
            </Button>
            <Button
              aria-label="백업 알림 일주일 동안 숨기기"
              onClick={reminder.snooze}
              size="compact"
              type="button"
              variant="ghost"
            >
              나중에
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return null;
}

/** "이 기기 저장 상태" in 내 정보: last backup, persistence, limitations. */
export function StorageStatusPanel({ data }: { data: UserData }) {
  const hasData = hasMeaningfulData(data);
  const { health, requestPersistence } = useStorageHealth({
    hasData,
    revision: data.documentRevision,
    lastError: null,
  });
  const reminder = useBackupReminder(hasData);
  const [asking, setAsking] = useState(false);

  return (
    <section
      aria-labelledby="storage-status-title"
      className="settings-card storage-status"
    >
      <h3 id="storage-status-title">이 기기 저장 상태</h3>
      <dl className="storage-status__rows">
        <div>
          <dt>백업</dt>
          <dd>{lastBackupLine(reminder.lastExportAt, new Date())}</dd>
        </div>
        <div>
          <dt>브라우저 보관</dt>
          <dd>
            {health.availability.status === "UNAVAILABLE"
              ? STORAGE_PROBLEM_COPY[health.availability.problem]
              : PERSISTENCE_COPY[health.persistence]}
          </dd>
        </div>
      </dl>
      {health.persistence === "NOT_GRANTED" &&
      health.availability.status === "AVAILABLE" ? (
        <div className="backup-actions">
          <Button
            aria-busy={asking || undefined}
            disabled={asking}
            onClick={() => {
              setAsking(true);
              void requestPersistence().finally(() => setAsking(false));
            }}
            size="compact"
            type="button"
            variant="outline"
          >
            브라우저에 보관 요청하기
          </Button>
        </div>
      ) : null}
      <ul className="field-hint storage-status__limits">
        {storageLimitations(health.displayMode).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </section>
  );
}
