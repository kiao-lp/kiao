---
document:
  status: DRAFT
  role: PRIMARY_SOURCE
---

# Entry point

Part of the [Dashboard solution design](README.md).

[`src/index.tsx`](../../src/index.tsx) mounts `<App/>` under `<React.StrictMode>`, loads the shared utilities and `kiao-style/themes.css`, and logs the build timestamp supplied by Vite. [Theme definitions and component tokens](../../../../reference/kiao-style/README.md)

`App` selects the secured or no-security tree from `securityEnabled` (`VITE_NO_SECURITY`) and supplies its worker client to DashboardApp. The initial HTML selects **Pro light**, and the web app manifest uses its background colour. Inside DashboardApp, ThemeProvider applies the current screen size’s saved preference to `data-theme` before paint, using Pro light for a missing or unknown preference. The same theme selects the Ant Design configuration. [Initial HTML](../../index.html) · [Application providers](../../src/core/dashboard-ui/app/DashboardApp.tsx)

Dashboard serves the **Pro light** fonts from its own assets. The service worker precaches the upright and italic files for each Latin subset. The build copies font licenses from `kiao-style` into `licenses/`. [Web app build](../../vite.config.ts) · [Assembly assets](../../vite-plugins/assembly.ts)

The web app manifest is the static file [`public/manifest.json`](../../public/manifest.json). `public/` files copy verbatim, so manifest URLs stay relative and follow `VITE_BASE_PATH`. A `VITE_NO_SERVICE_WORKER` build has no `vite-plugin-pwa` manifest. The page names exactly one manifest; browsers read only the first link. The icon is at least 192px, or Chromium offers no install. `checkInstallable` in [`scripts/build-assembly.mjs`](../../scripts/build-assembly.mjs) fails the build otherwise.
