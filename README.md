# Felt & Points

A real-time virtual poker **points & turn tracker** designed for in-person (or voice-chat) poker nights where you play with real physical cards and track bets with virtual points — **no real money, no card tracking**.

## Features

- **Simple Room Access**: Join with just your Name, Room Name, and Room Password.
- **Equal Starting Points**: The room creator sets the starting points, blinds, and turn timer for everyone.
- **Creator = Dealer & Player**: The room creator plays at the table and acts as the table Dealer (reorders seats, starts hands, and selects showdown winners).
- **Full No-Limit Betting Flow**: Pre-Flop, Flop, Turn, River, and Showdown with Check, Call, Bet, Raise, Fold, All-In, and automatic side-pot calculation.
- **No Rebuys**: Busted players (0 points) are eliminated until a single champion remains.
- **Turn Timer**: Configurable per-turn countdown (auto-checks if possible, otherwise auto-folds).
- **Luxury Casino Felt UI**: Mobile-friendly emerald felt table with gold accents, live pot display, and turn indicators.

## Getting Started

1. Install dependencies:
   ```bash
   npm install
   ```
2. Start the server:
   ```bash
   npm start
   ```
3. Open `http://localhost:3000` in your browser (or share your local network IP with friends on the same Wi-Fi).

## Running Tests

```bash
npm test
```
