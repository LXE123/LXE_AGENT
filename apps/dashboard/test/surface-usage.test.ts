import { beforeAll, expect, test } from "bun:test";
import type { Declaration, Rule } from "postcss";
import { css, featureStyleErrors, scanComponent } from "./support/shared-component-styles";

const stylesheet = "shared/ui/surface.css";
const hostClasses = new Set(["ui-panel", "ui-card", "ui-card-link"]);
beforeAll(async () => {
  for (const tag of ["Panel", "Card", "CardLink"]) {
    const usage = await scanComponent(tag);
    expect(usage.uses).toBeGreaterThan(2);
    for (const name of usage.classNames) hostClasses.add(name);
  }
});

test("feature styles only position shared surfaces", () => {
  const position = /^(?:(?:min-|max-)?(?:width|height|inline-size|block-size)|position|top|right|bottom|left|inset(?:-.*)?|margin(?:-.*)?|flex(?:-basis|-grow|-shrink)?|grid-(?:area|row|column)(?:-.*)?|(?:align|justify|place)-self|order|z-index)$/;
  expect(featureStyleErrors(stylesheet, /\.ui-panel-(?:header|heading|actions)\b/, name => hostClasses.has(name),
    prop => !position.test(prop))).toEqual([]);
});

// Exact selectors in their owning files. A new selector in a grouped rule is checked separately.
const exceptions: Record<string, Record<string, string>> = {
  "desktop/settings-theme.css": {
    ".desktop-settings-modal.desktop-settings-theme": "dialog",
    ".desktop-settings-theme .desktop-settings-search": "field",
  },
  "features/capabilities/theme.css": { ".capabilities-theme .models-grid .model-card[data-provider]": "showcase" },
  "features/file-preview/sidebar.css": {
    ".file-document-toolbar select": "field", ".file-pdf-navigation input": "field",
    ".file-zoom-bar": "layer", ".file-action-notice": "layer",
  },
  "features/sessions/reference-composer.css": { ".composer-candidates": "layer" },
  "features/sessions/sidebar-theme.css": {
    ".app-sidebar.conversation-chrome-theme .sidebar-scroll-area::-webkit-scrollbar-thumb": "scrollbar",
  },
  "features/workbench/vietnam-settings.css": { ".vietnam-settings-card": "retiring" },
  "shared/app-frame.css": { ".app-content-frame": "layout" },
  "styles/app-layout.css": { ".search-box": "field" },
  "styles/attachments.css": { ".sent-image-tile": "icon" },
  "styles/catalog.css": { ".catalog-section-icon": "icon", ".catalog-item .item-icon": "icon" },
  "styles/conversation-workspace.css": {
    ".conversation-transcript::-webkit-scrollbar-thumb": "scrollbar", ".conversation-compose-box": "layer",
  },
  "styles/conversation.css": {
    ".conversation-jump-latest": "layer", ".turn-file-chip": "chip",
    ".input-attachment-chip": "chip", ".conversation-composer": "layer",
  },
  "styles/desktop-shell.css": {
    ".desktop-fatal-card": "layout", ".desktop-onboarding-card": "layout", ".desktop-settings-modal": "dialog",
    ".desktop-cloud-overview": "layout", // Connection overview uses warning/success ink and fill together.
    ".desktop-notice-toast": "layer",
  },
  "styles/detail-modal.css": {
    ".mermaid-block": "layout", ".mermaid-block-status": "layout", // Diagram canvas and its render/error state.
  },
  "styles/device-context.css": { ".device-permission-icon": "icon" },
  "styles/home-runtime.css": { ".runtime-status-trigger": "chip", ".runtime-status-trigger-dot": "icon" },
  "styles/models.css": {
    ".models-grid .model-card": "showcase", ".models-grid .item-icon": "icon",
    ".model-showcase-provider-state > span": "chip", ".model-showcase-variant": "showcase",
    ".model-showcase-thinking-levels > span": "chip",
  },
  "styles/sessions-index.css": { ".dashboard-refresh-indicator": "layer", ".session-new-button": "field" },
  "styles/usage.css": { ".usage-chart-tooltip": "layer" },
  "styles/workbench.css": { ".workbench-keyword": "chip" },
};

function drawsBox(rule: Rule) {
  const declarations = rule.nodes.filter((node): node is Declaration => node.type === "decl");
  const has = (property: RegExp, empty: RegExp) => declarations.some(d => property.test(d.prop) && !empty.test(d.value));
  const off = /^(?:none|hidden|0(?:px)?)(?:\s|$)/i;
  return has(/^border(?:-(?:width|style))?$/, off) &&
    has(/^border(?:-[\w-]+)?-radius$/, /^(?:0(?:px)?(?:\s+|$))+$/) &&
    has(/^background(?:-color|-image)?$/, /^(?:transparent|none|rgba\(0,\s*0,\s*0,\s*0\))$/i);
}

test("feature styles draw only the listed custom boxes", () => {
  const violations: string[] = [];
  const seen: Record<string, Record<string, string>> = {};
  expect(css.length).toBeGreaterThan(30);
  for (const { file, root } of css) {
    if (file.startsWith("shared/ui/")) continue;
    root.walkRules(rule => {
      if (!drawsBox(rule)) return;
      for (const selector of rule.selectors) {
        const reason = exceptions[file]?.[selector];
        if (reason) (seen[file] ??= {})[selector] = reason;
        else violations.push(file + ":" + rule.source?.start?.line + " " + selector);
      }
    });
  }
  expect(violations).toEqual([]);
  expect(seen).toEqual(exceptions);
});
