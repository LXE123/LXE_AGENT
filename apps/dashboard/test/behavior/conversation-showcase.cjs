// Exercise the real conversation feed in both themes. Full-window visual review is optional.
const assert = require("node:assert/strict");
const { mkdirSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { assertFocus } = require("./focus.cjs");

module.exports = async ({ win, js, step, load, waitFor, click, realClick, key, focus, settle }) => {
  const dir = process.env.LXE_SHOWCASE_CAPTURE_DIR;
  const scroll = async where => {
    await js(`(() => { const el = document.querySelector('.conversation-transcript');
      el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -50 }));
      el.scrollTop = ${where === "top" ? 0 : where === "bottom" ? "el.scrollHeight" : "el.scrollHeight * " + where}; })()`);
    await settle();
  };
  const capture = async (prefix, positions) => {
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    for (const where of positions) {
      await scroll(where);
      writeFileSync(join(dir, `${prefix}-${where}.png`), (await win.webContents.capturePage()).toPNG());
    }
  };
  const expand = async selector => {
    await js(`document.querySelectorAll(${JSON.stringify(selector)}).forEach(button => button.click())`);
    await settle();
  };
  const checkCopy = async (block, label, suffix = "") => {
    const selector = block + " + button.ui-icon-button";
    const before = await js(`(() => {
      const button = document.querySelector(${JSON.stringify(selector)});
      const code = document.querySelector(${JSON.stringify(block)}).querySelector('code');
      return { label: button.ariaLabel, width: button.getBoundingClientRect().width,
        padding: parseFloat(getComputedStyle(code).paddingRight), code: code.textContent };
    })()`);
    assert.equal(before.label, label);
    assert.ok(before.width > 0 && before.padding >= before.width, `${block}: padding ${before.padding}, button ${before.width}`);
    // The button shows only while the pointer is over the block (keyboard focus is checked below).
    const opacity = `getComputedStyle(document.querySelector(${JSON.stringify(selector)})).opacity`;
    win.webContents.sendInputEvent({ type: "mouseMove", x: 0, y: 0 });
    await waitFor(`${opacity} === "0"`, `${block}: copy button hidden without hover`);
    const point = await js(`(() => { const el = document.querySelector(${JSON.stringify(block)}); el.scrollIntoView({ block: "nearest" }); const r = el.getBoundingClientRect(); return { x: Math.round(r.x + 20), y: Math.round(r.y + r.height / 2) }; })()`);
    win.webContents.sendInputEvent({ type: "mouseMove", ...point });
    await waitFor(`${opacity} === "1"`, `${block}: copy button shown on hover`);
    await realClick(selector);
    assert.equal(await js("window.copiedOutput"), before.code + suffix);
    assert.equal(await js(`document.querySelector(${JSON.stringify(selector)}).ariaLabel`), "已复制");
    assert.equal(await js("window.copyClickBubbled"), false);
  };
  const retry = '.tool-op:has(> .tool-op-summary .tool-op-argument[title^="uv run python"])';
  const positions = ["top", 0.2, 0.4, 0.6, 0.8, "bottom"];
  for (const theme of ["light", "dark"]) {
    await step(`${theme}: conversation tool details, inline code and copy buttons`, async () => {
      await load(`?app=1&workspaces=1&section=sessions&showcase=1&language=zh&theme=${theme}`);
      const row = '[data-session-id="Default chat"] .session-index-open';
      await click(row);
      await waitFor("document.querySelector('.conversation-feed')?.innerText.includes('其余 5 条各不相同')", "showcase answer");
      assert.equal(await js("document.documentElement.dataset.theme"), theme);
      assert.ok(await js("document.querySelector('.conversation-feed').innerText.includes('退货汇总.xlsx')"));
      await capture(`${theme}-collapsed`, positions);
      await scroll("top");
      const inline = await js(`(() => {
        const code = document.querySelector('.response-final-answer .message-markdown code:not(pre code)');
        const probe = code.parentElement.appendChild(document.createElement('span'));
        probe.style.color = 'var(--text)';
        const style = getComputedStyle(code);
        const values = { color: style.color, expected: getComputedStyle(probe).color, border: style.borderWidth };
        probe.remove();
        return values;
      })()`);
      assert.equal(inline.color, inline.expected);
      assert.equal(inline.border, "0px");
      await js(`Object.defineProperty(navigator, 'clipboard', { configurable: true,
        value: { writeText: async text => { window.copiedOutput = text; } } });
        window.copyClickBubbled = false;
        document.addEventListener('click', event => {
          if (event.target.closest('.code-block-copy')) window.copyClickBubbled = true;
        });`);
      const fence = '.response-final-answer .message-markdown pre.language-python';
      await waitFor(`!!document.querySelector('${fence} .hljs-keyword')`, "highlighted Python fence");
      await checkCopy(fence, "复制代码");
      assert.equal(await js("!!document.querySelector('.selection-quote')"), false);

      assert.equal(await js("document.querySelectorAll('.conversation-process-toggle, .live-progress-status').length"), 0);
      await scroll("top");
      const group = '[data-conversation-row="tool-batch:showcase-1:1"] .tool-batch-toggle';
      await waitFor(`document.querySelector('${group}')?.getAttribute('aria-expanded') === 'false'`, "folded group in history");
      assert.equal(await js(`document.querySelector('${group} .tool-batch-copy').textContent`), "读取 orders.csv，运行 1 条命令");
      assert.equal(await js(`document.querySelector('${group} .tool-batch-failures').textContent`), "1 项失败");
      await expand('.tool-batch-toggle[aria-expanded="false"]');
      await capture(`${theme}-expanded`, positions);
      await scroll("top");
      const thought = '[data-conversation-row="showcase-1:1"]';
      const card = thought + " .thinking-card";
      await waitFor(`Boolean(document.querySelector('${card} .thinking-summary[aria-expanded=false]'))`, "folded thinking in history");
      assert.deepEqual(await js(`Array.from(document.querySelectorAll('${card} .thinking-summary .process-summary-line > span'), el => el.textContent)`),
        ["先核对订单号和退货状态，避免同一笔订单被重复统计。 再按 SKU 汇总退货数量和原因。"]);
      assert.ok(await js(`(() => {
        const first = document.querySelector('${card}'), next = document.querySelector('.tool-op-list');
        return Math.abs(first.getBoundingClientRect().bottom - next.getBoundingClientRect().top) < 1 &&
          first.querySelector('button').offsetHeight === next.querySelector('button').offsetHeight;
      })()`), "thinking joins the first tool at the same row height");
      await click(card + " .thinking-summary");
      assert.equal(await js(`document.querySelector('${card} .thinking-summary').getAttribute('aria-label')`), "思考");
      assert.equal(await js(`document.querySelector('${card} .thinking-summary .thinking-name')`), null);
      assert.equal(await js(`document.querySelectorAll('${card} .process-thinking-text').length`), 2);
      assert.equal(await js(`document.querySelector('${card} .thinking-summary').getAttribute('aria-expanded')`), "true");
      assert.equal(await js(`document.querySelector('${card} .thinking-summary svg')`), null);
      await capture(`${theme}-thinking`, ["top"]);
      for (const where of ["top", 0.2, 0.4]) {
        await scroll(where);
        await expand('.tool-batch-toggle[aria-expanded="false"]');
        await expand(`.tool-op.state-error > .tool-op-summary[aria-expanded="false"], ${retry} > .tool-op-summary[aria-expanded="false"], .thinking-summary[aria-expanded="false"]`);
      }
      await capture(`${theme}-detail`, ["top", 0.15, 0.3, 0.45]);
      await scroll("top");
      const details = await js(`(() => {
        const row = document.querySelector('.tool-op.state-error');
        const body = row.querySelector('.tool-op-body');
        const argument = row.querySelector('.tool-op-argument');
        const probe = body.appendChild(document.createElement('span'));
        probe.style.color = 'var(--danger)';
        probe.style.backgroundColor = 'var(--danger-soft)';
        const result = body.querySelector('.tool-result-full');
        const borders = selector => Array.from(document.querySelectorAll(selector), el => getComputedStyle(el).borderTopWidth);
        const values = { lists: borders('.process-card.tool-op-list'), rows: borders('.tool-op'),
          name: getComputedStyle(row.querySelector('.tool-op-name')).color, danger: getComputedStyle(probe).color,
          backgrounds: [body, result].map(el => getComputedStyle(el).backgroundColor), dangerSoft: getComputedStyle(probe).backgroundColor,
          command: argument.textContent, title: argument.title, body: body.textContent,
          output: result.textContent, chip: body.querySelector('.tool-call-chip-key')?.textContent,
          hasId: !!document.querySelector('.tool-call-id') };
        probe.remove();
        return values;
      })()`);
      // Grouped calls share an outline. Individual rows add no lines of their own.
      assert.ok(details.lists.length > 0 && details.rows.length > 0);
      for (const width of details.lists) assert.equal(width, "1px");
      for (const width of details.rows) assert.equal(width, "0px");
      assert.equal(details.name, details.danger);
      for (const background of details.backgrounds) {
        assert.notEqual(background, details.dangerSoft);
        assert.equal(background, "rgba(0, 0, 0, 0)");
      }
      assert.equal(details.command, "python scripts/return_rate.py --month 2026-11");
      assert.equal(details.title, details.command);
      assert.equal(details.body.includes(details.command), false);
      assert.equal(details.chip, "cwd");
      assert.match(details.output, /ModuleNotFoundError: No module named 'pandas'/);
      assert.equal(details.hasId, false);
      await checkCopy(".tool-op.state-error .tool-result-full", "复制结果", "\n" + JSON.stringify([{ exit_code: 1 }], null, 2));

      const command = retry + " .tool-call-args pre.language-bash";
      const summary = retry + " > .tool-op-summary";
      win.webContents.debugger.attach("1.3");
      try {
        await win.webContents.debugger.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true });
        await focus(summary);
        await key("Tab");
        assert.equal(await js(`document.activeElement.matches('${command} + .ui-icon-button')`), true);
        await assertFocus(js, "--focus-shadow");
        // Keyboard focus shows the hover-only copy button without a pointer.
        await waitFor(`getComputedStyle(document.activeElement).opacity === "1"`, "copy button shown on keyboard focus");
        await js("document.activeElement.blur()");
      } finally {
        win.webContents.debugger.detach();
      }
      await checkCopy(command, "复制代码");
      assert.equal(await js(`document.querySelector('${summary}').getAttribute('aria-expanded')`), "true");
    });
  }
};
