export type Color = "white" | "black";
export type VictoryCondition = "king-capture" | "three-check" | "most-material" | "most-pieces";
export type PieceType = "pawn" | "knight" | "bishop" | "rook" | "queen" | "king";
export type Piece = string;
export type Board = Piece[][];
export type Placement = Record<string, Piece>;

export interface Player {
  id: string;
  name: string;
}

export interface PieceCapability {
  viewRange: number;
  sightStrength: number;
  jammingValue: number;
  showThreatening: boolean;
  showThreatened: boolean;
  friction: boolean;
  value: number;
}

export type Capabilities = Record<string, PieceCapability>;

export interface Score {
  kingCaptured: boolean;
  checks: number;
  material: number;
  pieces: number;
}

export interface FrictionStatus {
  current: PieceType;
  next: PieceType;
}

export interface MoveRecord {
  from: string;
  to: string;
  resolvedTo: string;
  piece: Piece;
  captured?: Piece;
  promotion?: Piece;
  color: Color;
  round: number;
  notation: string;
}

export interface GameState {
  id: string;
  status: "setup" | "playing" | "finished";
  players: Record<Color, Player>;
  setups: Partial<Record<Color, Placement>>;
  victoryConditions: Partial<Record<Color, VictoryCondition>>;
  board: Board;
  toMove: Color;
  round: number;
  maxRounds: number;
  budget: number;
  maxPieces: number;
  capabilities: Capabilities;
  friction: Record<Color, FrictionStatus>;
  scores: Record<Color, Score>;
  history: MoveRecord[];
  boardHistory: Board[];
  enPassantTarget: string | null;
  enPassantPawn: string | null;
  doubleEligible: string[];
  endReason?: "turn-limit" | "mutual-king-capture" | "resignation";
  resignedBy?: Color;
}

export interface MoveInput {
  from: string;
  to: string;
}

export class RuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RuleError";
  }
}

const FILES = "abcdefgh";
const TYPES: PieceType[] = ["pawn", "knight", "bishop", "rook", "queen", "king"];
const LETTERS: Record<PieceType, string> = {
  pawn: "p",
  knight: "n",
  bishop: "b",
  rook: "r",
  queen: "q",
  king: "k"
};
const DEFAULT_VALUES: Record<PieceType, number> = {
  pawn: 1,
  knight: 3,
  bishop: 3,
  rook: 5,
  queen: 9,
  king: 2
};

export const VICTORY_CONDITIONS: VictoryCondition[] = [
  "king-capture",
  "three-check",
  "most-material",
  "most-pieces"
];

export function opposite(color: Color): Color {
  return color === "white" ? "black" : "white";
}

export function colorOf(piece: Piece): Color | null {
  if (!piece || piece === "-") return null;
  return piece === piece.toUpperCase() ? "white" : "black";
}

export function typeOf(piece: Piece): PieceType {
  const letter = piece.toLowerCase();
  const type = TYPES.find((candidate) => LETTERS[candidate] === letter);
  if (!type) throw new RuleError(`Unknown piece: ${piece}`);
  return type;
}

export function squareToCoords(square: string): [number, number] {
  if (!/^[a-h][1-8]$/.test(square)) throw new RuleError(`Invalid square: ${square}`);
  return [8 - Number(square[1]), FILES.indexOf(square[0])];
}

export function coordsToSquare(row: number, col: number): string {
  if (row < 0 || row > 7 || col < 0 || col > 7) throw new RuleError("Square is outside the board");
  return `${FILES[col]}${8 - row}`;
}

export function emptyBoard(): Board {
  return Array.from({ length: 8 }, () => Array<string>(8).fill("-"));
}

export function defaultCapabilities(): Capabilities {
  const result: Capabilities = {};
  for (const [type, value] of Object.entries(DEFAULT_VALUES) as [PieceType, number][]) {
    for (const letter of [LETTERS[type].toUpperCase(), LETTERS[type]]) {
      result[letter] = {
        viewRange: type === "pawn" ? 2 : 1,
        sightStrength: 1,
        jammingValue: 0,
        showThreatening: false,
        showThreatened: false,
        friction: true,
        value
      };
    }
  }
  return result;
}

export function standardPlacement(color: Color): Placement {
  const rows: [number, string][] = color === "white"
    ? [[6, "PPPPPPPP"], [7, "RNBQKBNR"]]
    : [[1, "pppppppp"], [0, "rnbqkbnr"]];
  const placement: Placement = {};
  for (const [row, line] of rows) {
    for (let col = 0; col < 8; col++) {
      placement[coordsToSquare(row, col)] = line[col];
    }
  }
  return placement;
}

