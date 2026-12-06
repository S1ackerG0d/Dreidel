'use strict';

// Undo by unanimous consent, shared by every game.
//
// Before each game action the room's state is snapshotted; if the action
// succeeds and changed something, the snapshot becomes an undo point. Any
// player may then ask to undo the most recent move (whoever made it). The
// request only goes through once every *other* player has approved it; a
// single "no" rejects it, and the requester can withdraw it. While a vote is
// open the game is paused: moves are refused until it's settled (players can
// still join or leave, which cancels the vote).
//
// Undo points never span a change of players — when someone joins, leaves or
// is removed, the history is cleared, so a restore can never bring back a
// seat that's gone or drop one that's new.
//
// Each game creates one of these and routes its actions through handle():
//
//   const undo = createUndo({
//     ...inPlace(game),                 // or your own snapshot()/restore()
//     players: () => game.players,      // [{ id, name, connected }]
//     clients,                          // playerId -> SSE response (for `connected`)
//     broadcast,                        // push fresh state to everyone
//     log: addLog,                      // optional: note approved undos in the game log
//     ignore: ['sortHand'],             // optional: cosmetic actions, never undo points
//     labels: { spin: 'spin' },         // optional: words (or fn(body, actor)) for a move
//   });
//   ... const out = undo.handle(parsed, handleAction);
//
// The root server exposes request/vote/cancel at POST /api/undo and the
// per-viewer status in /api/games; menu/hub.js draws the buttons and prompts.

const MAX_HISTORY = 30;
// Roster changes go through even while a vote is open (and cancel it).
const ALWAYS_ALLOWED = new Set(['join', 'leave', 'kick']);

function humanize(type) {
  return String(type).replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
}

// A comparable fingerprint of a state snapshot (Maps/Sets included). Live
// connection flags aren't part of the game, so they're left out.
function fingerprint(state) {
  return JSON.stringify(state, (key, value) => {
    if (key === 'connected') return undefined;
    if (value instanceof Map) return { __map: [...value.entries()] };
    if (value instanceof Set) return { __set: [...value] };
    return value;
  });
}

// snapshot()/restore() for games that keep everything in one const object.
function inPlace(obj) {
  return {
    snapshot: () => structuredClone(obj),
    restore: (snap) => {
      for (const k of Object.keys(obj)) delete obj[k];
      Object.assign(obj, snap);
    },
  };
}

