import React, { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { io, type Socket } from "socket.io-client";
import {
  colorOf,
  coordsToSquare,
  standardPlacement,
  validatePlacement,
  type Color,
  type Placement,
  type VictoryCondition
} from "@clausewitzian/game";
import type { publicGameState } from "@clausewitzian/game";
import type {
  ClientToServerEvents,
  GuestSession,
  LobbyGame,
  LobbyUser,
  ServerToClientEvents
} from "@clausewitzian/game/events";
import "./style.css";

type PlayerView = ReturnType<typeof publicGameState>;
type Screen = "lobby" | "game" | "spectator" | "replay";
type ChatMessage = { userId: string; name: string; message: string; sentAt: string };
type ReplayData = {
  gameId: string;
  players: Record<Color, { id: string; name: string }>;
  boards: string[][][];
  history: Array<{ notation: string; color: Color; round: number }>;
  results?: Record<Color, boolean>;
};

const PIECE_COST: Record<string, number> = { P: 1, N: 3, B: 3, R: 5, Q: 9, K: 2 };
const CONDITION_LABELS: Record<VictoryCondition, string> = {
  "king-capture": "King Capture",
  "three-check": "Three Check",
  "most-material": "Most Material",
  "most-pieces": "Most Pieces"
};
const PIECE_SYMBOLS: Record<string, string> = {
  K: "♔", Q: "♕", R: "♖", B: "♗", N: "♘", P: "♙",
  k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟"
};
const PIECE_NAMES: Record<string, string> = {
  K: "White king", Q: "White queen", R: "White rook", B: "White bishop", N: "White knight", P: "White pawn",
  k: "Black king", q: "Black queen", r: "Black rook", b: "Black bishop", n: "Black knight", p: "Black pawn"
};

const backendUrl = import.meta.env.VITE_SOCKET_URL
  || (import.meta.env.DEV ? "http://localhost:3001" : "");

function SquareBoard({
  board,
  orientation,
  selected,
  onSquareClick
}: {
  board: string[][];
  orientation: Color;
  selected?: string;
  onSquareClick?: (square: string) => void;
}) {
  return (
    <div className="board" role="grid" aria-label={`${orientation} side of the chess board`}>
      {Array.from({ length: 64 }, (_, position) => {
        const row = Math.floor(position / 8);
        const col = position % 8;
        const boardRow = orientation === "white" ? row : 7 - row;
        const boardCol = orientation === "white" ? col : 7 - col;
        const square = coordsToSquare(boardRow, boardCol);
        const piece = board[boardRow]?.[boardCol] ?? "-";
        const name = piece === "-" ? "empty" : PIECE_NAMES[piece] ?? "piece";
        return (
          <button
            type="button"
            role="gridcell"
            key={square}
            className={`square ${(row + col) % 2 === 0 ? "square-light" : "square-dark"}${selected === square ? " square-selected" : ""}`}
            aria-label={`${square}, ${name}`}
            onClick={() => onSquareClick?.(square)}
            disabled={!onSquareClick}
          >
            <span className={piece !== "-" && piece === piece.toUpperCase() ? "piece-white" : "piece-black"}>
              {piece === "-" ? "" : PIECE_SYMBOLS[piece] ?? ""}
            </span>
            {orientation === "white" && row === 7 && <small className="coordinate coordinate-file">{square[0]}</small>}
            {orientation === "white" && col === 0 && <small className="coordinate coordinate-rank">{square[1]}</small>}
            {orientation === "black" && row === 7 && <small className="coordinate coordinate-file">{square[0]}</small>}
            {orientation === "black" && col === 0 && <small className="coordinate coordinate-rank">{square[1]}</small>}
          </button>
        );
      })}
    </div>
  );
}

function GuestEntry({
  socket,
  name,
  setName,
  connection,
  error,
  onClearSession
}: {
  socket: Socket<ServerToClientEvents, ClientToServerEvents> | null;
  name: string;
  setName: (value: string) => void;
  connection: string;
  error: string;
  onClearSession: () => void;
}) {
  function join(event: React.FormEvent) {
    event.preventDefault();
    if (!socket) return;
    socket.connect();
    socket.emit("guest:join", { name, token: localStorage.getItem("cc-guest-token") ?? undefined });
  }

  return (
    <main className="entry-panel">
      <div className="eyebrow">A strategy game of fog, friction, and asymmetric ends</div>
      <h1>Clausewitzian Chess</h1>
      <p className="lead">Build a force, choose a secret objective, and play a chess variant where uncertainty changes every decision.</p>
      <form onSubmit={join} className="entry-form">
        <label htmlFor="guest-name">Guest name</label>
        <input id="guest-name" maxLength={24} minLength={2} value={name} onChange={(event) => setName(event.target.value)} required />
        <button className="button button-primary" type="submit" disabled={!socket}>
          {localStorage.getItem("cc-guest-token") ? "Reconnect as guest" : "Enter as guest"}
        </button>
      </form>
      <p className="connection-line">{connection}</p>
      {error && <p className="error-banner" role="alert">{error}</p>}
      {localStorage.getItem("cc-guest-token") && (
        <button type="button" className="text-button" onClick={onClearSession}>Clear saved guest session</button>
      )}
      {!backendUrl && <p className="error-banner">The hosted backend URL is not configured for this deployment.</p>}
      <p className="fine-print">Guest sessions use a private browser token to reconnect. No email or password is collected.</p>
    </main>
  );
}

function SetupPanel({
  color,
  placement,
  setPlacement,
  condition,
  setCondition,
  ready,
  onSubmit,
  error
}: {
  color: Color;
  placement: Placement;
  setPlacement: (value: Placement) => void;
  condition: VictoryCondition;
  setCondition: (value: VictoryCondition) => void;
  ready: boolean;
  onSubmit: () => void;
  error: string;
}) {
  const cost = Object.values(placement).reduce((total, piece) => total + (PIECE_COST[piece.toUpperCase()] ?? 0), 0);
  const validation = validatePlacement(placement, color);
  const ownPieces = Object.keys(placement).length;
  const displayBoard = Array.from({ length: 8 }, () => Array<string>(8).fill("-"));
  for (const [square, piece] of Object.entries(placement)) {
    const file = square.charCodeAt(0) - 97;
    const row = 8 - Number(square[1]);
    if (row >= 0 && row < 8 && file >= 0 && file < 8) displayBoard[row][file] = piece;
  }

  function placeAt(square: string) {
    if (ready) return;
    const next = { ...placement };
    if (next[square]) {
      delete next[square];
      setPlacement(next);
      return;
    }
    if (ownPieces >= 16) return;
    const row = 8 - Number(square[1]);
    if ((color === "white" && row < 6) || (color === "black" && row > 1)) return;
    const piece = selectedPiece.toUpperCase();
    next[square] = color === "white" ? piece : piece.toLowerCase();
    setPlacement(next);
  }

  const [selectedPiece, setSelectedPiece] = useState("P");
  return (
    <section className="setup-layout">
      <div className="setup-board-wrap">
        <SquareBoard board={displayBoard} orientation={color} onSquareClick={placeAt} />
      </div>
      <div className="panel setup-controls">
        <div className="eyebrow">Stage 1 · Force composition</div>
        <h2>Prepare your side</h2>
        <p>Place up to 16 pieces on your two home ranks. Your force must include exactly one King and cost no more than 42 points. An empty setup uses the standard chess force.</p>
        <div className="piece-picker" aria-label="Choose a piece to place">
          {Object.entries(PIECE_COST).map(([piece, pieceCost]) => (
            <button type="button" key={piece} className={`piece-choice${selectedPiece === piece ? " is-active" : ""}`} onClick={() => setSelectedPiece(piece)}>
              <span>{PIECE_SYMBOLS[color === "white" ? piece : piece.toLowerCase()]}</span>
              <small>{piece} · {pieceCost}</small>
            </button>
          ))}
        </div>
        <div className="setup-stats">
          <span>Force: <strong>{ownPieces}/16</strong></span>
          <span>Budget: <strong>{cost}/42</strong></span>
        </div>
        <label className="field-label" htmlFor="victory-condition">Secret victory condition</label>
        <select id="victory-condition" value={condition} onChange={(event) => setCondition(event.target.value as VictoryCondition)} disabled={ready}>
          {Object.entries(CONDITION_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <div className="setup-actions">
          <button type="button" className="button button-secondary" disabled={ready} onClick={() => setPlacement(standardPlacement(color))}>Use standard force</button>
          <button type="button" className="button button-quiet" disabled={ready} onClick={() => setPlacement({})}>Clear board</button>
        </div>
        {error && <p className="error-banner" role="alert">{error}</p>}
        {!ready && validation.length > 0 && <p className="validation-note">{validation[0]}</p>}
        {ready
          ? <p className="success-note">Setup submitted. Waiting for the other player…</p>
          : <button type="button" className="button button-primary button-wide" disabled={validation.length > 0} onClick={onSubmit}>Lock in setup</button>}
      </div>
    </section>
  );
}

function App() {
  const socket = useMemo<Socket<ServerToClientEvents, ClientToServerEvents> | null>(() => backendUrl
    ? io(backendUrl, { autoConnect: false }) as Socket<ServerToClientEvents, ClientToServerEvents>
    : null, []);
  const [name, setName] = useState(() => localStorage.getItem("cc-guest-name") ?? "");
  const [guest, setGuest] = useState<GuestSession | null>(null);
  const [connection, setConnection] = useState(backendUrl ? "Connecting…" : "Backend not configured");
  const [error, setError] = useState("");
  const [screen, setScreen] = useState<Screen>("lobby");
  const [lobby, setLobby] = useState<{ users: LobbyUser[]; games: LobbyGame[] }>({ users: [], games: [] });
  const [invite, setInvite] = useState<{ id: string; from: LobbyUser } | null>(null);
  const [notice, setNotice] = useState("");
  const [gameId, setGameId] = useState("");
  const [color, setColor] = useState<Color>("white");
  const [game, setGame] = useState<PlayerView | null>(null);
  const [spectator, setSpectator] = useState<ReturnType<typeof import("@clausewitzian/game").publicSpectatorState> | null>(null);
  const [setup, setSetup] = useState<Placement>({});
  const [condition, setCondition] = useState<VictoryCondition>("most-material");
  const [ready, setReady] = useState<Record<Color, boolean>>({ white: false, black: false });
  const [selectedSquare, setSelectedSquare] = useState<string>();
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [chatDraft, setChatDraft] = useState("");
  const [replay, setReplay] = useState<ReplayData | null>(null);
  const [replayIndex, setReplayIndex] = useState(0);

  useEffect(() => {
    if (!socket) return;
    const onConnect = () => {
      setConnection("Connected");
      setError("");
      const token = localStorage.getItem("cc-guest-token");
      const savedName = localStorage.getItem("cc-guest-name");
      if (token && savedName) socket.emit("guest:join", { name: savedName, token });
    };
    const onDisconnect = () => setConnection("Disconnected — reconnecting…");
    const onConnectError = () => setConnection("Cannot reach the game server");
    const onGuestSession = (session: GuestSession) => {
      setGuest(session);
      setName(session.name);
      localStorage.setItem("cc-guest-token", session.token);
      localStorage.setItem("cc-guest-name", session.name);
      setError("");
      const lastGameId = localStorage.getItem("cc-last-game");
      if (lastGameId) socket.emit("game:resume", { gameId: lastGameId });
      else socket.emit("lobby:join");
    };
    const onLobbyState = (state: { users: LobbyUser[]; games: LobbyGame[] }) => setLobby(state);
    const onGameStarted = (data: { gameId: string; color: Color }) => {
      setGameId(data.gameId);
      setColor(data.color);
      setGame(null);
      setReady({ white: false, black: false });
      setChat([]);
      setScreen("game");
      setSpectator(null);
      setReplay(null);
      localStorage.setItem("cc-last-game", data.gameId);
      const savedSetup = localStorage.getItem(`cc-setup-${data.gameId}-${data.color}`);
      if (savedSetup) {
        try {
          setSetup(JSON.parse(savedSetup) as Placement);
        } catch {
          setSetup(standardPlacement(data.color));
        }
      } else {
        setSetup(standardPlacement(data.color));
      }
      socket.emit("game:chat-history", { gameId: data.gameId });
      setError("");
    };
    const onGameState = (state: PlayerView) => {
      setGame(state);
      setGameId(state.id);
      if (state.ownSetup) setSetup(state.ownSetup);
      if (state.victoryCondition) setCondition(state.victoryCondition);
      if (state.status !== "setup") setSelectedSquare(undefined);
    };
    const onSetupStatus = (data: { gameId: string; ready: Record<Color, boolean> }) => {
      setReady(data.ready);
      setGameId(data.gameId);
    };
    const onSpectatorState = (state: NonNullable<typeof spectator>) => {
      setSpectator(state);
      setGameId(state.id);
    };
    const onReplay = (data: ReplayData) => {
      setReplay(data);
      setReplayIndex(0);
      setScreen("replay");
    };
    const onIncomingInvite = (data: { id: string; from: LobbyUser }) => setInvite(data);
    const onOutgoingInvite = (data: { to: LobbyUser }) => setNotice(`Invitation sent to ${data.to.name}.`);
    const onInviteStatus = (data: { status: "accepted" | "declined" }) =>
      setNotice(data.status === "accepted" ? "Invitation accepted — starting your game." : "Invitation declined.");
    const onChatMessage = (message: ChatMessage) => setChat((current) => [...current.slice(-99), message]);
    const onChatHistory = (data: { gameId: string; messages: ChatMessage[] }) => {
      if (data.gameId === localStorage.getItem("cc-last-game")) setChat(data.messages);
    };
    const onError = (data: { message: string }) => setError(data.message);

    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("connect_error", onConnectError);
    socket.on("guest:session", onGuestSession);
    socket.on("lobby:state", onLobbyState);
    socket.on("game:started", onGameStarted);
    socket.on("game:state", onGameState);
    socket.on("game:setup-status", onSetupStatus);
    socket.on("game:spectator-state", onSpectatorState);
    socket.on("game:replay-data", onReplay);
    socket.on("invite:received", onIncomingInvite);
    socket.on("invite:sent", onOutgoingInvite);
    socket.on("invite:status", onInviteStatus);
    socket.on("game:chat-message", onChatMessage);
    socket.on("game:chat-history", onChatHistory);
    socket.on("game:error", onError);
    socket.on("lobby:error", onError);
    socket.connect();
    return () => {
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [socket]);

  function sendSetup() {
    if (!socket || !gameId) return;
    const messages = validatePlacement(setup, color);
    if (messages.length) {
      setError(messages[0]);
      return;
    }
    localStorage.setItem(`cc-setup-${gameId}-${color}`, JSON.stringify(setup));
    socket.emit("game:setup", { gameId, placement: setup, victoryCondition: condition });
    setError("");
  }

  function clickGameSquare(square: string) {
    if (!socket || !game || game.status !== "playing") return;
    const [rank, file] = [8 - Number(square[1]), square.charCodeAt(0) - 97];
    const piece = game.board[rank]?.[file] ?? "-";
    if (piece !== "-" && colorOf(piece) === color) {
      setSelectedSquare(square);
      return;
    }
    if (selectedSquare) {
      socket.emit("game:move", { gameId: game.id, from: selectedSquare, to: square });
      setSelectedSquare(undefined);
    }
  }

  function returnToLobby() {
    setScreen("lobby");
    setGame(null);
    setSpectator(null);
    setReplay(null);
    setSelectedSquare(undefined);
    socket?.emit("dashboard:join");
  }

  function startSpectating(id: string) {
    setScreen("spectator");
    setSpectator(null);
    socket?.emit("game:spectate", { gameId: id });
  }

  function respondToInvite(accept: boolean) {
    if (!socket || !invite) return;
    socket.emit("invite:respond", { invitationId: invite.id, accept });
    setNotice(accept ? `Accepting ${invite.from.name}'s invitation…` : "Invitation declined.");
    setInvite(null);
  }

  function submitChat(event: React.FormEvent) {
    event.preventDefault();
    const message = chatDraft.trim();
    if (!socket || !gameId || !message) return;
    socket.emit("game:chat", { gameId, message });
    setChatDraft("");
  }

  function clearSavedSession() {
    if (guest && !window.confirm("Sign out and delete this guest session? You will lose access to its saved games.")) return;
    socket?.disconnect();
    localStorage.removeItem("cc-guest-token");
    localStorage.removeItem("cc-guest-name");
    localStorage.removeItem("cc-last-game");
    setGuest(null);
    setError("");
  }

  if (!guest) {
    return <GuestEntry socket={socket} name={name} setName={setName} connection={connection} error={error} onClearSession={clearSavedSession} />;
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <button type="button" className="brand" onClick={returnToLobby}>CLAUSEWITZIAN <span>CHESS</span></button>
        <div className="topbar-right">
          <span className={`connection-dot${connection === "Connected" ? " is-online" : ""}`}>{connection}</span>
          <span className="guest-badge">{guest.name}</span>
          <button type="button" className="text-button" onClick={clearSavedSession}>Sign out</button>
        </div>
      </header>
      {error && <div className="global-error" role="alert"><span>{error}</span><button onClick={() => setError("")} aria-label="Dismiss error">×</button></div>}
      {notice && <div className="global-notice" role="status"><span>{notice}</span><button onClick={() => setNotice("")} aria-label="Dismiss notice">×</button></div>}

      {screen === "lobby" && (
        <main className="lobby-page">
          <section className="lobby-hero">
            <div>
              <div className="eyebrow">Welcome back, {guest.name}</div>
              <h1>Command the unknown.</h1>
              <p>Challenge another player or observe a live match.</p>
            </div>
            <div className="lobby-stat"><strong>{lobby.users.filter((user) => user.state === "available").length}</strong><span>players available</span></div>
          </section>
          <div className="lobby-columns">
            <section className="panel">
              <div className="section-heading"><div><div className="eyebrow">Find an opponent</div><h2>Players online</h2></div><span className="count-pill">{lobby.users.length}</span></div>
              {lobby.users.filter((user) => user.id !== guest.id).length === 0
                ? <p className="empty-state">No other players online yet. Share the game link to start a match.</p>
                : <div className="list-stack">{lobby.users.filter((user) => user.id !== guest.id).map((user) => (
                  <div className="list-row" key={user.id}>
                    <span className={`status-mark${user.state === "available" ? " status-available" : ""}`} />
                    <span className="list-primary">{user.name}</span>
                    <span className="muted">{user.state}</span>
                    <button className="button button-small button-secondary" disabled={user.state !== "available"} onClick={() => socket?.emit("invite:send", { targetId: user.id })}>Challenge</button>
                  </div>
                ))}</div>}
            </section>
            <section className="panel">
              <div className="section-heading"><div><div className="eyebrow">Live and recent</div><h2>Game dashboard</h2></div><span className="count-pill">{lobby.games.length}</span></div>
              {lobby.games.length === 0
                ? <p className="empty-state">Games you can resume, spectate, or replay appear here.</p>
                : <div className="list-stack">{lobby.games.map((item) => {
                  const isPlayer = item.players.white.id === guest.id || item.players.black.id === guest.id;
                  return (
                    <div className="game-row" key={item.id}>
                      <div className="game-row-main">
                        <strong>{item.players.white.name} <span>vs</span> {item.players.black.name}</strong>
                        <small>{item.status === "playing" ? "Live match" : "Finished"}{item.status === "playing" ? ` · ${item.spectators} watching` : ""}</small>
                      </div>
                      {isPlayer
                        ? <button className="button button-small button-secondary" onClick={() => socket?.emit("game:resume", { gameId: item.id })}>Open game</button>
                        : item.status === "finished"
                          ? <button className="button button-small button-secondary" onClick={() => socket?.emit("game:replay", { gameId: item.id })}>Replay</button>
                          : <button className="button button-small button-secondary" onClick={() => startSpectating(item.id)}>Watch</button>}
                    </div>
                  );
                })}</div>}
            </section>
          </div>
          <section className="rules-strip">
            <span><strong>42</strong> force points</span><span><strong>16</strong> pieces maximum</span><span><strong>20</strong> full rounds</span><span>Fog of war · Friction · Secret goals</span>
          </section>
        </main>
      )}

      {screen === "game" && game && (
        <main className="game-page">
          <div className="game-toolbar">
            <button type="button" className="text-button" onClick={returnToLobby}>← Dashboard</button>
            <span className="game-status">{game.status === "setup" ? "Force setup" : game.status === "playing" ? `Round ${game.round}` : "Game complete"}</span>
            <span className="game-id">Game {game.id.slice(0, 8)}</span>
          </div>
          {game.status === "setup"
            ? <SetupPanel
                color={color}
                placement={setup}
                setPlacement={setSetup}
                condition={condition}
                setCondition={setCondition}
                ready={ready[color]}
                onSubmit={sendSetup}
                error={error}
              />
            : <section className="play-layout">
                <div className="play-main">
                  <div className="player-strip">
                    <div><span className="player-color black-dot" />{game.players[color === "white" ? "black" : "white"].name}<small>{color === "white" ? "Black" : "White"}</small></div>
                    <div><span className="player-color white-dot" />{game.players[color].name}<small>{color === "white" ? "White" : "Black"} · You</small></div>
                  </div>
                  <SquareBoard board={game.board} orientation={color} selected={selectedSquare} onSquareClick={clickGameSquare} />
                  <div className="turn-line">
                    {game.status === "playing"
                      ? game.toMove === color ? "Your move" : "Opponent’s move"
                      : game.result ? "You achieved your objective." : "Your objective was not achieved."}
                    {game.status === "finished" && <span className="end-reason"> · {game.endReason?.replaceAll("-", " ")}</span>}
                  </div>
                </div>
                <aside className="game-sidebar">
                  <div className="panel">
                    <div className="eyebrow">Your objective</div>
                    <h2>{game.victoryCondition ? CONDITION_LABELS[game.victoryCondition] : "Hidden"}</h2>
                    <p className="muted">Your condition is private. The opponent may have a different goal.</p>
                    <div className="score-grid">
                      <div><strong>{game.ownScore.pieces}</strong><span>captures</span></div>
                      <div><strong>{game.ownScore.material}</strong><span>material</span></div>
                      <div><strong>{game.ownScore.checks}/3</strong><span>checks</span></div>
                    </div>
                  </div>
                  <div className="panel friction-card">
                    <div className="eyebrow">Friction</div>
                    <p>Current restriction: <strong>{game.friction.current}</strong></p>
                    <p>Next restriction: <strong>{game.friction.next}</strong></p>
                    {game.status === "playing" && (
                      <div className="action-row">
                        <button className="button button-secondary" disabled={game.toMove !== color} onClick={() => socket?.emit("game:pass", { gameId: game.id })}>Pass turn</button>
                        <button className="button button-danger" onClick={() => window.confirm("Resign this game?") && socket?.emit("game:resign", { gameId: game.id })}>Resign</button>
                      </div>
                    )}
                  </div>
                  <div className="panel chat-panel">
                    <div className="section-heading"><div><div className="eyebrow">Private game chat</div><h2>Messages</h2></div></div>
                    <div className="chat-log" aria-live="polite">
                      {chat.length === 0 ? <p className="empty-state">Send a message to your opponent.</p> : chat.map((entry, index) => (
                        <div className={`chat-message${entry.userId === guest.id ? " chat-own" : ""}`} key={`${entry.sentAt}-${index}`}>
                          <strong>{entry.name}</strong><p>{entry.message}</p>
                        </div>
                      ))}
                    </div>
                    <form className="chat-form" onSubmit={submitChat}>
                      <input aria-label="Chat message" maxLength={500} value={chatDraft} onChange={(event) => setChatDraft(event.target.value)} placeholder="Write a message…" />
                      <button className="button button-primary button-small" type="submit">Send</button>
                    </form>
                  </div>
                </aside>
              </section>}
        </main>
      )}

      {screen === "spectator" && spectator && (
        <main className="spectator-page">
          <div className="game-toolbar"><button className="text-button" onClick={returnToLobby}>← Dashboard</button><span className="game-status">Live spectator view</span></div>
          <div className="spectator-layout">
            <div>
              <h1>{spectator.players.white.name} <span>vs</span> {spectator.players.black.name}</h1>
              <p className="muted">{spectator.status === "finished" ? "The final board is revealed after the match." : "Spectator view combines what either player can currently see. Players do not receive this combined view."}</p>
              <SquareBoard board={spectator.board} orientation="white" />
            </div>
            <div className="panel spectator-info">
              <div className="eyebrow">{spectator.status === "finished" ? "Final result" : `Round ${spectator.round}`}</div>
              <h2>{spectator.status === "finished" ? "Game complete" : "Match in progress"}</h2>
              {spectator.results && <p>White: {spectator.results.white ? "objective achieved" : "not achieved"}<br />Black: {spectator.results.black ? "objective achieved" : "not achieved"}</p>}
              <p className="muted">Live spectators can see the union of both players’ current vision. Share observations responsibly.</p>
            </div>
          </div>
        </main>
      )}

      {screen === "replay" && replay && (
        <main className="spectator-page">
          <div className="game-toolbar"><button className="text-button" onClick={returnToLobby}>← Dashboard</button><span className="game-status">Completed game replay</span></div>
          <div className="spectator-layout">
            <div>
              <h1>{replay.players.white.name} <span>vs</span> {replay.players.black.name}</h1>
              <p className="muted">Full board history is available only after the game is complete.</p>
              <SquareBoard board={replay.boards[replayIndex] ?? replay.boards[0] ?? []} orientation="white" />
              <div className="replay-controls">
                <button className="button button-secondary" disabled={replayIndex <= 0} onClick={() => setReplayIndex((index) => Math.max(0, index - 1))}>Previous</button>
                <input aria-label="Replay position" type="range" min="0" max={Math.max(0, replay.boards.length - 1)} value={replayIndex} onChange={(event) => setReplayIndex(Number(event.target.value))} />
                <button className="button button-secondary" disabled={replayIndex >= replay.boards.length - 1} onClick={() => setReplayIndex((index) => Math.min(replay.boards.length - 1, index + 1))}>Next</button>
              </div>
              <p className="muted replay-move">{replayIndex === 0 ? "Starting position" : replay.history[replayIndex - 1]?.notation ?? "Final position"}</p>
            </div>
            <div className="panel spectator-info">
              <div className="eyebrow">Outcome</div><h2>Objectives</h2>
              <p>White: {replay.results?.white ? "achieved" : "not achieved"}<br />Black: {replay.results?.black ? "achieved" : "not achieved"}</p>
              <div className="move-list">{replay.history.map((move, index) => <div key={`${move.round}-${index}`}><span>{move.round}.</span><span>{move.color === "white" ? "W" : "B"}</span><strong>{move.notation}</strong></div>)}</div>
            </div>
          </div>
        </main>
      )}

      {invite && (
        <div className="modal-backdrop" role="presentation">
          <section className="panel invite-modal" role="dialog" aria-modal="true" aria-labelledby="invite-title">
            <div className="eyebrow">New challenge</div><h2 id="invite-title">{invite.from.name} invited you to play</h2>
            <p>Both players will build a force before the match begins.</p>
            <div className="action-row"><button className="button button-primary" onClick={() => respondToInvite(true)}>Accept</button><button className="button button-secondary" onClick={() => respondToInvite(false)}>Decline</button></div>
          </section>
        </div>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode><App /></React.StrictMode>
);
