import { compareDateOnly, type DateOnly } from "@super-gongik/domain";

import publicationStatusJson from "../compensation/publication-status.json";
import {
  COMPENSATION_RULE_BUNDLES,
  type CompensationRuleBundle,
} from "./bundles";
import { getRuleLifecycleState } from "./schema";
import { selectRuleByDate } from "./selector";

/**
 * Why compensation can or cannot be calculated on a date.
 *
 * AVAILABLE: exactly one verified rule applies.
 * PUBLICATION_UNVERIFIED: the date is after the newest verified rule and the
 *   app could not confirm whether that year's standard exists (default).
 * NOT_YET_PUBLISHED: recorded with evidence that the year's standard is not out.
 * PUBLISHED_VERIFICATION_PENDING: published, not yet verified into a bundle.
 * RETRIEVAL_BLOCKED: the official text could not be retrieved to check.
 * BEFORE_VERIFIED_RULES: the date is before the oldest verified rule.
 * NO_RULE_FOR_PERIOD: a gap between verified rules.
 * AMBIGUOUS_RULES: more than one verified rule applies (data error).
 * RULE_NOT_AUTOCALCULATED: a rule covers the date but is marked as not for
 *   automatic calculation (e.g. figures recorded from a budget document).
 * RULE_CHANGES_WITHIN_MONTH: the month straddles two rules.
 * OUTSIDE_SERVICE_PERIOD: before call-up or after discharge.
 *
 * None of these ever supplies an amount: an unavailable year stays
 * uncalculated until a verified bundle for it is added.
 */
export type CompensationAvailabilityStatus =
  | "AVAILABLE"
  | "PUBLICATION_UNVERIFIED"
  | "NOT_YET_PUBLISHED"
  | "PUBLISHED_VERIFICATION_PENDING"
  | "RETRIEVAL_BLOCKED"
  | "BEFORE_VERIFIED_RULES"
  | "NO_RULE_FOR_PERIOD"
  | "AMBIGUOUS_RULES"
  | "RULE_NOT_AUTOCALCULATED"
  | "RULE_CHANGES_WITHIN_MONTH"
  | "OUTSIDE_SERVICE_PERIOD";

export type CompensationAvailability = {
  status: CompensationAvailabilityStatus;
  /** Calendar year of the evaluated date. */
  policyYear: number;
  /** Plain Korean sentence for the user. Empty when AVAILABLE. */
  message: string;
};

type PendingYearStatus =
  | "PUBLICATION_UNVERIFIED"
  | "NOT_YET_PUBLISHED"
  | "PUBLISHED_VERIFICATION_PENDING"
  | "RETRIEVAL_BLOCKED";

const PENDING_STATUSES: readonly PendingYearStatus[] = [
  "PUBLICATION_UNVERIFIED",
  "NOT_YET_PUBLISHED",
  "PUBLISHED_VERIFICATION_PENDING",
  "RETRIEVAL_BLOCKED",
];

export type CompensationPublicationEvidence = {
  title: string;
  authority: string;
  url: string;
  retrievedAt: string;
  observation: string;
  identifier?: string;
  retrievalPath?: string;
};

export type CompensationPublicationYear = {
  status: PendingYearStatus;
  checkedAt: string;
  summary: string;
  evidence: CompensationPublicationEvidence[];
};

export type CompensationPublicationStatus = {
  schemaVersion: string;
  ruleId: string;
  years: Record<string, CompensationPublicationYear>;
};

function parsePublicationStatus(value: unknown): CompensationPublicationStatus {
  const data = value as CompensationPublicationStatus;
  if (!data || typeof data !== "object" || typeof data.years !== "object") {
    throw new TypeError("compensation publication status: missing years");
  }
  for (const [year, entry] of Object.entries(data.years)) {
    if (!/^\d{4}$/.test(year)) {
      throw new TypeError(`compensation publication status: bad year ${year}`);
    }
    if (!PENDING_STATUSES.includes(entry.status)) {
      throw new TypeError(
        `compensation publication status: bad status ${String(entry.status)} for ${year}`,
      );
    }
    if (!Array.isArray(entry.evidence) || entry.evidence.length === 0) {
      throw new TypeError(
        `compensation publication status: ${year} has no evidence`,
      );
    }
  }
  return data;
}

/** Recorded knowledge about years after the newest verified bundle. */
export const COMPENSATION_PUBLICATION_STATUS: CompensationPublicationStatus =
  parsePublicationStatus(publicationStatusJson);

