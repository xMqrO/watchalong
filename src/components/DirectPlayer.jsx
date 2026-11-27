import { useMemo, useState } from "react";

// Direct stream source: paste any HLS manifest or media file URL (e.g. an
// export from the Movie Debugger) plus the referer the CDN expects, and the
// server proxy replays it with the right headers. Nothing is resolved or
// scraped — this is for streams you already hold a URL for, and it dies with
// the URL's own token just like the original page would.

const KEY = "directStream";
const isDirectFile = (u) => /\.(mp4|webm|mkv|mov|m4v)([?#].*)?$/i.test(u);

function loadLast(progressKey) {
  try {
    return JSON.parse(localStorage.getItem(`${KEY}:${progressKey}`) || "null");
  } catch {
    return null;
  }
}

export default function DirectPlayer({ progressKey, onLoaded }) {
  const last = useMemo(() => loadLast(progressKey), [progressKey]);
  const [url, setUrl] = useState(last?.url || "");
  const [referer, setReferer] = useState(last?.referer || "");
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState(null);

  const start = () => {
    const raw = url.trim();
    if (!/^https?:\/\//i.test(raw)) {
      setError("Paste a full http(s) stream URL (m3u8 or mp4).");
      return;
    }
    try {
      localStorage.setItem(
        `${KEY}:${progressKey}`,
        JSON.stringify({ url: raw, referer: referer.trim() }),
      );
    } catch {}
    setError(null);
    setPlaying(true);
  };

  const iframeSrc = useMemo(() => {
    const raw = url.trim();
    const ref = referer.trim();
    // Relative on purpose: /api/player rejects absolute play URLs, and the
    // iframe resolves this against its own origin.
    let play = `/api/player/play?u=${encodeURIComponent(raw)}`;
    if (ref) play += `&r=${encodeURIComponent(ref)}`;
    if (isDirectFile(raw)) play += "&m=1";
    return `/api/player?u=${encodeURIComponent(play)}`;
  }, [url, referer]);

  if (playing) {
    return (
      <div style={{ position: "absolute", inset: 0, background: "#000" }}>
        <iframe
          title="Direct stream player"
          onLoad={onLoaded}
          src={iframeSrc}
          allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
          allowFullScreen
          style={{ width: "100%", height: "100%", border: 0, display: "block" }}
        />
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => setPlaying(false)}
          style={{
            position: "absolute",
            top: 12,
            right: 12,
            zIndex: 5,
            padding: "8px 14px",
            fontSize: 12,
            fontWeight: 600,
            background: "rgba(0,0,0,0.65)",
            backdropFilter: "blur(8px)",
            border: "1px solid rgba(255,255,255,0.14)",
            borderRadius: 10,
            color: "var(--text1, #fff)",
            cursor: "pointer",
          }}
        >
          Change stream
        </button>
      </div>
    );
  }

  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 24,
        background:
          "radial-gradient(120% 90% at 50% 0%, rgba(229,9,20,0.10), transparent 60%)",
      }}
    >
      <div style={{ width: "100%", maxWidth: 560, textAlign: "left" }}>
        <div
          style={{
            fontSize: 18,
            fontWeight: 700,
            color: "var(--text1, #fff)",
            marginBottom: 6,
          }}
        >
          Direct stream
        </div>
        <div
          style={{
            fontSize: 12.5,
            lineHeight: 1.6,
            color: "var(--text3, #9aa0ad)",
            marginBottom: 18,
          }}
        >
          Paste a manifest or media URL and, if the CDN checks it, the referer
          it expects. Exports from the Movie Debugger drop straight in.
        </div>

        <label
          htmlFor="direct-url"
          style={{ fontSize: 11.5, fontWeight: 600, color: "var(--text2, #c3c7d0)" }}
        >
          Stream URL
        </label>
        <input
          id="direct-url"
          type="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") start();
          }}
          placeholder="https://…/master.m3u8 or …/movie.mp4"
          spellCheck={false}
          autoComplete="off"
          style={{
            width: "100%",
            boxSizing: "border-box",
            margin: "6px 0 14px",
            padding: "11px 13px",
            fontSize: 13,
            fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
            color: "var(--text1, #fff)",
            background: "rgba(255,255,255,0.06)",
            border: "1px solid rgba(255,255,255,0.12)",
            borderRadius: 10,
            outline: "none",
          }}
        />

        <label
          htmlFor="direct-ref"
          style={{ fontSize: 11.5, fontWeight: 600, color: "var(--text2, #c3c7d0)" }}
        >
          Referer
        </label>
        <input
          id="direct-ref"
          type="url"
          value={referer}
          onChange={(e) => setReferer(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") start();
          }}
          placeholder="https://embed.example.com/tv/123/1/2 (optional)"
          spellCheck={false}
          autoComplete="off"
          style={{
            width: "100%",
            boxSizing: "border-box",
            margin: "6px 0 6px",
            padding: "11px 13px",
            fontSize: 13,
            fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
            color: "var(--text1, #fff)",
            background: "rgba(255,255,255,0.06)",
            border: "1px solid rgba(255,255,255,0.12)",
            borderRadius: 10,
            outline: "none",
          }}
        />

        {error && (
          <div
            style={{
              fontSize: 12,
              color: "#ff8a8a",
              margin: "8px 0 0",
            }}
          >
            {error}
          </div>
        )}

        <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 16 }}>
          <button
            type="button"
            className="btn btn-primary"
            onClick={start}
            style={{
              padding: "11px 26px",
              fontSize: 13.5,
              fontWeight: 700,
              borderRadius: 10,
              cursor: "pointer",
            }}
          >
            Play stream
          </button>
          <span style={{ fontSize: 11.5, color: "var(--text3, #9aa0ad)" }}>
            Tokens expire — re-hunt when a stream stops.
          </span>
        </div>
      </div>
    </div>
  );
}
