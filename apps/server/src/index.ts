import "dotenv/config";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import express from "express";
import { MongoClient, type Collection } from "mongodb";
import { Server, type Socket } from "socket.io";
import {
  RuleError,
  createGame,
  playMove,
  passTurn,
  publicGameState,
  publicSpectatorState,
  results,
  resign,
  submitSetup,
  type Color,
  type GameState,
  type Placement,
  type VictoryCondition
} from "@clausewitzian/game";
import type {
  ClientToServerEvents,
  LobbyGame,
  LobbyUser,
  ServerToClientEvents
} from "@clausewitzian/game/events";

interface GuestDocument {
  id: string;
  tokenHash: string;
  name: string;
  lastSeenAt: Date;
}

interface StoredGame extends GameState {
  updatedAt: Date;
}

interface ChatDocument {
  gameId: string;
  userId: string;
  name: string;
  message: string;
  sentAt: Date;
}

interface Invitation {
  id: string;
  from: string;
  to: string;
}

interface SocketData {
  userId?: string;
  inLobby?: boolean;
  watchingGameId?: string;
}

type ChessSocket = Socket<ClientToServerEvents, ServerToClientEvents, never, SocketData>;

const mongoUri = process.env.MONGODB_URI;
const allowedOrigins = (process.env.FRONTEND_ORIGINS ?? "http://localhost:5173")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function roomFor(gameId: string): string {
  return `spectators:${gameId}`;
}

function isStoredGame(value: unknown): value is StoredGame {
  if (!isRecord(value)) return false;
  const game = value as Partial<StoredGame>;
  return typeof game.id === "string"
    && (game.status === "setup" || game.status === "playing" || game.status === "finished")
    && typeof game.players?.white?.id === "string"
    && typeof game.players?.black?.id === "string"
    && Array.isArray(game.board)
    && Array.isArray(game.history)
    && Array.isArray(game.boardHistory);
}

