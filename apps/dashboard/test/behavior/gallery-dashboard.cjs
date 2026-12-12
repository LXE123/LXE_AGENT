const assert = require("node:assert/strict");

module.exports = async function checkDashboard({ theme, js, wait, click, tabTo, key, insertText, measure, token, themeColor }) {
  const passed = [];
  const showPage = value => click(`.gallery-dashboard > :first-child .ui-segment:has([value="${value}"])`);
  const active = ".desktop-settings-nav-item.active";
  const layout = await js(`(() => {
    const row = document.querySelector('${active}');
    const title = row.querySelector('strong');
    const dot = row.querySelector('.desktop-settings-dirty-dot').getBoundingClientRect();
    return {
      truncated: title.clientWidth > 0 && title.scrollWidth > title.clientWidth && getComputedStyle(title).textOverflow === 'ellipsis',
      dotVisible: dot.width > 0 && title.getBoundingClientRect().right <= dot.left + 1 && dot.right <= row.getBoundingClientRect().right,
      blocked: document.querySelector('.gallery-settings .desktop-section-actions [type=submit]').disabled,
    };
  })()`);
  assert.deepEqual(layout, { truncated: true, dotVisible: true, blocked: true });
  assert.equal((await measure(active)).background, await themeColor("--fill-selected"));
  passed.push(`dashboard/${theme}: a narrow settings rail retains the dirty dot and credentials block submission`);

  const search = ".desktop-settings-search input";
  await tabTo(search);
  await key("Tab");
  assert.equal((await measure(".desktop-settings-nav-item:focus-visible")).shadow, await token("--focus-shadow-inset", "boxShadow"));
  await click(search);
  await insertText("语言");
  await wait("document.querySelector('.desktop-search-match')?.textContent === '界面语言'");
  assert.ok(await js(`(() => {
    const row = document.querySelector('.desktop-settings-nav-item');
    const hint = row.querySelector('.desktop-search-match').getBoundingClientRect();
    return hint.height > 1 && hint.right <= row.querySelector('.desktop-settings-dirty-dot').getBoundingClientRect().left + 1
      && row.scrollWidth <= row.clientWidth;
  })()`));
  await key("Escape");
  await wait("document.querySelector('.desktop-settings-nav-item.active .desktop-settings-dirty-dot')");
  await insertText("no-matching-setting");
  await wait("document.querySelector('.desktop-settings-search-empty') && !document.querySelector('.desktop-settings-nav-item')");
  await click(".desktop-settings-search button");
  await wait("document.querySelector('.desktop-settings-nav-item.active .desktop-settings-dirty-dot')");
  await js("document.querySelectorAll('.gallery-settings input[role=switch]')[1].click()");
  await wait("document.querySelector('.gallery-settings .desktop-section-actions [type=submit]:enabled')");
  await click(".gallery-settings .desktop-section-actions [type=submit]");
  await wait("!document.querySelector('.gallery-settings .desktop-settings-dirty-dot, .gallery-settings [type=submit]')");
  passed.push(`dashboard/${theme}: settings keyboard focus, empty search and restored selection`);

  await showPage("models");
  const cards = await js(`[...document.querySelectorAll('.model-card')].map(card =>
    [card.dataset.credentialSource, card.querySelector('select').value, card.matches('[aria-current=true]'),
      Boolean(card.querySelector('.model-variant-current'))])`);
  assert.deepEqual(cards, [["cloud", "deepseek-v4-flash", true, true], ["local", "deepseek-v4-flash", false, false]]);
  await js(`(() => {
    const select = document.querySelector('[data-model-source=cloud] select');
    select.value = 'deepseek-flash';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await wait("document.querySelector('.model-showcase-unavailable') && !document.querySelector('.model-variant-current')");
  assert.equal(await js("document.querySelector('[data-model-source=local] select').value"), "deepseek-v4-flash");
  passed.push(`dashboard/${theme}: cloud availability and current badges stay independent of the local namesake`);

  await showPage("task");
  const toggle = ".skill-task-choices button";
  await click(toggle);
  assert.equal(await js("document.querySelectorAll('.skill-task-chips input:checked').length"), 3);
  assert.equal((await measure(".skill-task-chips .ui-chip-body")).background, await themeColor("--accent"));
  await click(toggle);
  await wait("document.querySelector('.skill-task-choices[aria-invalid=true] [role=alert]')");
  assert.equal(await js("document.querySelectorAll('.skill-task-chips input:checked').length"), 0);
  passed.push(`dashboard/${theme}: task multiselect shows checked chips and inline validation after clearing`);

  await showPage("activity");
  await click('.usage-chart-side .ui-segment:has([value="line"])');
  await wait("document.querySelector('.usage-chart-lines polyline') && !document.querySelector('.usage-chart-bar')");
  await tabTo('.usage-chart-day:last-of-type');
  await key("Left");
  await wait(`(() => {
    const days = document.querySelectorAll('.usage-chart-day');
    return days.length === 7 && document.activeElement === days[5] &&
      document.querySelector('.usage-chart-tooltip strong')?.textContent === days[5].dataset.day;
  })()`);
  await key("Escape");
  assert.equal(await js("document.querySelector('.usage-chart-tooltip') === null"), true);
  passed.push(`dashboard/${theme}: line chart follows keyboard focus and Escape hides the tooltip`);
  return passed;
};
