"use client";

import { useEffect, useState } from "react";

import type { InstitutionSearchResponse } from "@/lib/institutions/search-handler";

export type InstitutionHit = Extract<
  InstitutionSearchResponse,
  { status: "OK" }
>["results"][number];

export type InstitutionSearchState =
  | { status: "IDLE" }
  | { status: "LOADING" }
  | { status: "OK"; results: InstitutionHit[] }
  | { status: "UNAVAILABLE" };

type Tracked = { query: string; state: InstitutionSearchState };

const DEBOUNCE_MS = 300;

/**
 * 병무청 복무기관 실시간 검색. 두 글자 이상 입력하고 잠깐 멈추면 서버
 * (/api/institutions/search)에 물어본다. 키가 없는 빌드(NOT_CONFIGURED)나
 * 오프라인은 조용히 IDLE 로 두고, 병무청 쪽 장애(UNAVAILABLE)만 알린다.
 */
export function useInstitutionSearch(
  query: string,
  enabled = true,
): InstitutionSearchState {
  // The state is tagged with the query it answers, so a slow or old answer
  // is never shown for newer text.
  const [tracked, setTracked] = useState<Tracked>({
    query: "",
    state: { status: "IDLE" },
  });
  const trimmed = query.trim();
  const active = enabled && [...trimmed.replace(/\s/g, "")].length >= 2;

  useEffect(() => {
    if (!active) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setTracked({ query: trimmed, state: { status: "LOADING" } });
      try {
        const response = await fetch(
          `/api/institutions/search?q=${encodeURIComponent(trimmed)}`,
          { signal: controller.signal, cache: "no-store" },
        );
        const body = (await response.json()) as InstitutionSearchResponse;
        if (controller.signal.aborted) return;
        if (body.status === "OK") {
          setTracked({
            query: trimmed,
            state: { status: "OK", results: body.results },
          });
        } else if (body.status === "UNAVAILABLE") {
          setTracked({ query: trimmed, state: { status: "UNAVAILABLE" } });
        } else {
          setTracked({ query: trimmed, state: { status: "IDLE" } });
        }
      } catch {
        if (!controller.signal.aborted) {
          setTracked({ query: trimmed, state: { status: "IDLE" } });
        }
      }
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [active, trimmed]);

  return active && tracked.query === trimmed
    ? tracked.state
    : { status: "IDLE" };
}
