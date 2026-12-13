const socket = io();

const SESSION_KEY = 'felt_points_session';

let myPlayerId = null;
let currentState = null;
let selectedWinnersByPot = [];
let timerInterval = null;
let lastTurnKey = null;

// DOM Elements
const toastEl = document.getElementById('toast');
const authView = document.getElementById('auth-view');
const tableView = document.getElementById('table-view');

const tabCreate = document.getElementById('tab-create');
const tabJoin = document.getElementById('tab-join');
const tabBlackjack = document.getElementById('tab-blackjack');
const createForm = document.getElementById('create-form');
const joinForm = document.getElementById('join-form');
const blackjackForm = document.getElementById('blackjack-form');

const roomTitleBadge = document.getElementById('room-title-badge');
const handBadge = document.getElementById('hand-badge');
const blindsBadge = document.getElementById('blinds-badge');
const btnUndo = document.getElementById('btn-undo');
const btnLeave = document.getElementById('btn-leave');

const streetPill = document.getElementById('street-pill');
const potAmount = document.getElementById('pot-amount');
const centerBanner = document.getElementById('center-banner');
const seatsContainer = document.getElementById('seats-container');

const dealerPanel = document.getElementById('dealer-panel');
const dealerLobbyControls = document.getElementById('dealer-lobby-controls');
const dealerShowdownControls = document.getElementById('dealer-showdown-controls');
const dealerActiveHint = document.getElementById('dealer-active-hint');
const seatOrderList = document.getElementById('seat-order-list');
const btnStartHand = document.getElementById('btn-start-hand');
const btnResetTable = document.getElementById('btn-reset-table');
const showdownPotsList = document.getElementById('showdown-pots-list');
const btnAwardPots = document.getElementById('btn-award-pots');
const leaderboardList = document.getElementById('leaderboard-list');
const tableLogs = document.getElementById('table-logs');

const actionBar = document.getElementById('action-bar');
const actionTimerText = document.getElementById('action-timer-text');
const btnFold = document.getElementById('btn-fold');
const btnCheckCall = document.getElementById('btn-check-call');
const btnAllIn = document.getElementById('btn-allin');
const raiseSlider = document.getElementById('raise-slider');
const raiseInput = document.getElementById('raise-input');
const btnRaise = document.getElementById('btn-raise');

function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.remove('hidden');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => toastEl.classList.add('hidden'), 3500);
}

function saveSession(data) {
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(data));
}

function loadSession() {
  try {
    return JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null');
  } catch {
    return null;
  }
}

function clearSession() {
  sessionStorage.removeItem(SESSION_KEY);
}

// Auth tabs
function switchAuthTab(mode) {
  tabCreate.classList.toggle('active', mode === 'create');
  tabJoin.classList.toggle('active', mode === 'join');
  tabBlackjack.classList.toggle('active', mode === 'blackjack');
  createForm.classList.toggle('hidden', mode !== 'create');
  joinForm.classList.toggle('hidden', mode !== 'join');
  blackjackForm.classList.toggle('hidden', mode !== 'blackjack');
}

tabCreate.addEventListener('click', () => switchAuthTab('create'));
tabJoin.addEventListener('click', () => switchAuthTab('join'));
tabBlackjack.addEventListener('click', () => switchAuthTab('blackjack'));

// Create Room
createForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const playerName = document.getElementById('create-name').value.trim();
  const roomName = document.getElementById('create-room').value.trim();
  const password = document.getElementById('create-pass').value;
  const startingPoints = Number(document.getElementById('create-points').value);
  const smallBlind = Number(document.getElementById('create-sb').value);
  const bigBlind = Number(document.getElementById('create-bb').value);
  const turnTimerSeconds = Number(document.getElementById('create-timer').value);

  socket.emit(
    'room:create',
    {
      playerName,
      roomName,
      password,
      settings: { startingPoints, smallBlind, bigBlind, turnTimerSeconds },
    },
    (res) => {
      if (res?.error) return showToast(res.error);
      myPlayerId = res.playerId;
      saveSession({
        roomName: res.roomName,
        password,
        token: res.token,
        playerName,
      });
      enterTableView();
    }
  );
});

