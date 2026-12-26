const assert = require("node:assert/strict");
const { mkdirSync, writeFileSync } = require("node:fs");
const { resolve } = require("node:path");

// Exercise the same open layer against each theme's resolved shadow.
async function checkBorderlessLayer(win, selector, name) {
  const js = code => win.webContents.executeJavaScript(code);
  const captureDir = process.env.LXE_BORDERLESS_CAPTURE_DIR;
  const originalTheme = await js("document.documentElement.getAttribute('data-theme')");
  try {
    for (const theme of ["light", "dark"]) {
      const layer = await js(`(async () => {
        document.documentElement.dataset.theme = ${JSON.stringify(theme)};
        // Computed styles and bounds force layout. Occluded windows may never paint a frame.
        if (${Boolean(captureDir)}) await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const el = document.querySelector(${JSON.stringify(selector)});
        const style = getComputedStyle(el);
        const probe = el.appendChild(document.createElement("span"));
        probe.hidden = true;
        probe.style.boxShadow = "var(--shadow-md)";
        const expected = getComputedStyle(probe).boxShadow;
        probe.remove();
        const r = el.getBoundingClientRect();
        const x = Math.max(0, Math.floor(r.left - 16)), y = Math.max(0, Math.floor(r.top - 16));
        return { visible: r.width > 0 && r.height > 0, border: style.borderTopWidth, shadow: style.boxShadow, expected,
          clip: { x, y, width: Math.min(innerWidth, Math.ceil(r.right + 16)) - x,
            height: Math.min(innerHeight, Math.ceil(r.bottom + 16)) - y } };
      })()`);
      const label = theme + " " + selector;
      assert.ok(layer.visible, label);
      assert.equal(layer.border, "0px", label);
      assert.notEqual(layer.expected, "none", label + " --shadow-md");
      assert.equal(layer.shadow, layer.expected, label);
      if (captureDir) {
        const image = await win.webContents.capturePage(layer.clip);
        assert.ok(!image.isEmpty(), label);
        const dir = resolve(captureDir, theme);
        mkdirSync(dir, { recursive: true });
        writeFileSync(resolve(dir, name + ".png"), image.toPNG());
      }
    }
  } finally {
    await js(originalTheme === null ? "delete document.documentElement.dataset.theme"
      : `document.documentElement.dataset.theme = ${JSON.stringify(originalTheme)}`);
  }
}

module.exports = { checkBorderlessLayer };
