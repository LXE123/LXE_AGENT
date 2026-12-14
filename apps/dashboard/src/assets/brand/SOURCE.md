# LXE Agent brand assets

The application mark is a vermilion X (`#FF511C`) with a cream chevron and a four-point spark
(`#FFFEF9`). The application icon has a transparent canvas. The sidebar, recovery page, installer
and tray keep this identity when a user customizes the chat companion.

After editing the geometry in `scripts/generate-brand-assets.py`, run
`uv run --frozen python scripts/generate-brand-assets.py` at the repository root. It generates

- `apps/dashboard/src/shared/ui/brand-mark-geometry.ts` for the inline X, including the LXE wordmark
- `lxe-agent-favicon.svg` for browser tabs
- `apps/desktop/build/icon-mac.png` and `icon-win.png` at 1024 px
- `apps/desktop/build/tray-win.ico` with a separate frame for each size
- `apps/desktop/build/tray-macTemplate.png` and `@2x` with transparent eyes
- `apps/agent-cli/src/assets/lxe-agent-logo.data-url.txt` for the OAuth callback page

The small assets enlarge and separate the eyes to keep both legible.
`shared/ui/brand-mark.tsx` holds the other five silhouettes and the interchangeable expressions.
Only the active companion and sidebar have idle gestures. They pause offscreen or while the
document is hidden. The Animations setting in Appearance defaults to On. System follows the OS reduced motion preference. On and Off override it.

The navigation rail renders the three paths from the Team Skill Library’s transparent `lxe-mark.svg` and `lxe-mark-dark.svg` inline in `shared/navigation-icons.tsx`. Both use the orange top layer, with dark lower strokes on light surfaces and white strokes on dark surfaces. The staggered layer motion is adapted from `lxe-mark-animated.svg` for a single hover or keyboard-focus response.
