import { useCallback, useLayoutEffect, useRef, useState } from "react";

// A reversed transition cancels its old promise. A new owner must never
// receive the old close callback, even if it opens in the same frame.
export function afterFade(element: HTMLElement | null, release: () => void) {
  const fade = element?.getAnimations().find(animation =>
    animation instanceof CSSTransition && animation.transitionProperty === "opacity");
  if (!fade) {
    release();
    return;
  }
  let current = true;
  const finish = () => { if (current) release(); };
  void fade.finished.then(finish, finish);
  return () => { current = false; };
}

// A floating surface can keep its last content while inert. Closing it
// does not delay focus restoration, and replacing the content cancels exit.
export function useExitState<T extends HTMLElement, V>() {
  const ref = useRef<T>(null);
  const [state, setState] = useState<{ value: V; open: boolean }>();
  const setValue = useCallback((value: V | undefined) => {
    setState(current => value !== undefined ? { value, open: true }
      : current?.open ? { ...current, open: false } : current);
  }, []);
  useLayoutEffect(() => {
    if (state && !state.open) return afterFade(ref.current, () => setState(current => current === state ? undefined : current));
  }, [state]);
  return { ref, value: state?.value, open: !!state?.open, setValue };
}

// Release focus and layout immediately. Keep only the outgoing surface until
// its CSS fade ends. No timers, and no extra wait with reduced motion.
export function useExitPresence<T extends HTMLElement>(open: boolean, owner = "") {
  const ref = useRef<T>(null);
  const [lastOpen, setLastOpen] = useState(open ? owner : null);
  const exiting = !open && lastOpen === owner;

  useLayoutEffect(() => {
    if (open) {
      setLastOpen(owner);
      return;
    }
    if (exiting) return afterFade(ref.current, () => setLastOpen(null));
    setLastOpen(null);
  }, [open, owner, exiting]);

  return { ref, present: open || exiting };
}
