/**
 * Pure poker betting & turn state machine for Felt & Points.
 * Tracks virtual points, blinds, turns, side pots, and showdown resolution
 * without tracking any cards.
 */

const STREETS = ['preflop', 'flop', 'turn', 'river', 'showdown'];

/**
 * Create a new room state object.
 */
function createRoomState({ roomName, password, hostPlayer, settings }) {
  const startingPoints = Math.max(100, Number(settings.startingPoints) || 1000);
  const smallBlind = Math.max(1, Number(settings.smallBlind) || 10);
  const bigBlind = Math.max(smallBlind * 2, Number(settings.bigBlind) || smallBlind * 2);
  const turnTimerSeconds = Math.max(0, Number(settings.turnTimerSeconds) || 0);

  return {
    roomName,
    password,
    hostId: hostPlayer.id,
    settings: {
      startingPoints,
      smallBlind,
      bigBlind,
      turnTimerSeconds,
    },
    phase: 'lobby', // 'lobby' | 'preflop' | 'flop' | 'turn' | 'river' | 'showdown' | 'between_hands' | 'gameover'
    players: [
      {
        id: hostPlayer.id,
        name: hostPlayer.name,
        token: hostPlayer.token,
        points: startingPoints,
        totalWon: 0,
        handsWon: 0,
        connected: true,
        isHost: true,
        busted: false,
        folded: false,
        allIn: false,
        currentBet: 0,
        totalBetThisHand: 0,
        hasActedThisRound: false,
      },
    ],
    dealerIndex: -1,
    sbIndex: -1,
    bbIndex: -1,
    turnIndex: -1,
    turnDeadline: null,
    pot: 0,
    currentHighestBet: 0,
    minRaise: bigBlind,
    handNumber: 0,
    showdownPots: [],
    lastWinnerBanner: null,
    winnerId: null,
    winnerName: null,
    logs: [`${hostPlayer.name} created room "${roomName}" (${startingPoints} pts each)`],
    undoStack: [],
  };
}

function addLog(room, message) {
  room.logs.unshift(message);
  if (room.logs.length > 15) {
    room.logs.length = 15;
  }
}

function saveUndoSnapshot(room) {
  const snapshot = JSON.parse(
    JSON.stringify({
      phase: room.phase,
      players: room.players,
      dealerIndex: room.dealerIndex,
      sbIndex: room.sbIndex,
      bbIndex: room.bbIndex,
      turnIndex: room.turnIndex,
      pot: room.pot,
      currentHighestBet: room.currentHighestBet,
      minRaise: room.minRaise,
      showdownPots: room.showdownPots,
      logs: room.logs,
    })
  );
  room.undoStack.push(snapshot);
  if (room.undoStack.length > 20) {
    room.undoStack.shift();
  }
}

function undoLastAction(room) {
  if (!room.undoStack.length) {
    return { error: 'Nothing to undo' };
  }
  const snap = room.undoStack.pop();
  Object.assign(room, snap);
  room.turnDeadline =
    room.turnIndex >= 0 && room.settings.turnTimerSeconds > 0
      ? Date.now() + room.settings.turnTimerSeconds * 1000
      : null;
  addLog(room, 'Dealer undid the last action');
  return { ok: true };
}

/**
 * Find the next player index clockwise matching a predicate.
 */
function findNextIndex(players, fromIndex, predicate) {
  const n = players.length;
  for (let step = 1; step <= n; step++) {
    const idx = (fromIndex + step) % n;
    if (predicate(players[idx], idx)) {
      return idx;
    }
  }
  return -1;
}

function getActivePlayers(room) {
  return room.players.filter((p) => !p.busted);
}

function getInHandPlayers(room) {
  return room.players.filter((p) => !p.busted && !p.folded);
}

/**
 * Reorder players (allowed in lobby or between hands).
 */
function reorderSeats(room, orderedPlayerIds) {
  if (room.phase !== 'lobby' && room.phase !== 'between_hands') {
    return { error: 'Seats can only be reordered between hands' };
  }
  if (orderedPlayerIds.length !== room.players.length) {
    return { error: 'Invalid player list' };
  }
  const byId = new Map(room.players.map((p) => [p.id, p]));
  const nextPlayers = [];
  for (const id of orderedPlayerIds) {
    const p = byId.get(id);
    if (!p) return { error: 'Unknown player in seat order' };
    nextPlayers.push(p);
  }
  const prevDealerId = room.dealerIndex >= 0 ? room.players[room.dealerIndex]?.id : null;
  room.players = nextPlayers;
  if (prevDealerId) {
    room.dealerIndex = room.players.findIndex((p) => p.id === prevDealerId);
  }
  addLog(room, 'Dealer updated the seat arrangement');
  return { ok: true };
}

