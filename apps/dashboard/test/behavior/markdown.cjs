const { assertFocus } = require("./focus.cjs");
const assert = require("node:assert/strict");

module.exports = async ({ win, js, step, settle, waitFor, focus, key }) => {
  const resize = async (width, height) => {
    win.setContentSize(width, height);
    await waitFor(`innerWidth === ${width}`, `Markdown viewport width ${width}`);
  };
  const mount = async (surface, content) => {
    await js(`behavior.mountMarkdown(${JSON.stringify(surface)}, ${JSON.stringify(content)})`);
    await js("document.fonts.ready.then(() => undefined)");
    await settle();
    assert.equal(await js("document.querySelectorAll('.message-markdown').length"), 1);
  };
  await step('comparison tables wrap long prose within the chat column', async () => {
    const comparison = [
      '| 项目 | npx 缓存的使用方式和下载位置 | npm 全局安装 |',
      '| --- | --- | --- |',
      '| 怎么用 | `npx rea-agents@6.9.0 --version`，可以每次指定版本。 | 安装后直接运行命令。 |',
      '| 缓存 | 缓存被清理后，下次需要重新下载；不适合把缓存里的具体路径当长期配置。 | A global installation gives the command a stable location for repeated use. |',
    ].join('\n');
    for (const width of [1280, 380]) {
      await resize(width, 820);
      for (const surface of ['streaming', 'conversation']) {
        await mount(surface, comparison);
        const layout = await js(`(() => {
          const wrapper = document.querySelector('.markdown-table-scroll');
          const cells = wrapper.querySelector('tbody tr:last-child').cells;
          const text = document.createRange();
          text.selectNodeContents(cells[1]);
          return { visible: wrapper.clientWidth, full: wrapper.scrollWidth, lines: text.getClientRects().length,
            label: cells[0].clientWidth, description: cells[1].clientWidth };
        })()`);
        assert.ok(layout.visible > 0 && layout.full <= layout.visible + 1, 'all three columns fit');
        assert.ok(layout.lines > 1, 'the long description wraps within its own cell');
        if (width === 1280) assert.ok(layout.label < layout.description, 'short labels leave room for prose');
      }
    }
  });
  await step('ten-column tables stay scrollable without widening surrounding prose before turn completion', async () => {
    const prose = '测量条件与证据等级：正文应当在聊天列内自动换行。'.repeat(12);
    const header = '| 项目 | Claude 值 | 证据 | LXE 当前 | 视觉影响 | 主题 | 字号 | 平台 | 版本 | 备注 |\n' +
      '|---'.repeat(10) + '|';
    const cell = '标题的字号和行高随主题设置变化。';
    const partial = `${prose}\n\n${header}\n| 标题尺寸 | ${cell}`;
    const complete = `${partial} | 测试页 | 14px | 对照 | 浅色 | 默认 | 桌面 | 当前 | 完成 |\n\n${prose}`;
    for (const width of [1280, 380]) {
      await resize(width, 820);
      for (const theme of ['light', 'dark']) {
        await js(`document.documentElement.dataset.theme=${JSON.stringify(theme)}`);
        for (const [surface, content] of [['streaming', partial], ['streaming', complete], ['conversation', complete]]) {
          await mount(surface, content);
          const layout = await js(`(() => {
            const feed=document.querySelector('.conversation-feed'), root=document.querySelector('.message-markdown');
            const table=root.querySelector('.markdown-table-scroll'), bounds=feed.getBoundingClientRect();
            const range=document.createRange();range.selectNodeContents(root.querySelector('p'));
            return { page:document.documentElement.scrollWidth, viewport:innerWidth, feed:bounds.toJSON(),
              root:root.getBoundingClientRect().toJSON(), table:table.getBoundingClientRect().toJSON(),
              scrollWidth:table.scrollWidth, clientWidth:table.clientWidth, text:table.textContent,
              headerFill:getComputedStyle(table.querySelector('th')).backgroundColor,
              cellFill:getComputedStyle(table.querySelector('td')).backgroundColor,
              feedFill:getComputedStyle(feed).backgroundColor,
              lines:Array.from(range.getClientRects()).map(r=>({left:r.left,right:r.right})) };
          })()`);
          const context = `${surface}/${theme}/${width}: ${JSON.stringify(layout)}`;
          assert.ok(layout.text.includes(cell), 'table preserves the full streamed cell');
          assert.notEqual(layout.cellFill, 'rgba(0, 0, 0, 0)', context);
          assert.notEqual(layout.cellFill, layout.feedFill, context);
          assert.notEqual(layout.cellFill, layout.headerFill, context);
          assert.ok(layout.page <= layout.viewport + 1, context);
          assert.ok(layout.root.right <= layout.feed.right + 1 && layout.table.right <= layout.feed.right + 1, context);
          assert.ok(layout.scrollWidth > layout.clientWidth, 'wide table scrolls inside its own wrapper');
          assert.ok(layout.lines.length > 1 && layout.lines.every(r=>r.left>=layout.feed.left-1&&r.right<=layout.feed.right+1), context);
          await js("document.querySelector('.markdown-table-scroll').scrollLeft=100");
          assert.ok(await js("document.querySelector('.markdown-table-scroll').scrollLeft>0"), 'overflow is reachable, not clipped');
        }
      }
    }
    await js("document.documentElement.dataset.theme='light'");
    await resize(1280, 820);
  });
  await step('skill file picker has even section gaps and room for keyboard focus', async () => {
    await mount('skill', 'Reference paragraph.\n\n'.repeat(80));
    win.webContents.debugger.attach('1.3');
    try {
      await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
      for (const [theme, width] of [['dark', 1280], ['light', 380]]) {
        await resize(width, 820);
        await js(`document.documentElement.dataset.theme = '${theme}'`);
        await focus('.skill-detail-header-actions button');
        await key('Tab', ['shift']);
        assert.equal(await js("document.activeElement.matches('.skill-detail-modal .skill-use')"), true, theme + ': focus wraps to Use in chat');
        await key('Tab', ['shift']);
        const layout = await js(`(() => {
          const picker = document.querySelector('.skill-file-select select:focus-visible');
          if (!picker) return null;
          const viewport = picker.closest('.ui-dialog-body');
          const select = picker.getBoundingClientRect();
          const description = document.querySelector('.skill-detail-description').getBoundingClientRect();
          const body = viewport.querySelector('.skill-detail-body');
          const divider = body.getBoundingClientRect().top;
          const firstBlock = body.querySelector('.skill-markdown > :first-child').getBoundingClientRect();
          return { topGap: select.top - viewport.getBoundingClientRect().top,
            sectionGaps: [select.top - description.bottom, divider - select.bottom,
              firstBlock.top - divider - body.clientTop] };
        })()`);
        assert.ok(layout, theme + ': keyboard focus reached the picker');
        await assertFocus(js, '--focus-glow-shadow');
        assert.ok(layout.topGap >= 3, `${theme}: the 3px focus ring has only ${layout.topGap}px of clearance`);
        assert.deepEqual(layout.sectionGaps, [16, 16, 16], `${theme} at ${width}px: section gaps`);
      }
    } finally {
      win.webContents.debugger.detach();
      await resize(1280, 820);
    }
  });
  for (const surface of ["conversation", "skill"]) {
    await step(`${surface}: all six heading levels render with a readable hierarchy`, async () => {
      const content = Array.from({ length: 6 }, (_, i) => `${"#".repeat(i + 1)} Heading ${i + 1}\n\nBody ${i + 1}.`).join("\n\n");
      await mount(surface, content);
      const headings = await js(`Array.from(document.querySelectorAll('.message-markdown :is(h1,h2,h3,h4,h5,h6)')).map(el => ({
        tag: el.tagName, text: el.textContent, body: el.nextElementSibling.textContent,
        size: parseFloat(getComputedStyle(el).fontSize), bodySize: parseFloat(getComputedStyle(el.nextElementSibling).fontSize),
        height: el.getBoundingClientRect().height, bottom: el.getBoundingClientRect().bottom,
        bodyTop: el.nextElementSibling.getBoundingClientRect().top,
      }))`);
      assert.deepEqual(headings.map(h => [h.tag, h.text, h.body]),
        Array.from({ length: 6 }, (_, i) => [`H${i + 1}`, `Heading ${i + 1}`, `Body ${i + 1}.`]));
      if (surface === "conversation") {
        assert.deepEqual(headings.map(h => h.size), [22, 18, 15, 15, 14, 14]);
        assert.equal(headings[0].bodySize, 15);
        for (const [lang, expected] of [["zh-CN", "24px"], ["en", "22.5px"]]) {
          const lineHeight = await js(`(() => {
            document.documentElement.lang = ${JSON.stringify(lang)};
            return getComputedStyle(document.querySelector('.message-markdown p')).lineHeight;
          })()`);
          assert.equal(lineHeight, expected);
        }
      }
      for (const [index, heading] of headings.entries()) {
        assert.ok(heading.height > 0, `${heading.tag} is rendered`);
        if (surface === "skill") assert.ok(heading.size >= heading.bodySize, `${heading.tag} is not smaller than its body`);
        if (index) assert.ok(heading.size <= headings[index - 1].size, "heading sizes follow their semantic hierarchy");
        assert.ok(heading.bodyTop >= heading.bottom - 1, "heading does not overlap the following paragraph");
      }
      assert.ok(headings[0].size > headings[0].bodySize, "H1 remains visually distinct from body text");
    });

    await step(`${surface}: quotes preserve paragraphs, emphasis and nested quotation`, async () => {
      await mount(surface, "Before the quote.\n\n> First **important** paragraph.\n>\n> Second paragraph.\n>\n>> Nested quotation.\n\nAfter the quote.");
      const quote = await js(`(() => {
        const root = document.querySelector('.message-markdown');
        const el = root.querySelector('blockquote');
        return { paragraphs: Array.from(el.querySelectorAll(':scope > p')).map(p => p.textContent),
          emphasis: el.querySelector('strong')?.textContent, nested: el.querySelector(':scope > blockquote > p')?.textContent,
          before: el.previousElementSibling.textContent, after: el.nextElementSibling.textContent,
          top: el.getBoundingClientRect().top, bottom: el.getBoundingClientRect().bottom,
          beforeBottom: el.previousElementSibling.getBoundingClientRect().bottom,
          afterTop: el.nextElementSibling.getBoundingClientRect().top };
      })()`);
      assert.deepEqual(quote.paragraphs, ["First important paragraph.", "Second paragraph."]);
      assert.equal(quote.emphasis, "important");
      assert.equal(quote.nested, "Nested quotation.");
      assert.equal(quote.before, "Before the quote.");
      assert.equal(quote.after, "After the quote.");
      assert.ok(quote.bottom > quote.top, "quote is rendered");
      assert.ok(quote.top >= quote.beforeBottom - 1 && quote.afterTop >= quote.bottom - 1,
        `quote does not overlap adjacent paragraphs: ${JSON.stringify(quote)}`);
    });

    await step(`${surface}: long headings and quotes wrap within the available width`, async () => {
      const heading = "LongHeading".repeat(36);
      const paragraph = "长引用内容".repeat(30) + "UnbrokenQuotedWord".repeat(35);
      // Desktop default and minimum content viewports; no exact aesthetic spacing.
      for (const [width, height] of [[1280, 820], [960, 640]]) {
        await resize(width, height);
        await mount(surface, `## ${heading}\n\n> ${paragraph}`);
        const layout = await js(`(() => {
          const root = document.querySelector('.message-markdown');
          const bounds = root.getBoundingClientRect();
          return { viewport: innerWidth, left: bounds.left, right: bounds.right,
            width: root.clientWidth, scrollWidth: root.scrollWidth,
            pageWidth: document.documentElement.clientWidth, pageScrollWidth: document.documentElement.scrollWidth,
            blocks: Array.from(root.querySelectorAll('h2, blockquote p')).map(el => {
              const range = document.createRange(); range.selectNodeContents(el);
              return { text: el.textContent, height: el.getBoundingClientRect().height,
                lineHeight: parseFloat(getComputedStyle(el).lineHeight),
                rects: Array.from(range.getClientRects()).map(r => ({ left: r.left, right: r.right })) };
            }) };
        })()`);
        const context = `${surface} at ${width}x${height}: ${JSON.stringify(layout)}`;
        assert.equal(layout.viewport, width, "requested viewport was applied");
        assert.deepEqual(layout.blocks.map(block => block.text), [heading, paragraph], "long text is preserved in full");
        assert.ok(layout.width > 0 && layout.left >= -1 && layout.right <= layout.viewport + 1, context);
        assert.ok(layout.scrollWidth <= layout.width + 1, context);
        assert.ok(layout.pageScrollWidth <= layout.pageWidth + 1, context);
        for (const block of layout.blocks) {
          assert.ok(block.height > block.lineHeight * 1.5 && block.rects.length > 1, "long text wraps onto multiple lines");
          // Text ranges catch clipping too: overflow:hidden alone must not pass.
          assert.ok(block.rects.every(rect => rect.left >= layout.left - 1 && rect.right <= layout.right + 1), context);
        }
      }
    });
  }
};
