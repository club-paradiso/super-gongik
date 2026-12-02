"use client";

import "@/lib/zod-config";

import Link from "next/link";
import {
  CalendarDays,
  Home,
  LockKeyhole,
  UserRound,
  WalletCards,
} from "lucide-react";
import { useMemo, useState } from "react";

import {
  type DateOnly,
  type ServiceProfile,
  type UserData,
  type UserDataStore,
  yearMonthOf,
} from "@super-gongik/domain";
import { findAttendanceMonth } from "@super-gongik/rules";
import { homeSetupSteps } from "@super-gongik/app-model/home-setup";

import { CalendarTab, type CalendarView } from "@/components/calendar-tab";
import { PrivacyLine, SyncStatusChip } from "@/components/cloud-sync-panel";
import { HomeTab, serviceStateLabel } from "@/components/home-tab";
import { InstallHint } from "@/components/install-guide";
import { MoneyTab } from "@/components/money-tab";
import { Onboarding } from "@/components/onboarding";
import { ProfileTab, type ProfileView } from "@/components/profile-tab";
import { RecoveryScreen } from "@/components/recovery-screen";
import { StorageHealthNotice } from "@/components/storage-health";
import { StorageNotice } from "@/components/storage-notice";
import { BrandMark } from "@/components/ui/brand-mark";
import { useAppData } from "@/hooks/use-app-data";
import { useSeoulToday } from "@/hooks/use-seoul-today";
import { buildHomeModel } from "@super-gongik/app-model/home-model";
import { recoveryReason } from "@/lib/recovery-copy";
import { buildAppProjection } from "@super-gongik/app-model/projections";

type AppTab = "home" | "calendar" | "money" | "profile";

const tabCopy: Record<AppTab, { title: string; description: string }> = {
  home: { title: "홈", description: "오늘의 복무 현황을 확인해요." },
  calendar: {
    title: "캘린더",
    description: "한 번 기록하면 휴가 내역과 홈에 함께 반영돼요.",
  },
  money: {
    title: "급여",
    description: "확인된 기준과 계산에 필요한 조건을 함께 보여드려요.",
  },
  profile: {
    title: "내 정보",
    description: "이 기기에 저장한 복무 설정과 기록을 관리해요.",
  },
};

const TABS: Array<{ key: AppTab; label: string; icon: typeof Home }> = [
  { key: "home", label: "홈", icon: Home },
  { key: "calendar", label: "캘린더", icon: CalendarDays },
  { key: "money", label: "급여", icon: WalletCards },
  { key: "profile", label: "내 정보", icon: UserRound },
];

export function ServiceApp() {
  const { snapshot, store } = useAppData();
  // An explicit "start fresh" after unreadable data; never the default.
  const [startFresh, setStartFresh] = useState(false);

  if (snapshot.phase === "LOADING") {
    return (
      <main className="app-loading" aria-busy="true">
        <p className="app-loading__brand">
          <BrandMark size={72} />
          <span className="brand-wordmark">SUPER-GONGIK</span>
        </p>
        <p className="loading-line" role="status">
          기기에 저장된 기록을 불러오는 중…
        </p>
        {/* Revealed by CSS after a delay, and shown at once if the stylesheet
            itself failed to load: the app code is missing, not the records. */}
        <p className="app-loading__stalled">
          오래 걸리고 있어요. 앱 파일을 아직 받지 못했을 수 있어요. 인터넷에
          연결한 뒤 다시 열어 주세요. 기기에 저장한 기록은 지워지지 않아요.
        </p>
      </main>
    );
  }

  const notice = (
    <>
      <StorageNotice
        lastError={snapshot.lastError}
        notice={snapshot.notice}
        store={store}
      />
      <StorageHealthNotice
        data={snapshot.data}
        lastError={snapshot.lastError}
        otherNoticeShown={Boolean(snapshot.notice || snapshot.lastError)}
      />
    </>
  );

  const recovery = startFresh ? null : recoveryReason(snapshot);
  if (recovery) {
    return (
      <RecoveryScreen
        data={snapshot.data}
        notice={notice}
        onStartFresh={() => setStartFresh(true)}
        reason={recovery}
        store={store}
      />
    );
  }

  if (!snapshot.data.profile) {
    return (
      <>
        {notice}
        <Onboarding data={snapshot.data} store={store} />
      </>
    );
  }

  return (
    <Dashboard
      data={snapshot.data}
      notice={notice}
      profile={snapshot.data.profile}
      store={store}
    />
  );
}

