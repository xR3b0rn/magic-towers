/*
 * Magic Towers — pure game-rules engine.
 * No DOM access here: board topology, deck/card helpers, legal-move
 * generation and a memoized DFS solver, shared by the live game (app.js)
 * and the post-game analysis view.
 */
window.Engine = (function () {
  "use strict";

  const SUITS = ["hearts", "diamonds", "clubs", "spades"];
  const RANK_LABEL = { 1: "A", 11: "J", 12: "Q", 13: "K" };

  // Base row: 10 cards. a0-a2 (left tower), s1 (shared left/middle seam),
  // d0-d1 (middle tower), s2 (shared middle/right seam), c0-c2 (right tower).
  const BASE_IDS = ["a0", "a1", "a2", "s1", "d0", "d1", "s2", "c0", "c1", "c2"];

  const TOPOLOGY = [
    ...BASE_IDS.map((id) => ({ id, level: 0, coveredBy: [] })),

    { id: "m0", level: 1, coveredBy: ["a0", "a1"] },
    { id: "m1", level: 1, coveredBy: ["a1", "a2"] },
    { id: "m2", level: 1, coveredBy: ["a2", "s1"] },
    { id: "mm0", level: 1, coveredBy: ["s1", "d0"] },
    { id: "mm1", level: 1, coveredBy: ["d0", "d1"] },
    { id: "mm2", level: 1, coveredBy: ["d1", "s2"] },
    { id: "n0", level: 1, coveredBy: ["s2", "c0"] },
    { id: "n1", level: 1, coveredBy: ["c0", "c1"] },
    { id: "n2", level: 1, coveredBy: ["c1", "c2"] },

    { id: "l0", level: 2, coveredBy: ["m0", "m1"] },
    { id: "l1", level: 2, coveredBy: ["m1", "m2"] },
    { id: "lm0", level: 2, coveredBy: ["mm0", "mm1"] },
    { id: "lm1", level: 2, coveredBy: ["mm1", "mm2"] },
    { id: "r0", level: 2, coveredBy: ["n0", "n1"] },
    { id: "r1", level: 2, coveredBy: ["n1", "n2"] },

    { id: "t_l", level: 3, coveredBy: ["l0", "l1"] },
    { id: "t_m", level: 3, coveredBy: ["lm0", "lm1"] },
    { id: "t_r", level: 3, coveredBy: ["r0", "r1"] },
  ];

  const SLOT_INDEX = {};
  TOPOLOGY.forEach((s, i) => { SLOT_INDEX[s.id] = i; });

  const DEP_MASK = TOPOLOGY.map((slot) => {
    let mask = 0;
    for (const depId of slot.coveredBy) mask |= (1 << SLOT_INDEX[depId]);
    return mask;
  });

  const FULL_MASK = (TOPOLOGY.length >= 31) ? -1 : ((1 << TOPOLOGY.length) - 1);

  const LEFT_TOWER = ["a0", "a1", "a2", "m0", "m1", "m2", "l0", "l1", "t_l"].map((id) => SLOT_INDEX[id]);
  const MIDDLE_TOWER = ["d0", "d1", "mm0", "mm1", "mm2", "lm0", "lm1", "t_m"].map((id) => SLOT_INDEX[id]);
  const RIGHT_TOWER = ["c0", "c1", "c2", "n0", "n1", "n2", "r0", "r1", "t_r"].map((id) => SLOT_INDEX[id]);

  // Column position of every slot, in base-row units, derived bottom-up.
  const COLUMN = (() => {
    const col = {};
    BASE_IDS.forEach((id, i) => { col[id] = i; });
    for (const slot of TOPOLOGY) {
      if (slot.coveredBy.length === 2) {
        col[slot.id] = (col[slot.coveredBy[0]] + col[slot.coveredBy[1]]) / 2;
      }
    }
    return col;
  })();
  const NUM_COLS = BASE_IDS.length;
  const MAX_LEVEL = Math.max(...TOPOLOGY.map((s) => s.level));

  function positionFor(id) {
    const slot = TOPOLOGY[SLOT_INDEX[id]];
    const x = ((COLUMN[id] + 0.5) / NUM_COLS) * 100;
    const y = 82 - slot.level * 19;
    return { x, y, level: slot.level };
  }

  function freshDeck() {
    const deck = [];
    for (const suit of SUITS) {
      for (let rank = 1; rank <= 13; rank++) deck.push({ rank, suit });
    }
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    return deck;
  }

  function rankLabel(rank) { return RANK_LABEL[rank] || String(rank); }

  function assetName(card) {
    const rankPart = RANK_LABEL[card.rank] ||
      (card.rank < 10 ? "0" + card.rank : String(card.rank));
    return `cards/card_${card.suit}_${rankPart}.png`;
  }

  function isNeighbor(a, b) {
    const diff = Math.abs(a.rank - b.rank);
    return diff === 1 || diff === 12;
  }

  // Every COMBO_INTERVAL-th card in an unbroken play streak auto-reveals a
  // free bonus card from the stock, shown alongside (not replacing) the
  // current active card. Up to MAX_BONUS_CARDS bonus cards accumulate this
  // way (oldest dropped once the cap is exceeded) and any of them, plus the
  // active card, may be matched against. A normal play only ever replaces
  // the active card — bonus cards stay put. A manual draw from the stock
  // resets both the combo streak and the bonus cards, leaving just the
  // newly drawn card. These constants and helpers are shared between the
  // live game (app.js) and the solver below so both simulate identical
  // rules.
  const COMBO_INTERVAL = 3;
  const MAX_BONUS_CARDS = 2;

  function pushBonus(bonus, card) {
    const next = bonus.concat([card]);
    if (next.length > MAX_BONUS_CARDS) next.shift();
    return next;
  }

  function matchesActive(card, state) {
    if (isNeighbor(card, state.active)) return true;
    for (let i = 0; i < state.bonus.length; i++) {
      if (isNeighbor(card, state.bonus[i])) return true;
    }
    return false;
  }

  // Which waste-fan slot a play would actually land in: -1 for the active
  // card, or a bonus-array index. A played card replaces only that one
  // slot — the rest of the fan (including the active card, if a bonus
  // card was the one matched) stays untouched. Checked in the same order
  // as matchesActive (active first, then bonus in order) so a card that
  // happens to match more than one slot resolves the same way.
  function matchedSlot(card, state) {
    if (isNeighbor(card, state.active)) return -1;
    for (let i = 0; i < state.bonus.length; i++) {
      if (isNeighbor(card, state.bonus[i])) return i;
    }
    return -1;
  }

  function isExposed(state, idx) {
    if (state.cleared & (1 << idx)) return false;
    return (state.cleared & DEP_MASK[idx]) === DEP_MASK[idx];
  }

  // boardCards: array of 28 card objects, parallel to TOPOLOGY (slot i -> card).
  // stockSeq: array of remaining stock cards, in draw order (index 0 drawn first).
  // state: { cleared, stockPtr, active, bonus, streak }
  function legalMoves(state, boardCards, stockSeq) {
    const moves = [];
    for (let i = 0; i < TOPOLOGY.length; i++) {
      if (isExposed(state, i) && matchesActive(boardCards[i], state)) {
        moves.push({ type: "play", idx: i });
      }
    }
    if (state.stockPtr < stockSeq.length) moves.push({ type: "draw" });
    return moves;
  }

  function applyMove(state, move, boardCards, stockSeq) {
    if (move.type === "play") {
      const card = boardCards[move.idx];
      const slot = matchedSlot(card, state);
      let active = state.active;
      let bonus = state.bonus;
      if (slot === -1) {
        active = card;
      } else {
        bonus = bonus.slice();
        bonus[slot] = card;
      }
      const streak = state.streak + 1;
      let stockPtr = state.stockPtr;
      if (streak % COMBO_INTERVAL === 0 && stockPtr < stockSeq.length && bonus.length < MAX_BONUS_CARDS) {
        bonus = pushBonus(bonus, stockSeq[stockPtr]);
        stockPtr += 1;
      }
      return {
        cleared: state.cleared | (1 << move.idx),
        stockPtr,
        active,
        bonus,
        streak,
      };
    }
    return {
      cleared: state.cleared,
      stockPtr: state.stockPtr + 1,
      active: stockSeq[state.stockPtr],
      bonus: [],
      streak: 0,
    };
  }

  function isWin(state) { return state.cleared === FULL_MASK; }

  // Memoized DFS: is this state winnable, and if so, the move that wins in
  // the fewest remaining moves (movesToWin), plus that minimum itself?
  // Monotonic state (cleared only grows, stockPtr only grows) makes this a DAG,
  // so memoization is sound. Bails out past `budget` explored nodes with
  // solvable: 'unknown' rather than running unbounded. Pass `sharedMemo` to
  // reuse cached results across multiple solveFrom calls on the same deal
  // (e.g. solving every step of a game's history). Finding the minimum
  // (rather than just any winning move) means every branch has to be
  // explored instead of stopping at the first win found — this is what lets
  // the analysis tell "still winnable, but you took the slow way" apart
  // from "still winnable, optimally".
  function solveFrom(state, boardCards, stockSeq, budget, sharedMemo) {
    budget = budget || 150000;
    const memo = sharedMemo || new Map();
    let nodes = 0;

    function rec(s) {
      if (isWin(s)) return { solvable: true, move: null, movesToWin: 0 };
      const key = s.cleared + "_" + s.stockPtr + "_" + s.streak + "_" + s.active.rank + "_" + s.bonus.map((c) => c.rank).join(",");
      const cached = memo.get(key);
      if (cached) return cached;
      if (nodes++ > budget) return { solvable: "unknown", move: null };

      const moves = legalMoves(s, boardCards, stockSeq);
      if (moves.length === 0) {
        const res = { solvable: false, move: null };
        memo.set(key, res);
        return res;
      }
      let bestMove = null;
      let bestMovesToWin = Infinity;
      let sawUnknown = false;
      for (const mv of moves) {
        const next = applyMove(s, mv, boardCards, stockSeq);
        const res = rec(next);
        if (res.solvable === true && res.movesToWin + 1 < bestMovesToWin) {
          bestMovesToWin = res.movesToWin + 1;
          bestMove = mv;
        } else if (res.solvable === "unknown") {
          sawUnknown = true;
        }
      }
      const out = bestMove
        ? { solvable: true, move: bestMove, movesToWin: bestMovesToWin }
        : { solvable: sawUnknown ? "unknown" : false, move: null };
      memo.set(key, out);
      return out;
    }

    const result = rec(state);
    return { ...result, nodesExplored: nodes };
  }

  return {
    SUITS, RANK_LABEL, TOPOLOGY, SLOT_INDEX, DEP_MASK, FULL_MASK,
    LEFT_TOWER, MIDDLE_TOWER, RIGHT_TOWER, COLUMN, NUM_COLS, MAX_LEVEL,
    COMBO_INTERVAL, MAX_BONUS_CARDS, pushBonus, matchesActive,
    positionFor, freshDeck, rankLabel, assetName, isNeighbor,
    isExposed, legalMoves, applyMove, isWin, solveFrom,
  };
})();
