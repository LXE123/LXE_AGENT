// Resolve the tokens in the focused control's scope. Chips, segments and cards
// paint on a sibling or ancestor of the native element that owns keyboard focus.
const assert = require("node:assert/strict");

async function assertFocus(js, token, painted, stateShadow) {
  const result = await js(`(async () => {
    const target = document.activeElement;
    const el = ${painted ? "document.querySelector(" + JSON.stringify(painted) + ")" : "target"};
    const style = getComputedStyle(el);
    await Promise.all(el.getAnimations().filter(a => a instanceof CSSTransition).map(a => a.finished.catch(() => {})));
    const probe = el.parentElement.appendChild(document.createElement("span"));
    probe.style.boxShadow = style.getPropertyValue(${JSON.stringify(token)}) + ${JSON.stringify(stateShadow ? ", " + stateShadow : "")};
    probe.style.color = style.getPropertyValue(${JSON.stringify(token === "--focus-invalid-glow-shadow" ? "--focus-invalid-color" : "--focus-color")});
    const expected = getComputedStyle(probe);
    const result = { visible: target.matches(":focus-visible"), actual: style.boxShadow, expected: expected.boxShadow,
      outline: style.outline, offset: style.outlineOffset, border: style.borderTopColor, accent: expected.color };
    probe.remove();
    return result;
  })()`);
  assert.ok(result.visible, "native keyboard/text focus");
  assert.notEqual(result.expected, "none", token);
  assert.equal(result.actual, result.expected, painted || token);
  assert.equal(result.outline, "rgba(0, 0, 0, 0) solid 1px");
  assert.equal(result.offset, token === "--focus-shadow-inset" ? "-1px" : "0px");
  if (["--focus-glow-shadow", "--focus-invalid-glow-shadow"].includes(token)) assert.equal(result.border, result.accent);
}
module.exports = { assertFocus };