export function validatePlacement(
  placement: Placement,
  color: Color,
  capabilities: Capabilities = defaultCapabilities(),
  budget = 42,
  maxPieces = 16
): string[] {
  const errors: string[] = [];
  const entries = Object.entries(placement);
  if (entries.length > maxPieces) errors.push(`Maximum ${maxPieces} pieces allowed`);
  let cost = 0;
  let kings = 0;

  for (const [square, piece] of entries) {
    let row: number;
    try {
      [row] = squareToCoords(square);
    } catch {
      errors.push(`Invalid square: ${square}`);
      continue;
    }
    if (!/^[pnbrqkPNBRQK]$/.test(piece)) {
      errors.push(`Invalid piece on ${square}`);
      continue;
    }
    if (colorOf(piece) !== color) errors.push(`Wrong-color piece on ${square}`);
    if (color === "white" && row < 6) errors.push("White pieces must start on ranks 1 or 2");
    if (color === "black" && row > 1) errors.push("Black pieces must start on ranks 7 or 8");
    if (typeOf(piece) === "king") kings++;
    cost += capabilities[piece]?.value ?? DEFAULT_VALUES[typeOf(piece)];
  }
  if (entries.length > 0 && kings !== 1) errors.push("A non-empty setup must contain exactly one King");
  if (cost > budget) errors.push(`Setup costs ${cost}; budget is ${budget}`);
  return errors;
}

function randomPiece(random: () => number): PieceType {
  return TYPES[Math.floor(random() * TYPES.length)];
}

function blankScore(): Score {
  return { kingCaptured: false, checks: 0, material: 0, pieces: 0 };
}

export function createGame(
  id: string,
  white: Player,
  black: Player,
  options: { maxRounds?: number; budget?: number; maxPieces?: number; random?: () => number } = {}
): GameState {
  const random = options.random ?? Math.random;
  return {
    id,
    status: "setup",
    players: { white, black },
    setups: {},
    victoryConditions: {},
    board: emptyBoard(),
    toMove: "white",
    round: 1,
    maxRounds: options.maxRounds ?? 20,
    budget: options.budget ?? 42,
    maxPieces: options.maxPieces ?? 16,
    capabilities: defaultCapabilities(),
    friction: {
      white: { current: randomPiece(random), next: randomPiece(random) },
      black: { current: randomPiece(random), next: randomPiece(random) }
    },
    scores: { white: blankScore(), black: blankScore() },
    history: [],
    boardHistory: [],
    enPassantTarget: null,
    enPassantPawn: null,
    doubleEligible: []
  };
}

function placementBoard(placement: Placement): Board {
  const board = emptyBoard();
  for (const [square, piece] of Object.entries(placement)) {
    const [row, col] = squareToCoords(square);
    board[row][col] = piece;
  }
  return board;
}

export function submitSetup(
  game: GameState,
  color: Color,
  placement: Placement,
  victoryCondition: VictoryCondition
): void {
  if (game.status !== "setup") throw new RuleError("Setup is not open");
  if (game.setups[color]) throw new RuleError("You have already submitted your setup");
  if (!VICTORY_CONDITIONS.includes(victoryCondition)) throw new RuleError("Invalid victory condition");

  const submitted = Object.keys(placement).length === 0 ? standardPlacement(color) : { ...placement };
  const errors = validatePlacement(submitted, color, game.capabilities, game.budget, game.maxPieces);
  if (errors.length > 0) throw new RuleError(errors.join("; "));

  game.setups[color] = submitted;
  game.victoryConditions[color] = victoryCondition;
  if (!game.setups.white || !game.setups.black) return;

  game.board = placementBoard(game.setups.white);
  const blackBoard = placementBoard(game.setups.black);
  game.board = game.board.map((row, rowIndex) =>
    row.map((piece, colIndex) => piece === "-" ? blackBoard[rowIndex][colIndex] : piece)
  );
  game.doubleEligible = Object.entries(game.setups.white)
    .filter(([square, piece]) => piece === "P" && square[1] === "2")
    .map(([square]) => square)
    .concat(Object.entries(game.setups.black)
      .filter(([square, piece]) => piece === "p" && square[1] === "7")
      .map(([square]) => square));
  game.status = "playing";
  game.boardHistory = [cloneBoard(game.board)];
}

export function cloneBoard(board: Board): Board {
  return board.map((row) => [...row]);
}

