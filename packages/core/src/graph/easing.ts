// イージング関数（SPEC 3.3）。

export type EasingName =
  | "linear"
  | "step"
  | "inQuad"
  | "outQuad"
  | "inOutQuad"
  | "inCubic"
  | "outCubic"
  | "inOutCubic";

export const EASING_NAMES: readonly EasingName[] = [
  "linear",
  "step",
  "inQuad",
  "outQuad",
  "inOutQuad",
  "inCubic",
  "outCubic",
  "inOutCubic",
];

export function isEasingName(name: string): name is EasingName {
  return (EASING_NAMES as readonly string[]).includes(name);
}

export function applyEasing(name: EasingName, t: number): number {
  const u = Math.max(0, Math.min(1, t));
  switch (name) {
    case "linear":
      return u;
    case "step":
      return u >= 1 ? 1 : 0;
    case "inQuad":
      return u * u;
    case "outQuad":
      return 1 - (1 - u) * (1 - u);
    case "inOutQuad":
      return u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
    case "inCubic":
      return u * u * u;
    case "outCubic":
      return 1 - Math.pow(1 - u, 3);
    case "inOutCubic":
      return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
  }
}
