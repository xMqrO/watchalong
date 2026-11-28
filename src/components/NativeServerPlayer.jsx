import { useEffect, useState } from "react";
import CnoPlayer from "./CnoPlayer";

// Plays a harvest server or a Vidrock agent in the CNO player (same vidstack
// UI, subtitles, settings and progress saving). These sources have no cno.to
// lookup: the stream URL comes from the harvest file or the server-side
// resolver, and we hand the resulting play URL to CnoPlayer directly.

const slugOf = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");

export default function NativeServerPlayer({
  source,
  type,
  id,
  season,
  episode,
  title,
  imdbId,
  tmdbId,
  poster,
  progressKey,
  onTimeUpdate,
  onLoaded,
  onDownload,
}) {
  const [state, setState] = useState({ status: "resolving" });

  useEffect(() => {
    let alive = true;
    setState({ status: "resolving" });

    (async () => {
      try {
        let playUrl = null;

        if (source.startsWith("harvest-")) {
          const slug = source.slice(8);
          // Confirm the server is in the current harvest (nice error if not),
          // then let the server assemble the master — all qualities and the
          // separate audio track included.
          const res = await fetch("/api/harvest");
          const data = await res.json();
          const hit = (Array.isArray(data.servers) ? data.servers : []).find(
            (s) => slugOf(s.server).startsWith(slugOf(slug)),
          );
          if (!hit) {
            throw new Error(
              `"${slug}" is not in the current harvest — re-hunt in the Movie Debugger.`,
            );
          }
          playUrl = `/api/harvest/playlist?server=${encodeURIComponent(slug)}`;
        } else {
          const res = await fetch("/api/player/resolve", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ provider: source, type, id, season, episode, title }),
          });
          const data = await res.json();
          if (!data.ok || !data.m3u8) {
            throw new Error(data.error || "No stream found");
          }
          playUrl =
            data.playUrl ||
            `/api/player/play?u=${encodeURIComponent(data.m3u8)}${
              data.referer ? `&r=${encodeURIComponent(data.referer)}` : ""
            }`;
        }

        if (!alive) return;
        setState({ status: "ready", playUrl });
      } catch (err) {
        if (alive) setState({ status: "error", message: String(err.message || err) });
      }
    })();

    return () => {
      alive = false;
    };
  }, [source, type, id, season, episode, title]);

  if (state.status === "ready") {
    return (
      <CnoPlayer
        type={type}
        id={id}
        season={season}
        episode={episode}
        progressKey={progressKey}
        imdbId={imdbId}
        tmdbId={tmdbId}
        title={title}
        poster={poster}
        directPlayUrl={state.playUrl}
        onTimeUpdate={onTimeUpdate}
        onLoaded={onLoaded}
        onDownload={onDownload}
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
        gap: 12,
        color: "var(--text3, #9aa0ad)",
        fontSize: 13,
      }}
    >
      {state.status === "resolving" ? (
        <>
          <div className="spinner" />
          <div>Resolving {source.replace(/^vidrock-|^harvest-/, "")}…</div>
        </>
      ) : (
        <>
          <div style={{ color: "#ff8a8a", fontWeight: 600 }}>{state.message}</div>
          <div style={{ fontSize: 12 }}>Pick another server from the menu.</div>
        </>
      )}
    </div>
  );
}
