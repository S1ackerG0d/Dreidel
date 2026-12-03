'use strict';

// Plays Liar's Dice through handleAction (no HTTP), the same entry point the
// browser uses, rigging the dice where needed to check every outcome.

const { handleAction, getGame, stateFor, terminate, minQty } = require('../server.js');

let failures = 0;
function check(cond, msg) {
  if (cond) console.log('ok - ' + msg);
  else { failures++; console.error('FAIL - ' + msg); }
}

const game = () => getGame();
const act = (type, playerId, extra = {}) => handleAction({ type, playerId, ...extra });
const P = (id) => game().players.find((p) => p.id === id);

function setup(names, settings = {}) {
  terminate();
  const ids = names.map((n) => act('join', null, { name: n }).json.playerId);
  act('settings', ids[0], settings);
  return ids;
}
// Force a fresh round opened by `starter` with the given dice per player.
function rig(starter, dice) {
  const g = game();
  g.phase = 'bidding';
  g.bids = [];
  g.result = null;
  g.turnId = starter;
  for (const [id, d] of Object.entries(dice)) { P(id).dice = d; P(id).diceCount = d.length; }
}

// ---- bidding order rules -------------------------------------------------------
check(minQty(null, 4, true) === 1, 'opening bid can be anything');
check(minQty({ qty: 3, face: 4 }, 5, false) === 3, 'same quantity, higher face is a raise');
check(minQty({ qty: 3, face: 4 }, 4, false) === 4, 'same face needs a higher quantity');
check(minQty({ qty: 3, face: 4 }, 2, false) === 4, 'lower face needs a higher quantity');
check(minQty({ qty: 3, face: 4 }, 1, false) === 4, 'without Wild Ones, 1s are just the lowest face');
check(minQty({ qty: 5, face: 4 }, 1, true) === 3, 'Wild Ones: switching to 1s halves (rounded up)');
check(minQty({ qty: 6, face: 4 }, 1, true) === 3, 'Wild Ones: 6 × 4s → 3 × 1s');
check(minQty({ qty: 3, face: 1 }, 2, false) === 3, 'once 1s are bid (no longer wild), normal raises apply');
check(minQty({ qty: 3, face: 1 }, 1, false) === 4, 'once 1s are bid, 1s → 1s needs a higher quantity');

// ---- lobby -----------------------------------------------------------------------
let [a, b, c] = setup(['Ann', 'Bob', 'Cat'], { startDice: 3, wildOnes: false, spotOn: false });
check(act('settings', b, { spotOn: true }).status === 403, 'only the admin changes rules');
check(act('start', b).status === 403, 'only the admin starts');
check(act('start', a).status === 200 && game().phase === 'bidding', 'admin starts the game');
check(game().players.every((p) => p.dice.length === 3), 'everyone rolls their starting dice');
check(act('join', null, { name: 'Dan' }).status === 400, 'cannot join mid-game');
check(act('settings', a, { wildOnes: true }).status === 400, 'rules are locked once the game starts');

// ---- hidden information -------------------------------------------------------------
const view = stateFor(b);
check(view.players.find((p) => p.id === b).dice.length === 3, 'you see your own dice');
check(view.players.filter((p) => p.id !== b).every((p) => p.dice === null && p.diceCount === 3),
  'you see only the count of other dice');
check(view.totalDice === 9, 'total dice on the table is public');

