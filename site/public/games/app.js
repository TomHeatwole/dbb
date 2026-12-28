(() => {
  const API = '/api/games';
  const POLL_MS = 900;
  const GAMES = [
    {
      id: 'herd',
      name: 'Herd',
      blurb: 'Herd mentality wins.',
      hostIsPlayer: true,
    },
    {
      id: 'ransom',
      name: 'Ransom',
      blurb: 'Host on the TV. Play from your phone.',
      hostIsPlayer: false,
    },
  ];

  const app = document.getElementById('app');
  const overlayRoot = document.getElementById('game-overlay');
  const mooLayer = document.getElementById('moo-bubbles');
  const state = {
    screen: 'picker',
    gameId: null,
    hostOpen: false,
    joinOpen: false,
    inviteJoin: false,
    code: '',
    name: '',
    answerDraft: '',
    error: '',
    busy: false,
    room: null,
    role: null,
    token: null,
    toast: '',
    toastKind: '',
    lastSkipNoticeId: 0,
    _skipNoticeSynced: false,
    lastMooId: 0,
    lastMadCowId: null,
    revealTick: 0,
    judgingStartedAt: 0,
    serverSkew: 0,
    settingsOpen: false,
    settingsTab: 'history',
    chatOpen: false,
    chatDraft: '',
    chatSeenId: 0,
    chatBusy: false,
    chatRoom: '',
    lastChatBubbleId: 0,
    overrideOpen: false,
    manualJudge: false,
    overrideGroups: {},
    scoreDraft: {},
    madCowDraft: '',
    historyRound: null,
    howToOpen: false,
    reclaimOpen: false,
    reclaimPlayers: [],
    canLateJoin: false,
    lateJoinOpen: false,
    lateJoinPending: false,
    lateJoinRequestId: '',
    cowLook: { color: 0, hair: 0, glasses: 0 },
    ransomLook: { mask: 0, color: 0, outfit: 0 },
    testAccess: false,
    testOpen: false,
    testAsHost: true,
    testAsTv: false,
    testBotCount: 3,
    playFromDevice: false,
    playFromDeviceOpen: false,
    deviceTipOpen: false,
    ransomDraft: null,
    ransomSelectedId: '',
    ransomFilter: '',
    ransomHostPage: '',
    ransomHostMatchId: '',
    ransomIntroStarted: false,
    ransomScoreboardSpoken: '',
    ransomVoteHurrySpoken: '',
    ransomWriteHurrySpoken: '',
    ransomEditMatchupId: '',
    ransomRevealTick: 0,
    ransomTvPulse: '',
    streamHost: false,
    _ransomDrag: null,
    _ransomDragMoved: false,
    _herdKey: '',
    _revealFrame: '',
    _answerEpoch: -1,
    _answerTimerHandledRound: 0,
    _hasAnsweredThisRound: false,
  };

  let ransomShowToken = 0;
  let pollTimer = null;
  let lateJoinPollTimer = null;
  let answerTimerInterval = null;
  let toastTimer = null;
  let revealTimer = null;
  let judgingTimer = null;
  let lastRenderKey = '';
  let lastOverlayKey = '';
  let audioCtx = null;
  const mooClipCache = [];

  /** 20 distinct CC0 cow-moo recordings in audio/moos/ */
  const MOO_VARIANT_COUNT = 20;
  const MOO_LONG_VARIANTS = [0, 7, 11, 12, 13, 14, 15, 16, 17, 18, 19];
  let pendingChatBubbles = [];
  let ransomTheme = null;
  let ransomRevealTimer = null;
  let ransomTvPulseTimer = 0;
  let ransomRevealSfx = { matchId: '', a: 0, b: 0, settled: false, collecting: false, shown: 0 };
  let mooBag = [];
  let mooBagLong = null;
  let lastMooVariant = -1;

  function gameById(id) {
    return GAMES.find((game) => game.id === id) || null;
  }

  function currentGame() {
    return gameById(state.gameId) || gameById(state.room?.gameId) || GAMES[0];
  }

  function isHerd() {
    return currentGame()?.id === 'herd';
  }

  function isRansom() {
    return currentGame()?.id === 'ransom';
  }

  function ransomMark() {
    return `
      <svg class="ransom-mark" viewBox="0 0 84 84" aria-hidden="true">
        <rect x="8" y="14" width="68" height="56" rx="8" fill="#f4e4c4" stroke="#1b1410" stroke-width="4"/>
        <path d="M18 30h48M18 42h36M18 54h42" stroke="#1b1410" stroke-width="4" stroke-linecap="round"/>
        <circle cx="62" cy="54" r="10" fill="#c81e1e" stroke="#1b1410" stroke-width="3"/>
        <path d="M58 54h8M62 50v8" stroke="#f4e4c4" stroke-width="2.4" stroke-linecap="round"/>
      </svg>
    `;
  }

  const RANSOM_MASK_COUNT = 6;
  const RANSOM_COLOR_COUNT = 5;
  const RANSOM_OUTFIT_COUNT = 4;
  const RANSOM_MASK_LABELS = ['Ski mask', 'Tube sock', 'Paper bag', 'Pantyhose', 'Bandana', 'Hockey mask'];
  const RANSOM_COLOR_LABELS = ['Black', 'Olive', 'Burgundy', 'Navy', 'Cream'];
  const RANSOM_OUTFIT_LABELS = ['Stripes', 'Hoodie', 'Turtleneck', 'Leather'];
  const RANSOM_COLORS = [
    { fill: '#1c1c1c', shade: '#0b0b0b' },
    { fill: '#4a5a32', shade: '#2d381e' },
    { fill: '#7a1f2b', shade: '#4a121a' },
    { fill: '#1e3358', shade: '#101c33' },
    { fill: '#e6d3a8', shade: '#c2ae82' },
  ];

  function defaultRansomLook() {
    return { mask: 0, color: 0, outfit: 0 };
  }

  function normalizeRansomLook(look) {
    const raw = look && typeof look === 'object' ? look : {};
    const clamp = (value, count) => {
      const n = Number(value);
      if (!Number.isFinite(n)) return 0;
      return ((Math.floor(n) % count) + count) % count;
    };
    return {
      mask: clamp(raw.mask, RANSOM_MASK_COUNT),
      color: clamp(raw.color, RANSOM_COLOR_COUNT),
      outfit: clamp(raw.outfit, RANSOM_OUTFIT_COUNT),
    };
  }

  function loadStoredRansomLook() {
    try {
      const raw = localStorage.getItem('ransom-look');
      if (raw) return normalizeRansomLook(JSON.parse(raw));
    } catch {
      // ignore
    }
    return defaultRansomLook();
  }

  function persistRansomLook() {
    try {
      localStorage.setItem('ransom-look', JSON.stringify(normalizeRansomLook(state.ransomLook)));
    } catch {
      // ignore
    }
  }

  function ransomLookKey(look) {
    const n = normalizeRansomLook(look);
    return `${n.mask}.${n.color}.${n.outfit}`;
  }

  function ransomLookLabel(axis) {
    const look = normalizeRansomLook(state.ransomLook);
    if (axis === 'mask') return RANSOM_MASK_LABELS[look.mask];
    if (axis === 'color') return RANSOM_COLOR_LABELS[look.color];
    return RANSOM_OUTFIT_LABELS[look.outfit];
  }

  function playerRansomLook(player) {
    return normalizeRansomLook(player?.look || player?.cowLook);
  }

  function inRansomLobbyScreen() {
    return Boolean(isRansom() && state.room && (state.screen === 'host' || state.screen === 'player') && state.room.phase === 'lobby');
  }

  async function syncRansomLookToServer() {
    if (!inRansomLobbyScreen() || !state.token || !state.room?.code || !state.room?.you?.id) return;
    try {
      const data = await api('POST', {
        action: 'setCowLook',
        code: state.room.code,
        token: state.token,
        look: normalizeRansomLook(state.ransomLook),
      });
      applyRoom(data.room);
    } catch (e) {
      setToast(e.message);
    }
  }

  function cycleRansomLook(axis, dir) {
    const counts = { mask: RANSOM_MASK_COUNT, color: RANSOM_COLOR_COUNT, outfit: RANSOM_OUTFIT_COUNT };
    const n = counts[axis];
    if (!n) return;
    const look = normalizeRansomLook(state.ransomLook);
    look[axis] = (look[axis] + dir + n) % n;
    state.ransomLook = look;
    persistRansomLook();
    render();
    if (inRansomLobbyScreen()) syncRansomLookToServer();
  }

  function ransomOutfitSvg(outfit, color) {
    if (outfit === 1) {
      return `
        <path d="M16 58 Q18 46 40 44 Q62 46 64 58 L64 78 L16 78 Z" fill="${color.fill}" stroke="#1b1410" stroke-width="2.4"/>
        <path d="M28 46 Q40 54 52 46" fill="none" stroke="${color.shade}" stroke-width="3"/>
      `;
    }
    if (outfit === 2) {
      return `
        <path d="M18 58 Q20 48 40 46 Q60 48 62 58 L62 78 L18 78 Z" fill="#2a2420" stroke="#1b1410" stroke-width="2.4"/>
        <rect x="30" y="44" width="20" height="10" rx="4" fill="#3a332e" stroke="#1b1410" stroke-width="2"/>
      `;
    }
    if (outfit === 3) {
      return `
        <path d="M16 58 Q18 46 40 44 Q62 46 64 58 L64 78 L16 78 Z" fill="#2b211c" stroke="#1b1410" stroke-width="2.4"/>
        <path d="M40 48 L40 78" stroke="#c9a36a" stroke-width="2"/>
        <path d="M22 52 L30 60 M58 52 L50 60" stroke="#1b1410" stroke-width="2"/>
      `;
    }
    return `
      <path d="M16 58 Q18 46 40 44 Q62 46 64 58 L64 78 L16 78 Z" fill="#f4f0e6" stroke="#1b1410" stroke-width="2.4"/>
      <path d="M18 54h44M18 60h44M18 66h44M18 72h44" stroke="#1b1410" stroke-width="3"/>
    `;
  }

  function ransomMaskSvg(mask, color) {
    const fill = color.fill;
    const shade = color.shade;
    if (mask === 1) {
      return `
        <ellipse cx="40" cy="30" rx="18" ry="20" fill="${fill}" stroke="#1b1410" stroke-width="2.4"/>
        <ellipse cx="54" cy="22" rx="7" ry="5" fill="${shade}" stroke="#1b1410" stroke-width="2"/>
        <ellipse cx="33" cy="28" rx="3.2" ry="4" fill="#f6ead4"/>
        <ellipse cx="46" cy="28" rx="3.2" ry="4" fill="#f6ead4"/>
        <circle cx="33" cy="28.5" r="1.5" fill="#1b1410"/>
        <circle cx="46" cy="28.5" r="1.5" fill="#1b1410"/>
      `;
    }
    if (mask === 2) {
      return `
        <path d="M24 14 H56 L58 48 H22 Z" fill="#c9a36a" stroke="#1b1410" stroke-width="2.4"/>
        <path d="M24 14 L40 20 L56 14" fill="#b89058" stroke="#1b1410" stroke-width="2"/>
        <circle cx="33" cy="30" r="3.4" fill="#1b1410"/>
        <circle cx="47" cy="30" r="3.4" fill="#1b1410"/>
        <path d="M34 40 Q40 43 46 40" fill="none" stroke="#1b1410" stroke-width="2"/>
      `;
    }
    if (mask === 3) {
      return `
        <ellipse cx="40" cy="29" rx="18" ry="21" fill="#c4a07a" stroke="#1b1410" stroke-width="2.4"/>
        <ellipse cx="40" cy="29" rx="18" ry="21" fill="${fill}" opacity="0.42"/>
        <path d="M40 9 V50" stroke="#1b1410" stroke-width="1.4" opacity="0.55"/>
        <path d="M28 14 Q40 8 52 14" fill="none" stroke="#1b1410" stroke-width="2"/>
        <ellipse cx="48" cy="10" rx="5" ry="3.4" fill="#b08968" stroke="#1b1410" stroke-width="1.6"/>
        <ellipse cx="33" cy="27" rx="2.4" ry="3" fill="#1b1410" opacity="0.7"/>
        <ellipse cx="47" cy="27" rx="2.4" ry="3" fill="#1b1410" opacity="0.7"/>
        <path d="M34 38 Q40 41 46 38" fill="none" stroke="#1b1410" stroke-width="1.6" opacity="0.7"/>
      `;
    }
    if (mask === 4) {
      return `
        <ellipse cx="40" cy="26" rx="16" ry="16" fill="#e0b089" stroke="#1b1410" stroke-width="2.2"/>
        <circle cx="33" cy="23" r="2.1" fill="#1b1410"/>
        <circle cx="47" cy="23" r="2.1" fill="#1b1410"/>
        <path d="M22 28 Q40 46 58 28 L57 42 Q40 54 23 42 Z" fill="${fill}" stroke="#1b1410" stroke-width="2.2"/>
        <path d="M56 32 L66 28 L64 38 Z" fill="${shade}" stroke="#1b1410" stroke-width="1.8"/>
      `;
    }
    if (mask === 5) {
      return `
        <ellipse cx="40" cy="30" rx="17" ry="19" fill="#f3f0e6" stroke="#1b1410" stroke-width="2.4"/>
        <path d="M28 22 H52 M26 30 H54 M28 38 H52" stroke="#1b1410" stroke-width="1.6"/>
        <circle cx="33" cy="28" r="3" fill="#1b1410"/>
        <circle cx="47" cy="28" r="3" fill="#1b1410"/>
        <path d="M34 40 H46" stroke="#1b1410" stroke-width="2"/>
        <path d="M24 18 Q40 10 56 18" fill="none" stroke="${fill}" stroke-width="3"/>
      `;
    }
    return `
      <ellipse cx="40" cy="30" rx="18" ry="20" fill="${fill}" stroke="#1b1410" stroke-width="2.4"/>
      <rect x="27" y="24" width="26" height="8" rx="3" fill="#f6ead4" stroke="#1b1410" stroke-width="1.6"/>
      <circle cx="33" cy="28" r="1.7" fill="#1b1410"/>
      <circle cx="47" cy="28" r="1.7" fill="#1b1410"/>
      <ellipse cx="40" cy="40" rx="5" ry="3" fill="${shade}"/>
    `;
  }

  function criminalSvg(look) {
    const n = normalizeRansomLook(look);
    const color = RANSOM_COLORS[n.color] || RANSOM_COLORS[0];
    return `
      <svg viewBox="0 0 80 80" aria-hidden="true" class="criminal-svg">
        ${ransomOutfitSvg(n.outfit, color)}
        <ellipse cx="40" cy="30" rx="16" ry="18" fill="#e0b089" stroke="#1b1410" stroke-width="2.2"/>
        ${ransomMaskSvg(n.mask, color)}
      </svg>
    `;
  }

  function renderRansomCustomizer({ inLobby = false } = {}) {
    return `
      <div class="cow-customizer ransom-customizer">
        <p class="cow-customizer-title">${inLobby ? 'Your disguise' : 'Pick your disguise'}</p>
        ${inLobby ? '<p class="lede cow-customizer-note">Change your look anytime before the game starts.</p>' : ''}
        <div class="cow-preview criminal-preview">${criminalSvg(state.ransomLook)}</div>
        <div class="cow-option-row">
          <span class="cow-option-label">Mask</span>
          <button class="cow-cycle-btn" type="button" data-action="ransom-cycle" data-axis="mask" data-dir="-1" aria-label="Previous mask">‹</button>
          <span class="cow-option-value">${escapeHtml(ransomLookLabel('mask'))}</span>
          <button class="cow-cycle-btn" type="button" data-action="ransom-cycle" data-axis="mask" data-dir="1" aria-label="Next mask">›</button>
        </div>
        <div class="cow-option-row">
          <span class="cow-option-label">Color</span>
          <button class="cow-cycle-btn" type="button" data-action="ransom-cycle" data-axis="color" data-dir="-1" aria-label="Previous color">‹</button>
          <span class="cow-option-value">${escapeHtml(ransomLookLabel('color'))}</span>
          <button class="cow-cycle-btn" type="button" data-action="ransom-cycle" data-axis="color" data-dir="1" aria-label="Next color">›</button>
        </div>
        <div class="cow-option-row">
          <span class="cow-option-label">Outfit</span>
          <button class="cow-cycle-btn" type="button" data-action="ransom-cycle" data-axis="outfit" data-dir="-1" aria-label="Previous outfit">‹</button>
          <span class="cow-option-value">${escapeHtml(ransomLookLabel('outfit'))}</span>
          <button class="cow-cycle-btn" type="button" data-action="ransom-cycle" data-axis="outfit" data-dir="1" aria-label="Next outfit">›</button>
        </div>
      </div>
    `;
  }

  function ransomPortrait(player, sizeClass = '') {
    return `<span class="ransom-portrait ${sizeClass}">${criminalSvg(playerRansomLook(player))}</span>`;
  }

  function setMetaContent(selector, content) {
    const el = document.head.querySelector(selector);
    if (el) el.setAttribute('content', content);
  }

  function syncGameShareMeta(game) {
    const title = `Join my game of ${game.name}`;
    const image = game.id === 'ransom'
      ? 'https://www.hwangdynasty.com/games/og-ransom.png'
      : 'https://www.hwangdynasty.com/games/og-herd.png';
    const url = `https://www.hwangdynasty.com/games/${game.id}`;
    setMetaContent('meta[name="description"]', title);
    setMetaContent('meta[property="og:title"]', title);
    setMetaContent('meta[property="og:description"]', title);
    setMetaContent('meta[property="og:image"]', image);
    setMetaContent('meta[property="og:image:secure_url"]', image);
    setMetaContent('meta[property="og:url"]', url);
    setMetaContent('meta[property="og:site_name"]', game.name);
    setMetaContent('meta[name="twitter:title"]', title);
    setMetaContent('meta[name="twitter:description"]', title);
    setMetaContent('meta[name="twitter:image"]', image);
  }

  function syncTheme() {
    const ransom = isRansom() && state.screen !== 'picker';
    document.body.classList.toggle('theme-ransom', ransom);
    const game = currentGame();
    if (state.screen === 'picker' || !game) {
      document.title = 'Games';
      return;
    }
    document.title = state.room?.code
      ? `${game.name} · ${state.room.code}`
      : `Join my game of ${game.name}`;
    syncGameShareMeta(game);
  }

  function youId() {
    return state.room?.you?.id || null;
  }

  function youPlayer() {
    return (state.room?.players || []).find((p) => p.id === youId()) || null;
  }

  function hasSubmittedAnswer() {
    if (state.room?.phase !== 'answering') return false;
    if (state._hasAnsweredThisRound) return true;
    if (youPlayer()?.answered) return true;
    const yours = state.room?.you?.answer;
    return yours !== undefined && yours !== null && String(yours).length > 0;
  }

  function sortPlayersForHerd(players) {
    const me = youId();
    return [...(players || [])].sort((a, b) => {
      const sa = Number(a.score || 0);
      const sb = Number(b.score || 0);
      if (sb !== sa) return sb - sa;
      if (me && a.id === me && b.id !== me) return -1;
      if (me && b.id === me && a.id !== me) return 1;
      return 0;
    });
  }

  function cowNameLine(p) {
    const hostMark = p.isHost
      ? '<span class="host-badge" title="Host" aria-label="Host">★</span>'
      : '';
    const botMark = p.isBot
      ? '<span class="bot-badge" title="AI cow" aria-label="AI cow">AI</span>'
      : '';
    return `${hostMark}${botMark}<span class="cow-name">${escapeHtml(p.name)}</span>`;
  }

  function inGame() {
    return Boolean(state.room && state.room.phase && state.room.phase !== 'lobby');
  }

  const TARGET_SCORE_CHOICES = [5, 6, 7, 8, 10, 12, 15];
  const ANSWER_TIMER_CHOICES = [15, 20, 30, 45, 60, 90, 120];
  const HERD_NO_ANSWER = 'No Answer';

  function targetScoreValue() {
    const n = Number(state.room?.targetScore);
    return Number.isFinite(n) && n > 0 ? n : 8;
  }

  function playToKicker() {
    return `first to ${targetScoreValue()}`;
  }

  function answerTimerSecFromRoom() {
    const n = Number(state.room?.answerTimerSec);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  function answerDeadlineMs() {
    const parsed = Date.parse(state.room?.answerDeadlineAt || '');
    return Number.isFinite(parsed) ? parsed : null;
  }

  function answerSecondsLeft() {
    const deadline = answerDeadlineMs();
    if (deadline == null) return null;
    const now = Date.now() - (state.serverSkew || 0);
    return Math.max(0, Math.ceil((deadline - now) / 1000));
  }

  const COW_COLOR_COUNT = 5;
  const COW_HAIR_COUNT = 4;
  const COW_GLASSES_COUNT = 4;
  const COW_COLORS = [
    { fill: '#fff6e4', spot: '#2b2b2b', muzzle: '#f3b7c4', ear: '#f3b7c4' },
    { fill: '#dbefff', spot: '#284b6b', muzzle: '#b8d4f0', ear: '#c5dff5' },
    { fill: '#dbf5e4', spot: '#2f5e42', muzzle: '#bde8cc', ear: '#c8efd8' },
    { fill: '#ffe9b8', spot: '#6b4a12', muzzle: '#f5d49a', ear: '#f5d9a8' },
    { fill: '#eadcff', spot: '#4a3268', muzzle: '#d9c8f5', ear: '#e2d0fa' },
  ];
  const COW_COLOR_LABELS = ['Cream', 'Sky', 'Mint', 'Butter', 'Lilac'];
  const COW_HAIR_LABELS = ['Bald', 'Bangs', 'Mohawk', 'Curly'];
  const COW_GLASSES_LABELS = ['None', 'Round', 'Square', 'Shades'];

  function defaultCowLook() {
    return { color: 0, hair: 0, glasses: 0 };
  }

  function normalizeCowLook(look) {
    const raw = look && typeof look === 'object' ? look : {};
    const clamp = (v, n) => {
      const x = Number(v);
      if (!Number.isFinite(x)) return 0;
      return ((Math.floor(x) % n) + n) % n;
    };
    return {
      color: clamp(raw.color, COW_COLOR_COUNT),
      hair: clamp(raw.hair, COW_HAIR_COUNT),
      glasses: clamp(raw.glasses, COW_GLASSES_COUNT),
    };
  }

  function loadStoredCowLook() {
    try {
      const raw = localStorage.getItem('herd-cow-look');
      if (raw) return normalizeCowLook(JSON.parse(raw));
    } catch {
      // ignore
    }
    return defaultCowLook();
  }

  function persistCowLook() {
    try {
      localStorage.setItem('herd-cow-look', JSON.stringify(normalizeCowLook(state.cowLook)));
    } catch {
      // ignore
    }
  }

  function cowLookLabel(axis) {
    const look = normalizeCowLook(state.cowLook);
    if (axis === 'color') return COW_COLOR_LABELS[look.color];
    if (axis === 'hair') return COW_HAIR_LABELS[look.hair];
    return COW_GLASSES_LABELS[look.glasses];
  }

  function inLobbyScreen() {
    return Boolean(isHerd() && state.room && (state.screen === 'host' || state.screen === 'player'));
  }

  async function syncCowLookToServer() {
    if (!inLobbyScreen() || !state.token || !state.room?.code) return;
    try {
      const data = await api('POST', {
        action: 'setCowLook',
        code: state.room.code,
        token: state.token,
        cowLook: normalizeCowLook(state.cowLook),
      });
      applyRoom(data.room);
    } catch (e) {
      setToast(e.message);
    }
  }

  function cycleCowLook(axis, dir) {
    const counts = { color: COW_COLOR_COUNT, hair: COW_HAIR_COUNT, glasses: COW_GLASSES_COUNT };
    const n = counts[axis];
    if (!n) return;
    const look = normalizeCowLook(state.cowLook);
    look[axis] = (look[axis] + dir + n) % n;
    state.cowLook = look;
    persistCowLook();
    if (inLobbyScreen()) syncCowLookToServer();
    render();
  }

  function cowLookKey(look) {
    const n = normalizeCowLook(look);
    return `${n.color}.${n.hair}.${n.glasses}`;
  }

  function cowHairSvg(hair, fill, stroke) {
    if (hair === 1) {
      return `<path d="M20 19 Q32 11 44 19 Q36 17 32 16 Q28 17 20 19 Z" fill="${fill}" stroke="${stroke}" stroke-width="2"/>`;
    }
    if (hair === 2) {
      return `<path d="M29 11 L32 5 L35 11 L35 20 L29 20 Z" fill="${stroke}" stroke="${stroke}" stroke-width="1.5"/>`;
    }
    if (hair === 3) {
      return `<circle cx="24" cy="13" r="3" fill="${fill}" stroke="${stroke}" stroke-width="1.8"/><circle cx="32" cy="10" r="3.2" fill="${fill}" stroke="${stroke}" stroke-width="1.8"/><circle cx="40" cy="13" r="3" fill="${fill}" stroke="${stroke}" stroke-width="1.8"/>`;
    }
    return '';
  }

  function cowGlassesSvg(glasses) {
    if (glasses === 1) {
      return `<circle cx="25" cy="36" r="4.5" fill="none" stroke="#1b2416" stroke-width="2"/><circle cx="39" cy="36" r="4.5" fill="none" stroke="#1b2416" stroke-width="2"/><line x1="29.5" y1="36" x2="34.5" y2="36" stroke="#1b2416" stroke-width="2"/>`;
    }
    if (glasses === 2) {
      return `<rect x="19.5" y="31.5" width="11" height="9" rx="1.5" fill="none" stroke="#1b2416" stroke-width="2"/><rect x="33.5" y="31.5" width="11" height="9" rx="1.5" fill="none" stroke="#1b2416" stroke-width="2"/><line x1="30.5" y1="36" x2="33.5" y2="36" stroke="#1b2416" stroke-width="2"/>`;
    }
    if (glasses === 3) {
      return `<rect x="19" y="31" width="12" height="10" rx="4" fill="#1b2416" opacity="0.88"/><rect x="33" y="31" width="12" height="10" rx="4" fill="#1b2416" opacity="0.88"/><line x1="31" y1="36" x2="33" y2="36" stroke="#1b2416" stroke-width="2.5"/>`;
    }
    return '';
  }

  function madCowSvg(seed) {
    const shift = (seed || 0) % 3;
    const spots = [[22, 28, 7], [46, 24, 5], [38, 40, 6]]
      .map(([x, y, r], i) => {
        const dx = ((i + shift) % 3) - 1;
        return `<circle cx="${x + dx * 2}" cy="${y}" r="${r}" fill="#8b1010"/>`;
      })
      .join('');
    return `
      <svg viewBox="0 0 64 64" aria-hidden="true" class="cow-svg cow-svg--mad">
        <ellipse cx="32" cy="38" rx="20" ry="15" fill="#e02222" stroke="#1b2416" stroke-width="2.5"/>
        <ellipse cx="16" cy="24" rx="8" ry="10" fill="#e02222" stroke="#1b2416" stroke-width="2.5"/>
        <ellipse cx="48" cy="24" rx="8" ry="10" fill="#e02222" stroke="#1b2416" stroke-width="2.5"/>
        <ellipse cx="16" cy="24" rx="4" ry="5.5" fill="#ff8a8a"/>
        <ellipse cx="48" cy="24" rx="4" ry="5.5" fill="#ff8a8a"/>
        ${spots}
        <path d="M21 32.5 L27.5 34.5" stroke="#1b2416" stroke-width="2.4" stroke-linecap="round"/>
        <path d="M43 32.5 L36.5 34.5" stroke="#1b2416" stroke-width="2.4" stroke-linecap="round"/>
        <circle cx="25" cy="36.5" r="2.3" fill="#1b2416"/>
        <circle cx="39" cy="36.5" r="2.3" fill="#1b2416"/>
        <ellipse cx="32" cy="45.5" rx="8" ry="5.5" fill="#ff8a8a" stroke="#1b2416" stroke-width="2"/>
        <circle cx="29.2" cy="46" r="1.3" fill="#4a0a0a"/>
        <circle cx="34.8" cy="46" r="1.3" fill="#4a0a0a"/>
        <g class="cow-steam" aria-hidden="true">
          <path d="M27.5 47 Q25.5 42 27.5 37" fill="none" stroke="#fff4ea" stroke-width="2" opacity="0.9"/>
          <path d="M32 48 Q30 43 32 38" fill="none" stroke="#fff4ea" stroke-width="2" opacity="0.75"/>
          <path d="M36.5 47 Q34.5 42 36.5 37" fill="none" stroke="#fff4ea" stroke-width="2" opacity="0.9"/>
        </g>
      </svg>
    `;
  }

  function cowSvg(seedOrOpts, madCowLegacy) {
    let opts;
    if (typeof seedOrOpts === 'object' && seedOrOpts !== null) {
      opts = seedOrOpts;
    } else {
      opts = { seed: seedOrOpts, madCow: madCowLegacy, look: null };
    }
    const madCow = Boolean(opts.madCow);
    const seed = Number(opts.seed) || 0;
    if (madCow) return madCowSvg(seed);

    const look = normalizeCowLook(opts.look || defaultCowLook());
    const palette = COW_COLORS[look.color] || COW_COLORS[0];
    const shift = seed % 3;
    const spots = [[22, 28, 7], [46, 24, 5], [38, 40, 6]]
      .map(([x, y, r], i) => {
        const dx = ((i + shift) % 3) - 1;
        return `<circle cx="${x + dx * 2}" cy="${y}" r="${r}" fill="${palette.spot}"/>`;
      })
      .join('');
    const hairOnTop = cowHairSvg(look.hair, palette.fill, palette.spot);
    return `
      <svg viewBox="0 0 64 64" aria-hidden="true" class="cow-svg">
        <ellipse cx="32" cy="38" rx="20" ry="15" fill="${palette.fill}" stroke="#1b2416" stroke-width="2.5"/>
        <ellipse cx="16" cy="24" rx="8" ry="10" fill="${palette.fill}" stroke="#1b2416" stroke-width="2.5"/>
        <ellipse cx="48" cy="24" rx="8" ry="10" fill="${palette.fill}" stroke="#1b2416" stroke-width="2.5"/>
        <ellipse cx="16" cy="24" rx="4" ry="5.5" fill="${palette.ear}"/>
        <ellipse cx="48" cy="24" rx="4" ry="5.5" fill="${palette.ear}"/>
        ${hairOnTop}
        ${spots}
        ${look.glasses === 3 ? '' : '<circle cx="25" cy="36" r="2.5" fill="#1b2416"/><circle cx="39" cy="36" r="2.5" fill="#1b2416"/>'}
        ${cowGlassesSvg(look.glasses)}
        <ellipse cx="32" cy="45" rx="8" ry="5.5" fill="${palette.muzzle}" stroke="#1b2416" stroke-width="2"/>
        <circle cx="29.2" cy="45" r="1.2" fill="#1b2416"/>
        <circle cx="34.8" cy="45" r="1.2" fill="#1b2416"/>
      </svg>
    `;
  }

  function renderCowCustomizer({ inLobby = false } = {}) {
    const preview = cowSvg({ seed: 2, look: state.cowLook });
    return `
      <div class="cow-customizer">
        <p class="cow-customizer-title">${inLobby ? 'Your cow' : 'Pick your cow'}</p>
        ${inLobby ? '<p class="lede cow-customizer-note">Change your look anytime before the game starts.</p>' : ''}
        <div class="cow-preview">${preview}</div>
        <div class="cow-option-row">
          <span class="cow-option-label">Color</span>
          <button class="cow-cycle-btn" type="button" data-action="cow-cycle" data-axis="color" data-dir="-1" aria-label="Previous color">‹</button>
          <span class="cow-option-value">${escapeHtml(cowLookLabel('color'))}</span>
          <button class="cow-cycle-btn" type="button" data-action="cow-cycle" data-axis="color" data-dir="1" aria-label="Next color">›</button>
        </div>
        <div class="cow-option-row">
          <span class="cow-option-label">Hair</span>
          <button class="cow-cycle-btn" type="button" data-action="cow-cycle" data-axis="hair" data-dir="-1" aria-label="Previous hair">‹</button>
          <span class="cow-option-value">${escapeHtml(cowLookLabel('hair'))}</span>
          <button class="cow-cycle-btn" type="button" data-action="cow-cycle" data-axis="hair" data-dir="1" aria-label="Next hair">›</button>
        </div>
        <div class="cow-option-row">
          <span class="cow-option-label">Glasses</span>
          <button class="cow-cycle-btn" type="button" data-action="cow-cycle" data-axis="glasses" data-dir="-1" aria-label="Previous glasses">‹</button>
          <span class="cow-option-value">${escapeHtml(cowLookLabel('glasses'))}</span>
          <button class="cow-cycle-btn" type="button" data-action="cow-cycle" data-axis="glasses" data-dir="1" aria-label="Next glasses">›</button>
        </div>
      </div>
    `;
  }

  function unlockAudio() {
    if (!audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) audioCtx = new Ctx();
    }
    if (audioCtx?.state === 'suspended') audioCtx.resume().catch(() => {});
    if (typeof window.unlockSpeech === 'function') window.unlockSpeech();
    syncRansomTheme();
  }

  function ransomThemeWanted() {
    return Boolean(isRansom() && state.room && (state.role === 'host' || state.streamHost || state.room.streamHost));
  }

  function stopRansomTheme() {
    if (!ransomTheme) return;
    ransomTheme.pause();
    try { ransomTheme.currentTime = 0; } catch (_) {}
  }

  function ransomWritingActive() {
    if (!isRansom() || state.screen !== 'game') return false;
    const room = state.room;
    if (!room || room.phase !== 'writing') return false;
    const current = room.currentWrite;
    return Boolean(current && !current.submitted);
  }

  function syncRansomPlayLayout() {
    document.body.classList.toggle('has-ransom-writing', ransomWritingActive());
  }

  function mountRansomPlayScroll() {
    const play = app.querySelector('.ransom-play');
    if (play?._ransomScrollOnScroll) {
      window.removeEventListener('scroll', play._ransomScrollOnScroll);
      play._ransomScrollOnScroll = null;
    }
    if (!ransomWritingActive() || !play) return;

    const bottom = play.querySelector('.ransom-play-bottom');
    const top = play.querySelector('.ransom-play-top');
    const bank = play.querySelector('[data-ransom-word-bank]');
    const sticky = play.querySelector('.ransom-words-sticky');

    const syncWordsChromeHeight = () => {
      if (!bank || !sticky || !window.matchMedia('(max-width: 720px)').matches) {
        if (bank) bank.style.removeProperty('min-height');
        return;
      }
      const chrome = sticky.offsetHeight + 20;
      bank.style.minHeight = `calc(100dvh - ${chrome}px - env(safe-area-inset-bottom, 0px))`;
    };

    const onScroll = () => {
      if (!bottom || !top) return;
      const scrollY = window.scrollY || document.documentElement.scrollTop || 0;
      const playTop = play.getBoundingClientRect().top + scrollY;
      const wordsStart = playTop + top.offsetHeight + 12;
      const intoWords = scrollY >= wordsStart - 16;
      play.classList.toggle('has-scrolled-words', intoWords);
      play.classList.toggle('is-words-focus', intoWords);
    };

    play._ransomScrollOnScroll = onScroll;
    window.addEventListener('scroll', onScroll, { passive: true });
    syncWordsChromeHeight();
    onScroll();
    if (play._ransomScrollResize) {
      window.removeEventListener('resize', play._ransomScrollResize);
    }
    play._ransomScrollResize = () => {
      syncWordsChromeHeight();
      onScroll();
    };
    window.addEventListener('resize', play._ransomScrollResize);
  }

  function syncRansomTheme() {
    if (!ransomThemeWanted()) {
      stopRansomTheme();
      return;
    }
    if (!ransomTheme) {
      ransomTheme = new Audio('/games/audio/ransom-theme.mp3');
      ransomTheme.loop = true;
      ransomTheme.preload = 'auto';
      ransomTheme.volume = 0.16;
    }
    if (ransomTheme.paused) ransomTheme.play().catch(() => {});
  }

  function stopRansomRevealClock() {
    if (!ransomRevealTimer) return;
    clearInterval(ransomRevealTimer);
    ransomRevealTimer = null;
  }

  function startRansomRevealClock() {
    if (ransomRevealTimer) return;
    ransomRevealTimer = setInterval(() => {
      if (!isRansom() || state.room?.phase !== 'reveal') {
        stopRansomRevealClock();
        return;
      }
      state.ransomRevealTick = Math.floor(ransomRevealElapsed() / 80);
      syncRansomRevealSfx(state.room);
      render();
    }, 80);
  }

  function tone({ freq = 440, dur = 0.18, type = 'sine', gain = 0.08, slide = 0 }) {
    if (!audioCtx) return;
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const amp = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), now + dur);
    amp.gain.setValueAtTime(gain, now);
    amp.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(amp);
    amp.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  function noiseBurst({ dur = 0.07, gain = 0.035 } = {}) {
    if (!audioCtx) return;
    const frames = Math.max(1, Math.floor(audioCtx.sampleRate * dur));
    const buffer = audioCtx.createBuffer(1, frames, audioCtx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < frames; i += 1) data[i] = (Math.random() * 2 - 1) * (1 - i / frames);
    const src = audioCtx.createBufferSource();
    const amp = audioCtx.createGain();
    src.buffer = buffer;
    amp.gain.value = gain;
    src.connect(amp);
    amp.connect(audioCtx.destination);
    src.start();
  }

  function ransomTvCanCue() {
    return Boolean(isRansom() && state.room && (state.role === 'host' || state.streamHost || state.room.streamHost) && !state.room?.you?.id);
  }

  function playRansomTvSfx(kind) {
    if (!ransomTvCanCue()) return;
    unlockAudio();
    if (kind === 'join') tone({ freq: 620, dur: 0.08, type: 'triangle', gain: 0.035 });
    else if (kind === 'start') {
      tone({ freq: 330, dur: 0.12, type: 'triangle', gain: 0.04, slide: 80 });
      window.setTimeout(() => tone({ freq: 494, dur: 0.14, type: 'triangle', gain: 0.04 }), 90);
    } else if (kind === 'submit') {
      noiseBurst({ dur: 0.06, gain: 0.03 });
      tone({ freq: 180, dur: 0.09, type: 'sine', gain: 0.045, slide: -40 });
    } else if (kind === 'vote') {
      tone({ freq: 740, dur: 0.06, type: 'square', gain: 0.025 });
      noiseBurst({ dur: 0.04, gain: 0.02 });
    } else if (kind === 'voteOpen') {
      tone({ freq: 392, dur: 0.1, type: 'triangle', gain: 0.04 });
      window.setTimeout(() => tone({ freq: 523, dur: 0.12, type: 'triangle', gain: 0.04 }), 80);
    } else if (kind === 'stamp') tone({ freq: 540, dur: 0.07, type: 'square', gain: 0.03 });
    else if (kind === 'winner') {
      tone({ freq: 523, dur: 0.12, type: 'triangle', gain: 0.045 });
      window.setTimeout(() => tone({ freq: 784, dur: 0.18, type: 'triangle', gain: 0.045 }), 110);
    } else if (kind === 'tie') tone({ freq: 440, dur: 0.16, type: 'triangle', gain: 0.04 });
    else if (kind === 'score') tone({ freq: 294, dur: 0.14, type: 'sine', gain: 0.04, slide: 60 });
    else if (kind === 'finish') {
      tone({ freq: 392, dur: 0.12, type: 'triangle', gain: 0.045 });
      window.setTimeout(() => tone({ freq: 523, dur: 0.12, type: 'triangle', gain: 0.045 }), 100);
      window.setTimeout(() => tone({ freq: 659, dur: 0.2, type: 'triangle', gain: 0.05 }), 200);
    }
  }

  function pulseRansomTv(kind) {
    state.ransomTvPulse = kind;
    window.clearTimeout(ransomTvPulseTimer);
    ransomTvPulseTimer = window.setTimeout(() => {
      if (state.ransomTvPulse === kind) {
        state.ransomTvPulse = '';
        render();
      }
    }, 520);
  }

  function cueRansomTv(kind) {
    playRansomTvSfx(kind);
    pulseRansomTv(kind);
  }

  function ransomVoteCount(room) {
    return Number(room?.voteMatch?.voteCount) || 0;
  }

  function syncRansomTvCues(room, prevRoom) {
    if (!ransomTvCanCue() || !prevRoom) {
      ransomRevealSfx = { matchId: '', a: 0, b: 0, settled: false, collecting: false, shown: 0 };
      return;
    }
    if ((room.players || []).length > (prevRoom.players || []).length) cueRansomTv('join');
    if (room.phase === 'writing' && prevRoom.phase !== 'writing') cueRansomTv('start');
    if ((room.submittedCount || 0) > (prevRoom.submittedCount || 0)) cueRansomTv('submit');
    if (room.phase === 'voting' && room.voteOpen && !prevRoom.voteOpen) cueRansomTv('voteOpen');
    if (
      room.voteMatch?.id
      && room.voteMatch.id === prevRoom.voteMatch?.id
      && ransomVoteCount(room) > ransomVoteCount(prevRoom)
    ) cueRansomTv('vote');
    if (room.phase === 'scoreboard' && prevRoom.phase !== 'scoreboard') cueRansomTv('score');
    if (room.phase === 'finished' && prevRoom.phase !== 'finished') cueRansomTv('finish');
    if (room.phase !== 'reveal') ransomRevealSfx = { matchId: '', a: 0, b: 0, settled: false, collecting: false, shown: 0 };
  }

  function syncRansomRevealSfx(room) {
    if (!ransomTvCanCue() || room?.phase !== 'reveal' || !room.voteMatch) return;
    const match = room.voteMatch;
    const a = ransomRevealShownVotes(match.result?.aVotes, 'a');
    const b = ransomRevealShownVotes(match.result?.bVotes, 'b');
    const collecting = ransomRevealScoreProgress(match) > 0;
    const shown = ransomRevealShownScoreTotal(match);
    if (ransomRevealSfx.matchId !== match.id) {
      ransomRevealSfx = { matchId: match.id, a, b, settled: ransomRevealSettled(match), collecting, shown };
      return;
    }
    if (a > ransomRevealSfx.a || b > ransomRevealSfx.b) playRansomTvSfx('stamp');
    if (!ransomRevealSfx.settled && ransomRevealSettled(match)) {
      const tied = (Number(match.result?.aVotes) || 0) === (Number(match.result?.bVotes) || 0);
      cueRansomTv(tied ? 'tie' : 'winner');
    }
    if (!ransomRevealSfx.collecting && collecting) playRansomTvSfx('score');
    else if (collecting && shown > ransomRevealSfx.shown) {
      tone({ freq: 360 + Math.min(240, (shown - ransomRevealSfx.shown) * 2), dur: 0.05, type: 'triangle', gain: 0.022 });
    }
    ransomRevealSfx = { matchId: match.id, a, b, settled: ransomRevealSettled(match), collecting, shown };
  }

  function mooAudioUrl(index) {
    return `/games/audio/moos/moo-${String(index).padStart(2, '0')}.mp3`;
  }

  function ensureMooClip(index) {
    if (!mooClipCache[index]) {
      const clip = new Audio(mooAudioUrl(index));
      clip.preload = index < 4 ? 'auto' : 'metadata';
      mooClipCache[index] = clip;
    }
    return mooClipCache[index];
  }

  function refillMooBag(long) {
    const pool = long
      ? MOO_LONG_VARIANTS.slice()
      : Array.from({ length: MOO_VARIANT_COUNT }, (_, i) => i);
    for (let i = pool.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    if (pool.length > 1 && pool[0] === lastMooVariant) {
      [pool[0], pool[1]] = [pool[1], pool[0]];
    }
    mooBag = pool;
    mooBagLong = long;
  }

  function pickMooVariant(long) {
    if (!mooBag.length || mooBagLong !== Boolean(long)) refillMooBag(Boolean(long));
    const idx = mooBag.shift();
    lastMooVariant = idx;
    return idx;
  }

  function playMoo(long) {
    unlockAudio();
    const idx = pickMooVariant(long);
    const clip = ensureMooClip(idx).cloneNode();
    clip.volume = long ? 0.92 + Math.random() * 0.06 : 0.8 + Math.random() * 0.12;
    clip.play().catch(() => {
      tone({ freq: 180, dur: long ? 0.7 : 0.38, type: 'sawtooth', gain: 0.07, slide: -70 });
    });
  }

  function cssEscapeId(value) {
    if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
      return CSS.escape(String(value));
    }
    return String(value).replace(/["\\]/g, '\\$&');
  }

  function playerById(id) {
    return (state.room?.players || []).find((p) => p.id === id) || null;
  }

  function ensureMooLayer() {
    return mooLayer || document.getElementById('moo-bubbles');
  }

  function spawnMooBubble(fromPlayerId) {
    const layer = ensureMooLayer();
    if (!layer || !fromPlayerId) return;
    const from = playerById(fromPlayerId);
    const card = document.querySelector(`.cow-card[data-player-id="${cssEscapeId(fromPlayerId)}"]`);
    const bubble = document.createElement('div');
    bubble.className = 'moo-bubble';
    bubble.innerHTML = from
      ? `<span class="moo-bubble-name">${escapeHtml(from.name)}</span><span class="moo-bubble-text">Moo!</span>`
      : '<span class="moo-bubble-text">Moo!</span>';
    layer.appendChild(bubble);

    const placeBubble = () => {
      if (card) {
        const rect = card.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          bubble.style.left = `${rect.left + rect.width / 2}px`;
          bubble.style.top = `${rect.top}px`;
          card.classList.remove('is-moo-pulse');
          void card.offsetWidth;
          card.classList.add('is-moo-pulse');
          window.setTimeout(() => card.classList.remove('is-moo-pulse'), 500);
          return;
        }
      }
      bubble.style.left = '50%';
      bubble.style.top = '72%';
    };

    placeBubble();
    requestAnimationFrame(placeBubble);

    window.setTimeout(() => {
      bubble.remove();
    }, 1900);
  }

  function spawnChatBubble(msg) {
    const layer = ensureMooLayer();
    if (!layer || !msg?.playerId) return;
    const card = document.querySelector(`.cow-card[data-player-id="${cssEscapeId(msg.playerId)}"]`);
    layer.querySelectorAll(`.chat-bubble[data-player-id="${cssEscapeId(msg.playerId)}"]`).forEach((el) => el.remove());
    const bubble = document.createElement('div');
    bubble.className = 'chat-bubble';
    bubble.dataset.playerId = msg.playerId;
    bubble.innerHTML = `<span class="chat-bubble-text">${escapeHtml(msg.body || '')}</span>`;
    layer.appendChild(bubble);

    const placeBubble = () => {
      if (card && card.isConnected) {
        const rect = card.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          bubble.style.left = `${rect.left + rect.width / 2}px`;
          bubble.style.top = `${rect.top}px`;
          return;
        }
      }
      bubble.style.left = '50%';
      bubble.style.top = '72%';
    };

    placeBubble();
    requestAnimationFrame(placeBubble);

    window.setTimeout(() => {
      bubble.remove();
    }, 3400);
  }

  function queueIncomingChatBubbles(room) {
    const chat = room?.chat || [];
    const fresh = chat
      .filter((msg) => Number(msg.id) > Number(state.lastChatBubbleId || 0))
      .sort((a, b) => Number(a.id) - Number(b.id));
    if (!fresh.length) return;
    state.lastChatBubbleId = Number(fresh[fresh.length - 1].id) || state.lastChatBubbleId;
    pendingChatBubbles.push(...fresh);
  }

  function flushChatBubbles() {
    if (!pendingChatBubbles.length) return;
    const batch = pendingChatBubbles.splice(0, pendingChatBubbles.length);
    batch.forEach((msg, index) => {
      window.setTimeout(() => spawnChatBubble(msg), index * 220);
    });
  }

  function playIncomingMoos(moos) {
    const fresh = (moos || [])
      .filter((moo) => moo.id > state.lastMooId)
      .sort((a, b) => a.id - b.id);
    if (!fresh.length) return;
    state.lastMooId = fresh[fresh.length - 1].id;
    fresh.forEach((moo, index) => {
      window.setTimeout(() => {
        playMoo(false);
        spawnMooBubble(moo.fromPlayerId);
      }, index * 200);
    });
  }

  function playDing() {
    unlockAudio();
    tone({ freq: 660, dur: 0.12, type: 'triangle', gain: 0.07 });
    setTimeout(() => tone({ freq: 880, dur: 0.16, type: 'triangle', gain: 0.06 }), 90);
  }

  function playPoint() {
    unlockAudio();
    tone({ freq: 520, dur: 0.1, type: 'square', gain: 0.04 });
    setTimeout(() => tone({ freq: 780, dur: 0.18, type: 'square', gain: 0.04 }), 80);
  }

  function storageKey(code, kind) {
    return `pasture:${kind}:${code}`;
  }

  function saveSession(code, role, token, gameId) {
    const payload = JSON.stringify({ code, role, token, gameId });
    sessionStorage.setItem('pasture:last', payload);
    sessionStorage.setItem(storageKey(code, role), token);
    try {
      localStorage.setItem('pasture:last', payload);
      localStorage.setItem(storageKey(code, role), token);
    } catch {
      // private mode / blocked storage
    }
  }

  function loadTokenForRoom(code) {
    const normalized = String(code || '').toUpperCase();
    if (normalized.length !== 4) return null;
    return sessionStorage.getItem(storageKey(normalized, 'player'))
      || sessionStorage.getItem(storageKey(normalized, 'host'))
      || localStorage.getItem(storageKey(normalized, 'player'))
      || localStorage.getItem(storageKey(normalized, 'host'));
  }

  function loadSession() {
    try {
      const raw = sessionStorage.getItem('pasture:last') || localStorage.getItem('pasture:last');
      return JSON.parse(raw || 'null');
    } catch {
      return null;
    }
  }

  function clearSession(code) {
    const last = loadSession();
    const codes = new Set();
    if (last?.code) codes.add(last.code);
    if (code) codes.add(code);
    codes.forEach((roomCode) => {
      sessionStorage.removeItem(storageKey(roomCode, 'host'));
      sessionStorage.removeItem(storageKey(roomCode, 'player'));
      localStorage.removeItem(storageKey(roomCode, 'host'));
      localStorage.removeItem(storageKey(roomCode, 'player'));
    });
    sessionStorage.removeItem('pasture:last');
    try {
      localStorage.removeItem('pasture:last');
    } catch {
      // ignore
    }
  }

  function setToast(message, opts = {}) {
    state.toast = message;
    state.toastKind = opts.kind || '';
    render();
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      state.toast = '';
      state.toastKind = '';
      mountToast();
      lastRenderKey = renderKey();
    }, opts.ms || 1800);
  }

  function flashQuestionSkipped() {
    setToast('Question skipped…', { kind: 'skip', ms: 1600 });
  }

  function mountToast() {
    const root = overlayRoot || app;
    root.querySelectorAll('.toast').forEach((el) => el.remove());
    if (!state.toast) return;
    const toast = document.createElement('div');
    toast.className = state.toastKind ? `toast toast--${state.toastKind}` : 'toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    toast.textContent = state.toast;
    root.appendChild(toast);
  }

  function lateJoinStorageKey(code) {
    return `herd-late-${String(code || '').toUpperCase()}`;
  }

  function stopLateJoinPoll() {
    if (lateJoinPollTimer) {
      clearInterval(lateJoinPollTimer);
      lateJoinPollTimer = null;
    }
  }

  async function pollLateJoinStatus() {
    if (!state.lateJoinRequestId || !state.code) return;
    try {
      const data = await api('POST', {
        action: 'lateJoinStatus',
        code: state.code,
        requestId: state.lateJoinRequestId,
      });
      if (data.status === 'approved' && data.room && data.playerToken) {
        stopLateJoinPoll();
        localStorage.removeItem(lateJoinStorageKey(state.code));
        state.lateJoinPending = false;
        state.lateJoinOpen = false;
        state.reclaimOpen = false;
        state.token = data.playerToken;
        applyRoom(data.room);
        saveSession(data.room.code, 'player', data.playerToken, data.room.gameId);
        setUrl(gameUrl(data.room.gameId, data.room.code), true);
        startPoll();
        render();
        return;
      }
      if (data.status === 'denied') {
        stopLateJoinPoll();
        localStorage.removeItem(lateJoinStorageKey(state.code));
        state.lateJoinPending = false;
        state.lateJoinRequestId = '';
        state.error = 'The host did not add you to this herd';
        render();
      }
    } catch {
      // keep polling
    }
  }

  function stopAnswerTimer() {
    if (answerTimerInterval) {
      clearInterval(answerTimerInterval);
      answerTimerInterval = null;
    }
  }

  function patchAnswerTimerUi() {
    const bar = app.querySelector('.answer-timer');
    if (!bar || state.room?.phase !== 'answering' || !answerTimerSecFromRoom()) return;
    const left = answerSecondsLeft();
    if (left == null) return;
    const total = answerTimerSecFromRoom();
    const pct = total > 0 ? Math.max(0, Math.min(100, (left / total) * 100)) : 0;
    const fill = bar.querySelector('.answer-timer-fill');
    const label = bar.querySelector('.answer-timer-text');
    if (fill) fill.style.width = `${pct}%`;
    if (label) {
      label.textContent = left > 0 ? `${left}s left` : 'Time\'s up';
    }
    bar.classList.toggle('is-urgent', left > 0 && left <= 5);
    bar.classList.toggle('is-done', left === 0);
  }

  function startAnswerTimer() {
    stopAnswerTimer();
    if (state.room?.phase !== 'answering' || !answerTimerSecFromRoom()) return;
    answerTimerInterval = setInterval(() => {
      if (state.room?.phase !== 'answering') {
        stopAnswerTimer();
        return;
      }
      patchAnswerTimerUi();
      const left = answerSecondsLeft();
      if (
        left === 0
        && state._answerTimerHandledRound !== state.room.round
        && !youPlayer()?.answered
      ) {
        state._answerTimerHandledRound = state.room.round;
        submitAnswer({ timedOut: true });
      }
    }, 250);
    patchAnswerTimerUi();
  }

  function stopPoll() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function startPoll() {
    stopPoll();
    pollTimer = setInterval(() => {
      refreshRoom().catch(() => {});
    }, POLL_MS);
  }

  function stopRevealClock() {
    if (revealTimer) {
      clearInterval(revealTimer);
      revealTimer = null;
    }
  }

  function revealKeyframe() {
    const room = state.room;
    if (room?.phase !== 'reveal') return null;
    const elapsed = revealElapsed();
    const reveal = room.reveal || {};
    const timing = revealTiming(reveal, room);
    const slide = currentRevealSlide(elapsed, timing, room.holdReveal);
    let beat = 0;
    if (slide === 'winner') beat = 5;
    else if (slide === 'mad-cow') beat = 4;
    else if (elapsed >= timing.scoresUntil) beat = 3;
    else if (elapsed >= timing.groupsUntil) beat = 2;
    else if (elapsed >= timing.mergeAt) beat = 1;
    return { beat, slide };
  }

  function startRevealClock() {
    if (revealTimer) return;
    revealTimer = setInterval(() => {
      if (!isJudgingFlowPhase()) return;
      if (state.room?.phase === 'reveal') {
        const frame = revealKeyframe();
        const next = frame ? JSON.stringify(frame) : '';
        if (next && next !== state._revealFrame) {
          state._revealFrame = next;
          render();
        }
        patchJudgingFlowUi(false);
      }
    }, 250);
  }

  function stopJudgingClock() {
    if (judgingTimer) {
      clearInterval(judgingTimer);
      judgingTimer = null;
    }
  }

  function startJudgingClock() {
    if (judgingTimer) return;
    judgingTimer = setInterval(patchJudgingProgress, 450);
  }

  function judgingElapsed() {
    if (!state.judgingStartedAt) return 0;
    return Math.max(0, Date.now() - state.judgingStartedAt);
  }

  function roomForRenderKey() {
    const room = state.room;
    if (!room) return null;
    const players = (room.players || []).map((p) => ({
      id: p.id,
      name: p.name,
      score: p.score,
      madCow: p.madCow,
      answered: p.answered,
      answer: p.answer,
      look: isRansom() ? ransomLookKey(p.look || p.cowLook) : '',
    }));
    const slim = {
      code: room.code,
      phase: room.phase,
      round: room.round,
      prompt: room.prompt,
      answerEpoch: room.answerEpoch,
      players,
      role: room.role,
      you: room.you,
      winnerId: room.winnerId,
      madCowId: room.madCowId,
      disputed: room.disputed,
      holdReveal: room.holdReveal,
      history: room.history,
      targetScore: room.targetScore,
      answerTimerSec: room.answerTimerSec,
      answerDeadlineAt: room.answerDeadlineAt,
      vetoCount: room.vetoCount,
      chat: room.chat,
      vetoed: room.vetoed,
      submittedCount: room.submittedCount,
      neededCount: room.neededCount,
      voteIndex: room.voteIndex,
      currentWriteId: room.currentWrite?.id || null,
      currentWriteSubmitted: Boolean(room.currentWrite?.submitted),
      voteMatchId: room.voteMatch?.id || null,
      ransomHostPage: isRansom() ? state.ransomHostPage : '',
      voteOpen: Boolean(room.voteOpen),
      voteCanVote: Boolean(room.voteMatch?.canVote),
      yourVote: room.voteMatch?.yourVote || null,
      voteWaiting: room.voteMatch?.waitingOn || 0,
      voteCount: room.voteMatch?.voteCount || 0,
      ransomTvPulse: isRansom() ? state.ransomTvPulse : '',
    };
    if (room.phase === 'reveal' || room.phase === 'finished') {
      slim.reveal = room.reveal;
      slim.revealStartedAt = room.revealStartedAt;
    }
    return slim;
  }

  function patchJudgingProgress() {
    if (state.room?.phase !== 'judging') {
      patchJudgingFlowUi(false);
      return;
    }
    const panel = app.querySelector('.judging-panel');
    if (!panel) return;
    const elapsed = judgingElapsed();
    const status = panel.querySelector('.judging-status');
    if (status) status.textContent = judgingStatusLabel(elapsed);
    const progress = Math.min(92, 8 + elapsed / 200);
    const fill = panel.querySelector('.judging-progress-fill');
    if (fill) fill.style.width = `${progress.toFixed(1)}%`;
    const bar = panel.querySelector('.judging-progress');
    if (bar) bar.setAttribute('aria-valuenow', String(Math.round(progress)));
  }

  function patchJudgingAnswers() {
    const panel = app.querySelector('.judging-panel');
    const players = state.room?.players || [];
    if (!panel || !players.length) return;
    const list = panel.querySelector('.judging-answers');
    if (!list) return;
    players.forEach((p) => {
      let card = list.querySelector(`[data-player-id="${p.id}"]`);
      if (!card) {
        card = document.createElement('div');
        card.className = 'judging-card is-wait';
        card.dataset.playerId = p.id;
        card.innerHTML = `<b>${escapeHtml(p.name)}</b><span class="judging-skel" aria-hidden="true"></span>`;
        list.appendChild(card);
      }
      if (!p.answer) return;
      card.classList.remove('is-wait');
      card.classList.add('is-in');
      let text = card.querySelector('.judging-answer-text');
      const skel = card.querySelector('.judging-skel');
      if (!text) {
        if (skel) skel.remove();
        text = document.createElement('span');
        text.className = 'judging-answer-text';
        card.appendChild(text);
      }
      text.textContent = p.answer;
    });
  }

  function judgingStatusLabel(elapsed) {
    const steps = [
      [0, 'Gathering every answer…'],
      [1100, 'Reading what everyone wrote…'],
      [3200, 'Spotting matches…'],
      [5800, 'Sorting the herd…'],
      [9500, 'Consulting the judge…'],
      [15000, 'Stampeding toward results…'],
    ];
    let label = steps[0][1];
    for (const [at, text] of steps) {
      if (elapsed >= at) label = text;
    }
    return label;
  }

  function herdAuthToken() {
    try {
      return localStorage.getItem('dbb_neon_session_jwt') || '';
    } catch {
      return '';
    }
  }

  async function checkTestAccess() {
    if (!herdAuthToken()) {
      state.testAccess = false;
      return;
    }
    try {
      const data = await api('GET', null, { testAccess: '1' });
      state.testAccess = Boolean(data.admin);
    } catch {
      state.testAccess = false;
    }
  }

  async function api(method, payload, query) {
    const url = new URL(API, window.location.origin);
    if (query) {
      Object.entries(query).forEach(([k, v]) => url.searchParams.set(k, v));
    }
    const opts = { method, headers: {} };
    const auth = herdAuthToken();
    if (auth) opts.headers.Authorization = `Bearer ${auth}`;
    if (payload) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(payload);
    }
    const res = await fetch(url, opts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Something went wrong');
    return data;
  }

  function parsePath() {
    const parts = location.pathname.replace(/\/+$/, '').split('/').filter(Boolean);
    if (parts[0] !== 'games') return { screen: 'picker', gameId: null };
    if (!parts[1]) return { screen: 'picker', gameId: null };
    return { screen: 'menu', gameId: parts[1].toLowerCase() };
  }

  function gameUrl(gameId, roomCode) {
    const path = gameId ? `/games/${gameId}` : '/games';
    if (!roomCode) return path;
    return `${path}?room=${encodeURIComponent(roomCode)}`;
  }

  function inviteUrl() {
    const gameId = state.room?.gameId || state.gameId || GAMES[0]?.id;
    const code = state.room?.code || (state.inviteJoin ? state.code : '');
    if (!gameId || !code) return '';
    return `${location.origin}${gameUrl(gameId, code)}`;
  }

  async function shareInvite() {
    const url = inviteUrl();
    if (!url) return;
    unlockAudio();
    try {
      await navigator.clipboard.writeText(url);
      setToast('Copied to clipboard');
    } catch {
      setToast(url);
    }
  }

  function setUrl(path, replace) {
    if (replace) history.replaceState(null, '', path);
    else history.pushState(null, '', path);
  }

  function applyRoute() {
    const route = parsePath();
    if (route.screen === 'picker') {
      if (!state.room) {
        state.screen = 'picker';
        state.gameId = null;
        state.hostOpen = false;
        state.joinOpen = false;
        state.playFromDevice = false;
        state.playFromDeviceOpen = false;
        state.deviceTipOpen = false;
      }
      return;
    }
    const game = gameById(route.gameId);
    if (!game) {
      setUrl('/games', true);
      state.screen = 'picker';
      state.gameId = null;
      return;
    }
    state.gameId = game.id;
    if (!state.room) state.screen = 'menu';
  }

  const REVEAL_SLIDE_MS = 2600;
  const REVEAL_MERGE_MS = 500;
  const REVEAL_GROUPING_MS = 1200;
  const REVEAL_GROUPS_SETTLED_MS = 3000;

  function revealTiming(reveal, room) {
    const hasMad = Boolean(reveal?.newMadCow);
    const hasWinner = Boolean(reveal?.winnerId || room?.winnerId);
    const mergeAt = REVEAL_MERGE_MS;
    const groupsUntil = mergeAt + REVEAL_GROUPING_MS;
    const scoresUntil = groupsUntil + REVEAL_GROUPS_SETTLED_MS;
    const madCowStart = scoresUntil;
    const madCowEnd = hasMad ? madCowStart + REVEAL_SLIDE_MS : madCowStart;
    const winnerStart = madCowEnd;
    const winnerEnd = hasWinner ? winnerStart + REVEAL_SLIDE_MS : winnerStart;
    const revealEnd = winnerEnd;
    return {
      mergeAt,
      groupsUntil,
      scoresUntil,
      madCowStart,
      madCowEnd,
      winnerStart,
      winnerEnd,
      revealEnd,
      hasMad,
      hasWinner,
    };
  }

  function currentRevealSlide(elapsed, timing, holdReveal) {
    if (holdReveal) return 'groups';
    if (elapsed < timing.mergeAt) return 'verdict';
    if (elapsed < timing.scoresUntil) return 'groups';
    if (timing.hasMad && elapsed < timing.madCowEnd) return 'mad-cow';
    if (timing.hasWinner && elapsed < timing.winnerEnd) return 'winner';
    if (timing.hasWinner) return 'winner';
    if (timing.hasMad) return 'mad-cow';
    return 'groups';
  }

  function isJudgingFlowPhase() {
    if (!isHerd()) return false;
    const phase = state.room?.phase;
    return phase === 'judging' || phase === 'reveal';
  }

  function madCowRevealed() {
    if (state.room?.phase !== 'reveal') return true;
    if (!state.room?.reveal?.newMadCow) return true;
    const timing = revealTiming(state.room.reveal, state.room);
    return revealElapsed() >= timing.madCowStart;
  }

  function madCowVisible() {
    return Boolean(youPlayer()?.madCow) && madCowRevealed();
  }

  function playerLooksMadCow(player) {
    return Boolean(player?.madCow) && madCowRevealed();
  }

  function applyRoom(room) {
    const prevRoom = state.room;
    const prevPhase = state.room?.phase;
    const prevPrompt = state.room?.prompt;
    const prevMadCow = state.lastMadCowId;
    const skipNoticeId = Number(room.skipNoticeId) || 0;
    const prevLateJoinCount = state.room?.lateJoinRequests?.length || state._lateJoinCount || 0;
    state.room = room;
    state.role = room.role;
    state.streamHost = Boolean(room.streamHost);
    if (state.role === 'host' && Array.isArray(room.lateJoinRequests)) {
      const nextLate = room.lateJoinRequests.length;
      if (nextLate > prevLateJoinCount) {
        setToast('Someone wants to join late — open Settings → Players');
      }
      state._lateJoinCount = nextLate;
    }
    state.gameId = room.gameId || state.gameId;
    if (Number.isFinite(Number(room.serverNow))) {
      state.serverSkew = Date.now() - Number(room.serverNow);
    }
    if (room.phase && room.phase !== 'lobby') state.screen = 'game';
    else if (state.role === 'host') state.screen = 'host';
    else if (state.role === 'player') state.screen = 'player';

    const latestChatId = latestChatMessageId(room);
    if (state.chatRoom !== room.code) {
      state.chatRoom = room.code;
      state.chatOpen = false;
      state.chatDraft = '';
      state.chatSeenId = latestChatId;
      state.lastChatBubbleId = latestChatId;
      pendingChatBubbles = [];
    } else if (state.chatOpen) {
      state.chatSeenId = latestChatId;
    }
    queueIncomingChatBubbles(room);

    const me = youPlayer();
    if (room.phase === 'lobby' && me?.cowLook) {
      if (isRansom()) {
        const serverKey = ransomLookKey(me.look || me.cowLook);
        const localKey = ransomLookKey(state.ransomLook);
        if (room.phase !== prevPhase || serverKey === localKey) {
          state.ransomLook = normalizeRansomLook(me.look || me.cowLook);
          persistRansomLook();
        }
      } else {
        const serverKey = cowLookKey(me.cowLook);
        const localKey = cowLookKey(state.cowLook);
        if (room.phase !== prevPhase || serverKey === localKey) {
          state.cowLook = normalizeCowLook(me.cowLook);
          persistCowLook();
        }
      }
    }
    document.body.classList.toggle('is-mad-cow', isHerd() && madCowVisible());

    if (room.phase !== 'reveal') {
      if (me?.madCow && prevMadCow !== me.id) {
        playMoo(true);
        setToast('You are the Mad Cow');
      }
      state.lastMadCowId = me?.madCow ? me.id : null;
      state._revealEffectBeat = -1;
    } else if (madCowVisible()) {
      state.lastMadCowId = me.id;
    }

    playIncomingMoos(room.moos);
    syncRansomHostShow(room, prevPhase);
    syncRansomScoreboardSpeech(room);
    syncRansomVoteHurrySpeech(room);
    syncRansomWriteHurrySpeech(room);
    if (room.phase !== 'writing') state.ransomEditMatchupId = '';
    syncRansomTheme();
    syncRansomTvCues(room, prevRoom);
    if (isRansom() && room.phase === 'reveal') startRansomRevealClock();
    else stopRansomRevealClock();
    maybeAutoSubmitRansomNote();

    if (room.phase === 'reveal' && prevPhase !== 'reveal') {
      state._revealFrame = '';
      state._revealEffectBeat = -1;
      stopJudgingClock();
      startRevealClock();
    }
    if (room.phase !== prevPhase) state._herdKey = '';
    if (room.phase !== 'reveal') stopRevealClock();
    if (room.phase === 'judging' && prevPhase !== 'judging') {
      state.judgingStartedAt = Date.now();
      startJudgingClock();
    }
    if (room.phase !== 'judging') {
      stopJudgingClock();
      if (room.phase !== 'reveal') state.judgingStartedAt = 0;
    }
    const answerEpoch = Number(room.answerEpoch) || 0;
    if (room.phase === 'answering' && answerEpoch !== state._answerEpoch) {
      state._answerEpoch = answerEpoch;
      state._answerTimerHandledRound = 0;
      state._hasAnsweredThisRound = false;
      state.answerDraft = '';
      state.overrideOpen = false;
      state.manualJudge = false;
      state._mergeRound = null;
    } else if (room.phase === 'answering' && room.prompt !== prevPrompt) {
      state.answerDraft = '';
    } else if (room.phase === 'answering' && prevPhase !== 'answering') {
      state.answerDraft = room.you?.answer || '';
    } else if (room.phase === 'answering' && document.activeElement?.id !== 'herd-answer' && room.you?.answer) {
      state.answerDraft = room.you.answer;
    }
    if (room.phase === 'lobby' && prevPhase && prevPhase !== 'lobby') {
      state.overrideOpen = false;
      state.manualJudge = false;
      state.historyRound = null;
      state.settingsOpen = false;
      state.settingsTab = isRansom() ? 'howto' : 'history';
    }
    if (room.disputed && state.role === 'host' && !state._openedDispute) {
      state._openedDispute = true;
      openOverrideFromReveal();
    }
    if (!room.disputed) state._openedDispute = false;
    if (room.phase === 'answering' && youPlayer()?.answered) {
      state._hasAnsweredThisRound = true;
    }

    if (room.phase && room.phase !== 'lobby') {
      if (!state._skipNoticeSynced) {
        state.lastSkipNoticeId = skipNoticeId;
        state._skipNoticeSynced = true;
      } else if (state.role !== 'host' && skipNoticeId > state.lastSkipNoticeId) {
        flashQuestionSkipped();
        state.lastSkipNoticeId = skipNoticeId;
      } else {
        state.lastSkipNoticeId = Math.max(state.lastSkipNoticeId, skipNoticeId);
      }
    } else {
      state.lastSkipNoticeId = skipNoticeId;
      state._skipNoticeSynced = false;
    }
  }

  function currentRevealGroups() {
    return state.room?.reveal?.groups || [];
  }

  function openOverrideFromReveal() {
    const groups = currentRevealGroups();
    const map = {};
    groups.forEach((group, index) => {
      (group.memberIds || []).forEach((id) => {
        map[id] = String(index + 1);
      });
    });
    (state.room?.players || []).forEach((p) => {
      if (!map[p.id]) map[p.id] = String(Object.keys(map).length + 1);
    });
    state.overrideGroups = map;
    state.manualJudge = false;
    state.overrideOpen = true;
  }

  function openManualJudge() {
    const players = state.room?.players || [];
    const map = {};
    players.forEach((p, index) => {
      map[p.id] = String(index + 1);
    });
    state.overrideGroups = map;
    state.manualJudge = true;
    state.historyRound = null;
    state.overrideOpen = true;
  }

  function groupsFromDraft(draft) {
    const buckets = new Map();
    (state.room?.players || []).forEach((p) => {
      const key = String(draft[p.id] || p.id);
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(p.id);
    });
    return [...buckets.values()];
  }

  function openSettings() {
    state.settingsOpen = true;
    state.settingsTab = (state.role === 'host' && state.room?.lateJoinRequests?.length)
      ? 'players'
      : (isRansom() ? 'howto' : 'history');
    state.scoreDraft = Object.fromEntries((state.room?.players || []).map((p) => [p.id, p.score || 0]));
    state.madCowDraft = state.room?.madCowId || '';
    render();
  }

  async function refreshRoom() {
    if (!state.room?.code || !state.token) return;
    try {
      const data = await api('GET', null, {
        code: state.room.code,
        token: state.token,
        afterMoo: String(state.lastMooId || 0),
      });
      if (data.room.role === 'guest') {
        stopPoll();
        const code = state.room.code;
        const gameId = state.gameId;
        clearSession(code);
        state.room = null;
        state.token = null;
        state.code = code;
        state.gameId = gameId;
        state.screen = 'menu';
        state.error = isRansom() ? 'You were removed from this room' : 'You were removed from this herd';
        setUrl(gameUrl(gameId, code), true);
        state.inviteJoin = true;
        await openReclaimForCode(code);
        render();
        return;
      }
      applyRoom(data.room);
      state.error = '';
      render();
    } catch (e) {
      if (/no room/i.test(e.message)) {
        stopPoll();
        clearSession(state.room?.code);
        state.screen = 'menu';
        state.room = null;
        state.token = null;
        state.error = 'That room closed';
        setUrl(gameUrl(state.gameId), true);
        render();
      }
    }
  }

  async function startTestGame() {
    const game = currentGame();
    if (!state.testAsTv && !String(state.name || '').trim()) {
      state.error = 'Pick a name';
      state.testOpen = true;
      render();
      return;
    }
    state.busy = true;
    state.error = '';
    render();
    try {
      unlockAudio();
      const data = await api('POST', {
        action: 'createTest',
        gameId: game.id,
        name: state.name,
        cowLook: isRansom() ? normalizeRansomLook(state.ransomLook) : normalizeCowLook(state.cowLook),
        look: isRansom() ? normalizeRansomLook(state.ransomLook) : undefined,
        playAsHost: isRansom() ? (state.testAsHost && !state.testAsTv) : state.testAsHost,
        tvHost: isRansom() && Boolean(state.testAsTv),
        botCount: isRansom() && state.testAsTv ? Math.max(3, Number(state.testBotCount) || 3) : state.testBotCount,
      });
      const token = data.hostToken || data.playerToken;
      const role = data.hostToken ? 'host' : 'player';
      state.token = token;
      state.streamHost = false;
      applyRoom(data.room);
      saveSession(data.room.code, role, token, data.room.gameId);
      setUrl(gameUrl(data.room.gameId, data.room.code), true);
      startPoll();
    } catch (e) {
      state.error = e.message;
    } finally {
      state.busy = false;
      render();
    }
  }

  async function hostGame() {
    const game = currentGame();
    const playFromDevice = Boolean(state.playFromDevice);
    const needsName = Boolean(game.hostIsPlayer || playFromDevice);
    if (needsName && !String(state.name || '').trim()) {
      state.error = 'Pick a name';
      if (playFromDevice) {
        state.hostOpen = true;
        state.playFromDeviceOpen = true;
      } else state.hostOpen = true;
      render();
      return;
    }
    state.busy = true;
    state.error = '';
    render();
    try {
      unlockAudio();
      const data = await api('POST', {
        action: 'create',
        gameId: game.id,
        name: state.name,
        playFromThisDevice: playFromDevice,
        cowLook: isRansom() ? normalizeRansomLook(state.ransomLook) : normalizeCowLook(state.cowLook),
        look: isRansom() ? normalizeRansomLook(state.ransomLook) : undefined,
      });
      state.token = data.hostToken;
      state.streamHost = false;
      applyRoom(data.room);
      saveSession(data.room.code, 'host', data.hostToken, data.room.gameId);
      setUrl(gameUrl(data.room.gameId, data.room.code), true);
      startPoll();
    } catch (e) {
      state.error = e.message;
    } finally {
      state.busy = false;
      render();
    }
  }

  async function resumeRoom(code, token) {
    const data = await api('GET', null, { code, token, afterMoo: '0' });
    if (data.room.role !== 'host' && data.room.role !== 'player') {
      return false;
    }
    state.token = token;
    const seenMoos = data.room.moos || [];
    state.lastMooId = seenMoos.reduce((max, moo) => Math.max(max, moo.id), 0);
    applyRoom({ ...data.room, moos: [] });
    saveSession(data.room.code, data.room.role, token, data.room.gameId);
    setUrl(gameUrl(state.gameId, data.room.code), true);
    state.reclaimOpen = false;
    state.inviteJoin = false;
    state.joinOpen = false;
    startPoll();
    render();
    return true;
  }

  async function openReclaimForCode(code) {
    try {
      const peek = await api('POST', { action: 'peek', code });
      if (!peek.players?.length) {
        state.error = 'That room is empty';
        return false;
      }
      if (peek.status === 'lobby') {
        state.code = code;
        state.inviteJoin = true;
        state.joinOpen = true;
        state.reclaimOpen = false;
        return false;
      }
      state.code = code;
      state.gameId = peek.gameId || state.gameId || GAMES[0].id;
      state.reclaimPlayers = peek.players;
      state.canLateJoin = Boolean(peek.canLateJoin);
      state.reclaimOpen = !state.lateJoinOpen && !state.lateJoinPending;
      state.inviteJoin = true;
      state.joinOpen = false;
      state.error = '';
      const savedRequest = localStorage.getItem(lateJoinStorageKey(code));
      if (savedRequest && peek.canLateJoin) {
        state.lateJoinRequestId = savedRequest;
        state.lateJoinPending = true;
        state.lateJoinOpen = false;
        state.reclaimOpen = false;
        stopLateJoinPoll();
        lateJoinPollTimer = setInterval(pollLateJoinStatus, 1400);
        pollLateJoinStatus();
      }
      return true;
    } catch (e) {
      state.error = e.message;
      state.joinOpen = true;
      return false;
    }
  }

  async function claimPlayer(playerId) {
    state.busy = true;
    state.error = '';
    render();
    try {
      unlockAudio();
      const data = await api('POST', { action: 'claim', code: state.code, playerId });
      state.token = data.playerToken;
      applyRoom(data.room);
      saveSession(data.room.code, 'player', data.playerToken, data.room.gameId);
      setUrl(gameUrl(data.room.gameId, data.room.code), true);
      state.reclaimOpen = false;
      startPoll();
    } catch (e) {
      state.error = e.message;
    } finally {
      state.busy = false;
      render();
    }
  }

  async function bootPlayer(playerId) {
    if (state.role !== 'host' || !state.room?.code) return;
    state.busy = true;
    render();
    try {
      const data = await api('POST', {
        action: 'boot',
        code: state.room.code,
        token: state.token,
        playerId,
      });
      applyRoom(data.room);
    } catch (e) {
      setToast(e.message);
    } finally {
      state.busy = false;
      render();
    }
  }

  async function requestLateJoin() {
    state.busy = true;
    state.error = '';
    render();
    try {
      unlockAudio();
      const data = await api('POST', {
        action: 'requestLateJoin',
        code: state.code,
        name: state.name,
        cowLook: isRansom() ? normalizeRansomLook(state.ransomLook) : normalizeCowLook(state.cowLook),
        look: isRansom() ? normalizeRansomLook(state.ransomLook) : undefined,
      });
      state.lateJoinRequestId = data.requestId;
      state.lateJoinPending = true;
      state.lateJoinOpen = false;
      state.reclaimOpen = false;
      localStorage.setItem(lateJoinStorageKey(state.code), data.requestId);
      stopLateJoinPoll();
      lateJoinPollTimer = setInterval(pollLateJoinStatus, 1400);
      pollLateJoinStatus();
    } catch (e) {
      state.error = e.message;
    } finally {
      state.busy = false;
      render();
    }
  }

  async function joinGame() {
    if (state.lateJoinPending) return;
    if (state.lateJoinOpen) return requestLateJoin();
    state.busy = true;
    state.error = '';
    render();
    try {
      unlockAudio();
      const data = await api('POST', {
        action: 'join',
        code: state.code,
        name: state.name,
        cowLook: isRansom() ? normalizeRansomLook(state.ransomLook) : normalizeCowLook(state.cowLook),
        look: isRansom() ? normalizeRansomLook(state.ransomLook) : undefined,
      });
      state.token = data.playerToken;
      state.streamHost = false;
      applyRoom(data.room);
      saveSession(data.room.code, 'player', data.playerToken, data.room.gameId);
      setUrl(gameUrl(data.room.gameId, data.room.code), true);
      startPoll();
    } catch (e) {
      state.error = e.message;
    } finally {
      state.busy = false;
      render();
    }
  }

  async function streamTvHost() {
    const code = (document.getElementById('room-code')?.value || state.code || '').toUpperCase();
    state.code = code;
    if (code.length !== 4) {
      state.error = 'Enter a 4-letter room code';
      render();
      return;
    }
    state.busy = true;
    state.error = '';
    render();
    try {
      unlockAudio();
      const data = await api('POST', {
        action: 'streamHost',
        code,
      });
      state.token = data.hostToken;
      state.streamHost = true;
      applyRoom(data.room);
      saveSession(data.room.code, 'host', data.hostToken, data.room.gameId);
      setUrl(gameUrl(data.room.gameId, data.room.code), true);
      startPoll();
    } catch (e) {
      state.error = e.message;
    } finally {
      state.busy = false;
      render();
    }
  }

  async function approveLateJoin(requestId) {
    if (state.role !== 'host' || !state.room?.code) return;
    state.busy = true;
    render();
    try {
      const data = await api('POST', {
        action: 'approveLateJoin',
        code: state.room.code,
        token: state.token,
        requestId,
      });
      applyRoom(data.room);
    } catch (e) {
      setToast(e.message);
    } finally {
      state.busy = false;
      render();
    }
  }

  async function denyLateJoin(requestId) {
    if (state.role !== 'host' || !state.room?.code) return;
    state.busy = true;
    render();
    try {
      const data = await api('POST', {
        action: 'denyLateJoin',
        code: state.room.code,
        token: state.token,
        requestId,
      });
      applyRoom(data.room);
    } catch (e) {
      setToast(e.message);
    } finally {
      state.busy = false;
      render();
    }
  }

  async function saveRansomWriteSec() {
    if (state.role !== 'host' || state.room?.phase !== 'lobby' || !state.room?.code) return;
    const writeSec = Number(app.querySelector('.ransom-write-sec')?.value);
    if (!RANSOM_WRITE_SEC_CHOICES.includes(writeSec) || writeSec === ransomWriteSecFromRoom()) return;
    state.busy = true;
    render();
    try {
      const data = await api('POST', {
        action: 'setOptions',
        code: state.room.code,
        token: state.token,
        writeSec,
      });
      applyRoom(data.room);
    } catch (e) {
      setToast(e.message);
    } finally {
      state.busy = false;
      render();
    }
  }

  async function saveGameOptions() {
    if (state.role !== 'host' || state.room?.phase !== 'lobby' || !state.room?.code) return;
    const targetScore = Number(app.querySelector('.target-score-select')?.value);
    const timerOn = Boolean(app.querySelector('.answer-timer-toggle')?.checked);
    const timerSec = Number(app.querySelector('.answer-timer-sec')?.value) || 30;
    if (!TARGET_SCORE_CHOICES.includes(targetScore)) return;
    const prevTimer = answerTimerSecFromRoom();
    if (
      targetScore === targetScoreValue()
      && Boolean(prevTimer) === timerOn
      && (!timerOn || timerSec === prevTimer)
    ) {
      return;
    }
    state.busy = true;
    render();
    try {
      const data = await api('POST', {
        action: 'setOptions',
        code: state.room.code,
        token: state.token,
        targetScore,
        answerTimerEnabled: timerOn,
        answerTimerSec: timerSec,
      });
      applyRoom(data.room);
    } catch (e) {
      setToast(e.message);
    } finally {
      state.busy = false;
      render();
    }
  }

  async function startGame() {
    unlockAudio();
    state.busy = true;
    render();
    try {
      const data = await api('POST', {
        action: 'start',
        code: state.room.code,
        token: state.token,
      });
      applyRoom(data.room);
    } catch (e) {
      state.error = e.message;
      setToast(e.message);
    } finally {
      state.busy = false;
      render();
    }
  }

  async function submitAnswer(opts = {}) {
    const timedOut = Boolean(opts.timedOut);
    let answer = String(state.answerDraft || '').trim();
    if (!answer) {
      if (timedOut || (answerTimerSecFromRoom() && answerSecondsLeft() === 0)) {
        answer = HERD_NO_ANSWER;
      } else {
        state.error = 'Write an answer';
        render();
        return;
      }
    }
    unlockAudio();
    state._hasAnsweredThisRound = true;
    state.busy = true;
    render();
    try {
      const data = await api('POST', {
        action: 'answer',
        code: state.room.code,
        token: state.token,
        answer,
        timedOut: timedOut || answer === HERD_NO_ANSWER,
        answerEpoch: Number(state.room.answerEpoch) || 0,
        afterMoo: state.lastMooId,
      });
      applyRoom(data.room);
      playDing();
    } catch (e) {
      state._hasAnsweredThisRound = Boolean(youPlayer()?.answered);
      if (/question changed/i.test(e.message)) {
        state.answerDraft = '';
        state._hasAnsweredThisRound = false;
        await refreshRoom();
      }
      state.error = e.message;
      setToast(e.message);
    } finally {
      state.busy = false;
      render();
      if (state.room?.phase === 'answering') patchAnsweringStatus();
    }
  }

  async function mooAt() {
    unlockAudio();
    try {
      const data = await api('POST', {
        action: 'moo',
        code: state.room.code,
        token: state.token,
        afterMoo: state.lastMooId,
      });
      applyRoom(data.room);
      render();
    } catch (e) {
      setToast(e.message);
    }
  }

  async function playAgain() {
    unlockAudio();
    try {
      const data = await api('POST', {
        action: 'again',
        code: state.room.code,
        token: state.token,
      });
      applyRoom(data.room);
      render();
    } catch (e) {
      setToast(e.message);
    }
  }

  async function postAction(action, extra = {}) {
    unlockAudio();
    state.busy = true;
    render();
    try {
      const data = await api('POST', {
        action,
        code: state.room.code,
        token: state.token,
        afterMoo: state.lastMooId,
        ...extra,
      });
      applyRoom(data.room);
      state.error = '';
    } catch (e) {
      state.error = e.message;
      setToast(e.message);
    } finally {
      state.busy = false;
      render();
    }
  }

  async function skipQuestion() {
    await postAction('skip');
  }

  async function vetoQuestion() {
    await postAction('veto', { afterMoo: state.lastMooId });
  }

  async function resolveVeto(decision) {
    await postAction('vetoResolve', { decision });
  }

  async function disputeResults() {
    await postAction('dispute');
  }

  async function saveOverride() {
    const round = state.historyRound || state.room?.round;
    const groups = groupsFromDraft(state.overrideGroups);
    if (state.manualJudge) {
      await postAction('manualJudge', { groups });
    } else if (state.historyRound && state.historyRound !== state.room?.round) {
      await postAction('editRound', { round, groups });
    } else {
      await postAction('override', { groups });
    }
    state.overrideOpen = false;
    state.manualJudge = false;
    state.historyRound = null;
  }

  async function resumeReveal() {
    await postAction('resume');
    state.overrideOpen = false;
    state.manualJudge = false;
  }

  async function nextQuestion() {
    await postAction('nextQuestion');
    state.overrideOpen = false;
    state.manualJudge = false;
  }

  async function manualRefresh() {
    if (!state.room?.code || !state.token) return;
    state.busy = true;
    render();
    try {
      await refreshRoom();
    } finally {
      state.busy = false;
      render();
    }
  }

  async function cancelGame() {
    await postAction('cancel');
    state.settingsOpen = false;
    render();
  }

  async function exitTestMode() {
    const code = state.room?.code;
    const gameId = state.gameId || state.room?.gameId;
    stopPoll();
    stopLateJoinPoll();
    stopRevealClock();
    stopJudgingClock();
    state.busy = true;
    render();
    try {
      const payload = {
        action: 'leave',
        code,
        token: state.token,
        exitTest: true,
      };
      let data = await api('POST', payload);
      if (!data.exitedTest) {
        data = await api('POST', { action: 'exitTest', code, token: state.token });
      }
      if (!data.exitedTest && !data.ok) {
        throw new Error('Could not exit test mode');
      }
    } catch (e) {
      state.error = e.message;
      setToast(e.message);
      state.busy = false;
      render();
      return;
    }
    clearSession(code);
    document.body.classList.remove('is-mad-cow');
    state.settingsOpen = false;
    state.room = null;
    state.token = null;
    state.role = null;
    state.screen = 'menu';
    state.gameId = gameId;
    state.error = '';
    setUrl(gameUrl(gameId), true);
    state.busy = false;
    render();
  }

  async function saveScores() {
    await postAction('editScores', {
      scores: state.scoreDraft,
      madCowId: state.madCowDraft || null,
    });
  }

  async function leaveRoom() {
    const code = state.room?.code;
    const token = state.token;
    const gameId = state.gameId || state.room?.gameId;
    stopPoll();
    stopRevealClock();
    stopJudgingClock();
    stopRansomHostShow();
    stopRansomTheme();
    stopRansomRevealClock();
    if (code && token) {
      try {
        await api('POST', { action: 'leave', code, token });
      } catch {
        // still leave locally
      }
    }
    clearSession(code);
    document.body.classList.remove('is-mad-cow');
    state.settingsOpen = false;
    state.screen = 'menu';
    state.gameId = gameId;
    state.room = null;
    state.token = null;
    state.role = null;
    state.streamHost = false;
    state.hostOpen = false;
    state.joinOpen = false;
    state.playFromDevice = false;
    state.playFromDeviceOpen = false;
    state.deviceTipOpen = false;
    state.inviteJoin = false;
    state.error = '';
    state.answerDraft = '';
    setUrl(gameUrl(gameId), true);
    render();
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function escapeAttr(value) {
    return escapeHtml(value).replace(/'/g, '&#39;');
  }

  function renderRansomHowToPlayBody() {
    return `
      <div class="howto-body">
        <p class="howto-tagline">Put the host screen on a TV. Everyone else plays from their phone.</p>
        <ol class="howto-steps">
          <li><strong>Host on a TV.</strong> Open Ransom on the device you’ll stream or plug into the TV. That screen is the shared board — it is not a player.</li>
          <li><strong>Join from phones.</strong> Players go to ${escapeHtml(location.host)}/games/ransom, enter the room code, and pick a name. Need at least 3 players.</li>
          <li><strong>Two prompts each round.</strong> You are paired against two other people. You and your opponent get the same prompt and the same pile of magazine words. The host sets how long you have to finish both notes.</li>
          <li><strong>Build a ransom note.</strong> Tap words onto the note, then drag them around. You can overlap pieces. Drag a word onto Remove to take it off. Up to 15 words. If time runs out, whatever is on the note gets used.</li>
          <li><strong>Vote.</strong> The TV reads the prompt, then Note A, then Note B. After that, both notes stay up for 30 seconds. Everyone who did not write them votes. More votes means more points. After you vote, you can optionally heart a note while waiting for everyone else. Each heart is 5 extra points. Later rounds are worth more. Default is 3 rounds.</li>
        </ol>
        <ul class="howto-tips">
          <li><strong>Play from this device</strong> is a fallback if you cannot put a host screen on a TV. It works, but the shared view will be cramped.</li>
        </ul>
      </div>
    `;
  }

  function renderHowToPlayBody() {
    if (isRansom()) return renderRansomHowToPlayBody();
    const playTo = state.room?.targetScore ? targetScoreValue() : 8;
    return `
      <div class="howto-body">
        <p class="howto-tagline">Herd mentality wins — but only if you’re <em>not</em> the Mad Cow.</p>
        <ol class="howto-steps">
          <li><strong>Gather the herd.</strong> You need at least 3 players. The host plays too.</li>
          <li><strong>Answer the question.</strong> Each round, everyone types an answer on their own phone. No peeking. You can change it until time runs out (if the host turned on a timer) or the last cow answers.</li>
          <li><strong>Find the biggest group.</strong> We bucket answers that mean the same thing. The largest bucket scores <strong>+1 point</strong> each (ties and “everyone matched” rounds score nobody).</li>
          <li><strong>Mad Cow.</strong> If you’re the only one who didn’t match anyone, you become the <strong>Mad Cow</strong> (pink cow). Mad Cows can’t win until someone else takes the role.</li>
          <li><strong>Win the pasture.</strong> A cow wins by uniquely having the highest score among every cow that is not the Mad Cow, and that score must be at least <strong>${playTo}</strong> (host picks the target). If two cows tie at the top, keep playing.</li>
        </ol>
        <ul class="howto-tips">
          <li><strong>Veto question</strong> — players can ask the host to skip a bad prompt. The host chooses Keep or Skip.</li>
          <li><strong>Adult questions</strong> — some prompts are explicit NSFW. Veto anything the herd does not want.</li>
          <li><strong>Dispute results</strong> — after scores show, players can flag a round for the host to fix grouping.</li>
          <li><strong>Settings</strong> — peek at past questions anytime; host can adjust scores or cancel the game.</li>
        </ul>
      </div>
    `;
  }

  function renderHowToModal() {
    return `
      <div class="howto-backdrop" data-action="howto-close">
        <div class="howto-sheet howto-sheet--large" data-howto-sheet="1">
          <h2>How to Play</h2>
          <p class="kicker howto-kicker">${escapeHtml(currentGame().name)}</p>
          ${renderHowToPlayBody()}
          <button class="btn-ghost" data-action="howto-close" type="button">Close</button>
        </div>
      </div>
    `;
  }

  function mountHowToModal() {
    if (!overlayRoot) return;
    const existing = overlayRoot.querySelector('.howto-backdrop');
    if (!state.howToOpen) {
      existing?.remove();
      return;
    }
    if (existing) return;
    overlayRoot.insertAdjacentHTML('beforeend', renderHowToModal());
  }

  function renderHowToPromoButton() {
    return `<button class="btn-howto" data-action="howto-open" type="button">How to Play</button>`;
  }

  function renderLateJoinRequests() {
    const requests = state.room?.lateJoinRequests || [];
    if (!requests.length) return '';
    return `
      <div class="herd-late-join-block">
        <h3>Late join</h3>
        <p class="lede">They asked to enter after the game started.</p>
        <div class="herd-boot-list">
          ${requests.map((r) => `
            <div class="herd-boot-row">
              <span class="herd-boot-name">${escapeHtml(r.name)}</span>
              <div class="herd-late-actions">
                <button class="btn-join" data-action="approve-late-join" data-request-id="${escapeAttr(r.id)}" type="button" ${state.busy ? 'disabled' : ''}>Accept</button>
                <button class="btn-ghost" data-action="deny-late-join" data-request-id="${escapeAttr(r.id)}" type="button" ${state.busy ? 'disabled' : ''}>Deny</button>
              </div>
            </div>
          `).join('')}
        </div>
      </div>
    `;
  }

  function renderHostPlayersSettings() {
    const inGame = state.room?.phase && state.room.phase !== 'lobby';
    return `
      ${renderLateJoinRequests()}
      <div class="herd-boot-block">
        <h3>${inGame ? 'Boot player' : 'Players'}</h3>
        ${renderHostBootList()}
      </div>
    `;
  }

  function renderHostBootList() {
    const players = (state.room?.players || []).filter((p) => !p.isHost);
    if (!players.length) {
      return `<p class="lede">Nobody else to boot yet.</p>`;
    }
    return `
      <p class="lede">Remove someone who quit or went offline. They can reclaim from the invite link.</p>
      <div class="herd-boot-list">
        ${players.map((p) => `
          <div class="herd-boot-row">
            <span class="herd-boot-name">${escapeHtml(p.name)}</span>
            <button
              class="boot-player-btn"
              data-action="boot-player"
              data-player-id="${escapeAttr(p.id)}"
              type="button"
              ${state.busy ? 'disabled' : ''}
            >Boot</button>
          </div>
        `).join('')}
      </div>
    `;
  }

  function renderLateJoinWaiting() {
    return `
      <h2>Waiting on the host</h2>
      <p class="lede">You asked to join late as <strong>${escapeHtml(state.name)}</strong>. They need to accept you in Settings → Players.</p>
      <button class="btn-ghost change-code-btn" data-action="late-join-cancel" type="button">Cancel request</button>
    `;
  }

  function renderReclaimPanel() {
    const players = state.reclaimPlayers || [];
    return `
      <h2>Welcome back</h2>
      <p class="lede">This game is already going. Tap your name to jump back in.</p>
      <div class="reclaim-list">
        ${players.map((p) => `
          <button
            class="btn-join reclaim-name-btn"
            data-action="claim-player"
            data-player-id="${escapeAttr(p.id)}"
            type="button"
            ${state.busy ? 'disabled' : ''}
          >${escapeHtml(p.name)}${p.isHost ? ' · host' : ''}</button>
        `).join('')}
      </div>
      ${state.canLateJoin ? `
        <button class="btn-host late-join-btn" data-action="late-join-open" type="button" ${state.busy ? 'disabled' : ''}>Join late?</button>
        <p class="lede">Brand new? Pick a name below and the host can add you.</p>
      ` : ''}
      ${isRansom() ? `
        <button class="btn-host" data-action="stream-tv-host" type="button" ${state.busy ? 'disabled' : ''}>Stream TV Host</button>
        <p class="lede ransom-stream-note">Watch the same TV screen from far away. You can also run the host controls.</p>
      ` : ''}
      ${state.error ? `<p class="error">${escapeHtml(state.error)}</p>` : ''}
      <button class="btn-ghost change-code-btn" data-action="change-room-code" type="button">Wrong room?</button>
    `;
  }

  function renderPicker() {
    return `
      <header class="brand">
        ${cowSvg(1).replace('<svg', '<svg class="brand-mark"')}
        <h1>Games</h1>
      </header>
      <section class="panel">
        <h2>Pick a game</h2>
        <p class="lede">Choose a game, then host or join.</p>
        <div class="game-grid">
          ${GAMES.map((game) => `
            <button class="game-card" data-game="${game.id}" type="button">
              <div class="game-art ${game.id === 'ransom' ? 'game-art--ransom' : ''}">${game.id === 'ransom' ? ransomMark() : cowSvg(2)}</div>
              <div>
                <strong>${game.name}</strong>
                <span>${game.blurb}</span>
              </div>
            </button>
          `).join('')}
        </div>
      </section>
    `;
  }

  function renderRansomMenu() {
    const game = currentGame();
    const joinForm = `
          <form class="join-box" data-form="join">
            ${state.inviteJoin ? `
              <p class="invite-room">Room <strong>${escapeHtml(state.code)}</strong></p>
              <button class="btn-ghost change-code-btn" data-action="change-room-code" type="button">Change room code</button>
              <input id="room-code" type="hidden" value="${escapeAttr(state.code)}" />
            ` : `
              <label for="room-code">Room code</label>
              <input id="room-code" class="code-input" type="text" maxlength="4" autocomplete="off" autocapitalize="characters" spellcheck="false" value="${escapeAttr(state.code)}" />
            `}
            <label for="player-name">Your name</label>
            <input id="player-name" class="name-input" type="text" maxlength="16" autocomplete="nickname" value="${escapeAttr(state.name)}" />
            <button class="btn-join" type="submit" ${state.busy || state.lateJoinPending ? 'disabled' : ''}>${
              state.lateJoinPending ? 'Waiting on the host…' : state.lateJoinOpen ? 'Request to join' : 'Join Ransom'
            }</button>
            ${state.lateJoinOpen ? '' : `
            <button class="btn-host" data-action="stream-tv-host" type="button" ${state.busy ? 'disabled' : ''}>Stream TV Host</button>
            <p class="lede ransom-stream-note">Watch the same TV screen from far away. You can also run the host controls.</p>
            `}
          </form>
    `;
    return `
      <header class="brand">
        ${ransomMark().replace('class="ransom-mark"', 'class="brand-mark ransom-mark"')}
        <h1>RANSOM</h1>
        <p>${state.inviteJoin ? 'You’re invited' : 'Host on the TV. Play from phones.'}</p>
      </header>
      <section class="panel">
        ${state.lateJoinPending ? renderLateJoinWaiting() : state.reclaimOpen ? renderReclaimPanel() : state.lateJoinOpen ? `
          <h2>Join late</h2>
          <p class="lede">Room <strong>${escapeHtml(state.code)}</strong> is already playing. The host must approve you.</p>
          ${joinForm}
          <button class="btn-ghost" data-action="late-join-back" type="button">Back</button>
        ` : state.inviteJoin ? `
          <h2>Join Ransom</h2>
          <p class="lede">Pick a name. You’ll choose a disguise in the lobby.</p>
          ${joinForm}
        ` : `
          <h2>Host or join</h2>
          <p class="lede">The host device goes on the TV. Players join from their phones.</p>
          <div class="actions">
            <button class="btn-host" data-action="toggle-host" type="button" ${state.busy ? 'disabled' : ''}>Host Ransom</button>
            <button class="btn-join" data-action="toggle-join" type="button">Join a Game</button>
            <button class="btn-ghost test-mode-btn" data-action="toggle-test" type="button">Test Mode</button>
          </div>
          ${state.hostOpen ? `
            <div class="join-box ransom-host-box">
              <p class="lede">Put this screen on the TV. Players join from their phones.</p>
              <button class="btn-host" data-action="host-tv" type="button" ${state.busy ? 'disabled' : ''}>Host on the TV</button>
              <div class="play-device-row">
                <button class="btn-ghost play-device-btn" data-action="toggle-play-device" type="button">Play from this device (Not recommended)</button>
                <span class="info-tip-wrap ${state.deviceTipOpen ? 'is-open' : ''}">
                  <button
                    class="info-tip"
                    data-action="toggle-device-tip"
                    type="button"
                    aria-label="Why this is not recommended"
                    aria-expanded="${state.deviceTipOpen ? 'true' : 'false'}"
                  >i</button>
                </span>
              </div>
              <p class="info-tip-bubble ${state.deviceTipOpen ? 'is-open' : ''}" role="tooltip">
                Ransom is meant to be played with the host device streamed to a TV. Everyone else joins from their phones. Playing the host screen on this same device works, but the shared view will be cramped.
              </p>
              ${state.playFromDeviceOpen ? `
                <form class="join-box" data-form="play-device">
                  <p class="lede">You’ll host and play on this device. Put a TV host up if you can.</p>
                  <label for="host-name">Your name</label>
                  <input id="host-name" class="name-input" type="text" maxlength="16" autocomplete="nickname" value="${escapeAttr(state.name)}" />
                  <button class="btn-host" type="submit" ${state.busy ? 'disabled' : ''}>Start on this device</button>
                </form>
              ` : ''}
            </div>
          ` : ''}
          ${state.testOpen ? `
            <form class="join-box" data-form="test">
              <p class="lede">${state.testAsTv ? 'Watch the TV view while bots write, vote, and score.' : 'Play a short game against bots so you can try notes and voting.'}</p>
              ${state.testAsTv ? '' : `
                <label for="test-name">Your name</label>
                <input id="test-name" class="name-input" type="text" maxlength="16" autocomplete="nickname" value="${escapeAttr(state.name)}" />
              `}
              <p class="test-role-label">You play as</p>
              <div class="test-role-row test-role-row--ransom">
                <button class="test-role-btn ${state.testAsTv ? 'is-on' : ''}" data-action="test-as-tv" type="button">TV host</button>
                <button class="test-role-btn ${!state.testAsTv && state.testAsHost ? 'is-on' : ''}" data-action="test-as-host" type="button">Host + player</button>
                <button class="test-role-btn ${!state.testAsTv && !state.testAsHost ? 'is-on' : ''}" data-action="test-as-player" type="button">Player</button>
              </div>
              <label for="test-bots">Bots</label>
              <select id="test-bots" class="test-bot-select">
                ${(state.testAsTv ? [3, 4, 5, 6] : [2, 3, 4, 5]).map((n) => `<option value="${n}" ${Number(state.testBotCount) === n ? 'selected' : ''}>${n}</option>`).join('')}
              </select>
              <button class="btn-host" type="submit" ${state.busy ? 'disabled' : ''}>Start test game</button>
            </form>
          ` : ''}
          ${state.joinOpen ? joinForm : ''}
        `}
        ${state.error ? `<p class="error">${escapeHtml(state.error)}</p>` : ''}
        ${renderHowToPromoButton()}
        <button class="btn-ghost back-link" data-action="back" type="button">All games</button>
      </section>
    `;
  }

  function renderMenu() {
    if (isRansom()) return renderRansomMenu();
    const game = currentGame();
    const joinForm = `
          <form class="join-box" data-form="join">
            ${state.inviteJoin ? `
              <p class="invite-room">Room <strong>${escapeHtml(state.code)}</strong></p>
              <button class="btn-ghost change-code-btn" data-action="change-room-code" type="button">Change room code</button>
              <input id="room-code" type="hidden" value="${escapeAttr(state.code)}" />
            ` : `
              <label for="room-code">Room code</label>
              <input id="room-code" class="code-input" type="text" maxlength="4" autocomplete="off" autocapitalize="characters" spellcheck="false" value="${escapeAttr(state.code)}" />
            `}
            <label for="player-name">Your name</label>
            <input id="player-name" class="name-input" type="text" maxlength="16" autocomplete="nickname" value="${escapeAttr(state.name)}" />
            <button class="btn-join" type="submit" ${state.busy || state.lateJoinPending ? 'disabled' : ''}>${
              state.lateJoinPending ? 'Waiting on the host…' : state.lateJoinOpen ? 'Request to join' : 'Enter the barn'
            }</button>
          </form>
    `;
    return `
      <header class="brand">
        ${cowSvg(1).replace('<svg', '<svg class="brand-mark"')}
        <h1>${escapeHtml(game.name.toUpperCase())}</h1>
        <p>${state.inviteJoin ? 'You’re invited' : 'Host and play on this device'}</p>
      </header>
      <section class="panel">
        ${state.lateJoinPending ? renderLateJoinWaiting() : state.reclaimOpen ? renderReclaimPanel() : state.lateJoinOpen ? `
          <h2>Join late</h2>
          <p class="lede">Room <strong>${escapeHtml(state.code)}</strong> is already playing. The host must approve you.</p>
          ${joinForm}
          <button class="btn-ghost" data-action="late-join-back" type="button">Back</button>
        ` : state.inviteJoin ? `
          <h2>Join ${escapeHtml(game.name)}</h2>
          <p class="lede">Pick a name to join — you’ll customize your cow in the lobby.</p>
          ${joinForm}
        ` : `
          <h2>Host or join</h2>
          <p class="lede">The host plays too, so everyone picks a name.</p>
          <div class="actions">
            <button class="btn-host" data-action="toggle-host" type="button">Host ${escapeHtml(game.name)}</button>
            <button class="btn-join" data-action="toggle-join" type="button">Join a Game</button>
            ${state.testAccess ? `<button class="btn-ghost test-mode-btn" data-action="toggle-test" type="button">Test Mode</button>` : ''}
          </div>
          ${state.testOpen && state.testAccess ? `
            <form class="join-box" data-form="test">
              <p class="lede">Play against AI cows. They can answer, chat, moo, and dispute.</p>
              <label for="test-name">Your name</label>
              <input id="test-name" class="name-input" type="text" maxlength="16" autocomplete="nickname" value="${escapeAttr(state.name)}" />
              <p class="test-role-label">You play as</p>
              <div class="test-role-row">
                <button class="test-role-btn ${state.testAsHost ? 'is-on' : ''}" data-action="test-as-host" type="button">Host</button>
                <button class="test-role-btn ${state.testAsHost ? '' : 'is-on'}" data-action="test-as-player" type="button">Player</button>
              </div>
              <label for="test-bots">AI cows</label>
              <select id="test-bots" class="test-bot-select">
                ${[2, 3, 4, 5, 6, 7].map((n) => `<option value="${n}" ${Number(state.testBotCount) === n ? 'selected' : ''}>${n}</option>`).join('')}
              </select>
              <button class="btn-host" type="submit" ${state.busy ? 'disabled' : ''}>Start test herd</button>
            </form>
          ` : ''}
          ${state.hostOpen ? `
            <form class="join-box" data-form="host">
              <label for="host-name">Your name</label>
              <input id="host-name" class="name-input" type="text" maxlength="16" autocomplete="nickname" value="${escapeAttr(state.name)}" />
              <button class="btn-host" type="submit" ${state.busy ? 'disabled' : ''}>Open the barn</button>
            </form>
          ` : ''}
          ${state.joinOpen ? joinForm : ''}
        `}
        ${state.error ? `<p class="error">${escapeHtml(state.error)}</p>` : ''}
        ${renderHowToPromoButton()}
        <button class="btn-ghost back-link" data-action="back" type="button">All games</button>
      </section>
    `;
  }

  function herdPlayersKey(players) {
    return sortPlayersForHerd(players).map((p) => {
      const mad = playerLooksMadCow(p);
      return `${p.id}:${p.name}:${p.score ?? 0}:${mad ? 1 : 0}:${p.answered ? 1 : 0}:${p.isHost ? 1 : 0}:${p.isBot ? 1 : 0}:${cowLookKey(p.cowLook)}`;
    }).join('|');
  }

  function patchCowRow(players, root) {
    if (!root) return;
    const list = sortPlayersForHerd(players || []);
    let row = root.querySelector('.cow-row');
    if (!list.length) {
      if (row) row.remove();
      if (!root.querySelector('.empty-herd')) {
        const empty = document.createElement('p');
        empty.className = 'empty-herd';
        empty.textContent = 'The pasture is empty. Waiting for cows…';
        root.appendChild(empty);
      }
      return;
    }
    const empty = root.querySelector('.empty-herd');
    if (empty) empty.remove();
    if (!row) {
      row = document.createElement('div');
      row.className = 'cow-row';
      root.appendChild(row);
    }
    const me = youId();
    list.forEach((p, i) => {
      const mad = playerLooksMadCow(p);
      let card = row.querySelector(`[data-player-id="${p.id}"]`);
      if (!card) {
        card = document.createElement('div');
        card.className = `cow-card${mad ? ' is-mad' : ''}${p.id === me ? ' is-you' : ''}`;
        card.dataset.playerId = p.id;
        card.dataset.madCow = mad ? '1' : '0';
        card.innerHTML = `${cowSvg({ seed: i + 3, madCow: mad, look: p.cowLook })}<b></b>`;
        card.dataset.lookKey = cowLookKey(p.cowLook);
        row.appendChild(card);
      }
      card.classList.toggle('is-mad', mad);
      card.classList.toggle('is-you', p.id === me);
      const nameEl = card.querySelector('b');
      if (nameEl) nameEl.innerHTML = cowNameLine(p);
      row.appendChild(card);
      const nextLookKey = cowLookKey(p.cowLook);
      if (card.dataset.madCow !== (mad ? '1' : '0') || card.dataset.lookKey !== nextLookKey) {
        card.dataset.madCow = mad ? '1' : '0';
        card.dataset.lookKey = nextLookKey;
        const svg = card.querySelector('svg');
        if (svg) svg.outerHTML = cowSvg({ seed: i + 3, madCow: mad, look: p.cowLook });
      }
      let pip = card.querySelector('.score-pip');
      if (inGame()) {
        if (!pip) {
          pip = document.createElement('span');
          pip.className = 'score-pip';
          card.appendChild(pip);
        }
        pip.textContent = String(p.score ?? 0);
      } else if (pip) {
        pip.remove();
      }
    });
    [...row.querySelectorAll('[data-player-id]')].forEach((el) => {
      if (!list.some((p) => p.id === el.dataset.playerId)) el.remove();
    });
  }

  function syncCowDockHeight() {
    const dock = document.getElementById('cow-dock');
    if (!dock || dock.hidden) {
      document.documentElement.style.removeProperty('--cow-dock-h');
      return;
    }
    document.documentElement.style.setProperty('--cow-dock-h', `${dock.offsetHeight}px`);
  }

  function mountCowDock() {
    const dock = document.getElementById('cow-dock');
    if (!dock) return;
    if (!inGame() || !isHerd()) {
      dock.hidden = true;
      dock.innerHTML = '';
      delete dock.dataset.herdKey;
      document.body.classList.remove('has-cow-dock');
      syncCowDockHeight();
      return;
    }
    const players = state.room?.players || [];
    document.body.classList.add('has-cow-dock');
    dock.hidden = false;
    const key = herdPlayersKey(players);
    if (dock.dataset.herdKey !== key) {
      dock.innerHTML = renderCows(players);
    } else {
      patchCowRow(players, dock);
    }
    dock.dataset.herdKey = key;
    syncCowDockHeight();
  }

  function syncHerdViews() {
    const players = state.room?.players || [];
    const key = herdPlayersKey(players);
    if (key === state._herdKey) return;
    state._herdKey = key;
    app.querySelectorAll('.herd, .score-strip').forEach((root) => patchCowRow(players, root));
    const dock = document.getElementById('cow-dock');
    if (dock && !dock.hidden) patchCowRow(players, dock);
    app.querySelectorAll('.herd > h2').forEach((h2) => {
      if (/in the herd/i.test(h2.textContent)) {
        h2.textContent = `${players.length} in the herd`;
      }
    });
    const bootPanel = app.querySelector('.host-boot-panel');
    if (bootPanel) {
      bootPanel.innerHTML = `<h3>Players</h3>${renderHostBootList()}`;
    }
    const startBtn = app.querySelector('[data-action="start"]');
    if (startBtn && state.screen === 'host') {
      const canStart = players.length >= 3;
      startBtn.disabled = !canStart || state.busy;
      startBtn.textContent = canStart ? 'Start Game' : 'Need 3 cows';
    }
  }

  function roomBodyKey(room) {
    if (!room) return '';
    const slim = { ...room };
    delete slim.players;
    return JSON.stringify(slim);
  }

  function onlyHerdPlayersChanged(prevKey, key) {
    if (!prevKey || prevKey === key) return false;
    let a;
    let b;
    try {
      a = JSON.parse(prevKey);
      b = JSON.parse(key);
    } catch {
      return false;
    }
    if (a.screen !== b.screen || a.busy !== b.busy || a.error !== b.error) return false;
    if (!a.room || !b.room || a.room.phase !== b.room.phase) return false;
    if (roomBodyKey(a.room) !== roomBodyKey(b.room)) return false;
    if (b.room.phase === 'answering' && !app.querySelector('[data-form="answer"]')) {
      return false;
    }
    return JSON.stringify(a.room.players) !== JSON.stringify(b.room.players);
  }

  function patchAnsweringStatus() {
    const panel = app.querySelector('section.panel');
    if (!panel) return;
    const me = youPlayer();
    const iAnswered = hasSubmittedAnswer();
    const submitBtn = panel.querySelector('[data-form="answer"] button[type="submit"]');
    if (submitBtn) submitBtn.textContent = iAnswered ? 'Update' : 'Send it';
    const answeredNote = panel.querySelector('.answer-wait-note');
    if (iAnswered) {
      if (!answeredNote) {
        const note = document.createElement('p');
        note.className = 'lede answer-wait-note';
        note.textContent = 'Waiting on the rest of the herd. You can still change your answer.';
        const form = panel.querySelector('[data-form="answer"]');
        form?.insertAdjacentElement('afterend', note);
      }
    } else if (answeredNote) {
      answeredNote.remove();
    }
    const list = panel.querySelector('.answer-status');
    if (list) list.outerHTML = renderAnsweredList();
    const waiting = waitingPlayers();
    const last = waiting.length === 1 ? waiting[0] : null;
    const existingMoo = panel.querySelector('[data-action="moo"]');
    if (last && me && last.id !== me.id) {
      if (!existingMoo) {
        const btn = document.createElement('button');
        btn.className = 'btn-moo';
        btn.dataset.action = 'moo';
        btn.type = 'button';
        btn.textContent = `Moo at ${last.name}`;
        panel.appendChild(btn);
      } else {
        existingMoo.textContent = `Moo at ${last.name}`;
      }
    } else if (existingMoo) {
      existingMoo.remove();
    }
    let hurry = panel.querySelector('.hurry');
    if (last && me && last.id === me.id) {
      if (!hurry) {
        hurry = document.createElement('p');
        hurry.className = 'lede hurry';
        hurry.textContent = 'The herd is waiting on you…';
        panel.appendChild(hurry);
      }
    } else if (hurry) {
      hurry.remove();
    }
    patchAnsweringVeto();
  }

  function patchAnsweringVeto() {
    if (state.room?.phase !== 'answering' || state.role === 'host') return;
    const panel = app.querySelector('section.panel');
    if (!panel) return;
    let btn = panel.querySelector('[data-action="veto"]');
    if (!btn) return;
    btn.disabled = Boolean(state.room.vetoed) || state.busy;
    btn.textContent = state.room.vetoed ? 'Veto sent' : 'Veto question';
  }

  function renderGameOptionsEditor({ showLockedNote } = {}) {
    const ts = targetScoreValue();
    const timerSec = answerTimerSecFromRoom() || 30;
    const timerOn = answerTimerSecFromRoom() > 0;
    const locked = state.room?.phase !== 'lobby' || state.role !== 'host';
    const disabled = state.busy || locked;
    return `
      <div class="game-options">
        <label class="option-row">
          <span>Points to win</span>
          <select class="target-score-select" data-target-score="1" ${disabled ? 'disabled' : ''}>
            ${TARGET_SCORE_CHOICES.map((n) => `
              <option value="${n}" ${n === ts ? 'selected' : ''}>${n}</option>
            `).join('')}
          </select>
        </label>
        <label class="option-row option-row--check">
          <span>Answer timer</span>
          <input
            class="answer-timer-toggle"
            type="checkbox"
            ${timerOn ? 'checked' : ''}
            ${disabled ? 'disabled' : ''}
          />
        </label>
        <label class="option-row ${timerOn ? '' : 'is-muted'}">
          <span>Timer (seconds)</span>
          <select class="answer-timer-sec" ${disabled || !timerOn ? 'disabled' : ''}>
            ${ANSWER_TIMER_CHOICES.map((n) => `
              <option value="${n}" ${n === timerSec ? 'selected' : ''}>${n}</option>
            `).join('')}
          </select>
        </label>
        <p class="lede option-note">When the timer is on, cows must send an answer in time or it becomes “No Answer,” which never matches anything.</p>
        ${showLockedNote && locked ? '<p class="lede option-note">Change this in the lobby before you start.</p>' : ''}
      </div>
    `;
  }

  function renderCows(players) {
    const list = sortPlayersForHerd(players);
    if (!list.length) return `<p class="empty-herd">The pasture is empty. Waiting for cows…</p>`;
    return `
      <div class="cow-row">
        ${list.map((p, i) => {
          const mad = playerLooksMadCow(p);
          const isYou = p.id === youId();
          return `
          <div
            class="cow-card${mad ? ' is-mad' : ''}${isYou ? ' is-you' : ''}"
            data-player-id="${escapeAttr(p.id)}"
            data-mad-cow="${mad ? '1' : '0'}"
          >
            ${cowSvg({ seed: i + 3, madCow: mad, look: p.cowLook })}
            <b>${cowNameLine(p)}</b>
            ${typeof p.score === 'number' && inGame() ? `<span class="score-pip">${p.score}</span>` : ''}
          </div>
        `;
        }).join('')}
      </div>
    `;
  }

  function renderRansomPlayerList(players) {
    const list = players || [];
    if (!list.length) {
      return `<p class="empty-ransom">Waiting for players to join…</p>`;
    }
    return `
      <ul class="ransom-player-list">
        ${list.map((p) => `
          <li>
            ${ransomPortrait(p)}
            <span>${escapeHtml(p.name)}</span>
            ${p.isHost ? '<b>Host</b>' : ''}
          </li>
        `).join('')}
      </ul>
    `;
  }

  function renderRansomHost() {
    const room = state.room;
    const letters = String(room.code).split('');
    const playingHere = Boolean(room.hostIsPlayer);
    return `
      <header class="brand">
        <h1>RANSOM</h1>
        <p>${state.streamHost || room.streamHost ? 'Streaming the TV host' : playingHere ? 'Host + player on this device' : 'TV host screen'}</p>
      </header>
      <section class="lobby ransom-lobby">
        <div class="lobby-hero">
          <p class="kicker">Room code</p>
          <div class="room-code">${letters.map((ch) => `<span>${ch}</span>`).join('')}</div>
          <button class="btn-share" data-action="share-invite" type="button">Copy invite link</button>
          <p class="join-hint">Players join at ${escapeHtml(location.host)}/games/ransom and enter this code. Stream this screen to a TV.</p>
        </div>
        <div class="ransom-roster">
          <h2>${room.players.length} player${room.players.length === 1 ? '' : 's'}</h2>
          ${renderRansomPlayerList(room.players)}
        </div>
        ${playingHere ? `<p class="lede ransom-device-note">You’re playing as <strong>${escapeHtml(room.you?.name || state.name)}</strong> on this device.</p>` : ''}
        ${playingHere ? renderRansomCustomizer({ inLobby: true }) : ''}
        ${(room.players || []).some((p) => !p.isHost) ? `
          <div class="host-boot-panel">
            <h3>Players</h3>
            ${renderHostBootList()}
          </div>
        ` : ''}
        ${renderHowToPromoButton()}
        <label class="option-row ransom-write-option">
          <span>Time per turn</span>
          <select class="ransom-write-sec" ${state.busy ? 'disabled' : ''}>
            ${RANSOM_WRITE_SEC_CHOICES.map((n) => `
              <option value="${n}" ${n === ransomWriteSecFromRoom() ? 'selected' : ''}>${ransomWriteSecLabel(n)}</option>
            `).join('')}
          </select>
        </label>
        <p class="lede option-note">Each player writes two notes in this time.</p>
        <button class="btn-start" data-action="start" type="button" ${room.players.length >= 3 && !state.busy ? '' : 'disabled'}>
          ${state.busy ? 'Starting…' : room.players.length >= 3 ? 'Start Game' : 'Need 3 players'}
        </button>
        ${room.testMode && room.players.length >= 3 ? '' : ''}
        <button class="btn-ghost" data-action="leave" type="button">${state.streamHost || room.streamHost ? 'Leave stream' : 'Close room'}</button>
      </section>
    `;
  }

  function renderRansomPlayerLobby() {
    const room = state.room;
    const you = room.you?.name || state.name;
    return `
      <header class="brand">
        <h1>RANSOM</h1>
        <p>You're in</p>
      </header>
      <section class="panel player-wait">
        <h2>Welcome, ${escapeHtml(you)}</h2>
        <p class="lede">Look at the TV. Your phone is the controller. Waiting for the host to start.</p>
        <div class="you-pill">Room ${escapeHtml(room.code)}</div>
        ${renderRansomCustomizer({ inLobby: true })}
        <div class="ransom-roster" style="margin-top:16px;">
          <h2>Players</h2>
          ${renderRansomPlayerList(room.players)}
        </div>
        ${renderHowToPromoButton()}
        <button class="btn-ghost" data-action="leave" type="button">Leave</button>
      </section>
    `;
  }

  function ransomPlayerName(id) {
    return (state.room?.players || []).find((p) => p.id === id)?.name || 'Player';
  }

  function ransomPlayerById(id) {
    return (state.room?.players || []).find((p) => p.id === id) || null;
  }

  function ransomRevealHeading(id) {
    const player = ransomPlayerById(id);
    return `<span class="ransom-reveal-name">${ransomPortrait(player, 'is-small')}${escapeHtml(player?.name || 'Player')}</span>`;
  }

  const RANSOM_WRITE_SEC_CHOICES = [60, 90, 120, 180, 240, 300];

  function ransomWriteSecFromRoom() {
    const n = Number(state.room?.writeSec);
    return RANSOM_WRITE_SEC_CHOICES.includes(n) ? n : 180;
  }

  function ransomWriteSecLabel(seconds) {
    if (seconds % 60 === 0) {
      const mins = seconds / 60;
      return `${mins} min`;
    }
    return `${seconds}s`;
  }

  function ransomNotesStillOpen(room) {
    return (Number(room?.submittedCount) || 0) < (Number(room?.neededCount) || 0);
  }

  function ransomActiveWriteMatchup(room) {
    if (!room || room.phase !== 'writing' || !ransomNotesStillOpen(room)) return null;
    if (state.ransomEditMatchupId) {
      const editing = (room.myMatchups || []).find((match) => match.id === state.ransomEditMatchupId);
      if (editing) return editing;
      state.ransomEditMatchupId = '';
    }
    const current = room.currentWrite;
    if (current && !current.submitted) return current;
    return null;
  }

  function renderRansomEditButtons(room) {
    if (!ransomNotesStillOpen(room)) return '';
    const buttons = (room.myMatchups || []).filter((match) => match.submitted).map((match) => `
      <button
        class="btn-ghost"
        data-action="ransom-edit"
        data-matchup-id="${escapeAttr(match.id)}"
        type="button"
        ${state.busy ? 'disabled' : ''}
      >Edit note ${ransomNoteNumber(room, match)}</button>
    `).join('');
    return buttons ? `<div class="ransom-edit-row">${buttons}</div>` : '';
  }

  function ransomNoteNumber(room, current) {
    const idx = (room?.myMatchups || []).findIndex((match) => match.id === current?.id);
    return idx >= 0 ? idx + 1 : 1;
  }

  function ransomSecondsLeft() {
    const started = Date.parse(state.room?.phaseStartedAt || '');
    const ms = Number(state.room?.phaseMs || 0);
    if (!Number.isFinite(started) || ms <= 0) return null;
    return Math.max(0, Math.ceil((started + ms - (Date.now() - (state.serverSkew || 0))) / 1000));
  }

  function ransomTimerHtml() {
    const left = ransomSecondsLeft();
    if (left == null) return '';
    return `<p class="ransom-timer">${left}s</p>`;
  }

  function ensureRansomDraft() {
    const active = ransomActiveWriteMatchup(state.room);
    if (!active) {
      state.ransomDraft = null;
      return null;
    }
    if (!state.ransomDraft || state.ransomDraft.matchupId !== active.id) {
      state.ransomDraft = {
        matchupId: active.id,
        pieces: Array.isArray(active.note?.pieces) ? active.note.pieces.map((piece) => ({ ...piece })) : [],
      };
      state.ransomSelectedId = '';
    }
    return state.ransomDraft;
  }

  function ransomWordClass(word, index) {
    const fonts = ['cut-a', 'cut-b', 'cut-c', 'cut-d'];
    const suffix = /^(s|es|ing|ed|er|ly|'s)$/i.test(String(word || ''));
    return `${fonts[Math.abs((word || '').length + index) % fonts.length]}${suffix ? ' is-suffix' : ''}`;
  }

  function renderRansomNote(pieces, { interactive } = {}) {
    return `
      <div class="ransom-note ${interactive ? 'is-live' : ''}" data-ransom-note="${interactive ? '1' : '0'}">
        ${(pieces || []).map((piece, index) => `
          <div
            class="ransom-cut ${ransomWordClass(piece.word, index)} ${state.ransomSelectedId === piece.id ? 'is-on' : ''}"
            data-piece-id="${escapeAttr(piece.id)}"
            style="left:${Number(piece.x) || 0}%; top:${Number(piece.y) || 0}%; transform: rotate(${Number(piece.r) || 0}deg);"
          >${escapeHtml(piece.word)}</div>
        `).join('')}
      </div>
    `;
  }

  function ransomVoteLabel(count) {
    const n = Number(count) || 0;
    return `${n} vote${n === 1 ? '' : 's'}`;
  }

  function ransomRevealElapsed() {
    const started = Date.parse(state.room?.phaseStartedAt || '');
    if (!Number.isFinite(started)) return 0;
    return Math.max(0, Date.now() - started - (state.serverSkew || 0));
  }

  function ransomRevealShownVotes(total, side) {
    const votes = Math.max(0, Number(total) || 0);
    const elapsed = ransomRevealElapsed();
    const start = side === 'b' ? 900 + Math.max(votes, 1) * 220 : 500;
    if (elapsed < start) return 0;
    if (!votes) return 0;
    return Math.min(votes, Math.floor((elapsed - start) / 220) + 1);
  }

  function ransomRevealSettled(match) {
    const a = Number(match?.result?.aVotes) || 0;
    const b = Number(match?.result?.bVotes) || 0;
    return ransomRevealShownVotes(a, 'a') >= a && ransomRevealShownVotes(b, 'b') >= b
      && ransomRevealElapsed() >= 900 + Math.max(a, 1) * 220 + Math.max(b, 1) * 220;
  }

  function ransomRevealVoteHtml(match, side) {
    const total = Number(side === 'b' ? match?.result?.bVotes : match?.result?.aVotes) || 0;
    const shown = ransomRevealShownVotes(total, side);
    const stamps = Array.from({ length: shown }, (_, index) => (
      `<span class="ransom-vote-stamp" style="--stamp:${index}">●</span>`
    )).join('');
    return `
      <div class="ransom-vote-tally" data-side="${side}">
        <div class="ransom-vote-stamps">${stamps}</div>
        <p class="lede ransom-vote-count">${ransomVoteLabel(shown)}</p>
        ${ransomRevealSettled(match) ? `<p class="lede ransom-heart-count">${ransomHeartLabel(side === 'b' ? match?.result?.bHearts : match?.result?.aHearts)}</p>` : ''}
      </div>
    `;
  }

  function ransomHeartLabel(count) {
    const n = Number(count) || 0;
    return `${n} heart${n === 1 ? '' : 's'}`;
  }

  function ransomHeartButton(match, authorId) {
    if (!match?.canHeart || !match?.yourVote) return '';
    const on = (match.yourHearts || []).includes(authorId);
    return `
      <button
        class="ransom-heart-btn ${on ? 'is-on' : ''}"
        data-action="ransom-heart"
        data-author-id="${escapeAttr(authorId || '')}"
        type="button"
        ${state.busy ? 'disabled' : ''}
      >${on ? '♥ Hearted' : '♡ Heart · 5 pts'}</button>
    `;
  }

  function ransomRevealCardClass(match, side) {
    if (!ransomRevealSettled(match)) return '';
    const a = Number(match?.result?.aVotes) || 0;
    const b = Number(match?.result?.bVotes) || 0;
    if (a === b) return 'is-tie';
    const won = side === 'a' ? a > b : b > a;
    return won ? 'is-winner' : 'is-loser';
  }

  function ransomVoteInboxHtml(match) {
    const voted = Number(match?.voteCount) || 0;
    const total = Number(match?.voterCount) || 0;
    const stamps = Array.from({ length: voted }, (_, index) => (
      `<span class="ransom-vote-stamp ${state.ransomTvPulse === 'vote' && index === voted - 1 ? 'is-new' : ''}" style="--stamp:${index}">●</span>`
    )).join('');
    return `
      <div class="ransom-vote-inbox ${state.ransomTvPulse === 'vote' ? 'is-pop' : ''}">
        <div class="ransom-vote-stamps">${stamps}</div>
        <p class="lede">${voted} of ${total} vote${total === 1 ? '' : 's'} in</p>
      </div>
    `;
  }

  function ransomRevealScoreDelay(match) {
    const a = Number(match?.result?.aVotes) || 0;
    const b = Number(match?.result?.bVotes) || 0;
    return 900 + Math.max(a, 1) * 220 + Math.max(b, 1) * 220 + 450;
  }

  function ransomRevealScoreProgress(match) {
    if (!ransomRevealSettled(match)) return 0;
    const elapsed = ransomRevealElapsed() - ransomRevealScoreDelay(match);
    if (elapsed <= 0) return 0;
    return Math.min(1, elapsed / 1800);
  }

  function ransomRevealAuthorScore(playerId, match) {
    const player = ransomPlayerById(playerId);
    const end = Number(player?.score) || 0;
    const delta = Math.max(0, Number(match?.result?.delta?.[playerId]) || 0);
    const start = Math.max(0, end - delta);
    const t = ransomRevealScoreProgress(match);
    const eased = 1 - (1 - t) * (1 - t);
    return {
      start,
      end,
      delta,
      shown: Math.round(start + (end - start) * eased),
      collecting: t > 0 && t < 1 && delta > 0,
      done: t >= 1,
    };
  }

  function ransomRevealShownScoreTotal(match) {
    const [leftId, rightId] = match?.playerIds || [];
    return ransomRevealAuthorScore(leftId, match).shown + ransomRevealAuthorScore(rightId, match).shown;
  }

  function ransomRevealScoreHtml(match) {
    if (!ransomRevealSettled(match)) return '';
    const progress = ransomRevealScoreProgress(match);
    const [leftId, rightId] = match?.playerIds || [];
    return `
      <div class="ransom-score-collect ${progress > 0 ? 'is-on' : ''}">
        ${[leftId, rightId].map((id) => {
          const player = ransomPlayerById(id);
          const score = ransomRevealAuthorScore(id, match);
          const won = match?.result?.winnerId === id;
          return `
            <div class="score-line ransom-score-collect-row ${won ? 'is-winner' : ''} ${score.collecting ? 'is-collecting' : ''} ${score.done && score.delta ? 'is-done' : ''}">
              <span class="ransom-score-name">${ransomPortrait(player, 'is-small')}${escapeHtml(player?.name || 'Player')}</span>
              <span class="ransom-score-collect-pts">
                ${score.delta && progress > 0 ? `<em>+${score.delta}</em>` : ''}
                <b>${score.shown}</b>
              </span>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  function ransomRevealFooter(match) {
    if (!ransomRevealSettled(match)) return 'Counting the votes…';
    const a = Number(match?.result?.aVotes) || 0;
    const b = Number(match?.result?.bVotes) || 0;
    const winner = ransomPlayerById(match?.result?.winnerId);
    const resultLine = a === b ? 'It is a tie' : `${winner?.name || 'Winner'} wins`;
    if (!ransomHostTv()) return a === b ? 'It is a tie' : 'Points awarded';
    const progress = ransomRevealScoreProgress(match);
    if (progress <= 0) return resultLine;
    if (progress < 1) return 'Collecting points…';
    return 'Points awarded';
  }

  function renderRansomScoreboard({ tv = false } = {}) {
    const ranked = (state.room?.players || []).slice().sort((a, b) => b.score - a.score);
    const portraitClass = tv ? 'is-tv' : 'is-small';
    return `
      <div class="scoreboard ${tv ? 'ransom-tv-scoreboard' : ''}">
        ${ranked.map((p, index) => `
          <div class="score-line ${tv ? 'ransom-tv-score-line' : ''} ${tv && index === 0 ? 'is-leader' : ''}">
            <span class="ransom-score-name">${ransomPortrait(p, portraitClass)}${escapeHtml(p.name)}</span>
            <b>${p.score || 0}</b>
          </div>
        `).join('')}
      </div>
    `;
  }

  function ransomIsSuffix(word) {
    return /^(s|es|ing|ed|er|ly|'s)$/i.test(String(word || ''));
  }

  function ransomNoteSpeech(pieces) {
    const ordered = [...(pieces || [])].sort((a, b) => {
      const dy = (Number(a.y) || 0) - (Number(b.y) || 0);
      if (Math.abs(dy) > 8) return dy;
      return (Number(a.x) || 0) - (Number(b.x) || 0);
    });
    let text = '';
    ordered.forEach((piece) => {
      const word = String(piece.word || '').trim();
      if (!word) return;
      if (!text) text = word;
      else if (ransomIsSuffix(word)) text += word;
      else text += ` ${word}`;
    });
    return text || 'This note is blank.';
  }

  function ransomHostTv() {
    return Boolean(isRansom() && state.role === 'host' && !state.room?.you?.id);
  }

  function stopRansomHostShow() {
    ransomShowToken += 1;
    state.ransomHostPage = '';
    state.ransomHostMatchId = '';
    state.ransomIntroStarted = false;
    if (typeof window.stopSpeech === 'function') window.stopSpeech();
  }

  function waitMs(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  const RANSOM_READ_PAUSE_MS = 1500;

  async function pauseBeforeRansomRead(token) {
    if (token !== ransomShowToken) return false;
    await waitMs(RANSOM_READ_PAUSE_MS);
    return token === ransomShowToken;
  }

  async function speakRansomLine(text, direction, token) {
    const line = String(text || '').trim();
    if (!line || token !== ransomShowToken) return;
    try {
      if (typeof window.speakText === 'function') {
        await window.speakText(line, { direction });
        return;
      }
    } catch (_) {}
    if (token === ransomShowToken) await waitMs(2200);
  }

  async function runRansomHostShow(match) {
    const token = ++ransomShowToken;
    const [leftId, rightId] = match?.playerIds || [];
    const prompt = String(match?.prompt || '').trim();
    const noteA = ransomNoteSpeech(match?.notes?.[leftId]?.pieces);
    const noteB = ransomNoteSpeech(match?.notes?.[rightId]?.pieces);
    state.ransomHostMatchId = match?.id || '';
    state.ransomHostPage = 'prompt';
    render();
    if (typeof window.prefetchSpeech === 'function') {
      window.prefetchSpeech(prompt, { direction: 'dramatic game show host, clear and punchy' }).catch(() => {});
      window.prefetchSpeech(noteA, { direction: 'read this ransom note as written, slightly awkward' }).catch(() => {});
    }
    if (!(await pauseBeforeRansomRead(token))) return;
    await speakRansomLine(prompt, 'dramatic game show host, clear and punchy', token);
    if (token !== ransomShowToken) return;
    state.ransomHostPage = 'noteA';
    render();
    if (typeof window.prefetchSpeech === 'function') {
      window.prefetchSpeech(noteB, { direction: 'read this ransom note as written, slightly awkward' }).catch(() => {});
    }
    if (!(await pauseBeforeRansomRead(token))) return;
    await speakRansomLine(noteA, 'read this ransom note as written, slightly awkward', token);
    if (token !== ransomShowToken) return;
    state.ransomHostPage = 'noteB';
    render();
    if (!(await pauseBeforeRansomRead(token))) return;
    await speakRansomLine(noteB, 'read this ransom note as written, slightly awkward', token);
    if (token !== ransomShowToken) return;
    state.ransomHostPage = 'all';
    render();
    await openRansomVoteWindow();
  }

  async function runRansomScoreboardSpeech(text, key) {
    stopRansomHostShow();
    const token = ++ransomShowToken;
    if (typeof window.prefetchSpeech === 'function') {
      window.prefetchSpeech(text, { direction: 'dramatic game show host, clear and punchy' }).catch(() => {});
    }
    if (!(await pauseBeforeRansomRead(token))) return;
    if (state.ransomScoreboardSpoken !== key) return;
    await speakRansomLine(text, 'dramatic game show host, clear and punchy', token);
  }

  function syncRansomScoreboardSpeech(room) {
    if (!ransomHostTv() || (room?.phase !== 'scoreboard' && room?.phase !== 'finished')) {
      state.ransomScoreboardSpoken = '';
      return;
    }
    if (!room.scoreboardReady || !room.scoreboardText) return;
    const key = `${room.code}:${room.phase}:${room.round}:${room.scoreboardText}`;
    if (state.ransomScoreboardSpoken === key) return;
    state.ransomScoreboardSpoken = key;
    runRansomScoreboardSpeech(room.scoreboardText, key).catch(() => {});
  }

  function syncRansomVoteHurrySpeech(room) {
    if (!ransomHostTv() || room?.phase !== 'voting' || !room.voteOpen) {
      if (room?.phase !== 'voting') state.ransomVoteHurrySpoken = '';
      return;
    }
    if (!room.voteHurryReady || !room.voteHurryText) return;
    const matchId = room.voteMatch?.id || '';
    const key = `${room.code}:${matchId}:${room.voteHurryText}`;
    if (state.ransomVoteHurrySpoken === key) return;
    state.ransomVoteHurrySpoken = key;
    const token = ++ransomShowToken;
    speakRansomLine(
      room.voteHurryText,
      'impatient game show host, dry and blunt',
      token,
    ).catch(() => {});
  }

  function syncRansomWriteHurrySpeech(room) {
    if (!ransomHostTv() || room?.phase !== 'writing') {
      if (room?.phase !== 'writing') state.ransomWriteHurrySpoken = '';
      return;
    }
    if (!room.writeHurryReady || !room.writeHurryText) return;
    const key = `${room.code}:${room.round}:${room.writeHurryText}`;
    if (state.ransomWriteHurrySpoken === key) return;
    state.ransomWriteHurrySpoken = key;
    if (typeof window.prefetchSpeech === 'function') {
      window.prefetchSpeech(room.writeHurryText, { direction: 'impatient game show host, dry and blunt' }).catch(() => {});
    }
    const token = ++ransomShowToken;
    speakRansomLine(
      room.writeHurryText,
      'impatient game show host, dry and blunt',
      token,
    ).catch(() => {});
  }

  function renderRansomWinnerTv(winner, room, scorePop) {
    return `
      <header class="brand compact ransom-tv-winner-brand">
        <p class="kicker">Game over</p>
      </header>
      <section class="ransom-tv-winner-stage">
        <div class="ransom-tv-trophy ${scorePop ? 'is-pop' : ''}" aria-hidden="true">🏆</div>
        ${winner ? `
          <div class="ransom-tv-winner-hero">
            ${ransomPortrait(winner, 'is-tv')}
            <h1 class="ransom-tv-winner-name">${escapeHtml(winner.name)}</h1>
            <p class="ransom-tv-winner-score">${winner.score || 0} points</p>
          </div>
        ` : `
          <div class="ransom-tv-winner-hero">
            <h1 class="ransom-tv-winner-name">It is a tie</h1>
          </div>
        `}
        <div class="ransom-tv-scoreboard-wrap ${scorePop ? 'is-pop' : ''}">
          ${renderRansomScoreboard({ tv: true })}
        </div>
        <div class="ransom-tv-scoreboard-actions">
          <button class="btn-start" data-action="again" type="button">Play Again?</button>
          <button class="btn-ghost" data-action="leave" type="button">${state.streamHost || state.room?.streamHost ? 'Leave stream' : 'Close room'}</button>
        </div>
      </section>
    `;
  }

  async function runRansomHostIntro(text) {
    const token = ++ransomShowToken;
    state.ransomHostPage = 'intro';
    state.ransomIntroStarted = true;
    render();
    if (typeof window.prefetchSpeech === 'function') {
      window.prefetchSpeech(text, { direction: 'dramatic game show host, clear and punchy' }).catch(() => {});
    }
    if (!(await pauseBeforeRansomRead(token))) return;
    await speakRansomLine(text, 'dramatic game show host, clear and punchy', token);
    if (token !== ransomShowToken) return;
    await ransomNext();
  }

  function syncRansomHostShow(room, prevPhase) {
    if (ransomHostTv() && room?.phase === 'intro') {
      if (!room.introReady || !room.introText) {
        state.ransomHostPage = 'intro';
        return;
      }
      if (state.ransomIntroStarted) return;
      runRansomHostIntro(room.introText).catch(() => {
        if (state.room?.phase === 'intro') ransomNext();
      });
      return;
    }
    if (!ransomHostTv() || room?.phase !== 'voting' || !room.voteMatch?.id) {
      if (
        room?.phase !== 'scoreboard'
        && room?.phase !== 'finished'
        && (state.ransomHostPage || state.ransomHostMatchId || state.ransomIntroStarted)
      ) stopRansomHostShow();
      return;
    }
    if (state.ransomHostMatchId === room.voteMatch.id && state.ransomHostPage) return;
    if (room.voteOpen) {
      state.ransomHostMatchId = room.voteMatch.id;
      state.ransomHostPage = 'all';
      return;
    }
    runRansomHostShow(room.voteMatch).catch(() => {
      if (state.room?.voteMatch?.id === room.voteMatch.id) {
        state.ransomHostPage = 'all';
        openRansomVoteWindow();
        render();
      }
    });
  }

  async function openRansomVoteWindow() {
    if (!state.room?.code || state.role !== 'host' || state.room.voteOpen) return;
    try {
      const data = await api('POST', {
        action: 'ransomVoteOpen',
        code: state.room.code,
        token: state.token,
      });
      applyRoom(data.room);
    } catch (_) {}
  }

  function renderRansomHostVotePair(match, phase) {
    const [leftId, rightId] = match?.playerIds || [];
    return `
      <div class="ransom-vote-pair">
        <div class="ransom-vote-card ${phase === 'reveal' ? ransomRevealCardClass(match, 'a') : ''}">
          <h2>${phase === 'reveal' ? ransomRevealHeading(leftId) : 'Note A'}</h2>
          ${renderRansomNote(match?.notes?.[leftId]?.pieces)}
          ${phase === 'reveal' ? ransomRevealVoteHtml(match, 'a') : ''}
        </div>
        <div class="ransom-vote-card ${phase === 'reveal' ? ransomRevealCardClass(match, 'b') : ''}">
          <h2>${phase === 'reveal' ? ransomRevealHeading(rightId) : 'Note B'}</h2>
          ${renderRansomNote(match?.notes?.[rightId]?.pieces)}
          ${phase === 'reveal' ? ransomRevealVoteHtml(match, 'b') : ''}
        </div>
      </div>
    `;
  }

  function renderRansomHostGame() {
    const room = state.room;
    const phase = room.phase;
    if (phase === 'intro') {
      return `
        <header class="brand compact">
          <p class="kicker">How to play</p>
          <h1>RANSOM</h1>
        </header>
        <section class="ransom-read-stage">
          <p class="ransom-intro-copy">${escapeHtml(room.introReady ? room.introText : 'Getting the rules ready…')}</p>
          <button class="btn-ghost" data-action="ransom-next" type="button">Skip intro</button>
        </section>
      `;
    }
    if (phase === 'writing') {
      return `
        <header class="brand compact">
          <p class="kicker">Round ${room.round} of ${room.totalRounds || 3}</p>
          <h1>Write your notes</h1>
        </header>
        <section class="panel">
          ${ransomTimerHtml()}
          <p class="lede ransom-submit-count ${state.ransomTvPulse === 'submit' ? 'is-pop' : ''}">${room.submittedCount || 0} of ${room.neededCount || 0} notes are in.</p>
          ${renderRansomPlayerList(room.players)}
          <button class="btn-ghost" data-action="ransom-next" type="button">Skip writing</button>
        </section>
      `;
    }
    if (phase === 'voting' || phase === 'reveal') {
      const match = room.voteMatch;
      const [leftId, rightId] = match?.playerIds || [];
      const page = phase === 'voting' ? (state.ransomHostPage || 'prompt') : 'all';
      if (phase === 'voting' && page === 'prompt') {
        return `
          <header class="brand compact">
            <p class="kicker">Round ${room.round} · match ${(room.voteIndex || 0) + 1} of ${room.matchupCount || 0}</p>
            <h1>The prompt</h1>
          </header>
          <section class="ransom-read-stage">
            <p class="ransom-read-prompt">${escapeHtml(match?.prompt || '')}</p>
            <button class="btn-ghost" data-action="ransom-next" type="button">Skip voting</button>
          </section>
        `;
      }
      if (phase === 'voting' && (page === 'noteA' || page === 'noteB')) {
        const noteId = page === 'noteA' ? leftId : rightId;
        return `
          <header class="brand compact">
            <p class="kicker">Round ${room.round} · match ${(room.voteIndex || 0) + 1} of ${room.matchupCount || 0}</p>
            <h1>${page === 'noteA' ? 'Note A' : 'Note B'}</h1>
          </header>
          <section class="ransom-read-stage">
            <div class="ransom-vote-card ransom-read-note">
              ${renderRansomNote(match?.notes?.[noteId]?.pieces)}
            </div>
            <button class="btn-ghost" data-action="ransom-next" type="button">Skip voting</button>
          </section>
        `;
      }
      return `
        <header class="brand compact">
          <p class="kicker">Round ${room.round} · match ${(room.voteIndex || 0) + 1} of ${room.matchupCount || 0}</p>
          <h1 class="prompt">${escapeHtml(match?.prompt || '')}</h1>
        </header>
        <section class="ransom-vote-stage">
          ${phase === 'voting' && room.voteOpen ? ransomTimerHtml() : ''}
          ${renderRansomHostVotePair(match, phase)}
          ${phase === 'voting' ? ransomVoteInboxHtml(match) : ''}
          ${phase === 'reveal' ? ransomRevealScoreHtml(match) : ''}
          <p class="lede">${phase === 'voting' ? 'Votes stay secret until the reveal.' : ransomRevealFooter(match)}</p>
          <button class="btn-ghost" data-action="ransom-next" type="button">${phase === 'voting' ? 'Skip voting' : 'Next'}</button>
        </section>
      `;
    }
    const winner = (room.players || []).find((p) => p.id === room.winnerId);
    const tvScoreboard = ransomHostTv();
    const scorePop = state.ransomTvPulse === 'score' || state.ransomTvPulse === 'finish' || state.ransomTvPulse === 'winner';
    if (tvScoreboard && phase === 'finished') {
      return renderRansomWinnerTv(winner, room, scorePop);
    }
    if (tvScoreboard) {
      return `
        <header class="brand compact ransom-tv-scoreboard-brand">
          <p class="kicker">Round ${room.round} scores</p>
          <h1>Scores</h1>
        </header>
        <section class="ransom-tv-scoreboard-stage">
          <div class="ransom-tv-scoreboard-wrap ${scorePop ? 'is-pop' : ''}">
            ${renderRansomScoreboard({ tv: true })}
          </div>
          <div class="ransom-tv-scoreboard-actions">
            <button class="btn-ghost" data-action="ransom-next" type="button">Next round</button>
            <button class="btn-ghost" data-action="leave" type="button">${state.streamHost || state.room?.streamHost ? 'Leave stream' : 'Close room'}</button>
          </div>
        </section>
      `;
    }
    return `
      <header class="brand">
        <h1>RANSOM</h1>
        <p>${phase === 'finished' ? 'Game over' : `Round ${room.round} scores`}</p>
      </header>
      <section class="panel">
        ${phase === 'finished' ? `<h2>${winner ? `${escapeHtml(winner.name)} wins` : 'It is a tie'}</h2>` : '<h2>Scores</h2>'}
        <div class="${scorePop ? 'is-pop' : ''}">
          ${renderRansomScoreboard()}
        </div>
        ${phase === 'finished' ? `<button class="btn-start" data-action="again" type="button">Play Again?</button>` : `<button class="btn-ghost" data-action="ransom-next" type="button">Next round</button>`}
        <button class="btn-ghost" data-action="leave" type="button">${state.streamHost || state.room?.streamHost ? 'Leave stream' : 'Close room'}</button>
      </section>
    `;
  }

  function renderRansomPlayerGame() {
    const room = state.room;
    const phase = room.phase;
    if (phase === 'intro') {
      return `
        <header class="brand compact">
          <p class="kicker">How to play</p>
          <h1>Listen up</h1>
        </header>
        <section class="panel">
          <p class="lede">${escapeHtml(room.introReady ? room.introText : 'The TV is about to explain the round.')}</p>
          ${state.role === 'host' && room.introReady ? `<button class="btn-start" data-action="ransom-next" type="button">Start writing</button>` : ''}
        </section>
      `;
    }
    if (phase === 'writing') {
      const active = ransomActiveWriteMatchup(room);
      if (!active) {
        return `
          <header class="brand compact">
            <p class="kicker">Round ${room.round}</p>
            <h1>Notes are in</h1>
          </header>
          <section class="panel">
            <p class="lede">${ransomNotesStillOpen(room) ? 'Waiting on the rest of the room. You can still reopen a note below.' : 'Waiting on the rest of the room. Look at the TV.'}</p>
            ${ransomTimerHtml()}
            ${renderRansomEditButtons(room)}
          </section>
        `;
      }
      const draft = ensureRansomDraft();
      const used = {};
      (draft?.pieces || []).forEach((piece) => {
        used[piece.word] = (used[piece.word] || 0) + 1;
      });
      const available = {};
      (active.words || []).forEach((word) => {
        available[word] = (available[word] || 0) + 1;
      });
      const filter = String(state.ransomFilter || '').toLowerCase();
      const words = (active.words || []).filter((word) => !filter || word.toLowerCase().includes(filter));
      return `
        <section class="ransom-play">
          <div class="ransom-play-top">
            <div class="ransom-play-meta">
              <p class="kicker">Round ${room.round}</p>
              <p class="ransom-note-frac">${ransomNoteNumber(room, active)}/2</p>
              ${ransomTimerHtml()}
            </div>
            <div class="ransom-prompt-dock">
              <h1 class="prompt">${escapeHtml(active.prompt)}</h1>
            </div>
            ${active.submitted ? '<p class="lede">You submitted this note. Save again to lock your changes.</p>' : ''}
            ${renderRansomNote(draft?.pieces || [], { interactive: true })}
            <div class="ransom-play-tools">
              <div class="ransom-remove-zone" data-ransom-remove="1">Remove</div>
              <button class="btn-host" data-action="ransom-submit" type="button" ${state.busy ? 'disabled' : ''}>${active.submitted ? 'Save changes' : 'Submit note'}</button>
              ${(room.myMatchups || []).filter((match) => match.submitted && match.id !== active.id).length
                ? `<button class="btn-ghost" data-action="ransom-edit-cancel" type="button" ${state.busy ? 'disabled' : ''}>Done editing</button>`
                : ''}
            </div>
          </div>
          <div class="ransom-play-bottom">
            <div class="ransom-words-sticky">
              <input id="ransom-filter" class="name-input ransom-word-filter" type="search" placeholder="Find a word" value="${escapeAttr(state.ransomFilter)}" />
            </div>
            <div class="ransom-word-bank" data-ransom-word-bank="1">
              ${words.map((word, index) => {
                const left = (available[word] || 0) - (used[word] || 0);
                return `
                  <button
                    class="ransom-bank-word ${left > 0 ? '' : 'is-used'}"
                    data-action="ransom-add"
                    data-word="${escapeAttr(word)}"
                    type="button"
                    ${left > 0 && (draft?.pieces || []).length < 15 ? '' : 'disabled'}
                  >${escapeHtml(word)}</button>
                `;
              }).join('')}
            </div>
          </div>
        </section>
      `;
    }
    if (phase === 'voting' || phase === 'reveal') {
      const match = room.voteMatch;
      const [leftId, rightId] = match?.playerIds || [];
      const canVote = Boolean(match?.canVote);
      const canHeart = Boolean(match?.canHeart);
      return `
        <header class="brand compact">
          <p class="kicker">${phase === 'voting' ? 'Vote' : 'Results'}</p>
          <h1 class="prompt">${escapeHtml(match?.prompt || '')}</h1>
        </header>
        <section class="ransom-vote-stage">
          ${phase === 'voting' && room.voteOpen ? ransomTimerHtml() : ''}
          <div class="ransom-vote-pair">
            <div class="ransom-vote-card ${match?.yourVote === leftId ? 'is-on' : ''} ${canVote ? 'is-votable' : ''} ${phase === 'reveal' ? ransomRevealCardClass(match, 'a') : ''}" ${canVote ? `data-action="ransom-vote" data-choice="${escapeAttr(leftId || '')}" role="button" tabindex="0"` : ''}>
              <h2>${phase === 'reveal' ? ransomRevealHeading(leftId) : 'Note A'}</h2>
              ${renderRansomNote(match?.notes?.[leftId]?.pieces)}
              ${ransomHeartButton(match, leftId)}
              ${phase === 'reveal' ? ransomRevealVoteHtml(match, 'a') : ''}
            </div>
            <div class="ransom-vote-card ${match?.yourVote === rightId ? 'is-on' : ''} ${canVote ? 'is-votable' : ''} ${phase === 'reveal' ? ransomRevealCardClass(match, 'b') : ''}" ${canVote ? `data-action="ransom-vote" data-choice="${escapeAttr(rightId || '')}" role="button" tabindex="0"` : ''}>
              <h2>${phase === 'reveal' ? ransomRevealHeading(rightId) : 'Note B'}</h2>
              ${renderRansomNote(match?.notes?.[rightId]?.pieces)}
              ${ransomHeartButton(match, rightId)}
              ${phase === 'reveal' ? ransomRevealVoteHtml(match, 'b') : ''}
            </div>
          </div>
          <p class="lede">${phase === 'reveal' ? (canHeart ? `${ransomRevealFooter(match)} You can still heart a note for 5 points.` : ransomRevealFooter(match)) : phase === 'voting' && !room.voteOpen ? 'The TV is reading the notes.' : canVote ? 'Tap the note you like better.' : canHeart ? 'Vote locked. While you wait, you can heart a note for 5 points.' : match?.yourVote ? 'Vote locked. Look at the TV.' : 'You wrote one of these. No voting.'}</p>
        </section>
      `;
    }
    const winner = (room.players || []).find((p) => p.id === room.winnerId);
    return `
      <header class="brand">
        <h1>RANSOM</h1>
        <p>${phase === 'finished' ? 'Game over' : 'Scores'}</p>
      </header>
      <section class="panel">
        ${phase === 'finished' ? `<h2>${winner ? `${escapeHtml(winner.name)} wins` : 'It is a tie'}</h2>` : '<h2>Round scores</h2>'}
        ${renderRansomScoreboard()}
        ${state.role === 'host' && phase === 'finished' ? `<button class="btn-start" data-action="again" type="button">Play Again?</button>` : ''}
        <button class="btn-ghost" data-action="leave" type="button">${state.streamHost || state.room?.streamHost ? 'Leave stream' : state.role === 'host' ? 'Close room' : 'Leave'}</button>
      </section>
    `;
  }

  function renderRansomGame() {
    if (state.room?.you?.id) return renderRansomPlayerGame();
    return renderRansomHostGame();
  }

  async function submitRansomNote() {
    const draft = ensureRansomDraft();
    if (!draft || !state.room?.code) return;
    state.busy = true;
    render();
    try {
      const data = await api('POST', {
        action: 'submitNote',
        code: state.room.code,
        token: state.token,
        matchupId: draft.matchupId,
        note: { pieces: draft.pieces },
      });
      state.ransomDraft = null;
      state.ransomEditMatchupId = '';
      applyRoom(data.room);
    } catch (e) {
      if (!/not writing/i.test(e.message)) setToast(e.message);
    } finally {
      state.busy = false;
      render();
    }
  }

  let ransomDraftSaveTimer = 0;

  function scheduleRansomDraftSave() {
    window.clearTimeout(ransomDraftSaveTimer);
    ransomDraftSaveTimer = window.setTimeout(() => {
      saveRansomDraft().catch(() => {});
    }, 280);
  }

  async function saveRansomDraft() {
    const draft = state.ransomDraft;
    const active = ransomActiveWriteMatchup(state.room);
    if (!draft || !state.room?.code || !active || draft.matchupId !== active.id) return;
    if (state.room.phase !== 'writing' || !ransomNotesStillOpen(state.room)) return;
    await api('POST', {
      action: 'saveNote',
      code: state.room.code,
      token: state.token,
      matchupId: draft.matchupId,
      note: { pieces: draft.pieces },
    });
  }

  function maybeAutoSubmitRansomNote() {
    if (!isRansom() || state.room?.phase !== 'writing' || state.busy) return;
    const active = ransomActiveWriteMatchup(state.room);
    if (!state.room?.you?.id || !active) return;
    if (ransomSecondsLeft() !== 0) return;
    const writeId = active.id || '';
    if (!writeId || state._ransomAutoSubmitId === writeId) return;
    state._ransomAutoSubmitId = writeId;
    submitRansomNote();
  }

  async function voteRansomNote(choiceId) {
    if (!choiceId || !state.room?.code) return;
    state.busy = true;
    render();
    try {
      const data = await api('POST', {
        action: 'voteNote',
        code: state.room.code,
        token: state.token,
        choiceId,
      });
      applyRoom(data.room);
    } catch (e) {
      setToast(e.message);
    } finally {
      state.busy = false;
      render();
    }
  }

  async function heartRansomNote(authorId) {
    if (!authorId || !state.room?.code) return;
    state.busy = true;
    render();
    try {
      const data = await api('POST', {
        action: 'heartNote',
        code: state.room.code,
        token: state.token,
        authorId,
      });
      applyRoom(data.room);
    } catch (e) {
      setToast(e.message);
    } finally {
      state.busy = false;
      render();
    }
  }

  async function ransomNext() {
    if (state.role !== 'host' || !state.room?.code) return;
    await postAction('ransomNext');
  }

  function ransomWordWidthPct(word) {
    return Math.min(46, 9 + String(word || '').length * 2.7);
  }

  function nextRansomSlot(pieces, word) {
    const width = ransomWordWidthPct(word);
    if (!pieces.length) return { x: 6, y: 8 };
    const last = pieces[pieces.length - 1];
    let x = last.x + ransomWordWidthPct(last.word) + 2.4;
    let y = last.y;
    if (x + width > 94) {
      x = 6;
      y = last.y + 16;
    }
    return { x, y: Math.min(78, y) };
  }

  function addRansomWord(word) {
    const draft = ensureRansomDraft();
    if (!draft || !word || draft.pieces.length >= 15) return;
    const current = state.room?.currentWrite;
    const available = (current?.words || []).filter((item) => item === word).length;
    const used = draft.pieces.filter((piece) => piece.word === word).length;
    if (used >= available) return;
    const index = draft.pieces.length;
    const slot = nextRansomSlot(draft.pieces, word);
    draft.pieces.push({
      id: `p${Date.now()}-${index}`,
      word,
      x: slot.x,
      y: slot.y,
      r: ((index * 7) % 13) - 6,
    });
    state.ransomSelectedId = draft.pieces[draft.pieces.length - 1].id;
    scheduleRansomDraftSave();
    render();
  }

  function ransomRemoveZone() {
    return document.querySelector('[data-ransom-remove="1"]');
  }

  function pointerOverRansomRemove(event) {
    const zone = ransomRemoveZone();
    if (!zone || !event) return false;
    const rect = zone.getBoundingClientRect();
    return event.clientX >= rect.left && event.clientX <= rect.right
      && event.clientY >= rect.top && event.clientY <= rect.bottom;
  }

  function removeRansomPiece(pieceId) {
    const draft = ensureRansomDraft();
    if (!draft || !pieceId) return;
    draft.pieces = draft.pieces.filter((piece) => piece.id !== pieceId);
    state.ransomSelectedId = '';
    scheduleRansomDraftSave();
  }

  function renderHost() {
    if (isRansom()) return renderRansomHost();
    const room = state.room;
    const letters = String(room.code).split('');
    const canStart = room.players.length >= 3;
    return `
      <header class="brand">
        <h1>HERD</h1>
        <p>Host screen</p>
      </header>
      <section class="lobby">
        <div class="lobby-hero">
          <p class="kicker">Room code</p>
          <div class="room-code">${letters.map((ch) => `<span>${ch}</span>`).join('')}</div>
          <button class="btn-share" data-action="share-invite" type="button">Copy to clipboard</button>
          <p class="join-hint">Invite link — they only enter a name. Or give them the code at ${escapeHtml(location.host)}/games/herd.</p>
        </div>
        <div class="herd">
          <h2>${room.players.length} in the herd</h2>
          ${renderCows(room.players)}
        </div>
        <div class="host-boot-panel">
          <h3>Players</h3>
          ${renderHostBootList()}
        </div>
        ${renderCowCustomizer({ inLobby: true })}
        ${renderGameOptionsEditor()}
        ${renderHowToPromoButton()}
        <button class="btn-start" data-action="start" type="button" ${canStart && !state.busy ? '' : 'disabled'}>
          ${canStart ? 'Start Game' : 'Need 3 cows'}
        </button>
        <button class="btn-ghost" data-action="leave" type="button">Close room</button>
      </section>
    `;
  }

  function renderPlayerLobby() {
    if (isRansom()) return renderRansomPlayerLobby();
    const room = state.room;
    const you = room.you?.name || state.name;
    return `
      <header class="brand">
        <h1>HERD</h1>
        <p>You're in</p>
      </header>
      <section class="panel player-wait">
        <h2>Welcome, ${escapeHtml(you)}</h2>
        <p class="lede">${room.botHost ? 'The AI host will start shortly.' : 'Waiting for the host to start.'} First to ${targetScoreValue()} wins. Need at least 3 cows.</p>
        <div class="you-pill">Room ${escapeHtml(room.code)}</div>
        <div class="herd" style="margin-top:16px; box-shadow:none;">
          <h2>The herd</h2>
          ${renderCows(room.players)}
        </div>
        ${renderCowCustomizer({ inLobby: true })}
        ${renderHowToPromoButton()}
        <button class="btn-ghost" data-action="leave" type="button">Leave</button>
      </section>
    `;
  }

  function waitingPlayers() {
    return (state.room?.players || []).filter((p) => !p.answered);
  }

  function renderAnsweredList() {
    return `
      <ul class="answer-status">
        ${(state.room.players || []).map((p) => `
          <li class="${p.answered ? 'done' : 'wait'}">
            <span>${escapeHtml(p.name)}</span>
            <b>${p.answered ? 'In' : 'Thinking'}</b>
          </li>
        `).join('')}
      </ul>
    `;
  }

  function renderAnswering() {
    const room = state.room;
    const me = youPlayer();
    const waiting = waitingPlayers();
    const last = waiting.length === 1 ? waiting[0] : null;
    const iAnswered = hasSubmittedAnswer();
    const canMoo = Boolean(last && me && last.id !== me.id);
    const timerOn = answerTimerSecFromRoom() > 0;
    const left = timerOn ? answerSecondsLeft() : null;
    const timerPct = timerOn && left != null
      ? Math.max(0, Math.min(100, (left / answerTimerSecFromRoom()) * 100))
      : 0;

    return `
      <header class="brand compact">
        <p class="kicker">Round ${room.round} · ${playToKicker()}</p>
        <h1 class="prompt">${escapeHtml(room.prompt)}</h1>
      </header>
      <section class="panel">
        ${timerOn ? `
          <div class="answer-timer ${left != null && left <= 5 ? 'is-urgent' : ''} ${left === 0 ? 'is-done' : ''}" aria-live="polite">
            <div class="answer-timer-track" role="progressbar" aria-valuenow="${left ?? 0}" aria-valuemin="0" aria-valuemax="${answerTimerSecFromRoom()}">
              <div class="answer-timer-fill" style="width:${timerPct.toFixed(1)}%"></div>
            </div>
            <p class="answer-timer-text">${left > 0 ? `${left}s left` : 'Time\'s up'}</p>
          </div>
        ` : ''}
        <form class="join-box" data-form="answer">
          <label for="herd-answer">Your answer</label>
          <input id="herd-answer" class="name-input" type="text" maxlength="40" autocomplete="off" value="${escapeAttr(state.answerDraft)}" />
          <button class="btn-host" type="submit" ${state.busy ? 'disabled' : ''}>${iAnswered ? 'Update' : 'Send it'}</button>
        </form>
        ${iAnswered ? '<p class="lede">Waiting on the rest of the herd. You can still change your answer.</p>' : ''}
        ${state.error ? `<p class="error">${escapeHtml(state.error)}</p>` : ''}
        ${renderAnsweredList()}
        ${canMoo ? `
          <button class="btn-moo" data-action="moo" type="button">Moo at ${escapeHtml(last.name)}</button>
        ` : ''}
        ${last && me && last.id === me.id ? `
          <p class="lede hurry">The herd is waiting on you…</p>
        ` : ''}
        ${state.role === 'host' ? `
          <button class="btn-ghost skip-btn" data-action="skip" type="button">Skip stupid question</button>
        ` : `
          <button
            class="btn-ghost veto-btn"
            data-action="veto"
            type="button"
            ${room.vetoed || state.busy ? 'disabled' : ''}
          >${room.vetoed ? 'Veto sent' : 'Veto question'}</button>
        `}
      </section>
    `;
  }

  function revealElapsed() {
    const started = Date.parse(state.room?.revealStartedAt || '');
    if (!Number.isFinite(started)) return 0;
    return Math.max(0, Date.now() - (state.serverSkew || 0) - started);
  }

  function revealSlideAnswer(reveal, playerId) {
    const fromReveal = reveal?.answers?.[playerId];
    if (fromReveal) return fromReveal;
    const p = (state.room?.players || []).find((row) => row.id === playerId);
    return p?.answer || '';
  }

  function renderRevealSlide(view) {
    const { revealSlide, reveal, players } = view;
    const nameOf = (id) => players.find((p) => p.id === id)?.name || 'Cow';
    if (revealSlide === 'mad-cow') {
      const id = reveal.madCowId;
      const answer = revealSlideAnswer(reveal, id);
      const player = players.find((p) => p.id === id);
      return `
        <div class="reveal-slide reveal-slide--mad">
          ${cowSvg({ seed: 9, madCow: true, look: player?.cowLook })}
          <p class="reveal-slide-kicker">Mad Cow</p>
          <h3 class="reveal-slide-name">${escapeHtml(nameOf(id))}</h3>
          <p class="reveal-slide-answer">${escapeHtml(answer || '—')}</p>
          <p class="reveal-slide-lede">The only answer with no herd.</p>
        </div>
      `;
    }
    if (revealSlide === 'winner') {
      const id = reveal.winnerId || state.room?.winnerId;
      const winner = players.find((p) => p.id === id);
      return `
        <div class="reveal-slide reveal-slide--winner">
          ${cowSvg({ seed: 1, madCow: Boolean(winner?.madCow), look: winner?.cowLook })}
          <p class="reveal-slide-kicker">Winner</p>
          <h3 class="reveal-slide-name">${escapeHtml(nameOf(id))}</h3>
          <p class="reveal-slide-lede">First to ${targetScoreValue()} — stampede over.</p>
        </div>
      `;
    }
    return '';
  }

  function judgingFlowView() {
    const room = state.room;
    const inReveal = room.phase === 'reveal';
    const players = room.players || [];
    const reveal = room.reveal || {};
    const elapsed = inReveal ? revealElapsed() : judgingElapsed();
    const timing = inReveal ? revealTiming(reveal, room) : null;
    const revealSlide = inReveal && timing
      ? currentRevealSlide(elapsed, timing, room.holdReveal)
      : null;
    const showGroups = inReveal && revealSlide === 'groups' && (room.holdReveal || elapsed >= timing.mergeAt);
    const showScored = inReveal && revealSlide === 'groups' && (room.holdReveal || elapsed >= timing.groupsUntil);
    let title = 'Judging answers';
    let status = judgingStatusLabel(elapsed);
    let progress = Math.min(92, 8 + elapsed / 200);
    if (inReveal) {
      const done = timing && elapsed >= timing.revealEnd;
      progress = done ? 100 : Math.min(99, 55 + (elapsed / Math.max(1, timing.revealEnd)) * 44);
      if (revealSlide === 'mad-cow') {
        title = 'Mad Cow';
        status = 'They stood alone';
      } else if (revealSlide === 'winner') {
        title = 'We have a winner';
        status = 'The herd has spoken';
      } else if (showGroups) {
        title = 'Same herd';
        status = showScored
          ? ((reveal.scorers || []).length
            ? 'The most common answer scores +1'
            : 'No unique herd this round. Nobody scores.')
          : 'Grouping answers…';
      } else if (revealSlide === 'verdict') {
        title = 'Judging answers';
        status = 'Verdict is in…';
      }
    }

    let answersMode = 'cards';
    if (inReveal) {
      if (revealSlide === 'groups') answersMode = 'groups';
      else if (revealSlide === 'verdict') answersMode = 'cards';
      else answersMode = 'slide';
    }

    return {
      title,
      status,
      progress,
      hideOrbit: Boolean(showGroups || revealSlide === 'mad-cow' || revealSlide === 'winner'),
      answersMode,
      players,
      reveal,
      revealSlide,
      timing,
      showGroups,
      showScored,
    };
  }

  function renderJudgingCards(players) {
    return players.map((p) => `
      <div
        class="judging-card ${p.answer ? 'is-in' : 'is-wait'}"
        data-player-id="${escapeAttr(p.id)}"
      >
        <b>${escapeHtml(p.name)}</b>
        ${p.answer
          ? `<span class="judging-answer-text">${escapeHtml(p.answer)}</span>`
          : '<span class="judging-skel" aria-hidden="true"></span>'}
      </div>
    `).join('');
  }

  function groupAnswerText(group) {
    const unique = [...new Set((group.answers || []).map((a) => String(a).trim()).filter(Boolean))];
    return unique.join(', ');
  }

  function herdGroupsKey(reveal) {
    return JSON.stringify((reveal?.groups || []).map((group) => [
      group.memberIds || [],
      group.answers || [],
      Boolean(group.scored),
    ]));
  }

  function renderHerdGroups(reveal, players, { scored, awaiting }) {
    const nameOf = (id) => players.find((p) => p.id === id)?.name || 'Cow';
    const groups = reveal.groups || [];
    return `
      <div class="herd-groups ${scored ? 'is-settled' : ''}">
        ${groups.map((group, gi) => {
          const multi = group.memberIds.length > 1;
          const answerText = groupAnswerText(group);
          return `
            <div
              class="herd-group ${multi ? 'is-cluster' : 'is-solo'}${group.scored && scored ? ' scored' : ''}${awaiting ? ' is-awaiting' : ''}"
              data-group="${gi}"
            >
              <div class="herd-group-members">
                ${group.memberIds.map((id) => `
                  <span class="herd-member" data-player-id="${escapeAttr(id)}">${escapeHtml(nameOf(id))}</span>
                `).join('')}
              </div>
              <span class="herd-group-answer">${escapeHtml(answerText)}</span>
              ${group.scored && scored ? '<em class="herd-point">+1</em>' : ''}
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  function syncHerdGroupScored(container, reveal, scored) {
    const groups = reveal.groups || [];
    groups.forEach((group, gi) => {
      const el = container.querySelector(`[data-group="${gi}"]`);
      if (!el) return;
      el.classList.toggle('scored', Boolean(group.scored && scored));
      const point = el.querySelector('.herd-point');
      if (group.scored && scored) {
        if (!point) {
          const em = document.createElement('em');
          em.className = 'herd-point';
          em.textContent = '+1';
          el.appendChild(em);
        }
      } else if (point) {
        point.remove();
      }
    });
  }

  function runHerdMergeAnimation(container, reveal, players, scored) {
    if (container.dataset.mergeRunning === '1') return;
    const groups = reveal.groups || [];
    const oldCards = [...container.querySelectorAll('.judging-card')];
    if (!oldCards.length) {
      container.innerHTML = renderHerdGroups(reveal, players, { scored });
      container.dataset.mode = 'groups';
      container.dataset.herdKey = herdGroupsKey(reveal);
      return;
    }

    const starts = new Map();
    oldCards.forEach((card) => {
      if (card.dataset.playerId) starts.set(card.dataset.playerId, card.getBoundingClientRect());
    });

    const clones = oldCards.map((card) => {
      const rect = starts.get(card.dataset.playerId);
      const fly = card.cloneNode(true);
      fly.classList.add('judging-card-fly');
      fly.style.width = `${rect.width}px`;
      return fly;
    });

    container.dataset.mode = 'groups';
    container.dataset.mergeRunning = '1';
    container.classList.add('is-merge-stage');
    container.innerHTML = renderHerdGroups(reveal, players, { scored: false, awaiting: true });

    const clusters = [...container.querySelectorAll('.herd-group')];
    let maxEnd = 0;

    groups.forEach((group, gi) => {
      const cluster = clusters[gi];
      if (!cluster) return;
      const target = cluster.getBoundingClientRect();
      const tx = target.left + target.width / 2;
      const ty = target.top + Math.min(target.height * 0.42, 48);

      group.memberIds.forEach((pid, idx) => {
        const start = starts.get(pid);
        const cardIdx = oldCards.findIndex((c) => c.dataset.playerId === pid);
        const fly = clones[cardIdx];
        if (!start || !fly) return;

        const delay = gi * 70 + idx * 45;
        const duration = group.memberIds.length > 1 ? 580 : 480;
        maxEnd = Math.max(maxEnd, delay + duration);

        fly.style.position = 'fixed';
        fly.style.left = `${start.left}px`;
        fly.style.top = `${start.top}px`;
        fly.style.margin = '0';
        fly.style.zIndex = '120';
        fly.style.pointerEvents = 'none';
        fly.style.transition = `transform ${duration}ms cubic-bezier(0.22, 1, 0.36, 1) ${delay}ms, opacity ${duration - 120}ms ease ${delay + 80}ms`;
        document.body.appendChild(fly);

        const sx = start.left + start.width / 2;
        const sy = start.top + start.height / 2;
        const dx = tx - sx;
        const dy = ty - sy;
        const scale = group.memberIds.length > 1 ? 0.25 : 0.72;

        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            fly.style.transform = `translate(${dx}px, ${dy}px) scale(${scale})`;
            fly.style.opacity = group.memberIds.length > 1 ? '0' : '0.15';
          });
        });
      });
    });

    if (!maxEnd) maxEnd = 600;

    setTimeout(() => {
      clones.forEach((fly) => fly.remove());
      clusters.forEach((cluster) => {
        cluster.classList.remove('is-awaiting');
        cluster.classList.add('is-landed');
      });
      syncHerdGroupScored(container, reveal, scored);
      container.dataset.mergeRunning = '';
      container.dataset.herdKey = herdGroupsKey(reveal);
      container.classList.remove('is-merge-stage');
      if (scored) container.querySelector('.herd-groups')?.classList.add('is-settled');
      playDing();
    }, maxEnd + 40);
  }

  function renderJudgingActions(view) {
    const room = state.room;
    let html = '';
    if (room.phase === 'judging' && state.role === 'host') {
      html += '<button class="btn-join manual-judge-btn" data-action="manual-judge-open" type="button">Manually judge</button>';
      html += '<button class="btn-ghost skip-btn" data-action="skip" type="button">Skip stupid question</button>';
    }
    if (room.phase === 'reveal' && view.showGroups) {
      if (room.disputed) {
        html += `<p class="lede dispute-note">${escapeHtml(room.disputedBy || 'Someone')} disputed these results. Waiting on the host.</p>`;
      } else {
        html += '<button class="btn-ghost dispute-btn" data-action="dispute" type="button">Dispute results</button>';
      }
      if (state.role === 'host') {
        html += '<button class="btn-join override-btn" data-action="override-open" type="button">Override results</button>';
      }
      if (state.role === 'host' && (room.holdReveal || room.disputed)) {
        html += '<button class="btn-start keep-going-btn" data-action="resume" type="button">Keep going</button>';
      }
    }
    if (room.phase === 'reveal' && state.role === 'host' && !room.winnerId) {
      html += '<button class="btn-ghost next-question-btn" data-action="next-question" type="button">Skip to next question</button>';
    }
    return html;
  }

  function applyRevealSideEffects() {
    if (state.room?.phase !== 'reveal') return;
    const beat = revealKeyframe()?.beat ?? 0;
    const prev = state._revealEffectBeat ?? -1;
    if (beat <= prev) return;
    const reveal = state.room.reveal || {};
    if (beat >= 1 && prev < 1) playDing();
    if (beat >= 2 && prev < 2) playDing();
    if (beat >= 3 && prev < 3) playPoint();
    if (beat >= 4 && reveal.newMadCow && prev < 4) {
      playMoo(true);
      const me = youPlayer();
      if (me?.madCow) {
        state.lastMadCowId = me.id;
        document.body.classList.add('is-mad-cow');
      }
    }
    if (beat >= 5 && (reveal.winnerId || state.room.winnerId) && prev < 5) {
      playDing();
    }
    state._revealEffectBeat = beat;
  }

  function patchJudgingFlowUi(forceContent) {
    if (!isJudgingFlowPhase()) return;
    const panel = app.querySelector('.judging-panel');
    if (!panel) return;
    const view = judgingFlowView();
    const kicker = app.querySelector('.brand.compact .kicker');
    if (kicker) {
      kicker.textContent = state.room.phase === 'reveal'
        ? `Round ${state.room.round} results`
        : `Round ${state.room.round} · ${playToKicker()}`;
    }
    const stage = panel.querySelector('.judging-stage');
    if (stage) {
      const h2 = stage.querySelector('h2');
      const status = stage.querySelector('.judging-status');
      const fill = stage.querySelector('.judging-progress-fill');
      const bar = stage.querySelector('.judging-progress');
      const orbit = stage.querySelector('.judging-orbit');
      if (h2) h2.textContent = view.title;
      if (status) status.textContent = view.status;
      if (fill) fill.style.width = `${view.progress.toFixed(1)}%`;
      if (bar) bar.setAttribute('aria-valuenow', String(Math.round(view.progress)));
      if (orbit) orbit.hidden = view.hideOrbit;
    }
    const answers = panel.querySelector('.judging-answers');
    if (answers && view.answersMode === 'groups') {
      const herdKey = herdGroupsKey(view.reveal);
      if (answers.dataset.mode !== 'groups' && answers.dataset.mergeRunning !== '1') {
        state._mergeRound = state.room.round;
        runHerdMergeAnimation(answers, view.reveal, view.players, view.showScored);
      } else if (answers.dataset.mode === 'groups' && answers.dataset.mergeRunning !== '1') {
        if (answers.dataset.herdKey && answers.dataset.herdKey !== herdKey) {
          answers.innerHTML = renderHerdGroups(view.reveal, view.players, { scored: view.showScored });
        } else {
          syncHerdGroupScored(answers, view.reveal, view.showScored);
        }
        answers.dataset.herdKey = herdKey;
      }
    } else if (answers && view.answersMode === 'slide' && (forceContent || answers.dataset.mode !== 'slide')) {
      answers.dataset.mode = 'slide';
      answers.dataset.mergeRunning = '';
      answers.classList.remove('is-merge-stage');
      answers.innerHTML = renderRevealSlide(view);
    } else if (answers && view.answersMode === 'slide' && answers.dataset.mode === 'slide') {
      answers.innerHTML = renderRevealSlide(view);
    } else if (answers && (forceContent || answers.dataset.mode !== 'cards')) {
      answers.dataset.mode = 'cards';
      answers.dataset.mergeRunning = '';
      answers.classList.remove('is-merge-stage');
      answers.innerHTML = renderJudgingCards(view.players);
    }
    const actions = panel.querySelector('.judging-actions');
    const actionsHtml = renderJudgingActions(view);
    if (actionsHtml) {
      if (!actions) {
        const el = document.createElement('div');
        el.className = 'judging-actions';
        panel.appendChild(el);
      }
      const target = panel.querySelector('.judging-actions');
      if (forceContent || target.innerHTML !== actionsHtml) target.innerHTML = actionsHtml;
    } else if (actions) {
      actions.remove();
    }
    let foot = panel.querySelector('.judging-foot');
    if (foot) foot.remove();
    if (state.room.phase === 'judging') patchJudgingAnswers();
    applyRevealSideEffects();
    syncHerdViews();
  }

  function renderJudgingFlow() {
    const room = state.room;
    const view = judgingFlowView();
    const kicker = room.phase === 'reveal'
      ? `Round ${room.round} results`
      : `Round ${room.round} · ${playToKicker()}`;
    const actionsHtml = renderJudgingActions(view);

    return `
      <header class="brand compact">
        <p class="kicker">${escapeHtml(kicker)}</p>
        <h1 class="prompt">${escapeHtml(room.prompt)}</h1>
      </header>
      <section class="panel judging-panel">
        <div class="judging-stage">
          <div class="judging-orbit" aria-hidden="true" ${view.hideOrbit ? 'hidden' : ''}>
            ${cowSvg(2)}
            ${cowSvg(3)}
            ${cowSvg(4)}
          </div>
          <h2>${escapeHtml(view.title)}</h2>
          <p class="judging-status">${escapeHtml(view.status)}</p>
          <div
            class="judging-progress"
            role="progressbar"
            aria-valuenow="${Math.round(view.progress)}"
            aria-valuemin="0"
            aria-valuemax="100"
            aria-label="${room.phase === 'reveal' ? 'Results' : 'Judging in progress'}"
          >
            <div class="judging-progress-fill" style="width:${view.progress.toFixed(1)}%"></div>
            <span class="judging-progress-shine" aria-hidden="true"></span>
          </div>
        </div>
        <div class="judging-answers" data-mode="${view.answersMode}">
          ${view.answersMode === 'groups'
            ? renderHerdGroups(view.reveal, view.players, { scored: view.showScored })
            : view.answersMode === 'slide'
              ? renderRevealSlide(view)
              : renderJudgingCards(view.players)}
        </div>
        ${actionsHtml ? `<div class="judging-actions">${actionsHtml}</div>` : ''}
      </section>
    `;
  }

  function renderFinished() {
    const room = state.room;
    const winner = (room.players || []).find((p) => p.id === room.winnerId);
    return `
      <header class="brand">
        ${cowSvg({ seed: 1, madCow: Boolean(winner?.madCow), look: winner?.cowLook }).replace('<svg', '<svg class="brand-mark"')}
        <h1>HERD</h1>
        <p>Stampede over</p>
      </header>
      <section class="panel player-wait">
        <h2>${winner ? `${escapeHtml(winner.name)} wins` : 'The herd has a winner'}</h2>
        <div class="scoreboard">
          ${(room.players || []).slice().sort((a, b) => b.score - a.score).map((p) => `
            <div class="score-line ${p.madCow ? 'is-mad' : ''}">
              <span>${escapeHtml(p.name)}${p.madCow ? ' · Mad Cow' : ''}</span>
              <b>${p.score}</b>
            </div>
          `).join('')}
        </div>
        ${state.role === 'host' ? `
          <button class="btn-start" data-action="again" type="button">Play Again?</button>
        ` : `<p class="lede">${room.botHost ? 'The AI host will start another game shortly.' : 'Waiting for the host to play again.'}</p>`}
        <button class="btn-ghost" data-action="leave" type="button">${state.role === 'host' ? 'Close room' : 'Leave'}</button>
      </section>
    `;
  }

  function renderGame() {
    if (isRansom()) return renderRansomGame();
    const phase = state.room?.phase;
    if (phase === 'answering') return renderAnswering();
    if (phase === 'judging' || phase === 'reveal') return renderJudgingFlow();
    if (phase === 'finished') return renderFinished();
    return renderJudgingFlow();
  }

  function latestChatMessageId(room = state.room) {
    const chat = room?.chat || [];
    return chat.length ? Number(chat[chat.length - 1].id) || 0 : 0;
  }

  function chatUnreadCount() {
    if (state.chatOpen) return 0;
    return (state.room?.chat || []).filter((msg) => Number(msg.id) > Number(state.chatSeenId || 0)).length;
  }

  function renderSettingsButton() {
    if (!state.room) return '';
    return `<button class="settings-fab" data-action="settings" type="button" aria-label="Settings"><span class="settings-fab-icon" aria-hidden="true">⚙</span><span class="settings-fab-text">Settings</span></button>`;
  }

  function leaveGameLabel() {
    if (state.streamHost || state.room?.streamHost) return 'Leave stream';
    if (state.role === 'host') return 'Close room';
    return 'Leave game';
  }

  function leaveGameHint() {
    if (state.streamHost || state.room?.streamHost) return 'Stop watching this TV screen. The room stays open.';
    if (state.role === 'host') return 'End this room for everyone.';
    return 'Leave this game. You can reclaim your spot from the invite link.';
  }

  function renderChatButton() {
    if (!state.room) return '';
    if (isRansom() && state.role === 'host' && !state.room.hostIsPlayer) return '';
    const unread = chatUnreadCount();
    return `
      <button class="chat-fab" data-action="chat" type="button" aria-label="Chat">
        <span class="chat-fab-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M5 18.5V7.8c0-1.5 1.2-2.8 2.7-2.8h8.6c1.5 0 2.7 1.2 2.7 2.8v5.6c0 1.5-1.2 2.8-2.7 2.8H9.4L5 18.5Z" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/>
            <path d="M8.5 10h7M8.5 13.2h4.2" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
          </svg>
        </span>
        ${unread ? `<span class="chat-unread">${unread > 9 ? '9+' : unread}</span>` : ''}
      </button>
    `;
  }

  function renderChatLog() {
    const chat = state.room?.chat || [];
    const me = youId();
    if (!chat.length) return `<p class="lede chat-empty">No messages yet. Say hi to the herd.</p>`;
    return chat.map((msg) => `
      <div class="chat-line${msg.playerId === me ? ' is-you' : ''}">
        <b>${escapeHtml(msg.name)}</b>
        <span>${escapeHtml(msg.body)}</span>
      </div>
    `).join('');
  }

  function renderChat() {
    if (!state.chatOpen) return '';
    return `
      <div class="chat-backdrop">
        <div class="chat-sheet" data-chat-sheet="1">
          <h2>${isRansom() ? 'Room chat' : 'Pasture chat'}</h2>
          <div class="chat-log">${renderChatLog()}</div>
          <form class="chat-form" data-form="chat">
            <input id="herd-chat" class="chat-input" type="text" maxlength="140" autocomplete="off" enterkeyhint="send" placeholder="${isRansom() ? 'Message the room' : 'Message the herd'}" value="${escapeAttr(state.chatDraft)}" />
            <button class="btn-host" type="submit" ${state.chatBusy ? 'disabled' : ''}>Send</button>
          </form>
          <button class="btn-ghost" data-action="chat-close" type="button">Close</button>
        </div>
      </div>
    `;
  }

  async function sendChat() {
    const message = String(state.chatDraft || '').trim();
    if (!message || !state.room?.code || state.chatBusy) return;
    state.chatBusy = true;
    render();
    try {
      const data = await api('POST', {
        action: 'chat',
        code: state.room.code,
        token: state.token,
        message,
        afterMoo: state.lastMooId,
      });
      state.chatDraft = '';
      applyRoom(data.room);
      state.chatOpen = false;
    } catch (e) {
      setToast(e.message);
    } finally {
      state.chatBusy = false;
      render();
      if (state.chatOpen) focusChatInput();
      scrollChatLog();
    }
  }

  function scrollChatLog() {
    const log = overlayRoot?.querySelector('.chat-log');
    if (log) log.scrollTop = log.scrollHeight;
  }

  function shouldAutoFocusChatInput() {
    return !window.matchMedia('(hover: none) and (pointer: coarse)').matches;
  }

  function focusChatInput() {
    if (!shouldAutoFocusChatInput()) return;
    document.getElementById('herd-chat')?.focus();
  }

  function patchChatUi() {
    const log = overlayRoot?.querySelector('.chat-log');
    if (!log) return;
    const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 48;
    log.innerHTML = renderChatLog();
    if (nearBottom) log.scrollTop = log.scrollHeight;
    const fab = overlayRoot.querySelector('.chat-fab');
    if (fab) fab.outerHTML = renderChatButton();
  }

  function vetoHostLabel() {
    const n = Number(state.room?.vetoCount) || 0;
    if (n === 1) return '1 player has opted to veto';
    return `${n} players have opted to veto`;
  }

  function renderVetoHostPrompt() {
    if (state.role !== 'host' || state.room?.phase !== 'answering') return '';
    if (!Number(state.room?.vetoCount)) return '';
    return `
      <div class="veto-host-backdrop" role="dialog" aria-labelledby="veto-host-title">
        <div class="veto-host-sheet">
          <h2 id="veto-host-title" class="veto-host-count">${escapeHtml(vetoHostLabel())}</h2>
          <p class="lede">Keep this question or skip to a new one?</p>
          <button class="btn-host" data-action="veto-keep" type="button">Keep</button>
          <button class="btn-ghost skip-btn" data-action="veto-skip" type="button">Skip</button>
        </div>
      </div>
    `;
  }

  let lastVetoOverlayKey = '';

  function mountVetoHostPrompt() {
    if (!overlayRoot || !state.room) return;
    const show = state.role === 'host'
      && state.room.phase === 'answering'
      && Number(state.room.vetoCount) > 0;
    const key = `${state.room.phase}:${state.room.vetoCount ?? 0}`;
    const existing = overlayRoot.querySelector('.veto-host-backdrop');
    if (!show) {
      existing?.remove();
      lastVetoOverlayKey = '';
      return;
    }
    if (existing) {
      if (key !== lastVetoOverlayKey) {
        lastVetoOverlayKey = key;
        const countEl = existing.querySelector('.veto-host-count');
        if (countEl) countEl.textContent = vetoHostLabel();
      }
      return;
    }
    lastVetoOverlayKey = key;
    overlayRoot.insertAdjacentHTML('beforeend', renderVetoHostPrompt());
  }

  function renderHistoryList() {
    const history = (state.room?.history || []).filter((round) => !round.skipped || round.prompt);
    const players = state.room?.players || [];
    const nameOf = (id) => players.find((p) => p.id === id)?.name || 'Cow';
    if (!history.length) return `<p class="lede">No previous questions yet.</p>`;
    return history.map((round) => `
      <article class="history-card">
        <p class="kicker">Round ${round.round}${round.skipped ? ' · skipped' : ''}</p>
        <h3>${escapeHtml(round.prompt || '')}</h3>
        ${round.skipped ? `<p class="lede">This question was skipped.</p>` : `
          <div class="reveal-answers">
            ${players.map((p) => `
              <div class="reveal-row">
                <b>${escapeHtml(p.name)}</b>
                <span>${escapeHtml(round.answers?.[p.id] || '')}</span>
              </div>
            `).join('')}
          </div>
          <div class="group-list">
            ${(round.groups || []).map((group) => `
              <div class="group-card ${group.scored ? 'scored' : ''}">
                <strong>${(group.memberIds || []).map((id) => escapeHtml(nameOf(id))).join(', ')}</strong>
                <span>${escapeHtml(groupAnswerText(group))}</span>
                ${group.scored ? '<em>+1</em>' : ''}
              </div>
            `).join('')}
          </div>
          ${state.role === 'host' ? `
            <button class="btn-ghost" data-action="edit-round" data-round="${round.round}" type="button">Edit this scoring</button>
          ` : ''}
        `}
      </article>
    `).join('');
  }

  function renderOverrideEditor() {
    const players = state.room?.players || [];
    const answers = state.historyRound
      ? ((state.room?.history || []).find((round) => round.round === state.historyRound)?.answers || {})
      : (state.room?.reveal?.answers || {});
    return `
      <div class="settings-sheet">
        <h2>${state.manualJudge ? 'Manually judge' : state.historyRound ? `Edit round ${state.historyRound}` : 'Override results'}</h2>
        <p class="lede">Put matching answers in the same group number.</p>
        <div class="override-list">
          ${players.map((p) => `
            <label class="override-row">
              <span><b>${escapeHtml(p.name)}</b> ${escapeHtml(answers[p.id] || p.answer || '')}</span>
              <input class="group-input" data-override-id="${escapeAttr(p.id)}" type="number" min="1" max="8" value="${escapeAttr(state.overrideGroups[p.id] || '1')}" />
            </label>
          `).join('')}
        </div>
        <button class="btn-start" data-action="override-save" type="button">Save groups</button>
        ${state.role === 'host' && (state.room?.holdReveal || state.room?.disputed) && !state.historyRound ? `
          <button class="btn-join" data-action="resume" type="button">Keep going</button>
        ` : ''}
        <button class="btn-ghost" data-action="override-close" type="button">Close</button>
      </div>
    `;
  }

  function renderSettings() {
    if (!state.settingsOpen) return '';
    const host = state.role === 'host';
    return `
      <div class="settings-backdrop" data-action="settings-close">
        <div class="settings-sheet" data-settings-sheet="1">
          <h2>Settings</h2>
          <div class="settings-utility">
            <button class="btn-join settings-refresh-btn" data-action="refresh-room" type="button" ${state.busy ? 'disabled' : ''}>Refresh game</button>
            <p class="lede">Sync the latest room state if your screen looks stuck.</p>
            ${state.room?.testMode ? `
              <button class="btn-host settings-exit-test-btn" data-action="exit-test" type="button" ${state.busy ? 'disabled' : ''}>Exit test mode</button>
              <p class="lede">Close this bot room and return to the normal game picker.</p>
            ` : ''}
            <button class="btn-ghost settings-leave-btn" data-action="leave" type="button" ${state.busy ? 'disabled' : ''}>${leaveGameLabel()}</button>
            <p class="lede">${leaveGameHint()}</p>
          </div>
          <div class="settings-tabs">
            ${host && isHerd() && state.room?.phase === 'lobby' ? `<button class="btn-ghost ${state.settingsTab === 'game' ? 'is-on' : ''}" data-action="settings-game" type="button">Game</button>` : ''}
            ${host ? `<button class="btn-ghost ${state.settingsTab === 'players' ? 'is-on' : ''}" data-action="settings-players" type="button">Players${
              (state.room?.lateJoinRequests?.length)
                ? ` (${state.room.lateJoinRequests.length})`
                : ''
            }</button>` : ''}
            <button class="btn-ghost ${state.settingsTab === 'howto' ? 'is-on' : ''}" data-action="settings-howto" type="button">How to play</button>
            ${isHerd() ? `<button class="btn-ghost ${state.settingsTab === 'history' ? 'is-on' : ''}" data-action="settings-history" type="button">Previous questions</button>` : ''}
            ${host && state.room?.phase !== 'lobby' ? `<button class="btn-ghost ${state.settingsTab === 'scores' ? 'is-on' : ''}" data-action="settings-scores" type="button">Scores</button>` : ''}
          </div>
          ${state.settingsTab === 'howto' ? `<div class="howto-settings">${renderHowToPlayBody()}</div>` : state.settingsTab === 'players' && host ? renderHostPlayersSettings() : state.settingsTab === 'game' && host ? renderGameOptionsEditor({ showLockedNote: true }) : state.settingsTab === 'scores' && host ? `
            <div class="override-list">
              ${(state.room?.players || []).map((p) => `
                <label class="override-row">
                  <span>${escapeHtml(p.name)}</span>
                  <input class="score-input" data-score-id="${escapeAttr(p.id)}" type="number" min="0" max="${isRansom() ? '9999' : '99'}" value="${escapeAttr(state.scoreDraft[p.id] ?? p.score ?? 0)}" />
                </label>
              `).join('')}
            </div>
            ${isHerd() ? `
            <label class="override-row">
              <span>Mad Cow</span>
              <select class="mad-select" data-mad-cow="1">
                <option value="">Nobody</option>
                ${(state.room?.players || []).map((p) => `
                  <option value="${escapeAttr(p.id)}" ${state.madCowDraft === p.id ? 'selected' : ''}>${escapeHtml(p.name)}</option>
                `).join('')}
              </select>
            </label>
            ` : ''}
            <button class="btn-start" data-action="save-scores" type="button">Save scores</button>
            ${state.room?.phase !== 'lobby' ? `
              <button class="btn-host" data-action="cancel-game" type="button">Cancel game</button>
            ` : ''}
          ` : isHerd() ? renderHistoryList() : `<div class="howto-settings">${renderHowToPlayBody()}</div>`}
          <button class="btn-ghost" data-action="settings-close" type="button">Close</button>
        </div>
      </div>
    `;
  }

  function renderOverlay() {
    return `${renderChatButton()}${renderSettingsButton()}${state.overrideOpen ? `<div class="settings-backdrop">${renderOverrideEditor()}</div>` : ''}${renderSettings()}${renderChat()}`;
  }

  function overlayRenderKey() {
    return JSON.stringify({
      hasRoom: Boolean(state.room),
      role: state.role,
      settingsOpen: state.settingsOpen,
      settingsTab: state.settingsTab,
      overrideOpen: state.overrideOpen,
      historyRound: state.historyRound,
      holdReveal: Boolean(state.room?.holdReveal),
      disputed: Boolean(state.room?.disputed),
      phase: state.room?.phase || null,
      targetScore: state.room?.targetScore ?? null,
      vetoCount: state.room?.vetoCount ?? 0,
      chatOpen: state.chatOpen,
      chatBusy: state.chatBusy,
      chat: state.room?.chat || [],
      chatUnread: chatUnreadCount(),
      history: state.room?.history || [],
      players: (state.room?.players || []).map((p) => [p.id, p.name, p.score, p.madCow, p.answer || '']),
      revealAnswers: state.room?.reveal?.answers || null,
    });
  }

  function overlayIsEditing() {
    const active = document.activeElement;
    return Boolean(active && (
      active.classList?.contains('score-input')
      || active.classList?.contains('group-input')
      || active.classList?.contains('mad-select')
      || active.id === 'herd-chat'
    ));
  }

  function mountChatOverlay() {
    if (!overlayRoot || !state.room) return;
    const chatBtn = renderChatButton();
    if (!chatBtn) {
      overlayRoot.querySelectorAll('.chat-fab, .chat-backdrop').forEach((el) => el.remove());
    } else if (!overlayRoot.querySelector('.chat-fab')) {
      overlayRoot.insertAdjacentHTML('beforeend', chatBtn);
    } else {
      const fab = overlayRoot.querySelector('.chat-fab');
      if (fab) fab.outerHTML = chatBtn;
    }
    const existing = overlayRoot.querySelector('.chat-backdrop');
    if (!state.chatOpen || state.settingsOpen || state.overrideOpen) {
      existing?.remove();
      return;
    }
    if (existing) {
      if (document.activeElement?.id === 'herd-chat') {
        patchChatUi();
        return;
      }
      existing.remove();
    }
    overlayRoot.insertAdjacentHTML('beforeend', renderChat());
    scrollChatLog();
  }

  function mountOverlay() {
    if (!overlayRoot) return;
    app.querySelectorAll('.settings-fab, .settings-backdrop, .chat-fab, .chat-backdrop').forEach((el) => el.remove());
    if (!state.room) {
      overlayRoot.querySelectorAll('.settings-fab, .settings-backdrop, .veto-host-backdrop, .chat-fab, .chat-backdrop').forEach((el) => el.remove());
      lastOverlayKey = '';
      mountHowToModal();
      return;
    }
    if (!overlayRoot.querySelector('.settings-fab')) {
      overlayRoot.insertAdjacentHTML('beforeend', renderSettingsButton());
    }
    const wantSheet = state.settingsOpen || state.overrideOpen;
    const hasSheet = Boolean(overlayRoot.querySelector('.settings-backdrop'));
    const key = overlayRenderKey();
    if (wantSheet && hasSheet && (overlayIsEditing() || key === lastOverlayKey)) {
      mountChatOverlay();
      mountVetoHostPrompt();
      return;
    }
    if (!wantSheet && !hasSheet && key === lastOverlayKey) {
      mountChatOverlay();
      mountVetoHostPrompt();
      return;
    }
    lastOverlayKey = key;
    overlayRoot.querySelectorAll('.settings-backdrop').forEach((el) => el.remove());
    if (state.overrideOpen) {
      overlayRoot.insertAdjacentHTML('beforeend', `<div class="settings-backdrop">${renderOverrideEditor()}</div>`);
    } else if (state.settingsOpen) {
      overlayRoot.insertAdjacentHTML('beforeend', renderSettings());
    }
    mountChatOverlay();
    mountVetoHostPrompt();
    mountHowToModal();
  }

  function renderKey() {
    return JSON.stringify({
      screen: state.screen,
      gameId: state.gameId,
      hostOpen: state.hostOpen,
      joinOpen: state.joinOpen,
      playFromDevice: state.playFromDevice,
      playFromDeviceOpen: state.playFromDeviceOpen,
      deviceTipOpen: state.deviceTipOpen,
      testOpen: state.testOpen,
      testAccess: state.testAccess,
      testAsHost: state.testAsHost,
      testAsTv: state.testAsTv,
      testBotCount: state.testBotCount,
      inviteJoin: state.inviteJoin,
      reclaimOpen: state.reclaimOpen,
      code: state.inviteJoin || state.reclaimOpen ? state.code : '',
      error: state.error,
      busy: state.busy,
      toast: state.toast,
      howToOpen: state.howToOpen,
      room: roomForRenderKey(),
      role: state.role,
      answerDraft: state.room?.phase === 'answering' ? state.answerDraft : '',
      revealStep: revealKeyframe(),
      settingsOpen: state.settingsOpen,
      settingsTab: state.settingsTab,
      chatOpen: state.chatOpen,
      chatBusy: state.chatBusy,
      chatDraft: state.chatOpen ? state.chatDraft : '',
      chatUnread: chatUnreadCount(),
      overrideOpen: state.overrideOpen,
      overrideGroups: state.overrideOpen ? state.overrideGroups : null,
      historyRound: state.historyRound,
      scoreDraft: state.settingsOpen ? state.scoreDraft : null,
      madCowDraft: state.settingsOpen ? state.madCowDraft : null,
      cowLook: cowLookKey(state.cowLook),
      ransomLook: isRansom() ? ransomLookKey(state.ransomLook) : '',
      ransomFilter: isRansom() ? state.ransomFilter : '',
      ransomSelectedId: isRansom() ? state.ransomSelectedId : '',
      ransomDraftCount: isRansom() ? (state.ransomDraft?.pieces || []).length : 0,
      ransomHostPage: isRansom() ? state.ransomHostPage : '',
      ransomRevealTick: isRansom() && state.room?.phase === 'reveal' ? state.ransomRevealTick : 0,
      ransomTvPulse: isRansom() ? state.ransomTvPulse : '',
      streamHost: Boolean(state.streamHost),
    });
  }

  function patchRansomTimer() {
    const el = app.querySelector('.ransom-timer');
    const left = ransomSecondsLeft();
    if (el && left != null) el.textContent = `${left}s`;
    maybeAutoSubmitRansomNote();
  }

  function answeringPromptIsStale() {
    if (state.screen !== 'game' || state.room?.phase !== 'answering') return false;
    const promptEl = app.querySelector('h1.prompt');
    return !promptEl || promptEl.textContent !== String(state.room.prompt || '');
  }

  function render() {
    syncTheme();
    syncRansomPlayLayout();
    syncRansomTheme();
    const active = document.activeElement;
    const typing = active && active.id === 'herd-answer';
    const typingChat = active && active.id === 'herd-chat';
    const editingSheet = active && (
      active.classList?.contains('score-input')
      || active.classList?.contains('group-input')
      || active.classList?.contains('mad-select')
    );
    const key = renderKey();
    const promptChanged = answeringPromptIsStale();
    if (state._ransomDrag) {
      lastRenderKey = key;
      return;
    }
    if (!promptChanged && editingSheet && (state.settingsOpen || state.overrideOpen)) {
      lastRenderKey = key;
      mountToast();
      mountCowDock();
      flushChatBubbles();
      return;
    }
    if (!promptChanged && typingChat && state.chatOpen) {
      patchChatUi();
      lastRenderKey = key;
      mountToast();
      mountCowDock();
      flushChatBubbles();
      return;
    }
    if (!promptChanged && typing && state.room?.phase === 'answering') {
      patchAnsweringStatus();
      mountVetoHostPrompt();
      lastRenderKey = key;
      mountToast();
      mountCowDock();
      flushChatBubbles();
      return;
    }
    if (isJudgingFlowPhase()) {
      const panel = app.querySelector('.judging-panel');
      if (!panel) {
        lastRenderKey = key;
        if (state.screen === 'game') app.innerHTML = renderGame();
        else if (state.screen === 'host') app.innerHTML = renderHost();
        else if (state.screen === 'player') app.innerHTML = renderPlayerLobby();
        else if (state.screen === 'menu') app.innerHTML = renderMenu();
        else app.innerHTML = renderPicker();
      } else if (key !== lastRenderKey) {
        lastRenderKey = key;
        patchJudgingFlowUi(true);
      } else {
        patchJudgingFlowUi(false);
      }
      mountOverlay();
      mountToast();
      mountCowDock();
      flushChatBubbles();
      return;
    }

    if (isHerd() && onlyHerdPlayersChanged(lastRenderKey, key)) {
      syncHerdViews();
      if (state.room?.phase === 'answering') patchAnsweringStatus();
      lastRenderKey = key;
      mountOverlay();
      mountToast();
      mountCowDock();
      flushChatBubbles();
      return;
    }

    if (key === lastRenderKey) {
      if (state.room?.phase === 'answering') patchAnsweringStatus();
      if (isRansom()) patchRansomTimer();
      mountToast();
      mountCowDock();
      flushChatBubbles();
      return;
    }
    lastRenderKey = key;
    state._herdKey = '';
    syncTheme();

    if (state.screen === 'game') app.innerHTML = renderGame();
    else if (state.screen === 'host') app.innerHTML = renderHost();
    else if (state.screen === 'player') app.innerHTML = renderPlayerLobby();
    else if (state.screen === 'menu') app.innerHTML = renderMenu();
    else app.innerHTML = renderPicker();

    mountOverlay();
    mountToast();

    if (state.screen === 'menu' && state.inviteJoin) {
      document.getElementById('player-name')?.focus();
    }
    if (state.screen === 'menu' && state.playFromDeviceOpen) {
      document.getElementById('host-name')?.focus();
    }
    if (typing && state.room?.phase === 'answering') {
      document.getElementById('herd-answer')?.focus();
    }

    if (isHerd()) syncHerdViews();
    mountCowDock();
    mountRansomPlayScroll();
    flushChatBubbles();
    if (state.room?.phase === 'answering' && answerTimerSecFromRoom()) startAnswerTimer();
    else stopAnswerTimer();
  }

  function bind() {
    document.addEventListener('click', (event) => {
      if (event.target.closest('[data-howto-sheet]') && !event.target.closest('[data-action="howto-close"]')) {
        return;
      }
      if (!event.target.closest('#app, #game-overlay')) return;
      unlockAudio();
      const gameBtn = event.target.closest('[data-game]');
      if (gameBtn) {
        const gameId = gameBtn.getAttribute('data-game');
        state.gameId = gameId;
        state.screen = 'menu';
        state.hostOpen = false;
        state.joinOpen = false;
        state.playFromDevice = false;
        state.playFromDeviceOpen = false;
        state.deviceTipOpen = false;
        state.error = '';
        setUrl(gameUrl(gameId));
        render();
        return;
      }
      if (event.target.classList?.contains('settings-backdrop') && !state.overrideOpen) {
        state.settingsOpen = false;
        render();
        return;
      }
      if (event.target.classList?.contains('chat-backdrop')) {
        state.chatOpen = false;
        render();
        return;
      }
      if (event.target.classList?.contains('howto-backdrop')) {
        state.howToOpen = false;
        render();
        return;
      }
      const pieceBtn = event.target.closest('[data-piece-id]');
      if (pieceBtn && pieceBtn.closest('[data-ransom-note="1"]')) {
        if (state._ransomDragMoved) {
          state._ransomDragMoved = false;
          return;
        }
        state.ransomSelectedId = pieceBtn.getAttribute('data-piece-id') || '';
        render();
        return;
      }
      const actionBtn = event.target.closest('[data-action]');
      if (!actionBtn) return;
      const action = actionBtn.getAttribute('data-action');
      if (action === 'cow-cycle') {
        const axis = actionBtn.getAttribute('data-axis');
        const dir = Number(actionBtn.getAttribute('data-dir')) || 1;
        if (axis) cycleCowLook(axis, dir);
        return;
      }
      if (action === 'ransom-cycle') {
        const axis = actionBtn.getAttribute('data-axis');
        const dir = Number(actionBtn.getAttribute('data-dir')) || 1;
        if (axis) cycleRansomLook(axis, dir);
        return;
      }
      if (action === 'toggle-host') {
        state.joinOpen = false;
        state.testOpen = false;
        state.playFromDevice = false;
        state.playFromDeviceOpen = false;
        state.deviceTipOpen = false;
        state.error = '';
        state.hostOpen = !state.hostOpen;
        render();
        if (!isRansom()) document.getElementById('host-name')?.focus();
      }
      if (action === 'host-tv') {
        state.joinOpen = false;
        state.playFromDevice = false;
        state.playFromDeviceOpen = false;
        state.hostOpen = false;
        state.error = '';
        hostGame();
        return;
      }
      if (action === 'toggle-play-device') {
        state.joinOpen = false;
        state.testOpen = false;
        state.hostOpen = true;
        state.error = '';
        state.playFromDevice = true;
        state.playFromDeviceOpen = !state.playFromDeviceOpen;
        if (!state.playFromDeviceOpen) state.playFromDevice = false;
        render();
        if (state.playFromDeviceOpen) document.getElementById('host-name')?.focus();
        return;
      }
      if (action === 'toggle-device-tip') {
        state.deviceTipOpen = !state.deviceTipOpen;
        render();
        return;
      }
      if (action === 'toggle-test') {
        if (!isRansom() && !state.testAccess) return;
        state.hostOpen = false;
        state.joinOpen = false;
        state.playFromDevice = false;
        state.playFromDeviceOpen = false;
        state.deviceTipOpen = false;
        state.error = '';
        state.testOpen = !state.testOpen;
        render();
        document.getElementById('test-name')?.focus();
      }
      if (action === 'test-as-tv') {
        state.testAsTv = true;
        state.testAsHost = false;
        if (Number(state.testBotCount) < 3) state.testBotCount = 3;
        render();
      }
      if (action === 'test-as-host') {
        state.testAsTv = false;
        state.testAsHost = true;
        render();
      }
      if (action === 'test-as-player') {
        state.testAsTv = false;
        state.testAsHost = false;
        render();
      }
      if (action === 'toggle-join') {
        state.hostOpen = false;
        state.testOpen = false;
        state.playFromDevice = false;
        state.playFromDeviceOpen = false;
        state.joinOpen = !state.joinOpen;
        if (state.joinOpen) state.inviteJoin = false;
        state.error = '';
        render();
        if (state.inviteJoin) document.getElementById('player-name')?.focus();
        else document.getElementById('room-code')?.focus();
      }
      if (action === 'late-join-open') {
        state.lateJoinOpen = true;
        state.reclaimOpen = false;
        state.error = '';
        render();
      }
      if (action === 'late-join-back') {
        state.lateJoinOpen = false;
        state.reclaimOpen = true;
        render();
      }
      if (action === 'late-join-cancel') {
        const requestId = state.lateJoinRequestId;
        stopLateJoinPoll();
        localStorage.removeItem(lateJoinStorageKey(state.code));
        state.lateJoinPending = false;
        state.lateJoinRequestId = '';
        state.lateJoinOpen = false;
        state.reclaimOpen = true;
        state.error = '';
        render();
        if (requestId) {
          api('POST', { action: 'cancelLateJoin', code: state.code, requestId }).catch(() => {});
        }
      }
      if (action === 'approve-late-join') {
        const requestId = actionBtn.getAttribute('data-request-id');
        if (requestId) approveLateJoin(requestId);
      }
      if (action === 'deny-late-join') {
        const requestId = actionBtn.getAttribute('data-request-id');
        if (requestId) denyLateJoin(requestId);
      }
      if (action === 'change-room-code') {
        state.inviteJoin = false;
        state.reclaimOpen = false;
        state.reclaimPlayers = [];
        state.lateJoinOpen = false;
        state.lateJoinPending = false;
        state.lateJoinRequestId = '';
        stopLateJoinPoll();
        localStorage.removeItem(lateJoinStorageKey(state.code));
        state.joinOpen = true;
        state.error = '';
        setUrl(gameUrl(state.gameId), true);
        render();
        document.getElementById('room-code')?.focus();
      }
      if (action === 'claim-player') {
        const playerId = actionBtn.getAttribute('data-player-id');
        if (playerId) claimPlayer(playerId);
      }
      if (action === 'boot-player') {
        const playerId = actionBtn.getAttribute('data-player-id');
        if (playerId) bootPlayer(playerId);
      }
      if (action === 'back') {
        state.screen = 'picker';
        state.gameId = null;
        state.hostOpen = false;
        state.joinOpen = false;
        state.playFromDevice = false;
        state.playFromDeviceOpen = false;
        state.deviceTipOpen = false;
        state.inviteJoin = false;
        state.code = '';
        state.error = '';
        setUrl('/games');
        render();
      }
      if (action === 'share-invite') shareInvite();
      if (action === 'start') startGame();
      if (action === 'ransom-add') addRansomWord(actionBtn.getAttribute('data-word'));
      if (action === 'ransom-submit') submitRansomNote();
      if (action === 'ransom-edit') {
        const matchupId = actionBtn.getAttribute('data-matchup-id');
        if (matchupId) {
          state.ransomEditMatchupId = matchupId;
          state.ransomDraft = null;
          render();
        }
      }
      if (action === 'ransom-edit-cancel') {
        state.ransomEditMatchupId = '';
        state.ransomDraft = null;
        render();
      }
      if (action === 'ransom-vote') voteRansomNote(actionBtn.getAttribute('data-choice'));
      if (action === 'ransom-heart') heartRansomNote(actionBtn.getAttribute('data-author-id'));
      if (action === 'ransom-next') ransomNext();
      if (action === 'stream-tv-host') streamTvHost();
      if (action === 'moo') mooAt();
      if (action === 'again') playAgain();
      if (action === 'leave') leaveRoom();
      if (action === 'skip') skipQuestion();
      if (action === 'veto') vetoQuestion();
      if (action === 'veto-keep') resolveVeto('keep');
      if (action === 'veto-skip') resolveVeto('skip');
      if (action === 'dispute') disputeResults();
      if (action === 'chat') {
        state.chatOpen = true;
        state.settingsOpen = false;
        state.overrideOpen = false;
        state.manualJudge = false;
        state.chatSeenId = latestChatMessageId();
        render();
        focusChatInput();
        scrollChatLog();
      }
      if (action === 'chat-close') {
        state.chatOpen = false;
        render();
      }
      if (action === 'settings') {
        state.chatOpen = false;
        openSettings();
      }
      if (action === 'settings-close') {
        state.settingsOpen = false;
        render();
      }
      if (action === 'howto-open') {
        state.howToOpen = true;
        render();
      }
      if (action === 'howto-close') {
        state.howToOpen = false;
        render();
      }
      if (action === 'settings-history') {
        state.settingsTab = 'history';
        render();
      }
      if (action === 'settings-howto') {
        state.settingsTab = 'howto';
        render();
      }
      if (action === 'settings-players') {
        state.settingsTab = 'players';
        render();
      }
      if (action === 'settings-game') {
        state.settingsTab = 'game';
        render();
      }
      if (action === 'settings-scores') {
        state.settingsTab = 'scores';
        render();
      }
      if (action === 'manual-judge-open') {
        openManualJudge();
        render();
      }
      if (action === 'override-open') openOverrideFromReveal();
      if (action === 'override-open') render();
      if (action === 'override-close') {
        state.overrideOpen = false;
        state.manualJudge = false;
        state.historyRound = null;
        render();
      }
      if (action === 'override-save') saveOverride();
      if (action === 'next-question') nextQuestion();
      if (action === 'refresh-room') manualRefresh();
      if (action === 'exit-test') exitTestMode();
      if (action === 'resume') resumeReveal();
      if (action === 'cancel-game') cancelGame();
      if (action === 'save-scores') saveScores();
      if (action === 'edit-round') {
        const roundN = Number(actionBtn.getAttribute('data-round'));
        const round = (state.room?.history || []).find((item) => item.round === roundN);
        const map = {};
        (round?.groups || []).forEach((group, index) => {
          (group.memberIds || []).forEach((id) => {
            map[id] = String(index + 1);
          });
        });
        state.historyRound = roundN;
        state.overrideGroups = map;
        state.overrideOpen = true;
        state.settingsOpen = false;
        render();
      }
    });

    app.addEventListener('submit', (event) => {
      const hostForm = event.target.closest('[data-form="host"]');
      if (hostForm) {
        event.preventDefault();
        state.name = document.getElementById('host-name')?.value || state.name;
        hostGame();
        return;
      }
      const playDeviceForm = event.target.closest('[data-form="play-device"]');
      if (playDeviceForm) {
        event.preventDefault();
        state.playFromDevice = true;
        state.name = document.getElementById('host-name')?.value || state.name;
        hostGame();
        return;
      }
      const testForm = event.target.closest('[data-form="test"]');
      if (testForm) {
        event.preventDefault();
        state.name = document.getElementById('test-name')?.value || state.name;
        state.testBotCount = Number(document.getElementById('test-bots')?.value) || state.testBotCount;
        startTestGame();
        return;
      }
      const joinForm = event.target.closest('[data-form="join"]');
      if (joinForm) {
        event.preventDefault();
        state.code = (document.getElementById('room-code')?.value || state.code || '').toUpperCase();
        state.name = document.getElementById('player-name')?.value || '';
        joinGame();
        return;
      }
      const answerForm = event.target.closest('[data-form="answer"]');
      if (!answerForm) return;
      event.preventDefault();
      state.answerDraft = document.getElementById('herd-answer')?.value || '';
      submitAnswer();
    });

    app.addEventListener('input', (event) => {
      if (event.target?.id === 'room-code') {
        event.target.value = event.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
        state.code = event.target.value;
      }
      if (event.target && (event.target.id === 'player-name' || event.target.id === 'host-name')) {
        state.name = event.target.value;
      }
      if (event.target?.id === 'herd-answer') {
        state.answerDraft = event.target.value;
      }
      if (event.target?.id === 'ransom-filter') {
        state.ransomFilter = event.target.value;
        render();
        const filter = document.getElementById('ransom-filter');
        if (filter) {
          filter.focus();
          filter.setSelectionRange(filter.value.length, filter.value.length);
        }
      }
      if (event.target?.dataset?.overrideId) {
        state.overrideGroups[event.target.dataset.overrideId] = event.target.value;
      }
      if (event.target?.dataset?.scoreId) {
        state.scoreDraft[event.target.dataset.scoreId] = event.target.value;
      }
      if (event.target?.dataset?.madCow) {
        state.madCowDraft = event.target.value;
      }
      if (event.target?.classList?.contains('target-score-select')) {
        saveGameOptions();
      }
      if (event.target?.classList?.contains('answer-timer-toggle')) {
        const row = event.target.closest('.game-options')?.querySelector('.answer-timer-sec');
        if (row) row.disabled = !event.target.checked || state.room?.phase !== 'lobby';
        saveGameOptions();
      }
      if (event.target?.classList?.contains('answer-timer-sec')) {
        saveGameOptions();
      }
      if (event.target?.classList?.contains('ransom-write-sec')) {
        saveRansomWriteSec();
      }
    });

    overlayRoot?.addEventListener('submit', (event) => {
      const chatForm = event.target.closest('[data-form="chat"]');
      if (!chatForm) return;
      event.preventDefault();
      state.chatDraft = document.getElementById('herd-chat')?.value || '';
      sendChat();
    });

    app.addEventListener('change', (event) => {
      if (event.target?.id === 'test-bots') {
        state.testBotCount = Number(event.target.value) || state.testBotCount;
      }
    });

    overlayRoot?.addEventListener('input', (event) => {
      if (event.target?.id === 'herd-chat') {
        state.chatDraft = event.target.value;
      }
      if (event.target?.dataset?.overrideId) {
        state.overrideGroups[event.target.dataset.overrideId] = event.target.value;
      }
      if (event.target?.dataset?.scoreId) {
        state.scoreDraft[event.target.dataset.scoreId] = event.target.value;
      }
      if (event.target?.dataset?.madCow) {
        state.madCowDraft = event.target.value;
      }
    });

    window.addEventListener('popstate', () => {
      if (state.room) return;
      applyRoute();
      render();
    });

    window.addEventListener('resize', () => syncCowDockHeight(), { passive: true });

    const clearMooPress = () => {
      document.querySelectorAll('.btn-moo.is-pressed').forEach((btn) => btn.classList.remove('is-pressed'));
    };
    document.addEventListener('pointerdown', (event) => {
      const btn = event.target.closest?.('.btn-moo');
      if (!btn || btn.disabled) return;
      clearMooPress();
      btn.classList.add('is-pressed');
    });
    document.addEventListener('pointerup', clearMooPress);
    document.addEventListener('pointercancel', clearMooPress);

    document.addEventListener('pointerdown', (event) => {
      const piece = event.target.closest?.('[data-ransom-note="1"] [data-piece-id]');
      const note = piece?.closest('[data-ransom-note="1"]');
      if (!piece || !note) return;
      const draft = ensureRansomDraft();
      const item = draft?.pieces.find((row) => row.id === piece.getAttribute('data-piece-id'));
      if (!item) return;
      const rect = note.getBoundingClientRect();
      state.ransomSelectedId = item.id;
      state._ransomDragMoved = false;
      state._ransomDrag = {
        id: item.id,
        startX: event.clientX,
        startY: event.clientY,
        dx: event.clientX - (rect.left + (item.x / 100) * rect.width),
        dy: event.clientY - (rect.top + (item.y / 100) * rect.height),
      };
      piece.setPointerCapture?.(event.pointerId);
      note.classList.add('is-dragging');
      piece.classList.add('is-dragging');
      event.preventDefault();
    });
    document.addEventListener('pointermove', (event) => {
      const drag = state._ransomDrag;
      if (!drag) return;
      const note = document.querySelector('[data-ransom-note="1"]');
      const draft = state.ransomDraft;
      const item = draft?.pieces.find((row) => row.id === drag.id);
      if (!note || !item) return;
      if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 3) {
        state._ransomDragMoved = true;
      }
      const rect = note.getBoundingClientRect();
      item.x = ((event.clientX - drag.dx - rect.left) / rect.width) * 100;
      item.y = ((event.clientY - drag.dy - rect.top) / rect.height) * 100;
      const el = note.querySelector(`[data-piece-id="${CSS.escape(drag.id)}"]`);
      if (el) {
        el.style.left = `${item.x}%`;
        el.style.top = `${item.y}%`;
      }
      ransomRemoveZone()?.classList.toggle('is-hot', pointerOverRansomRemove(event));
    });
    const endDrag = (event) => {
      const drag = state._ransomDrag;
      if (!drag) return;
      state._ransomDrag = null;
      const draft = state.ransomDraft;
      const item = draft?.pieces.find((row) => row.id === drag.id);
      const droppedOnRemove = event?.type === 'pointerup' && pointerOverRansomRemove(event);
      ransomRemoveZone()?.classList.remove('is-hot');
      document.querySelector('[data-ransom-note="1"]')?.classList.remove('is-dragging');
      if (droppedOnRemove) {
        removeRansomPiece(drag.id);
      } else if (item) {
        item.x = Math.max(0, Math.min(88, item.x));
        item.y = Math.max(0, Math.min(82, item.y));
        scheduleRansomDraftSave();
      }
      render();
    };
    document.addEventListener('pointerup', endDrag);
    document.addEventListener('pointercancel', endDrag);
  }

  async function boot() {
    bind();
    checkTestAccess().then(() => {
      if (!state.room && (state.screen === 'menu' || state.screen === 'picker')) render();
    });
    state.cowLook = loadStoredCowLook();
    state.ransomLook = loadStoredRansomLook();
    const params = new URLSearchParams(location.search);
    const joinCode = (params.get('join') || params.get('room') || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
    applyRoute();

    if (joinCode.length === 4) {
      state.code = joinCode;
      if (parsePath().screen === 'picker') {
        setUrl(gameUrl(GAMES[0].id, joinCode), true);
        state.gameId = GAMES[0].id;
      }
      const roomToken = loadTokenForRoom(joinCode);
      if (roomToken) {
        try {
          if (await resumeRoom(joinCode, roomToken)) return;
        } catch {
          clearSession(joinCode);
        }
      }
      state.inviteJoin = true;
      if (await openReclaimForCode(joinCode)) {
        render();
        return;
      }
      if (state.joinOpen) {
        render();
        return;
      }
    }

    const saved = loadSession();
    if (saved?.code && saved?.token) {
      const resumeCode = joinCode.length === 4 ? joinCode : saved.code;
      const token = joinCode.length === 4 ? (loadTokenForRoom(joinCode) || saved.token) : saved.token;
      if (resumeCode.length === 4 && token) {
        try {
          if (await resumeRoom(resumeCode, token)) return;
        } catch {
          clearSession(resumeCode);
        }
      }
    }
    render();
  }

  boot();
})();
