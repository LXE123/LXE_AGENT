import { useLayoutEffect, useRef, useState } from "react";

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
    const fade = exiting && ref.current?.getAnimations().find(animation =>
      animation instanceof CSSTransition && animation.transitionProperty === "opacity");
    if (!fade) {
      setLastOpen(null);
      return;
    }
    let current = true;
    const release = () => { if (current) setLastOpen(null); };
    void fade.finished.then(release, release);
    return () => { current = false; };
  }, [open, owner, exiting]);

  return { ref, present: open || exiting };
}