function Dashboard({
  data,
  profile,
  store,
  notice,
}: {
  data: UserData;
  profile: ServiceProfile;
  store: UserDataStore;
  notice: React.ReactNode;
}) {
  const [activeTab, setActiveTab] = useState<AppTab>("home");
  const [calendarView, setCalendarView] = useState<CalendarView>("month");
  const [profileView, setProfileView] = useState<ProfileView>("settings");
  // Opening the calendar straight into a new record (home quick action).
  const [createOnOpen, setCreateOnOpen] = useState<DateOnly | null>(null);
  const today = useSeoulToday();
  const projection = useMemo(
    () => buildAppProjection(data, profile, today),
    [data, profile, today],
  );
  const homeModel = useMemo(
    () => buildHomeModel(profile, projection, today),
    [profile, projection, today],
  );
  const setupSteps = useMemo(
    () =>
      homeSetupSteps({
        profile,
        leaveNeedsConfirmation: homeModel.leave.kind === "NEEDS_CONFIRMATION",
        attendanceSavedThisMonth:
          findAttendanceMonth(data.attendanceMonths, yearMonthOf(today)) !=
          null,
      }),
    [profile, homeModel, data.attendanceMonths, today],
  );
  const activeCopy = tabCopy[activeTab];

  function selectTab(tab: AppTab) {
    setCreateOnOpen(null);
    setActiveTab(tab);
  }

  function openProfile(view: ProfileView = "settings") {
    setProfileView(view);
    selectTab("profile");
  }

  /** Every deep link here targets a 내 데이터 section. */
  function openProfileSection(find: () => Element | null | undefined) {
    openProfile("data");
    // After the profile tab renders.
    window.setTimeout(() => {
      find()?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 0);
  }

  function openSync() {
    openProfileSection(() => document.getElementById("cloud-sync"));
  }

  function openCalendar(
    view: CalendarView,
    createDate: DateOnly | null = null,
  ) {
    setCalendarView(view);
    setCreateOnOpen(createDate);
    setActiveTab("calendar");
  }

  const navigation = (label: string, className: string) => (
    <nav aria-label={label} className={className}>
      {TABS.map((tab) => (
        <TabButton
          active={activeTab === tab.key}
          icon={tab.icon}
          key={tab.key}
          label={tab.label}
          onClick={() => selectTab(tab.key)}
        />
      ))}
    </nav>
  );

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        본문으로 건너뛰기
      </a>
      <aside className="desktop-rail">
        <div className="desktop-rail__inner">
          <p className="rail-brand">
            <BrandMark size={44} />
            <span className="rail-brand__text">
              <span className="brand-wordmark">SUPER-GONGIK</span>
              <small>슈퍼공익</small>
            </span>
          </p>
          <span className="status-chip">
            <span aria-hidden="true" className="status-chip__dot" />
            {serviceStateLabel(projection.progress.state)}
          </span>
          {navigation("데스크톱 주요 메뉴", "desktop-nav")}
          <button
            className="rail-profile"
            onClick={() => selectTab("profile")}
            type="button"
          >
            <UserRound aria-hidden="true" size={19} />
            <span>{profile.serviceCategory ?? "사회복무요원"}</span>
          </button>
          <p className="rail-privacy">
            <LockKeyhole aria-hidden="true" size={18} />
            <PrivacyLine />{" "}
            <Link className="privacy-link" href="/privacy" prefetch={false}>
              개인정보 처리 안내
            </Link>
          </p>
          <SyncStatusChip className="sync-chip--rail" onOpen={openSync} />
        </div>
      </aside>

      <div className="app-main">
        {activeTab === "home" ? (
          <header className="app-header app-header--home">
            <div className="app-header__bar">
              <h1 className="app-header__home-title">홈</h1>
              <p className="home-brand">
                <BrandMark size={32} />
                <span className="brand-wordmark">SUPER-GONGIK</span>
              </p>
              <p className="app-header__today">
                <time dateTime={today}>{formatTodayHeading(today)}</time>
              </p>
              <SyncStatusChip className="sync-chip--header" onOpen={openSync} />
            </div>
          </header>
        ) : (
          <header className="app-header">
            <div className="app-header__bar">
              <h1>{activeCopy.title}</h1>
              <SyncStatusChip className="sync-chip--header" onOpen={openSync} />
            </div>
            <p className="app-header__description">{activeCopy.description}</p>
          </header>
        )}

        <div className="tab-notice">{notice}</div>

        <main className="tab-content" id="main-content" tabIndex={-1}>
          {activeTab === "home" ? (
            <InstallHint
              onOpenGuide={() =>
                openProfileSection(() =>
                  document.getElementById("install-title")?.closest("section"),
                )
              }
            />
          ) : null}
          {activeTab === "home" ? (
            <HomeTab
              actions={{
                onOpenCalendar: () => openCalendar("month"),
                onOpenLedger: () => openCalendar("ledger"),
                onOpenMoney: () => selectTab("money"),
                onRecordLeave: () => openCalendar("month", today),
                onOpenRecords: () =>
                  openProfileSection(() =>
                    document.getElementById("backup-title")?.closest("section"),
                  ),
                onOpenSettings: () => {
                  openProfile("settings");
                  // After the settings view renders: open 보수 계산 기준.
                  window.setTimeout(() => {
                    const group = [
                      ...document.querySelectorAll<HTMLDetailsElement>(
                        "details.settings-group--fold",
                      ),
                    ].find((item) =>
                      item.textContent?.includes("보수 계산 기준"),
                    );
                    if (!group) return;
                    group.open = true;
                    group.scrollIntoView({
                      behavior: "smooth",
                      block: "start",
                    });
                  }, 0);
                },
                onImportRecords: () =>
                  openProfileSection(() =>
                    document
                      .getElementById("record-import-title")
                      ?.closest("section"),
                  ),
              }}
              model={homeModel}
              profile={profile}
              setup={setupSteps}
            />
          ) : null}
          {activeTab === "calendar" ? (
            <CalendarTab
              createOnOpen={createOnOpen}
              data={data}
              onViewChange={setCalendarView}
              profile={profile}
              projection={projection}
              store={store}
              today={today}
              view={calendarView}
            />
          ) : null}
          {activeTab === "money" ? (
            <MoneyTab
              data={data}
              onOpenProfile={() => openProfile("settings")}
              profile={profile}
              store={store}
              today={today}
            />
          ) : null}
          {activeTab === "profile" ? (
            <ProfileTab
              data={data}
              ledger={projection.ledger}
              onViewChange={setProfileView}
              profile={profile}
              store={store}
              view={profileView}
            />
          ) : null}
        </main>
      </div>

      {navigation("주요 메뉴", "tab-bar")}
    </div>
  );
}