/**
 * Post a blind or bet for a player, handling all-in if short-stacked.
 */
function commitChips(room, player, amount) {
  const actual = Math.min(player.points, Math.max(0, amount));
  player.points -= actual;
  player.currentBet += actual;
  player.totalBetThisHand += actual;
  room.pot += actual;
  if (player.points === 0) {
    player.allIn = true;
  }
  return actual;
}

/**
 * Start a new hand: rotate button, post blinds, set first turn.
 */
function startHand(room) {
  if (room.phase !== 'lobby' && room.phase !== 'between_hands') {
    return { error: 'A hand is already in progress' };
  }

  // Mark anyone with 0 points as busted (no rebuys)
  for (const p of room.players) {
    if (p.points <= 0) {
      p.busted = true;
    }
    p.folded = p.busted;
    p.allIn = false;
    p.currentBet = 0;
    p.totalBetThisHand = 0;
    p.hasActedThisRound = false;
  }

  const active = getActivePlayers(room);
  if (active.length < 2) {
    if (active.length === 1) {
      room.phase = 'gameover';
      room.winnerId = active[0].id;
      room.winnerName = active[0].name;
      room.turnIndex = -1;
      room.turnDeadline = null;
      addLog(room, `${active[0].name} wins the table!`);
      return { ok: true };
    }
    return { error: 'Need at least 2 players with points to start' };
  }

  room.handNumber += 1;
  room.pot = 0;
  room.currentHighestBet = 0;
  room.minRaise = room.settings.bigBlind;
  room.showdownPots = [];
  room.lastWinnerBanner = null;
  room.undoStack = [];

  // Rotate dealer button among non-busted players
  room.dealerIndex = findNextIndex(
    room.players,
    room.dealerIndex < 0 ? room.players.length - 1 : room.dealerIndex,
    (p) => !p.busted
  );

  const isHeadsUp = active.length === 2;
  if (isHeadsUp) {
    room.sbIndex = room.dealerIndex;
    room.bbIndex = findNextIndex(room.players, room.sbIndex, (p) => !p.busted);
  } else {
    room.sbIndex = findNextIndex(room.players, room.dealerIndex, (p) => !p.busted);
    room.bbIndex = findNextIndex(room.players, room.sbIndex, (p) => !p.busted);
  }

  const sbPlayer = room.players[room.sbIndex];
  const bbPlayer = room.players[room.bbIndex];

  const sbPosted = commitChips(room, sbPlayer, room.settings.smallBlind);
  const bbPosted = commitChips(room, bbPlayer, room.settings.bigBlind);
  room.currentHighestBet = Math.max(sbPosted, bbPosted);
  room.phase = 'preflop';

  addLog(
    room,
    `Hand #${room.handNumber} started — ${sbPlayer.name} posts SB (${sbPosted}), ${bbPlayer.name} posts BB (${bbPosted})`
  );

  // First to act preflop: left of BB (in heads-up, that's SB/BTN)
  const firstTurn = findNextIndex(
    room.players,
    room.bbIndex,
    (p) => !p.busted && !p.folded && !p.allIn
  );

  if (firstTurn === -1 || getNonAllInCount(room) <= 1 && allBetsMatched(room)) {
    enterShowdown(room);
  } else {
    setTurn(room, firstTurn);
  }

  return { ok: true };
}

function getNonAllInCount(room) {
  return room.players.filter((p) => !p.busted && !p.folded && !p.allIn).length;
}

function allBetsMatched(room) {
  return room.players.every(
    (p) =>
      p.busted ||
      p.folded ||
      p.allIn ||
      (p.hasActedThisRound && p.currentBet === room.currentHighestBet)
  );
}

function setTurn(room, index) {
  room.turnIndex = index;
  room.turnDeadline =
    index >= 0 && room.settings.turnTimerSeconds > 0
      ? Date.now() + room.settings.turnTimerSeconds * 1000
      : null;
}