function lineIsClear(board: Board, from: [number, number], to: [number, number]): boolean {
  const dr = Math.sign(to[0] - from[0]);
  const dc = Math.sign(to[1] - from[1]);
  let row = from[0] + dr;
  let col = from[1] + dc;
  while (row !== to[0] || col !== to[1]) {
    if (board[row][col] !== "-") return false;
    row += dr;
    col += dc;
  }
  return true;
}

function isAttackShape(piece: Piece, from: [number, number], to: [number, number]): boolean {
  const dr = Math.abs(to[0] - from[0]);
  const dc = Math.abs(to[1] - from[1]);
  switch (typeOf(piece)) {
    case "pawn": {
      const direction = colorOf(piece) === "white" ? -1 : 1;
      return to[0] - from[0] === direction && dc === 1;
    }
    case "knight": return (dr === 2 && dc === 1) || (dr === 1 && dc === 2);
    case "king": return Math.max(dr, dc) === 1;
    case "bishop": return dr === dc && dr > 0;
    case "rook": return (dr === 0) !== (dc === 0);
    case "queen": return (dr === dc && dr > 0) || ((dr === 0) !== (dc === 0));
  }
}

function isKingInCheck(board: Board, color: Color): boolean {
  const king = color === "white" ? "K" : "k";
  let kingSquare: [number, number] | null = null;
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) if (board[row][col] === king) kingSquare = [row, col];
  }
  if (!kingSquare) return false;
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const piece = board[row][col];
      if (colorOf(piece) === opposite(color) && isAttackShape(piece, [row, col], kingSquare)) {
        if (typeOf(piece) === "knight" || typeOf(piece) === "pawn" || typeOf(piece) === "king"
          || lineIsClear(board, [row, col], kingSquare)) return true;
      }
    }
  }
  return false;
}

export function visibleBoard(game: GameState, viewer: Color): Board {
  const board = cloneBoard(game.board);
  const enemies: [number, number, Piece][] = [];
  const friendlies: [number, number, Piece][] = [];
  for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) {
    const piece = board[row][col];
    if (piece === "-") continue;
    (colorOf(piece) === viewer ? friendlies : enemies).push([row, col, piece]);
  }

  const ownMoves = new Set<string>();
  const enemyMoves = new Set<string>();
  for (const [row, col, piece] of friendlies) {
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
      if (isAttackShape(piece, [row, col], [r, c])
        && (typeOf(piece) === "pawn" || typeOf(piece) === "knight" || typeOf(piece) === "king" || lineIsClear(game.board, [row, col], [r, c]))) {
        ownMoves.add(coordsToSquare(r, c));
      }
    }
  }
  for (const [row, col, piece] of enemies) {
    for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
      if (isAttackShape(piece, [row, col], [r, c])
        && (typeOf(piece) === "pawn" || typeOf(piece) === "knight" || typeOf(piece) === "king" || lineIsClear(game.board, [row, col], [r, c]))) {
        enemyMoves.add(coordsToSquare(r, c));
      }
    }
  }

  for (const [row, col, enemy] of enemies) {
    const square = coordsToSquare(row, col);
    const enemyCaps = game.capabilities[enemy];
    let revealed = friendlies.some(([fr, fc, friendly]) => {
      const caps = game.capabilities[friendly];
      return Math.max(Math.abs(fr - row), Math.abs(fc - col)) <= caps.viewRange
        && caps.sightStrength >= enemyCaps.jammingValue;
    });

    if (!revealed && enemyMoves.has(square)) {
      revealed = friendlies.some(([fr, fc, friendly]) => {
        return isAttackShape(friendly, [fr, fc], [row, col])
          && (typeOf(friendly) === "pawn" || typeOf(friendly) === "knight" || typeOf(friendly) === "king" || lineIsClear(game.board, [fr, fc], [row, col]))
          && game.capabilities[friendly].showThreatened;
      });
    }

    if (!revealed && ownMoves.has(square)) {
      revealed = friendlies.some(([fr, fc, friendly]) => {
        return isAttackShape(enemy, [row, col], [fr, fc])
          && (typeOf(enemy) === "pawn" || typeOf(enemy) === "knight" || typeOf(enemy) === "king" || lineIsClear(game.board, [row, col], [fr, fc]))
          && game.capabilities[friendly].showThreatening;
      });
    }
    if (!revealed) board[row][col] = "-";
  }
  return board;
}

