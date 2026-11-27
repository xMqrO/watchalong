import { useCallback, useEffect, useMemo, useState } from "react";

// Live harvest source: lists the servers from the Movie Debugger's
// servers-all.json (read by /api/harvest off disk) and plays a chosen one
// through the server proxy. Tokens in a harvest expire in minutes, so this
// view always reflects whatever the last re-harvest wrote — pressing refresh
// after a new save picks up the fresh URLs with no rebuild.

const isDirectFile = (u) => /\.(mp4|webm|mkv|mov|m4v)([?#].*)?$/i.test(u);

const tagFor = (s) => {
  if (s.fourk === "verified") return "4K verified";
  if (s.fourk === "site-labeled") return "4K (label)";
  if (s.resolutions?.some((r) => /2160|3840/.test(r))) return "4K";
  return s.kind === "master" ? "master" : "1080p";
};

export default function HarvestPlayer({ server = null, onLoaded }) {
  const [state, setState] = useState({ loading: true, error: null, servers: [], meta: null });
  const [active, setActive] = useState(null);

  // Slug → headline match: "kayo" finds "KAY/O", "sage" finds "Sage 4K".
  const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");

  const load = useCallback(async () => {
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const res = await fetch("/api/harvest");
      const data = await res.json();
      const servers = Array.isArray(data.servers) ? data.servers : [];
      setState({
        loading: false,
        error: data.ok ? null : data.error || "Harvest unavailable",
        servers,
        meta: { site: data.site, harvestedAt: data.harvestedAt, file: data.file },
      });
      if (server) {
        const want = norm(server);
        const hit = servers.find((s) => norm(s.server).startsWith(want));
        if (hit) setActive(hit);
        else
          setState((s) => ({
            ...s,
            error: `"${server}" is not in the current harvest — re-hunt in the Movie Debugger.`,
          }));
      }
    } catch (err) {
      setState({ loading: false, error: String(err.message || err), servers: [], meta: null });
    }
  }, [server]);

  useEffect(() => {
    load();
  }, [load]);

  const iframeSrc = useMemo(() => {
    if (!active) return null;
    let play = `/api/player/play?u=${encodeURIComponent(active.stream)}`;
    if (active.referer) play += `&r=${encodeURIComponent(active.referer)}`;
    if (isDirectFile(active.stream)) play += "&m=1";
    return `/api/player?u=${encodeURIComponent(play)}`;
  }, [active]);

  if (active && iframeSrc) {
    return (
      <div style={{ position: "absolute", inset: 0, background: "#000" }}>
        <iframe
          title={`Harvest player — ${active.server}`}
          src={iframeSrc}
          onLoad={onLoaded}
          allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
          allowFullScreen
          style={{ width: "100%", height: "100%", border: 0, display: "block" }}
        />
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => setActive(null)}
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
          ← Servers
        </button>
      </div>
    );
  }

  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        overflowY: "auto",
        padding: "26px 28px",
        background:
          "radial-gradient(120% 90% at 50% 0%, rgba(229,9,20,0.08), transparent 60%)",
      }}
    >
      <div style={{ maxWidth: 720, margin: "0 auto" }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 12, flexWrap: "wrap" }}>
          <div style={{ fontSize: 18, fontWeight: 700, color: "var(--text1, #fff)" }}>
            Harvested servers
          </div>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={load}
            style={{
              padding: "5px 12px",
              fontSize: 11.5,
              fontWeight: 600,
              borderRadius: 8,
              cursor: "pointer",
            }}
          >
            Refresh
          </button>
        </div>
        <div style={{ fontSize: 12, color: "var(--text3, #9aa0ad)", margin: "6px 0 16px", lineHeight: 1.6 }}>
          From the last Movie Debugger save
          {state.meta?.harvestedAt
            ? ` (${new Date(state.meta.harvestedAt).toLocaleString()})`
            : ""}. Tokens expire fast — re-hunt and press Refresh when one dies.
        </div>

        {state.loading && (
          <div style={{ fontSize: 13, color: "var(--text3, #9aa0ad)" }}>Loading harvest…</div>
        )}
        {!state.loading && state.error && (
          <div style={{ fontSize: 13, color: "#ff8a8a", lineHeight: 1.6 }}>{state.error}</div>
        )}

        {!state.loading &&
          !state.error &&
          state.servers.map((s) => (
            <button
              key={s.server + s.stream}
              type="button"
              onClick={() => setActive(s)}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 12,
                width: "100%",
                textAlign: "left",
                padding: "13px 16px",
                marginBottom: 8,
                borderRadius: 12,
                cursor: "pointer",
                background: "rgba(255,255,255,0.05)",
                border: "1px solid rgba(255,255,255,0.09)",
                color: "var(--text1, #fff)",
              }}
            >
              <span style={{ fontSize: 15, fontWeight: 650, minWidth: 118 }}>{s.server}</span>
              <span
                style={{
                  fontSize: 10.5,
                  fontWeight: 700,
                  letterSpacing: 0.4,
                  textTransform: "uppercase",
                  color: s.fourk ? "#ffd479" : "var(--text3, #9aa0ad)",
                  border: "1px solid rgba(255,255,255,0.14)",
                  borderRadius: 999,
                  padding: "2px 8px",
                  whiteSpace: "nowrap",
                }}
              >
                {tagFor(s)}
              </span>
              <span
                style={{
                  flex: 1,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  fontSize: 11,
                  fontFamily: "ui-monospace, Menlo, monospace",
                  color: "var(--text3, #9aa0ad)",
                }}
              >
                {(() => {
                  try {
                    return new URL(s.stream).host;
                  } catch {
                    return s.stream;
                  }
                })()}
              </span>
              <span style={{ fontSize: 13, color: "var(--text2, #c3c7d0)" }}>▶</span>
            </button>
          ))}
      </div>
    </div>
  );
}
