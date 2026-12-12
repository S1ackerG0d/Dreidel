'use strict';

// Realmshapers — static game data shared by the server (require) and the
// browser (window.RS). Terrains, factions, tiles and the map topology.

(function (root) {
  // ---------------------------------------------------------------------------
  // Terrains — a seven-step transformation cycle. Shovels needed to turn one
  // terrain into another = shortest distance around this ring (0–3).
  // ---------------------------------------------------------------------------
  const TERRAINS = [
    { id: 'plains', name: 'Plains', color: '#b9cf5c', glyph: '🌾' },
    { id: 'swamp', name: 'Swamp', color: '#6f5a78', glyph: '🍄' },
    { id: 'lakes', name: 'Lakes', color: '#3f86c9', glyph: '💧' },
    { id: 'forest', name: 'Forest', color: '#2f7a45', glyph: '🌲' },
    { id: 'mountains', name: 'Mountains', color: '#9a9ca6', glyph: '⛰️' },
    { id: 'wasteland', name: 'Wasteland', color: '#c0573a', glyph: '🌋' },
    { id: 'desert', name: 'Desert', color: '#e6c56b', glyph: '🏜️' },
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
    { id: 'flame', name: 'Fire', color: '#e2603b', glyph: '🔥' },
    { id: 'tide', name: 'Water', color: '#3b8fe2', glyph: '🌊' },
    { id: 'stone', name: 'Earth', color: '#a07a4f', glyph: '🪨' },
    { id: 'gale', name: 'Wind', color: '#b7c7d6', glyph: '🌪️' },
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

  // Structure costs and income are per faction (see STD and FACTIONS below).
  const COSTS = {
    sailing: { sages: 1, coins: 4 },
  };
  const DIG_RATES = [3, 2, 1]; // workers per shovel at digging level 0/1/2
  const DIGGING_VP = 6;

  // ---------------------------------------------------------------------------
  // Factions — two peoples per home terrain; only one player per terrain.
  // ---------------------------------------------------------------------------
  const STD = {
    start: { workers: 3, coins: 15, sages: 0, mana: [5, 7, 0] },
    cottages: 2, // starting Cottages
    sailing: 0, sailingMax: 3, digging: 0, diggingMax: 2,
    sailingVp: [0, 2, 3, 4], // points for reaching Sailing level 1, 2, 3
    diggingCost: { workers: 2, coins: 5, sages: 1 },
    // What each structure costs to build or upgrade to. A Market costs half
    // the Coins (marketNear) when an opponent's structure is directly adjacent.
    costs: {
      cottage: { workers: 1, coins: 2 },
      market: { workers: 2, coins: 6 }, marketNear: { workers: 2, coins: 3 },
      shrine: { workers: 2, coins: 5 },
      citadel: { workers: 4, coins: 6 },
      oracle: { workers: 4, coins: 6 },
    },
    // Round income by structure: each list is the total paid for having
    // 0, 1, 2, … of that structure on the board. The Cottage list includes
    // the base Worker you get with no Cottages at all.
    income: {
      cottage: { workers: [1, 2, 3, 4, 5, 6, 7, 8, 8] },
      market: { coins: [0, 2, 4, 6, 8], mana: [0, 1, 2, 4, 6] },
      shrine: { sages: [0, 1, 2, 3] },
      citadel: { mana: [0, 2] },
      oracle: { sages: [0, 1] },
    },
  };
  // A faction's costs/income: the standard ones with some structures replaced.
  const costs = (o) => ({ ...STD.costs, ...o });
  const income = (o) => ({ ...STD.income, ...o });
  // Market at `coins` when next to an opponent, double that otherwise.
  const market = (workers, coins) => ({ market: { workers, coins: coins * 2 }, marketNear: { workers, coins } });
  const FACTIONS = {
    // — Plains —
    hearthfolk: {
      ...STD, name: 'Hearthfolk', home: 'plains', spirits: { stone: 1, gale: 1 },
      costs: costs({ citadel: { workers: 4, coins: 8 } }),
      start: { ...STD.start, mana: [3, 9, 0] },
      diggingCost: { workers: 2, coins: 1, sages: 1 },
      blurb: 'Homely farming folk who never tire of turning the soil.',
      ability: 'Diggers at heart: +1 point for every shovel you use, however you get it.',
      citadelText: 'Citadel — Plough day: immediately and once, take 3 free shovels to use following the usual rules. You may build a Cottage (paying for it) on exactly one of the spaces you transform with them.',
    },
    chanters: {
      ...STD, name: 'Chanters', home: 'plains', spirits: { flame: 1, stone: 1 },
      costs: costs({ citadel: { workers: 4, coins: 8 }, oracle: { workers: 4, coins: 8 } }),
      blurb: 'Hilltop chanters whose hymns grow louder with every neighbour.',
      ability: 'Devotion: whenever at least one opponent takes power because of your building, advance 1 step on a Spirit track of your choice (only 1 in total, however many take it; nothing if everyone declines).',
      citadelText: 'Citadel — Pilgrimage: immediately and once, gain 7 points.',
    },
    // — Swamp —
    mirebrewers: {
      ...STD, name: 'Mirebrewers', home: 'swamp', spirits: { flame: 1, tide: 1 },
      income: income({ market: { coins: [0, 2, 4, 7, 11], mana: [0, 1, 2, 3, 4] }, citadel: { coins: [0, 6] } }),
      blurb: 'Swamp alchemists who boil gold out of glory and glory out of gold.',
      ability: 'Bogstone: at any time on your turn, trade 1 point for 1 Coin, or 2 Coins for 1 point, as often as you like.',
      citadelText: 'Citadel — Great work: immediately and once, gain 12 power. From then on, gain 2 power for every shovel you use, however you get it.',
    },
    mirewardens: {
      ...STD, name: 'Mirewardens', home: 'swamp', spirits: { tide: 1, stone: 1 },
      costs: costs({ oracle: { workers: 4, coins: 10 } }), income: income({ oracle: { sages: [0, 2] } }),
      start: { ...STD.start, workers: 1, sages: 1 }, diggingMax: 0,
      blurb: 'Hooded keepers of the swamp who move the earth with prayer, not muscle.',
      ability: 'Sacred digging: you pay Sages instead of Workers to transform — 1 Sage per step, and each step paid this way gives 2 points. You cannot improve Digging.',
      citadelText: 'Citadel — Ordination: immediately and once, trade up to 3 Workers for 1 Sage each.',
    },
    // — Lakes —
    tidecallers: {
      ...STD, name: 'Tidecallers', home: 'lakes', spirits: { tide: 2 },
      costs: costs({ oracle: { workers: 4, coins: 8 } }), income: income({ citadel: { mana: [0, 4] } }),
      start: { ...STD.start, mana: [3, 9, 0] },
      sailing: 1, sailingMax: 5, sailingVp: [0, 0, 2, 3, 4, 5],
      blurb: 'Boat-dwellers of the lakes who go wherever water flows.',
      ability: 'River towns: when founding a Town, your structures may be joined across one river space. Seafarers: start with Sailing 1; Sailing can be raised to 5.',
      citadelText: 'Citadel — High tide: immediately and once, raise Sailing by 1 for free (and score its points).',
    },
    shoalkin: {
      ...STD, name: 'Shoalkin', home: 'lakes', spirits: { flame: 1, tide: 1, stone: 1, gale: 1 },
      costs: costs({
        cottage: { workers: 2, coins: 3 }, ...market(3, 4), shrine: { workers: 3, coins: 6 },
        citadel: { workers: 5, coins: 8 }, oracle: { workers: 5, coins: 8 },
      }),
      income: income({
        cottage: { workers: [2, 3, 4, 5, 6, 7, 8, 9, 9] }, market: { coins: [0, 2, 4, 6, 9], mana: [0, 2, 4, 6, 8] },
        citadel: { mana: [0, 4] }, oracle: { sages: [0, 2] },
      }),
      start: { ...STD.start, workers: 8, coins: 20, mana: [3, 9, 0] },
      blurb: 'Teeming shore clans who pour into every new town.',
      ability: 'Swarm: +3 Workers every time you found a Town.',
      citadelText: 'Citadel — Bustle (special action, once per round): upgrade a Cottage to a Market for free.',
      citadelAction: 'bustle',
    },
    // — Forest —
    grovekin: {
      ...STD, name: 'Grovekin', home: 'forest', spirits: { tide: 1, gale: 1 },
      costs: costs({ oracle: { workers: 4, coins: 8 } }),
      blurb: 'Quiet forest folk, closest of all to the spirits.',
      ability: 'No special ability.',
      citadelText: 'Citadel — Communion: immediately and once, take a Blessing. Then (special action, once per round) advance 2 steps on one Spirit track (space 10 still needs a key).',
      citadelAction: 'kindle',
    },
    thornweavers: {
      ...STD, name: 'Thornweavers', home: 'forest', spirits: { gale: 2 },
      blurb: 'Hedge-sorcerers who ride the wind from wood to wood.',
      ability: 'Hedge towns: +5 points every time you found a Town.',
      citadelText: 'Citadel — Wild ride (special action, once per round): build a Cottage on any empty Forest, anywhere, for free (no Workers, no Coins, no need to be next to you).',
      citadelAction: 'wildride',
    },
    // — Mountains —
    bridgewrights: {
      ...STD, name: 'Bridgewrights', home: 'mountains', spirits: {},
      costs: costs({
        cottage: { workers: 1, coins: 1 }, ...market(1, 2), shrine: { workers: 1, coins: 4 },
        citadel: { workers: 3, coins: 6 }, oracle: { workers: 3, coins: 6 },
      }),
      income: income({ cottage: { workers: [0, 1, 2, 2, 3, 4, 4, 5, 6] }, shrine: { sages: [0, 1, 1, 2], mana: [0, 0, 5, 5] } }),
      start: { ...STD.start, workers: 2, coins: 10, mana: [3, 9, 0] },
      blurb: 'Mountain engineers who span every river they meet.',
      ability: 'Masons: as an action, build a Bridge for 2 Workers — as many times a round as you like (the power action still works too).',
      citadelText: 'Citadel — Toll roads: every time you pass, +3 points for each of your Bridges that joins two of your structures.',
    },
    deepdelvers: {
      ...STD, name: 'Deepdelvers', home: 'mountains', spirits: { stone: 2 },
      income: income({ market: { coins: [0, 3, 5, 7, 10], mana: [0, 1, 2, 4, 6] } }),
      sailingMax: 0,
      blurb: 'Miners of the mountains who go under whatever is in the way.',
      ability: 'Tunnelling: when you transform or build, you may reach one space further (across one land or river space) by paying 2 more Workers; +4 points each time. Tunnel-reachable structures count as connected in the final network scoring. You have no Sailing.',
      citadelText: 'Citadel — Deep shafts: tunnelling costs only 1 extra Worker.',
    },
    // — Wasteland —
    riftmages: {
      ...STD, name: 'Riftmages', home: 'wasteland', spirits: { flame: 2 },
      costs: costs({ citadel: { workers: 4, coins: 4 }, oracle: { workers: 4, coins: 8 } }), income: income({ citadel: { workers: [0, 2] } }),
      start: { ...STD.start, workers: 4 }, cottages: 1,
      blurb: 'Wild sorcerers of the wasteland who bend time itself.',
      ability: 'Late arrivals: you start with only one Cottage, placed after everyone else’s. You take 2 Blessings instead of 1 when you build a Shrine or the Oracle.',
      citadelText: 'Citadel — Rift (special action, once per round): take a double turn — two actions in a row (passing counts as one).',
      citadelAction: 'rift',
    },
    ashtitans: {
      ...STD, name: 'Ashtitans', home: 'wasteland', spirits: { flame: 1, gale: 1 },
      income: income({ citadel: { mana: [0, 4] } }),
      blurb: 'Hulking titans of the ash plains who flatten any land in two strides.',
      ability: 'Two strides: turning any space into Wasteland always takes exactly 2 shovels, however far it is. (A single free shovel from a Spirit reward is lost.)',
      citadelText: 'Citadel — Stomp (special action, once per round): turn a reachable space into Wasteland with 2 free shovels, then you may build a Cottage there (paying for it).',
      citadelAction: 'stomp',
    },
    // — Desert —
    skyweavers: {
      ...STD, name: 'Skyweavers', home: 'desert', spirits: { flame: 1, gale: 1 },
      sailingMax: 0, diggingMax: 1,
      costs: costs({ citadel: { workers: 4, coins: 10 } }), income: income({ citadel: { sages: [0, 1] } }),
      start: { ...STD.start, mana: [7, 5, 0] },
      blurb: 'Desert mystics who fly over obstacles on woven carpets.',
      ability: 'Sky ride: when you transform or build, you may reach one space further (across one land or river space) by paying 1 more Sage; +4 points each time. Sky-reachable structures count as connected in the final network scoring. You have no Sailing, and can improve Digging only once.',
      citadelText: 'Citadel — Long flight: a sky ride may now cross 2 spaces (land, river or one of each).',
    },
    sandriders: {
      ...STD, name: 'Sandriders', home: 'desert', spirits: { flame: 1, stone: 1 },
      costs: costs({ citadel: { workers: 4, coins: 8 } }), income: income({ market: { coins: [0, 2, 4, 7, 11], mana: [0, 1, 2, 3, 4] } }),
      start: { ...STD.start, workers: 2 }, cottages: 3,
      blurb: 'Caravan nomads of the dunes who arrive in force.',
      ability: 'Caravan: you start with 3 Cottages. Place the third after everyone has placed their second (but before the Riftmages).',
      citadelText: 'Citadel — Dust storm (special action, once per round): turn a space directly next to one of your structures into Desert for free (not across a river or bridge), then you may build a Cottage there (paying for it). It is not a shovel.',
      citadelAction: 'duststorm',
    },
  };
  for (const [id, f] of Object.entries(FACTIONS)) {
    f.id = id;
    f.color = TERRAIN[f.home].color;
  }
  const FACTION_IDS = Object.keys(FACTIONS);

  // Shovels needed to turn `from` into `to` for a faction (Ashtitans always
  // need exactly 2 to reach their home terrain).
  function shovelsNeeded(fid, from, to) {
    if (from === to) return 0;
    const f = FACTIONS[fid];
    if (fid === 'ashtitans' && f && to === f.home) return 2;
    return terraformSteps(from, to);
  }
  // How many spaces a Deepdelver tunnel or Skyweaver ride may cross.
  function skipRange(fid, hasCitadel) {
    if (fid === 'deepdelvers') return 1;
    if (fid === 'skyweavers') return hasCitadel ? 2 : 1;
    return 0;
  }
  function skipCost(fid, hasCitadel) {
    if (fid === 'deepdelvers') return { workers: hasCitadel ? 1 : 2 };
    if (fid === 'skyweavers') return { sages: 1 };
    return null;
  }
  const SKIP_VP = 4;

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

  // Boons: taken when passing and applied to the following round (the starting
  // boon applies to round 1). `gain` is paid at once when the boon is taken;
  // Sailing and special actions work during the following round; `pass` points
  // are scored when passing at the end of it.
  const BOONS = [
    { id: 'b1', gain: { sages: 1 }, text: '+1 Sage' },
    { id: 'b2', gain: { workers: 1, mana: 3 }, text: '+1 Worker, +3 power' },
    { id: 'b3', gain: { coins: 6 }, text: '+6 Coins' },
    { id: 'b4', gain: { mana: 3 }, sailing: 1, text: '+3 power; Sailing +1 next round' },
    { id: 'b5', gain: { coins: 2 }, action: 'shovel', text: '+2 Coins; special action: 1 free shovel' },
    { id: 'b6', gain: { coins: 4 }, action: 'spirit', text: '+4 Coins; special action: +1 on a Spirit track' },
    { id: 'b7', gain: { coins: 2 }, pass: 'cottage', text: '+2 Coins; on passing, 1 point per Cottage' },
    { id: 'b8', gain: { workers: 1 }, pass: 'market', text: '+1 Worker; on passing, 2 points per Market' },
    { id: 'b9', gain: { workers: 2 }, pass: 'great', text: '+2 Workers; on passing, 4 points each for your Citadel and Oracle' },
  ];
  const BOON = Object.fromEntries(BOONS.map((b) => [b.id, b]));

  // Blessings: taken when building a Shrine or the Oracle. One of each per player.
  const BLESSINGS = [
    { id: 'f1', spirit: 'flame', steps: 3, copies: 1, text: '+3 Fire' },
    { id: 'f2', spirit: 'tide', steps: 3, copies: 1, text: '+3 Water' },
    { id: 'f3', spirit: 'stone', steps: 3, copies: 1, text: '+3 Earth' },
    { id: 'f4', spirit: 'gale', steps: 3, copies: 1, text: '+3 Wind' },
    { id: 'f5', spirit: 'flame', steps: 2, copies: 3, town6: true, text: '+2 Fire; Towns need a total value of only 6' },
    { id: 'f6', spirit: 'tide', steps: 2, copies: 3, action: 'spirit', text: '+2 Water; special action: +1 on a Spirit track' },
    { id: 'f7', spirit: 'stone', steps: 2, copies: 3, income: { workers: 1, mana: 1 }, text: '+2 Earth; +1 Worker, +1 power income' },
    { id: 'f8', spirit: 'gale', steps: 2, copies: 3, income: { mana: 4 }, text: '+2 Wind; +4 power income' },
    { id: 'f9', spirit: 'flame', steps: 1, copies: 3, income: { coins: 3 }, text: '+1 Fire; +3 Coins income' },
    { id: 'f10', spirit: 'tide', steps: 1, copies: 3, marketVp: 3, text: '+1 Water; +3 points whenever you build a Market' },
    { id: 'f11', spirit: 'stone', steps: 1, copies: 3, cottageVp: 2, text: '+1 Earth; +2 points whenever you build a Cottage' },
    { id: 'f12', spirit: 'gale', steps: 1, copies: 3, passMarkets: [0, 2, 3, 3, 4], text: '+1 Wind; on passing, 2/3/3/4 points for 1/2/3/4 Markets' },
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
    { id: 't4', vp: 6, reward: { mana: 8 }, text: '6 points + 8 power' },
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
  // shifted half a hex right). The board is fixed: '~' is river and every other
  // letter is a land space's starting terrain (see MAP_KEY), 11 of each type.
  // ---------------------------------------------------------------------------
  const MAP_KEY = { m: 'plains', b: 'swamp', t: 'lakes', w: 'forest', c: 'mountains', a: 'wasteland', d: 'desert' };
  const MAP_ROWS = [
    'mcwtdambawtab',
    'd~~mb~~db~~d',
    '~~b~c~w~w~c~~',
    'wtd~~at~a~am',
    'bmatbmcd~~wbt',
    'cw~~dw~~~mcm',
    '~~~c~a~w~dbtd',
    'dtm~~~tb~cmc',
    'abctawdmc~twa',
  ];
  const HEX_R = 30;

  function buildTopology() {
    const w = Math.sqrt(3) * HEX_R;
    const hexes = [];
    const at = {};
    MAP_ROWS.forEach((row, r) => {
      [...row].forEach((ch, c) => {
        const h = {
          id: hexes.length, r, c, river: ch === '~', terrain: MAP_KEY[ch] || null,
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
    BUILDINGS, BUILDING_IDS, UPGRADES, COSTS, DIG_RATES, DIGGING_VP,
    FACTIONS, FACTION_IDS, shovelsNeeded, skipRange, skipCost, SKIP_VP, MANA_ACTIONS, MANA_ACTION,
    BOONS, BOON, BLESSINGS, BLESSING, GOALS, GOAL, CHARTERS, CHARTER,
    TOWN_SIZE, TOWN_POWER, START_VP, ROUNDS, MAX_SAGES, BRIDGES,
    MAP_KEY, MAP_ROWS, buildTopology,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = RS;
  else root.RS = RS;
})(typeof window !== 'undefined' ? window : globalThis);
