/**
 * Solo Online Blackjack vs Computer Dealer (Fair Random Odds)
 * Uses virtual points only.
 */
(function initBlackjack() {
  const authView = document.getElementById('auth-view');
  const blackjackView = document.getElementById('blackjack-view');
  const blackjackForm = document.getElementById('blackjack-form');

  const playerBadge = document.getElementById('bj-player-badge');
  const bankrollBadge = document.getElementById('bj-bankroll-badge');
  const statsBadge = document.getElementById('bj-stats-badge');
  const resetBankrollBtn = document.getElementById('bj-reset-bankroll');
  const backBtn = document.getElementById('bj-back-btn');

  const dealerScoreEl = document.getElementById('bj-dealer-score');
  const dealerCardsEl = document.getElementById('bj-dealer-cards');
  const playerScoreEl = document.getElementById('bj-player-score');
  const playerCardsEl = document.getElementById('bj-player-cards');
  const resultBannerEl = document.getElementById('bj-result-banner');
  const currentBetEl = document.getElementById('bj-current-bet');

  const bettingControls = document.getElementById('bj-betting-controls');
  const playControls = document.getElementById('bj-play-controls');
  const betInput = document.getElementById('bj-bet-input');
  const dealBtn = document.getElementById('bj-deal-btn');
  const hitBtn = document.getElementById('bj-hit-btn');
  const standBtn = document.getElementById('bj-stand-btn');
  const doubleBtn = document.getElementById('bj-double-btn');

  const SUITS = ['♠', '♥', '♦', '♣'];
  const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

  const state = {
    playerName: 'Player',
    startingPoints: 1000,
    bankroll: 1000,
    currentBet: 0,
    handsPlayed: 0,
    wins: 0,
    shoe: [],
    playerHand: [],
    dealerHand: [],
    inRound: false,
    dealerRevealed: false,
  };

  function buildShoe(numDecks = 6) {
    const cards = [];
    for (let d = 0; d < numDecks; d++) {
      for (const suit of SUITS) {
        for (const rank of RANKS) {
          cards.push({ rank, suit });
        }
      }
    }
    // Fisher-Yates shuffle with crypto randomness when available
    for (let i = cards.length - 1; i > 0; i--) {
      let j;
      if (window.crypto && window.crypto.getRandomValues) {
        const arr = new Uint32Array(1);
        window.crypto.getRandomValues(arr);
        j = arr[0] % (i + 1);
      } else {
        j = Math.floor(Math.random() * (i + 1));
      }
      [cards[i], cards[j]] = [cards[j], cards[i]];
    }
    return cards;
  }

  function drawCard() {
    if (state.shoe.length < 20) {
      state.shoe = buildShoe(6);
    }
    return state.shoe.pop();
  }

  function scoreHand(hand) {
    let total = 0;
    let aces = 0;
    for (const c of hand) {
      if (c.rank === 'A') {
        aces += 1;
        total += 11;
      } else if (['K', 'Q', 'J'].includes(c.rank)) {
        total += 10;
      } else {
        total += Number(c.rank);
      }
    }
    while (total > 21 && aces > 0) {
      total -= 10;
      aces -= 1;
    }
    return { total, isSoft: aces > 0 };
  }

  function renderCard(card, hidden = false) {
    const el = document.createElement('div');
    if (hidden) {
      el.className = 'playing-card back';
      el.textContent = '♠';
      return el;
    }
    const isRed = card.suit === '♥' || card.suit === '♦';
    el.className = `playing-card ${isRed ? 'red' : ''}`;
    el.innerHTML = `
      <span class="card-corner">${card.rank}${card.suit}</span>
      <span class="card-suit-center">${card.suit}</span>
      <span class="card-corner bottom">${card.rank}${card.suit}</span>
    `;
    return el;
  }

  function updateHeader() {
    playerBadge.textContent = state.playerName;
    bankrollBadge.textContent = `${state.bankroll.toLocaleString()} pts`;
    statsBadge.textContent = `Wins: ${state.wins} / ${state.handsPlayed}`;
    currentBetEl.textContent = state.currentBet.toLocaleString();
  }

  function renderHands() {
    dealerCardsEl.innerHTML = '';
    state.dealerHand.forEach((c, idx) => {
      const hideHole = !state.dealerRevealed && idx === 1;
      dealerCardsEl.appendChild(renderCard(c, hideHole));
    });

    playerCardsEl.innerHTML = '';
    state.playerHand.forEach((c) => {
      playerCardsEl.appendChild(renderCard(c, false));
    });

    if (state.playerHand.length === 0) {
      playerScoreEl.textContent = '—';
      dealerScoreEl.textContent = '—';
      return;
    }

    const pScore = scoreHand(state.playerHand);
    playerScoreEl.textContent = pScore.isSoft ? `${pScore.total} (Soft)` : `${pScore.total}`;

    if (state.dealerRevealed) {
      const dScore = scoreHand(state.dealerHand);
      dealerScoreEl.textContent = `${dScore.total}`;
    } else {
      const visibleScore = scoreHand([state.dealerHand[0]]);
      dealerScoreEl.textContent = `${visibleScore.total} + ?`;
    }
  }

  function setControlsMode(inRound) {
    bettingControls.classList.toggle('hidden', inRound);
    playControls.classList.toggle('hidden', !inRound);
    doubleBtn.disabled =
      !inRound || state.playerHand.length !== 2 || state.bankroll < state.currentBet;
  }

  function finishRound(message, payout) {
    state.inRound = false;
    state.dealerRevealed = true;
    state.handsPlayed += 1;
    state.bankroll += payout;
    resultBannerEl.textContent = message;
    renderHands();
    updateHeader();
    setControlsMode(false);
  }

  function startRound() {
    const bet = Math.floor(Number(betInput.value) || 0);
    if (bet <= 0) {
      resultBannerEl.textContent = 'Enter a valid bet amount.';
      return;
    }
    if (bet > state.bankroll) {
      resultBannerEl.textContent = `Not enough points (available: ${state.bankroll} pts).`;
      return;
    }

    state.bankroll -= bet;
    state.currentBet = bet;
    state.inRound = true;
    state.dealerRevealed = false;
    state.playerHand = [drawCard(), drawCard()];
    state.dealerHand = [drawCard(), drawCard()];

    const pScore = scoreHand(state.playerHand).total;
    const dScore = scoreHand(state.dealerHand).total;

    // Check natural Blackjacks
    if (pScore === 21 || dScore === 21) {
      if (pScore === 21 && dScore === 21) {
        finishRound(`PUSH — Both have Blackjack (${bet} pts returned)`, bet);
      } else if (pScore === 21) {
        const winPayout = Math.floor(bet * 2.5);
        state.wins += 1;
        finishRound(`♠ BLACKJACK! Won +${winPayout - bet} pts`, winPayout);
      } else {
        finishRound(`Dealer has Blackjack — Lost ${bet} pts`, 0);
      }
      return;
    }

    resultBannerEl.textContent = 'Hit, Stand, or Double Down';
    renderHands();
    updateHeader();
    setControlsMode(true);
  }

  function dealerPlayAndResolve() {
    state.dealerRevealed = true;
    while (scoreHand(state.dealerHand).total < 17) {
      state.dealerHand.push(drawCard());
    }

    const pTotal = scoreHand(state.playerHand).total;
    const dTotal = scoreHand(state.dealerHand).total;
    const bet = state.currentBet;

    if (dTotal > 21) {
      state.wins += 1;
      finishRound(`Dealer Busted (${dTotal})! You won +${bet} pts`, bet * 2);
    } else if (pTotal > dTotal) {
      state.wins += 1;
      finishRound(`You Win (${pTotal} vs ${dTotal})! +${bet} pts`, bet * 2);
    } else if (pTotal < dTotal) {
      finishRound(`Dealer Wins (${dTotal} vs ${pTotal})`, 0);
    } else {
      finishRound(`PUSH (${pTotal} vs ${dTotal}) — Bet returned`, bet);
    }
  }

  blackjackForm.addEventListener('submit', (e) => {
    e.preventDefault();
    state.playerName = document.getElementById('bj-name').value.trim() || 'Player';
    state.startingPoints = Math.max(100, Number(document.getElementById('bj-starting-points').value) || 1000);
    state.bankroll = state.startingPoints;
    state.currentBet = 0;
    state.handsPlayed = 0;
    state.wins = 0;
    state.playerHand = [];
    state.dealerHand = [];
    state.inRound = false;
    state.shoe = buildShoe(6);

    authView.classList.add('hidden');
    blackjackView.classList.remove('hidden');
    resultBannerEl.textContent = 'Place your bet to deal';
    renderHands();
    updateHeader();
    setControlsMode(false);
  });

  document.querySelectorAll('.bj-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      betInput.value = btn.dataset.bet;
    });
  });

  dealBtn.addEventListener('click', startRound);
  betInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      startRound();
    }
  });

  hitBtn.addEventListener('click', () => {
    if (!state.inRound) return;
    state.playerHand.push(drawCard());
    const pTotal = scoreHand(state.playerHand).total;
    if (pTotal > 21) {
      finishRound(`BUST (${pTotal}) — Lost ${state.currentBet} pts`, 0);
    } else if (pTotal === 21) {
      dealerPlayAndResolve();
    } else {
      renderHands();
      setControlsMode(true);
    }
  });

  standBtn.addEventListener('click', () => {
    if (!state.inRound) return;
    dealerPlayAndResolve();
  });

  doubleBtn.addEventListener('click', () => {
    if (!state.inRound || state.playerHand.length !== 2) return;
    if (state.bankroll < state.currentBet) return;
    state.bankroll -= state.currentBet;
    state.currentBet *= 2;
    state.playerHand.push(drawCard());
    updateHeader();

    const pTotal = scoreHand(state.playerHand).total;
    if (pTotal > 21) {
      finishRound(`BUST on Double (${pTotal}) — Lost ${state.currentBet} pts`, 0);
    } else {
      dealerPlayAndResolve();
    }
  });

  resetBankrollBtn.addEventListener('click', () => {
    if (state.inRound) return;
    state.bankroll = state.startingPoints;
    state.currentBet = 0;
    resultBannerEl.textContent = `Points reset to ${state.startingPoints.toLocaleString()} pts`;
    updateHeader();
  });

  backBtn.addEventListener('click', () => {
    blackjackView.classList.add('hidden');
    authView.classList.remove('hidden');
  });
})();
