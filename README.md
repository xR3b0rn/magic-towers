# Magic Towers

Pyramid solitaire in the browser — installable as an app on iPhone
(Safari → Share → "Add to Home Screen").

**Play it live: https://xr3b0rn.github.io/magic-towers/**

The board has three card towers over a shared base row (28 cards total).
An exposed card may be played if its rank is exactly one higher or lower
than the active card (cyclic — Ace and King count as neighbors too).
Goal: clear all three towers before time or the stock pile run out.

## Features

- Pre-game settings: time limit (or unlimited), stock size, and whether
  cards that are still buried show their face or a card back.
- Combo bonus: every third card in an unbroken streak auto-reveals an
  extra card from the stock (up to two at once) alongside the active one.
- Post-game analysis with a move-by-move solver: shows which moves kept
  the game winnable, a concrete "better move" on mistakes, an accuracy
  percentage, average decision time, and quick navigation between mistakes.

## Assets

Card graphics are from Kenney's "Playing Cards Pack"
(https://kenney.nl/assets/playing-cards-pack), licensed CC0 1.0 (Public
Domain).

## Running locally

```
python3 -m http.server 8000
```

then open `http://localhost:8000`.
