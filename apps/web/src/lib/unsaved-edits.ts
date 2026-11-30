"use client";

import { useEffect, useId, useSyncExternalStore } from "react";

/**
 * Which open editors currently hold input that is not saved yet.
 *
 * The app update (src/lib/pwa/update-controller.ts) reloads the page, so it
 * must never run while any of these is true. Editors report themselves with
 * `useUnsavedEdits(dirty)`; nothing here touches stored records.
 */
const dirtyEditors = new Set<string>();
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function setUnsavedEdits(editorId: string, dirty: boolean) {
  const had = dirtyEditors.has(editorId);
  if (dirty === had) return;
  if (dirty) dirtyEditors.add(editorId);
  else dirtyEditors.delete(editorId);
  emit();
}

export function hasUnsavedEdits() {
  return dirtyEditors.size > 0;
}

export function subscribeUnsavedEdits(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Marks this component's editor dirty while `dirty` is true (and mounted). */
export function useUnsavedEdits(dirty: boolean) {
  const editorId = useId();
  useEffect(() => {
    setUnsavedEdits(editorId, dirty);
    return () => setUnsavedEdits(editorId, false);
  }, [dirty, editorId]);
}

export function useHasUnsavedEdits() {
  return useSyncExternalStore(
    subscribeUnsavedEdits,
    hasUnsavedEdits,
    () => false,
  );
}
