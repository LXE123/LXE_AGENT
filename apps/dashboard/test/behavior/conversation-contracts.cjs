const assert = require('node:assert/strict');
const observeMotion = require("./observe-motion.cjs");
const setAnimations = require("./set-animations.cjs");
const { checkBorderlessLayer } = require('./borderless-layers.cjs');
module.exports = async ({suite,win,url,js,step,load,waitFor,click,realClick,key,focus,settle,state}) => {
  const textClick = async text => { await js(`Array.from(document.querySelectorAll('button')).find(e=>e.textContent===${JSON.stringify(text)}).click()`); await settle(); };
  if (suite === 'conversation-window') {
    await step('a steering bubble stays in place when activity arrives before the send receipt', async () => {
      await win.loadURL(new URL('../features/sessions/window-fixture.html?steering', url).href);
      const selector = '[data-conversation-row="user:followup"]';
      await waitFor(`Boolean(document.querySelector('${selector}'))`, 'pending follow-up');
      await js(`window.followup = document.querySelector('${selector}'); document.fonts.ready`);
      await settle();
      for (const stage of ['activity', 'receipt', 'reply', 'history']) {
        await textClick(stage);
        const waiting = stage === 'activity' || stage === 'receipt';
        assert.equal(await js(`document.querySelectorAll('${selector}').length`), 1, `${stage}: one follow-up`);
        assert.ok(await js('followup.isConnected'), `${stage}: original bubble retained`);
        assert.equal(await js("!!followup.querySelector('.optimistic-message-state')"), waiting, `${stage}: delivery status`);
        assert.equal(await js('followup.nextElementSibling.dataset.conversationRow'), waiting ? 'status:turn' : 'review', `${stage}: follow-up precedes the response`);
        await waitFor(`(() => {
          const box = followup.getBoundingClientRect();
          return Math.abs(box.top - followup.previousElementSibling.getBoundingClientRect().bottom) <= 1
            && Math.abs(followup.nextElementSibling.getBoundingClientRect().top - box.bottom) <= 1;
        })()`, `${stage}: no gap or overlap after virtual rows are measured`);
      }
    });
    await step('long user messages fold by rendered height and keep the full text available', async () => {
      await win.loadURL(new URL('../features/sessions/process-fixture.html', url).href);
      const preview = "document.querySelector('.user-message-preview')";
      const toggle = '.user-message-toggle';
      await waitFor(`Boolean(${preview})`, 'user message');
      assert.equal(await js(`${preview}.parentElement.querySelector('button')`), null);
      await textClick('Complete');
      await textClick('Toggle long user');
      await textClick('Toggle narrow column');
      await waitFor(`Boolean(${preview}.dataset.truncated)`, 'wrapped message is collapsed');
      const fullText = await js(`${preview}.textContent`);
      const collapsedHeight = await js(`${preview}.clientHeight`);
      await js("Object.defineProperty(navigator, 'clipboard', { configurable:true, value:{writeText:async text=>{window.copiedText=text}} })");
      await click('.message-meta.role-user .message-meta-copy');
      assert.equal(await js('window.copiedText'), fullText);
      for (const theme of ['light', 'dark']) {
        await js(`document.documentElement.dataset.theme = '${theme}'`);
        assert.equal(await js(`getComputedStyle(${preview}.closest('.message-card.role-user')).borderWidth`), '0px');
        assert.match(await js(`getComputedStyle(${preview}).maskImage`), /linear-gradient/);
        await focus(toggle);
        await key('Enter');
        assert.equal(await js(`document.querySelector('${toggle}').getAttribute('aria-expanded')`), 'true');
        assert.ok(await js(`${preview}.clientHeight`) > collapsedHeight);
        assert.equal(await js(`getComputedStyle(${preview}).maskImage`), 'none');
        assert.ok(await js("Boolean(document.querySelector('.conversation-jump-latest'))"), 'reading suspends follow');
        await key('Enter');
        assert.equal(await js(`${preview}.clientHeight`), collapsedHeight);
      }
      await textClick('Toggle narrow column');
      await waitFor(`!document.querySelector('${toggle}')`, 'wider text fits without a toggle');
      await textClick('Toggle narrow column');
      await textClick('Toggle attachment');
      await waitFor(`Boolean(${preview}.dataset.truncated)`, 'attachment caption folds');
      assert.ok(await js(`!document.querySelector('.sent-attachments').closest('.user-message-preview')`));
    });
    await step('step groups follow execution, show failures and preserve a live preview while folded', async () => {
      await win.loadURL(new URL('../features/sessions/process-fixture.html', url).href);
      const group = '[data-conversation-row="tool-batch:tool:t:c"] .tool-batch-toggle';
      const header = `document.querySelector('${group}')`;
      const tools = "document.querySelectorAll('.tool-op-list').length";
      await waitFor(`${header}?.getAttribute('aria-expanded') === 'false'`, 'finished mixed steps folded');
      assert.equal(await js(`${header}.textContent`), '读取 example.ts');
      await textClick('Append tool calls');
      await waitFor(`${header}.getAttribute('aria-expanded') === 'true' && ${tools} === 3`, 'running steps open');
      assert.equal(await js(`${header}.textContent`), '读取 example.ts，写入 notes.md，另 1 项');
      await textClick('Finish tool calls');
      await waitFor(`${header}.getAttribute('aria-expanded') === 'false' && ${tools} === 0`, 'settled steps fold');
      assert.equal(await js(`${header}.querySelector('.tool-batch-failures').textContent`), '1 项失败');
      await textClick('Show thinking between calls');
      const live = '[data-conversation-row="next:0"] .thinking-preview';
      await waitFor(`!!document.querySelector('${live}') && ${tools} === 3`, 'thought reopens group');
      await focus(group);
      await key('Enter');
      assert.equal(await js(tools), 0);
      assert.equal(await js(`document.querySelector('${live}').textContent`), 'Checking a detail.');
      await textClick('Continue thinking');
      await waitFor(`!document.querySelector('${live}') && ${tools} === 0`, 'settled thought folded with tools');
      await textClick('Toggle narrow column');
      // Measure the resting layout. A rotating chevron temporarily has a wider bounding box.
      await waitFor(`document.querySelector('#root > div')?.clientWidth === 390
        && ${header}.querySelector('svg')?.getAnimations().length === 0`, 'narrow column and disclosure settled');
      assert.ok(await js(`(() => {
        const button = ${header}, line = button.querySelector('.tool-batch-copy');
        const icon = button.querySelector('svg'), error = button.querySelector('.tool-batch-failures');
        return button.scrollWidth <= button.clientWidth && icon.getBoundingClientRect().right <= button.getBoundingClientRect().right + 1
          && error.getBoundingClientRect().right <= icon.getBoundingClientRect().left
          && (line.scrollWidth <= line.clientWidth || getComputedStyle(line.firstElementChild).maskImage.includes('linear-gradient'));
      })()`), 'failure count and disclosure stay on screen');
      const checkArrow = await observeMotion(js, [[group + ' > svg', 'transform']]);
      await click(group);
      await waitFor(`${tools} === 3`, 'reopened group');
      await checkArrow();
      await textClick('Complete');
      assert.equal(await js(`${header}.getAttribute('aria-expanded')`), 'true', 'manual choice survives completion');
      assert.equal(await js("document.querySelectorAll('.conversation-process-toggle, .live-progress-status').length"), 0);
      const footer = "document.querySelector('.answer-footer .message-meta')";
      const timestamp = await js(`${footer}.querySelector('time').textContent`);
      assert.ok(timestamp);
      assert.equal(await js(`${footer}.textContent`), timestamp);
      await textClick('Fail');
      assert.equal(await js("document.querySelector('.live-progress-status.state-error .live-progress-elapsed').textContent"), '1h2m3s');
      assert.equal(await js(`${footer}.textContent`), timestamp);
    });
    await step('a single live title follows the latest group, message and next thought', async () => {
      await win.loadURL(new URL('../features/sessions/process-fixture.html?toolAnswer=progress', url).href);
      const title = "document.querySelector('.live-progress-status')";
      const group = '[data-conversation-row="tool-batch:plan"] .tool-batch-toggle';
      await waitFor(`document.querySelector('${group}[aria-expanded=true] .brand-mark')`, 'live group open');
      const animate = await js("!document.hidden && document.documentElement.dataset.motion === 'on'");
      const motion = `${title}.querySelector('.brand-mark').getAnimations()`;
      const checkProgress = async label => {
        assert.equal(await js("document.querySelectorAll('.live-progress-status').length"), 1);
        assert.equal(await js(`${title}.querySelector('.live-progress-label').textContent`), label);
        assert.match(await js(`${title}.querySelector('[role=timer]').textContent`), /^1m[3-5]\ds$/, 'keeps the original turn start');
        assert.ok(await js(`(() => {
          const status = ${title}, mark = status.querySelector('.progress-companion').getBoundingClientRect();
          const text = status.querySelector('.live-progress-label').getBoundingClientRect();
          return Math.abs(mark.top + mark.height/2 - text.top - text.height/2) <= 1
            && mark.right < text.left && status.scrollWidth <= status.clientWidth + 1;
        })()`), 'the small mark and label align without overflow');
        if (animate) {
          await waitFor(`${motion}[0]?.playState === 'running'`, 'working companion in view');
          assert.ok(await js(`${motion}.length === 1 && ${motion}[0].effect.getTiming().iterations === Infinity
            && ${motion}[0].startTime === 0`), 'one continuous cycle follows the document clock across progress rows');
          assert.ok(await js(`(() => {
            const {duration, easing} = ${motion}[0].effect.getTiming();
            const steps = Number(easing.match(/^steps\\((\\d+)/)?.[1]);
            return Math.abs(steps * 1000 / duration - 24) < 0.001;
          })()`), 'the vector moves at 24 steps per second');
        } else assert.equal(await js(`${motion}.length`), 0);
      };
      await checkProgress('正在写入 pelican.svg');
      if (animate && !await js("matchMedia('(forced-colors: active)').matches")) {
        await setAnimations(js, false);
        await waitFor(`${motion}.length === 0 && !${title}.querySelector('.progress-sweep').getAnimations({subtree:true}).length`, 'live animations stopped');
        assert.equal(await js(`${title}.querySelector('.live-progress-label').textContent`), '正在写入 pelican.svg');
        assert.equal(await js(`getComputedStyle(${title}.querySelector('.process-sweep-mask')).maskImage`), 'none');
        await setAnimations(js, true);
        await checkProgress('正在写入 pelican.svg');
        await waitFor(`(() => {
          const pair = ${title}.querySelector('.progress-sweep').getAnimations({ subtree: true });
          return pair.length === 2 && pair.every(a => a.startTime === 0 &&
            a.animationName === 'process-label-shimmer' && Math.abs(a.effect.getTiming().duration - 40000 / 24) < 0.01
            && getComputedStyle(a.effect.target).animationTimingFunction === 'steps(20)');
        })()`, 'progress label and companion share the 24 Hz document clock');
      }
      await js(`${title}.closest('button').style.maxWidth = '160px'`);
      await waitFor(`getComputedStyle(${title}.querySelector('.live-progress-label')).maskImage !== 'none'`, 'long file name fades');
      assert.ok(await js(`${title}.querySelector('[role=timer]').getBoundingClientRect().right <
        ${title}.closest('button').querySelector(':scope > svg').getBoundingClientRect().left`), 'timer and disclosure remain visible');
      await js(`${title}.closest('button').style.removeProperty('max-width')`);
      await focus(group);
      await key('Enter');
      assert.equal(await js("document.querySelectorAll('.process-card').length"), 0);
      await checkProgress('正在写入 pelican.svg');
      await key('Enter');
      await textClick('Add message');
      await waitFor(`document.querySelector('${group}[aria-expanded=true] .tool-batch-copy')`, 'previous summary retains manual choice');
      await checkProgress('正在生成回答');
      assert.ok(await js(`!${title}.closest('button') &&
        ${title}.getBoundingClientRect().top >= document.querySelector('.process-message-content').getBoundingClientRect().bottom`));
      await textClick('Start next thought');
      await checkProgress('正在思考');
      assert.ok(await js(`!!${title}.closest('[data-conversation-row="tool-batch:check"] button[aria-expanded=true]')`));
      await js(`window.workLoop = ${motion}[0]; void 0`);
      await textClick('Complete');
      assert.equal(await js("document.querySelectorAll('.live-progress-status, .brand-mark').length"), 0);
      if (animate) assert.equal(await js('window.workLoop.playState'), 'idle', 'completion cancels the loop');
      assert.equal(await js("document.querySelector('.thinking-standalone .thinking-preview').textContent"), '检查喙和翅膀的轮廓。');
    });
    await step('a folded command summary stops shimmering after handoff to history', async () => {
      await win.loadURL(new URL('../features/sessions/process-fixture.html?toolAnswer=background', url).href);
      const group = '.tool-batch-toggle';
      const header = "document.querySelector('.tool-batch-toggle')";
      const animation = `getComputedStyle(${header}.querySelector('.tool-batch-copy')).animationName`;
      await waitFor(`${header}?.getAttribute('aria-expanded') === 'true'`, 'open running batch');
      await click(group);
      assert.ok(await js(`${header}.hasAttribute('data-running') && ${animation} ===
        (document.documentElement.dataset.motion === 'off' || matchMedia('(forced-colors: active)').matches ? 'none' : 'process-row-shimmer')`));
      await textClick('Complete');
      assert.ok(await js(`!${header}.hasAttribute('data-running') && !${header}.hasAttribute('aria-description') &&
        ${animation} === 'none' && ${header}.querySelector('.tool-batch-failures').textContent === '1 项失败'`));
      await click(group);
      const command = "document.querySelector('[data-conversation-row=\"tool:t:render\"] .tool-op-summary')";
      assert.ok(await js(`${command}.dataset.toolStatus === 'unconfirmed' &&
        getComputedStyle(${command}.querySelector('.process-summary-line')).animationName === 'none'`));
      await textClick('Finish tool calls');
      assert.equal(await js(`${command}.dataset.toolStatus`), 'success');
      await click(group);
      assert.equal(await js(animation), 'none');
    });
    await step('tools and thinking share an outline and expand independently while streaming', async () => {
      await win.loadURL(new URL('../features/sessions/process-fixture.html', url).href);
      const card = id => `[data-conversation-row="tool:t:${id}"] .tool-op-list`;
      await waitFor("Boolean(document.querySelector('.tool-batch-toggle'))", 'first group');
      await textClick('Append tool calls');
      await click('[data-conversation-row="tool-batch:tool:t:last"] .tool-batch-toggle');
      await js(`window.firstTool = document.querySelector('${card("c")}')`);
      for (const theme of ['light', 'dark']) {
        await js(`document.documentElement.dataset.theme = '${theme}'`);
        await settle();
        const [first, middle, last, separate] = await js(`[${['c','write','check','last'].map(id => JSON.stringify(card(id))).join(',')}].map(selector => {
          const el = document.querySelector(selector), style = getComputedStyle(el), rect = el.getBoundingClientRect();
          return {top: rect.top, bottom: rect.bottom, topRadius: parseFloat(style.borderTopLeftRadius),
            bottomRadius: parseFloat(style.borderBottomLeftRadius), topBorder: parseFloat(style.borderTopWidth), bottomBorder: parseFloat(style.borderBottomWidth)};
        })`);
        assert.ok(first.topRadius > 0 && last.bottomRadius > 0 && separate.topRadius > 0);
        const thought = await js(`document.querySelector('[data-conversation-row="b:0"] .thinking-card').getBoundingClientRect().toJSON()`);
        assert.ok(Math.abs(separate.bottom - thought.top) < 1 && separate.bottomRadius === 0);
        assert.deepEqual([first.bottomRadius, middle.topRadius, middle.bottomRadius, last.topRadius], [0, 0, 0, 0]);
        for (const [above, below] of [[first, middle], [middle, last]]) {
          assert.ok(Math.abs(above.bottom - below.top) < 1, 'no gap between cards');
          assert.equal(above.bottomBorder + below.topBorder, 1, 'a single divider');
        }
      }
      await click(card('write') + ' .tool-op-summary');
      assert.equal(await js(`document.querySelector('${card("write")} .tool-op-summary').getAttribute('aria-expanded')`), 'true');
      assert.equal(await js(`firstTool === document.querySelector('${card("c")}') && firstTool.querySelector('button').getAttribute('aria-expanded') === 'false'`), true);
      assert.equal(await js(`document.querySelector('${card("check")} .tool-op-summary').getAttribute('aria-expanded')`), 'false');
      for (const id of ['write', 'check']) {
        assert.ok(await js(`Boolean(document.querySelector('${card(id)} [data-tool-status=running] .process-summary-line > .tool-op-name + .tool-op-argument:last-child'))`),
          'a running command has just a label and preview');
      }
      await textClick('Finish tool calls');
      for (const [id, status] of [['write', 'success'], ['check', 'error']]) {
        assert.ok(await js(`Boolean(document.querySelector('${card(id)} .tool-op-summary[data-tool-status=${status}][aria-description]'))`));
      }
      assert.equal(await js("document.querySelectorAll(':is(.tool-op-summary, .thinking-summary) svg').length"), 0,
        'settled summaries have no trailing icons');
      await textClick('Show thinking between calls');
      await js(`{ const transcript = document.querySelector('.conversation-transcript');
        transcript.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -600 }));
        transcript.scrollTop = 0; }`);
      await waitFor(`Boolean(document.querySelector('${card("c")}') && document.querySelector('${card("check")}'))`, 'tool cards around visible thinking');
      const thought = '[data-conversation-row="next:0"]';
      const redacted = '[data-conversation-row="next:4"]';
      const toggle = thought + ' .thinking-summary';
      assert.deepEqual(await js(`Array.from(document.querySelectorAll('[data-tool-joins-previous][data-tool-joins-next]'), el => el.dataset.conversationRow)`),
        ['next:0', 'tool:t:write', 'next:4']);
      assert.equal(await js(`document.querySelectorAll('.thinking-body').length`), 0);
      assert.equal(await js(`document.querySelector('${thought} .thinking-preview').textContent`), 'Checking a detail.');
      assert.equal(await js(`getComputedStyle(document.querySelector('${thought} .thinking-preview > span')).maskImage`), 'none');
      assert.match(await js(`document.querySelector('${redacted}').textContent`), /^(思考|Thinking)$/);
      await focus(toggle);
      await key('Enter');
      await waitFor(`document.querySelector('${thought} .thinking-body')?.textContent === 'Checking a detail.'`, 'expanded thought');
      await js(`window.firstThought = document.querySelector('${toggle}')`);
      await textClick('Continue thinking');
      assert.ok(await js(`firstThought === document.querySelector('${toggle}') && firstThought.getAttribute('aria-expanded') === 'true'`));
      assert.deepEqual(await js(`Array.from(document.querySelectorAll('${thought} .process-thinking-text'), el => el.textContent)`),
        ['Checking a detail. Done.', 'Another paragraph.\n  Still indented.']);
      assert.equal(await js(`document.querySelector('[data-conversation-row="next:1"]')`), null);
      assert.equal(await js(`document.querySelector('${redacted} .redacted')`), null);
      await click(redacted + ' .thinking-summary');
      assert.ok(await js(`document.querySelector('${redacted} .redacted')?.textContent`));
      await click(toggle);
      assert.equal(await js(`document.querySelectorAll('${thought} .thinking-body').length`), 0);
      assert.equal(await js(`document.querySelector('${thought} .thinking-preview').textContent`),
        'Checking a detail. Done. Another paragraph. Still indented.');
      assert.ok(await js(`document.querySelector('${redacted} .redacted')?.textContent`));
      assert.equal(await js(`document.querySelector('${card("write")} .tool-op-summary').getAttribute('aria-expanded')`), 'true');
    });
    await step('folded thinking stays at the start while the sweep continues across parts', async () => {
      await win.loadURL(new URL('../features/sessions/process-fixture.html?liveThought', url).href);
      await waitFor("Boolean(document.querySelector('.thinking-preview'))", 'first thinking part');
      const stream = async text => {
        await js(`{ const input = document.querySelector('#thought'); input.value = ${JSON.stringify(text)};
          input.dispatchEvent(new Event('input', { bubbles: true })); }`);
        await settle();
      };
      await stream('Short.');
      await js(`document.fonts.ready.then(() => {
        window.thoughtRow = document.querySelector('.thinking-summary');
        window.thoughtLine = thoughtRow.querySelector('.process-summary-line');
        window.sweep = thoughtLine.getAnimations()[0];
        window.atStart = () => {
          const preview = thoughtRow.querySelector('.thinking-preview');
          if (!preview) return false;
          const line = preview.firstElementChild;
          const first = new Range();
          first.setStart(line.firstChild, 0);
          first.setEnd(line.firstChild, 1);
          return line.textContent.startsWith('先核对订单。 Check every order')
            && Math.abs(first.getBoundingClientRect().left - preview.getBoundingClientRect().left) < 1
            && preview.scrollWidth > preview.clientWidth && preview.scrollLeft === 0
            && getComputedStyle(preview).maskImage === 'none'
            && getComputedStyle(line).maskImage.includes('linear-gradient') && getComputedStyle(line).translate === 'none';
        };
      })`);
      assert.ok(await js(`!thoughtRow.querySelector('svg') && !thoughtLine.querySelector('.thinking-name') && thoughtLine.querySelector(':scope > .thinking-preview') &&
        (document.documentElement.dataset.motion === 'off' || matchMedia('(forced-colors: active)').matches
          ? !sweep : sweep?.animationName === 'process-row-shimmer' && getComputedStyle(thoughtLine.parentElement).maskImage.includes('linear-gradient')
            && thoughtLine.getAnimations({ subtree: true }).length === 1)`));
      assert.equal(await js("thoughtLine.textContent"), '先核对订单。 Short.');
      assert.equal(await js("getComputedStyle(thoughtLine.querySelector('.thinking-preview > span')).maskImage"), 'none');
      const long = 'Check every order and its return date. '.repeat(12);
      await stream(long);
      await waitFor('atStart()', 'only the end of the overflowing preview fades');
      await stream(long + 'New detail.');
      assert.ok(await js("atStart() && thoughtLine.textContent.endsWith('New detail.')"), 'incoming text does not move the first word');
      await stream(long.repeat(3) + 'New detail.');
      await textClick('Toggle narrow column');
      await waitFor('atStart()', 'the first word remains in view in a narrow column');
      assert.ok(await js("thoughtLine.getAnimations()[0] === sweep"), 'streaming and resizing keep the original sweep');
      await click('.thinking-summary');
      assert.ok(await js("!document.querySelector('.thinking-preview') && document.querySelector('.thinking-body').textContent.endsWith('New detail.')"));
      await stream(long.repeat(3) + 'More detail.');
      assert.ok(await js("document.querySelector('.thinking-body').textContent.endsWith('More detail.')"), 'expanded text continues streaming');
      await click('.thinking-summary');
      await waitFor('atStart()', 'closing a live card keeps the opening words');
      await js(`window.thoughtLine = thoughtRow.querySelector('.process-summary-line');
        window.resumedSweep = thoughtLine.getAnimations()[0];
        window.opening = thoughtLine.textContent`);
      assert.ok(await js(`thoughtLine.getAnimations().length === (sweep ? 1 : 0)
        && thoughtLine.clientWidth <= thoughtRow.clientWidth`), 'only the visible row shimmers');
      for (const action of ['Finish part', 'Next part']) {
        await textClick(action);
        assert.ok(await js(`atStart() && thoughtLine.isConnected && thoughtLine.textContent === opening
          && thoughtLine.getAnimations()[0] === resumedSweep`), 'a part boundary does not move the text or restart the sweep');
      }
      await textClick('Finish thinking');
      await waitFor('atStart() && !thoughtRow.querySelector(".process-sweep")', 'only the sweep stops on tool execution');
      assert.ok(await js(`thoughtRow === document.querySelector('.thinking-summary') && thoughtRow.textContent === opening
        && !thoughtRow.getAnimations({ subtree: true }).some(a => a instanceof CSSAnimation || a.transitionProperty === 'translate')`),
        'the finished preview stays still');
    });
    await step('compaction between tool cards has balanced spacing and uses secondary status text', async () => {
      await win.loadURL(new URL('../features/sessions/process-fixture.html?toolAnswer=compaction', url).href);
      await waitFor("document.querySelector('.conversation-compaction-marker') && document.querySelectorAll('.tool-op-list').length === 2", 'compaction between calls');
      for (const theme of ['light', 'dark']) {
        await js(`document.documentElement.dataset.theme = '${theme}'; document.fonts.ready`);
        await settle();
        const { before, after, color, statusColor } = await js(`(() => {
          const marker = document.querySelector('.conversation-compaction-marker');
          const range = document.createRange();
          range.selectNodeContents(marker.querySelector('span'));
          const text = range.getBoundingClientRect();
          const card = id => document.querySelector('[data-conversation-row="tool:t:' + id + '"] .tool-op-list').getBoundingClientRect();
          return { before: text.top - card('c').bottom, after: card('next-read').top - text.bottom,
            color: getComputedStyle(marker).color, statusColor: getComputedStyle(document.querySelector('.live-progress-status')).color };
        })()`);
        assert.ok(Math.abs(before - 12) <= 2 && Math.abs(before - after) <= 2, `${theme}: visible gaps ${before}px / ${after}px`);
        assert.equal(color, statusColor, `${theme}: marker matches the process status`);
      }
    });
    await step('image reads fold with adjacent tools and thoughts, keeping individual details in order', async () => {
      await win.loadURL(new URL('../features/sessions/process-fixture.html?toolAnswer=images', url).href);
      const toggle = '.tool-batch-toggle';
      const collapsed = "document.querySelectorAll('.tool-summary-toggle').length === 1 && !document.querySelector('.process-card') && document.querySelectorAll('.tool-batch-with-images .image-view-thumbnail').length === 2";
      await waitFor(`document.querySelector('.tool-batch-toggle[aria-expanded=false]') && ${collapsed}`, 'one compact group');
      assert.equal(await js("document.querySelector('.tool-batch-toggle').textContent"), '读取文件 3 次，查看了 2 张图片');
      // Let the new document paint before sending native input to the offscreen window.
      await settle();
      await focus(toggle);
      await waitFor("document.activeElement?.matches('.tool-batch-toggle')", 'image group focused');
      await js(`window.imageGroupKeys = [];
        window.addEventListener('keydown', event => {
          if (event.key === 'Enter') window.imageGroupKeys.push(event.target.matches('.tool-batch-toggle'));
        }, true)`);
      await key('Enter');
      // Retry only a missing input event. A delivered Enter must expand the group on its own.
      if (await js("!window.imageGroupKeys.length && document.activeElement?.matches('.tool-batch-toggle[aria-expanded=false]')")) {
        await key('Enter');
      }
      assert.deepEqual(await js('window.imageGroupKeys'), [true], 'one Enter reached the focused image group');
      await waitFor("document.querySelectorAll('.process-summary').length === 6", 'all six steps visible');
      await settle();
      assert.deepEqual(await js(`Array.from(document.querySelectorAll('.process-summary'), el => el.querySelector('.process-name')?.textContent ?? el.textContent)`),
        ['读取', '读取', '读取', 'Checking the image.', '读取', '读取']);
      assert.deepEqual(await js(`Array.from(document.querySelectorAll('.process-with-image'), el => [
        el.querySelector('.tool-op-argument').textContent, el.querySelector('.image-view-thumbnail').getAttribute('aria-label')])`),
        [['first.png', 'first.png'], ['second.png', 'second.png']]);
      assert.ok(await js(`(() => {
        const cards = [...document.querySelectorAll('.process-card')];
        return cards.length === 6 && !document.querySelector('.tool-batch-with-images') && cards.every((el, i) => {
          const previous = cards[i - 1];
          return !previous || (Math.abs(previous.getBoundingClientRect().bottom - el.getBoundingClientRect().top) < 1
            && getComputedStyle(previous).borderBottomWidth === '0px' && getComputedStyle(el).borderTopWidth === '1px');
        });
      })()`), 'all steps share one outline with no empty image space');
      await click('.process-with-image .process-summary');
      await click('.thinking-summary');
      await waitFor("document.querySelectorAll('.process-with-image .process-summary[aria-expanded=true]').length === 1 && !!document.querySelector('.thinking-body')", 'open one image and the thought independently');
      await click(toggle);
      await waitFor(collapsed, 'no detached thumbnails or thought after folding');
      await click(toggle);
      await waitFor("document.querySelector('.process-with-image .process-summary[aria-expanded=true]')?.textContent.includes('first.png') && !!document.querySelector('.thinking-body')", 'restored image and thought');
      assert.equal(await js("document.querySelectorAll('.process-with-image .process-summary[aria-expanded=false]').length"), 1);
    });
    await step('standalone thinking and image summaries align with grouped and standalone tools', async () => {
      await win.loadURL(new URL('../features/sessions/process-fixture.html?toolAnswer=separate-steps', url).href);
      await waitFor("document.querySelectorAll('.process-with-image .process-summary[aria-expanded=false]').length === 2", 'two independent image groups');
      assert.equal(await js("document.querySelectorAll('.sent-image-list').length"), 0);
      await settle();
      const { styles, offsets, gaps } = await js(`(() => {
        const buttons = [...document.querySelectorAll('.tool-summary-toggle')];
        const styles = buttons.map(el => {
          const label = el.querySelector('.thinking-preview, .tool-op-name') ?? el.firstElementChild;
          const style = getComputedStyle(label);
          return [style.fontSize, style.fontWeight, el.offsetHeight, getComputedStyle(el).gap, label.getBoundingClientRect().left];
        });
        const offsets = [...document.querySelectorAll('.process-with-image')].map(group => {
          const box = group.getBoundingClientRect();
          const label = group.querySelector('button > span').getBoundingClientRect();
          return (label.top - box.top) - (box.bottom - label.bottom);
        });
        const boxes = [...document.querySelectorAll('.tool-batch-toggle, .thinking-standalone, .tool-standalone')].map(el => el.getBoundingClientRect());
        return { styles, offsets, gaps: boxes.slice(1).map((box, i) => box.top - boxes[i].bottom) };
      })()`);
      assert.equal(styles.length, 5);
      for (const style of styles) assert.deepEqual(style, styles[0]);
      assert.deepEqual(offsets, [0, 0], 'image labels are centered within the collapsed groups');
      assert.deepEqual(gaps, [6, 6, 6, 6], 'thumbnails preserve the normal row spacing');
      const thought = '.thinking-summary';
      assert.ok(await js(`(() => {
        const button = document.querySelector('.thinking-summary');
        return getComputedStyle(button.closest('section')).borderWidth === '0px' &&
          !button.querySelector('.thinking-name') && button.textContent === 'Checking the image.';
      })()`), 'only the thought preview appears without a surrounding card');
      await focus(thought);
      await key('Enter');
      await waitFor("document.querySelector('.thinking-body')?.textContent === 'Checking the image.'", 'show full thought');
      assert.ok(await js(`!document.querySelector('.thinking-preview') && getComputedStyle(document.querySelector('.thinking-body')).borderWidth === '1px'`),
        'only the expanded text has a border');
      await key('Enter');
      await waitFor("!document.querySelector('.thinking-body') && !!document.querySelector('.thinking-preview')", 'fold back to a single row');
    });
    await step('a standalone tool opens directly from a borderless summary to its arguments and result', async () => {
      for (const mode of ['blank', 'direct']) {
        await win.loadURL(new URL('../features/sessions/process-fixture.html?toolAnswer=' + mode, url).href);
        const summary = '.tool-standalone .tool-summary-toggle';
        const button = `document.querySelector('${summary}')`;
        await waitFor(`${button}?.getAttribute('aria-expanded') === 'false' && !!document.querySelector('.response-final-answer')`, 'tool and answer');
        assert.equal(await js(`${button}.innerText.replace(/\\s+/g, '')`), '读取progress.md');
        assert.ok(await js(`${button}.querySelector('svg') && getComputedStyle(${button}.closest('section')).borderWidth === '0px'
          && !document.querySelector('.tool-op-body, .tool-batch-toggle')`), 'a single disclosure without an enclosing card');
        for (const lang of ['en', 'zh-CN']) {
          await js(`document.documentElement.lang = ${JSON.stringify(lang)}; document.fonts.ready`);
          await settle();
          const gaps = await js(`(() => {
            function textBounds(selector) {
              const range = document.createRange();
              range.selectNodeContents(document.querySelector(selector));
              return range.getBoundingClientRect();
            }
            const label = textBounds('.live-progress-label');
            const card = textBounds('.tool-standalone .tool-op-name');
            const answer = textBounds('.response-final-answer p strong');
            return [answer.top - card.bottom, label.top - answer.bottom];
          })()`);
          assert.ok(gaps[0] >= 17 && gaps[0] <= 21, `${mode}/${lang}: keep space above the answer, got ${gaps[0]}`);
          assert.ok(Math.abs(gaps[0] - gaps[1]) <= 2, `${mode}/${lang}: visible summary gaps ${gaps}`);
        }
        await textClick('Complete');
        assert.equal(await js("document.querySelectorAll('.live-progress-status, .conversation-process-toggle').length"), 0);
        assert.equal(await js(`${button}.getAttribute('aria-expanded')`), 'false');
        await focus(summary);
        await key('Enter');
        await waitFor(`${button}.getAttribute('aria-expanded') === 'true' && !!document.querySelector('.tool-op-body .tool-result-full')`, 'one click reveals details');
        assert.ok(await js(`(() => {
          const body = document.querySelector('.tool-op-body');
          return getComputedStyle(body).borderTopWidth === '1px' && body.textContent.includes('progress.md')
            && body.textContent.includes('Done') && body.querySelectorAll('.code-block-copy').length === 2
            && document.querySelectorAll('.tool-op-summary').length === 1;
        })()`), 'the panel holds the arguments and result without another disclosure');
        await click(summary);
        assert.equal(await js("document.querySelector('.tool-op-body')"), null);
      }
    });
    await step('completing a long turn preserves the reading position inside an open thought', async () => {
      await win.loadURL(new URL('../features/sessions/process-fixture.html?longProcess', url).href);
      await waitFor("Boolean(document.querySelector('.response-final-answer'))", 'long answer');
      await js("document.fonts.ready.then(() => undefined)");
      await settle();
      await js(`{ const t = document.querySelector('.conversation-transcript');
        t.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -600 })); t.scrollTop = 0; }`);
      await waitFor("Boolean(document.querySelector('.thinking-summary[aria-expanded=false]'))", 'long thought is collapsed');
      const previewWidth = "document.querySelector('.thinking-preview').clientWidth";
      const fileMask = "getComputedStyle(document.querySelector('.tool-op-argument > span')).maskImage";
      const wide = await js(previewWidth);
      assert.equal(await js(fileMask), 'none', 'the full file name fits in a wide column');
      await textClick('Toggle narrow column');
      await settle();
      assert.ok(await js(previewWidth) < wide, 'preview adapts to the available width');
      for (const selector of ['.thinking-preview', '.tool-op-argument']) {
        assert.ok(await js(`(() => {
          const preview = document.querySelector('${selector}'), button = preview.closest('button');
          const icon = button.querySelector('svg');
          const end = icon ? icon.getBoundingClientRect().left - parseFloat(getComputedStyle(button).columnGap)
            : button.getBoundingClientRect().right - parseFloat(getComputedStyle(button).paddingRight);
          return preview.scrollWidth > preview.clientWidth && getComputedStyle(preview).textOverflow === 'clip'
            && getComputedStyle(preview.firstElementChild).maskImage.includes('linear-gradient')
            && Boolean(icon) === preview.matches('.tool-op-argument') && Math.abs(preview.getBoundingClientRect().right - end) < 1
            && button.scrollWidth <= button.clientWidth && button.offsetHeight === document.querySelector('.tool-op-summary').offsetHeight;
        })()`), `${selector} fades clipped text before the edge or standalone disclosure`);
      }
      await textClick('Toggle narrow column');
      assert.equal(await js(previewWidth), wide);
      await waitFor(`${fileMask} === 'none'`, 'file name returns to full opacity when it fits');
      const thoughtPosition = () => js(`(() => {
        const transcript = document.querySelector('.conversation-transcript');
        const top = transcript.getBoundingClientRect().top;
        const header = transcript.querySelector('.thinking-summary').getBoundingClientRect().top;
        return { top, header, offset: header - top, scroll: transcript.scrollTop, fonts: document.fonts.status };
      })()`);
      const checkMovement = (before, after, delta, label) => {
        assert.ok(Math.abs(after.offset - before.offset - delta) <= 2, `${label}: ${JSON.stringify({ before, after })}`);
      };
      // Simulate the fixture toolbar changing height independently of the transcript.
      const initial = await thoughtPosition();
      await js("document.querySelector('#root button').style.marginBottom = '10px'");
      await settle();
      const before = await thoughtPosition();
      assert.ok(before.top - initial.top > 2, 'the fixture moved the transcript in the viewport');
      checkMovement(initial, before, 0, 'toolbar reflow preserves reading position');
      await click('.thinking-summary');
      await waitFor("document.querySelector('.thinking-body')?.offsetHeight > innerHeight", 'long thought expands');
      const expanded = await thoughtPosition();
      checkMovement(before, expanded, 0, 'reading stays at the thought header');
      await js("document.querySelector('.conversation-transcript').scrollTop = 150");
      await settle();
      const readingAt = await thoughtPosition();
      checkMovement(expanded, readingAt, -150, 'scrolling moves the header within the transcript');
      await textClick('Complete');
      await waitFor("!document.querySelector('.live-progress-status')", 'status removed on completion');
      await settle();
      assert.ok(await js("document.querySelector('.thinking-body')?.offsetHeight > innerHeight"), 'manual expansion survives completion');
      checkMovement(readingAt, await thoughtPosition(), 0, 'removing status does not move the open thought');
      await js("document.querySelector('.conversation-transcript').scrollTop = 0");
      await settle();
      const rows = await js(`[...document.querySelectorAll('.conversation-feed > [data-conversation-row]')]
        .map(el => ({ index: Number(el.dataset.index), top: el.style.top, height: el.offsetHeight })).sort((a, b) => a.index - b.index)`);
      assert.ok(rows.length > 3, 'process rows mounted');
      assert.deepEqual(rows.filter(row => !row.top).map(row => row.index), [], `rows without a position: ${JSON.stringify(rows)}`);
      for (let i = 1; i < rows.length; i++) {
        assert.ok(Math.abs(parseFloat(rows[i].top) - parseFloat(rows[i - 1].top) - rows[i - 1].height) <= 1,
          `row ${rows[i].index} follows row ${rows[i - 1].index}: ${JSON.stringify(rows)}`);
      }
    });
    await step('resize compensation and row positions agree before the same paint',async()=>{
      for(const theme of ['light','dark']){
        await win.loadURL(new URL('../features/sessions/window-fixture.html',url).href);
        await waitFor("Boolean(document.querySelector('[data-display-group=g999]'))",'latest rows');
        await js(`document.documentElement.dataset.theme=${JSON.stringify(theme)};document.fonts.ready`);
        await settle();
        await js(`{const e=document.querySelector('.conversation-transcript');e.dispatchEvent(new WheelEvent('wheel',{bubbles:true,deltaY:-50}));e.scrollTop-=50;}`);
        await settle();
        // Give the virtualizer a forward direction without resuming bottom follow.
        await js("document.querySelector('.conversation-transcript').scrollTop+=1");await settle();
        const result=await js(`(async()=>{
          const root=document.querySelector('.conversation-transcript'),top=root.getBoundingClientRect().top;
          const rows=[...root.querySelectorAll('[data-conversation-row]')];
          const anchor=rows.find(e=>e.getBoundingClientRect().bottom>top);
          const previous=rows[rows.indexOf(anchor)-1];
          if(!previous)throw new Error('Missing a mounted row above the reading anchor');
          const initial=anchor.getBoundingClientRect().top-top,scroll=root.scrollTop,samples=[];
          const initialHeight=previous.getBoundingClientRect().height;
          let onSample;
          // The production observer queues its measurement into rAF. Sample after
          // it in that same frame: checking only the settled position misses a flash.
          const observer=new ResizeObserver(([entry])=>requestAnimationFrame(()=>{
            const height=entry.borderBoxSize[0].blockSize;
            samples.push({height,offset:anchor.getBoundingClientRect().top-top,scroll:root.scrollTop,connected:anchor.isConnected});
            onSample?.(height);
          }));
          const waitForHeight=expected=>new Promise((resolve,reject)=>{
            const timeout=setTimeout(()=>reject(new Error(document.documentElement.dataset.theme+
              ': missing resize sample for height '+expected+'; observed '+JSON.stringify(samples))),4000);
            onSample=height=>{
              if(Math.abs(height-expected)>0.01)return;
              clearTimeout(timeout);onSample=undefined;resolve();
            };
          });
          observer.observe(previous,{box:'border-box'});
          const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
          const original=previous.style.paddingBottom,padding=parseFloat(getComputedStyle(previous).paddingBottom);
          // Cross the virtualizer's 150 ms scroll-end fallback between writes.
          // A slow renderer must also get to sample each size before we reverse it.
          try{
            await Promise.all([delay(200),waitForHeight(initialHeight)]);
            for(let i=0;i<8;i++){
              const delta=i%2?0:4;
              previous.style.paddingBottom=(padding+delta)+'px';
              await Promise.all([delay(155),waitForHeight(initialHeight+delta)]);
            }
            return {initial,scroll,samples};
          }finally{observer.disconnect();previous.style.paddingBottom=original;}
        })()`);
        assert.ok(result.samples.length>=9,`${theme}: measured every resize`);
        assert.ok(result.samples.some(s=>s.scroll===result.scroll+4),`${theme}: compensation actually ran`);
        assert.ok(result.samples.every(s=>s.connected&&Math.abs(s.offset-result.initial)<0.5),
          `${theme}: intermediate-frame reading displacement: ${JSON.stringify(result)}`);
      }
    });
    await step('streaming preserves earlier text while reading and follows the fully sized feed',async()=>{
      await win.loadURL(new URL('../features/sessions/window-fixture.html',url).href);
      await waitFor("Boolean(document.querySelector('[data-display-group=g999]'))",'latest answer');
      const checkJump = await observeMotion(js, [
        ['.conversation-jump-latest:not([inert])', 'translate'], ['.conversation-jump-latest[inert]:disabled', 'opacity'],
      ]);
      // Measure reading stability after font metrics and resize observers settle.
      // Otherwise startup reflow is counted as a streaming displacement.
      await js("document.fonts.ready.then(() => undefined)");await settle();
      await js(`{const e=document.querySelector('.conversation-transcript');e.dispatchEvent(new WheelEvent('wheel',{bubbles:true,deltaY:-50}));e.scrollTop-=50;}`);await settle();
      const reading=await js(`(async()=>{
        const root=document.querySelector('.conversation-transcript'),row=root.querySelector('[data-display-group=g999]');
        const paragraph=row.querySelector('.message-markdown p'),top=paragraph.getBoundingClientRect().top,scroll=root.scrollTop;
        const samples=[],mutations=[],initialLength=row.textContent.length;
        const observer=new MutationObserver(records=>mutations.push(...records.map(record=>record.type)));
        observer.observe(paragraph,{subtree:true,characterData:true,childList:true});
        const append=[...document.querySelectorAll('button')].find(e=>e.textContent==='Stream text');
        try{
          for(let i=0;i<12;i++){
            append.click();await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
            samples.push({offset:paragraph.getBoundingClientRect().top-top,scroll:root.scrollTop-scroll,
              same:paragraph===row.querySelector('.message-markdown p'),connected:paragraph.isConnected});
          }
          return {samples,mutations,initialLength,length:row.textContent.length};
        }finally{observer.disconnect();}
      })()`);
      assert.ok(reading.length>reading.initialLength+1000,'stream actually appended text');
      assert.deepEqual(reading.mutations,[],'completed paragraph is not rewritten');
      assert.ok(reading.samples.every(s=>s.same&&s.connected&&Math.abs(s.offset)<0.5&&s.scroll===0),JSON.stringify(reading));
      await click('.conversation-jump-latest');
      await waitFor("(()=>{const e=document.querySelector('.conversation-transcript');return e.scrollHeight-e.scrollTop-e.clientHeight<=2})()",'following latest');
      await checkJump();
      const following = await js(`new Promise((resolve, reject) => {
        const root = document.querySelector('.conversation-transcript');
        const row = root.querySelector('[data-display-group=g999]');
        const append = [...document.querySelectorAll('button')].find(e => e.textContent === 'Stream text');
        const samples = [];
        let previousHeight = 0;
        const observer = new ResizeObserver(([entry]) => {
          const height = entry.borderBoxSize[0].blockSize;
          if (height <= previousHeight) return;
          previousHeight = height;
          requestAnimationFrame(() => {
            samples.push(root.scrollHeight - root.scrollTop - root.clientHeight);
            // Measure the baseline and each append before scheduling the next one.
            if (samples.length < 9) {
              append.click();
              return;
            }
            observer.disconnect();
            clearTimeout(deadline);
            resolve(samples);
          });
        });
        const deadline = setTimeout(() => {
          observer.disconnect();
          reject(new Error('Expected 9 distinct streaming heights, measured ' + samples.length));
        }, 8000);
        observer.observe(row, {box: 'border-box'});
      })`);
      assert.ok(following.every(distance=>Math.abs(distance)<=2),`bottom-follow gaps before paint: ${following}`);
    });
    await step('scrolling up past the top of a tool result releases stream following', async () => {
      await win.loadURL(new URL('../features/sessions/window-fixture.html?wheel', url).href);
      const tool = '[data-display-group=g997] .tool-op-summary';
      await waitFor(`Boolean(document.querySelector('${tool}'))`, 'tool mounted');
      await js(`document.querySelector('${tool}').click()`);
      const output = "document.querySelector('[data-display-group=g997] .tool-result-full')";
      await waitFor(`${output}?.scrollHeight > ${output}?.clientHeight`, 'long tool output');
      await js("document.fonts.ready.then(() => undefined)");
      await settle();
      const transcript = "document.querySelector('.conversation-transcript')";
      await waitFor(`${transcript}.scrollHeight - ${transcript}.clientHeight - ${transcript}.scrollTop <= 2`, 'expanded output measured at the latest bottom');
      win.webContents.focus();
      await js("new Promise(resolve => setTimeout(resolve, 250))");
      const point = await js(`(() => {
        const result = ${output}, box = result.getBoundingClientRect();
        const view = document.querySelector('.conversation-transcript').getBoundingClientRect();
        const x = Math.floor(box.left + box.width / 2);
        const y = Math.floor((Math.max(view.top, box.top) + Math.min(view.bottom, box.bottom)) / 2);
        result.scrollTop = 200;
        return {x, y, hitsOutput: result.contains(document.elementFromPoint(x, y))};
      })()`);
      assert.ok(point.hitsOutput, 'wheel lands inside expanded output');
      win.webContents.debugger.attach('1.3');
      const wheelUp = () => win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', {
        type: 'mouseWheel', x: point.x, y: point.y, deltaX: 0, deltaY: -80
      });
      const reading = "Boolean(document.querySelector('.conversation-jump-latest'))";
      const bottom = await js(transcript + '.scrollTop');
      await wheelUp();
      await waitFor(`Math.abs(${output}.scrollTop - 120) <= 1`, 'inner result scrolls by the wheel delta');
      assert.equal(await js(reading), false, 'following stays enabled inside the result');
      assert.equal(await js(transcript + '.scrollTop'), bottom);
      await js(output + '.scrollTop = 0');
      await settle();
      await wheelUp();
      await waitFor(`${reading} && Math.abs(${transcript}.scrollTop - (${bottom} - 80)) <= 1`, 'transcript takes over the next wheel gesture');
      win.webContents.debugger.detach();
      const before = await js(transcript + '.scrollTop');
      const height = await js(transcript + '.scrollHeight');
      await textClick('Stream text');
      await waitFor(`${transcript}.scrollHeight > ${height}`, 'stream grew below the reader');
      assert.equal(await js(transcript + '.scrollTop'), before, 'stream preserves the reading position');
    });
    await win.loadURL(new URL('../features/sessions/window-fixture.html',url).href);
    await waitFor("document.querySelectorAll('[data-conversation-row]').length>0",'virtual conversation');
    await step('pending-to-persisted handoff retains the visible message node',async()=>{
      await textClick('Pending bubble');
      await waitFor("Boolean(document.querySelector('[data-conversation-row=\"user:handoff\"]'))",'optimistic bubble');
      await js(`window.pendingNode=document.querySelector('[data-conversation-row="user:handoff"]')`);
      await textClick('Persist bubble');
      assert.equal(await js("pendingNode===document.querySelector('[data-conversation-row=\"user:handoff\"]')"),true);
    });
    await step('scrolling loads history while preserving the reading anchor and a bounded DOM',async()=>{
      await focus('.conversation-transcript');
      await js("const e=document.querySelector('.conversation-transcript');e.dispatchEvent(new WheelEvent('wheel',{bubbles:true,deltaY:-800}));e.scrollTop=0;e.dispatchEvent(new Event('scroll'))");
      await waitFor("JSON.parse(document.querySelector('#metrics').textContent).groups>10",'older page loaded');
      const counts=await js("({groups:JSON.parse(document.querySelector('#metrics').textContent).groups,mounted:document.querySelectorAll('[data-conversation-row]').length})");
      assert.ok(counts.mounted>0&&counts.mounted<100,'bounded mounted rows');
      await waitFor("JSON.parse(document.querySelector('#acceptance').textContent).anchorError!=null",'anchor measurement');
      const acceptance=await js("JSON.parse(document.querySelector('#acceptance').textContent)");
      assert.ok(acceptance.anchorError<3,'history preserves reading position: '+JSON.stringify(acceptance));
      const lateResize=await js(`(async()=>{
        const root=document.querySelector('.conversation-transcript');
        const anchor=[...root.querySelectorAll('[data-conversation-row]')].find(row=>row.dataset.conversationRow===JSON.parse(document.querySelector('#acceptance').textContent).anchor);
        const above=anchor?.previousElementSibling;
        if(!above)throw new Error('Missing mounted history row above the reading anchor');
        const offset=()=>anchor.getBoundingClientRect().top-root.getBoundingClientRect().top;
        const before=offset(),height=above.offsetHeight,original=above.style.paddingBottom;
        try{
          above.style.paddingBottom=(parseFloat(getComputedStyle(above).paddingBottom)+41)+'px';
          await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
          return {growth:above.offsetHeight-height,drift:offset()-before};
        }finally{above.style.paddingBottom=original;}
      })()`);
      assert.equal(lateResize.growth,41,'exercise a late measurement above the reader');
      assert.ok(Math.abs(lateResize.drift)<3,'late history resize: '+JSON.stringify(lateResize));
      await click('.conversation-jump-latest');
      await waitFor("Boolean(document.querySelector('[data-display-group=g999]'))",'latest group restored');
    });
    await step('late history response cannot overwrite a newly selected session',async()=>{
      await textClick('Switch during history load');
      await waitFor("JSON.parse(document.querySelector('#query-result').textContent).actual==='race-second'",'new session loaded');
      await new Promise(resolve=>setTimeout(resolve,350));
      const result=await js("JSON.parse(document.querySelector('#query-result').textContent)");
      assert.equal(result.actual,'race-second'); assert.equal(result.oldest,'g990');
    });
    await step('opening historical runs before latest arrives pins the target until user scrolls',async()=>{
      win.setSize(1000,700);
      await win.loadURL(new URL('../features/sessions/window-fixture.html?run-history=1',url).href);
      await waitFor("Boolean(document.querySelector('#run-state'))",'run fixture');
      const read=()=>js("JSON.parse(document.querySelector('#run-state').textContent)");
      await textClick('Open short run'); await settle();
      assert.deepEqual(await read(),{older:0,newer:0,staleAccepted:false,following:false,connection:'detached'});
      assert.ok(await js("Boolean(document.querySelector('[data-display-group=g100]'))"));
      await textClick('Refresh latest'); await settle();
      assert.deepEqual(await read(),{older:0,newer:0,staleAccepted:false,following:false,connection:'detached'});
      await click('.conversation-jump-latest');
      await waitFor("JSON.parse(document.querySelector('#run-state').textContent).following",'explicit jump resumes following');
      assert.ok(await js("Boolean(document.querySelector('[data-display-group=g999]'))"));
      await textClick('Open long run'); await settle(); await settle();
      const offset=await js("document.querySelector('[data-display-group=g105]').getBoundingClientRect().top-document.querySelector('.conversation-transcript').getBoundingClientRect().top");
      assert.ok(Math.abs(offset)<3,`target run is anchored at the top: ${offset}`);
      assert.deepEqual(await read(),{older:0,newer:0,staleAccepted:false,following:false,connection:'detached'});
      await js("{const root=document.querySelector('.conversation-transcript');root.dispatchEvent(new WheelEvent('wheel',{bubbles:true,deltaY:800}));root.scrollTop=root.scrollHeight;root.dispatchEvent(new Event('scroll'))}");
      await waitFor("JSON.parse(document.querySelector('#run-state').textContent).newer>0",'user scroll enables pagination');
    });
    await step('paging follows scroll position when tall rows keep the virtual range unchanged',async()=>{
      for(const direction of ['older','newer']) {
        await win.loadURL(new URL(`../features/sessions/window-fixture.html?pagination=${direction}`,url).href);
        await waitFor("document.querySelectorAll('[data-conversation-row]').length>0",'long conversation rows');
        await settle(); await settle();
        // Leave follow mode before approaching the edge. Jumping directly to
        // zero in the same event, as older tests did, hides this regression.
        await js(`{
          const root=document.querySelector('.conversation-transcript');
          root.dispatchEvent(new WheelEvent('wheel',{bubbles:true,deltaY:-40}));
          root.scrollTop=${direction==='older'?'300':'root.scrollHeight-root.clientHeight-300'};
          root.dispatchEvent(new Event('scroll'));
        }`);
        await settle(); await settle();
        await textClick('Enable paging');
        const before=await js("({range:[...document.querySelectorAll('[data-index]')].map(e=>e.dataset.index),requests:JSON.parse(document.querySelector('#pagination-metrics').textContent).requests,top:document.querySelector('.conversation-transcript').scrollTop,bottom:document.querySelector('.conversation-transcript').scrollHeight-document.querySelector('.conversation-transcript').clientHeight-document.querySelector('.conversation-transcript').scrollTop})");
        assert.equal(before.requests,0,`${direction}: no request outside the paging boundary`);
        assert.deepEqual(before.range,['0','1','2','3'],'both messages and their metadata are already mounted');
        assert.ok(before.top>120&&before.bottom>120,'test starts away from both paging boundaries');
        await js(`{
          const root=document.querySelector('.conversation-transcript');
          root.scrollTop=${direction==='older'?'0':'root.scrollHeight-root.clientHeight'};
          root.dispatchEvent(new Event('scroll'));
          window.boundaryRange=[...document.querySelectorAll('[data-index]')].map(e=>e.dataset.index);
        }`);
        assert.deepEqual(await js('boundaryRange'),before.range,'edge reached without changing the mounted rows');
        await waitFor("JSON.parse(document.querySelector('#pagination-metrics').textContent).loaded",`${direction} page loaded inside unchanged virtual range`);
        assert.equal(await js("JSON.parse(document.querySelector('#pagination-metrics').textContent).requests"),1,'one page request');
        assert.ok(await js(`Boolean(document.querySelector('[data-display-group="page-${direction==='older'?1:4}"]'))`),'returned page renders');
      }
    });
    await step('compaction stays between streamed content and scrolls normally in every theme',async()=>{
      const fixture=new URL('../features/sessions/window-fixture.html?compaction=1',url).href;
      await win.loadURL(fixture);
      await waitFor("Boolean(document.querySelector('.conversation-compaction-marker'))",'compaction marker');
      const ordered=async()=>assert.deepEqual(await js("Array.from(document.querySelectorAll('[data-conversation-row]')).map(e=>e.dataset.conversationRow).filter(id=>['a:0','compaction:compact','b:0'].includes(id))"),['a:0','compaction:compact','b:0']);
      await ordered();
      await js("window.markerNode=document.querySelector('.conversation-compaction-marker')");
      await textClick('Append after compaction');
      await ordered();
      assert.ok(await js("document.querySelector('[data-conversation-row=\"b:0\"]').textContent.includes('2 项检查')"));
      await textClick('Save compaction history');
      assert.ok(await js("markerNode===document.querySelector('.conversation-compaction-marker')"),'same DOM node through streaming and history handoff');
      await win.loadURL(fixture+'&saved=1');
      await waitFor("Boolean(document.querySelector('.conversation-compaction-marker'))",'refreshed marker');
      for(const [theme,width] of [['light',1000],['dark',1000],['light',380],['dark',380]]) {
        win.setSize(width,700);
        await js(`document.documentElement.dataset.theme=${JSON.stringify(theme)}`); await settle();
        await ordered();
        const info=await js(`(() => {
          const marker=document.querySelector('.conversation-compaction-marker'), style=getComputedStyle(marker), rect=marker.getBoundingClientRect();
          return {count:document.querySelectorAll('.conversation-compaction-marker').length,text:marker.textContent,
            background:style.backgroundColor,border:style.borderTopWidth,position:style.position,controls:marker.querySelectorAll('button,a,input,summary').length,
            fits:rect.right<=innerWidth&&rect.left>=0,after:document.querySelector('[data-conversation-row="b:0"]').getBoundingClientRect().top>=rect.bottom};
        })()`);
        assert.equal(info.count,1); assert.equal(info.text,'已压缩上下文 · 255 条消息');
        assert.equal(info.background,'rgba(0, 0, 0, 0)'); assert.equal(info.border,'0px'); assert.equal(info.position,'static');
        assert.equal(info.controls,0); assert.ok(info.fits&&info.after);
        if(process.env.LXE_COMPACTION_SCREENSHOT) {
          await js('document.fonts.ready.then(()=>undefined)'); await settle();
          const rect=await js("document.querySelector('.conversation-transcript').getBoundingClientRect().toJSON()");
          require('node:fs').writeFileSync(process.env.LXE_COMPACTION_SCREENSHOT.replace(/\.png$/,`-${theme}-${width}.png`),
            (await win.webContents.capturePage({x:Math.floor(rect.x),y:Math.floor(rect.y),width:Math.floor(rect.width),height:Math.min(360,Math.floor(rect.height))})).toPNG());
        }
      }
      await textClick('Long answer');
      const transcript = "document.querySelector('.conversation-transcript')";
      const marker = "document.querySelector('.conversation-compaction-marker')";
      // The fixture toolbar can reflow above the transcript. Compare inside the scroll viewport.
      const markerOffset = `${marker}.getBoundingClientRect().top - ${transcript}.getBoundingClientRect().top`;
      // The long answer renders before the virtualizer has measured it and followed it to the bottom.
      await waitFor(`${transcript}.scrollHeight - ${transcript}.clientHeight > 120 &&
        Math.abs(${transcript}.scrollHeight - ${transcript}.clientHeight - ${transcript}.scrollTop) <= 2`, 'long answer measured at the latest bottom');
      await js(`${transcript}.dispatchEvent(new WheelEvent('wheel',{bubbles:true,deltaY:-800})); ${transcript}.scrollTop = 0`);
      await waitFor(`document.querySelector('.conversation-jump-latest') && ${transcript}.scrollTop <= 1 && ${marker}`, 'reading the top of the long answer');
      const before = await js(markerOffset);
      await js(`${transcript}.scrollTop = 60`);
      await waitFor(`Math.abs(${transcript}.scrollTop - 60) <= 1`, 'transcript scrolled 60 pixels');
      await settle();
      const after = await js(markerOffset);
      assert.ok(Math.abs(before-after-60)<3,`marker scrolls with content: ${before} -> ${after}`);
      const height=await js("document.querySelector('.conversation-transcript').scrollHeight");
      await textClick('Prepend compaction history');
      await waitFor(`document.querySelector('.conversation-transcript').scrollHeight>${height}`,'older history rendered');
      // Compare once row measurement has settled; slow machines need more than two frames.
      let afterPrepend;
      for (let frame = 0; frame < 40; frame++) {
        const previous = afterPrepend;
        await settle();
        afterPrepend = await js(markerOffset);
        if (afterPrepend === previous) break;
      }
      assert.ok(Math.abs(afterPrepend-after)<3,`prepending preserves reading anchor: ${after} -> ${afterPrepend}`);
    });
    return;
  }
  await load('?contracts=1');
  await step('copy, code highlighting and wide tables preserve complete message content',async()=>{
    await js("behavior.mountContent();window.copiedText=null;Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{window.copiedText=text}}})");
    await settle();
    await click('[data-fixture-row=footer] .message-meta-copy');
    assert.ok((await js('copiedText')).includes('const answer = 42;'));
    await waitFor("document.querySelector('code .hljs-keyword')?.textContent==='const'", 'code highlighting completed');
    const table = await js("({text:document.querySelector('td:last-child').textContent,width:document.documentElement.scrollWidth,viewport:innerWidth})");
    assert.equal(table.text,'long-cell-'.repeat(80));
    assert.ok(table.width<=table.viewport+1,'table does not overflow the page');
    assert.equal(await js("document.querySelector('[data-fixture-row=footer] time').dateTime"),'1970-01-01T00:00:00.001Z');
  });
  await step('artifact open/reveal and attachment open send opaque IDs and keep actual failures',async()=>{
    const label = await js("document.querySelector('.turn-file-section').getAttribute('aria-label')");
    assert.match(label, /1$/);
    assert.ok(!(await js("document.querySelector('.turn-file-section').innerText")).includes(label));
    for (const theme of ['light', 'dark']) {
      const border = await js(`(() => {
        document.documentElement.dataset.theme = '${theme}';
        return getComputedStyle(document.querySelector('.turn-file-item')).borderWidth;
      })()`);
      assert.equal(border, '0px');
    }
    await js("document.documentElement.dataset.theme='light'");
    await js("behavior.ui.hold('sessions.file.open');behavior.ui.fail('sessions.file.open',true)");
    await click('.turn-file-card');
    assert.equal(await js("document.querySelector('.turn-file-card').disabled&&document.querySelector('.turn-file-reveal').disabled"),true);
    await js("behavior.ui.release('sessions.file.open')");
    await waitFor("document.querySelector('.turn-file-card-error')?.textContent.includes('EACCES: fixture sessions.file.open denied')",'file error');
    await js("behavior.ui.fail('sessions.file.open',false)");
    await click('.turn-file-card'); await click('.turn-file-reveal'); await click('[data-testid=sent-file-open]');
    const requests=(await state()).calls.filter(c=>c.operation.startsWith('sessions.file.')||c.operation==='sessions.attachment.open');
    assert.deepEqual(requests.map(c=>c.input),[
      {session_id:'content-session',artifact_id:'artifact-handle'}, {session_id:'content-session',artifact_id:'artifact-handle'},
      {session_id:'content-session',artifact_id:'artifact-handle'}, {session_id:'content-session',attachment_id:'attachment-handle'}]);
    assert.equal(await js("Boolean(document.querySelector('.turn-file-card-error'))"),false);
  });
  await step('running status ticks locally while tools expand independently',async()=>{
    const script = '[data-fixture-row="live-codemode"]';
    const status = "document.querySelector('[data-fixture-row=status]')";
    await js(`${status}.scrollIntoView({block:'center', behavior:'instant'})`);
    assert.ok(await js(`!!${status}.querySelector('.live-progress-status .brand-mark[aria-hidden=true]')`),
      'running status shows a decorative companion');
    const animate = await js("!document.hidden && document.documentElement.dataset.motion === 'on' && !matchMedia('(forced-colors: active)').matches");
    if (animate) {
      await waitFor(`!!${status}.querySelector('.progress-sweep[data-activity=visible]')`,
        'running status is in view after scrolling');
    }
    assert.equal(await js(`getComputedStyle(${status}.querySelector('.live-progress-copy')).animationName`),
      animate ? 'process-label-shimmer' : 'none', 'status label shimmers only when visible and motion is enabled');
    await click(script + ' .tool-op-summary');
    assert.equal(await js(`document.querySelector('${script} .tool-op-body .code-block').textContent`), "return await tools.read({path:'orders.csv'})");
    assert.equal(await js(`Boolean(document.querySelector('${script} .code-block + .ui-icon-button'))`), true);
    assert.equal(await js(`Boolean(document.querySelector('${script} .tool-result-full'))`), false);
    await textClick('Finish fixture tool');
    assert.equal(await js(`document.querySelector('${script} .tool-op-summary').dataset.toolStatus`), 'success');
    assert.match(await js(`document.querySelector('${script} .tool-op-body').textContent`), /orders\.csv[\s\S]*order-123/);
    await click(script + ' .tool-op-summary');
    const before=await js("document.querySelector('.live-progress-elapsed').textContent");
    assert.ok(await js("!document.querySelector('[data-fixture-row=status] button') && document.querySelector('[data-fixture-row=status] [aria-live=polite]') !== null"));
    await waitFor(`document.querySelector('.live-progress-elapsed').textContent!==${JSON.stringify(before)}`,'local elapsed time tick');
    assert.equal((await state()).calls.some(c=>c.operation==='sessions.activity'),false,'clock needs no polling request');
  });
  await step('model and thinking menus honor keyboard, pending writes and failure rollback',async()=>{
    await load('?app=1&workspaces=1&contracts=1&section=sessions');
    await click('[data-session-id="Default chat"] .session-index-open');
    // Give the offscreen window an active document so keyboard focus also applies CSS :focus.
    win.webContents.debugger.attach('1.3');
    await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    await waitFor("Boolean(document.querySelector('.conversation-compose-trailing .conversation-model-trigger'))",'model ready');
    const modelTrigger = '.conversation-compose-trailing .conversation-model-trigger';
    const menu = '.conversation-model-menu:popover-open';
    await realClick(modelTrigger);
    assert.ok(await js(`document.querySelector('${menu}').getBoundingClientRect().bottom <= document.querySelector('${modelTrigger}').getBoundingClientRect().top`));
    await checkBorderlessLayer(win, menu, 'composer-model-menu');
    const enabled = `[...document.querySelectorAll('${menu} [role=menuitemradio]:enabled')]`;
    assert.ok(await js(`document.activeElement === ${enabled}[0]`));
    await key('Down');
    assert.ok(await js(`document.activeElement === ${enabled}[1]`));
    await key('Escape');
    assert.equal(await js(`!!document.querySelector('${menu}')`), false);
    assert.equal(await js("document.activeElement.matches('.conversation-compose-trailing .conversation-model-trigger')"),true);
    await realClick(modelTrigger);
    assert.equal(await js(`[...document.querySelectorAll('${menu} [role=menuitemradio]')].find(e=>e.textContent.includes('unavailable-model')).disabled`),true);
    const list = `document.querySelector('${menu} .conversation-model-options')`;
    // Reopening reverses the exit transition. Hit-test the open list after the menu has settled.
    await waitFor(`document.querySelector('${menu}')?.getAnimations().length === 0`, 'model menu settled');
    const { x, y, height, scrollable, hit } = await js(`(() => {
      const options = ${list}, r = options.getBoundingClientRect();
      const x = Math.round(r.x + r.width / 2), y = Math.round(r.y + r.height / 2);
      return { x, y, height: options.scrollHeight, scrollable: options.scrollHeight > options.clientHeight,
        hit: options.contains(document.elementFromPoint(x, y)) };
    })()`);
    assert.ok(scrollable, 'long model list needs a scroll viewport');
    assert.ok(hit, 'wheel lands inside model options');
    const atEnd = `${list}.lastElementChild.getBoundingClientRect().bottom <= ${list}.getBoundingClientRect().bottom + 1`;
    assert.equal(await js(atEnd), false, 'last model starts outside the viewport');
    await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', {
      type: 'mouseWheel', x, y, deltaX: 0, deltaY: height,
    });
    await waitFor(`${list}.scrollTop > 0 && ${atEnd}`, 'native wheel reaches the last model');
    await js("behavior.ui.hold('models.update');behavior.ui.fail('models.update',true)");
    await realClick(menu + ' .ui-menu-item-text', 'next-model');
    assert.equal(await js(`!!document.querySelector('${menu}')`), false);
    await waitFor("document.querySelector('.conversation-compose-trailing .conversation-model-trigger').textContent.includes('next-model')",'optimistic model');
    await js("behavior.ui.release('models.update')");
    await waitFor("document.querySelector('.conversation-compose-trailing .conversation-model-trigger').textContent.includes('fixture-model')",'model rollback');
    assert.ok(await js("document.body.textContent.includes('EACCES: fixture models.update denied')"));
    const thinking = '.conversation-thinking-menu:popover-open';
    await realClick('.conversation-thinking-trigger');
    assert.ok(await js(`document.activeElement.matches('${thinking} [role=radiogroup] [role=radio][aria-checked=true]')`));
    const notches = await js(`document.querySelectorAll('${thinking} [role=radio]').length`);
    for (let i = 0; i < notches && await js("document.activeElement.matches('.conversation-thinking-level')"); i++) {
      await key('Tab', ['shift']);
    }
    assert.ok(await js("document.activeElement.matches('.conversation-thinking-help')"));
    await waitFor("getComputedStyle(document.querySelector('[role=tooltip]:popover-open')).opacity === '1'", 'focused help shows the effort description');
    assert.ok(await js(`document.querySelector('.conversation-thinking-help').ariaDescribedByElements[0]
      === document.querySelector('[role=tooltip]:popover-open')`), 'effort help has an accessible description');
    const thumbColors = [];
    for (const theme of ['dark', 'light']) {
      const colors = await js(`(() => {
        document.documentElement.dataset.theme = '${theme}';
        const menu = document.querySelector('${thinking}');
        const tooltip = menu.querySelector('.conversation-thinking-help').ariaDescribedByElements[0];
        const r = tooltip.getBoundingClientRect();
        const inside = tooltip.matches(':popover-open') && tooltip.parentElement === document.body && r.width > 0 && r.height > 0 && r.left >= 0 && r.top >= 0
          && r.right <= innerWidth && r.bottom <= innerHeight;
        return {
          thumb: getComputedStyle(menu.querySelector('.conversation-thinking-knob')).backgroundColor,
          track: getComputedStyle(menu.querySelector('.conversation-thinking-levels')).backgroundColor,
          inside,
        };
      })()`);
      thumbColors.push(colors.thumb);
      assert.notEqual(colors.thumb, colors.track, theme + ' thumb stands out from the track');
      assert.ok(colors.inside, theme + ' the effort hint is unclipped and on screen');
    }
    assert.notEqual(thumbColors[0], thumbColors[1], 'thumb adapts to the theme');
    await js("behavior.ui.hold('models.thinking.update');behavior.ui.fail('models.thinking.update',true)");
    await realClick(thinking + ' .conversation-thinking-level:last-of-type');
    assert.equal(await js(`document.querySelectorAll('${thinking} .conversation-thinking-level:disabled').length`), notches);
    await js("behavior.ui.release('models.thinking.update')");
    await waitFor("document.querySelectorAll('.conversation-thinking-level')[1].getAttribute('aria-checked')==='true'",'thinking rollback');
    await js("behavior.ui.fail('models.thinking.update',false)");
    await key('Escape');
    assert.equal(await js(`!!document.querySelector('${thinking}')`), false);
    await realClick('.conversation-thinking-trigger');
    await key('Tab'); await key('Enter');
    await waitFor("document.querySelector('.conversation-thinking-level:last-of-type').getAttribute('aria-checked')==='true'",'keyboard thinking selection');
    assert.deepEqual((await state()).calls.filter(c=>c.operation==='models.thinking.update').map(c=>c.input),[
      {level:'high',session_id:'Default chat',selection_version:0},
      {level:'high',session_id:'Default chat',selection_version:0},
    ]);
    win.webContents.debugger.detach();
  });
  await step('message context menus stage, preview and remove quotes without editing the draft', async () => {
    await load('?app=1&workspaces=1&section=sessions&forkFixture=1');
    const session = '[data-session-id="Default chat"] .session-index-open';
    await waitFor(`!!document.querySelector(${JSON.stringify(session)})`, 'conversation available');
    await click(session);
    const body = '.response-final-answer .message-markdown p';
    await waitFor(`document.querySelector(${JSON.stringify(body)})?.textContent === 'assistant one'`, 'first answer');
    const editor = '.reference-editor';
    await focus(editor);
    await win.webContents.insertText('existing draft');
    await settle();
    await js(`Object.defineProperty(navigator, 'clipboard', { configurable:true, value:{ writeText:async text=>{window.copied=text} } });
      window.lxe.desktop.showConversationLinkMenu = async request => {
        window.menuRequest = request;
        getSelection().removeAllRanges();
        return window.menuAction;
      }; void 0;`);
    const menu = async (selector, action, selected = false) => {
      assert.equal(await js(`(() => {
        const element = document.querySelector(${JSON.stringify(selector)});
        const range = document.createRange();
        if (${selected}) {
          range.setStart(element.firstChild, 0);
          range.setEnd(element.firstChild, 9);
          getSelection().removeAllRanges(); getSelection().addRange(range);
        }
        const rect = (${selected} ? range : element).getBoundingClientRect();
        window.menuAction = ${JSON.stringify(action)};
        return !element.dispatchEvent(new MouseEvent('contextmenu', {bubbles:true, cancelable:true, button:2,
          clientX:rect.left + 3, clientY:rect.top + rect.height/2}));
      })()`), true);
      await settle();
    };
    await menu('.user-reference-text', 'copy-message');
    assert.equal(await js("window.copied"), "user one");
    await menu(body, 'copy-message');
    assert.equal(await js("window.copied"), "assistant one");
    assert.equal(await js("menuRequest.kind"), "message");
    await menu(body, 'copy-selection', true);
    assert.equal(await js("window.copied"), "assistant");
    assert.equal(await js("menuRequest.selection"), "copy-and-quote");
    await menu(body, 'quote-selection', true);
    const draft = "sessionStorage.getItem('lxe.composer-draft.' + document.querySelector('.reference-editor').dataset.session)";
    assert.equal(await js(draft), 'existing draft');
    assert.equal(await js("document.activeElement.matches('.reference-editor')"), true);
    await click('.composer-quotes .message-quote-open');
    await waitFor("document.querySelector('.quote-preview blockquote')?.textContent === 'assistant'", 'quote preview');
    await key('Escape');
    assert.equal(await js("!!document.querySelector('.composer-quotes')"), true);
    await click('.composer-quotes .quote-icon');
    assert.equal(await js("!!document.querySelector('.composer-quotes')"), false);
    assert.equal(await js(draft), 'existing draft');
    await win.webContents.insertText('x'.repeat(10000 - (await js(draft)).length));
    await settle();
    const fullDraft = await js(draft);
    assert.equal(fullDraft.length, 10000);
    assert.ok(fullDraft.includes('existing draft'));
    await menu(body, 'quote-selection', true);
    await waitFor("Boolean(document.querySelector('.composer-quotes'))", 'quote added to a long draft');
    assert.equal(await js(draft), fullDraft);
    await click('.composer-quotes .quote-icon');
    await menu(body, 'fork');
    await waitFor("document.querySelector('.conversation-header h2')?.textContent === 'Default chat(1)'", 'fork from reply body');
    assert.deepEqual((await state()).calls.filter(c=>c.operation==='sessions.fork').at(-1).input, { session_id:'Default chat', turn_id:'one' });
    assert.equal(await js("document.querySelector('.reference-editor').textContent"), "");
  });
  await step('selection quotes keep comments separate from the draft until confirmed and sent', async () => {
    await load('?app=1&workspaces=1&section=sessions&forkFixture=1&quoteHistory=1');
    const shopToggle = '[data-workspace-directory="/fixture/shop"] .workspace-group-toggle';
    await waitFor(`!!document.querySelector('${shopToggle}')`, 'shop workspace loaded');
    const wasExpanded = await js(`document.querySelector('${shopToggle}').getAttribute('aria-expanded') === 'true'`);
    if (!wasExpanded) await click(shopToggle);
    await click('[data-session-id="Shop chat 2"] .session-index-open');
    await waitFor("document.querySelector('.response-final-answer .message-markdown p')?.textContent === 'assistant one'", 'shop conversation ready');
    const body = '.response-final-answer .message-markdown p';
    const card = '.selection-quote:not([inert]) .selection-quote-card';
    const field = card + ' textarea';
    const selectText = async () => {
      await js(`(() => {
        const element = document.querySelector('${body}');
        element.scrollIntoView({block:'center'});
        const r = document.createRange(); r.selectNodeContents(element);
        getSelection().removeAllRanges(); getSelection().addRange(r);
      })()`);
      await waitFor("!!document.querySelector('.selection-quote:not([inert]) .quote-trigger')", 'selection quote action');
    };
    const openCard = async () => {
      const point = await js(`(() => { const r = document.querySelector('.quote-trigger').getBoundingClientRect(); return {x: Math.round(r.left+r.width/2), y: Math.round(r.top+r.height/2)}; })()`);
      win.webContents.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...point });
      win.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...point });
      await waitFor(`document.activeElement.matches('${field}')`, 'comment editor focused');
    };
    const select = async () => { await selectText(); await openCard(); };
    const outside = () => js("document.querySelector('.conversation-body').dispatchEvent(new PointerEvent('pointerdown', {bubbles:true,button:0}))");
    await focus('.reference-editor');
    await win.webContents.insertText('my draft');
    await settle();
    const checkQuote = await observeMotion(js, [
      ['.selection-quote:not([inert])', 'opacity'], ['.selection-quote-card', 'opacity'],
      ['.selection-quote[inert]', 'opacity'], ['.message-quote-row', 'opacity'],
    ]);
    await selectText();
    await checkBorderlessLayer(win, '.selection-quote:has(.quote-trigger)', 'selection-toolbar');
    await openCard();
    // The textarea autofocuses on opening. Measure the card's resting shadow after focus leaves.
    await js(`document.querySelector('${field}').blur()`);
    await checkBorderlessLayer(win, '.selection-quote:has(.selection-quote-card)', 'selection-card');
    await outside(); await settle();
    assert.equal(await js(`!!document.querySelector('${card}')`), false);
    await waitFor("!document.querySelector('.selection-quote')", "comment card unmounted after exit");
    await select();
    const fieldHeight = () => js(`document.querySelector('${field}').clientHeight`);
    const initialHeight = await fieldHeight();
    assert.equal(await js(`document.querySelector('${card} blockquote').textContent`), 'assistant one');
    assert.equal(await js("CSS.highlights.get('lxe-quote-source').values().next().value.toString()"), 'assistant one');
    assert.ok(await js(`document.querySelector('${card}').getBoundingClientRect().height <= 70`), 'short excerpt and empty editor stay compact');
    await win.webContents.insertText('line\n'.repeat(3));
    await settle();
    assert.ok(await fieldHeight() > initialHeight, 'multiline comments expand the editor');
    await win.webContents.insertText('line\n'.repeat(20));
    await waitFor(`document.querySelector('${field}').scrollHeight > document.querySelector('${field}').clientHeight`, 'long comment scrolls inside the editor');
    await click(card + ' .quote-icon');
    assert.equal(await js(`!!document.querySelector('${card}')`), false);
    assert.equal(await js("CSS.highlights.has('lxe-quote-source')"), false);
    await select();
    await win.webContents.insertText('unconfirmed');
    await js(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',isComposing:true,bubbles:true,cancelable:true}))`);
    await js(`(() => {
      const field = document.activeElement;
      const enter = () => field.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', bubbles:true, cancelable:true}));
      field.dispatchEvent(new CompositionEvent('compositionstart', {bubbles:true}));
      enter();
      field.dispatchEvent(new CompositionEvent('compositionend', {bubbles:true}));
      enter();
    })()`);
    assert.equal(await js(`document.querySelector('${field}').value`), 'unconfirmed');
    await key('Escape');
    assert.equal(await js(`!!document.querySelector('${card}')`), false);
    assert.equal(await js("document.querySelector('.reference-editor').textContent"), 'my draft');
    await select();
    assert.equal(await js(`document.querySelector('${field}').value`), '');
    await win.webContents.insertText('why?');
    await outside(); await settle();
    assert.equal(await js(`document.querySelector('${field}').value`), 'why?');
    await key('Enter', ['shift']);
    await win.webContents.insertText('details');
    const multilineComment = 'why?\ndetails';
    assert.equal(await js(`document.querySelector('${field}').value`), multilineComment);
    await key('Enter');
    await waitFor("document.querySelector('.composer-quotes .message-quote-open span')?.textContent === 'assistant one'", 'confirmed quote appears in the composer');
    await checkQuote();
    assert.equal(await js(`!!document.querySelector('${card}')`), false);
    assert.equal(await js("document.querySelector('.reference-editor').textContent"), 'my draft');
    assert.equal((await state()).calls.filter(c => c.operation === 'sessions.send').length, 0);
    await click('[data-session-id="Default chat"] .session-index-open');
    await waitFor("!document.querySelector('.composer-quotes')", 'quotes are scoped to their conversation');
    await load('?app=1&workspaces=1&section=sessions&forkFixture=1&quoteHistory=1');
    await waitFor(`!!document.querySelector('[data-session-id="Shop chat 2"] .session-index-open')`, 'shop chat restored');
    await click('[data-session-id="Shop chat 2"] .session-index-open');
    await waitFor("document.querySelector('.reference-editor')?.textContent === 'my draft' && !!document.querySelector('.composer-quotes .message-quote-open')", 'draft and quote restored after reload');
    await click('.composer-quotes .message-quote-open');
    assert.equal(await js("document.querySelector('.quote-preview blockquote').textContent"), 'assistant one');
    assert.equal(await js("document.querySelector('.quote-preview p').textContent"), multilineComment);
    await key('Escape');
    await select();
    await click('.quote-confirm'); // No comment stages an ordinary excerpt.
    const bubble = '.message-card.role-user:has(.sent-message-quotes)';
    const checkBubble = async () => {
      await waitFor(`document.querySelector('${bubble} .user-reference-text')?.textContent === 'my draft'`, 'reader-facing message body');
      assert.equal(await js(`document.querySelector('${bubble}').textContent.includes('<!--')`), false);
      assert.equal(await js(`document.querySelectorAll('${bubble} .quote-icon').length`), 0);
      for (const [index, comment] of [[1, multilineComment], [2, '']]) {
        const group = `${bubble} .sent-message-quote:nth-child(${index})`;
        assert.equal(await js(`document.querySelector('${group} blockquote').innerText`), 'assistant one');
        assert.equal(await js(`document.querySelector('${group} blockquote + p')?.innerText ?? ''`), comment);
        await click(`${group} .sent-quote-open`);
        assert.equal(await js("document.querySelector('.quote-preview blockquote').textContent"), 'assistant one');
        assert.equal(await js("document.querySelector('.quote-preview p')?.textContent ?? ''"), comment);
        await key('Escape');
      }
    };
    await js("behavior.failWorkspaceSend(true)");
    await click('.conversation-send-button');
    await waitFor("document.querySelector('.conversation-compose-error')?.textContent.includes('EACCES')", 'send error');
    assert.equal(await js("document.querySelector('.reference-editor').textContent"), 'my draft');
    assert.equal(await js("!!document.querySelector('.composer-quotes')"), true);
    await js("behavior.failWorkspaceSend(false);behavior.holdWorkspaceSend(true)");
    await click('.conversation-send-button');
    await checkBubble();
    await js("behavior.releaseWorkspaceSend()");
    await waitFor("!document.querySelector('.composer-quotes') && !document.querySelector('.reference-editor').textContent", 'sent quotes clear');
    assert.equal((await state()).calls.findLast(c=>c.operation==='sessions.send').input.text, '<!-- reply 1 -->\n> assistant one\n\nwhy?\ndetails\n\n\n<!-- attach -->\n> assistant one\n\nmy draft');
    await load('?app=1&workspaces=1&section=sessions&forkFixture=1&quoteHistory=1');
    await click('[data-session-id="Shop chat 2"] .session-index-open');
    await checkBubble();
    const longLine = 'unbroken'.repeat(18);
    const history = '<!-- reply 1 -->\n> first line\n> ' + longLine + '\n\nmy comment\n\n\nfinal text';
    await js(`sessionStorage.setItem('sent-quote-fixture.Shop chat 2', ${JSON.stringify(history)})`);
    await load('?app=1&workspaces=1&section=sessions&forkFixture=1&quoteHistory=1');
    await click('[data-session-id="Shop chat 2"] .session-index-open');
    await waitFor(`document.querySelector('${bubble} .user-reference-text')?.textContent === 'final text'`, 'multiline quote from history');
    for (const [lang, lineHeight] of [['en', '22.5px'], ['zh-CN', '24px']]) {
      const typography = await js(`(() => {
        const card = document.querySelector('${bubble}');
        card.lang = '${lang}';
        const metrics = ['.user-reference-text', '.sent-quote-open', 'blockquote + p'].map(selector => {
          const style = getComputedStyle(card.querySelector(selector));
          return [style.fontSize, style.lineHeight, style.fontWeight];
        });
        card.removeAttribute('lang');
        return metrics;
      })()`);
      for (const style of typography) assert.deepEqual(style, ['15px', lineHeight, '400'], lang);
    }
    for (const theme of ['dark', 'light']) {
      const layout = await js(`(() => {
        document.documentElement.dataset.theme = '${theme}';
        const card = document.querySelector('${bubble}');
        const excerpt = card.querySelector('.sent-quote-open');
        const comment = card.querySelector('blockquote + p');
        return {
          excerpt: excerpt.innerText, wraps: excerpt.clientHeight > 2 * parseFloat(getComputedStyle(excerpt).lineHeight),
          fits: excerpt.scrollWidth <= excerpt.clientWidth && excerpt.getBoundingClientRect().right <= card.getBoundingClientRect().right,
          rail: parseFloat(getComputedStyle(excerpt.parentElement).borderInlineStartWidth),
          quoteColor: getComputedStyle(excerpt).color, commentColor: getComputedStyle(comment).color,
          bodyColor: getComputedStyle(card.querySelector('.user-reference-text')).color,
        };
      })()`);
      assert.equal(layout.excerpt, 'first line\n' + longLine);
      assert.ok(layout.wraps && layout.fits && layout.rail > 0, theme + ' inline excerpt wraps within the bubble beside its rule');
      assert.notEqual(layout.quoteColor, layout.commentColor);
      assert.equal(layout.commentColor, layout.bodyColor);
    }
    await click('[data-session-id="Default chat"] .session-index-open');
    if (!wasExpanded) await click(shopToggle);
  });
  await step('long composer quotes keep their remove buttons in view', async () => {
    const quotes = [
      {id: 'plain', text: '合同模板与系统记录的版本。'.repeat(60), comment: ''},
      {id: 'reply', text: 'purchase_contract_'.repeat(70) + '.xlsx\nSecond line', comment: 'Check this version'},
    ];
    await js(`sessionStorage.setItem('lxe.composer-quotes.Default chat', ${JSON.stringify(JSON.stringify(quotes))})`);
    await load('?app=1&workspaces=1&section=sessions&forkFixture=1');
    await click('[data-session-id="Default chat"] .session-index-open');
    const list = '.composer-quotes';
    await waitFor(`document.querySelectorAll('${list} .message-quote-row').length === 2`, 'both quotes restored');
    for (const width of ['', '320px']) {
      await js(`document.querySelector('.conversation-composer').style.maxWidth = '${width}'`);
      await settle();
      const layout = await js(`(() => {
        const list = document.querySelector('.composer-quotes');
        return {
          viewport: list.clientWidth, content: list.scrollWidth,
          rows: [...list.children].map(row => {
            const label = row.querySelector('.message-quote-open > span');
            const button = row.querySelector('.quote-icon'), rect = button.getBoundingClientRect();
            return { truncated: label.scrollWidth > label.clientWidth,
              reachable: button.contains(document.elementFromPoint(rect.x + rect.width/2, rect.y + rect.height/2)) };
          })
        };
      })()`);
      assert.ok(layout.content <= layout.viewport + 1, `quote list overflows: ${JSON.stringify(layout)}`);
      for (const row of layout.rows) assert.ok(row.truncated && row.reachable, JSON.stringify(row));
    }
    for (const quote of quotes) {
      await click(list + ' .message-quote-open');
      assert.equal(await js("document.querySelector('.quote-preview blockquote').textContent"), quote.text);
      assert.equal(await js("document.querySelector('.quote-preview p')?.textContent ?? ''"), quote.comment);
      await key('Escape');
      await click(list + ' .quote-icon');
    }
    assert.equal(await js("!!document.querySelector('.composer-quotes')"), false);
  });
  await step('chat image links open the viewer while context menus keep the enclosing destination', async () => {
    await load('?app=1&workspaces=1&section=sessions&fileLinks=1&chatImages=1');
    await click('[data-session-id="Default chat"] .session-index-open');
    const image = '.conversation-feed img[alt="视频首帧预览"]';
    // A long draft can push the first image outside the lazy-load margin. Scroll up as a reader would.
    await waitFor("!!document.querySelector('.conversation-feed .chat-markdown-image')", 'image placeholders in the conversation');
    await js(`{
      const feed = document.querySelector('.conversation-transcript');
      feed.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -600 }));
      feed.querySelector('.chat-markdown-image').scrollIntoView({ block: 'center', behavior: 'instant' });
    }`);
    await waitFor(`document.querySelector('${image}')?.naturalHeight === 1024`, 'portrait image decoded inline');
    const svg = '.conversation-feed img[alt="示意图"]';
    await js(`document.querySelector('.markdown-file-link[title="diagram.svg"]').scrollIntoView({ block: 'center' })`);
    await waitFor(`document.querySelector('${svg}')?.naturalWidth > 0`, 'viewBox-only SVG decoded inline');
    // A decoded SVG can still collapse to 0 × 0 inside the file link.
    for (const [selector, ratio] of [[image, 9 / 16], [svg, 8 / 5]]) {
      const [width, height, viewport] = await js(`(() => {
        const rect = document.querySelector('${selector}').getBoundingClientRect();
        return [rect.width, rect.height, window.innerHeight];
      })()`);
      assert.ok(width > 0 && height > 0, `${selector} rendered at ${width} × ${height}`);
      assert.ok(height <= Math.min(320, viewport / 2));
      assert.ok(Math.abs(width / height - ratio) < 0.01);
    }
    await js(`document.querySelector('.markdown-file-link[title="missing.png"]').scrollIntoView({ block: 'center' })`);
    await waitFor("!!document.querySelector('.chat-markdown-image[title*=ENOENT]')", 'missing image falls back to a file link');
    const linkedImage = 'a[href="https://example.com/docs"] > .chat-markdown-image';
    await js(`document.querySelector('${linkedImage}').scrollIntoView({ block: 'center' })`);
    await waitFor(`document.querySelector('${linkedImage} > img[alt="链接图片"]')?.naturalHeight === 1024`, 'image decoded inside the explicit link');
    assert.ok(!(await state()).calls.some(call => call.operation === 'read-workspace-image' && call.input.path.includes('outside')));
    const verifyViewer = async selector => {
      await click(selector);
      await waitFor("document.querySelector('dialog:modal .image-preview-stage img')?.naturalHeight === 1024", 'original in the image viewer');
      assert.equal(await js("!!document.querySelector('.file-sidebar')"), false, "viewing an image leaves the sidebar closed");
      await click('dialog:modal .image-preview-close');
      await waitFor("!document.querySelector('.sent-image-dialog')", 'viewer exited');
    };
    await verifyViewer(image);
    await js("window.lxe.desktop.showConversationLinkMenu = async request => { window.lastLinkMenu = request; }; void 0;");
    for (const alt of ['链接图片', '文件链接图片', '远程图片']) {
      const selector = '.conversation-feed img[alt="' + alt + '"]';
      const target = alt === '文件链接图片' ? '.markdown-file-link[title="reports/测试 report.md"] > .chat-markdown-image' : selector;
      await js(`document.querySelector('${target}').scrollIntoView({block:'center'})`);
      await waitFor(`document.querySelector('${selector}')?.naturalHeight === 1024`, 'linked image loaded');
      await verifyViewer(selector);
      assert.ok(await js(`!document.querySelector('${selector}').dispatchEvent(new MouseEvent('contextmenu', { bubbles:true, cancelable:true, button:2 }))`));
      if (alt !== '文件链接图片') assert.equal(await js("lastLinkMenu.url"), 'https://example.com/docs');
      else assert.equal(await js("lastLinkMenu.ref.path"), 'reports/测试 report.md');
    }
    await verifyViewer('.conversation-feed .markdown-file-link[title=".lxeagent/artifacts/images/首 帧.png"]:not(:has(.chat-markdown-image))');
    await verifyViewer('.conversation-feed .markdown-file-link[data-linked-path="../outside.png"]');
    assert.ok((await state()).calls.some(call => call.operation === 'prepare' && call.input.ref.session_id === 'Default chat'
      && call.input.ref.kind === 'workspace' && call.input.ref.path === '.lxeagent/artifacts/images/首 帧.png'));
    await js("localStorage.removeItem('lxe.file-preview.v1.Default chat')");
  });
  await step('assistant Markdown links open in the originating session file sidebar', async () => {
    await load('?app=1&workspaces=1&section=sessions&fileLinks=1');
    const report = '.conversation-feed .markdown-file-link[title="reports/测试 report.md"]';
    const website = '.conversation-feed .message-markdown a[href="https://example.com/docs"]';
    const shopToggle = '[data-workspace-directory="/fixture/shop"] .workspace-group-toggle';
    await waitFor(`Boolean(document.querySelector(${JSON.stringify(shopToggle)}))`, 'shop workspace');
    await click(shopToggle);
    for (const session of ['Default chat', 'Shop chat 1']) {
      const row = `[data-session-id="${session}"] .session-index-open`;
      await waitFor(`Boolean(document.querySelector(${JSON.stringify(row)}))`, 'session in sidebar');
      await click(row);
      await waitFor(`document.querySelector('.conversation-header h2')?.textContent === ${JSON.stringify(session)} && Boolean(document.querySelector(${JSON.stringify(report)}))`, 'report link in selected chat');
      if (session === 'Default chat') {
        async function checkHover(selector, theme) {
          const element = `document.querySelector(${JSON.stringify(selector)})`;
          const colors = () => js(`((s) => [s.color, s.textDecorationColor])(getComputedStyle(${element}))`);
          await js(`${element}.scrollIntoView({ block: 'center' })`);
          win.webContents.sendInputEvent({ type: 'mouseMove', x: 1, y: 1 });
          await settle();
          const [text, underline] = await colors();
          assert.notEqual(underline, text);
          // The link can wrap; aim at its first line box.
          const point = await js(`((r) => ({x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2)}))(${element}.getClientRects()[0])`);
          assert.ok(await js(`${element}.contains(document.elementFromPoint(${point.x}, ${point.y}))`), `${theme} ${selector} is visible`);
          win.webContents.sendInputEvent({ type: 'mouseMove', ...point });
          await waitFor(`${element}.matches(':hover')`, `${theme} ${selector} hover`);
          assert.deepEqual(await colors(), [text, text], `${theme} ${selector} hover colors`);
          win.webContents.sendInputEvent({ type: 'mouseMove', x: 1, y: 1 });
          await settle();
          assert.deepEqual(await colors(), [text, underline]);
          return [text, underline];
        }
        for (const theme of ['dark', 'light']) {
          // Release follow mode so both links can scroll into view.
          await js(`document.documentElement.dataset.theme = ${JSON.stringify(theme)};
            document.querySelector('.conversation-transcript').dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -50 }))`);
          const fileColors = await checkHover(report, theme);
          assert.deepEqual(await checkHover(website, theme), fileColors);
        }
      }
      await focus(report);
      await key('Enter');
      await waitFor(`document.querySelector('.file-sidebar .file-markdown h1')?.textContent === ${JSON.stringify('Report from ' + session)}`, 'report from the selected workspace');
      assert.ok((await state()).calls.some(call => call.operation === 'prepare' && call.input.ref.kind === 'workspace'
        && call.input.ref.path === 'reports/测试 report.md' && call.input.ref.session_id === session));
      await click(report);
      assert.equal(await js("document.querySelectorAll('.file-tab [role=tab]').length"), 1);
    }
    await click('.conversation-feed .markdown-file-link[title="missing.txt"]');
    await waitFor("!!document.querySelector('.file-sidebar .file-failure-panel')", 'missing file feedback in sidebar');
    const link = line => `.conversation-feed .markdown-file-link[title="scripts/source.ts:${line}"]`;
    for (const line of [42, 50, 42, 6500]) {
      await click(link(line));
      await waitFor(`(() => {
        const row = document.querySelector('.file-sidebar .file-target-line[data-line="${line}"]');
        const viewport = row?.closest('.file-text-scroll')?.getBoundingClientRect();
        return row?.textContent === '// source line ${line}' && row.getBoundingClientRect().top >= viewport.top && row.getBoundingClientRect().bottom <= viewport.bottom;
      })()`, 'visible source line ' + line);
    }
    assert.equal(await js("Array.from(document.querySelectorAll('.file-tab [role=tab]')).filter(tab => tab.textContent.includes('source.ts')).length"), 1);
    await click('.file-text-actions button:first-of-type');
    await waitFor("!!document.querySelector('.file-sidebar .code-line[data-line=\"1\"]')", 'return to beginning of distant source link');
    await click(link(9999));
    await waitFor("!!document.querySelector('.file-sidebar .file-line-missing')", 'line past end of file');
    const menu = async (selector, action) => js(`(() => {
      window.lxe.desktop.showConversationLinkMenu = async request => { window.lastLinkMenu = request; return ${JSON.stringify(action)}; };
      const link = document.querySelector(${JSON.stringify(selector)});
      return !link.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }));
    })()`);
    assert.equal(await menu('.conversation-feed .markdown-file-link[data-linked-path="/fixture/shared/reference.ts"]', 'preview'), true);
    assert.deepEqual(await js("lastLinkMenu.ref"), { kind: 'linked', session_id: 'Shop chat 1', path: '/fixture/shared/reference.ts' });
    await waitFor("document.querySelectorAll('.file-sidebar .file-target-line').length === 9", 'external file source range');
    assert.deepEqual(await js("Array.from(document.querySelectorAll('.file-sidebar .file-target-line'), row => Number(row.dataset.line))"),
      [42, 43, 44, 45, 46, 47, 48, 49, 50]);
    assert.ok((await state()).calls.some(call => call.operation === 'prepare' && call.input.ref.kind === 'linked'
      && call.input.ref.path === '/fixture/shared/reference.ts' && call.input.ref.session_id === 'Shop chat 1'));

    await js(`Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.copied = text; } } });
      let live;
      window.lxe.tools = { subscribe: () => () => {}, call: async ({operation, input}) => {
        if (operation === 'browser.create') return live ??= { ...input, viewId: 42, title: 'Docs' };
        if (operation === 'browser.mount') return live;
        if (operation === 'browser.viewport') window.chosenViewport = input;
        if (operation === 'browser.layout') { window.browserLayout = input; return {}; }
      } }; void 0;`);
    assert.equal(await menu(website, 'copy-message'), true);
    await waitFor("window.copied?.includes('[查看完整分析]')", 'copy the whole reply from the website menu');
    assert.equal(await js("lastLinkMenu.fork"), true);
    assert.equal(await menu(website, 'sidebar'), true);
    await waitFor("window.browserLayout?.viewId === 42 && window.browserLayout.layout?.width > 0", 'open website in an active browser tab');
    assert.equal(await js("document.querySelector('.tool-browser-restore') === null"), true);
    await click('.tool-browser .browser-toolbar-actions button[aria-haspopup="menu"]');
    const viewportChoices = '[role=menu][aria-label=Viewport] [role=menuitemradio]';
    await waitFor(`document.querySelectorAll('${viewportChoices}').length === 5`, 'browser viewport choices');
    await js(`document.querySelectorAll('${viewportChoices}')[1].click()`);
    await waitFor("window.chosenViewport?.size?.width === 375", 'mobile viewport');
    assert.deepEqual(await js("chosenViewport.size"), { width: 375, height: 812 });
    assert.equal(await js("chosenViewport.id === browserLayout.id"), true);
    assert.equal(await js("JSON.parse(localStorage.getItem('lxe.file-preview.v1.Shop chat 1')).tabs.find(t => t.kind === 'browser').url"), 'https://example.com/docs');
    assert.equal(await menu(website, 'fork'), true);
    await waitFor("document.querySelector('.conversation-header h2')?.textContent === 'Default chat(1)'", 'fork from the linked reply');
    assert.deepEqual((await state()).calls.filter(call => call.operation === 'sessions.fork').at(-1).input, { session_id: 'Shop chat 1', turn_id: 'one' });
  });
};