async function start(): Promise<void> {
  if (!mongoUri) throw new Error("MONGODB_URI must be configured before starting the server.");
  if (process.env.NODE_ENV === "production" && !process.env.FRONTEND_ORIGINS) {
    throw new Error("FRONTEND_ORIGINS must contain the deployed web app origin.");
  }

  const client = new MongoClient(mongoUri, { serverSelectionTimeoutMS: 10000 });
  await client.connect();
  const database = client.db(process.env.MONGODB_DB || "clausewitzian_chess");
  const guests = database.collection<GuestDocument>("guests");
  const storedGames = database.collection<StoredGame>("games");
  const chats = database.collection<ChatDocument>("chat");
  await Promise.all([
    guests.createIndex({ id: 1 }, { unique: true }),
    guests.createIndex({ tokenHash: 1 }, { unique: true }),
    storedGames.createIndex({ id: 1 }, { unique: true }),
    storedGames.createIndex({ status: 1, updatedAt: -1 }),
    chats.createIndex({ gameId: 1, sentAt: -1 })
  ]);

  const games = new Map<string, StoredGame>();
  const gameTimes = new Map<string, number>();
  const connectedUsers = new Map<string, string>();
  const userNames = new Map<string, string>();
  const invitations = new Map<string, Invitation>();
  const watchingGames = new Map<string, string>();
  const gameLocks = new Map<string, Promise<void>>();
  const activeGames = await storedGames.find({ status: { $ne: "finished" } }).toArray();
  const recentFinishedGames = await storedGames.find({ status: "finished" })
    .sort({ updatedAt: -1 })
    .limit(100)
    .toArray();
  const loadedGames = [...activeGames, ...recentFinishedGames];
  for (const candidate of loadedGames) {
    if (!isStoredGame(candidate)) continue;
    games.set(candidate.id, candidate);
    gameTimes.set(candidate.id, candidate.updatedAt instanceof Date ? candidate.updatedAt.getTime() : 0);
  }

  const app = express();
  app.get("/healthz", (_request, response) => {
    response.status(200).json({ status: "ok" });
  });
  const httpServer = createServer(app);
  const io = new Server<ClientToServerEvents, ServerToClientEvents, never, SocketData>(httpServer, {
    cors: { origin: allowedOrigins, methods: ["GET", "POST"] },
    maxHttpBufferSize: 64 * 1024
  });

  function userGame(userId: string): StoredGame | undefined {
    return [...games.values()].find((game) =>
      game.status !== "finished"
      && (game.players.white.id === userId || game.players.black.id === userId)
    );
  }

  function userColor(game: GameState, userId: string): Color {
    if (game.players.white.id === userId) return "white";
    if (game.players.black.id === userId) return "black";
    throw new RuleError("You are not a player in this game");
  }

  function requireUser(socket: ChessSocket): string {
    const userId = socket.data.userId;
    if (!userId || connectedUsers.get(userId) !== socket.id) {
      throw new RuleError("Join the lobby before taking that action");
    }
    return userId;
  }

  function requireGame(gameId: unknown): StoredGame {
    if (typeof gameId !== "string" || gameId.length > 100) throw new RuleError("Invalid game");
    const game = games.get(gameId);
    if (!game) throw new RuleError("Game not found");
    return game;
  }

  function playerSocket(userId: string): ChessSocket | undefined {
    const socketId = connectedUsers.get(userId);
    return socketId ? io.sockets.sockets.get(socketId) as ChessSocket | undefined : undefined;
  }

  function busy(userId: string): boolean {
    return Boolean(userGame(userId));
  }

  async function withGameLock<T>(gameId: string, action: () => Promise<T>): Promise<T> {
    const predecessor = gameLocks.get(gameId) ?? Promise.resolve();
    let release = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const queued = predecessor.then(() => gate);
    gameLocks.set(gameId, queued);
    await predecessor;
    try {
      return await action();
    } finally {
      release();
      if (gameLocks.get(gameId) === queued) gameLocks.delete(gameId);
    }
  }

  function lobbyUsers(): LobbyUser[] {
    return [...connectedUsers.keys()].flatMap((userId) => {
      const socket = playerSocket(userId);
      if (!socket?.data.inLobby) return [];
      return [{
        id: userId,
        name: userNames.get(userId) ?? "Guest",
        state: busy(userId) ? "playing" as const : "available" as const
      }];
    });
  }

  function lobbyGames(): LobbyGame[] {
    return [...games.values()]
      .filter((game) => game.status === "playing" || game.status === "finished")
      .sort((left, right) => (gameTimes.get(right.id) ?? 0) - (gameTimes.get(left.id) ?? 0))
      .slice(0, 30)
      .map((game) => ({
        id: game.id,
        players: game.players,
        status: game.status,
        spectators: [...watchingGames.values()].filter((id) => id === game.id).length
      }));
  }

  function broadcastLobby(): void {
    const state = { users: lobbyUsers(), games: lobbyGames() };
    for (const userId of connectedUsers.keys()) {
      const socket = playerSocket(userId);
      if (socket?.data.inLobby) socket.emit("lobby:state", state);
    }
  }

  async function saveGame(game: StoredGame): Promise<void> {
    game.updatedAt = new Date();
    games.set(game.id, game);
    gameTimes.set(game.id, game.updatedAt.getTime());
    await storedGames.replaceOne({ id: game.id }, game, { upsert: true });
  }

  function sendGameState(game: StoredGame): void {
    for (const color of ["white", "black"] as const) {
      playerSocket(game.players[color].id)?.emit("game:state", publicGameState(game, color));
    }
    io.to(roomFor(game.id)).emit("game:spectator-state", publicSpectatorState(game));
  }

  function sendGameStarted(game: GameState): void {
    for (const color of ["white", "black"] as const) {
      playerSocket(game.players[color].id)?.emit("game:started", { gameId: game.id, color });
    }
  }

  function reportActionError(socket: ChessSocket, error: unknown): void {
    if (error instanceof RuleError) {
      if (socket.data.userId) socket.emit("game:error", { message: error.message });
      else socket.emit("lobby:error", { message: error.message });
      return;
    }
    console.error("Request failed:", error);
    const message = "The server could not complete that request. Please try again.";
    if (socket.data.userId) socket.emit("game:error", { message });
    else socket.emit("lobby:error", { message });
  }

  function runAction(socket: ChessSocket, action: () => Promise<void> | void): void {
    void Promise.resolve().then(action).catch((error: unknown) => reportActionError(socket, error));
  }

  async function createMatch(firstId: string, secondId: string): Promise<void> {
    const firstSocket = playerSocket(firstId);
    const secondSocket = playerSocket(secondId);
    if (!firstSocket || !secondSocket || busy(firstId) || busy(secondId)) {
      throw new RuleError("A player is no longer available");
    }
    const gameId = randomUUID();
    const game: StoredGame = {
      ...createGame(
      gameId,
      { id: firstId, name: userNames.get(firstId) ?? "White" },
      { id: secondId, name: userNames.get(secondId) ?? "Black" }
      ),
      updatedAt: new Date()
    };
    await saveGame(game);
    firstSocket.data.inLobby = false;
    secondSocket.data.inLobby = false;
    sendGameStarted(game);
    for (const color of ["white", "black"] as const) {
      playerSocket(game.players[color].id)?.emit("game:setup-status", {
        gameId,
        ready: { white: false, black: false }
      });
    }
    broadcastLobby();
  }

  io.on("connection", (rawSocket) => {
    const socket = rawSocket as ChessSocket;

    socket.on("guest:join", (data) => runAction(socket, async () => {
      if (!isRecord(data) || typeof data.name !== "string") throw new RuleError("Enter a guest name.");
      const name = data.name.trim();
      if (!/^[A-Za-z0-9 _.-]{2,24}$/.test(name)) {
        throw new RuleError("Names must be 2–24 characters using letters, numbers, spaces, dots, dashes, or underscores.");
      }

      let guest: GuestDocument | null = null;
      if (data.token !== undefined) {
        if (typeof data.token !== "string" || data.token.length < 20 || data.token.length > 200) {
          throw new RuleError("Saved guest session is invalid. Clear it and join again.");
        }
        guest = await guests.findOne({ tokenHash: hashToken(data.token) });
        if (!guest) throw new RuleError("Saved guest session expired. Clear it and join again.");
      }

      const existingName = [...connectedUsers.keys()].find((id) =>
        id !== guest?.id && userNames.get(id)?.toLocaleLowerCase() === name.toLocaleLowerCase()
      );
      if (existingName) throw new RuleError("That name is already in use by someone online.");

      let token = typeof data.token === "string" ? data.token : undefined;
      if (!guest) {
        token = randomBytes(32).toString("base64url");
        guest = {
          id: randomUUID(),
          tokenHash: hashToken(token),
          name,
          lastSeenAt: new Date()
        };
        await guests.insertOne(guest);
      } else {
        guest.name = name;
        guest.lastSeenAt = new Date();
        await guests.updateOne({ id: guest.id }, { $set: { name, lastSeenAt: guest.lastSeenAt } });
      }

      const priorSocketId = connectedUsers.get(guest.id);
      if (priorSocketId && priorSocketId !== socket.id) {
        connectedUsers.delete(guest.id);
        io.sockets.sockets.get(priorSocketId)?.disconnect(true);
      }
      connectedUsers.set(guest.id, socket.id);
      userNames.set(guest.id, name);
      socket.data.userId = guest.id;
      socket.data.inLobby = true;
      if (!token) throw new Error("Guest session token was not created.");
      socket.emit("guest:session", { id: guest.id, name, token });
      broadcastLobby();
    }));

    socket.on("lobby:join", () => runAction(socket, () => {
      requireUser(socket);
      socket.data.inLobby = true;
      broadcastLobby();
    }));

    socket.on("dashboard:join", () => runAction(socket, () => {
      requireUser(socket);
      if (socket.data.watchingGameId) {
        socket.leave(roomFor(socket.data.watchingGameId));
        watchingGames.delete(socket.id);
        socket.data.watchingGameId = undefined;
      }
      socket.data.inLobby = true;
      broadcastLobby();
    }));

    socket.on("invite:send", (data) => runAction(socket, () => {
      const from = requireUser(socket);
      if (!isRecord(data) || typeof data.targetId !== "string") throw new RuleError("Select a player to invite.");
      const target = playerSocket(data.targetId);
      if (from === data.targetId || !target?.data.inLobby) throw new RuleError("That player is not available.");
      if (busy(from) || busy(data.targetId)) throw new RuleError("A player is already in a game.");

      const id = randomUUID();
      const invitation = { id, from, to: data.targetId };
      invitations.set(id, invitation);
      target.emit("invite:received", {
        id,
        from: { id: from, name: userNames.get(from) ?? "Guest", state: "available" }
      });
      socket.emit("invite:sent", {
        id,
        to: { id: data.targetId, name: userNames.get(data.targetId) ?? "Guest", state: "available" }
      });
    }));

    socket.on("invite:respond", (data) => runAction(socket, async () => {
      const userId = requireUser(socket);
      if (!isRecord(data) || typeof data.invitationId !== "string" || typeof data.accept !== "boolean") {
        throw new RuleError("Invalid invitation response.");
      }
      const invitation = invitations.get(data.invitationId);
      if (!invitation || invitation.to !== userId) throw new RuleError("Invitation is no longer available.");
      invitations.delete(invitation.id);
      playerSocket(invitation.from)?.emit("invite:status", {
        id: invitation.id,
        status: data.accept ? "accepted" : "declined"
      });
      if (data.accept) await createMatch(invitation.from, invitation.to);
    }));

    socket.on("game:setup", (data) => runAction(socket, async () => {
      const userId = requireUser(socket);
      if (!isRecord(data) || !isRecord(data.placement)) throw new RuleError("Invalid setup.");
      const game = requireGame(data.gameId);
      await withGameLock(game.id, async () => {
        const color = userColor(game, userId);
        if (typeof data.victoryCondition !== "string") throw new RuleError("Select a victory condition.");
        submitSetup(game, color, data.placement as Placement, data.victoryCondition as VictoryCondition);
        await saveGame(game);
        const ready = {
          white: Boolean(game.setups.white),
          black: Boolean(game.setups.black)
        };
        for (const side of ["white", "black"] as const) {
          playerSocket(game.players[side].id)?.emit("game:setup-status", { gameId: game.id, ready });
        }
        sendGameState(game);
        broadcastLobby();
      });
    }));

    socket.on("game:move", (data) => runAction(socket, async () => {
      const userId = requireUser(socket);
      if (!isRecord(data) || typeof data.from !== "string" || typeof data.to !== "string") {
        throw new RuleError("Invalid move.");
      }
      const game = requireGame(data.gameId);
      await withGameLock(game.id, async () => {
        playMove(game, userColor(game, userId), { from: data.from, to: data.to });
        await saveGame(game);
        sendGameState(game);
        broadcastLobby();
      });
    }));

    socket.on("game:pass", (data) => runAction(socket, async () => {
      const userId = requireUser(socket);
      const game = requireGame(isRecord(data) ? data.gameId : undefined);
      await withGameLock(game.id, async () => {
        passTurn(game, userColor(game, userId));
        await saveGame(game);
        sendGameState(game);
        broadcastLobby();
      });
    }));

    socket.on("game:resign", (data) => runAction(socket, async () => {
      const userId = requireUser(socket);
      const game = requireGame(isRecord(data) ? data.gameId : undefined);
      await withGameLock(game.id, async () => {
        resign(game, userColor(game, userId));
        await saveGame(game);
        sendGameState(game);
        broadcastLobby();
      });
    }));

    socket.on("game:resume", (data) => runAction(socket, async () => {
      const userId = requireUser(socket);
      const game = requireGame(isRecord(data) ? data.gameId : undefined);
      await withGameLock(game.id, async () => {
        const color = userColor(game, userId);
        if (socket.data.watchingGameId) {
          socket.leave(roomFor(socket.data.watchingGameId));
          watchingGames.delete(socket.id);
          socket.data.watchingGameId = undefined;
        }
        socket.data.inLobby = false;
        socket.emit("game:started", { gameId: game.id, color });
        const ready = { white: Boolean(game.setups.white), black: Boolean(game.setups.black) };
        socket.emit("game:setup-status", { gameId: game.id, ready });
        sendGameState(game);
      });
    }));

    socket.on("game:spectate", (data) => runAction(socket, () => {
      const userId = requireUser(socket);
      const game = requireGame(isRecord(data) ? data.gameId : undefined);
      if (game.status === "setup") throw new RuleError("This game has not started yet.");
      if (userGame(userId)) throw new RuleError("Return to the lobby before spectating.");
      if (socket.data.watchingGameId) socket.leave(roomFor(socket.data.watchingGameId));
      socket.data.watchingGameId = game.id;
      watchingGames.set(socket.id, game.id);
      socket.join(roomFor(game.id));
      socket.emit("game:spectator-state", publicSpectatorState(game));
      broadcastLobby();
    }));

    socket.on("game:chat", (data) => runAction(socket, async () => {
      const userId = requireUser(socket);
      if (!isRecord(data) || typeof data.message !== "string") throw new RuleError("Invalid chat message.");
      const game = requireGame(data.gameId);
      userColor(game, userId);
      const message = data.message.replace(/[\u0000-\u001f\u007f]/g, "").trim();
      if (!message || message.length > 500) throw new RuleError("Chat messages must be 1–500 characters.");
      const sentAt = new Date();
      const entry: ChatDocument = {
        gameId: game.id,
        userId,
        name: userNames.get(userId) ?? "Guest",
        message,
        sentAt
      };
      await chats.insertOne(entry);
      for (const player of [game.players.white.id, game.players.black.id]) {
        playerSocket(player)?.emit("game:chat-message", {
          userId,
          name: entry.name,
          message,
          sentAt: sentAt.toISOString()
        });
      }
    }));

    socket.on("game:chat-history", (data) => runAction(socket, async () => {
      const userId = requireUser(socket);
      const game = requireGame(isRecord(data) ? data.gameId : undefined);
      userColor(game, userId);
      const messages = await chats.find({ gameId: game.id })
        .sort({ sentAt: -1 })
        .limit(100)
        .toArray();
      socket.emit("game:chat-history", {
        gameId: game.id,
        messages: messages.reverse().map((entry) => ({
          userId: entry.userId,
          name: entry.name,
          message: entry.message,
          sentAt: entry.sentAt.toISOString()
        }))
      });
    }));

    socket.on("game:replay", (data) => runAction(socket, () => {
      requireUser(socket);
      const game = requireGame(isRecord(data) ? data.gameId : undefined);
      if (game.status !== "finished") throw new RuleError("Replay is available after a game finishes.");
      socket.emit("game:replay-data", {
        gameId: game.id,
        players: game.players,
        boards: game.boardHistory,
        history: game.history,
        results: results(game)
      });
    }));

    socket.on("disconnect", () => {
      const userId = socket.data.userId;
      if (userId && connectedUsers.get(userId) === socket.id) {
        connectedUsers.delete(userId);
        userNames.delete(userId);
      }
      if (socket.data.watchingGameId) {
        watchingGames.delete(socket.id);
      }
      for (const [id, invitation] of invitations) {
        if (invitation.from === userId || invitation.to === userId) invitations.delete(id);
      }
      broadcastLobby();
    });
  });

  const port = Number(process.env.PORT ?? 3001);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT must be a valid TCP port.");
  httpServer.listen(port, () => console.log(`Clausewitzian Chess server listening on port ${port}`));

  const shutdown = () => {
    io.close(() => {
      void client.close();
    });
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

void start().catch((error: unknown) => {
  console.error("Failed to start Clausewitzian Chess server:", error);
  process.exitCode = 1;
});
