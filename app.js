/*
 * Magic Towers — pyramid solitaire.
 * Original implementation of the classic "two towers over a shared base"
 * solitaire rule set (as seen on bar-table multigame machines).
 */
(function () {
  "use strict";

  const SUITS = ["hearts", "diamonds", "clubs", "spades"];
  const RANK_LABEL = { 1: "A", 11: "J", 12: "Q", 13: "K" };

  const TOPOLOGY = [
    { id: "b0", level: 0, coveredBy: [] },
    { id: "b1", level: 0, coveredBy: [] },
    { id: "b2", level: 0, coveredBy: [] },
    { id: "b3", level: 0, coveredBy: [] },
    { id: "b4", level: 0, coveredBy: [] },
    { id: "b5", level: 0, coveredBy: [] },
    { id: "b6", level: 0, coveredBy: [] },
    { id: "m0", level: 1, coveredBy: ["b0", "b1"] },
    { id: "m1", level: 1, coveredBy: ["b1", "b2"] },
    { id: "m2", level: 1, coveredBy: ["b2", "b3"] },
    { id: "m3", level: 1, coveredBy: ["b3", "b4"] },
    { id: "m4", level: 1, coveredBy: ["b4", "b5"] },
    { id: "m5", level: 1, coveredBy: ["b5", "b6"] },
    { id: "l0", level: 2, coveredBy: ["m0", "m1"] },
    { id: "l1", level: 2, coveredBy: ["m1", "m2"] },
    { id: "r0", level: 2, coveredBy: ["m3", "m4"] },
    { id: "r1", level: 2, coveredBy: ["m4", "m5"] },
    { id: "t_l", level: 3, coveredBy: ["l0", "l1"] },
    { id: "t_r", level: 3, coveredBy: ["r0", "r1"] },
  ];

  const LEFT_TOWER = new Set(["b0", "b1", "b2", "m0", "m1", "m2", "l0", "l1", "t_l"]);
  const RIGHT_TOWER = new Set(["b4", "b5", "b6", "m3", "m4", "m5", "r0", "r1", "t_r"]);

  const COLS = 7;
  function positionFor(id) {
    const col = (c) => (c + 0.5) / COLS * 100;
    const mid = (a, b) => ((a + 1) / COLS) * 100 + (b === undefined ? 0 : 0);
    switch (id) {
      case "b0": return { x: col(0), y: 80 };
      case "b1": return { x: col(1), y: 80 };
      case "b2": return { x: col(2), y: 80 };
      case "b3": return { x: col(3), y: 80 };
      case "b4": return { x: col(4), y: 80 };
      case "b5": return { x: col(5), y: 80 };
      case "b6": return { x: col(6), y: 80 };
      case "m0": return { x: (1 / COLS) * 100, y: 60 };
      case "m1": return { x: (2 / COLS) * 100, y: 60 };
      case "m2": return { x: (3 / COLS) * 100, y: 60 };
      case "m3": return { x: (4 / COLS) * 100, y: 60 };
      case "m4": return { x: (5 / COLS) * 100, y: 60 };
      case "m5": return { x: (6 / COLS) * 100, y: 60 };
      case "l0": return { x: (1.5 / COLS) * 100, y: 40 };
      case "l1": return { x: (2.5 / COLS) * 100, y: 40 };
      case "r0": return { x: (4.5 / COLS) * 100, y: 40 };
      case "r1": return { x: (5.5 / COLS) * 100, y: 40 };
      case "t_l": return { x: (2 / COLS) * 100, y: 20 };
      case "t_r": return { x: (5 / COLS) * 100, y: 20 };
      default: return { x: 50, y: 50 };
    }
  }

  const TIME_LIMIT = 90;
  const WRONG_MOVE_PENALTY = 25;
  const CARD_SCORE = 10;
  const PEAK_BONUS = 15;
  const TOWER_BONUS = 100;
  const BOARD_BONUS = 200;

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

  class Game {
    constructor(el) {
      this.root = el;
      this.boardEl = el.querySelector("#board");
      this.scoreEl = el.querySelector("#score");
      this.timeEl = el.querySelector("#time");
      this.streakEl = el.querySelector("#streak");
      this.stockImgEl = el.querySelector("#stock-img");
      this.stockCountEl = el.querySelector("#stock-count");
      this.wasteImgEl = el.querySelector("#waste-img");
      this.overlayEl = el.querySelector("#overlay");
      this.overlayTitleEl = el.querySelector("#overlay-title");
      this.overlayScoreEl = el.querySelector("#overlay-score");

      el.querySelector("#stock-pile").addEventListener("click", () => this.drawFromStock());
      el.querySelector("#restart-btn").addEventListener("click", () => this.start());
      el.querySelector("#overlay-restart").addEventListener("click", () => this.start());

      this.start();
    }

    start() {
      clearInterval(this.timerHandle);
      const deck = freshDeck();
      this.board = TOPOLOGY.map((slot) => ({
        ...slot,
        card: deck.pop(),
        cleared: false,
      }));
      this.stock = deck;
      this.waste = this.stock.pop();
      this.score = 0;
      this.streak = 0;
      this.secondsLeft = TIME_LIMIT;
      this.status = "playing";
      this.leftDone = false;
      this.rightDone = false;

      this.overlayEl.classList.add("hidden");
      this.renderBoard();
      this.renderPiles();
      this.renderStats();

      this.timerHandle = setInterval(() => this.tick(), 1000);
    }

    tick() {
      if (this.status !== "playing") return;
      this.secondsLeft -= 1;
      if (this.secondsLeft <= 0) {
        this.secondsLeft = 0;
        this.renderStats();
        this.endGame(false);
        return;
      }
      this.renderStats();
    }

    isExposed(slot) {
      if (slot.cleared) return false;
      return slot.coveredBy.every((id) => this.board.find((s) => s.id === id).cleared);
    }

    renderBoard() {
      this.boardEl.innerHTML = "";
      for (const slot of this.board) {
        const pos = positionFor(slot.id);
        const div = document.createElement("div");
        div.className = "card";
        div.style.left = pos.x + "%";
        div.style.top = pos.y + "%";
        div.dataset.id = slot.id;
        const img = document.createElement("img");
        img.src = slot.cleared ? "" : assetName(slot.card);
        img.alt = slot.cleared ? "" : rankLabel(slot.card.rank) + " of " + slot.card.suit;
        div.appendChild(img);
        div.addEventListener("click", () => this.play(slot.id));
        this.boardEl.appendChild(div);
      }
      this.refreshBoardState();
    }

    refreshBoardState() {
      for (const slot of this.board) {
        const div = this.boardEl.querySelector(`[data-id="${slot.id}"]`);
        if (!div) continue;
        div.classList.toggle("cleared", slot.cleared);
        div.classList.toggle("playable", !slot.cleared && this.isExposed(slot));
      }
    }

    renderPiles() {
      this.stockImgEl.src = this.stock.length ? "cards/card_back.png" : "";
      this.stockImgEl.style.visibility = this.stock.length ? "visible" : "hidden";
      this.stockCountEl.textContent = String(this.stock.length);
      this.wasteImgEl.src = this.waste ? assetName(this.waste) : "";
      this.wasteImgEl.alt = this.waste ? `${rankLabel(this.waste.rank)} of ${this.waste.suit}` : "";
    }

    renderStats() {
      this.scoreEl.textContent = String(this.score);
      this.streakEl.textContent = this.streak > 0 ? `Streak x${this.streak}` : "";
      const m = Math.floor(this.secondsLeft / 60);
      const s = this.secondsLeft % 60;
      this.timeEl.textContent = `${m}:${s.toString().padStart(2, "0")}`;
      this.timeEl.classList.toggle("low", this.secondsLeft <= 15);
    }

    play(slotId) {
      if (this.status !== "playing") return;
      const slot = this.board.find((s) => s.id === slotId);
      if (!slot || !this.isExposed(slot)) return;

      if (!isNeighbor(slot.card, this.waste)) {
        this.streak = 0;
        this.score = Math.max(0, this.score - WRONG_MOVE_PENALTY);
        this.flashInvalid(slotId);
        this.renderStats();
        return;
      }

      this.waste = slot.card;
      slot.cleared = true;
      this.streak += 1;
      this.score += CARD_SCORE + Math.min(this.streak - 1, 8) * 2;
      if (slotId === "t_l" || slotId === "t_r") this.score += PEAK_BONUS;

      this.checkTowers();
      this.renderPiles();
      this.renderStats();
      this.refreshBoardState();
      this.checkEnd();
    }

    flashInvalid(slotId) {
      const div = this.boardEl.querySelector(`[data-id="${slotId}"]`);
      if (!div) return;
      div.classList.add("invalid");
      setTimeout(() => div.classList.remove("invalid"), 300);
    }

    checkTowers() {
      if (!this.leftDone && [...LEFT_TOWER].every((id) => this.board.find((s) => s.id === id).cleared)) {
        this.leftDone = true;
        this.score += TOWER_BONUS;
      }
      if (!this.rightDone && [...RIGHT_TOWER].every((id) => this.board.find((s) => s.id === id).cleared)) {
        this.rightDone = true;
        this.score += TOWER_BONUS;
      }
    }

    drawFromStock() {
      if (this.status !== "playing" || this.stock.length === 0) return;
      this.waste = this.stock.pop();
      this.streak = 0;
      this.renderPiles();
      this.renderStats();
      this.checkEnd();
    }

    hasPlayableMove() {
      return this.board.some((slot) => this.isExposed(slot) && isNeighbor(slot.card, this.waste));
    }

    checkEnd() {
      const allCleared = this.board.every((s) => s.cleared);
      if (allCleared) {
        this.score += BOARD_BONUS;
        this.renderStats();
        this.endGame(true);
        return;
      }
      if (this.stock.length === 0 && !this.hasPlayableMove()) {
        this.endGame(false);
      }
    }

    endGame(won) {
      this.status = won ? "won" : "lost";
      clearInterval(this.timerHandle);
      this.overlayTitleEl.textContent = won ? "🏆 Türme gemeistert!" : "⏳ Vorbei";
      this.overlayScoreEl.textContent = `Score: ${this.score}`;
      this.overlayEl.classList.remove("hidden");
    }
  }

  window.addEventListener("DOMContentLoaded", () => {
    new Game(document.body);

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("sw.js").catch(() => {});
    }

    const isStandalone = window.matchMedia("(display-mode: standalone)").matches ||
      window.navigator.standalone === true;
    const hint = document.getElementById("install-hint");
    if (hint && isStandalone) hint.remove();
  });
})();