// Join Room
joinForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const playerName = document.getElementById('join-name').value.trim();
  const roomName = document.getElementById('join-room').value.trim();
  const password = document.getElementById('join-pass').value;

  socket.emit('room:join', { playerName, roomName, password }, (res) => {
    if (res?.error) return showToast(res.error);
    myPlayerId = res.playerId;
    saveSession({
      roomName: res.roomName,
      password,
      token: res.token,
      playerName,
    });
    enterTableView();
  });
});

btnLeave.addEventListener('click', () => {
  clearSession();
  window.location.reload();
});

btnUndo.addEventListener('click', () => {
  socket.emit('dealer:undo', null, (res) => {
    if (res?.error) showToast(res.error);
  });
});

btnStartHand.addEventListener('click', () => {
  socket.emit('dealer:start_hand', null, (res) => {
    if (res?.error) showToast(res.error);
  });
});

btnResetTable.addEventListener('click', () => {
  socket.emit('dealer:reset_table', null, (res) => {
    if (res?.error) showToast(res.error);
  });
});

btnAwardPots.addEventListener('click', () => {
  socket.emit('dealer:resolve_showdown', selectedWinnersByPot, (res) => {
    if (res?.error) showToast(res.error);
  });
});

// Betting Actions
btnFold.addEventListener('click', () => sendAction({ type: 'fold' }));
btnAllIn.addEventListener('click', () => sendAction({ type: 'allin' }));

btnCheckCall.addEventListener('click', () => {
  if (!currentState) return;
  const me = currentState.players.find((p) => p.id === myPlayerId);
  if (!me) return;
  const toCall = Math.max(0, currentState.currentHighestBet - me.currentBet);
  sendAction({ type: toCall > 0 ? 'call' : 'check' });
});

raiseSlider.addEventListener('input', () => {
  raiseInput.value = raiseSlider.value;
});

raiseInput.addEventListener('input', () => {
  const val = Number(raiseInput.value);
  const min = Number(raiseSlider.min);
  const max = Number(raiseSlider.max);
  if (Number.isFinite(val) && val >= min && val <= max) {
    raiseSlider.value = val;
  }
});

raiseInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    btnRaise.click();
  }
});

document.querySelectorAll('.btn-chip').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (!currentState) return;
    const me = currentState.players.find((p) => p.id === myPlayerId);
    if (!me) return;

    const minTarget = Number(raiseSlider.min);
    const maxTarget = Number(raiseSlider.max);
    const preset = btn.dataset.preset;
    let val = minTarget;

    if (preset === 'half') {
      val = Math.max(minTarget, currentState.currentHighestBet + Math.floor(currentState.pot / 2));
    } else if (preset === 'pot') {
      val = Math.max(minTarget, currentState.currentHighestBet + currentState.pot);
    }

    val = Math.min(maxTarget, Math.max(minTarget, val));
    raiseSlider.value = val;
    raiseInput.value = val;
  });
});

btnRaise.addEventListener('click', () => {
  const amount = Number(raiseInput.value);
  const type = currentState && currentState.currentHighestBet > 0 ? 'raise' : 'bet';
  sendAction({ type, amount });
});

function sendAction(action) {
  socket.emit('player:action', action, (res) => {
    if (res?.error) showToast(res.error);
  });
}

function enterTableView() {
  authView.classList.add('hidden');
  tableView.classList.remove('hidden');
}

// Reconnect on page refresh if session exists
socket.on('connect', () => {
  const sess = loadSession();
  if (sess && sess.token && !myPlayerId) {
    socket.emit(
      'room:join',
      {
        playerName: sess.playerName,
        roomName: sess.roomName,
        password: sess.password,
        token: sess.token,
      },
      (res) => {
        if (res?.ok) {
          myPlayerId = res.playerId;
          enterTableView();
        } else {
          clearSession();
        }
      }
    );
  }
});

