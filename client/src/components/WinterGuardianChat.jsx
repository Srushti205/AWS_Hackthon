import { useEffect, useRef, useState } from "react";
import { api } from "../api";

const CHAT_LANGS = [
  { code: "en", label: "English" },
  { code: "hi", label: "हिन्दी (Hindi)" },
  { code: "mr", label: "मराठी (Marathi)" },
];

const FALLBACK_UI = {
  botName: "The Winter Guardian",
  subtitle: "Your winter supply intelligence assistant.",
  placeholder: "Ask about stock, shortages, routes, or what-if scenarios...",
  send: "Send",
  clear: "Clear",
  close: "Close",
  thinking: "Analyzing live Sanchay data...",
  languageLabel: "Language",
  errorPrefix: "Unable to answer right now:",
  welcome:
    "Hello! I am **The Winter Guardian**, Sanchay's Supply Intelligence Assistant. I inspect live demand, allocation, fleet capacity, shortages, and winter simulation data to answer your questions or run hypothetical what-if checks.",
  initialSuggestions: [
    "Which centres are most vulnerable?",
    "Why is stock unallocated?",
    "Explain the current dispatch plan.",
    "What are the biggest supply constraints?",
    "How can we reduce shortages?",
    "Explain the winter simulation.",
  ],
};

function renderFormattedText(text) {
  const parts = String(text || "").split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return (
        <strong key={i} className="font-semibold text-[#071B2B]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return (
        <code key={i} className="rounded bg-[#19394B]/10 px-1 py-0.5 text-[11px] font-mono text-[#19394B]">
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={i}>{part}</span>;
  });
}

