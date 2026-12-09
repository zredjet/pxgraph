// エディタ用 16×16 ラインアイコン（外部依存なし）。

import type { ReactNode } from "react";

interface IconProps {
  size?: number;
  className?: string;
}

function Svg({ size = 16, className, children }: IconProps & { children: ReactNode }) {
  return (
    <svg
      className={className ? `az-icon ${className}` : "az-icon"}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export function UndoIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M4.5 6.5H10a3 3 0 1 1 0 6H7.5" />
      <path d="M6.5 4 4 6.5 6.5 9" />
    </Svg>
  );
}

export function RedoIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M11.5 6.5H6a3 3 0 1 0 0 6h2.5" />
      <path d="M9.5 4 12 6.5 9.5 9" />
    </Svg>
  );
}

export function SunIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <circle cx="8" cy="8" r="3" />
      <path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1" />
    </Svg>
  );
}

export function MoonIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M13 9.5A5.2 5.2 0 1 1 6.5 3a4.1 4.1 0 0 0 6.5 6.5Z" />
    </Svg>
  );
}

export function PlayIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M5 3.2 12.8 8 5 12.8V3.2Z" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function PauseIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <rect x="4" y="3.2" width="2.8" height="9.6" rx="0.6" fill="currentColor" stroke="none" />
      <rect x="9.2" y="3.2" width="2.8" height="9.6" rx="0.6" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function StepBackIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M4.2 3.5v9M11.8 3.8 6.4 8l5.4 4.2V3.8Z" />
    </Svg>
  );
}

export function StepForwardIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M11.8 3.5v9M4.2 3.8 9.6 8l-5.4 4.2V3.8Z" />
    </Svg>
  );
}

export function PenIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M11.2 2.4 13.6 4.8 5.6 12.8 2.5 13.5 3.2 10.4 11.2 2.4Z" />
      <path d="m9.6 4 2.4 2.4" />
    </Svg>
  );
}

export function EraserIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="m7.2 3.3 5.5 5.5-4 4H4.8L2.3 10.3l4.9-7Z" />
      <path d="M8.7 12.8h5" />
    </Svg>
  );
}

export function EyedropperIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="m10.5 2.5 3 3-1.4 1.4-3-3 1.4-1.4Z" />
      <path d="M9.6 5.4 4.2 10.8 3 13l2.2-1.2 5.4-5.4" />
    </Svg>
  );
}

export function CursorIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M3.5 2.5 12.5 7.6 8.3 8.9 6.6 13 3.5 2.5Z" />
    </Svg>
  );
}

export function PlusIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M8 3.2v9.6M3.2 8h9.6" />
    </Svg>
  );
}

export function TrashIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M3.2 4.5h9.6M6 4.5V3h4v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" />
    </Svg>
  );
}

export function CopyIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <rect x="5.5" y="5.5" width="7.5" height="7.5" rx="1.2" />
      <path d="M3.5 10.5H3a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1h6.5a1 1 0 0 1 1 1v.5" />
    </Svg>
  );
}

export function DownloadIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M8 2.5v7.5M5 7.5 8 10.5 11 7.5M2.8 12.8h10.4" />
    </Svg>
  );
}

export function ChevronDownIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="m4.2 6.2 3.8 3.8 3.8-3.8" />
    </Svg>
  );
}

export function ChevronRightIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="m6.2 4.2 3.8 3.8-3.8 3.8" />
    </Svg>
  );
}

export function CloseIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="m4 4 8 8M12 4l-8 8" />
    </Svg>
  );
}

export function LayoutIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <rect x="2" y="2.5" width="4" height="4" rx="0.8" />
      <rect x="10" y="2.5" width="4" height="4" rx="0.8" />
      <rect x="10" y="9.5" width="4" height="4" rx="0.8" />
      <path d="M6 4.5h4M8 4.5v7h2" />
    </Svg>
  );
}

export function BucketIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="m3 8.5 5-5 4.8 4.8-5 5a1.5 1.5 0 0 1-2.1 0L3 10.6a1.5 1.5 0 0 1 0-2.1Z" />
      <path d="M6 2.5 8.5 5" />
      <path d="M13 10.2c.8 1.2 1.2 2 1.2 2.6a1.2 1.2 0 1 1-2.4 0c0-.6.4-1.4 1.2-2.6Z" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function MirrorIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M8 2v12" strokeDasharray="2 2" />
      <path d="M6 4.5 2.5 8 6 11.5V4.5Z" />
      <path d="M10 4.5 13.5 8 10 11.5V4.5Z" />
    </Svg>
  );
}

export function LightIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M8 2.2a3.8 3.8 0 0 1 2.4 6.7c-.5.4-.8 1-.9 1.6h-3c-.1-.6-.4-1.2-.9-1.6A3.8 3.8 0 0 1 8 2.2Z" />
      <path d="M6.4 12.6h3.2M7 14h2" />
    </Svg>
  );
}