socket.on('room:state', (state) => {
  currentState = state;
  renderState(state);
});

function renderState(state) {
  const isDealer = state.hostId === myPlayerId;
  const me = state.players.find((p) => p.id === myPlayerId);

  // Top bar
  roomTitleBadge.textContent = state.roomName;
  handBadge.textContent = state.handNumber > 0 ? `Hand #${state.handNumber}` : 'Lobby';
  const timerStr =
    state.settings.turnTimerSeconds > 0 ? ` • ${state.settings.turnTimerSeconds}s` : '';
  blindsBadge.textContent = `Blinds ${state.settings.smallBlind}/${state.settings.bigBlind}${timerStr}`;
  btnUndo.classList.toggle('hidden', !(isDealer && state.canUndo));

  // Center table
  const phaseLabels = {
    lobby: 'WAITING IN LOBBY',
    preflop: 'PRE-FLOP',
    flop: 'FLOP',
    turn: 'TURN',
    river: 'RIVER',
    showdown: 'SHOWDOWN',
    between_hands: 'HAND COMPLETE',
    gameover: 'TOURNAMENT WINNER',
  };
  streetPill.textContent = phaseLabels[state.phase] || state.phase.toUpperCase();
  potAmount.textContent = state.pot.toLocaleString();

  if (state.phase === 'gameover' && state.winnerName) {
    centerBanner.textContent = `🏆 ${state.winnerName} wins the entire table!`;
    centerBanner.classList.remove('hidden');
  } else if (state.lastWinnerBanner && state.phase === 'between_hands') {
    centerBanner.textContent = `🏆 ${state.lastWinnerBanner}`;
    centerBanner.classList.remove('hidden');
  } else {
    centerBanner.classList.add('hidden');
  }

  // Render seats
  renderSeats(state);

  // Render Dealer Controls
  renderDealerControls(state, isDealer);

  // Render Action Bar
  renderActionBar(state, me);

  // Render Leaderboard
  renderLeaderboard(state);

  // Render Logs
  tableLogs.innerHTML = state.logs.map((line) => `<li>${escapeHtml(line)}</li>`).join('');

  // Live timer updates
  startTimerLoop(state);
}

function renderSeats(state) {
  seatsContainer.innerHTML = '';
  state.players.forEach((p) => {
    const card = document.createElement('div');
    card.className = 'seat-card';
    if (p.id === myPlayerId) card.classList.add('is-me');
    if (p.isTurn) card.classList.add('is-turn');
    if (p.folded && !p.busted) card.classList.add('is-folded');
    if (p.busted) card.classList.add('is-busted');

    const badges = [];
    if (p.isHost) badges.push('<span class="pos-badge dealer">DEALER</span>');
    if (p.isDealerBtn) badges.push('<span class="pos-badge btn">BTN</span>');
    if (p.isSB) badges.push('<span class="pos-badge sb">SB</span>');
    if (p.isBB) badges.push('<span class="pos-badge bb">BB</span>');

    let statusHtml = '';
    if (p.busted) {
      statusHtml = '<span class="seat-status busted">BUSTED</span>';
    } else if (p.folded) {
      statusHtml = '<span class="seat-status folded">FOLDED</span>';
    } else if (p.allIn) {
      statusHtml = '<span class="seat-status allin">ALL-IN</span>';
    } else if (!p.connected) {
      statusHtml = '<span class="seat-status busted">OFFLINE</span>';
    }

    const betHtml =
      p.currentBet > 0 ? `<span class="seat-bet-pill">Bet: ${p.currentBet}</span>` : '<span></span>';

    card.innerHTML = `
      <div class="seat-top">
        <span class="seat-name">${escapeHtml(p.name)}${p.id === myPlayerId ? ' (You)' : ''}</span>
        <div class="seat-badges">${badges.join('')}</div>
      </div>
      <div class="seat-stack">${p.points.toLocaleString()} pts</div>
      <div class="seat-meta">
        ${betHtml}
        ${statusHtml}
      </div>
      ${p.isTurn && state.turnDeadline ? '<div class="seat-timer-bar" data-timer-bar></div>' : ''}
    `;
    seatsContainer.appendChild(card);
  });
}

