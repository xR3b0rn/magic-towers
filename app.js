/*
 * Magic Towers — pyramid solitaire.
 * Original implementation of a "three towers over a shared base" solitaire
 * rule set (as seen on bar-table multigame machines), landscape layout.
 * Board topology, deck helpers and the solver live in engine.js (window.Engine);
 * this file is the live-play UI, history recording and post-game analysis.
 */
(function () {
  "use strict";

  const Engine = window.Engine;

  const SUIT_SYMBOL = { hearts: "♥", diamonds: "♦", clubs: "♣", spades: "♠" };
  function cardLabel(card) {
    return `${Engine.rankLabel(card.rank)}${SUIT_SYMBOL[card.suit] || ""}`;
  }

  const WRONG_MOVE_PENALTY = 25;
  const CARD_SCORE = 10;
  const PEAK_BONUS = 15;
  const TOWER_BONUS = 100;
  const BOARD_BONUS = 250;

  // Combo-bonus rules (COMBO_INTERVAL, MAX_BONUS_CARDS) live in engine.js so
  // the solver simulates them identically.
  const BONUS_SCORE = 5;

  const BOARD_SIZE = Engine.TOPOLOGY.length; // 28
  const DECK_SIZE = 52;

  // "Stock size" = how many of the (52 - board) leftover cards are actually
  // used this round (as the starting waste card plus the drawable stock).
  // Picking fewer means some cards are shuffled out of play entirely, so
  // there are fewer redraws available — a difficulty knob.
  const STOCK_OPTIONS = [
    { value: 12, label: "12 (hard)" },
    { value: 18, label: "18" },
    { value: DECK_SIZE - BOARD_SIZE, label: `${DECK_SIZE - BOARD_SIZE} (full)` },
  ];
  const VISIBILITY_OPTIONS = [
    { value: true, label: "Hidden" },
    { value: false, label: "Shown" },
  ];

  const DEFAULT_SETTINGS = {
    timeLimit: 120,
    stockSize: DECK_SIZE - BOARD_SIZE,
    hideUnplayable: false,
  };

  class Game {
    constructor(el) {
      this.root = el;
      this.boardEl = el.querySelector("#board");
      this.scoreEl = el.querySelector("#score");
      this.timeEl = el.querySelector("#time");
      this.streakEl = el.querySelector("#streak");
      this.stockImgEl = el.querySelector("#stock-img");
      this.stockCountEl = el.querySelector("#stock-count");
      this.wasteFanEl = el.querySelector("#waste-fan");
      this.overlayEl = el.querySelector("#overlay");
      this.overlayTitleEl = el.querySelector("#overlay-title");
      this.overlayScoreEl = el.querySelector("#overlay-score");
      this.overlayAccuracyEl = el.querySelector("#overlay-accuracy");
      this.setupEl = el.querySelector("#setup");
      this.timeSliderEl = el.querySelector("#time-slider");
      this.timeSliderValueEl = el.querySelector("#time-slider-value");
      this.timeInfiniteBtn = el.querySelector("#time-infinite-toggle");

      this.settings = { ...DEFAULT_SETTINGS };

      el.querySelector("#stock-pile").addEventListener("click", () => this.drawFromStock());
      el.querySelector("#restart-btn").addEventListener("click", () => this.openSetup());
      el.querySelector("#overlay-restart").addEventListener("click", () => this.openSetup());
      el.querySelector("#overlay-analysis").addEventListener("click", () => this.openAnalysis());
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
      this.buildSetupChips("#setup-hidden", VISIBILITY_OPTIONS, "hideUnplayable");

      this.setupAnalysisUI(el);

      this.overlayEl.classList.add("hidden");
      this.analysisEl.classList.add("hidden");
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
      this.analysisEl.classList.add("hidden");
    }

    start() {
      clearInterval(this.timerHandle);
      const deck = Engine.freshDeck();
      this.board = Engine.TOPOLOGY.map((slot) => ({
        ...slot,
        card: deck.pop(),
        cleared: false,
      }));
      this.boardCardsFixed = this.board.map((s) => s.card);

      // Only `stockSize` of the leftover cards are actually used; the rest
      // (if stockSize is less than the full leftover) are left out of play.
      this.stock = deck.slice(0, this.settings.stockSize);
      // Forward draw order (index 0 = first card drawn/initial waste), for
      // the solver/history — the opposite order from this.stock.pop().
      this.stockSequence = this.stock.slice().reverse();
      this.stockConsumed = 1;
      this.activeCard = this.stock.pop();
      this.bonusCards = [];

      this.score = 0;
      this.streak = 0;
      this.longestStreak = 0;
      this.missedMoves = 0;
      this.timeLimit = this.settings.timeLimit;
      this.secondsLeft = this.timeLimit;
      this.status = "playing";
      this.towerDone = { left: false, middle: false, right: false };

      this.history = [];
      this.pushHistory("start", null, false);
      this.analysisReady = false;

      this.overlayEl.classList.add("hidden");
      this.renderBoard();
      this.renderPiles();
      this.renderStats();

      this.timerHandle = setInterval(() => this.tick(), 1000);
    }

    computeClearedMask() {
      let mask = 0;
      for (let i = 0; i < this.board.length; i++) {
        if (this.board[i].cleared) mask |= (1 << i);
      }
      return mask;
    }

    pushHistory(action, slotId, missed) {
      this.history.push({
        action,
        slotId: slotId || null,
        missed: !!missed,
        cleared: this.computeClearedMask(),
        stockPtr: this.stockConsumed,
        active: this.activeCard,
        bonus: this.bonusCards.slice(),
        score: this.score,
        streak: this.streak,
        time: Date.now(),
      });
    }

    // Time between two history entries, in seconds. The combo-bonus reveal
    // is automatic and recorded in the same frame as the play before it, so
    // using plain consecutive deltas (rather than only counting player
    // decisions) still attributes the player's real thinking time to
    // whichever step follows a bonus, instead of losing it.
    decisionSeconds(idx) {
      if (idx <= 0) return null;
      return (this.history[idx].time - this.history[idx - 1].time) / 1000;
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
        const pos = Engine.positionFor(slot.id);
        const div = document.createElement("div");
        div.className = "card";
        div.style.left = pos.x + "%";
        div.style.top = pos.y + "%";
        div.style.zIndex = String(Engine.MAX_LEVEL - pos.level + 1);
        div.dataset.id = slot.id;
        const img = document.createElement("img");
        div.appendChild(img);
        div.addEventListener("click", () => this.play(slot.id));
        this.boardEl.appendChild(div);
      }
      this.refreshBoardState();
    }

    // Whether a slot's face should currently be shown. Cleared slots have no
    // card to show at all; everything else always shows its face unless the
    // "unplayable cards hidden" setting is on and the card is still
    // buried under others — it stays hidden until it's actually exposed.
    // Exposed cards stay visible regardless of whether they happen to match
    // the active card right now, since they're already playable in
    // principle (e.g. the whole starting bottom row).
    isFaceShown(slot, exposed) {
      if (slot.cleared) return false;
      if (!this.settings.hideUnplayable) return true;
      return exposed;
    }

    refreshBoardState() {
      for (const slot of this.board) {
        const div = this.boardEl.querySelector(`[data-id="${slot.id}"]`);
        if (!div) continue;
        div.classList.toggle("cleared", slot.cleared);
        const exposed = !slot.cleared && this.isExposed(slot);
        const faceShown = this.isFaceShown(slot, exposed);
        const img = div.querySelector("img");
        if (slot.cleared) {
          img.src = "";
          img.alt = "";
        } else if (faceShown) {
          img.src = Engine.assetName(slot.card);
          img.alt = Engine.rankLabel(slot.card.rank) + " of " + slot.card.suit;
        } else {
          img.src = "cards/card_back.png";
          img.alt = "";
        }
      }
    }

    renderPiles() {
      // The stock pile is always face-down — only the active/bonus cards
      // and (optionally) playable board cards reveal their rank.
      this.stockImgEl.src = this.stock.length ? "cards/card_back.png" : "";
      this.stockImgEl.style.visibility = this.stock.length ? "visible" : "hidden";
      this.stockCountEl.textContent = String(this.stock.length);

      this.wasteFanEl.innerHTML = "";
      // The active card (i=0) is the front of the fan and must stay fully
      // visible — bonus cards fan out behind it (offset down-right, lower
      // z-index), not on top of it. Highest z-index goes to the lowest i.
      const cards = [this.activeCard, ...this.bonusCards];
      cards.forEach((card, i) => {
        const img = document.createElement("img");
        img.src = Engine.assetName(card);
        img.alt = `${Engine.rankLabel(card.rank)} of ${card.suit}`;
        img.style.left = `${i * 8}px`;
        img.style.top = `${i * 8}px`;
        img.style.zIndex = String(cards.length - i);
        this.wasteFanEl.appendChild(img);
      });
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

      if (!Engine.matchesActive(slot.card, { active: this.activeCard, bonus: this.bonusCards })) {
        this.streak = 0;
        this.score = Math.max(0, this.score - WRONG_MOVE_PENALTY);
        this.flashInvalid(slotId);
        this.renderStats();
        return;
      }

      const boardDiv = this.boardEl.querySelector(`[data-id="${slotId}"]`);
      const fromRect = boardDiv ? boardDiv.getBoundingClientRect() : null;

      // The played card replaces whichever waste-fan card it actually
      // matched — the active (leftmost) card if it matched that, or that
      // specific bonus card otherwise — leaving the rest of the fan
      // untouched. renderPiles() always rebuilds the fan in the same
      // [active, ...bonus] order, so this index stays stable across the
      // re-render below.
      let matchedWasteIndex = 0;
      if (!Engine.isNeighbor(slot.card, this.activeCard)) {
        for (let i = 0; i < this.bonusCards.length; i++) {
          if (Engine.isNeighbor(slot.card, this.bonusCards[i])) { matchedWasteIndex = i + 1; break; }
        }
      }

      if (matchedWasteIndex === 0) {
        this.activeCard = slot.card;
      } else {
        this.bonusCards[matchedWasteIndex - 1] = slot.card;
      }
      slot.cleared = true;
      this.streak += 1;
      this.longestStreak = Math.max(this.longestStreak, this.streak);
      this.score += CARD_SCORE + Math.min(this.streak - 1, 8) * 2;
      if (slotId === "t_l" || slotId === "t_m" || slotId === "t_r") this.score += PEAK_BONUS;

      this.checkTowers(slotId);
      this.pushHistory("play", slotId, false);
      this.renderPiles();
      this.renderStats();
      this.refreshBoardState();
      this.flyToActive(fromRect, this.wasteFanEl.children[matchedWasteIndex], Engine.assetName(slot.card), `waste${matchedWasteIndex}`);

      if (!this.checkEnd()) {
        this.maybeTriggerComboBonus();
      }
    }

    maybeTriggerComboBonus() {
      if (this.status !== "playing") return;
      if (this.streak === 0 || this.streak % Engine.COMBO_INTERVAL !== 0) return;
      if (this.stock.length === 0) return;
      if (this.bonusCards.length >= Engine.MAX_BONUS_CARDS) return;

      const fromRect = this.stockImgEl.getBoundingClientRect();
      const bonusCard = this.stock.pop();
      this.bonusCards = Engine.pushBonus(this.bonusCards, bonusCard);
      this.stockConsumed += 1;
      this.score += BONUS_SCORE;
      this.pushHistory("bonus", null, false);
      this.renderPiles();
      this.renderStats();
      this.refreshBoardState();
      this.flashBonus();
      const fan = this.wasteFanEl.children;
      this.flyToActive(fromRect, fan[fan.length - 1], Engine.assetName(bonusCard), "bonus");
      this.checkEnd();
    }

    flashInvalid(slotId) {
      const div = this.boardEl.querySelector(`[data-id="${slotId}"]`);
      if (!div) return;
      div.classList.add("invalid");
      setTimeout(() => div.classList.remove("invalid"), 300);
    }

    flashBonus() {
      const imgs = this.wasteFanEl.querySelectorAll("img");
      const last = imgs[imgs.length - 1];
      if (!last) return;
      last.classList.add("bonus-flash");
      setTimeout(() => last.classList.remove("bonus-flash"), 500);
    }

    // Animates a short-lived clone from `fromRect` to `destEl`'s current
    // position — purely cosmetic, the real DOM is already in its final
    // state underneath by the time this is called.
    // `channel` identifies the destination slot (e.g. "active" — every play
    // lands there). Fast consecutive moves can start a new flight before the
    // previous one targeting the same slot has finished its ~240ms life;
    // without canceling it, the stale ghost — showing whatever card was
    // current when IT started — camps on top of the real, already-updated
    // card underneath until its own timeout finally removes it. Only one
    // ghost per channel is allowed to be in flight at a time.
    // `viaRect`, when given, is an intermediate waypoint the flight passes
    // through before settling at `destEl` — used when a played card matched
    // a bonus card rather than the active one, so the flight visibly visits
    // the card it matched instead of appearing to skip straight past it.
    flyToActive(fromRect, destEl, imgSrc, channel, viaRect) {
      if (!fromRect || !destEl) return;
      this._flightGhosts = this._flightGhosts || {};
      if (channel && this._flightGhosts[channel]) {
        this._flightGhosts[channel].remove();
      }
      const toRect = destEl.getBoundingClientRect();
      const ghost = document.createElement("img");
      ghost.src = imgSrc;
      ghost.className = "flying-card";
      if (channel) this._flightGhosts[channel] = ghost;

      // Position/size are set once to the final (destination) geometry and
      // never touched again — only `transform` animates, which the browser
      // can run on the compositor without re-running layout every frame.
      ghost.style.left = toRect.left + "px";
      ghost.style.top = toRect.top + "px";
      ghost.style.width = toRect.width + "px";
      ghost.style.height = toRect.height + "px";
      ghost.style.transformOrigin = "top left";

      const transformFor = (rect) => {
        const dx = rect.left - toRect.left;
        const dy = rect.top - toRect.top;
        const sx = rect.width / toRect.width;
        const sy = rect.height / toRect.height;
        return `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`;
      };

      const keyframes = viaRect
        ? [
            { transform: transformFor(fromRect), offset: 0 },
            { transform: transformFor(viaRect), offset: 0.55 },
            { transform: "translate(0, 0) scale(1, 1)", offset: 1 },
          ]
        : [
            { transform: transformFor(fromRect), offset: 0 },
            { transform: "translate(0, 0) scale(1, 1)", offset: 1 },
          ];

      document.body.appendChild(ghost);
      ghost.animate(keyframes, { duration: 240, easing: "ease-out", fill: "forwards" });

      setTimeout(() => {
        ghost.remove();
        if (channel && this._flightGhosts[channel] === ghost) delete this._flightGhosts[channel];
      }, 240);
    }

    checkTowers(triggerSlotId) {
      const groups = { left: Engine.LEFT_TOWER, middle: Engine.MIDDLE_TOWER, right: Engine.RIGHT_TOWER };
      for (const [name, idxs] of Object.entries(groups)) {
        if (this.towerDone[name]) continue;
        if (idxs.every((idx) => this.board[idx].cleared)) {
          this.towerDone[name] = true;
          this.score += TOWER_BONUS;
          this.celebrateTower(triggerSlotId);
        }
      }
    }

    // A sparkling diamond right where the tower's last card lay, so the
    // tower bonus that just landed (TOWER_BONUS) is actually visible
    // instead of only showing up as a jump in the score number. It pops
    // in with a burst of sparkle particles, then settles into a gentle,
    // permanent glitter loop — it stays on the board for the rest of the
    // game as a lasting marker of the cleared tower.
    celebrateTower(slotId) {
      const pos = Engine.positionFor(slotId);
      const div = document.createElement("div");
      div.className = "tower-celebration";
      div.style.left = pos.x + "%";
      div.style.top = pos.y + "%";
      div.textContent = "💎";
      this.boardEl.appendChild(div);
      setTimeout(() => div.classList.add("tower-celebration-idle"), 600);

      const sparkleCount = 6;
      for (let i = 0; i < sparkleCount; i++) {
        const angle = (i / sparkleCount) * Math.PI * 2;
        const dist = 26 + Math.random() * 14;
        const sparkle = document.createElement("div");
        sparkle.className = "tower-sparkle";
        sparkle.style.left = pos.x + "%";
        sparkle.style.top = pos.y + "%";
        sparkle.style.setProperty("--dx", `${Math.cos(angle) * dist}px`);
        sparkle.style.setProperty("--dy", `${Math.sin(angle) * dist}px`);
        sparkle.style.animationDelay = `${i * 20}ms`;
        sparkle.textContent = "✨";
        this.boardEl.appendChild(sparkle);
        setTimeout(() => sparkle.remove(), 600);
      }
    }

    drawFromStock() {
      if (this.status !== "playing" || this.stock.length === 0) return;
      const missed = this.hasPlayableMove();
      if (missed) this.missedMoves += 1;

      const fromRect = this.stockImgEl.getBoundingClientRect();
      this.activeCard = this.stock.pop();
      this.bonusCards = [];
      this.stockConsumed += 1;
      this.streak = 0;
      this.pushHistory("draw", null, missed);
      this.renderPiles();
      this.renderStats();
      this.refreshBoardState();
      this.flyToActive(fromRect, this.wasteFanEl.children[0], Engine.assetName(this.activeCard), "active");
      this.checkEnd();
    }

    hasPlayableMove() {
      const active = { active: this.activeCard, bonus: this.bonusCards };
      return this.board.some((slot) => this.isExposed(slot) && Engine.matchesActive(slot.card, active));
    }

    checkEnd() {
      const allCleared = this.board.every((s) => s.cleared);
      if (allCleared) {
        this.score += BOARD_BONUS;
        this.renderStats();
        this.endGame(true);
        return true;
      }
      if (this.stock.length === 0 && !this.hasPlayableMove()) {
        this.endGame(false);
        return true;
      }
      return false;
    }

    endGame(won) {
      this.status = won ? "won" : "lost";
      clearInterval(this.timerHandle);
      this.overlayTitleEl.textContent = won ? "🏆 Towers mastered!" : "⏳ Time's up";
      this.overlayScoreEl.textContent = `Score: ${this.score}`;
      this.overlayAccuracyEl.textContent = "Accuracy: …";
      this.overlayEl.classList.remove("hidden");

      // Compute right away (deferred so the overlay paints first) instead
      // of waiting for "Analyze game" to be clicked, so accuracy is visible
      // immediately. openAnalysis() reuses this result via analysisReady
      // instead of re-solving the whole game a second time.
      setTimeout(() => {
        this.computeAnalysis();
        this.overlayAccuracyEl.textContent = `Accuracy: ${this.analysisAccuracy}%`;
      }, 10);
    }

    // --- Post-game analysis ---

    setupAnalysisUI(el) {
      this.analysisEl = el.querySelector("#analysis");
      this.anBoardEl = el.querySelector("#analysis-board");
      this.anLoadingEl = el.querySelector("#analysis-loading");
      this.anTotalMovesEl = el.querySelector("#an-total-moves");
      this.anMissedEl = el.querySelector("#an-missed");
      this.anMistakesEl = el.querySelector("#an-mistakes");
      this.anInefficientEl = el.querySelector("#an-inefficient");
      this.anAccuracyEl = el.querySelector("#an-accuracy");
      this.anAvgTimeEl = el.querySelector("#an-avg-time");
      this.anComboEl = el.querySelector("#an-combo");
      this.anScoreEl = el.querySelector("#an-score");
      this.anStepLabelEl = el.querySelector("#an-step-label");
      this.anActionTextEl = el.querySelector("#an-action-text");
      this.anTimeTextEl = el.querySelector("#an-time-text");
      this.anVerdictTextEl = el.querySelector("#an-verdict-text");
      this.anBetterTextEl = el.querySelector("#an-better-text");
      this.anSolverTextEl = el.querySelector("#an-solver-text");
      this.anSliderEl = el.querySelector("#an-slider");
      this.anMistakeMarksEl = el.querySelector("#an-mistake-marks");
      this.anPrevMistakeEl = el.querySelector("#an-prev-mistake");
      this.anNextMistakeEl = el.querySelector("#an-next-mistake");

      el.querySelector("#an-prev").addEventListener("click", () => this.stepAnalysis(-1));
      el.querySelector("#an-next").addEventListener("click", () => this.stepAnalysis(1));
      this.anPrevMistakeEl.addEventListener("click", () => this.jumpToMistake(-1));
      this.anNextMistakeEl.addEventListener("click", () => this.jumpToMistake(1));
      this.anSliderEl.addEventListener("input", () => {
        this.renderAnalysisStep(parseInt(this.anSliderEl.value, 10));
      });
      el.querySelector("#an-new-game").addEventListener("click", () => this.openSetup());
      el.querySelector("#an-close").addEventListener("click", () => {
        this.analysisEl.classList.add("hidden");
        this.overlayEl.classList.remove("hidden");
      });
    }

    // Solves every recorded state once (from the end of the game backward,
    // sharing one memo table so later/larger solves reuse earlier work) so
    // stepping through the analysis view needs no further computation.
    computeAnalysis() {
      const memo = new Map();
      const results = new Array(this.history.length);
      for (let i = this.history.length - 1; i >= 0; i--) {
        const entry = this.history[i];
        const state = { cleared: entry.cleared, stockPtr: entry.stockPtr, active: entry.active, bonus: entry.bonus, streak: entry.streak };
        results[i] = Engine.solveFrom(state, this.boardCardsFixed, this.stockSequence, undefined, memo);
      }
      this.analysisResults = results;

      // Combo-bonus reveals are automatic, not a player decision, so they're
      // excluded from the mistake count even if they happen to end the
      // winning line — there was nothing to choose there.
      // A move can also stay winnable but no longer be the fastest way to
      // win — distinct from a real mistake (which loses winnability
      // outright). Flag those too, using the solver's movesToWin: taking a
      // move that doesn't shave exactly one move off the optimal remaining
      // count means a faster line existed.
      let mistakes = 0;
      let inefficient = 0;
      let decidable = 0;
      const mistakeIndices = [];
      const inefficientIndices = [];
      for (let i = 1; i < results.length; i++) {
        if (this.history[i].action === "bonus") continue;
        decidable++;
        const prev = results[i - 1];
        const cur = results[i];
        if (prev.solvable === true && cur.solvable === false) {
          mistakes++;
          mistakeIndices.push(i);
        } else if (prev.solvable === true && cur.solvable === true) {
          if (cur.movesToWin > prev.movesToWin - 1) {
            inefficient++;
            inefficientIndices.push(i);
          }
        }
      }
      this.analysisMistakes = mistakes;
      this.mistakeIndices = mistakeIndices;
      this.analysisInefficient = inefficient;
      this.inefficientIndices = inefficientIndices;
      // 100% requires a truly perfect game — every decision both kept the
      // win possible AND was the fastest available move. A game with zero
      // mistakes but some slower-than-necessary moves is not 100%: it
      // didn't take the minimum number of moves to win.
      this.analysisAccuracy = decidable > 0 ? Math.round(((decidable - mistakes - inefficient) / decidable) * 100) : 100;

      // Missed moves (drew from stock despite a legal play existing) are
      // worth jumping to as well as real mistakes and inefficient moves —
      // every kind of tick mark shown on the timeline should be a jump
      // target for the "previous/next issue" buttons, otherwise a game
      // whose only tick marks happen to be "slower" ones would make the
      // buttons feel stuck on a single spot.
      const missedIndices = [];
      for (let i = 1; i < this.history.length; i++) {
        if (this.history[i].missed) missedIndices.push(i);
      }
      this.missedIndices = missedIndices;
      this.reviewIndices = [...new Set([...mistakeIndices, ...inefficientIndices, ...missedIndices])].sort((a, b) => a - b);

      // Average thinking time per player decision (play/draw), excluding
      // automatic bonus reveals — same exclusion as the mistake count above.
      let totalSeconds = 0;
      let timedDecisions = 0;
      for (let i = 1; i < this.history.length; i++) {
        if (this.history[i].action === "bonus") continue;
        totalSeconds += this.decisionSeconds(i);
        timedDecisions++;
      }
      this.analysisAvgSeconds = timedDecisions > 0 ? totalSeconds / timedDecisions : 0;
      this.analysisReady = true;
    }

    renderMistakeMarks() {
      this.anMistakeMarksEl.innerHTML = "";
      const last = this.history.length - 1;
      if (last <= 0) return;
      for (const idx of this.inefficientIndices) {
        const mark = document.createElement("div");
        mark.className = "mark mark-inefficient";
        mark.style.left = (idx / last) * 100 + "%";
        this.anMistakeMarksEl.appendChild(mark);
      }
      for (const idx of this.mistakeIndices) {
        const mark = document.createElement("div");
        mark.className = "mark";
        mark.style.left = (idx / last) * 100 + "%";
        this.anMistakeMarksEl.appendChild(mark);
      }
    }

    openAnalysis() {
      this.overlayEl.classList.add("hidden");
      this.analysisEl.classList.remove("hidden");
      this.anLoadingEl.classList.remove("hidden");

      this.anTotalMovesEl.textContent = String(this.history.length - 1);
      this.anMissedEl.textContent = String(this.missedMoves);
      this.anComboEl.textContent = String(this.longestStreak);
      this.anScoreEl.textContent = String(this.score);

      this.anSliderEl.max = String(this.history.length - 1);
      this.anSliderEl.value = String(this.history.length - 1);

      const showResults = () => {
        this.anMistakesEl.textContent = String(this.analysisMistakes);
        this.anInefficientEl.textContent = String(this.analysisInefficient);
        this.anAccuracyEl.textContent = this.analysisAccuracy + "%";
        this.anAvgTimeEl.textContent = this.analysisAvgSeconds.toFixed(1) + "s";
        this.renderMistakeMarks();
        this.anLoadingEl.classList.add("hidden");
        this.renderAnalysisStep(this.history.length - 1);
      };

      // endGame() already kicks off the same solve in the background so
      // accuracy is visible right away on the end-game overlay — reuse it
      // here instead of solving the whole game a second time.
      if (this.analysisReady) {
        showResults();
      } else {
        // Defer so the loading overlay paints before the (synchronous) solve pass.
        setTimeout(() => {
          this.computeAnalysis();
          showResults();
        }, 10);
      }
    }

    stepAnalysis(delta) {
      const next = Math.max(0, Math.min(this.history.length - 1, parseInt(this.anSliderEl.value, 10) + delta));
      this.anSliderEl.value = String(next);
      this.renderAnalysisStep(next);
    }

    // Wraps around: analysis opens on the final move by default, where
    // "no mistake after this point" would otherwise leave the next-mistake
    // button permanently disabled even though mistakes exist earlier.
    // Jumps to both real mistakes and missed moves (drew from stock despite
    // a legal play existing) — both are decisions worth reviewing.
    jumpToMistake(direction) {
      const targets = this.reviewIndices || [];
      if (targets.length === 0) return;
      const current = this.currentAnalysisIdx || 0;
      let target = null;
      if (direction < 0) {
        for (let i = targets.length - 1; i >= 0; i--) {
          if (targets[i] < current) { target = targets[i]; break; }
        }
        if (target === null) target = targets[targets.length - 1];
      } else {
        for (let i = 0; i < targets.length; i++) {
          if (targets[i] > current) { target = targets[i]; break; }
        }
        if (target === null) target = targets[0];
      }
      this.anSliderEl.value = String(target);
      this.renderAnalysisStep(target);
    }

    describeAction(entry) {
      if (entry.action === "start") return "Starting layout";
      if (entry.action === "play") {
        const card = this.boardCardsFixed[Engine.SLOT_INDEX[entry.slotId]];
        return `Card played: ${entry.slotId} (${cardLabel(card)})`;
      }
      if (entry.action === "bonus") {
        const card = entry.bonus[entry.bonus.length - 1];
        return `Combo bonus: card revealed automatically (${cardLabel(card)})`;
      }
      if (entry.action === "draw") {
        const base = `Drew from stock (${cardLabel(entry.active)})`;
        return entry.missed ? `${base} — a move was possible` : base;
      }
      return entry.action;
    }

    renderAnalysisStep(idx) {
      const entry = this.history[idx];
      this.anStepLabelEl.textContent = `Move ${idx} / ${this.history.length - 1}`;
      this.anActionTextEl.textContent = this.describeAction(entry);
      this.anActionTextEl.classList.toggle("missed", !!entry.missed);

      if (idx === 0) {
        this.anTimeTextEl.textContent = "";
      } else if (entry.action === "bonus") {
        this.anTimeTextEl.textContent = "";
      } else {
        this.anTimeTextEl.textContent = `⏱ ${this.decisionSeconds(idx).toFixed(1)}s for this move`;
      }

      const result = this.analysisResults[idx];
      const prevResult = idx > 0 ? this.analysisResults[idx - 1] : null;

      this.anVerdictTextEl.className = "";
      this.anBetterTextEl.textContent = "";
      if (idx === 0) {
        this.anVerdictTextEl.textContent = "";
      } else if (entry.action === "bonus") {
        this.anVerdictTextEl.textContent = "➖ Automatic bonus move (not a player decision)";
        this.anVerdictTextEl.classList.add("neutral");
      } else if (prevResult.solvable !== true) {
        this.anVerdictTextEl.textContent = "➖ Position was already unwinnable";
        this.anVerdictTextEl.classList.add("neutral");
      } else if (result.solvable === true) {
        const extraMoves = prevResult.movesToWin - 1 >= 0 ? result.movesToWin - (prevResult.movesToWin - 1) : 0;
        if (extraMoves > 0) {
          this.anVerdictTextEl.textContent = `🐢 Still winnable, but slower than necessary (${extraMoves} move${extraMoves === 1 ? "" : "s"} more than the fastest path)`;
          this.anVerdictTextEl.classList.add("slow");
          const betterMove = prevResult.move;
          if (betterMove && betterMove.type === "play") {
            const card = this.boardCardsFixed[betterMove.idx];
            this.anBetterTextEl.textContent =
              `💡 Faster would have been: play ${Engine.TOPOLOGY[betterMove.idx].id} (${cardLabel(card)})`;
          } else if (betterMove) {
            this.anBetterTextEl.textContent = "💡 Faster would have been: draw from stock";
          }
        } else {
          this.anVerdictTextEl.textContent = "✅ Still winnable (optimal)";
          this.anVerdictTextEl.classList.add("good");
        }
      } else if (result.solvable === false) {
        this.anVerdictTextEl.textContent = "❌ Mistake – winning chance lost";
        this.anVerdictTextEl.classList.add("bad");
        // prevResult.solvable is true here (checked above), so it always had
        // a move that would have kept the game winnable — show it.
        const betterMove = prevResult.move;
        if (betterMove && betterMove.type === "play") {
          const card = this.boardCardsFixed[betterMove.idx];
          this.anBetterTextEl.textContent =
            `💡 Better would have been: play ${Engine.TOPOLOGY[betterMove.idx].id} (${cardLabel(card)})`;
        } else if (betterMove) {
          this.anBetterTextEl.textContent = "💡 Better would have been: draw from stock";
        }
      } else {
        this.anVerdictTextEl.textContent = "❓ Uncertain";
        this.anVerdictTextEl.classList.add("neutral");
      }

      let highlightIdx;
      if (result.solvable === true) {
        const mv = result.move;
        if (mv && mv.type === "play") {
          highlightIdx = mv.idx;
          const card = this.boardCardsFixed[mv.idx];
          this.anSolverTextEl.textContent = `Winnable — next move: play ${Engine.TOPOLOGY[mv.idx].id} (${cardLabel(card)})`;
        } else {
          this.anSolverTextEl.textContent = "Winnable — next move: draw from stock";
        }
      } else if (result.solvable === false) {
        this.anSolverTextEl.textContent = "No longer winnable";
      } else {
        this.anSolverTextEl.textContent = `Uncertain (too many states, ${result.nodesExplored} checked)`;
      }

      this.renderMiniBoard(entry.cleared, highlightIdx);
      this.currentAnalysisIdx = idx;

      // Navigation wraps around, so the buttons only go dark when there is
      // truly nothing to review anywhere in the game — not just nothing in
      // that direction from the current step.
      const hasReviewPoints = (this.reviewIndices || []).length > 0;
      this.anPrevMistakeEl.disabled = !hasReviewPoints;
      this.anNextMistakeEl.disabled = !hasReviewPoints;
    }

    renderMiniBoard(clearedMask, highlightIdx) {
      this.anBoardEl.innerHTML = "";
      for (let i = 0; i < Engine.TOPOLOGY.length; i++) {
        const slot = Engine.TOPOLOGY[i];
        const cleared = (clearedMask & (1 << i)) !== 0;
        const pos = Engine.positionFor(slot.id);
        const div = document.createElement("div");
        div.className = "card";
        if (cleared) div.classList.add("cleared");
        if (highlightIdx === i) div.classList.add("suggested");
        div.style.left = pos.x + "%";
        div.style.top = pos.y + "%";
        div.style.zIndex = String(Engine.MAX_LEVEL - pos.level + 1);
        const img = document.createElement("img");
        const card = this.boardCardsFixed[i];
        img.src = cleared ? "" : Engine.assetName(card);
        img.alt = cleared ? "" : Engine.rankLabel(card.rank) + " of " + card.suit;
        div.appendChild(img);
        this.anBoardEl.appendChild(div);
      }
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
