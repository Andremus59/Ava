import { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Globe,
  Search,
  X,
} from "lucide-react";
import type { LiveSubtitleState } from "../hooks/useCompanionLive";
import type {
  CompanionLanguage,
  SearchEntryPointChip,
  WebSearchSource,
} from "../types/companion";
import { UI_COPY } from "../utils/i18n";

interface SubtitleBarProps {
  visible: boolean;
  subtitle: LiveSubtitleState | null;
  sources: WebSearchSource[];
  searchEntryPoint: SearchEntryPointChip[];
  responseTurnId: number;
  webSearchNotice: string | null;
  onClearSources: () => void;
  onHoverEnter?: () => void;
  onHoverLeave?: () => void;
  companionName: string;
  language: CompanionLanguage;
}

function getSourceDomain(src: WebSearchSource): string {
  if (src.domain?.trim()) return src.domain.trim();
  try {
    return new URL(src.uri).hostname.replace(/^www\./, "");
  } catch {
    return src.uri;
  }
}

export function SubtitleBar({
  visible,
  subtitle,
  sources,
  searchEntryPoint,
  responseTurnId,
  webSearchNotice,
  onClearSources,
  onHoverEnter,
  onHoverLeave,
  companionName,
  language,
}: SubtitleBarProps) {
  const [faded, setFaded] = useState(false);
  const [sourcesExpanded, setSourcesExpanded] = useState(false);
  const sourcesContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!subtitle) return;
    setFaded(false);
    const timer = window.setTimeout(() => {
      setFaded(true);
    }, 9000);
    return () => window.clearTimeout(timer);
  }, [subtitle]);

  // Auto-collapse when a new response starts or when sources reset
  useEffect(() => {
    setSourcesExpanded(false);
  }, [responseTurnId, sources]);

  // Auto-collapse on outside click while expanded
  useEffect(() => {
    if (!sourcesExpanded) return;
    const handlePointerDown = (event: PointerEvent) => {
      const container = sourcesContainerRef.current;
      if (container && !container.contains(event.target as Node)) {
        setSourcesExpanded(false);
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [sourcesExpanded]);

  const hasSubtitle = visible && Boolean(subtitle?.text?.trim());
  const hasSources = sources.length > 0;
  const hasSearchEntryPoint = searchEntryPoint.length > 0;

  const hasAnyContent = hasSubtitle || hasSources || Boolean(webSearchNotice);

  // Release Electron hover lock if subtitles/sources disappear while pointer is inside
  useEffect(() => {
    if (!hasAnyContent) {
      onHoverLeave?.();
    }
    return () => {
      onHoverLeave?.();
    };
  }, [hasAnyContent, onHoverLeave]);

  if (!hasAnyContent) {
    return null;
  }

  const copy = UI_COPY[language];
  const speakerLabel =
    subtitle?.speaker === "user" ? copy.you : companionName;

  const handleClear = () => {
    setSourcesExpanded(false);
    onClearSources();
  };

  return (
    <div
      aria-live="polite"
      className="pointer-events-none mx-auto flex w-full max-w-[calc(100vw-12px)] sm:max-w-lg flex-col items-center gap-1 px-2 text-center"
    >
      {hasSubtitle && subtitle && (
        <div
          onMouseEnter={onHoverEnter}
          onMouseLeave={onHoverLeave}
          className={`app-no-drag pointer-events-auto inline-block max-w-full rounded-xl border border-white/10 bg-black/72 px-3 py-1.5 sm:px-4 sm:py-2 text-xs sm:text-sm leading-snug sm:leading-relaxed text-zinc-100 shadow-lg backdrop-blur-md transition-opacity duration-500 ${
            faded ? "opacity-45" : "opacity-100"
          }`}
        >
          <span className="mr-1.5 sm:mr-2 font-medium text-[#E2B887]">
            {speakerLabel}
          </span>
          <span className="mr-1.5 sm:mr-2 text-zinc-600" aria-hidden="true">
            ·
          </span>
          <span className="line-clamp-2 inline">{subtitle.text}</span>
        </div>
      )}

      {hasSources && (
        <div
          ref={sourcesContainerRef}
          onMouseEnter={onHoverEnter}
          onMouseLeave={onHoverLeave}
          className="app-no-drag pointer-events-auto relative flex flex-col items-center gap-1"
        >
          <div className="inline-flex items-center overflow-hidden rounded-lg border border-white/12 bg-zinc-950/85 shadow-md backdrop-blur-md">
            <button
              type="button"
              onClick={() => setSourcesExpanded((v) => !v)}
              aria-expanded={sourcesExpanded}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium text-zinc-200 transition-colors hover:bg-white/5 hover:text-white"
            >
              <Globe className="h-3 w-3 text-[#E2B887]" aria-hidden="true" />
              <span>
                {copy.webSourcesLabel} ({sources.length})
              </span>
              {sourcesExpanded ? (
                <ChevronUp className="h-3 w-3 text-zinc-400" aria-hidden="true" />
              ) : (
                <ChevronDown
                  className="h-3 w-3 text-zinc-400"
                  aria-hidden="true"
                />
              )}
            </button>
            <span className="h-3.5 w-px bg-white/10" aria-hidden="true" />
            <button
              type="button"
              onClick={handleClear}
              title={copy.clearSourcesTitle}
              aria-label={copy.clearSourcesTitle}
              className="inline-flex items-center justify-center px-1.5 py-1 text-zinc-400 transition-colors hover:bg-white/10 hover:text-white"
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>

          {sourcesExpanded && (
            <div className="flex max-h-[116px] sm:max-h-[140px] w-[min(21rem,calc(100vw-20px))] flex-col gap-1 overflow-y-auto rounded-xl border border-white/12 bg-zinc-950/92 p-1.5 text-left shadow-xl backdrop-blur-xl">
              {sources.map((src) => {
                const domain = getSourceDomain(src);
                return (
                  <a
                    key={src.uri}
                    href={src.uri}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="group flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 transition-colors hover:bg-white/10"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[10px] font-medium text-[#E2B887]/90">
                        {domain}
                      </div>
                      <div className="truncate text-[11px] text-zinc-200 group-hover:text-white">
                        {src.title}
                      </div>
                    </div>
                    <ExternalLink
                      className="h-3 w-3 shrink-0 text-zinc-400 transition-colors group-hover:text-[#E2B887]"
                      aria-hidden="true"
                    />
                  </a>
                );
              })}

              {hasSearchEntryPoint && (
                <div className="mt-0.5 border-t border-white/10 pt-1.5 px-1.5 pb-0.5">
                  <div className="mb-1 flex items-center gap-1 text-[10px] font-medium text-zinc-400">
                    <Search
                      className="h-2.5 w-2.5 text-[#E2B887]"
                      aria-hidden="true"
                    />
                    <span>{copy.searchSuggestionsLabel}</span>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {searchEntryPoint.map((chip) => (
                      <a
                        key={chip.uri}
                        href={chip.uri}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex max-w-full items-center gap-1 rounded-md border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] text-zinc-200 transition-colors hover:border-[#E2B887]/40 hover:bg-white/10 hover:text-white"
                      >
                        <span className="truncate">{chip.label}</span>
                        <ExternalLink
                          className="h-2.5 w-2.5 shrink-0 text-[#E2B887]"
                          aria-hidden="true"
                        />
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {webSearchNotice && (
        <div
          onMouseEnter={onHoverEnter}
          onMouseLeave={onHoverLeave}
          className="app-no-drag pointer-events-auto inline-flex items-center gap-1.5 rounded-lg border border-amber-300/20 bg-zinc-950/80 px-2.5 py-1 text-[11px] text-amber-200/85 backdrop-blur-md"
        >
          <span>{webSearchNotice}</span>
          <button
            type="button"
            onClick={handleClear}
            title={copy.clearSourcesTitle}
            aria-label={copy.clearSourcesTitle}
            className="text-amber-200/60 transition-colors hover:text-amber-100"
          >
            <X className="h-3 w-3" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}
