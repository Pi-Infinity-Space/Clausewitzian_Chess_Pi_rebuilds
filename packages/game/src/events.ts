import type {
  Color,
  GameState,
  Placement,
  VictoryCondition
} from "./index.ts";

export interface GuestSession {
  id: string;
  name: string;
  token: string;
}

export interface LobbyUser {
  id: string;
  name: string;
  state: "available" | "playing";
}

export interface LobbyGame {
  id: string;
  players: Record<Color, { id: string; name: string }>;
  status: GameState["status"];
  spectators: number;
}

export interface ClientToServerEvents {
  "guest:join": (data: { name: string; token?: string }) => void;
  "lobby:join": () => void;
  "invite:send": (data: { targetId: string }) => void;
  "invite:respond": (data: { invitationId: string; accept: boolean }) => void;
  "game:setup": (data: { gameId: string; placement: Placement; victoryCondition: VictoryCondition }) => void;
  "game:move": (data: { gameId: string; from: string; to: string }) => void;
  "game:pass": (data: { gameId: string }) => void;
  "game:resign": (data: { gameId: string }) => void;
  "game:resume": (data: { gameId: string }) => void;
  "game:spectate": (data: { gameId: string }) => void;
  "game:chat": (data: { gameId: string; message: string }) => void;
  "game:chat-history": (data: { gameId: string }) => void;
  "game:replay": (data: { gameId: string }) => void;
  "dashboard:join": () => void;
}

export interface ServerToClientEvents {
  "guest:session": (data: GuestSession) => void;
  "lobby:state": (data: { users: LobbyUser[]; games: LobbyGame[] }) => void;
  "invite:received": (data: { id: string; from: LobbyUser }) => void;
  "invite:sent": (data: { id: string; to: LobbyUser }) => void;
  "invite:status": (data: { id: string; status: "accepted" | "declined" }) => void;
  "game:started": (data: { gameId: string; color: Color }) => void;
  "game:setup-status": (data: { gameId: string; ready: Record<Color, boolean> }) => void;
  "game:state": (data: ReturnType<typeof import("./index.ts").publicGameState>) => void;
  "game:spectator-state": (data: ReturnType<typeof import("./index.ts").publicSpectatorState>) => void;
  "game:chat-message": (data: { userId: string; name: string; message: string; sentAt: string }) => void;
  "game:chat-history": (data: {
    gameId: string;
    messages: Array<{ userId: string; name: string; message: string; sentAt: string }>;
  }) => void;
  "game:replay-data": (data: {
    gameId: string;
    players: GameState["players"];
    boards: GameState["boardHistory"];
    history: GameState["history"];
    results?: Record<Color, boolean>;
  }) => void;
  "game:error": (data: { message: string }) => void;
  "lobby:error": (data: { message: string }) => void;
}