function renderDealerControls(state, isDealer) {
  dealerPanel.classList.toggle('hidden', !isDealer);
  if (!isDealer) return;

  const isBetween =
    state.phase === 'lobby' || state.phase === 'between_hands' || state.phase === 'gameover';
  const isShowdown = state.phase === 'showdown';
  const isActive = ['preflop', 'flop', 'turn', 'river'].includes(state.phase);

  dealerLobbyControls.classList.toggle('hidden', !isBetween);
  dealerShowdownControls.classList.toggle('hidden', !isShowdown);
  dealerActiveHint.classList.toggle('hidden', !isActive);

  if (isBetween) {
    btnStartHand.textContent = `Deal Hand #${state.handNumber + 1}`;
    const activeCount = state.players.filter((p) => !p.busted && p.points > 0).length;
    btnStartHand.disabled = activeCount < 2 || state.phase === 'gameover';
    btnStartHand.classList.toggle('hidden', state.phase === 'gameover');
    btnResetTable.classList.toggle(
      'hidden',
      !(state.phase === 'between_hands' || state.phase === 'gameover')
    );

    seatOrderList.innerHTML = '';
    state.players.forEach((p, idx) => {
      const row = document.createElement('div');
      row.className = 'seat-order-item';
      row.innerHTML = `
        <span>${idx + 1}. ${escapeHtml(p.name)} (${p.points} pts)</span>
        <div class="seat-order-btns">
          <button type="button" data-move="up" data-idx="${idx}" ${idx === 0 ? 'disabled' : ''}>▲</button>
          <button type="button" data-move="down" data-idx="${idx}" ${
            idx === state.players.length - 1 ? 'disabled' : ''
          }>▼</button>
        </div>
      `;
      seatOrderList.appendChild(row);
    });

    seatOrderList.querySelectorAll('button[data-move]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.idx);
        const dir = btn.dataset.move === 'up' ? -1 : 1;
        const ids = state.players.map((p) => p.id);
        const targetIdx = idx + dir;
        if (targetIdx < 0 || targetIdx >= ids.length) return;
        [ids[idx], ids[targetIdx]] = [ids[targetIdx], ids[idx]];
        socket.emit('dealer:reorder', ids, (res) => {
          if (res?.error) showToast(res.error);
        });
      });
    });
  }

  if (isShowdown) {
    // Initialize selection array if pot count changed
    if (selectedWinnersByPot.length !== state.showdownPots.length) {
      selectedWinnersByPot = state.showdownPots.map(() => []);
    }
    showdownPotsList.innerHTML = '';
    state.showdownPots.forEach((pot, potIdx) => {
      const box = document.createElement('div');
      box.className = 'showdown-pot-box';
      const title =
        state.showdownPots.length === 1
          ? `Main Pot: ${pot.amount.toLocaleString()} pts`
          : `${potIdx === 0 ? 'Main Pot' : `Side Pot #${potIdx}`}: ${pot.amount.toLocaleString()} pts`;

      const chipsHtml = pot.eligiblePlayerIds
        .map((pid) => {
          const pl = state.players.find((x) => x.id === pid);
          const selected = selectedWinnersByPot[potIdx]?.includes(pid);
          return `<button type="button" class="winner-pick-btn ${
            selected ? 'selected' : ''
          }" data-pot="${potIdx}" data-pid="${pid}">${escapeHtml(pl?.name || 'Player')}</button>`;
        })
        .join('');

      box.innerHTML = `
        <div class="showdown-pot-title">${title}</div>
        <div class="winner-chips">${chipsHtml}</div>
      `;
      showdownPotsList.appendChild(box);
    });

    showdownPotsList.querySelectorAll('.winner-pick-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const potIdx = Number(btn.dataset.pot);
        const pid = btn.dataset.pid;
        const arr = selectedWinnersByPot[potIdx] || [];
        const existingIdx = arr.indexOf(pid);
        if (existingIdx >= 0) {
          arr.splice(existingIdx, 1);
        } else {
          arr.push(pid);
        }
        selectedWinnersByPot[potIdx] = arr;
        renderDealerControls(currentState, true);
      });
    });
  } else {
    selectedWinnersByPot = [];
  }
}

