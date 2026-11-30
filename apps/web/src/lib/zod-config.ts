import { z } from "zod";

// zod 4 probes for code generation with `Function("")` the first time it
// parses an object. The Content-Security-Policy (src/security-headers.ts)
// forbids eval, so the probe would fail anyway and zod would fall back to the
// same interpreter; jitless skips the probe and the CSP violation it reports.
// Import this before anything that parses (pwa-registrar, service-app).
z.config({ jitless: true });