export function spectatorBoard(game: GameState): Board {
  if (game.status === "finished") return cloneBoard(game.board);
  const white = visibleBoard(game, "white");
  const black = visibleBoard(game, "black");
  return game.board.map((row, r) => row.map((piece, c) => {
    if (piece === "-") return "-";
    if (colorOf(piece) === "white") return piece;
    return white[r][c] !== "-" || black[r][c] !== "-" ? piece : "-";
  }));
}

function moveNotation(piece: Piece, from: string, to: string, captured?: Piece): string {
  return `${piece}${from}${captured ? "x" : "-"}${to}`;
}

function finish(game: GameState, reason: NonNullable<GameState["endReason"]>): void {
  game.status = "finished";
  game.endReason = reason;
}

function usesUnlimitedKingCapture(game: GameState): boolean {
  return game.victoryConditions.white === "king-capture"
    && game.victoryConditions.black === "king-capture";
}

function completeTurn(game: GameState): void {
  if (usesUnlimitedKingCapture(game)) {
    game.round++;
  } else if (game.round >= game.maxRounds) {
    finish(game, "turn-limit");
  } else {
    game.round++;
  }
}

export function playMove(
  game: GameState,
  color: Color,
  input: MoveInput,
  random: () => number = Math.random
): MoveRecord {
  if (game.status !== "playing") throw new RuleError("Game is not in progress");
  if (game.toMove !== color) throw new RuleError("It is not your turn");
  const from = squareToCoords(input.from);
  const requestedTo = squareToCoords(input.to);
  const piece = game.board[from[0]][from[1]];
  if (piece === "-" || colorOf(piece) !== color) throw new RuleError("Select one of your own pieces");
  if (typeOf(piece) === game.friction[color].current && game.capabilities[piece].friction) {
    throw new RuleError(`Friction prevents moving ${game.friction[color].current}s this turn`);
  }

  const targetPiece = game.board[requestedTo[0]][requestedTo[1]];
  const targetColor = colorOf(targetPiece);
  if (targetColor === color) throw new RuleError("A friendly piece occupies the destination");
  const pieceType = typeOf(piece);
  const dr = requestedTo[0] - from[0];
  const dc = requestedTo[1] - from[1];
  const absDr = Math.abs(dr);
  const absDc = Math.abs(dc);
  let doublePawn = false;
  let enPassantCapture: string | null = null;

  if (pieceType === "pawn") {
    const direction = color === "white" ? -1 : 1;
    if (dc === 0 && dr === direction && targetPiece === "-") {
      // Single-square advance.
    } else if (dc === 0 && dr === 2 * direction && game.doubleEligible.includes(input.from)
      && targetPiece === "-" && game.board[from[0] + direction][from[1]] === "-") {
      doublePawn = true;
    } else if (absDc === 1 && dr === direction) {
      if (targetColor === opposite(color)) {
        // Capture, including an unseen piece on the requested square.
      } else if (targetPiece === "-" && game.enPassantTarget === input.to && game.enPassantPawn) {
        enPassantCapture = game.enPassantPawn;
      } else {
        throw new RuleError("Pawns capture diagonally only");
      }
    } else {
      throw new RuleError("Illegal pawn move");
    }
  } else {
    if (!isAttackShape(piece, from, requestedTo)) throw new RuleError("Illegal move for that piece");
    if (pieceType !== "knight" && !lineIsClear(game.board, from, requestedTo)) {
      const stepRow = Math.sign(dr);
      const stepCol = Math.sign(dc);
      let row = from[0] + stepRow;
      let col = from[1] + stepCol;
      let blocker: [number, number, Piece] | null = null;
      while (row !== requestedTo[0] || col !== requestedTo[1]) {
        if (game.board[row][col] !== "-") {
          blocker = [row, col, game.board[row][col]];
          break;
        }
        row += stepRow;
        col += stepCol;
      }
      if (!blocker) throw new RuleError("Blocked move");
      if (colorOf(blocker[2]) !== opposite(color) || visibleBoard(game, color)[blocker[0]][blocker[1]] !== "-") {
        throw new RuleError("Blocked move");
      }
      const bounce = [blocker[0] - stepRow, blocker[1] - stepCol] as [number, number];
      if (bounce[0] === from[0] && bounce[1] === from[1]) throw new RuleError("Hidden piece blocks the move");
      input = { ...input, to: coordsToSquare(bounce[0], bounce[1]) };
    }
  }

  const destination = squareToCoords(input.to);
  const captured = enPassantCapture
    ? game.board[squareToCoords(enPassantCapture)[0]][squareToCoords(enPassantCapture)[1]]
    : game.board[destination[0]][destination[1]];
  if (colorOf(captured) === color) throw new RuleError("Cannot capture your own piece");
  game.board[from[0]][from[1]] = "-";
  if (enPassantCapture) {
    const [captureRow, captureCol] = squareToCoords(enPassantCapture);
    game.board[captureRow][captureCol] = "-";
  }
  const promotion = pieceType === "pawn" && (destination[0] === 0 || destination[0] === 7)
    ? (color === "white" ? "Q" : "q") : undefined;
  game.board[destination[0]][destination[1]] = promotion ?? piece;
  game.doubleEligible = game.doubleEligible.filter((square) => square !== input.from);
  game.enPassantTarget = doublePawn ? coordsToSquare(from[0] + (color === "white" ? -1 : 1), from[1]) : null;
  game.enPassantPawn = doublePawn ? input.to : null;

  const score = game.scores[color];
  if (captured !== "-") {
    const capturedType = typeOf(captured);
    score.pieces++;
    score.material += game.capabilities[captured].value;
    if (capturedType === "king") score.kingCaptured = true;
  }
  if (isKingInCheck(game.board, opposite(color))) score.checks++;

  const move: MoveRecord = {
    from: input.from,
    to: input.to,
    resolvedTo: input.to,
    piece,
    captured: captured === "-" ? undefined : captured,
    promotion,
    color,
    round: game.round,
    notation: moveNotation(piece, input.from, input.to, captured === "-" ? undefined : captured)
  };
  game.history.push(move);
  game.boardHistory.push(cloneBoard(game.board));
  game.toMove = opposite(color);
  game.friction[color] = { current: game.friction[color].next, next: randomPiece(random) };

  const mutualKingCapture = usesUnlimitedKingCapture(game);
  if (mutualKingCapture && score.kingCaptured) {
    finish(game, "mutual-king-capture");
  } else if (color === "black") {
    completeTurn(game);
  }
  return move;
}

