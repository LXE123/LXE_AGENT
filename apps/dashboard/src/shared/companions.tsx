import { createContext, useContext, useEffect, useReducer, type Dispatch, type ReactNode } from "react";

export const SHAPES = ["l", "x", "e", "pudding", "flower", "comma"] as const;
export const EXPRESSIONS = ["peek", "spark", "smile", "dots", "sleepy", "squeeze"] as const;
export const PIGMENTS = ["blue", "orange", "pink", "gold", "ink", "lime"] as const;
export type Shape = typeof SHAPES[number];
export type Eyes = typeof EXPRESSIONS[number];
export type Pigment = typeof PIGMENTS[number];
export type Look = { eyes: Eyes; color: Pigment };
export const DEFAULT_LOOKS = {
  l: { eyes: "peek", color: "blue" },
  x: { eyes: "spark", color: "orange" },
  e: { eyes: "smile", color: "pink" },
  pudding: { eyes: "dots", color: "gold" },
  flower: { eyes: "sleepy", color: "ink" },
  comma: { eyes: "squeeze", color: "lime" },
} satisfies Record<Shape, Look>;

const KEY = "lxe.window.main.companions.v1";
const HISTORY_LIMIT = 128;
type Assignment = { id: string; shape: Shape };
interface Preferences {
  mode: "fixed" | "rotate";
  motion: boolean;
  selected: Shape;
  looks: Record<Shape, Look>;
  recent: Assignment[];
}

export const initialCompanions: Preferences = {
  mode: "rotate", motion: true, selected: "x", looks: DEFAULT_LOOKS, recent: [],
};

export function loadCompanions(storage?: Pick<Storage, "getItem">): Preferences {
  try {
    const data = JSON.parse((storage ?? window.localStorage).getItem(KEY) ?? "null");
    if (!data) return initialCompanions;
    const looks: Preferences["looks"] = { ...DEFAULT_LOOKS };
    for (const shape of SHAPES) {
      const look = data.looks?.[shape];
      if (EXPRESSIONS.includes(look?.eyes) && PIGMENTS.includes(look?.color)) {
        looks[shape] = { eyes: look.eyes, color: look.color };
      }
    }
    return {
      looks, mode: data.mode === "fixed" ? "fixed" : "rotate", motion: data.motion !== false,
      selected: SHAPES.includes(data.selected) ? data.selected : "x",
      recent: Array.isArray(data.recent) ? data.recent.slice(0, HISTORY_LIMIT)
        .filter((a: Assignment) => typeof a?.id === "string" && a.id && SHAPES.includes(a.shape))
        .map(({ id, shape }: Assignment) => ({ id, shape })) : [],
    };
  } catch { return initialCompanions; }
}

type Change =
  | { type: "enter"; id: string; origin: "create" | "resume" | "carry" }
  | { type: "forget"; id: string }
  | { type: "choose"; shape: Shape }
  | { type: "style"; look: Partial<Look> }
  | { type: "mode"; mode: Preferences["mode"] }
  | { type: "motion"; enabled: boolean };

export function changeCompanion(state: Preferences, action: Change): Preferences {
  const { recent, selected, looks } = state;
  switch (action.type) {
    case "enter": {
      // Only an explicit, successful new chat advances the rotation. Draft moves
      // keep the current face, and opening a past chat restores its assignment.
      const next = SHAPES[(SHAPES.indexOf(selected) + 1) % SHAPES.length];
      const shape = state.mode === "fixed" || action.origin === "carry" ? selected
        : action.origin === "create" ? next : recent.find(a => a.id === action.id)?.shape ?? selected;
      if (recent[0]?.id === action.id && recent[0].shape === shape) return state;
      return { ...state, selected: shape,
        recent: [{ id: action.id, shape }, ...recent.filter(a => a.id !== action.id)].slice(0, HISTORY_LIMIT) };
    }
    case "forget": return { ...state, recent: recent.filter(a => a.id !== action.id) };
    case "choose": return { ...state, selected: action.shape,
      recent: recent.map((a, index) => index === 0 ? { ...a, shape: action.shape } : a) };
    case "mode": return { ...state, mode: action.mode };
    case "motion": return { ...state, motion: action.enabled };
    case "style": return { ...state, looks: { ...looks, [selected]: { ...looks[selected], ...action.look } } };
  }
}

const PreferencesContext = createContext(initialCompanions);
const DispatchContext = createContext<Dispatch<Change>>(() => {});
export const useCompanions = () => useContext(PreferencesContext);
export const useChangeCompanion = () => useContext(DispatchContext);

export function CompanionProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(changeCompanion, undefined, () => loadCompanions());
  useEffect(() => {
    try { window.localStorage.setItem(KEY, JSON.stringify(state)); }
    catch { /* Keep the in-memory selection if storage is unavailable. */ }
  }, [state]);
  return <DispatchContext.Provider value={dispatch}>
    <PreferencesContext.Provider value={state}>{children}</PreferencesContext.Provider>
  </DispatchContext.Provider>;
}
