// Build-time values electron-vite reads from .env / .env.local (MAIN_VITE_ prefix).
interface ImportMetaEnv {
  /** Google OAuth "Desktop app" client baked into the build, so YouTube connects with one click. */
  readonly MAIN_VITE_YT_CLIENT_ID?: string
  readonly MAIN_VITE_YT_CLIENT_SECRET?: string
}
interface ImportMeta {
  readonly env: ImportMetaEnv
}