// ---- liar: bid fails -------------------------------------------------------------------
rig(a, { [a]: [2, 2, 5], [b]: [1, 3, 6], [c]: [2, 4, 4] });
check(act('liar', a).status === 400, 'cannot call Liar before any bid');
check(act('bid', b, { qty: 1, face: 2 }).status === 400, 'cannot bid out of turn');
check(act('spotOn', a).status === 400, 'Spot On rejected when the rule is off');
check(act('bid', a, { qty: 10, face: 2 }).status === 400, 'cannot bid more dice than are on the table');
check(act('bid', a, { qty: 2, face: 3 }).status === 200, 'Ann opens 2 × 3s');
check(game().turnId === b, 'turn passes to Bob');
check(act('bid', b, { qty: 2, face: 2 }).status === 400, 'a lower bid is rejected');
check(act('bid', b, { qty: 3, face: 2 }).status === 200, 'Bob raises to 3 × 2s');
check(act('liar', c).status === 200, 'Cat calls Liar');
// 2s: Ann 2, Cat 1 = 3 (1s not wild) → bid holds, Cat loses.
let r = game().result;
check(r.actual === 3 && !r.correct && r.losers[0] === c, 'bid of 3 × 2s holds (3 twos) — caller loses');
check(P(c).diceCount === 2, 'Cat drops to 2 dice');
check(game().phase === 'reveal' && game().nextStarterId === b, 'the winner (Bob, whose bid held) opens the next round');
check(stateFor(a).players.every((p) => Array.isArray(p.dice)), 'everyone’s dice are revealed after a call');
check(act('nextRound', b).status === 403, 'the winner can’t roll on — the loser does');
check(act('nextRound', a).status === 403, 'not even the admin can roll on for the loser');
check(stateFor(a).nextRollers.length === 1 && stateFor(a).nextRollers[0] === c, 'state names the loser as the one to roll on');
check(act('nextRound', c).status === 200 && game().phase === 'bidding' && game().turnId === b,
  'Cat rolls on, and it’s Bob’s (the winner’s) turn to open round 2');
check(P(c).dice.length === 2, 'Cat rolls one fewer die');

// ---- liar: bid is a lie ------------------------------------------------------------------
rig(c, { [a]: [3, 3, 5], [b]: [1, 6, 6], [c]: [4, 4] });
act('bid', c, { qty: 3, face: 4 });
act('liar', a);
r = game().result;
check(r.actual === 2 && r.correct && r.losers[0] === c, 'Liar caught: only 2 fours — bidder loses');
check(r.winnerId === a && game().nextStarterId === a, 'the successful caller opens the next round');

// ---- wild ones --------------------------------------------------------------------------------
[a, b, c] = setup(['Ann', 'Bob', 'Cat'], { startDice: 3, wildOnes: true, spotOn: true });
act('start', a);
rig(a, { [a]: [1, 1, 5], [b]: [1, 5, 6], [c]: [2, 5, 5] });
act('bid', a, { qty: 5, face: 5 });
check(act('bid', b, { qty: 2, face: 1 }).status === 400, 'Wild Ones: 5 × 5s → 2 × 1s is too low');
check(act('bid', b, { qty: 3, face: 1 }).status === 200, 'Wild Ones: 5 × 5s → 3 × 1s is fine');
check(stateFor(a).onesWild === false, 'once 1s are bid they stop being wild for the round');
check(act('bid', c, { qty: 3, face: 1 }).status === 400, 'after 1s are bid, 1s → 1s still needs more');
check(act('bid', c, { qty: 3, face: 5 }).status === 200, 'after 1s are bid, 3 × 1s → 3 × 5s is a normal raise');
act('liar', a);
r = game().result;
// fives: 1+1+2 = 4 real; 1s no longer wild → 4
check(r.actual === 4 && !r.correct && r.losers[0] === a, 'after a 1s bid, 1s don’t count toward 5s (4 total)');
check(r.winnerId === c && game().nextStarterId === c, 'the bidder whose bid held opens next');

rig(a, { [a]: [1, 1, 5], [b]: [1, 5, 6], [c]: [2, 5, 5] });
check(stateFor(a).onesWild === true, '1s are wild again in a new round');
act('bid', a, { qty: 5, face: 5 });
act('bid', b, { qty: 7, face: 5 });
act('liar', c);
r = game().result;
// fives: 4 real + 3 ones = 7
check(r.actual === 7 && !r.correct && r.losers[0] === c, 'Wild Ones: with no 1s bid, 1s count toward 5s (7 total)');

rig(a, { [a]: [1, 1], [b]: [1, 5, 6], [c]: [2, 5, 5] });
act('bid', a, { qty: 4, face: 1 });
act('liar', b);
r = game().result;
check(r.actual === 3 && r.correct, 'bidding on 1s counts only real 1s');