function renderActionBar(state, me) {
  const isMyTurn = Boolean(me && me.isTurn && ['preflop', 'flop', 'turn', 'river'].includes(state.phase));
  actionBar.classList.toggle('hidden', !isMyTurn);
  if (!isMyTurn) {
    lastTurnKey = null;
    return;
  }

  const toCall = Math.max(0, state.currentHighestBet - me.currentBet);
  if (toCall === 0) {
    btnCheckCall.textContent = 'Check';
  } else if (toCall >= me.points) {
    btnCheckCall.textContent = `Call All-In (${me.points})`;
  } else {
    btnCheckCall.textContent = `Call ${toCall}`;
  }

  const maxBet = me.currentBet + me.points;
  const minBet = Math.min(maxBet, state.currentHighestBet + state.minRaise);
  const canRaise = maxBet > state.currentHighestBet;

  raiseSlider.disabled = !canRaise;
  raiseInput.disabled = !canRaise;
  btnRaise.disabled = !canRaise;

  if (canRaise) {
    const turnKey = `${state.handNumber}-${state.phase}-${state.turnIndex}-${state.currentHighestBet}`;
    raiseSlider.min = minBet;
    raiseSlider.max = maxBet;
    if (lastTurnKey !== turnKey) {
      raiseSlider.value = minBet;
      raiseInput.value = minBet;
      lastTurnKey = turnKey;
    }
    btnRaise.textContent = state.currentHighestBet > 0 ? 'Raise' : 'Bet';
  }
}

function renderLeaderboard(state) {
  const sorted = [...state.players].sort((a, b) => {
    if ((b.totalWon || 0) !== (a.totalWon || 0)) {
      return (b.totalWon || 0) - (a.totalWon || 0);
    }
    return (b.handsWon || 0) - (a.handsWon || 0);
  });

  leaderboardList.innerHTML = sorted
    .map((p, idx) => {
      const topClass = idx === 0 && (p.totalWon || 0) > 0 ? 'top-1' : '';
      return `
        <li class="leaderboard-item ${topClass}">
          <div class="lb-left">
            <span class="lb-rank">#${idx + 1}</span>
            <span class="lb-name">${escapeHtml(p.name)}${p.id === myPlayerId ? ' (You)' : ''}</span>
          </div>
          <div class="lb-stats">
            <span class="lb-won">${(p.totalWon || 0).toLocaleString()} pts</span>
            <span class="lb-hands">${p.handsWon || 0} ${p.handsWon === 1 ? 'win' : 'wins'}</span>
          </div>
        </li>
      `;
    })
    .join('');
}

function startTimerLoop(state) {
  clearInterval(timerInterval);
  if (!state.turnDeadline || !state.settings.turnTimerSeconds) {
    actionTimerText.textContent = '';
    return;
  }

  const totalMs = state.settings.turnTimerSeconds * 1000;
  const update = () => {
    const remainingMs = Math.max(0, state.turnDeadline - Date.now());
    const secs = Math.ceil(remainingMs / 1000);
    const pct = Math.max(0, Math.min(100, (remainingMs / totalMs) * 100));

    actionTimerText.textContent = `${secs}s`;
    const bar = document.querySelector('[data-timer-bar]');
    if (bar) {
      bar.style.width = `${pct}%`;
    }
  };

  update();
  timerInterval = setInterval(update, 250);
}

function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
