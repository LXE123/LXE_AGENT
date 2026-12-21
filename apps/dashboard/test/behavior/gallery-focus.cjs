const assert = require("node:assert/strict");
const { mkdirSync, writeFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { assertFocus } = require("./focus.cjs");

module.exports = async function checkFocus({ win, js, theme, tabTo, click, key, settle, themeColor, measure }) {
  const outer = "--focus-shadow", inset = "--focus-shadow-inset", border = "--focus-glow-shadow";
  const ratios = {};
  async function capture(name, selector) {
    if (!process.env.LXE_FOCUS_CAPTURE_DIR) return;
    const rect = await js(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      el.scrollIntoView({ block: "center", inline: "nearest" });
      const r = el.getBoundingClientRect();
      const x = Math.max(0, Math.floor(r.left - 16)), y = Math.max(0, Math.floor(r.top - 16));
      return { x, y, width: Math.min(innerWidth, Math.ceil(r.right + 16)) - x,
        height: Math.min(innerHeight, Math.ceil(r.bottom + 16)) - y };
    })()`);
    await settle();
    const image = await win.webContents.capturePage(rect);
    assert.ok(!image.isEmpty(), name);
    const dir = resolve(process.env.LXE_FOCUS_CAPTURE_DIR, theme);
    mkdirSync(dir, { recursive: true });
    writeFileSync(resolve(dir, name + ".png"), image.toPNG());
  }
  // Composite the rendered background planes back to front, including the
  // translucent field on the panel. Canvas converts CSS colors to sRGB.
  async function contrast(token, selector) {
    const ratio = await js(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      const style = getComputedStyle(el);
      const probe = el.parentElement.appendChild(document.createElement("span"));
      probe.style.color = style.getPropertyValue(${JSON.stringify(token)});
      const plane = getComputedStyle(probe).color;
      probe.remove();
      if (plane !== style.backgroundColor) throw Error("Expected " + plane + " plane on " + el.className + ", got " + style.backgroundColor);
      const ctx = document.createElement("canvas").getContext("2d", {willReadFrequently: true});
      const fill = color => { ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1); };
      const luminance = () => {
        const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
        if (a !== 255) throw Error("Unresolved background alpha " + a);
        const linear = n => (n /= 255) <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
        return .2126 * linear(r) + .7152 * linear(g) + .0722 * linear(b);
      };
      const planes = [];
      for (let p = el; p; p = p.parentElement) planes.unshift(getComputedStyle(p).backgroundColor);
      planes.forEach(fill);
      const bg = luminance();
      fill(getComputedStyle(document.activeElement).getPropertyValue("--focus-color"));
      const fg = luminance();
      return (Math.max(fg, bg) + .05) / (Math.min(fg, bg) + .05);
    })()`);
    assert.ok(ratio >= 3, theme + " " + token + " " + ratio);
    ratios[token] = ratio;
  }
  const cases = [
    { name: "primary", target: '[data-variant="primary"]', token: outer, frame: ".gallery-choice-row", contrastPlane: ["--surface", ".gallery-focus .ui-panel"] },
    { name: "secondary", target: '[data-variant="secondary"]', token: border },
    { name: "icon", target: ".ui-icon-button", token: outer, frame: ".gallery-choice-row" },
    { name: "danger-soft", target: '#focus-danger [data-variant="danger-soft"]', token: "--focus-danger-shadow", frame: "#focus-danger" },
    { name: "danger", target: '#focus-danger [data-variant="danger"]', token: "--focus-danger-shadow", frame: "#focus-danger" },
    { name: "danger-icon", target: "#focus-danger .ui-icon-button", token: "--focus-danger-shadow", frame: "#focus-danger" },
    { name: "ghost", target: '.gallery-focus > div > [data-variant="ghost"]', token: outer, contrastPlane: ["--bg", ".gallery-focus"] },
    { name: "input", target: ".ui-input", token: border, frame: ".gallery-focus .ui-field", contrastPlane: ["--field", ".ui-input"] },
    { name: "select", target: ".ui-select-control", token: border, frame: ".ui-field:has(select)" },
    { name: "select-button", target: ".ui-select-button", token: border },
    { name: "checkbox", target: ".ui-check-input", token: border, frame: ".gallery-choice-row:has(.ui-check)" },
    { name: "switch", target: ".ui-switch-input", token: border, frame: ".gallery-choice-row:has(.ui-switch)" },
    { name: "chip", target: ".ui-chip-input", token: border, frame: ".gallery-choice-row:has(.ui-chip)", painted: ".ui-chip-body" },
    { name: "segment", target: ".ui-segment-input:checked", token: border, frame: ".ui-segmented", painted: ".ui-segment-input:checked + span", state: "var(--shadow-sm)" },
    { name: "question-option", target: ".user-question-option input", token: inset, frame: ".user-question-card", painted: ".user-question-option" },
    { name: "other-answer", target: ".user-question-custom textarea", token: border, frame: ".user-question-panel" },
    { name: "rail", target: ".navigation-rail-button", token: outer, frame: ".navigation-rail-list", contrastPlane: ["--app-chrome-bg", ".app-navigation"] },
    { name: "session", target: ".session-index-open", token: inset, frame: ".gallery-sidebar", contrastPlane: ["--sidebar-bg", ".gallery-sidebar"] },
    { name: "tab", target: ".ui-tab-item", token: inset, frame: ".ui-tabs" },
    { name: "card", target: ".ui-card-link", token: outer, frame: ".ui-card", painted: ".ui-card" },
    { name: "toolbar", target: ".browser-toolbar-reload", token: outer, frame: ".browser-toolbar" },
    { name: "address", target: ".browser-toolbar input", token: outer, frame: ".browser-toolbar" },
    { name: "table", target: ".ui-table-scroll", token: inset },
  ];
  for (const { name, target, token, frame, contrastPlane, painted, state } of cases) {
    await tabTo(target);
    await assertFocus(js, token, painted, state);
    if (contrastPlane) await contrast(...contrastPlane);
    if (name === "question-option") {
      await key("Space");
      await assertFocus(js, inset, '.user-question-option[data-selected="true"]', "inset 0 0 0 1px var(--accent)");
    }
    if (["primary", "danger-soft", "danger", "select", "tab"].includes(name)) {
      // Chromium suppresses shadows and maps the transparent outline to system ink.
      const media = win.webContents.debugger;
      await media.sendCommand("Emulation.setEmulatedMedia", { features: [{ name: "forced-colors", value: "active" }] });
      try {
        const fallback = await js(`(() => { const s = getComputedStyle(document.activeElement);
          return [s.boxShadow, s.outlineStyle, s.outlineWidth, s.outlineColor, s.outlineOffset]; })()`);
        assert.deepEqual(fallback.slice(0, 3), ["none", "solid", "1px"]);
        assert.notEqual(fallback[3], "rgba(0, 0, 0, 0)");
        assert.equal(fallback[4], token === inset ? "-1px" : "0px");
      } finally { await media.sendCommand("Emulation.setEmulatedMedia", { features: [] }); }
      await settle();
    }
    await capture(name, frame || target);
    if (name === "select-button") {
      await key("Down");
      assert.ok(await js(`document.activeElement.matches('[role=menuitemradio]:focus-visible') &&
        getComputedStyle(document.activeElement).boxShadow === "none" &&
        getComputedStyle(document.activeElement).backgroundColor !== "rgba(0, 0, 0, 0)"`));
      await key("Escape");
    }
    if (name === "other-answer") {
      const dimensions = () => js(`(() => {
        const el = document.activeElement, option = document.querySelector(".user-question-option-copy strong");
        return [el.offsetHeight, getComputedStyle(el).fontSize, getComputedStyle(option).fontSize];
      })()`);
      assert.deepEqual(await dimensions(), [28, "12px", "12px"]);
      await win.webContents.insertText("第一行\n第二行"); await settle();
      assert.deepEqual(await dimensions(), [46, "12px", "12px"]);
      await win.webContents.insertText("\n更多".repeat(12)); await settle();
      assert.equal((await dimensions())[0], 120);
      win.webContents.selectAll(); await key("Backspace");
      assert.equal((await dimensions())[0], 28);
    }
  }
  await tabTo("#focus-dialog");
  await key("Enter");
  await tabTo("dialog .ui-icon-button");
  await assertFocus(js, outer);
  await key("Enter");
  assert.ok(await js('!document.querySelector("dialog:modal")'));
  for (const variant of ["primary", "danger-soft", "danger"]) {
    await click(`[data-variant="${variant}"]`);
    assert.ok(await js(`document.activeElement.matches('[data-variant="${variant}"]:not(:focus-visible)') && getComputedStyle(document.activeElement).boxShadow === "none"`));
  }
  const solid = await themeColor("--danger-fill");
  assert.equal((await measure("#focus-danger [data-variant=danger]")).background, await themeColor("--danger-fill-hover"));
  await click('[data-variant="primary"]');
  assert.equal((await measure("#focus-danger [data-variant=danger]")).background, solid);
  const tint = (await measure("#focus-danger [data-variant=danger-soft]")).background;
  assert.notEqual(tint, solid);
  assert.notEqual(tint, "rgba(0, 0, 0, 0)");
  assert.equal((await measure("#focus-danger :disabled")).background, await themeColor("--fill"));
  const red = await themeColor("--danger");
  assert.deepEqual(await js(`[...document.querySelectorAll("#focus-danger button")].map(el => getComputedStyle(el).color)`),
    [red, await themeColor("--text-on-danger"), red, await themeColor("--text-disabled")]);
  await click(".ui-input");
  await assertFocus(js, border);
  // An invalid field keeps its error colour while focused, so it never turns back to accent mid-correction.
  await js('document.querySelector(".ui-input").setAttribute("aria-invalid", "true")');
  await assertFocus(js, "--focus-invalid-glow-shadow");
  assert.notEqual(await js(`(() => { const s = getComputedStyle(document.activeElement);
    return s.getPropertyValue("--focus-invalid-color") === s.getPropertyValue("--focus-color"); })()`), true);
  await js('document.querySelector(".ui-input").removeAttribute("aria-invalid")');
  return ratios;
};
