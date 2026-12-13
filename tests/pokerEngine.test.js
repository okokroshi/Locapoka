const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createRoomState,
  reorderSeats,
  startHand,
  handleAction,
  resolveShowdown,
  undoLastAction,
  resetTable,
} = require('../server/pokerEngine');

function setupThreePlayerRoom(startingPoints = 1000) {
  const room = createRoomState({
    roomName: 'Friday Night',
    password: 'secret',
    hostPlayer: { id: 'p1', name: 'Alice', token: 't1' },
    settings: { startingPoints, smallBlind: 10, bigBlind: 20, turnTimerSeconds: 0 },
  });
  room.players.push(
    {
      id: 'p2',
      name: 'Bob',
      token: 't2',
      points: startingPoints,
      connected: true,
      isHost: false,
      busted: false,
      folded: false,
      allIn: false,
      currentBet: 0,
      totalBetThisHand: 0,
      hasActedThisRound: false,
    },
    {
      id: 'p3',
      name: 'Charlie',
      token: 't3',
      points: startingPoints,
      connected: true,
      isHost: false,
      busted: false,
      folded: false,
      allIn: false,
      currentBet: 0,
      totalBetThisHand: 0,
      hasActedThisRound: false,
    }
  );
  return room;
}

test('blinds, betting round progression, and showdown award', () => {
  const room = setupThreePlayerRoom(1000);
  assert.equal(startHand(room).ok, true);
  assert.equal(room.phase, 'preflop');
  assert.equal(room.pot, 30); // SB 10 + BB 20

  // Dealer=p1 (Alice), SB=p2 (Bob), BB=p3 (Charlie), first turn=p1
  assert.equal(room.players[room.turnIndex].id, 'p1');

  // Alice calls 20, Bob calls 10 more, Charlie checks
  assert.equal(handleAction(room, 'p1', { type: 'call' }).ok, true);
  assert.equal(handleAction(room, 'p2', { type: 'call' }).ok, true);
  assert.equal(handleAction(room, 'p3', { type: 'check' }).ok, true);

  assert.equal(room.phase, 'flop');
  assert.equal(room.pot, 60);
  // Post-flop first to act is left of dealer -> p2 (Bob)
  assert.equal(room.players[room.turnIndex].id, 'p2');

  // Bob bets 40, Charlie calls 40, Alice folds
  assert.equal(handleAction(room, 'p2', { type: 'bet', amount: 40 }).ok, true);
  assert.equal(handleAction(room, 'p3', { type: 'call' }).ok, true);
  assert.equal(handleAction(room, 'p1', { type: 'fold' }).ok, true);

  assert.equal(room.phase, 'turn');
  assert.equal(room.pot, 140);

  // Check through turn & river
  assert.equal(handleAction(room, 'p2', { type: 'check' }).ok, true);
  assert.equal(handleAction(room, 'p3', { type: 'check' }).ok, true);
  assert.equal(room.phase, 'river');
  assert.equal(handleAction(room, 'p2', { type: 'check' }).ok, true);
  assert.equal(handleAction(room, 'p3', { type: 'check' }).ok, true);

  assert.equal(room.phase, 'showdown');
  assert.equal(room.showdownPots.length, 1);
  assert.equal(room.showdownPots[0].amount, 140);

  // Dealer picks Bob as winner
  assert.equal(resolveShowdown(room, [['p2']]).ok, true);
  assert.equal(room.phase, 'between_hands');
  assert.equal(room.players.find((p) => p.id === 'p2').points, 1080);
  assert.equal(room.players.find((p) => p.id === 'p3').points, 940);
  assert.equal(room.players.find((p) => p.id === 'p1').points, 980);
});

test('side pot calculation and busted player elimination (no rebuy)', () => {
  const room = setupThreePlayerRoom(500);
  // Make Alice short-stacked (100 pts)
  room.players[0].points = 100;

  assert.equal(startHand(room).ok, true);
  // p1 (Alice) goes all-in for 100
  assert.equal(handleAction(room, 'p1', { type: 'allin' }).ok, true);
  // p2 (Bob) raises to 300
  assert.equal(handleAction(room, 'p2', { type: 'raise', amount: 300 }).ok, true);
  // p3 (Charlie) calls 300
  assert.equal(handleAction(room, 'p3', { type: 'call' }).ok, true);

  // Skip to showdown? Wait: Bob and Charlie still have chips, so we are on flop
  assert.equal(room.phase, 'flop');
  assert.equal(handleAction(room, 'p2', { type: 'check' }).ok, true);
  assert.equal(handleAction(room, 'p3', { type: 'check' }).ok, true);
  assert.equal(handleAction(room, 'p2', { type: 'check' }).ok, true);
  assert.equal(handleAction(room, 'p3', { type: 'check' }).ok, true);
  assert.equal(handleAction(room, 'p2', { type: 'check' }).ok, true);
  assert.equal(handleAction(room, 'p3', { type: 'check' }).ok, true);

  assert.equal(room.phase, 'showdown');
  // Main pot: 100 * 3 = 300 (p1, p2, p3)
  // Side pot: 200 * 2 = 400 (p2, p3)
  assert.equal(room.showdownPots.length, 2);
  assert.equal(room.showdownPots[0].amount, 300);
  assert.deepEqual(room.showdownPots[0].eligiblePlayerIds.sort(), ['p1', 'p2', 'p3']);
  assert.equal(room.showdownPots[1].amount, 400);
  assert.deepEqual(room.showdownPots[1].eligiblePlayerIds.sort(), ['p2', 'p3']);

  // Bob wins both pots -> Alice has 0 pts and becomes busted
  assert.equal(resolveShowdown(room, [['p2'], ['p2']]).ok, true);
  const alice = room.players.find((p) => p.id === 'p1');
  assert.equal(alice.points, 0);
  assert.equal(alice.busted, true);
});

test('seat reordering and undo', () => {
  const room = setupThreePlayerRoom(1000);
  assert.equal(reorderSeats(room, ['p3', 'p1', 'p2']).ok, true);
  assert.deepEqual(
    room.players.map((p) => p.id),
    ['p3', 'p1', 'p2']
  );

  assert.equal(startHand(room).ok, true);
  const firstId = room.players[room.turnIndex].id;
  assert.equal(handleAction(room, firstId, { type: 'fold' }).ok, true);
  assert.equal(undoLastAction(room).ok, true);
  assert.equal(room.players[room.turnIndex].id, firstId);
  assert.equal(room.players[room.turnIndex].folded, false);
});

test('table reset restores starting points while preserving leaderboard history', () => {
  const room = setupThreePlayerRoom(1000);
  assert.equal(startHand(room).ok, true);
  // p1 folds, p2 folds -> p3 wins 30
  assert.equal(handleAction(room, 'p1', { type: 'fold' }).ok, true);
  assert.equal(handleAction(room, 'p2', { type: 'fold' }).ok, true);

  const charlie = room.players.find((p) => p.id === 'p3');
  assert.equal(charlie.points, 1010);
  assert.equal(charlie.totalWon, 30);
  assert.equal(charlie.handsWon, 1);

  assert.equal(resetTable(room).ok, true);
  assert.equal(room.phase, 'lobby');
  assert.equal(room.handNumber, 0);
  assert.equal(charlie.points, 1000);
  assert.equal(charlie.totalWon, 30);
  assert.equal(charlie.handsWon, 1);
});
