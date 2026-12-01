'use strict';

// Plays full Classic Mafia games through handleAction (no HTTP), the same
// entry point the browser uses, and checks the moderator logic.

const { handleAction, getGame, stateFor, terminate } = require('../server.js');

let failures = 0;
function check(cond, msg) {
  if (cond) console.log('ok - ' + msg);
  else { failures++; console.error('FAIL - ' + msg); }
}

const game = () => getGame();
const act = (type, playerId, extra = {}) => handleAction({ type, playerId, ...extra });
const byRole = (r) => game().players.filter((p) => p.role === r);
const living = () => game().players.filter((p) => p.alive);

function setup() {
  terminate();
  const ids = [];
  for (const n of ['Ann', 'Bob', 'Cat', 'Dan', 'Eve', 'Fay', 'Gus']) ids.push(act('join', null, { name: n }).json.playerId);
  return ids;
}

// Everyone alive votes for `targetId` (who votes for someone else).
function dayVote(targetId) {
  const others = living().filter((p) => p.id !== targetId);
  const alt = others[0].id;
  for (const p of living()) act('vote', p.id, { targetId: p.id === targetId ? alt : targetId });
}

// ---- lobby -------------------------------------------------------------------
let ids = setup();
const host = ids[0];
check(act('join', null, { name: 'Hal' }).status === 400, 'an 8th player cannot join Classic');
check(act('start', ids[1]).status === 403, 'only the admin can start');
act('leave', ids[6]);
check(act('start', host).status === 400, 'Classic needs exactly 7 players');
ids[6] = act('join', null, { name: 'Gus' }).json.playerId;
check(act('start', host).status === 200, 'admin starts with 7 players');

// ---- deal ----------------------------------------------------------------------
const g = game();
check(g.phase === 'day' && g.day === 1, 'game starts on Day 1');
check(byRole('mafia').length === 2 && byRole('cop').length === 1 && byRole('doctor').length === 1 && byRole('villager').length === 3,
  'dealt 2 mafia, 1 cop, 1 doctor, 3 villagers');

const [m1, m2] = byRole('mafia');
const cop = byRole('cop')[0];
const doc = byRole('doctor')[0];
const vills = byRole('villager');

const sV = stateFor(vills[0].id);
check(sV.players.filter((p) => p.role).length === 1, 'a villager sees only their own role');
const sM = stateFor(m1.id);
check(sM.players.filter((p) => p.role === 'mafia').length === 2, 'mafia see each other');
check(sM.players.filter((p) => p.role && p.role !== 'mafia').length === 0, 'mafia do not see town roles');

// ---- day 1: vote out a villager ----------------------------------------------
check(act('vote', vills[0].id, { targetId: vills[0].id }).status === 400, 'cannot vote for yourself');
check(act('nightAction', m1.id, { targetId: vills[1].id }).status === 400, 'no night actions during the day');
dayVote(vills[0].id);
check(!vills[0].alive, 'Day 1: the most-voted player is eliminated');
check(g.phase === 'night' && g.day === 1, 'Night 1 follows');
check(act('vote', cop.id, { targetId: m1.id }).status === 400, 'no voting at night');
check(stateFor(vills[1].id).night.task === 'sleep', 'villagers sleep at night');

// ---- night 1: doctor saves the target ----------------------------------------
check(act('nightAction', m1.id, { targetId: m2.id }).status === 400, 'mafia cannot target mafia');
check(act('nightAction', cop.id, { targetId: cop.id }).status === 400, 'cop cannot investigate self');
act('nightAction', m1.id, { targetId: vills[1].id });
act('nightAction', m2.id, { targetId: vills[2].id });
check(stateFor(m1.id).night.locked === false, 'mafia disagree → no target locked');
act('nightAction', m2.id, { targetId: vills[1].id });
act('nightAction', cop.id, { targetId: m1.id });
check(game().investigations[0].isMafia === true, 'cop learns a mafia is Mafia');
check(act('nightAction', cop.id, { targetId: doc.id }).status === 400, 'cop only gets one check per night');
check(stateFor(vills[1].id).investigations === null, 'others never see cop results');
check(g.phase === 'night', 'night waits for the doctor');
act('nightAction', doc.id, { targetId: vills[1].id });
check(vills[1].alive, 'doctor protection saves the mafia target');
check(g.phase === 'day' && g.day === 2, 'Day 2 begins');
check(/nobody died/.test(g.announcement.text), 'announces nobody died');

