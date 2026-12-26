import type { ReactNode } from "react";

const icon = (children: ReactNode, filled = false) =>
  function Icon({ size = 22 }: { size?: number }) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill={filled ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth={filled ? 0 : 1.9}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="shrink-0"
      >
        {children}
      </svg>
    );
  };

export const PlayIcon = icon(
  <path d="M7 4.6v14.8a.7.7 0 0 0 1.1.6l11.3-7.4a.7.7 0 0 0 0-1.2L8.1 4a.7.7 0 0 0-1.1.6Z" />,
  true,
);
export const PauseIcon = icon(<path d="M6.5 4h3.5v16H6.5zM14 4h3.5v16H14z" />, true);
export const BarBackIcon = icon(<path d="M5 5v14M19 6l-9 6 9 6z" />);
export const BarForwardIcon = icon(<path d="M19 5v14M5 6l9 6-9 6z" />);
export const LoopIcon = icon(
  <path d="M17 3l3 3-3 3M4 11V9.5A3.5 3.5 0 0 1 7.5 6H20M7 21l-3-3 3-3M20 13v1.5a3.5 3.5 0 0 1-3.5 3.5H4" />,
);
export const MetronomeIcon = icon(<path d="M8.5 3h7L19 21H5L8.5 3ZM6 16h12M12 16l6-10" />);
export const CountInIcon = icon(
  <path d="M4 8.5 6 7v10M10.5 8.2a2 2 0 1 1 3.3 2.2L10.5 17H14.5M17.5 7H21l-2.2 3.6a3 3 0 1 1-2 5.4" />,
);
export const VolumeIcon = icon(
  <path d="M4 9.5v5h3.500L12 18.500v-13L7.500 9.500H4ZM15.500 9a4.200 4.200 0 0 1 0 6M18 6.500a7.800 7.800 0 0 1 0 11" />,
);
export const MutedIcon = icon(
  <path d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500H4ZM16 9.500l5 5M21 9.500l-5 5" />,
);
export const PencilIcon = icon(
  <path d="M4 20l1-4.5L16.5 4a2.1 2.1 0 0 1 3 0l.500.5a2.1 2.1 0 0 1 0 3L8.5 19 4 20ZM14.5 6l3.5 3.5" />,
);
export const CoachIcon = icon(<path d="M4 4.5h16v11.500h-9L6.500 20v-4H4zM8 8.500h8M8 12h5" />);
/** Three sliders, lying down, so that nobody takes it for the tuning. */
export const SettingsIcon = icon(
  <path d="M3 6.5h9M18 6.5h3M3 12h3M12 12h9M3 17.5h11M20 17.5h1M15 4.500v4M9 10v4M17 15.500v4" />,
);
export const ShareIcon = icon(<path d="M12 15V3.5M8 7l4-4 4 4M5 12v7.5h14V12" />);
export const ExportIcon = icon(<path d="M12 3.5V15M8 11.5l4 4 4-4M5 16v3.5h14V16" />);
export const TuningIcon = icon(<path d="M6 3v18M12 3v18M18 3v18M4 8h4M10 15h4M16 6h4" />);
export const SaveIcon = icon(<path d="M7 4h10v16l-5-4-5 4z" />);
export const SpeedIcon = icon(<path d="M4.500 18a9 9 0 1 1 15 0M12 14l4-5" />);
export const BackIcon = icon(<path d="M14.5 5 7.5 12l7 7" />);
export const CloseIcon = icon(<path d="M6 6l12 12M18 6 6 18" />);
export const PlusIcon = icon(<path d="M12 5v14M5 12h14" />);
export const MinusIcon = icon(<path d="M5 12h14" />);
export const UndoIcon = icon(<path d="M8 5 4 9l4 4M4 9h10a5.5 5.5 0 0 1 0 11H9" />);
export const RedoIcon = icon(<path d="M16 5l4 4-4 4M20 9H10a5.5 5.5 0 0 0 0 11h5" />);
export const TrashIcon = icon(<path d="M4 6.5h16M9 6V4h6v2M6.5 6.5 7.5 20h9l1-13.5" />);
export const MicIcon = icon(
  <path d="M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3ZM5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" />,
);
export const FileIcon = icon(
  <path d="M9 18a2.5 2.5 0 1 1-2.5-2.5H9ZM9 15.5V5l10-2v10.5M19 16a2.5 2.5 0 1 1-2.5-2.5H19Z" />,
);
export const LinkIcon = icon(
  <path d="M10 14a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.7-5.7l-1.3 1.3M14 10a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.7 5.7l1.3-1.3" />,
);
export const StopIcon = icon(<path d="M6 6h12v12H6z" />, true);
export const MoreIcon = icon(<path d="M5 12h.010M12 12h.010M19 12h.010" />);
export const KeyboardIcon = icon(<path d="M3 6h18v12H3zM7 10h.010M11 10h.010M15 10h.010M8 14h8" />);
export const SunIcon = icon(
  <path d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" />,
);
export const MoonIcon = icon(<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5Z" />);
export const WarnIcon = icon(<path d="M12 4 2.8 19.5h18.4L12 4ZM12 10v4.5M12 17h.010" />);
export const CheckIcon = icon(<path d="M5 12.500l4.500 4.500L19 7.500" />);