function BotMessageCard({ payload, onChipClick }) {
  const hasContent = Boolean(
    payload &&
      (payload.paragraphs?.length > 0 ||
        payload.bullets?.length > 0 ||
        payload.metrics?.length > 0 ||
        payload.table?.headers?.length > 0 ||
        payload.warning)
  );
  if (!hasContent) {
    return (
      <div className="space-y-2 text-[13px] leading-relaxed text-[#0C2230]">
        <div className="font-[Manrope] font-bold text-sm text-[#1E5649]">
          {payload?.title || "The Winter Guardian"}
        </div>
        <p>
          I don&apos;t have information on that in the current Sanchay simulation data. Try asking about demand estimation, village allocations, storage limits, dispatch schedules, shortages, or winter simulation results.
        </p>
        {payload?.followUps?.length > 0 ? (
          <div className="pt-1 flex flex-wrap gap-1.5">
            {payload.followUps.map((q, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => onChipClick(q)}
                className="text-left text-[11px] px-2.5 py-1 rounded-full border border-[#1E5649]/35 bg-[#1E5649]/8 text-[#1E5649] hover:bg-[#1E5649] hover:text-white transition-colors cursor-pointer"
              >
                {q}
              </button>
            ))}
          </div>
        ) : null}
      </div>
    );
  }
  return (
    <div className="space-y-2.5 text-[13px] leading-relaxed text-[#071B2B]">
      {payload.title ? (
        <div className="font-[Manrope] font-bold text-sm text-[#1E5649]">
          {payload.title}
        </div>
      ) : null}

      {payload.paragraphs?.map((p, idx) => (
        <p key={idx}>{renderFormattedText(p)}</p>
      ))}

      {payload.metrics?.length > 0 ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
          {payload.metrics.map((m, idx) => (
            <div
              key={idx}
              className="rounded-[8px] border border-[#19394B]/15 bg-[#F6F8F7] px-2.5 py-1.5"
            >
              <div className="text-[10px] text-[#19394B]/70 font-medium truncate">{m.label}</div>
              <div className="text-xs font-bold text-[#19394B] tabular-nums truncate">{m.value}</div>
            </div>
          ))}
        </div>
      ) : null}

      {payload.bullets?.length > 0 ? (
        <ul className="space-y-1.5 pl-3 border-l-2 border-[#398765]/40">
          {payload.bullets.map((b, idx) => (
            <li key={idx} className="text-xs text-[#071B2B]">
              {renderFormattedText(b)}
            </li>
          ))}
        </ul>
      ) : null}

      {payload.table?.headers?.length > 0 ? (
        <div className="overflow-x-auto rounded-[8px] border border-[#19394B]/15 bg-white">
          <table className="w-full text-left border-collapse text-[11px] tabular-nums">
            <thead className="bg-[#19394B]/8 text-[#19394B]">
              <tr>
                {payload.table.headers.map((h, i) => (
                  <th key={i} className="py-1.5 px-2 font-semibold whitespace-nowrap">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#19394B]/10">
              {payload.table.rows.map((row, rIdx) => (
                <tr key={rIdx}>
                  {row.map((cell, cIdx) => (
                    <td key={cIdx} className="py-1.5 px-2 whitespace-nowrap">
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {payload.warning ? (
        <div className="rounded-[8px] border border-[#C18B52]/40 bg-[#C18B52]/12 px-2.5 py-2 text-xs text-[#7C4A15]">
          {renderFormattedText(payload.warning)}
        </div>
      ) : null}

      {payload.followUps?.length > 0 ? (
        <div className="pt-1 flex flex-wrap gap-1.5">
          {payload.followUps.map((q, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => onChipClick(q)}
              className="text-left text-[11px] px-2.5 py-1 rounded-full border border-[#1E5649]/35 bg-[#1E5649]/8 text-[#1E5649] hover:bg-[#1E5649] hover:text-white transition-colors cursor-pointer"
            >
              {q}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function WinterGuardianChat() {
  const [open, setOpen] = useState(false);
  const [language, setLanguage] = useState("en");
  const [uiPack, setUiPack] = useState(FALLBACK_UI);
  const [sessionId] = useState(() => `wg-${Math.random().toString(36).slice(2, 10)}`);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [pos, setPos] = useState(null); // { left, top } when dragged
  const dragRef = useRef(null);
  const didDragRef = useRef(false);
  const containerRef = useRef(null);
  const scrollRef = useRef(null);

  useEffect(() => {
    function handleMove(e) {
      if (!dragRef.current) return;
      const dx = e.clientX - dragRef.current.startX;
      const dy = e.clientY - dragRef.current.startY;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
        didDragRef.current = true;
      }
      const el = containerRef.current;
      const w = el ? el.offsetWidth : 240;
      const h = el ? el.offsetHeight : 72;
      const maxLeft = Math.max(8, window.innerWidth - w - 8);
      const maxTop = Math.max(8, window.innerHeight - h - 8);
      const nextLeft = Math.max(8, Math.min(maxLeft, dragRef.current.origLeft + dx));
      const nextTop = Math.max(8, Math.min(maxTop, dragRef.current.origTop + dy));
      setPos({ left: nextLeft, top: nextTop });
    }
    function handleUp() {
      dragRef.current = null;
    }
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
    };
  }, []);

  function startDrag(e) {
    if (e.target.closest("button[data-no-drag='true'], select, input")) return;
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    didDragRef.current = false;
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origLeft: rect.left,
      origTop: rect.top,
    };
  }

  // Clamp position if window opens or resizes near viewport edges
  useEffect(() => {
    if (!pos || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const maxLeft = Math.max(8, window.innerWidth - rect.width - 8);
    const maxTop = Math.max(8, window.innerHeight - rect.height - 8);
    if (pos.left > maxLeft || pos.top > maxTop) {
      setPos({ left: Math.min(pos.left, maxLeft), top: Math.min(pos.top, maxTop) });
    }
  }, [open]);

  useEffect(() => {
    let active = true;
    api
      .getChatConfig(language)
      .then((cfg) => {
        if (!active || !cfg?.ui) return;
        setUiPack(cfg.ui);
        setMessages((prev) => {
          if (prev.length === 0) {
            return [
              {
                id: "welcome",
                role: "bot",
                payload: {
                  title: cfg.ui.botName,
                  paragraphs: [cfg.ui.welcome],
                  bullets: [],
                  metrics: [],
                  table: null,
                  warning: null,
                  followUps: cfg.ui.initialSuggestions,
                },
              },
            ];
          }
          if (prev.length === 1 && prev[0].id === "welcome") {
            return [
              {
                id: "welcome",
                role: "bot",
                payload: {
                  title: cfg.ui.botName,
                  paragraphs: [cfg.ui.welcome],
                  bullets: [],
                  metrics: [],
                  table: null,
                  warning: null,
                  followUps: cfg.ui.initialSuggestions,
                },
              },
            ];
          }
          return prev;
        });
      })
      .catch(() => {
        if (!active) return;
        setMessages((prev) =>
          prev.length === 0
            ? [
                {
                  id: "welcome",
                  role: "bot",
                  payload: {
                    title: FALLBACK_UI.botName,
                    paragraphs: [FALLBACK_UI.welcome],
                    followUps: FALLBACK_UI.initialSuggestions,
                  },
                },
              ]
            : prev
        );
      });
    return () => {
      active = false;
    };
  }, [language]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, loading, open]);

  async function submitQuestion(text) {
    const trimmed = String(text || "").trim();
    if (!trimmed || loading) return;

    const userMsg = { id: `u-${Date.now()}`, role: "user", text: trimmed };
    setMessages((prev) => [...prev, userMsg]);
    setInput("");
    setLoading(true);

    try {
      const res = await api.sendChatMessage({
        message: trimmed,
        language,
        sessionId,
      });
      setMessages((prev) => [
        ...prev,
        {
          id: `b-${Date.now()}`,
          role: "bot",
          payload: res.response,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: "bot",
          payload: {
            title: uiPack.botName,
            paragraphs: [`${uiPack.errorPrefix} ${err.message || "Request failed"}`],
            followUps: uiPack.initialSuggestions.slice(0, 3),
          },
        },
      ]);
    } finally {
      setLoading(false);
    }
  }

  async function handleClear() {
    try {
      await api.resetChatSession(sessionId);
    } catch {
      // ignore network error on local reset
    }
    setMessages([
      {
        id: "welcome",
        role: "bot",
        payload: {
          title: uiPack.botName,
          paragraphs: [uiPack.welcome],
          followUps: uiPack.initialSuggestions,
        },
      },
    ]);
  }

  return (
    <div
      ref={containerRef}
      style={pos ? { left: `${pos.left}px`, top: `${pos.top}px`, right: "auto", bottom: "auto" } : undefined}
      className="fixed bottom-4 right-4 z-[999] print:hidden touch-none"
    >
      {open ? (
        <div
          className="w-[calc(100vw-2rem)] sm:w-[440px] h-[min(82vh,650px)] rounded-[14px] border border-[#1E5649]/35 bg-[#F2F7F5] shadow-2xl flex flex-col overflow-hidden"
          role="dialog"
          aria-label={uiPack.botName}
        >
          {/* Header (drag handle) */}
          <div
            onPointerDown={startDrag}
            title="Drag to move The Winter Guardian"
            className="bg-[#1E5649] text-white px-4 py-3 flex items-center justify-between gap-2.5 border-b border-[#164237] cursor-move select-none"
          >
            <div className="flex items-center gap-3 min-w-0">
              <img
                src="/winter-guardian.png"
                alt="The Winter Guardian"
                className="w-12 h-12 rounded-full object-cover border-2 border-[#E5C992] bg-white shrink-0 shadow-xs"
              />
              <div className="min-w-0">
                <div className="font-[Manrope] text-sm font-bold leading-tight truncate">
                  {uiPack.botName}
                </div>
                <div className="text-[11px] text-[#CBE4DC] truncate">
                  {uiPack.subtitle}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                aria-label={uiPack.languageLabel}
                data-testid="wg-lang-select"
                className="h-7 rounded-[6px] bg-[#2C7262] border border-white/20 px-1.5 text-[11px] text-white focus:outline-none cursor-pointer"
              >
                {CHAT_LANGS.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                data-no-drag="true"
                onClick={handleClear}
                title={uiPack.clear}
                className="px-2 py-1 rounded-[6px] bg-[#2C7262] hover:bg-[#368875] text-[11px] text-white transition-colors cursor-pointer"
              >
                {uiPack.clear}
              </button>
              <button
                type="button"
                data-no-drag="true"
                onClick={() => setOpen(false)}
                aria-label={uiPack.close}
                className="w-7 h-7 rounded-[6px] bg-[#2C7262] hover:bg-white/20 flex items-center justify-center text-white text-sm font-bold cursor-pointer"
              >
                ×
              </button>
            </div>
          </div>

          {/* Messages */}
          <div ref={scrollRef} className="flex-1 overflow-y-auto p-3.5 space-y-3 bg-[#F2F7F5]">
            {messages.map((m) =>
              m.role === "user" ? (
                <div key={m.id} className="flex justify-end">
                  <div className="max-w-[82%] rounded-[12px] rounded-br-[4px] bg-[#1E5649] text-white px-3.5 py-2 text-[13px] leading-relaxed shadow-xs">
                    {m.text}
                  </div>
                </div>
              ) : (
                <div key={m.id} className="flex items-start gap-2.5">
                  <img
                    src="/winter-guardian.png"
                    alt=""
                    className="w-9 h-9 rounded-full object-cover border border-[#1E5649]/40 bg-white shrink-0 mt-0.5 shadow-2xs"
                  />
                  <div className="flex-1 min-w-0 rounded-[12px] rounded-tl-[4px] bg-white border border-[#1E5649]/15 px-3.5 py-2.5 shadow-xs">
                    <BotMessageCard payload={m.payload} onChipClick={submitQuestion} />
                  </div>
                </div>
              )
            )}

            {loading ? (
              <div className="flex items-center gap-2.5 text-xs text-[#1E5649]">
                <img
                  src="/winter-guardian.png"
                  alt=""
                  className="w-9 h-9 rounded-full object-cover border border-[#1E5649]/40 bg-white shrink-0"
                />
                <div className="rounded-[12px] bg-white border border-[#1E5649]/15 px-3 py-2 text-[#1E5649]/80 italic">
                  {uiPack.thinking}
                </div>
              </div>
            ) : null}
          </div>

          {/* Input */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submitQuestion(input);
            }}
            className="p-2.5 bg-white border-t border-[#1E5649]/15 flex items-center gap-2"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={uiPack.placeholder}
              data-testid="wg-input"
              className="flex-1 h-9 rounded-[8px] border border-[#1E5649]/25 bg-[#F2F7F5] px-3 text-xs text-[#071B2B] placeholder:text-[#1E5649]/55 focus:outline-none focus:ring-2 focus:ring-[#1E5649]/35"
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              data-testid="wg-send"
              className="h-9 px-3.5 rounded-[8px] bg-[#1E5649] hover:bg-[#2C7262] disabled:opacity-50 text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              {uiPack.send}
            </button>
          </form>
        </div>
      ) : (
        <button
          type="button"
          onPointerDown={startDrag}
          onClick={() => {
            if (didDragRef.current) {
              didDragRef.current = false;
              return;
            }
            setOpen(true);
          }}
          title="Click to open · Drag to move"
          data-testid="wg-launcher"
          aria-label="Open The Winter Guardian"
          className="group flex items-center gap-3 rounded-full bg-[#1E5649] hover:bg-[#2C7262] text-white pl-1.5 pr-4 py-1.5 shadow-xl border border-[#E5C992]/65 transition-colors cursor-move select-none"
        >
          <img
            src="/winter-guardian.png"
            alt="The Winter Guardian"
            className="w-14 h-14 rounded-full object-cover border-2 border-[#E5C992] bg-white shrink-0 shadow-xs"
          />
          <div className="text-left">
            <div className="font-[Manrope] text-sm font-bold leading-tight">
              {uiPack.botName}
            </div>
            <div className="text-[11px] text-[#CBE4DC]">Ask Supply Assistant</div>
          </div>
        </button>
      )}
    </div>
  );
}
