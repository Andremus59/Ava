import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Captions,
  CaptionsOff,
  Globe,
  Loader2,
  MessageSquare,
  Mic,
  MicOff,
  Monitor,
  MonitorOff,
  PhoneOff,
  Send,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  Zap,
} from "lucide-react";
import type { CompanionLanguage } from "../types/companion";
import { UI_COPY } from "../utils/i18n";

interface ControlDockProps {
  visible: boolean;
  language: CompanionLanguage;
  onToggleLanguage: () => void;
  isLiveConnected: boolean;
  isConnecting: boolean;
  isMicMuted: boolean;
  isWatchingScreen: boolean;
  webSearchEnabled: boolean;
  proactiveModeEnabled: boolean;
  showSubtitles: boolean;
  textInputOpen: boolean;
  onToggleTextInput: () => void;
  onStartLive: () => void;
  onStopLive: () => void;
  onToggleMute: () => void;
  onToggleScreenShare: () => void;
  onToggleWebSearch: () => void;
  onToggleProactiveMode: () => void;
  onToggleSubtitles: () => void;
  onOpenSettings: () => void;
  onSendText: (text: string) => void;
  speakTextReplies: boolean;
  onToggleSpeakTextReplies: () => void;
  onHoverEnter?: () => void;
  onHoverLeave?: () => void;
}

