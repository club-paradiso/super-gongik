/**
 * Response headers for every route (DIRECTIVE 05-A §32, LIB-SEC-01).
 *
 * The Content-Security-Policy lists only what the app really contacts:
 *   - itself (pages, /_next/static, the pdf.js module worker);
 *   - the configured Supabase project, and only when cloud sync is built in
 *     (NEXT_PUBLIC_SUPABASE_URL): auth, sync and account deletion;
 *   - cdn.jsdelivr.net, only for opt-in OCR: tesseract.js loads its worker
 *     script, WebAssembly core and Korean/English language data from there
 *     (disclosed on /privacy).
 * OAuth sign-in leaves the page by navigation, which CSP does not restrict.
 *
 * `'unsafe-inline'` for scripts is required: the pages are prerendered
 * static HTML, so Next.js's inline bootstrap/flight scripts cannot carry a
 * per-request nonce, and the theme boot script runs before paint. Styles
 * need it for React `style` attributes. Everything else is locked down.
 */
export const OCR_CDN_ORIGIN = "https://cdn.jsdelivr.net";

export function supabaseOrigin(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:")
      return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function buildContentSecurityPolicy(options: {
  supabaseUrl?: string;
  development?: boolean;
}): string {
  const supabase = supabaseOrigin(options.supabaseUrl);
  const scriptSrc = [
    "'self'",
    "'unsafe-inline'",
    // tesseract.js compiles its OCR engine from WebAssembly.
    "'wasm-unsafe-eval'",
    OCR_CDN_ORIGIN,
    // React Refresh and dev overlays evaluate code; never in production.
    ...(options.development ? ["'unsafe-eval'"] : []),
  ];
  const connectSrc = [
    "'self'",
    OCR_CDN_ORIGIN,
    ...(supabase ? [supabase] : []),
    ...(options.development ? ["ws:"] : []),
  ];
  const directives: Array<[string, string[]]> = [
    ["default-src", ["'self'"]],
    ["script-src", scriptSrc],
    ["style-src", ["'self'", "'unsafe-inline'"]],
    ["img-src", ["'self'", "data:", "blob:"]],
    ["font-src", ["'self'", "data:"]],
    ["connect-src", connectSrc],
    // pdf.js runs as a same-origin module worker; tesseract.js wraps its
    // CDN worker script in a blob: URL.
    ["worker-src", ["'self'", "blob:"]],
    ["manifest-src", ["'self'"]],
    ["media-src", ["'none'"]],
    ["frame-src", ["'none'"]],
    ["frame-ancestors", ["'none'"]],
    ["object-src", ["'none'"]],
    ["base-uri", ["'self'"]],
    ["form-action", ["'self'"]],
  ];
  return directives
    .map(([name, values]) => `${name} ${values.join(" ")}`)
    .join("; ");
}

export function securityHeaders(options: {
  supabaseUrl?: string;
  development?: boolean;
}): Array<{ key: string; value: string }> {
  return [
    {
      key: "Content-Security-Policy",
      value: buildContentSecurityPolicy(options),
    },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    {
      key: "Permissions-Policy",
      value: [
        "camera=()",
        "microphone=()",
        "geolocation=()",
        "payment=()",
        "usb=()",
      ].join(", "),
    },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  ];
}