/**
 * Build main pot + side pots from totalBetThisHand (including folded dead money).
 */
function calculateSidePots(room) {
  const contributors = room.players.filter((p) => p.totalBetThisHand > 0);
  const levels = [...new Set(contributors.map((p) => p.totalBetThisHand))].sort((a, b) => a - b);

  const rawPots = [];
  let prevLevel = 0;

  for (const level of levels) {
    const slice = level - prevLevel;
    let potAmount = 0;
    const eligiblePlayerIds = [];

    for (const p of contributors) {
      if (p.totalBetThisHand >= level) {
        potAmount += slice;
        if (!p.folded && !p.busted) {
          eligiblePlayerIds.push(p.id);
        }
      }
    }

    if (potAmount > 0 && eligiblePlayerIds.length > 0) {
      rawPots.push({ amount: potAmount, eligiblePlayerIds });
    }
    prevLevel = level;
  }

  // Merge consecutive pots with identical eligible players
  const merged = [];
  for (const pot of rawPots) {
    const key = pot.eligiblePlayerIds.slice().sort().join(',');
    const last = merged[merged.length - 1];
    if (last && last.eligiblePlayerIds.slice().sort().join(',') === key) {
      last.amount += pot.amount;
    } else {
      merged.push(pot);
    }
  }

  return merged;
}

function enterShowdown(room) {
  room.phase = 'showdown';
  room.turnIndex = -1;
  room.turnDeadline = null;
  room.showdownPots = calculateSidePots(room);
  addLog(room, `Showdown! Pot is ${room.pot} pts — Dealer selects winner(s)`);
}

function advanceStreetOrShowdown(room) {
  const currentIdx = STREETS.indexOf(room.phase);
  const nextStreet = STREETS[currentIdx + 1];

  if (!nextStreet || nextStreet === 'showdown') {
    enterShowdown(room);
    return;
  }

  // Reset per-street betting state
  for (const p of room.players) {
    p.currentBet = 0;
    p.hasActedThisRound = false;
  }
  room.currentHighestBet = 0;
  room.minRaise = room.settings.bigBlind;
  room.phase = nextStreet;

  addLog(room, `--- ${nextStreet.toUpperCase()} (Pot: ${room.pot} pts) ---`);

  // If 0 or 1 players can still bet, skip straight to showdown
  if (getNonAllInCount(room) <= 1) {
    enterShowdown(room);
    return;
  }

  const firstTurn = findNextIndex(
    room.players,
    room.dealerIndex,
    (p) => !p.busted && !p.folded && !p.allIn
  );
  setTurn(room, firstTurn);
}

/**
 * Handle a player's betting action.
 */
