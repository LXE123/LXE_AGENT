import { createContext, useCallback, useMemo, type RefObject } from "react";
import { useCompanions } from "../../shared/companions";
import { activityTiming } from "../../shared/ui/activity-motion";
import { motionAllowed } from "../../shared/ui/brand-mark-motion";

type Landing = (node: HTMLSpanElement | null) => void | (() => void);
export const CompanionLanding = createContext<Landing | undefined>(undefined);

// Capture the welcome pose at submission. Only the first mounted progress row in
// this conversation can consume it, even if virtualization remounts that row.
export function useCompanionFlight(sessionKey: string, body: RefObject<HTMLDivElement | null>) {
  const { motion } = useCompanions();
  const flight = useMemo<{ from?: DOMRect; at?: number }>(() => ({}), [sessionKey, motion]);
  const depart = useCallback(() => {
    if (!motion || !motionAllowed()) return;
    const mark = body.current?.querySelector(".conversation-companion .brand-mark");
    flight.from = mark?.getBoundingClientRect();
    flight.at = performance.now();
  }, [flight, motion, body]);
  const land = useCallback<Landing>(status => {
    const from = flight.from;
    if (!status || !from || !flight.at) return;
    flight.from = undefined;
    if (!from.width || performance.now() - flight.at > 1500 || !motionAllowed()) return;
    // The SVG itself may already be rotating. Measure the stationary slot.
    const target = status.querySelector<HTMLElement>(".progress-companion");
    if (!target) return;
    // Measure after the virtual list has positioned its items. A floating copy
    // avoids changing scroll bounds or being clipped by the disclosure row.
    let dispose: (() => void) | undefined;
    const frame = requestAnimationFrame(() => {
      if (!target.isConnected || !motionAllowed()) return;
      const to = target.getBoundingClientRect();
      if (!to.width || to.bottom < 0 || to.top > innerHeight) return;
      const ghost = target.querySelector("svg")!.cloneNode(true) as SVGSVGElement;
      const { left, top, width, height } = from;
      Object.assign(ghost.style, {
        position: "fixed", left: left + "px", top: top + "px", width: width + "px", height: height + "px",
        pointerEvents: "none", transformOrigin: "top left",
      });
      document.body.append(ghost);
      const timing = activityTiming(420);
      const glide = ghost.animate([
        { transform: "none", easing: "cubic-bezier(.32,0,.18,1)" },
        { transform: `translate(${to.left - left}px, ${to.top - top}px) scale(${to.width / width})` },
      ], timing);
      const reveal = target.animate([{ opacity: 0 }, { opacity: 0, offset: .88 }, { opacity: 1 }], timing);
      const media = window.matchMedia("(prefers-reduced-motion: reduce)");
      function finish() {
        ghost.remove();
        glide.cancel();
        reveal.cancel();
        document.removeEventListener("visibilitychange", finish);
        document.removeEventListener("scroll", finish, true);
        media.removeEventListener("change", finish);
      }
      document.addEventListener("visibilitychange", finish);
      document.addEventListener("scroll", finish, true);
      media.addEventListener("change", finish);
      glide.onfinish = finish;
      dispose = finish;
    });
    return () => { cancelAnimationFrame(frame); dispose?.(); };
  }, [flight]);
  return { depart, land };
}