export function ControlDock({
  visible,
  language,
  onToggleLanguage,
  isLiveConnected,
  isConnecting,
  isMicMuted,
  isWatchingScreen,
  webSearchEnabled,
  proactiveModeEnabled,
  showSubtitles,
  textInputOpen,
  onToggleTextInput,
  onStartLive,
  onStopLive,
  onToggleMute,
  onToggleScreenShare,
  onToggleWebSearch,
  onToggleProactiveMode,
  onToggleSubtitles,
  onOpenSettings,
  onSendText,
  speakTextReplies,
  onToggleSpeakTextReplies,
  onHoverEnter,
  onHoverLeave,
}: ControlDockProps) {
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);
  const copy = UI_COPY[language];

  useEffect(() => {
    if (textInputOpen) {
      window.requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
    }
  }, [textInputOpen]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!draft.trim()) return;
    onSendText(draft);
    setDraft("");
    inputRef.current?.focus();
  };

  const shouldShow = visible || textInputOpen;

  return (
    <div
      onMouseEnter={onHoverEnter}
      onMouseLeave={onHoverLeave}
      className={`app-no-drag flex flex-col items-center gap-2.5 transition-all duration-200 ease-out ${
        shouldShow
          ? "pointer-events-auto translate-y-0 opacity-100"
          : "pointer-events-none translate-y-2 opacity-0 focus-within:pointer-events-auto focus-within:translate-y-0 focus-within:opacity-100"
      }`}
    >
      {/* Inline compact text fallback / silent message input */}
      {textInputOpen && (
        <form
          onSubmit={handleSubmit}
          className="flex w-[min(21rem,calc(100vw-16px))] sm:w-96 items-center gap-1.5 sm:gap-2 rounded-xl border border-white/12 bg-zinc-950/90 p-1 sm:p-1.5 backdrop-blur-xl shadow-2xl"
        >
          <input
            ref={inputRef}
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={
              isLiveConnected
                ? copy.sendTextPlaceholderCall
                : copy.sendTextPlaceholderIdle
            }
            autoFocus
            className="min-w-0 flex-1 bg-transparent px-2.5 py-1 text-xs sm:text-sm text-zinc-100 placeholder-zinc-500 focus:outline-none"
          />
          {!isLiveConnected && (
            <button
              type="button"
              onClick={onToggleSpeakTextReplies}
              title={
                speakTextReplies ? copy.disableTtsTitle : copy.enableTtsTitle
              }
              aria-label={
                speakTextReplies ? copy.disableTtsTitle : copy.enableTtsTitle
              }
              className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors ${
                speakTextReplies
                  ? "text-[#E2B887] hover:bg-white/10"
                  : "text-zinc-500 hover:bg-white/10 hover:text-zinc-300"
              }`}
            >
              {speakTextReplies ? (
                <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
          )}
          <button
            type="submit"
            disabled={!draft.trim()}
            aria-label={copy.sendMessageLabel}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#E2B887] text-zinc-950 transition-opacity hover:opacity-90 disabled:opacity-35"
          >
            <Send className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </form>
      )}

      {/* Minimalist hover control bar */}
      <nav
        aria-label={copy.settingsTitle}
        className="flex max-w-[calc(100vw-12px)] items-center gap-0.5 sm:gap-1 rounded-2xl border border-white/10 bg-zinc-950/85 p-1 sm:p-1.5 backdrop-blur-xl shadow-2xl"
      >
        {/* Voice Live session start / stop */}
        {!isLiveConnected ? (
          <button
            type="button"
            onClick={onStartLive}
            disabled={isConnecting}
            title={copy.startCallTitle}
            className="inline-flex h-7 sm:h-9 items-center gap-1 sm:gap-2 whitespace-nowrap shrink-0 rounded-xl bg-[#E2B887] px-2 sm:px-3.5 text-[11px] sm:text-xs font-semibold text-zinc-950 transition-all hover:brightness-105 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E2B887]"
          >
            {isConnecting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Mic className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{isConnecting ? copy.connecting : copy.speak}</span>
          </button>
        ) : (
          <>
            <button
              type="button"
              onClick={onToggleMute}
              title={isMicMuted ? copy.unmuteMic : copy.muteMic}
              aria-label={isMicMuted ? copy.unmuteMic : copy.muteMic}
              className={`inline-flex h-7 w-7 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E2B887] ${
                isMicMuted
                  ? "bg-red-500/20 text-red-300 hover:bg-red-500/30"
                  : "bg-white/10 text-zinc-100 hover:bg-white/15"
              }`}
            >
              {isMicMuted ? (
                <MicOff className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
              ) : (
                <Mic className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              onClick={onStopLive}
              title={copy.endCall}
              aria-label={copy.endCall}
              className="inline-flex h-7 w-7 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-xl bg-red-500/15 text-red-300 transition-colors hover:bg-red-500/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
            >
              <PhoneOff className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
            </button>
          </>
        )}

        <div className="mx-0.5 h-4 sm:h-5 w-px bg-white/10" aria-hidden="true" />

        {/* Text mode toggle */}
        <button
          type="button"
          onClick={onToggleTextInput}
          title={copy.toggleTextTitle}
          aria-label={copy.toggleTextTitle}
          aria-pressed={textInputOpen}
          className={`inline-flex h-7 w-7 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E2B887] ${
            textInputOpen
              ? "bg-white/15 text-[#E2B887]"
              : "text-zinc-300 hover:bg-white/10 hover:text-white"
          }`}
        >
          <MessageSquare className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
        </button>

        {/* Screen share toggle */}
        <button
          type="button"
          onClick={onToggleScreenShare}
          title={isWatchingScreen ? copy.stopScreenTitle : copy.startScreenTitle}
          aria-label={
            isWatchingScreen ? copy.stopScreenTitle : copy.startScreenTitle
          }
          aria-pressed={isWatchingScreen}
          className={`inline-flex h-7 w-7 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E2B887] ${
            isWatchingScreen
              ? "bg-[#E2B887]/20 text-[#E2B887] hover:bg-[#E2B887]/30"
              : "text-zinc-300 hover:bg-white/10 hover:text-white"
          }`}
        >
          {isWatchingScreen ? (
            <Monitor className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
          ) : (
            <MonitorOff className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
          )}
        </button>

        {/* Web Search toggle */}
        <button
          type="button"
          onClick={onToggleWebSearch}
          title={webSearchEnabled ? copy.webSearchOnTitle : copy.webSearchOffTitle}
          aria-label={
            webSearchEnabled ? copy.webSearchOnTitle : copy.webSearchOffTitle
          }
          aria-pressed={webSearchEnabled}
          className={`relative inline-flex h-7 w-7 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E2B887] ${
            webSearchEnabled
              ? "bg-[#E2B887]/20 text-[#E2B887] hover:bg-[#E2B887]/30"
              : "text-zinc-300 hover:bg-white/10 hover:text-white"
          }`}
        >
          <Globe className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
          {webSearchEnabled && (
            <span
              className="absolute right-1 top-1 sm:right-1.5 sm:top-1.5 h-1.5 w-1.5 rounded-full bg-[#E2B887]"
              aria-hidden="true"
            />
          )}
        </button>

        {/* Autonomous proactive interactions toggle */}
        <button
          type="button"
          onClick={onToggleProactiveMode}
          title={proactiveModeEnabled ? copy.proactiveOnTitle : copy.proactiveOffTitle}
          aria-label={
            proactiveModeEnabled ? copy.proactiveOnTitle : copy.proactiveOffTitle
          }
          aria-pressed={proactiveModeEnabled}
          className={`relative inline-flex h-7 w-7 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E2B887] ${
            proactiveModeEnabled
              ? "bg-[#E2B887]/20 text-[#E2B887] hover:bg-[#E2B887]/30"
              : "text-zinc-300 hover:bg-white/10 hover:text-white"
          }`}
        >
          <Zap className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
          {proactiveModeEnabled && (
            <span
              className="absolute right-1 top-1 sm:right-1.5 sm:top-1.5 h-1.5 w-1.5 rounded-full bg-[#E2B887]"
              aria-hidden="true"
            />
          )}
        </button>

        {/* Subtitles toggle */}
        <button
          type="button"
          onClick={onToggleSubtitles}
          title={
            showSubtitles ? copy.hideSubtitlesTitle : copy.showSubtitlesTitle
          }
          aria-label={
            showSubtitles ? copy.hideSubtitlesTitle : copy.showSubtitlesTitle
          }
          aria-pressed={showSubtitles}
          className={`inline-flex h-7 w-7 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E2B887] ${
            showSubtitles
              ? "text-zinc-100 hover:bg-white/10"
              : "text-zinc-500 hover:bg-white/10 hover:text-zinc-300"
          }`}
        >
          {showSubtitles ? (
            <Captions className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
          ) : (
            <CaptionsOff className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
          )}
        </button>

        <div className="mx-0.5 h-4 sm:h-5 w-px bg-white/10" aria-hidden="true" />

        {/* Quick FR / EN language switcher */}
        <button
          type="button"
          onClick={onToggleLanguage}
          title={copy.switchLangTitle}
          aria-label={copy.switchLangTitle}
          className="inline-flex h-7 min-w-[26px] sm:h-9 sm:min-w-[36px] shrink-0 items-center justify-center rounded-xl px-1 sm:px-2 font-[var(--font-mono)] text-[10px] sm:text-[11px] font-semibold uppercase tracking-wider text-zinc-200 transition-colors hover:bg-white/10 hover:text-[#E2B887] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E2B887]"
        >
          {language.toUpperCase()}
        </button>

        {/* Customization & Memory drawer */}
        <button
          type="button"
          onClick={onOpenSettings}
          title={copy.settingsTitle}
          aria-label={copy.settingsTitle}
          className="inline-flex h-7 w-7 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-xl text-zinc-300 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E2B887]"
        >
          <SlidersHorizontal className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
        </button>
      </nav>
    </div>
  );
}