function handleAction(room, playerId, { type, amount }) {
  if (!['preflop', 'flop', 'turn', 'river'].includes(room.phase)) {
    return { error: 'Not in an active betting round' };
  }
  const currentPlayer = room.players[room.turnIndex];
  if (!currentPlayer || currentPlayer.id !== playerId) {
    return { error: 'It is not your turn' };
  }

  saveUndoSnapshot(room);

  const toCall = Math.max(0, room.currentHighestBet - currentPlayer.currentBet);

  if (type === 'fold') {
    currentPlayer.folded = true;
    currentPlayer.hasActedThisRound = true;
    addLog(room, `${currentPlayer.name} folded`);

    const remaining = getInHandPlayers(room);
    if (remaining.length === 1) {
      const winner = remaining[0];
      winner.points += room.pot;
      winner.totalWon = (winner.totalWon || 0) + room.pot;
      winner.handsWon = (winner.handsWon || 0) + 1;
      room.lastWinnerBanner = `${winner.name} won ${room.pot} pts (everyone else folded)`;
      addLog(room, room.lastWinnerBanner);
      finalizeHand(room);
      return { ok: true };
    }
  } else if (type === 'check') {
    if (toCall > 0) {
      room.undoStack.pop();
      return { error: `Cannot check — must call ${toCall} or fold` };
    }
    currentPlayer.hasActedThisRound = true;
    addLog(room, `${currentPlayer.name} checked`);
  } else if (type === 'call') {
    if (toCall <= 0) {
      room.undoStack.pop();
      return { error: 'Nothing to call — you can check' };
    }
    const paid = commitChips(room, currentPlayer, toCall);
    currentPlayer.hasActedThisRound = true;
    addLog(
      room,
      `${currentPlayer.name} called ${paid}${currentPlayer.allIn ? ' (All-In)' : ''}`
    );
  } else if (type === 'bet' || type === 'raise') {
    const targetBet = Math.floor(Number(amount) || 0);
    const maxPossibleBet = currentPlayer.currentBet + currentPlayer.points;

    if (targetBet <= room.currentHighestBet) {
      room.undoStack.pop();
      return { error: `Bet must be greater than ${room.currentHighestBet}` };
    }
    if (targetBet > maxPossibleBet) {
      room.undoStack.pop();
      return { error: `Not enough points (max ${maxPossibleBet})` };
    }

    const minTarget = room.currentHighestBet + room.minRaise;
    const isAllIn = targetBet === maxPossibleBet;
    if (targetBet < minTarget && !isAllIn) {
      room.undoStack.pop();
      return { error: `Minimum raise is to ${minTarget}` };
    }

    const raiseIncrement = targetBet - room.currentHighestBet;
    const needed = targetBet - currentPlayer.currentBet;
    commitChips(room, currentPlayer, needed);
    currentPlayer.hasActedThisRound = true;

    const wasOpen = room.currentHighestBet === 0;
    room.currentHighestBet = currentPlayer.currentBet;

    // Full raise re-opens action for other players
    if (raiseIncrement >= room.minRaise) {
      room.minRaise = raiseIncrement;
      for (const p of room.players) {
        if (p.id !== currentPlayer.id && !p.busted && !p.folded && !p.allIn) {
          p.hasActedThisRound = false;
        }
      }
    }

    addLog(
      room,
      `${currentPlayer.name} ${wasOpen ? 'bet' : 'raised to'} ${currentPlayer.currentBet}${
        currentPlayer.allIn ? ' (All-In)' : ''
      }`
    );
  } else if (type === 'allin') {
    const targetBet = currentPlayer.currentBet + currentPlayer.points;
    if (targetBet <= 0) {
      room.undoStack.pop();
      return { error: 'No points left' };
    }
    const prevHighest = room.currentHighestBet;
    commitChips(room, currentPlayer, currentPlayer.points);
    currentPlayer.hasActedThisRound = true;

    if (currentPlayer.currentBet > prevHighest) {
      const raiseIncrement = currentPlayer.currentBet - prevHighest;
      room.currentHighestBet = currentPlayer.currentBet;
      if (raiseIncrement >= room.minRaise) {
        room.minRaise = raiseIncrement;
        for (const p of room.players) {
          if (p.id !== currentPlayer.id && !p.busted && !p.folded && !p.allIn) {
            p.hasActedThisRound = false;
          }
        }
      }
    }
    addLog(room, `${currentPlayer.name} went All-In (${currentPlayer.currentBet})`);
  } else {
    room.undoStack.pop();
    return { error: 'Unknown action' };
  }

  // Check if betting round is complete
  if (allBetsMatched(room)) {
    advanceStreetOrShowdown(room);
  } else {
    const nextIdx = findNextIndex(
      room.players,
      room.turnIndex,
      (p) => !p.busted && !p.folded && !p.allIn
    );
    if (nextIdx === -1) {
      advanceStreetOrShowdown(room);
    } else {
      setTurn(room, nextIdx);
    }
  }

  return { ok: true };
}

/**
 * Resolve showdown: dealer provides winnerIds per pot index.
 * potWinnersMap: Array<Array<string>> matching room.showdownPots indices.
 */
function resolveShowdown(room, potWinnersMap) {
  if (room.phase !== 'showdown') {
    return { error: 'Not currently in showdown' };
  }
  if (!Array.isArray(potWinnersMap) || potWinnersMap.length !== room.showdownPots.length) {
    return { error: 'Please select winner(s) for every pot' };
  }

  const summaries = [];
  for (let i = 0; i < room.showdownPots.length; i++) {
    const pot = room.showdownPots[i];
    const winnerIds = [...new Set(potWinnersMap[i] || [])].filter((id) =>
      pot.eligiblePlayerIds.includes(id)
    );
    if (winnerIds.length === 0) {
      return { error: `Please select at least one eligible winner for Pot #${i + 1}` };
    }

    const share = Math.floor(pot.amount / winnerIds.length);
    let remainder = pot.amount - share * winnerIds.length;

    const names = [];
    for (const id of winnerIds) {
      const player = room.players.find((p) => p.id === id);
      const extra = remainder > 0 ? 1 : 0;
      if (remainder > 0) remainder -= 1;
      const wonAmount = share + extra;
      player.points += wonAmount;
      player.totalWon = (player.totalWon || 0) + wonAmount;
      player.handsWon = (player.handsWon || 0) + 1;
      names.push(player.name);
    }
    summaries.push(`${names.join(' & ')} won ${pot.amount} pts`);
  }

  room.lastWinnerBanner = summaries.join(' • ');
  addLog(room, `Showdown: ${room.lastWinnerBanner}`);
  finalizeHand(room);
  return { ok: true };
}

