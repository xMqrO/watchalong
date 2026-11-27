import { useEffect, useState } from "react";

// Server-resolved provider player: POSTs /api/player/resolve and plays the URL
// the server hands back (already proxied + ad-stripped). Used by sources whose
// stream is retrieved server-side rather than embedded.
export default function ResolvedPlayer({ provider, type, id, season, episode, title, onLoaded }) {
  const [state, setState] = useState({ status: "resolving" });

  useEffect(() => {
    let alive = true;
    (async () => {
      setState({ status: "resolving" });
      try {
        const res = await fetch("/api/player/resolve", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ provider, type, id, season, episode, title }),
        });
        const data = await res.json();
        if (!alive) return;
        if (!data.ok || !data.url) {
          setState({ status: "error", message: data.error || "No stream found" });
          return;
        }
        setState({ status: "playing", url: data.url });
      } catch (err) {
        if (alive) setState({ status: "error", message: String(err.message || err) });
      }
    })();
    return () => {
      alive = false;
    };
  }, [provider, type, id, season, episode, title]);

  if (state.status === "playing") {
    return (
      <iframe
        title={`${provider} player`}
        onLoad={onLoaded}
        src={state.url}
        allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
        allowFullScreen
        style={{ position: "absolute", inset: 0, width: "100%", height: "100%", border: 0 }}
      />
    );
  }

  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 10,
        color: "var(--text3, #9aa0ad)",
        fontSize: 13,
      }}
    >
      {state.status === "resolving" ? (
        <>
          <div className="spinner" style={{ width: 26, height: 26 }} />
          <div>Resolving {provider}…</div>
        </>
      ) : (
        <>
          <div style={{ color: "#ff8a8a", fontWeight: 600 }}>{state.message}</div>
          <div style={{ fontSize: 12 }}>Try another source from the menu.</div>
        </>
      )}
    </div>
  );
}