// ---- day 2: tie → nobody dies ----------------------------------------------------
// 5 alive voters: split 2/2 plus one vote elsewhere.
const alive5 = living();
check(alive5.length === 6, '6 players alive on day 2');
act('vote', alive5[0].id, { targetId: alive5[2].id });
act('vote', alive5[1].id, { targetId: alive5[2].id });
act('vote', alive5[2].id, { targetId: alive5[3].id });
act('vote', alive5[3].id, { targetId: alive5[4].id });
act('vote', alive5[4].id, { targetId: alive5[3].id });
check(g.phase === 'day', 'day waits until everyone has voted');
act('vote', alive5[5].id, { targetId: alive5[4].id });
check(living().length === 6 && g.phase === 'night', 'a 2–2 tie eliminates nobody');

// ---- night 2: mafia kill the cop --------------------------------------------------
act('nightAction', m1.id, { targetId: cop.id });
act('nightAction', m2.id, { targetId: cop.id });
act('nightAction', doc.id, { targetId: doc.id });
act('nightAction', cop.id, { targetId: m2.id });
check(!cop.alive, 'unprotected target dies');
check(/They were the Cop/.test(g.announcement.text), 'role revealed on death');
check(stateFor(vills[1].id).players.find((p) => p.id === cop.id).role === 'cop', 'dead role visible to all');

// ---- day 3 & on: town votes out both mafia → town wins ------------------------------
dayVote(m1.id);
check(!m1.alive && g.phase === 'night', 'mafia 1 voted out');
// Night 3: only one mafia left, their pick alone is the kill; doctor alive, cop dead.
act('nightAction', m2.id, { targetId: vills[1].id });
check(g.phase === 'night', 'still waiting for doctor');
act('nightAction', doc.id, { targetId: doc.id });
check(!vills[1].alive && g.phase === 'day', 'lone mafia kill goes through');
dayVote(m2.id);
check(g.phase === 'over' && g.winner === 'town', 'Town wins when all Mafia are dead');
check(stateFor(doc.id).players.every((p) => p.role), 'all roles revealed at game over');
check(stateFor(doc.id).nightBook.length === 3, 'night book shown at game over');

// ---- a mafia win -------------------------------------------------------------------
act('start', host);
check(g.phase === 'day' && g.day === 1 && living().length === 7, 'play again re-deals');
const town = () => living().filter((p) => p.role !== 'mafia');
const mafia = () => living().filter((p) => p.role === 'mafia');
const nightKill = (victim) => {
  for (const m of mafia()) act('nightAction', m.id, { targetId: victim.id });
  const d = living().find((p) => p.role === 'doctor');
  if (d) act('nightAction', d.id, { targetId: mafia()[0].id });
  const c = living().find((p) => p.role === 'cop');
  if (c) act('nightAction', c.id, { targetId: living().find((p) => p.id !== c.id).id });
};
dayVote(town()[0].id); // 2 v 4
nightKill(town()[0]); // 2 v 3
check(g.phase === 'day', 'game continues at 2 v 3');
dayVote(town()[0].id); // 2 v 2
check(g.phase === 'over' && g.winner === 'mafia', 'Mafia win at parity');

// ---- hidden roles option -------------------------------------------------------------
act('toLobby', host);
act('setReveal', host, { on: false });
act('start', host);
const v0 = living().find((p) => p.role === 'villager');
dayVote(v0.id);
check(!/They were/.test(game().announcement.text), 'reveal-on-death off hides the role');
check(stateFor(living()[0].id).players.find((p) => p.id === v0.id).role === undefined, 'dead role stays hidden');
check(act('leave', living()[0].id).status === 400, 'cannot leave mid-game');
act('toLobby', host);
check(game().phase === 'lobby' && game().players.every((p) => !p.role), 'admin can stop the game');

console.log(failures ? `\n${failures} failure(s)` : '\nAll mafia tests passed.');
process.exit(failures ? 1 : 0);