function finalizeHand(room) {
  room.turnIndex = -1;
  room.turnDeadline = null;
  room.showdownPots = [];
  room.undoStack = [];

  for (const p of room.players) {
    if (p.points <= 0) {
      p.busted = true;
    }
    p.currentBet = 0;
    p.totalBetThisHand = 0;
    p.folded = p.busted;
    p.allIn = false;
    p.hasActedThisRound = false;
  }

  const remainingWithChips = room.players.filter((p) => !p.busted);
  if (remainingWithChips.length <= 1) {
    room.phase = 'gameover';
    if (remainingWithChips.length === 1) {
      room.winnerId = remainingWithChips[0].id;
      room.winnerName = remainingWithChips[0].name;
      addLog(room, `🏆 ${room.winnerName} is the table champion!`);
    }
  } else {
    room.phase = 'between_hands';
  }
}

/**
 * Reset the table back to starting points while preserving leaderboard history.
 */
function resetTable(room) {
  if (room.phase !== 'between_hands' && room.phase !== 'gameover' && room.phase !== 'lobby') {
    return { error: 'Finish the current hand before resetting the table' };
  }

  for (const p of room.players) {
    p.points = room.settings.startingPoints;
    p.busted = false;
    p.folded = false;
    p.allIn = false;
    p.currentBet = 0;
    p.totalBetThisHand = 0;
    p.hasActedThisRound = false;
  }

  room.phase = 'lobby';
  room.dealerIndex = -1;
  room.sbIndex = -1;
  room.bbIndex = -1;
  room.turnIndex = -1;
  room.turnDeadline = null;
  room.pot = 0;
  room.currentHighestBet = 0;
  room.minRaise = room.settings.bigBlind;
  room.handNumber = 0;
  room.showdownPots = [];
  room.lastWinnerBanner = null;
  room.winnerId = null;
  room.winnerName = null;
  room.undoStack = [];

  addLog(
    room,
    `Dealer reset the table — everyone restored to ${room.settings.startingPoints} pts (Leaderboard kept)`
  );
  return { ok: true };
}

/**
 * Sanitize room state for broadcasting to clients (strip password & tokens).
 */
function getPublicRoomState(room) {
  return {
    roomName: room.roomName,
    hostId: room.hostId,
    settings: room.settings,
    phase: room.phase,
    players: room.players.map((p, idx) => ({
      id: p.id,
      name: p.name,
      points: p.points,
      totalWon: p.totalWon || 0,
      handsWon: p.handsWon || 0,
      connected: p.connected,
      isHost: p.isHost,
      busted: p.busted,
      folded: p.folded,
      allIn: p.allIn,
      currentBet: p.currentBet,
      totalBetThisHand: p.totalBetThisHand,
      isDealerBtn: idx === room.dealerIndex,
      isSB: idx === room.sbIndex,
      isBB: idx === room.bbIndex,
      isTurn: idx === room.turnIndex,
    })),
    dealerIndex: room.dealerIndex,
    turnIndex: room.turnIndex,
    turnDeadline: room.turnDeadline,
    pot: room.pot,
    currentHighestBet: room.currentHighestBet,
    minRaise: room.minRaise,
    handNumber: room.handNumber,
    showdownPots: room.showdownPots,
    lastWinnerBanner: room.lastWinnerBanner,
    winnerId: room.winnerId,
    winnerName: room.winnerName,
    logs: room.logs,
    canUndo: room.undoStack.length > 0,
  };
}

module.exports = {
  createRoomState,
  reorderSeats,
  startHand,
  handleAction,
  resolveShowdown,
  undoLastAction,
  resetTable,
  getPublicRoomState,
};
