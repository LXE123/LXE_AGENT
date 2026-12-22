// Serialized into the isolated world for masking and typing checks.
// Remember password fields even if a "show password" button changes their type.
export function fieldDetector(forTyping = false) {
  const state = globalThis as typeof globalThis & { protectedFields?: WeakSet<Element> };
  const protectedFields = state.protectedFields ??= new WeakSet<Element>();
  // Unlabelled card fields may look like order numbers. Use the checksum
  // only as a fallback, never to unmask a field identified by its label.
  function looksLikeCard(value: string) {
    if (value.length > 64) return false;
    const digits = value.normalize("NFKC").replace(/[\s\p{Cf}-]/gu, "");
    if (!/^\d{13,19}$/.test(digits)) return false;
    let total = 0;
    for (let i = digits.length - 1; i >= 0; i--) {
      const digit = Number(digits[i]);
      const n = (digits.length - i) % 2 ? digit : digit * 2;
      total += n > 9 ? n - 9 : n;
    }
    return total % 10 === 0;
  }
  type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
  return (el: Field) => {
    if (el.type === "password") protectedFields.add(el);
    if ((!forTyping && !el.value) || /^(hidden|checkbox|radio|submit|button|reset|image)$/.test(el.type)) return false;
    if (protectedFields.has(el)) return true;
    const style = getComputedStyle(el);
    const security = style.getPropertyValue("-webkit-text-security");
    let label = [el.autocomplete, el.name, el.id, el.getAttribute("aria-label"), el.getAttribute("placeholder")].join(" ");
    if ((security && security !== "none") || /text-security/i.test(style.fontFamily)) {
      protectedFields.add(el);
      return true;
    }
    // A typing notice can quote an existing value. Check even empty fields
    // before insertion, and err on the side of withholding the entire notice.
    if (forTyping) {
      const root = el.getRootNode() as Document | ShadowRoot;
      const ids = el.getAttribute("aria-labelledby")?.split(/\s+/).slice(0, 9) ?? [];
      const labels = [...Array.from(el.labels ?? []).slice(0, 9), ...ids.map(id => root.getElementById(id))];
      label = [label, el.title, ...labels.map(l => l?.textContent?.slice(0, 200))].join(" ")
        .replace(/([a-z])([A-Z])/g, "$1 $2").replace(/(zip|post|postal|promo|coupon|discount|country|area)[^a-z]?code/gi, "");
      if (/pass(?!enger)|pwd|secret|token|recover|phrase|mnemonic|seed|2fa|mfa|code|cvn|social.?sec|key(?!word)|otp|pin\b|csc|card|cc-|ccn|密钥|助记词|口令|令牌|动态码/i.test(label)
          || /(?:\p{Nd}[\s-]*){13}|\p{Nd}{3}[\s-]\p{Nd}{2}[\s-]\p{Nd}{4}|-----BEGIN|otpauth/iu.test(el.value)) return true;
    } else label += " " + (el.labels?.[0]?.textContent ?? "");
    const codeCell = el.getAttribute("maxlength") === "1" && /^\d$/.test(el.value);
    return codeCell || /password|passcode|one.?time.?code|verification.?code|security.?code|\botp|\bpin\b|cvv|cvc|cc-(number|csc|exp)|card.?number|\bssn\b|密码|验证码|卡号|安全码/i.test(label)
      || looksLikeCard(el.value) || /^\d{3}-\d{2}-\d{4}$/.test(el.value.trim());
  };
}

// Called on both sides of insertText. Only quote a visible, focused native
// field. A contenteditable editor may span several unrelated DOM nodes.
function typingField(sensitive: ReturnType<typeof fieldDetector>) {
  return (expected: Element | null | undefined) => {
    let el = document.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    if (el !== expected || !(el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement)
      || el.readOnly || el.matches(":disabled,[aria-readonly=true],[aria-disabled=true]")
      || el.validity.badInput || el.value.length > 20_000 || sensitive(el)) return;
    if (el instanceof HTMLInputElement && !/^(text|email|url|tel|search|number)$/.test(el.type)) return;
    const fill = getComputedStyle(el).getPropertyValue("-webkit-text-fill-color");
    if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true })
      || (fill.startsWith("rgba(") && fill.endsWith(", 0)")) || fill.endsWith(" / 0)")) return;
    const r = el.getBoundingClientRect();
    const left = Math.max(0, r.left), right = Math.min(innerWidth, r.right);
    const top = Math.max(0, r.top), bottom = Math.min(innerHeight, r.bottom);
    if (right - left < 5 || bottom - top < 5) return;
    const x = (left + right) / 2, y = (top + bottom) / 2;
    let hit = document.elementFromPoint(x, y);
    while (hit?.shadowRoot) {
      const child = hit.shadowRoot.elementFromPoint(x, y);
      if (!child || child === hit) break;
      hit = child;
    }
    if (hit === el) return el;
  };
}

export type TypingField = ReturnType<typeof typingField>;
export const typingFieldCode = `(${typingField.toString()})((${fieldDetector.toString()})(true))`;
