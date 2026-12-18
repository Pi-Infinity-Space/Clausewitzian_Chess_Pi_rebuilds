import assert from "node:assert/strict";
import test from "node:test";
import {
  createGame,
  playMove,
  passTurn,
  publicGameState,
  resign,
  results,
  standardPlacement,
  submitSetup,
  validatePlacement,
  visibleBoard,
  coordsToSquare,
  squareToCoords,
  type GameState,
  type Placement
} from "./index.ts";

const deterministic = () => 0.99;

function readyGame(
  whiteSetup: Placement,
  blackSetup: Placement,
  conditions: ["king-capture" | "three-check" | "most-material" | "most-pieces",
    "king-capture" | "three-check" | "most-material" | "most-pieces"] = ["most-pieces", "most-pieces"]
): GameState {
  const game = createGame("test", { id: "w", name: "White" }, { id: "b", name: "Black" }, { random: deterministic });
  submitSetup(game, "white", whiteSetup, conditions[0]);
  submitSetup(game, "black", blackSetup, conditions[1]);
  return game;
}

test("validates force budget, home ranks, and exactly one king", () => {
  assert.deepEqual(validatePlacement({ e1: "K", a2: "P" }, "white"), []);
  assert.ok(validatePlacement({ e1: "K", a2: "Q", b2: "Q", c2: "Q", d2: "Q", e2: "Q" }, "white")
    .some((error) => error.includes("budget")));
  assert.ok(validatePlacement({ e1: "K", e3: "P" }, "white").some((error) => error.includes("ranks")));
  assert.ok(validatePlacement({ e1: "K", d1: "K" }, "white").some((error) => error.includes("exactly one")));
});

test("two empty setups fall back to the standard chess position", () => {
  const game = readyGame({}, {});
  assert.equal(game.status, "playing");
  assert.equal(Object.values(game.board.flat()).filter((piece) => piece !== "-").length, 32);
  assert.equal(Object.keys(game.setups.white ?? {}).length, 16);
  assert.equal(game.board[7][4], "K");
  assert.equal(game.board[0][4], "k");
});

test("supports pass and ends after the configured number of full turns", () => {
  const game = readyGame({ e1: "K" }, { e8: "k" });
  game.maxRounds = 1;
  passTurn(game, "white", deterministic);
  assert.equal(game.toMove, "black");
  passTurn(game, "black", deterministic);
  assert.equal(game.status, "finished");
  assert.equal(game.endReason, "turn-limit");
});

test("dual King Capture ignores the turn cap and ends on a King capture", () => {
  const game = readyGame(
    { a1: "R", e1: "K" },
    { a8: "k" },
    ["king-capture", "king-capture"]
  );
  game.maxRounds = 1;
  passTurn(game, "white", deterministic);
  passTurn(game, "black", deterministic);
  assert.equal(game.status, "playing");
  assert.equal(game.round, 2);

  game.friction.white.current = "pawn";
  playMove(game, "white", { from: "a1", to: "a8" }, deterministic);
  assert.equal(game.status, "finished");
  assert.equal(game.endReason, "mutual-king-capture");
});

test("permits moving into check because check is informational, not a legality rule", () => {
  const game = readyGame(
    { e1: "K" },
    { h8: "k", e8: "r" }
  );
  game.friction.white.current = "pawn";
  const move = playMove(game, "white", { from: "e1", to: "e2" }, deterministic);
  assert.equal(move.to, "e2");
  assert.equal(game.scores.black.checks, 0);
});

test("captures a hidden enemy on the selected destination", () => {
  const game = readyGame(
    { a1: "R", h1: "K" },
    { a7: "p", h8: "k" }
  );
  game.board[1][0] = "-";
  game.board[4][0] = "p";
  game.friction.white.current = "pawn";
  for (const piece of ["R", "K"]) game.capabilities[piece].viewRange = 0;
  assert.equal(visibleBoard(game, "white")[4][0], "-");
  const move = playMove(game, "white", { from: "a1", to: "a4" }, deterministic);
  assert.equal(move.captured, "p");
  assert.equal(game.scores.white.pieces, 1);
});

test("stops a sliding move before a hidden blocker", () => {
  const game = readyGame(
    { a1: "R", h1: "K" },
    { a7: "b", h8: "k" }
  );
  game.board[1][0] = "-";
  game.board[5][0] = "b";
  game.friction.white.current = "pawn";
  for (const piece of ["R", "K"]) game.capabilities[piece].viewRange = 0;
  const move = playMove(game, "white", { from: "a1", to: "a5" }, deterministic);
  assert.equal(move.to, "a2");
  assert.equal(game.board[6][0], "R");
  assert.equal(game.board[5][0], "b");
});

test("keeps victory conditions private in each player's game view", () => {
  const game = readyGame(
    { e1: "K" },
    { e8: "k" },
    ["king-capture", "three-check"]
  );
  game.friction.white.current = "pawn";
  game.friction.black.current = "pawn";
  playMove(game, "white", { from: "e1", to: "e2" }, deterministic);
  playMove(game, "black", { from: "e8", to: "e7" }, deterministic);
  const whiteView = publicGameState(game, "white") as Record<string, unknown>;
  const blackView = publicGameState(game, "black") as Record<string, unknown>;
  assert.equal(whiteView.victoryCondition, "king-capture");
  assert.equal("opponentVictoryCondition" in whiteView, false);
  assert.equal(blackView.victoryCondition, "three-check");
  assert.equal("opponentVictoryCondition" in blackView, false);
  assert.equal("opponentScore" in whiteView, false);
  assert.equal((whiteView.history as Array<{ color: string }>).length, 1);
  assert.equal((whiteView.history as Array<{ color: string }>)[0].color, "white");
});

test("resignation awards the result to the other player", () => {
  const game = readyGame({ e1: "K" }, { e8: "k" });
  resign(game, "white");
  assert.equal(game.endReason, "resignation");
  assert.deepEqual(results(game), { white: false, black: true });
});

test("standard force fits within the default budget", () => {
  const setup = standardPlacement("white");
  assert.equal(validatePlacement(setup, "white").length, 0);
});

test("vision includes an enemy piece when sight strength ties its jamming value", () => {
  const game = readyGame({ e1: "K" }, { a8: "k", e7: "q" });
  game.capabilities.K.viewRange = 7;
  game.capabilities.K.sightStrength = 0;
  game.capabilities.q.jammingValue = 0;
  assert.equal(visibleBoard(game, "white")[1][4], "q");
});

test("converts board coordinates consistently", () => {
  assert.deepEqual(squareToCoords("a8"), [0, 0]);
  assert.deepEqual(squareToCoords("h1"), [7, 7]);
  assert.equal(coordsToSquare(3, 5), "f5");
});