function createUndo(opts) {
  const { snapshot, restore, players, clients, broadcast } = opts;
  const log = opts.log || (() => {});
  const ignore = new Set(opts.ignore || []);
  const labels = opts.labels || {};
  const afterRestore = opts.afterRestore || (() => {});

  let history = []; // [{ snap, roster, label }]
  let pending = null; // { id, requesterId, approvals: Set, label }
  let last = null; // { id, outcome, text, at } — the latest vote's result
  let seq = 0;

  const roster = () => players().map((p) => p.id).sort().join(',');
  const findPlayer = (id) => (id ? players().find((p) => p.id === id) : undefined);
  const others = (id) => players().filter((p) => p.id !== id);

  function describe(body, actor) {
    const label = labels[body.type];
    if (typeof label === 'function') return label(body, actor);
    const words = label || humanize(body.type);
    return actor ? `${words} (${actor.name})` : words;
  }

  function finish(outcome, text) {
    pending = null;
    last = { id: ++seq, outcome, text, at: Date.now() };
  }

  // Forget every undo point (new players, admin ended the game, …).
  function clear(reason) {
    history = [];
    if (pending) finish('cancelled', reason || 'The undo vote was cancelled.');
  }

  // Drop undo points that no longer match the players at the table.
  function prune() {
    const now = roster();
    if (history.length && history[history.length - 1].roster !== now) {
      clear('The undo vote was cancelled — the players changed.');
    }
  }

  // Run one game action, recording an undo point if it changed the game.
  function handle(body, handleAction) {
    const type = String((body && body.type) || '');
    if (ignore.has(type)) return handleAction(body);
    const actor = findPlayer(body && body.playerId);
    if (pending && !ALWAYS_ALLOWED.has(type) && actor) {
      return {
        status: 409,
        json: { error: 'An undo vote is in progress — the game is paused until everyone has answered.' },
      };
    }
    const rosterBefore = roster();
    const before = snapshot();
    const out = handleAction(body);
    if (!out || out.status !== 200) return out;
    if (roster() !== rosterBefore) {
      clear('The undo vote was cancelled — the players changed.');
      return out;
    }
    if (pending) return out; // only roster actions get through a vote
    if (fingerprint(before) === fingerprint(snapshot())) return out;
    history.push({ snap: before, roster: rosterBefore, label: describe(body, actor) });
    if (history.length > MAX_HISTORY) history.shift();
    return out;
  }

  function apply() {
    const top = history.pop();
    const label = pending.label;
    if (!top || top.roster !== roster()) {
      clear('The undo vote was cancelled — the players changed.');
      return;
    }
    restore(top.snap);
    // The snapshot's connection flags are stale; use the live ones.
    for (const p of players()) p.connected = clients.has(p.id);
    afterRestore();
    log(`↶ Undid the last move — ${label}. Everyone agreed.`);
    finish('approved', `Undo approved — took back ${label}.`);
  }

  const fail = (status, error) => ({ status, json: { error } });

  function request(playerId) {
    const p = findPlayer(playerId);
    if (!p) return fail(403, 'Join the game first.');
    if (pending) return fail(409, 'An undo vote is already in progress.');
    prune();
    if (!history.length) return fail(400, 'There is nothing to undo.');
    pending = { id: ++seq, requesterId: p.id, approvals: new Set(), label: history[history.length - 1].label };
    if (others(p.id).length === 0) apply(); // nobody else to ask
    broadcast();
    return { status: 200, json: { ok: true } };
  }

  function vote(playerId, approve) {
    const p = findPlayer(playerId);
    if (!p) return fail(403, 'Join the game first.');
    if (!pending) return fail(400, 'There is no undo vote in progress.');
    if (p.id === pending.requesterId) return fail(400, 'You asked for this undo — withdraw it instead.');
    if (!approve) {
      finish('declined', `${p.name} declined the undo of ${pending.label}.`);
    } else {
      pending.approvals.add(p.id);
      if (others(pending.requesterId).every((o) => pending.approvals.has(o.id))) apply();
    }
    broadcast();
    return { status: 200, json: { ok: true } };
  }

  function cancel(playerId) {
    const p = findPlayer(playerId);
    if (!pending) return fail(400, 'There is no undo vote in progress.');
    if (!p || p.id !== pending.requesterId) return fail(403, 'Only the player who asked can withdraw the undo.');
    finish('cancelled', `${p.name} withdrew the undo request.`);
    broadcast();
    return { status: 200, json: { ok: true } };
  }

  // POST /api/undo { action: 'request' | 'approve' | 'decline' | 'cancel' }
  function act(playerId, action) {
    switch (action) {
      case 'request': return request(playerId);
      case 'approve': return vote(playerId, true);
      case 'decline': return vote(playerId, false);
      case 'cancel': return cancel(playerId);
      default: return fail(400, 'Unknown undo action.');
    }
  }

  // What this viewer's page needs to draw the undo button and vote prompt.
  // Names only — never player ids. Null for anyone not seated in the game.
  function status(viewerId) {
    const me = findPlayer(viewerId);
    if (!me) return null;
    prune();
    const top = history[history.length - 1];
    let pend = null;
    if (pending) {
      const requester = findPlayer(pending.requesterId);
      const voters = others(pending.requesterId);
      let role = 'voter';
      if (me.id === pending.requesterId) role = 'requester';
      else if (pending.approvals.has(me.id)) role = 'approved';
      pend = {
        id: pending.id,
        requester: requester ? requester.name : '?',
        label: pending.label,
        approved: voters.filter((o) => pending.approvals.has(o.id)).map((o) => o.name),
        waiting: voters.filter((o) => !pending.approvals.has(o.id)).map((o) => o.name),
        role,
      };
    }
    return {
      next: top ? top.label : null, // the move an undo would take back
      steps: history.length,
      soloUndo: others(me.id).length === 0,
      pending: pend,
      last,
    };
  }

  // Is the game waiting on this player to answer an undo vote?
  const awaitingVote = (viewerId) =>
    !!pending && !!findPlayer(viewerId) && viewerId !== pending.requesterId && !pending.approvals.has(viewerId);

  return { handle, act, status, clear, awaitingVote };
}

module.exports = { createUndo, inPlace, humanize };
