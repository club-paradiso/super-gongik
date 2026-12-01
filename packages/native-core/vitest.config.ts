import { defineConfig } from "vitest/config";

// Shared view models come from @super-gongik/app-model (a workspace package),
// never from apps/web, so the native bundle cannot pick up web UI code.
export default defineConfig({});
