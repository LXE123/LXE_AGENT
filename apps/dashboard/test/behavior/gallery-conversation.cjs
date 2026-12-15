const assert = require("node:assert/strict");

// One renderer visit per theme. Each change mounts a fresh production conversation window.
module.exports = async function checkConversation({ theme, js, wait, settle, click, hover, themeColor }) {
  const passed = [];
  const scene = async name => {
    await js(`(() => {
      const select = document.querySelector('.gallery-conversation-options select');
      select.value = '${name}';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await wait(`document.querySelector('[data-scene="${name}"] [data-conversation-row]')`);
    await settle();
  };
  const fits = async () => {
    // The attachment strip deliberately extends into the gutter to fit the focus ring.
    // Check the actual cards and the scroll viewport, including rows that clip their content.
    const layout = await js(`(() => {
      const view = document.querySelector('.conversation-transcript');
      const cards = [...view.querySelectorAll('.message-card, .sent-quote-open, .sent-file-card, .turn-file-item')];
      const overflow = [view, ...cards].filter(el => el.scrollWidth > el.clientWidth + 1);
      return { cards: cards.length, overflow: overflow.map(el => [el.className, el.clientWidth, el.scrollWidth]) };
    })()`);
    assert.ok(layout.cards > 0 && !layout.overflow.length, `${theme}: ${JSON.stringify(layout)}`);
  };

  await wait("document.querySelector('.conversation-feed')?.innerText.includes('其余 5 条各不相同')");
  assert.equal(await js("getComputedStyle(document.body).backgroundColor"), await themeColor("--bg"));
  await fits();
  passed.push(`conversation/${theme}: full history fits the themed viewport`);

  await scene("process");
  const header = month => `[data-display-group="${month}"] .tool-batch-toggle`;
  assert.equal(await js("document.querySelectorAll('.live-progress-status, .conversation-process-toggle').length"), 0);
  await wait("document.querySelectorAll('.tool-batch-toggle[aria-expanded=false]').length === 2");
  assert.equal(await js("document.querySelectorAll('.tool-op-list').length"), 0);
  for (const month of ["10", "11"]) {
    const group = header(month);
    assert.equal(await js(`document.querySelector('${group}').textContent`), `读取 orders-${month}.csv，运行 1 条命令`);
    assert.equal(await js(`getComputedStyle(document.querySelector('${group} bdi')).color`), await themeColor("--text"));
    await click(group);
  }
  await wait("document.querySelectorAll('.tool-op-list').length === 4");
  const turns = await js(`["10", "11"].map(month => {
    const rect = selector => document.querySelector(selector).getBoundingClientRect();
    const top = rect('[data-display-group="' + month + '"] .tool-batch-toggle');
    const [first, last] = [...document.querySelectorAll('[data-display-group="' + month + '"] .tool-op-list')];
    const a = first.getBoundingClientRect(), b = last.getBoundingClientRect();
    const answer = rect('[data-conversation-row="result-' + month + '"] .message-with-meta');
    return { before: a.top - top.bottom, seam: b.top - a.bottom, after: answer.top - b.bottom,
      radii: [getComputedStyle(first).borderBottomLeftRadius, getComputedStyle(last).borderTopLeftRadius] };
  })`);
  for (const row of turns) {
    assert.deepEqual(row.radii, ["0px", "0px"]);
    assert.ok(Math.abs(row.seam) < 1 && row.before > 0 && row.after > 0, JSON.stringify(row));
  }
  for (const gap of ["before", "after"]) assert.ok(Math.abs(turns[0][gap] - turns[1][gap]) < 1, JSON.stringify(turns));
  await click(header("11"));
  await wait("document.querySelectorAll('.tool-op-list').length === 2");
  assert.equal(await js("document.querySelectorAll('.response-final-answer').length"), 2);
  passed.push(`conversation/${theme}: invisible items preserve gaps, joined tools and folding`);

  await scene("special");
  await wait("document.querySelector('.user-question-summary dd')?.textContent.includes('全部店铺')");
  assert.equal(await js("getComputedStyle(document.querySelector('.conversation-compaction-marker')).color"), await themeColor("--text-soft"));
  assert.ok(await js("document.querySelector('.ui-inline-error')?.textContent.includes('ENOENT')"));
  passed.push(`conversation/${theme}: answered question, compaction and error`);

  await click('.gallery-conversation-options .ui-segment:has([value="narrow"])');
  await click('.gallery-conversation-options .ui-segment:has([value="large"])');
  await scene("user");
  assert.equal(await js("document.querySelector('.conversation-transcript').offsetWidth"), 360);
  assert.equal(await js("document.documentElement.dataset.fontSize"), "large");
  assert.equal(await js("document.querySelectorAll('.sent-quote-open').length"), 2);
  const disclosure = '[data-conversation-row="user:long"] .user-message-toggle';
  await wait(`document.querySelector('.sent-attachment') && document.querySelector('${disclosure}[aria-expanded=false]')`);
  await click(disclosure);
  await wait(`document.querySelector('${disclosure}[aria-expanded=true]')`);
  await fits();
  await click(disclosure);
  await wait(`document.querySelector('[data-conversation-row="user:long"] .user-message-preview[data-truncated]')`);
  await fits();
  passed.push(`conversation/${theme}: narrow large-type quoted message, attachment and disclosure`);

  await scene("answer");
  await wait("document.querySelector('.chat-markdown-image img')?.naturalWidth && document.querySelector('.message-markdown table')");
  await fits();
  passed.push(`conversation/${theme}: inline image and table fit narrow replies`);

  await scene("files");
  await wait("document.querySelectorAll('.turn-file-item').length === 5");
  await hover('[data-display-group="two"] .turn-file-item:last-child .turn-file-card');
  await wait("document.querySelector('[data-display-group=two][data-answer-active=true] .answer-footer')");
  const footerState = await js(`(() => {
    const footer = document.querySelector('[data-display-group=two] .answer-footer .message-meta');
    const time = footer.querySelector('time').textContent;
    return { timeOnly: !!time && footer.textContent === time, fits: footer.scrollWidth <= footer.clientWidth + 1 };
  })()`);
  assert.deepEqual(footerState, { timeOnly: true, fits: true });
  const files = await js(`[...document.querySelectorAll('.turn-file-section')].map(section => {
    const row = section.parentElement;
    const box = section.getBoundingClientRect();
    const name = section.querySelector('.turn-file-item:last-child .turn-file-name');
    return { before: box.top - row.previousElementSibling.querySelector('.message-with-meta').getBoundingClientRect().bottom,
      after: row.nextElementSibling.querySelector('.answer-footer').getBoundingClientRect().top - box.bottom,
      clipped: name.scrollWidth > name.clientWidth && getComputedStyle(name).textOverflow === "ellipsis" };
  })`);
  assert.equal(files.length, 2);
  for (const file of files) assert.ok(Math.abs(file.before - 14) < 1 && Math.abs(file.after - 12) < 1, JSON.stringify(files));
  assert.ok(files[1].clipped);
  await fits();
  passed.push(`conversation/${theme}: single and grouped files keep answer and footer spacing`);
  return passed;
};
