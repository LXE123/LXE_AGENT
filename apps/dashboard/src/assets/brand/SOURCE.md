# LXE Agent brand assets

The LR company logo in `lr.svg` is the editable source for the application icon, favicon and
recovery screen. Its orange tile (#FD5D01), white monogram and wave were redrawn from the
company PNG. Only the area outside the tile is transparent.

Run `bun scripts/generate-brand-assets.ts` from the repository root after editing the SVG.
The script renders each size from the vector paths and writes

- `apps/desktop/build/icon-mac.png` and `icon-win.png` at 1024 px with platform-specific padding
- `apps/desktop/build/icon-win.ico` with ten LR frames from 16 to 256 px for the Windows executable and installer
- `apps/desktop/build/tray-win.ico` with six full-color frames from 16 to 48 px
- `apps/desktop/build/tray-macTemplate.png` and `@2x` with the letters and wave cut out
- `apps/agent-cli/src/assets/lxe-agent-logo.data-url.txt` for the MCP OAuth callback page

The LXE wordmark in onboarding and About uses the in-app companions. The X geometry lives in
`shared/ui/brand-mark-geometry.ts`. The other five silhouettes and interchangeable expressions
live in `shared/ui/brand-mark.tsx`. The sidebar shows the signed-in Feishu avatar when available
and falls back to the animated X.
Only the active companion and sidebar have idle gestures. They pause offscreen or while the
document is hidden. The Animations setting in Appearance defaults to On. System follows the OS reduced motion preference. On and Off override it.

The navigation rail renders the three paths from the Team Skill Library’s transparent `lxe-mark.svg` and `lxe-mark-dark.svg` inline in `shared/navigation-icons.tsx`. Both use the orange top layer, with dark lower strokes on light surfaces and white strokes on dark surfaces. The staggered layer motion is adapted from `lxe-mark-animated.svg` for a single hover or keyboard-focus response.
