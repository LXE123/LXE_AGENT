# LXE Agent brand assets

The application mark is an orange (`#EE7130`) circle with a bite taken from the
top right and two cream (`#FFF4E8`) half-loaf eyes. The head is turned slightly
to the left, away from the bite: the eyes sit on a sphere, shift together and
the far eye narrows, using the same projection as the animated mascot. The
application icon is the bare shape on a transparent canvas, with no tile.

Every asset comes from the geometry in `scripts/generate-brand-assets.py`. After
changing a constant there, run
`uv run --frozen python scripts/generate-brand-assets.py`; it rewrites:

- `apps/dashboard/src/shared/ui/brand-mark-geometry.ts`: the interface mark's paths and
  eye transforms. `BrandMark` draws it inline (sidebar, onboarding, fatal page) so the
  sidebar mark can blink: a short one-off animation every few seconds, skipped while
  the page is hidden or reduced motion is on.
- `lxe-agent-favicon.svg`: the same mark with larger eyes for 16 px tabs.
- `apps/desktop/build/icon-mac.png` and `icon-win.png`: 1024 px application icons.
- `apps/desktop/build/tray-win.ico`: Windows tray frames, each drawn at its own size.
- `apps/desktop/build/tray-macTemplate.png` and `@2x`: the macOS menu-bar Template
  Image, a black silhouette with the eyes cut out.
- `apps/agent-cli/src/assets/lxe-agent-logo.data-url.txt`: the OAuth callback page logo.

Small renders enlarge the eyes so they stay readable: ×1.08 up to 48 px, ×1.15 up
to 32 px, ×1.25 up to 24 px and ×1.45 at 16 px.

The navigation rail renders the three paths from the Team Skill Library’s transparent `lxe-mark.svg` and `lxe-mark-dark.svg` inline in `shared/navigation-icons.tsx`. Both use the orange top layer, with dark lower strokes on light surfaces and white strokes on dark surfaces. The staggered layer motion is adapted from `lxe-mark-animated.svg` for a single hover or keyboard-focus response.