export function passTurn(game: GameState, color: Color, random: () => number = Math.random): void {
  if (game.status !== "playing") throw new RuleError("Game is not in progress");
  if (game.toMove !== color) throw new RuleError("It is not your turn");
  game.history.push({
    from: "",
    to: "",
    resolvedTo: "",
    piece: "",
    color,
    round: game.round,
    notation: "Pass"
  });
  game.boardHistory.push(cloneBoard(game.board));
  game.toMove = opposite(color);
  game.friction[color] = { current: game.friction[color].next, next: randomPiece(random) };
  if (color === "black") {
    completeTurn(game);
  }
}

export function resign(game: GameState, color: Color): void {
  if (game.status !== "playing") throw new RuleError("Game is not in progress");
  game.resignedBy = color;
  game.history.push({
    from: "",
    to: "",
    resolvedTo: "",
    piece: "",
    color,
    round: game.round,
    notation: "Resign"
  });
  game.boardHistory.push(cloneBoard(game.board));
  finish(game, "resignation");
}

export function results(game: GameState): Record<Color, boolean> {
  const wins = {} as Record<Color, boolean>;
  if (game.resignedBy) {
    wins.white = game.resignedBy === "black";
    wins.black = game.resignedBy === "white";
    return wins;
  }
  for (const color of ["white", "black"] as const) {
    const condition = game.victoryConditions[color];
    const score = game.scores[color];
    const opponent = game.scores[opposite(color)];
    switch (condition) {
      case "king-capture": wins[color] = score.kingCaptured; break;
      case "three-check": wins[color] = score.checks >= 3; break;
      case "most-material": wins[color] = score.material > opponent.material; break;
      case "most-pieces": wins[color] = score.pieces > opponent.pieces; break;
      default: wins[color] = false;
    }
  }
  return wins;
}

export function publicGameState(game: GameState, color: Color) {
  return {
    id: game.id,
    status: game.status,
    players: game.players,
    board: visibleBoard(game, color),
    toMove: game.toMove,
    round: game.round,
    maxRounds: game.maxRounds,
    victoryCondition: game.victoryConditions[color],
    ownSetup: game.setups[color],
    friction: game.friction[color],
    ownScore: game.scores[color],
    history: game.history.filter((move) => move.color === color),
    endReason: game.endReason,
    result: game.status === "finished" ? results(game)[color] : undefined
  };
}

export function publicSpectatorState(game: GameState) {
  return {
    id: game.id,
    status: game.status,
    players: game.players,
    board: spectatorBoard(game),
    toMove: game.toMove,
    round: game.round,
    maxRounds: game.maxRounds,
    history: game.history,
    endReason: game.endReason,
    results: game.status === "finished" ? results(game) : undefined
  };
}
