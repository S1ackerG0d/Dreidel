'use strict';

// Realmshapers — static game data shared by the server (require) and the
// browser (window.RS). Terrains, factions, tiles and the map topology.

(function (root) {
  // ---------------------------------------------------------------------------
  // Terrains — a seven-step transformation cycle. Shovels needed to turn one
  // terrain into another = shortest distance around this ring (0–3).
  // ---------------------------------------------------------------------------
  const TERRAINS = [
    { id: 'meadow', name: 'Meadow', color: '#b9cf5c', glyph: '🌾' },
    { id: 'bog', name: 'Bog', color: '#6f5a78', glyph: '🍄' },
    { id: 'tarn', name: 'Tarn', color: '#3f86c9', glyph: '💧' },
    { id: 'woodland', name: 'Woodland', color: '#2f7a45', glyph: '🌲' },
    { id: 'crag', name: 'Crag', color: '#9a9ca6', glyph: '⛰️' },
    { id: 'cinder', name: 'Cinder', color: '#c0573a', glyph: '🌋' },
    { id: 'dune', name: 'Dune', color: '#e6c56b', glyph: '🏜️' },
  ];
  const TERRAIN_IDS = TERRAINS.map((t) => t.id);
  const TERRAIN = Object.fromEntries(TERRAINS.map((t) => [t.id, t]));
  const RIVER_COLOR = '#a9d8ec';

  function terraformSteps(from, to) {
    const a = TERRAIN_IDS.indexOf(from);
    const b = TERRAIN_IDS.indexOf(to);
    const d = Math.abs(a - b);
    return Math.min(d, 7 - d);
  }

  // ---------------------------------------------------------------------------
  // Spirit tracks (0–10). Passing 3/5/7/10 gives 1/2/2/3 mana. Reaching 10
  // needs a town key and only one player may stand there.
  // ---------------------------------------------------------------------------
  const SPIRITS = [
    { id: 'flame', name: 'Flame', color: '#e2603b', glyph: '🔥' },
    { id: 'tide', name: 'Tide', color: '#3b8fe2', glyph: '🌊' },
    { id: 'stone', name: 'Stone', color: '#a07a4f', glyph: '🪨' },
    { id: 'gale', name: 'Gale', color: '#b7c7d6', glyph: '🌪️' },
  ];
  const SPIRIT_IDS = SPIRITS.map((s) => s.id);
  const SPIRIT = Object.fromEntries(SPIRITS.map((s) => [s.id, s]));
  const SPIRIT_MANA = { 3: 1, 5: 2, 7: 2, 10: 3 };
  const SAGE_SPOTS = [3, 2, 2, 2]; // steps for each sage space below a track

  // ---------------------------------------------------------------------------
  // Structures
  // ---------------------------------------------------------------------------
  const BUILDINGS = {
    cottage: { name: 'Cottage', value: 1, max: 8, glyph: '🏠' },
    market: { name: 'Market', value: 2, max: 4, glyph: '🏪' },
    shrine: { name: 'Shrine', value: 2, max: 3, glyph: '⛩️' },
    citadel: { name: 'Citadel', value: 3, max: 1, glyph: '🏰' },
    oracle: { name: 'Oracle', value: 3, max: 1, glyph: '🔮' },
  };
  const BUILDING_IDS = Object.keys(BUILDINGS);
  const UPGRADES = { market: 'cottage', shrine: 'market', citadel: 'market', oracle: 'shrine' };

  const COSTS = {
    cottage: { workers: 1, coins: 2 },
    market: { workers: 2, coins: 6 },
    marketNear: { workers: 2, coins: 3 }, // an opponent's structure is directly adjacent
    shrine: { workers: 2, coins: 5 },
    sailing: { sages: 1, coins: 4 },
    digging: { workers: 2, coins: 5, sages: 1 },
  };
  const DIG_RATES = [3, 2, 1]; // workers per shovel at digging level 0/1/2
  const DIGGING_VP = 6;
  // Income from markets (cumulative, by how many are on the board).
  const MARKET_INCOME = [
    { coins: 2, mana: 1 }, { coins: 2, mana: 1 }, { coins: 2, mana: 2 }, { coins: 2, mana: 2 },
  ];

  // ---------------------------------------------------------------------------
  // Factions — one per home terrain.
  // ---------------------------------------------------------------------------
  const STD = {
    start: { workers: 3, coins: 15, sages: 0, mana: [5, 7, 0] },
    sailing: 0, sailingMax: 3, digging: 0, diggingMax: 2,
    citadelCost: { workers: 4, coins: 6 }, oracleCost: { workers: 4, coins: 6 },
    citadelIncome: { mana: 2 },
  };
  const FACTIONS = {
    hearthfolk: {
      ...STD, name: 'Hearthfolk', home: 'meadow', spirits: { flame: 1, stone: 1 },
      blurb: 'Homely farming folk who fill the meadows with cottages.',
      ability: 'Neighbourly: +1 point every time you build a Cottage.',
      citadelText: 'Citadel — Harvest (special action, once per round): take 2 Workers.',
      citadelAction: 'harvest',
    },
    mirewardens: {
      ...STD, name: 'Mirewardens', home: 'bog', spirits: { tide: 1, gale: 1 },
      oracleCost: { workers: 4, coins: 8 },
      blurb: 'Patient keepers of the bogs who feed on the bustle around them.',
      ability: 'Siphon: gaining mana from a neighbour’s building never costs you points.',
      citadelText: 'Citadel — Gathering: immediately and once, take 2 Sages.',
    },
    tidecallers: {
      ...STD, name: 'Tidecallers', home: 'tarn', spirits: { tide: 2 },
      sailing: 1, sailingMax: 5,
      blurb: 'Boat-dwellers of the tarns who go wherever water flows.',
      ability: 'Seafarers: start with Sailing 1; Sailing can be raised to 5.',
      citadelText: 'Citadel — Tidebridge (special action, once per round): build a Bridge for free.',
      citadelAction: 'tidebridge',
    },
    grovekin: {
      ...STD, name: 'Grovekin', home: 'woodland', spirits: { stone: 1, gale: 1 },
      blurb: 'Tight-knit woodland clans who gather in leafy towns.',
      ability: 'Close-knit: a Town needs only 3 structures (the mana total still applies).',
      citadelText: 'Citadel — Rootwalk (special action, once per round): build a Cottage on any empty Woodland, anywhere, paying its cost.',
      citadelAction: 'rootwalk',
    },
    deepdelvers: {
      ...STD, name: 'Deepdelvers', home: 'crag', spirits: { stone: 2 },
      digging: 1, citadelCost: { workers: 4, coins: 8 },
      blurb: 'Miners of the crags who move earth like other folk move furniture.',
      ability: 'Diggers: start at Digging 1 (2 Workers per shovel).',
      citadelText: 'Citadel — Delve (special action, once per round): transform with 2 free shovels.',
      citadelAction: 'delve',
    },
    emberkin: {
      ...STD, name: 'Emberkin', home: 'cinder', spirits: { flame: 2 },
      blurb: 'Fire-worshippers of the cinder fields, devoted to the spirits.',
      ability: 'Zealous: +2 points every time you build a Shrine or the Oracle.',
      citadelText: 'Citadel — Kindle (special action, once per round): advance 2 steps on one Spirit track.',
      citadelAction: 'kindle',
    },
    sandriders: {
      ...STD, name: 'Sandriders', home: 'dune', spirits: { flame: 1, gale: 1 },
      blurb: 'Caravan traders of the dunes, at home in any bazaar.',
      ability: 'Bazaar: a Market always costs 2 Workers and 3 Coins.',
      citadelText: 'Citadel — Dust storm (special action, once per round): turn a space directly next to your structures into Dune for free, then you may build a Cottage there.',
      citadelAction: 'duststorm',
    },
  };
  for (const [id, f] of Object.entries(FACTIONS)) {
    f.id = id;
    f.color = TERRAIN[f.home].color;
  }
  const FACTION_IDS = Object.keys(FACTIONS);

  // ---------------------------------------------------------------------------
  // Mana actions on the board (once per round each, first come first served).
  // ---------------------------------------------------------------------------
  const MANA_ACTIONS = [
    { id: 'bridge', cost: 3, text: 'Build a Bridge' },
    { id: 'sage', cost: 3, text: 'Take 1 Sage' },
    { id: 'workers', cost: 4, text: 'Take 2 Workers' },
    { id: 'coins', cost: 4, text: 'Take 7 Coins' },
    { id: 'shovel1', cost: 4, text: 'Transform with 1 free shovel' },
    { id: 'shovel2', cost: 6, text: 'Transform with 2 free shovels' },
  ];
  const MANA_ACTION = Object.fromEntries(MANA_ACTIONS.map((a) => [a.id, a]));

  // Boons: taken when passing, give income next round (and sometimes more).
  const BOONS = [
    { id: 'b1', income: { sages: 1 }, text: '+1 Sage income' },
    { id: 'b2', income: { workers: 1, mana: 3 }, text: '+1 Worker, +3 mana income' },
    { id: 'b3', income: { coins: 6 }, text: '+6 Coins income' },
    { id: 'b4', income: { mana: 3 }, sailing: 1, text: '+3 mana income; Sailing +1 this round' },
    { id: 'b5', income: { coins: 2 }, action: 'shovel', text: '+2 Coins income; special action: 1 free shovel' },
    { id: 'b6', income: { coins: 4 }, action: 'spirit', text: '+4 Coins income; special action: +1 on a Spirit track' },
    { id: 'b7', income: { coins: 2 }, pass: 'cottage', text: '+2 Coins income; on passing, 1 point per Cottage' },
    { id: 'b8', income: { workers: 1 }, pass: 'market', text: '+1 Worker income; on passing, 2 points per Market' },
    { id: 'b9', income: { workers: 2 }, pass: 'great', text: '+2 Workers income; on passing, 4 points each for your Citadel and Oracle' },
  ];
  const BOON = Object.fromEntries(BOONS.map((b) => [b.id, b]));

  // Blessings: taken when building a Shrine or the Oracle. One of each per player.
  const BLESSINGS = [
    { id: 'f1', spirit: 'flame', steps: 3, copies: 1, text: '+3 Flame' },
    { id: 'f2', spirit: 'tide', steps: 3, copies: 1, text: '+3 Tide' },
    { id: 'f3', spirit: 'stone', steps: 3, copies: 1, text: '+3 Stone' },
    { id: 'f4', spirit: 'gale', steps: 3, copies: 1, text: '+3 Gale' },
    { id: 'f5', spirit: 'flame', steps: 2, copies: 3, town6: true, text: '+2 Flame; Towns need only 6 mana value' },
    { id: 'f6', spirit: 'tide', steps: 2, copies: 3, action: 'spirit', text: '+2 Tide; special action: +1 on a Spirit track' },
    { id: 'f7', spirit: 'stone', steps: 2, copies: 3, income: { workers: 1, mana: 1 }, text: '+2 Stone; +1 Worker, +1 mana income' },
    { id: 'f8', spirit: 'gale', steps: 2, copies: 3, income: { mana: 4 }, text: '+2 Gale; +4 mana income' },
    { id: 'f9', spirit: 'flame', steps: 1, copies: 3, income: { coins: 3 }, text: '+1 Flame; +3 Coins income' },
    { id: 'f10', spirit: 'tide', steps: 1, copies: 3, marketVp: 3, text: '+1 Tide; +3 points per Market built' },
    { id: 'f11', spirit: 'stone', steps: 1, copies: 3, cottageVp: 2, text: '+1 Stone; +2 points per Cottage built' },
    { id: 'f12', spirit: 'gale', steps: 1, copies: 3, passMarkets: [0, 2, 3, 3, 4], text: '+1 Gale; on passing, 2/3/3/4 points for 1/2/3/4 Markets' },
  ];
  const BLESSING = Object.fromEntries(BLESSINGS.map((b) => [b.id, b]));

  // Round goals: points for something during the round, then a spirit reward
  // at the end of it (not in round 6).
  const GOALS = [
    { id: 'g1', build: 'cottage', vp: 2, spirit: 'tide', per: 4, reward: { sages: 1 } },
    { id: 'g2', build: 'cottage', vp: 2, spirit: 'flame', per: 4, reward: { mana: 4 } },
    { id: 'g3', build: 'market', vp: 3, spirit: 'gale', per: 4, reward: { shovels: 1 } },
    { id: 'g4', build: 'market', vp: 3, spirit: 'tide', per: 4, reward: { shovels: 1 } },
    { id: 'g5', build: 'great', vp: 5, spirit: 'gale', per: 2, reward: { workers: 1 } },
    { id: 'g6', build: 'great', vp: 5, spirit: 'flame', per: 2, reward: { workers: 1 } },
    { id: 'g7', build: 'shovel', vp: 2, spirit: 'stone', per: 1, reward: { coins: 1 } },
    { id: 'g8', build: 'town', vp: 5, spirit: 'stone', per: 4, reward: { shovels: 1 } },
  ];
  const GOAL = Object.fromEntries(GOALS.map((g) => [g.id, g]));

  // Town charters: one-off rewards for founding a Town (two of each).
  const CHARTERS = [
    { id: 't1', vp: 9, reward: { sages: 1 }, text: '9 points + 1 Sage' },
    { id: 't2', vp: 8, reward: { spirits: 1 }, text: '8 points + 1 step on every Spirit track' },
    { id: 't3', vp: 7, reward: { workers: 2 }, text: '7 points + 2 Workers' },
    { id: 't4', vp: 6, reward: { mana: 8 }, text: '6 points + 8 mana' },
    { id: 't5', vp: 5, reward: { coins: 6 }, text: '5 points + 6 Coins' },
  ];
  const CHARTER = Object.fromEntries(CHARTERS.map((c) => [c.id, c]));

  const TOWN_SIZE = 4;
  const TOWN_POWER = 7;
  const START_VP = 20;
  const ROUNDS = 6;
  const MAX_SAGES = 7;
  const BRIDGES = 3;

  // ---------------------------------------------------------------------------
  // Map: 9 rows of pointy-top hexes, alternately 13 and 12 wide (odd rows are
  // shifted half a hex right). '~' is river, '.' is land (terrain rolled per game).
  // ---------------------------------------------------------------------------
  const MAP_ROWS = [
    '..~..~....~..',
    '.~...~....~.',
    '..~...~....~.',
    '~~...~~...~.',
    '..~~.~.~~.~~~',
    '...~~...~~..',
    '...~.~..~....',
    '.~~..~..~~..',
    '.~........~..',
  ];
  const HEX_R = 30;

  function buildTopology() {
    const w = Math.sqrt(3) * HEX_R;
    const hexes = [];
    const at = {};
    MAP_ROWS.forEach((row, r) => {
      [...row].forEach((ch, c) => {
        const h = {
          id: hexes.length, r, c, river: ch === '~',
          x: Math.round((w * (c + (r % 2 ? 0.5 : 0)) + w / 2 + 6) * 10) / 10,
          y: Math.round((HEX_R * 1.5 * r + HEX_R + 6) * 10) / 10,
          nb: [],
          label: String.fromCharCode(65 + r) + (c + 1),
        };
        hexes.push(h);
        at[r + ',' + c] = h;
      });
    });
    for (const h of hexes) {
      const d = h.r % 2
        ? [[0, -1], [0, 1], [-1, 0], [-1, 1], [1, 0], [1, 1]]
        : [[0, -1], [0, 1], [-1, -1], [-1, 0], [1, -1], [1, 0]];
      for (const [dr, dc] of d) {
        const n = at[(h.r + dr) + ',' + (h.c + dc)];
        if (n) h.nb.push(n.id);
      }
    }
    const land = hexes.filter((h) => !h.river).map((h) => h.id);

    // Bridge spots: two land spaces facing each other across the edge where
    // two river spaces meet (their only two shared neighbours are river).
    const bridges = [];
    for (const a of land) {
      for (const b of land) {
        if (a >= b || hexes[a].nb.includes(b)) continue;
        const common = hexes[a].nb.filter((x) => hexes[b].nb.includes(x));
        if (common.length === 2 && common.every((x) => hexes[x].river)) {
          bridges.push({ id: 'br' + bridges.length, a, b });
        }
      }
    }

    // riverDist[a][b] = fewest river spaces to cross by boat from land a to land b.
    const riverDist = {};
    for (const a of land) {
      const dist = {};
      const best = new Map();
      let frontier = hexes[a].nb.filter((x) => hexes[x].river);
      frontier.forEach((x) => best.set(x, 1));
      let depth = 1;
      while (frontier.length && depth <= 6) {
        const next = [];
        for (const rv of frontier) {
          for (const n of hexes[rv].nb) {
            if (hexes[n].river) {
              if (!best.has(n)) { best.set(n, depth + 1); next.push(n); }
            } else if (n !== a && !hexes[a].nb.includes(n)) {
              if (dist[n] === undefined || dist[n] > depth) dist[n] = depth;
            }
          }
        }
        frontier = next;
        depth++;
      }
      riverDist[a] = dist;
    }

    const width = Math.ceil(w * 13 + 12);
    const height = Math.ceil(HEX_R * 1.5 * (MAP_ROWS.length - 1) + HEX_R * 2 + 12);
    return { hexes, land, bridges, riverDist, width, height, radius: HEX_R };
  }

  const RS = {
    TERRAINS, TERRAIN_IDS, TERRAIN, RIVER_COLOR, terraformSteps,
    SPIRITS, SPIRIT_IDS, SPIRIT, SPIRIT_MANA, SAGE_SPOTS,
    BUILDINGS, BUILDING_IDS, UPGRADES, COSTS, DIG_RATES, DIGGING_VP, MARKET_INCOME,
    FACTIONS, FACTION_IDS, MANA_ACTIONS, MANA_ACTION,
    BOONS, BOON, BLESSINGS, BLESSING, GOALS, GOAL, CHARTERS, CHARTER,
    TOWN_SIZE, TOWN_POWER, START_VP, ROUNDS, MAX_SAGES, BRIDGES,
    MAP_ROWS, buildTopology,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = RS;
  else root.RS = RS;
})(typeof window !== 'undefined' ? window : globalThis);