function pendingMessage(status: PendingYearStatus, year: number): string {
  switch (status) {
    case "NOT_YET_PUBLISHED":
      return `${year}년 보수 지급 기준이 확정되지 않아 이 달 급여는 계산할 수 없어요.`;
    case "PUBLISHED_VERIFICATION_PENDING":
      return `${year}년 보수 지급 기준을 앱에 반영하는 중이에요. 반영 전까지 이 달 급여는 계산하지 않아요.`;
    case "RETRIEVAL_BLOCKED":
      return `${year}년 보수 지급 기준 원문을 확인하지 못해 이 달 급여는 계산하지 않아요.`;
    case "PUBLICATION_UNVERIFIED":
      return `${year}년 보수 지급 기준을 아직 확인하지 못해 이 달 급여는 계산하지 않아요. 공식 기준을 확인하면 업데이트로 반영할게요.`;
  }
}

/** Short form for a one-line summary (home card). */
export function compensationAvailabilityCaption(
  availability: CompensationAvailability,
): string | null {
  switch (availability.status) {
    case "PUBLICATION_UNVERIFIED":
    case "PUBLISHED_VERIFICATION_PENDING":
    case "RETRIEVAL_BLOCKED":
      return `${availability.policyYear}년 보수 기준 확인 중`;
    case "NOT_YET_PUBLISHED":
      return `${availability.policyYear}년 보수 기준 확정 전`;
    case "RULE_NOT_AUTOCALCULATED":
      return `${availability.policyYear}년 보수 기준 확인 중`;
    default:
      return null;
  }
}

/** True when the reason is a missing policy year, not something the user can fix. */
export function isCompensationPolicyPending(
  availability: CompensationAvailability,
): boolean {
  return (PENDING_STATUSES as readonly string[]).includes(availability.status);
}

export function compensationPolicyAvailability(
  date: DateOnly,
  options: {
    bundles?: readonly CompensationRuleBundle[];
    publication?: Record<string, { status: PendingYearStatus }>;
  } = {},
): CompensationAvailability {
  const bundles = options.bundles ?? COMPENSATION_RULE_BUNDLES;
  const publication =
    options.publication ?? COMPENSATION_PUBLICATION_STATUS.years;
  const policyYear = Number(date.slice(0, 4));
  const selection = selectRuleByDate("COMPENSATION", bundles, date);
  if (selection.status === "SUPPORTED") {
    return { status: "AVAILABLE", policyYear, message: "" };
  }
  if (selection.status === "UNSUPPORTED_AMBIGUOUS_RULES") {
    return {
      status: "AMBIGUOUS_RULES",
      policyYear,
      message: "같은 날짜에 둘 이상의 보수 규칙이 적용돼 계산을 멈췄어요.",
    };
  }
  if (selection.status === "UNSUPPORTED_NOT_AUTOCALCULABLE") {
    return {
      status: "RULE_NOT_AUTOCALCULATED",
      policyYear,
      message: `${policyYear}년 보수 기준은 아직 자동 계산할 만큼 확인되지 않아 이 달 급여는 계산하지 않아요. 지급 기관의 명세로 확인해 주세요.`,
    };
  }

  const verified = bundles.filter(
    (bundle) => getRuleLifecycleState(bundle) === "VERIFIED",
  );
  const openEnded = verified.some((bundle) => bundle.effectiveUntil === null);
  const latestEnd = verified
    .map((bundle) => bundle.effectiveUntil)
    .filter((end): end is NonNullable<typeof end> => end !== null)
    .sort()
    .reverse()[0];
  const earliestStart = verified
    .map((bundle) => bundle.effectiveFrom)
    .sort()[0];

  if (earliestStart && compareDateOnly(date, earliestStart as DateOnly) < 0) {
    return {
      status: "BEFORE_VERIFIED_RULES",
      policyYear,
      message: `${policyYear}년 보수 기준은 앱에 없어 이 달 급여는 계산하지 않아요.`,
    };
  }
  if (
    !openEnded &&
    (!latestEnd || compareDateOnly(date, latestEnd as DateOnly) > 0)
  ) {
    const status =
      publication[String(policyYear)]?.status ?? "PUBLICATION_UNVERIFIED";
    return { status, policyYear, message: pendingMessage(status, policyYear) };
  }
  return {
    status: "NO_RULE_FOR_PERIOD",
    policyYear,
    message: `${date}에 적용되는 검증된 보수 규칙이 없어 계산하지 않아요.`,
  };
}
