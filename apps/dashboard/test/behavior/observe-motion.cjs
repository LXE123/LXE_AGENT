const assert = require("node:assert/strict");

// Record starts during real interactions instead of sampling a short animation
// at a fixed time. Ignore animations on unrelated rows, such as loading spinners.
module.exports = async function observeMotion(js, checks) {
  await js(`{
    const checks = ${JSON.stringify(checks)}, seen = new Set();
    const complete = Promise.withResolvers();
    const record = event => {
      for (const [selector, name] of checks) {
        if (event.target.matches(selector) && (event.propertyName || event.animationName) === name) seen.add(selector);
      }
      if (seen.size === checks.length) complete.resolve();
    };
    document.addEventListener("transitionrun", record);
    document.addEventListener("animationstart", record);
    window.endMotionCheck = async () => {
      const reduced = document.documentElement.dataset.motion === "off";
      if (reduced) {
        // There is no start event to wait for when motion is off.
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      } else if (seen.size < checks.length) {
        // Input delivery and the transition start can span multiple compositor frames.
        const timer = setTimeout(complete.resolve, 1500);
        await complete.promise;
        clearTimeout(timer);
      }
      document.removeEventListener("transitionrun", record);
      document.removeEventListener("animationstart", record);
      return { seen: [...seen], reduced };
    };
  } true`);
  return async () => {
    const { seen, reduced } = await js("window.endMotionCheck()");
    assert.deepEqual(seen.sort(), reduced ? [] : checks.map(([selector]) => selector).sort());
  };
};
