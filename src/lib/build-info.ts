/** Version and commit baked in at build time (next.config.ts), shown in About and in a <meta> tag for release checks. */
export const BUILD = {
  version: process.env.NEXT_PUBLIC_APP_VERSION ?? "dev",
  commit: process.env.NEXT_PUBLIC_APP_COMMIT ?? "unknown",
} as const;