// ---- spot on ---------------------------------------------------------------------------------
[a, b, c] = setup(['Ann', 'Bob', 'Cat'], { startDice: 3, wildOnes: false, spotOn: true });
act('start', a);
rig(a, { [a]: [2, 2, 5], [b]: [2, 3, 6], [c]: [4, 4, 4] });
act('bid', a, { qty: 3, face: 2 });
check(act('spotOn', b).status === 200, 'Bob calls Spot On');
r = game().result;
check(r.kind === 'spot' && r.correct && r.actual === 3, 'exactly 3 twos — Spot On is right');
check(P(a).diceCount === 2 && P(c).diceCount === 2 && P(b).diceCount === 3, 'everyone else loses a die');
check(game().nextStarterId === b, 'the Spot On caller opens next');
check(act('nextRound', b).status === 403, 'after a correct Spot On the caller didn’t lose, so can’t roll on');

act('nextRound', a);
check(game().turnId === b, 'the Spot On caller opens the round');
rig(b, { [a]: [2, 2], [b]: [2, 3, 6], [c]: [4, 4] });
act('bid', b, { qty: 2, face: 4 });
act('spotOn', c);
r = game().result;
check(r.actual === 2 && r.correct, 'Spot On counts exact matches');
check(game().nextStarterId === c, 'a correct Spot On caller opens next');
act('nextRound', b);
rig(c, { [a]: [2], [b]: [2, 3], [c]: [4, 4] });
act('bid', c, { qty: 3, face: 4 });
act('spotOn', a);
r = game().result;
check(!r.correct && r.losers.length === 1 && r.losers[0] === a, 'wrong Spot On costs the caller a die');
check(P(a).diceCount === 0, 'Ann is out of dice');
check(game().nextStarterId === c, 'after a wrong Spot On the bidder opens next');
check(act('nextRound', c).status === 403, 'the opener can’t roll on — the loser does');
check(act('nextRound', a).status === 200, 'an eliminated loser still presses Next round');
check(game().turnId === c && P(a).dice.length === 0, 'Cat opens and Ann has no dice');
act('bid', c, { qty: 1, face: 2 });
check(game().turnId === b, 'turns pass to the next player with dice');
act('bid', b, { qty: 1, face: 3 });
check(game().turnId === c, 'turns skip eliminated players');

// ---- winning -------------------------------------------------------------------------------
rig(c, { [b]: [3], [c]: [5] });
act('bid', c, { qty: 1, face: 6 });
act('liar', b);
check(game().phase === 'gameover' && game().winnerId === b, 'last player with dice wins');
check(act('toLobby', a).status === 200 && game().phase === 'lobby', 'admin returns to the lobby');

// ---- players leave before rolling on ----------------------------------------------------------
[a, b, c] = setup(['Ann', 'Bob', 'Cat'], { startDice: 2 });
act('start', a);
rig(a, { [a]: [2, 3], [b]: [4, 5], [c]: [6, 6] });
act('bid', a, { qty: 3, face: 6 });
act('liar', b);
check(game().result.winnerId === b, 'Bob won the challenge');
act('leave', b);
check(game().nextStarterId === c, 'if the winner leaves, the next player with dice opens');
check(act('nextRound', c).status === 403, 'but the loser still rolls on');
check(act('nextRound', a).status === 200 && game().turnId === c, 'Ann rolls on and Cat opens');

[a, b, c] = setup(['Ann', 'Bob', 'Cat'], { startDice: 2 });
act('start', a);
rig(a, { [a]: [2, 3], [b]: [4, 5], [c]: [6, 6] });
act('bid', a, { qty: 3, face: 6 });
act('liar', b);
act('leave', a);
check(act('nextRound', b).status === 200 && game().turnId === b, 'if the loser leaves, the winner rolls on and opens');

// ---- leaving mid-round -------------------------------------------------------------------------
[a, b, c] = setup(['Ann', 'Bob', 'Cat'], { startDice: 2 });
act('start', a);
rig(a, { [a]: [2, 3], [b]: [4, 5], [c]: [6, 6] });
act('bid', a, { qty: 1, face: 3 });
act('leave', b);
check(game().phase === 'bidding' && game().bids.length === 0 && game().turnId === c,
  'a leaver on turn passes it on and the round is re-rolled');
act('leave', c);
check(game().phase === 'lobby', 'one player left → back to the lobby');

terminate();
if (failures) { console.error(`\n${failures} check(s) failed`); process.exit(1); }
console.log('\nAll Liar’s Dice checks passed.');
