/*
 * Magic Towers — pyramid solitaire.
 * Original implementation of a "three towers over a shared base" solitaire
 * rule set (as seen on bar-table multigame machines), landscape layout.
 */
(function () {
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

  // Tower-completion bonus counts only each tower's own cards, not the two
  // shared seam cards (s1, s2) which belong to neither side exclusively.
  const LEFT_TOWER = new Set(["a0", "a1", "a2", "m0", "m1", "m2", "l0", "l1", "t_l"]);
  const MIDDLE_TOWER = new Set(["d0", "d1", "mm0", "mm1", "mm2", "lm0", "lm1", "t_m"]);
  const RIGHT_TOWER = new Set(["c0", "c1", "c2", "n0", "n1", "n2", "r0", "r1", "t_r"]);

  // Column position of every slot, in base-row units, derived bottom-up:
  // a base slot's column is its fixed index; everything above sits centered
  // over the midpoint of the two slots it rests on.
  const COLUMN = (() => {
    const col = {};
    BASE_IDS.forEach((id, i) => { col[id] = i; });
    // TOPOLOGY is already listed bottom-up, so each slot's dependencies
    // have a column by the time we reach it.
    for (const slot of TOPOLOGY) {
      if (slot.coveredBy.length === 2) {
        col[slot.id] = (col[slot.coveredBy[0]] + col[slot.coveredBy[1]]) / 2;
      }
    }
    return col;
  })();

  const NUM_COLS = BASE_IDS.length; // 10
  function positionFor(id) {
    const x = ((COLUMN[id] + 0.5) / NUM_COLS) * 100;
    const slot = TOPOLOGY.find((s) => s.id === id);
    const y = 82 - slot.level * 19;
    return { x, y, level: slot.level };
  }

  const WRONG_MOVE_PENALTY = 25;
  const CARD_SCORE = 10;
  const PEAK_BONUS = 15;
  const TOWER_BONUS = 100;
  const BOARD_BONUS = 250;

  const BOARD_SIZE = TOPOLOGY.length; // 28
  const DECK_SIZE = 52;
  const MAX_LEVEL = Math.max(...TOPOLOGY.map((s) => s.level));

  // "Stock size" = how many of the (52 - board) leftover cards are actually
  // used this round (as the starting waste card plus the drawable stock).
  // Picking fewer means some cards are shuffled out of play entirely, so
  // there are fewer redraws available — a difficulty knob.
  const STOCK_OPTIONS = [
    { value: 12, label: "12 (schwer)" },
    { value: 18, label: "18" },
    { value: DECK_SIZE - BOARD_SIZE, label: `${DECK_SIZE - BOARD_SIZE} (voll)` },
  ];
  const PREVIEW_OPTIONS = [
    { value: false, label: "Verdeckt" },
    { value: true, label: "Offen" },
  ];

  const DEFAULT_SETTINGS = {
    timeLimit: 120,
    stockSize: DECK_SIZE - BOARD_SIZE,
    preview: false,
  };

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
      this.setupEl = el.querySelector("#setup");
      this.timeSliderEl = el.querySelector("#time-slider");
      this.timeSliderValueEl = el.querySelector("#time-slider-value");
      this.timeInfiniteBtn = el.querySelector("#time-infinite-toggle");

      this.settings = { ...DEFAULT_SETTINGS };

      el.querySelector("#stock-pile").addEventListener("click", () => this.drawFromStock());
      el.querySelector("#restart-btn").addEventListener("click", () => this.openSetup());
      el.querySelector("#overlay-restart").addEventListener("click", () => this.openSetup());
      el.querySelector("#setup-start").addEventListener("click", () => {
        this.setupEl.classList.add("hidden");
        this.start();
      });

      this.timeSliderEl.addEventListener("input", () => {
        this.settings.timeLimit = parseInt(this.timeSliderEl.value, 10);
        this.timeInfiniteBtn.classList.remove("selected");
        this.timeSliderEl.disabled = false;
        this.timeSliderValueEl.textContent = `${this.settings.timeLimit}s`;
      });
      this.timeInfiniteBtn.addEventListener("click", () => {
        this.settings.timeLimit = null;
        this.timeInfiniteBtn.classList.add("selected");
        this.timeSliderEl.disabled = true;
        this.timeSliderValueEl.textContent = "∞";
      });
      this.timeSliderEl.value = String(DEFAULT_SETTINGS.timeLimit);
      this.timeSliderValueEl.textContent = `${DEFAULT_SETTINGS.timeLimit}s`;

      this.buildSetupChips("#setup-stock", STOCK_OPTIONS, "stockSize");
      this.buildSetupChips("#setup-preview", PREVIEW_OPTIONS, "preview");

      this.overlayEl.classList.add("hidden");
    }

    buildSetupChips(selector, options, key) {
      const row = this.root.querySelector(selector);
      row.innerHTML = "";
      for (const opt of options) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "chip";
        btn.textContent = opt.label;
        btn.classList.toggle("selected", this.settings[key] === opt.value);
        btn.addEventListener("click", () => {
          this.settings[key] = opt.value;
          [...row.children].forEach((c) => c.classList.remove("selected"));
          btn.classList.add("selected");
        });
        row.appendChild(btn);
      }
    }

    openSetup() {
      clearInterval(this.timerHandle);
      this.setupEl.classList.remove("hidden");
      this.overlayEl.classList.add("hidden");
    }

    start() {
      clearInterval(this.timerHandle);
      const deck = freshDeck();
      this.board = TOPOLOGY.map((slot) => ({
        ...slot,
        card: deck.pop(),
        cleared: false,
      }));
      // Only `stockSize` of the leftover cards are actually used; the rest
      // (if stockSize is less than the full leftover) are left out of play.
      this.stock = deck.slice(0, this.settings.stockSize);
      this.waste = this.stock.pop();
      this.score = 0;
      this.streak = 0;
      this.timeLimit = this.settings.timeLimit;
      this.secondsLeft = this.timeLimit;
      this.status = "playing";
      this.towerDone = { left: false, middle: false, right: false };

      this.overlayEl.classList.add("hidden");
      this.renderBoard();
      this.renderPiles();
      this.renderStats();

      this.timerHandle = setInterval(() => this.tick(), 1000);
    }

    tick() {
      if (this.status !== "playing" || this.timeLimit === null) return;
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
        div.style.zIndex = String(MAX_LEVEL - pos.level + 1);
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
      const topStockCard = this.stock[this.stock.length - 1];
      const showFaceUp = this.settings.preview && topStockCard;
      this.stockImgEl.src = this.stock.length
        ? (showFaceUp ? assetName(topStockCard) : "cards/card_back.png")
        : "";
      this.stockImgEl.style.visibility = this.stock.length ? "visible" : "hidden";
      this.stockCountEl.textContent = String(this.stock.length);
      this.wasteImgEl.src = this.waste ? assetName(this.waste) : "";
      this.wasteImgEl.alt = this.waste ? `${rankLabel(this.waste.rank)} of ${this.waste.suit}` : "";
    }

    renderStats() {
      this.scoreEl.textContent = String(this.score);
      this.streakEl.textContent = this.streak > 0 ? `Streak x${this.streak}` : "";
      if (this.timeLimit === null) {
        this.timeEl.textContent = "∞";
        this.timeEl.classList.remove("low");
      } else {
        const m = Math.floor(this.secondsLeft / 60);
        const s = this.secondsLeft % 60;
        this.timeEl.textContent = `${m}:${s.toString().padStart(2, "0")}`;
        this.timeEl.classList.toggle("low", this.secondsLeft <= 15);
      }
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
      if (slotId === "t_l" || slotId === "t_m" || slotId === "t_r") this.score += PEAK_BONUS;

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
      const groups = { left: LEFT_TOWER, middle: MIDDLE_TOWER, right: RIGHT_TOWER };
      for (const [name, ids] of Object.entries(groups)) {
        if (this.towerDone[name]) continue;
        if ([...ids].every((id) => this.board.find((s) => s.id === id).cleared)) {
          this.towerDone[name] = true;
          this.score += TOWER_BONUS;
        }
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
