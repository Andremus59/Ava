import { useState } from "react";
import { Eye, Square } from "lucide-react";
import type { CompanionLanguage } from "../types/companion";
import { UI_COPY } from "../utils/i18n";

interface ScreenWatchIndicatorProps {
  isWatching: boolean;
  previewUrl: string | null;
  companionName: string;
  language: CompanionLanguage;
  onStop: () => void;
}

export function ScreenWatchIndicator({
  isWatching,
  previewUrl,
  companionName,
  language,
  onStop,
}: ScreenWatchIndicatorProps) {
  const [showPreview, setShowPreview] = useState(false);

  if (!isWatching) return null;

  const copy = UI_COPY[language];

  return (
    <div
      className="app-no-drag relative z-30 flex items-center gap-3 rounded-xl border border-amber-300/25 bg-zinc-950/85 px-3 py-1.5 text-xs text-zinc-100 backdrop-blur-md shadow-lg"
      onMouseEnter={() => setShowPreview(true)}
      onMouseLeave={() => setShowPreview(false)}
    >
      <Eye className="h-3.5 w-3.5 shrink-0 text-[#E2B887]" aria-hidden="true" />
      <span className="whitespace-nowrap font-medium text-zinc-200">
        {companionName} {copy.watchingScreen}
      </span>
      <span aria-hidden="true" className="text-zinc-600">
        ·
      </span>
      <button
        type="button"
        onClick={onStop}
        className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 text-xs font-medium text-zinc-300 transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E2B887]"
      >
        <Square className="h-3 w-3 fill-current" aria-hidden="true" />
        {copy.stop}
      </button>

      {showPreview && previewUrl && (
        <div className="absolute left-1/2 top-full mt-2 w-56 -translate-x-1/2 overflow-hidden rounded-xl border border-white/10 bg-black p-1 shadow-2xl">
          <img
            src={previewUrl}
            alt={copy.watchingScreen}
            referrerPolicy="no-referrer"
            className="h-auto w-full rounded-lg object-contain"
          />
        </div>
      )}
    </div>
  );
}
