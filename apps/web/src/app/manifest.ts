import type { MetadataRoute } from "next";

// Installation identity: `id` resolves against start_url's origin. Browsers
// that installed the app before `id` existed derived it from start_url ("/"),
// so "/" here keeps every existing installation the same app. Never change
// `id`, `start_url` or `scope` without a migration plan: a different value is
// a different installed app, with its own storage on some platforms.
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "슈퍼공익 | SUPER GONGIK",
    short_name: "슈퍼공익",
    description: "사회복무요원을 위한 개인 복무 관리 도구",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#0a0d20",
    theme_color: "#0a0d20",
    lang: "ko",
    dir: "ltr",
    categories: ["productivity", "utilities"],
    icons: [
      {
        src: "/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
