const assert = require("node:assert/strict");

// Record starts during real interactions instead of sampling a short animation
// at a fixed time. Ignore animations on unrelated rows, such as loading spinners.
module.exports = async function observeMotion(js, checks) {
  await js(`{
    const checks = ${JSON.stringify(checks)}, seen = new Set();
    const record = event => {
      for (const [selector, name] of checks) {
        if (event.target.matches(selector) && (event.propertyName || event.animationName) === name) seen.add(selector);
      }
    };
    document.addEventListener("transitionrun", record);
    document.addEventListener("animationstart", record);
    window.endMotionCheck = () => {
      document.removeEventListener("transitionrun", record);
      document.removeEventListener("animationstart", record);
      return { seen: [...seen], reduced: matchMedia("(prefers-reduced-motion: reduce)").matches };
    };
  } true`);
  return async () => {
    const { seen, reduced } = await js("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(window.endMotionCheck()))))");
    assert.deepEqual(seen.sort(), reduced ? [] : checks.map(([selector]) => selector).sort());
  };
};