const WEEKDAY_NAMES = ["일", "월", "화", "수", "목", "금", "토"];

function formatTodayHeading(date: DateOnly) {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  return `${Number(date.slice(5, 7))}월 ${Number(date.slice(8, 10))}일 ${WEEKDAY_NAMES[weekday]}요일`;
}

/* Warrior theme only (theme-warrior.css); decorative, never the name. */
const TAB_WORLD_LABELS: Record<string, string> = {
  홈: "JOURNEY",
  캘린더: "QUEST LOG",
  급여: "SUPPLY",
  "내 정보": "CHARACTER",
};

function TabButton({
  active,
  icon: Icon,
  label,
  onClick,
}: {
  active: boolean;
  icon: typeof Home;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      aria-current={active ? "page" : undefined}
      className={active ? "tab-button tab-button--active" : "tab-button"}
      onClick={onClick}
      type="button"
    >
      <span className="tab-button__icon">
        <Icon aria-hidden="true" size={22} strokeWidth={active ? 2.3 : 1.9} />
      </span>
      <span className="tab-button__label">{label}</span>
      {TAB_WORLD_LABELS[label] ? (
        <span aria-hidden="true" className="tab-button__world">
          {TAB_WORLD_LABELS[label]}
        </span>
      ) : null}
    </button>
  );
}
