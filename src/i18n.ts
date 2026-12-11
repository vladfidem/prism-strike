export type Locale = 'uk' | 'en';

export interface Dictionary {
  tagline: string;
  modeAi: string;
  modeAiHint: string;
  modeHotseat: string;
  modeHotseatHint: string;
  modeLan: string;
  modeLanHint: string;
  overdriveLabel: string;
  overdriveHint: string;
  quickBattleLabel: string;
  quickBattleHint: string;
  createRoom: string;
  joinRoom: string;
  roomCodePlaceholder: string;
  joinAction: string;
  backAction: string;
  copyLink: string;
  copied: string;
  waitingOpponent: string;
  waitingOpponentFleet: string;
  scanQrHint: string;
  openOnWifiHint: string;
  roomCodeLabel: string;
  lanErrorConnect: string;
  lanErrorRoomNotFound: string;
  lanErrorRoomFull: string;
  lanErrorGeneric: string;
  opponentDisconnected: string;
  placementTitle: (playerLabel: string) => string;
  placementHint: string;
  rotateAction: string;
  randomAction: string;
  clearAction: string;
  readyAction: string;
  player1: string;
  player2: string;
  you: string;
  opponent: string;
  bot: string;
  ownMatrix: string;
  enemyMatrix: string;
  yourTurn: string;
  enemyTurn: string;
  playerTurn: (playerLabel: string) => string;
  botThinking: string;
  handoffTitle: (playerLabel: string) => string;
  handoffPlacementBody: string;
  handoffContinue: string;
  shieldTitle: (playerLabel: string) => string;
  shieldRevealNow: string;
  overdriveReady: string;
  overdriveCharge: (value: number, max: number) => string;
  echoScanName: string;
  echoScanHint: string;
  ricochetName: string;
  ricochetHint: string;
  cancelAbility: string;
  victoryTitle: (winnerLabel: string) => string;
  defeatTitle: string;
  statShots: string;
  statAccuracy: string;
  statMaxCombo: string;
  statShattered: string;
  rematchAction: string;
  waitingRematch: string;
  lobbyAction: string;
  muteLabel: string;
  unmuteLabel: string;
  leaveLabel: string;
  orientationH: string;
  orientationV: string;
  cellsUnit: string;
  ghostLock: string;
  quickBattleBadge: string;
  resonatorRole: Record<'titan' | 'prism' | 'pulse' | 'spark', string>;
}

const UK: Dictionary = {
  tagline: 'Кінетична неонова дуель на двох у 2.5D. Розгорни кристалічні резонатори щита й знищ ворожу матрицю раніше за суперника.',
  modeAi: 'Соло проти бота',
  modeAiHint: 'Швидка партія проти тактичного ШІ з аналізом щільності поля.',
  modeHotseat: 'На одному екрані',
  modeHotseatHint: 'Класичний Hotseat для двох із завісами приватності.',
  modeLan: 'Гра через LAN',
  modeLanHint: 'Кімната з 4-літерним кодом, QR-посиланням і живим привидом прицілу.',
  overdriveLabel: 'Режим OVERDRIVE',
  overdriveHint: '3 влучання заряджають ECHO SCAN (2×2) або RICOCHET BEAM.',
  quickBattleLabel: 'Швидкий бій',
  quickBattleHint: 'У Hotseat приховує цілі власні модулі, щоб битися без пауз.',
  createRoom: 'Створити кімнату',
  joinRoom: 'Приєднатися за кодом',
  roomCodePlaceholder: 'Наприклад, K7XM',
  joinAction: 'Увійти',
  backAction: 'Назад',
  copyLink: 'Скопіювати посилання',
  copied: 'Скопійовано',
  waitingOpponent: 'Очікуємо другого гравця у кімнаті…',
  waitingOpponentFleet: 'Матрицю зафіксовано. Чекаємо готовність суперника…',
  scanQrHint: 'Відскануйте QR телефоном у тому ж Wi-Fi або відкрийте посилання:',
  openOnWifiHint: 'Обидва пристрої мають бути підключені до однієї мережі Wi-Fi.',
  roomCodeLabel: 'Код кімнати',
  lanErrorConnect: 'Не вдалося підключитися до локального сервера гри.',
  lanErrorRoomNotFound: 'Кімнату з таким кодом не знайдено.',
  lanErrorRoomFull: 'У цій кімнаті вже двоє гравців.',
  lanErrorGeneric: 'Помилка мережі. Спробуйте ще раз.',
  opponentDisconnected: 'Суперник відключився від кімнати.',
  placementTitle: (playerLabel) => `Розстановка щита: ${playerLabel}`,
  placementHint: 'Перетягни модуль на матрицю або клікни. Поворот — R, права кнопка чи клік по модулю.',
  rotateAction: 'Повернути (R)',
  randomAction: 'Випадково',
  clearAction: 'Очистити',
  readyAction: 'Зафіксувати щит',
  player1: 'Гравець 1',
  player2: 'Гравець 2',
  you: 'Ви',
  opponent: 'Суперник',
  bot: 'Бот',
  ownMatrix: 'Матриця захисту',
  enemyMatrix: 'Матриця цілі',
  yourTurn: 'Ваш хід — оберіть ціль',
  enemyTurn: 'Хід суперника',
  playerTurn: (playerLabel) => `Хід: ${playerLabel}`,
  botThinking: 'Бот сканує сектор…',
  handoffTitle: (playerLabel) => `Передайте керування: ${playerLabel}`,
  handoffPlacementBody: 'Попередню матрицю зашифровано. Натисніть кнопку, коли наступний гравець буде готовий.',
  handoffContinue: 'Готово, відкрити матрицю',
  shieldTitle: (playerLabel) => `Хід переходить: ${playerLabel}`,
  shieldRevealNow: 'Відкрити зараз',
  overdriveReady: 'OVERDRIVE готовий',
  overdriveCharge: (value, max) => `Заряд ${value}/${max}`,
  echoScanName: 'ECHO SCAN 2×2',
  echoScanHint: 'Показує кількість сегментів у квадраті 2×2 (0, 1, 2+).',
  ricochetName: 'RICOCHET BEAM',
  ricochetHint: 'При влучанні автоматично добиває сусідню клітинку.',
  cancelAbility: 'Скасувати',
  victoryTitle: (winnerLabel) => `Перемога: ${winnerLabel}`,
  defeatTitle: 'Ваш щит зруйновано',
  statShots: 'Пострілів',
  statAccuracy: 'Влучність',
  statMaxCombo: 'Макс. серія',
  statShattered: 'Знищено модулів',
  rematchAction: 'Реванш',
  waitingRematch: 'Чекаємо підтвердження реваншу…',
  lobbyAction: 'У лобі',
  muteLabel: 'Вимкнути звук',
  unmuteLabel: 'Увімкнути звук',
  leaveLabel: 'Меню',
  orientationH: 'Гор.',
  orientationV: 'Верт.',
  cellsUnit: 'кл.',
  ghostLock: 'Приціл суперника на вашому полі',
  quickBattleBadge: 'Щит замасковано',
  resonatorRole: {
    titan: 'Реактор',
    prism: 'Лазерне реле',
    pulse: 'Конденсатор',
    spark: 'Кристал-маяк',
  },
};

const EN: Dictionary = {
  tagline: 'Kinetic neon 2.5D tabletop duel. Deploy crystalline shield resonators and shatter the opposing matrix first.',
  modeAi: 'Solo vs Bot',
  modeAiHint: 'Play against a density-hunting tactical AI.',
  modeHotseat: 'Local Hotseat',
  modeHotseatHint: 'Two players on one device with privacy transitions.',
  modeLan: 'LAN Arena',
  modeLanHint: '4-letter room code, QR link, and live opponent ghost reticle.',
  overdriveLabel: 'OVERDRIVE mode',
  overdriveHint: '3 hits charge ECHO SCAN (2×2) or RICOCHET BEAM.',
  quickBattleLabel: 'Quick Battle',
  quickBattleHint: 'Masks intact own resonators in Hotseat for instant turns.',
  createRoom: 'Create room',
  joinRoom: 'Join with code',
  roomCodePlaceholder: 'e.g. K7XM',
  joinAction: 'Join',
  backAction: 'Back',
  copyLink: 'Copy invite link',
  copied: 'Copied',
  waitingOpponent: 'Waiting for opponent to join…',
  waitingOpponentFleet: 'Matrix locked. Waiting for opponent…',
  scanQrHint: 'Scan on a phone over the same Wi-Fi or open this address:',
  openOnWifiHint: 'Both devices must be connected to the same local Wi-Fi.',
  roomCodeLabel: 'Room code',
  lanErrorConnect: 'Could not reach the local game server.',
  lanErrorRoomNotFound: 'No room found with that code.',
  lanErrorRoomFull: 'That room already has two players.',
  lanErrorGeneric: 'Network error. Please try again.',
  opponentDisconnected: 'Opponent disconnected from the room.',
  placementTitle: (playerLabel) => `Deploy matrix: ${playerLabel}`,
  placementHint: 'Drag onto the grid or click to place. Rotate with R, right-click, or click a placed module.',
  rotateAction: 'Rotate (R)',
  randomAction: 'Randomize',
  clearAction: 'Clear',
  readyAction: 'Lock shield',
  player1: 'Player 1',
  player2: 'Player 2',
  you: 'You',
  opponent: 'Opponent',
  bot: 'Bot',
  ownMatrix: 'Defense matrix',
  enemyMatrix: 'Target matrix',
  yourTurn: 'Your turn — acquire target',
  enemyTurn: 'Opponent turn',
  playerTurn: (playerLabel) => `Turn: ${playerLabel}`,
  botThinking: 'Bot scanning sector…',
  handoffTitle: (playerLabel) => `Pass control to ${playerLabel}`,
  handoffPlacementBody: 'The previous layout is cloaked. Continue once the next player is ready.',
  handoffContinue: 'Reveal matrix',
  shieldTitle: (playerLabel) => `Switching to ${playerLabel}`,
  shieldRevealNow: 'Reveal now',
  overdriveReady: 'OVERDRIVE charged',
  overdriveCharge: (value, max) => `Charge ${value}/${max}`,
  echoScanName: 'ECHO SCAN 2×2',
  echoScanHint: 'Reveals enemy segment count inside a 2×2 square (0, 1, 2+).',
  ricochetName: 'RICOCHET BEAM',
  ricochetHint: 'On hit, bounces onto a random adjacent tile.',
  cancelAbility: 'Cancel',
  victoryTitle: (winnerLabel) => `Victory: ${winnerLabel}`,
  defeatTitle: 'Shield shattered',
  statShots: 'Shots',
  statAccuracy: 'Accuracy',
  statMaxCombo: 'Best chain',
  statShattered: 'Shattered',
  rematchAction: 'Rematch',
  waitingRematch: 'Waiting for rematch…',
  lobbyAction: 'Lobby',
  muteLabel: 'Mute audio',
  unmuteLabel: 'Unmute audio',
  leaveLabel: 'Lobby',
  orientationH: 'Horiz.',
  orientationV: 'Vert.',
  cellsUnit: 'cells',
  ghostLock: 'Enemy targeting marker active',
  quickBattleBadge: 'Cloak active',
  resonatorRole: {
    titan: 'Core reactor',
    prism: 'Optical relay',
    pulse: 'Arc capacitor',
    spark: 'Crystal beacon',
  },
};

export const DICTIONARIES: Record<Locale, Dictionary> = { uk: UK, en: EN };

export function detectInitialLocale(): Locale {
  if (typeof window === 'undefined') return 'uk';
  const stored = window.localStorage.getItem('prism-strike:locale');
  if (stored === 'uk' || stored === 'en') return stored;
  return 'uk';
}

export function saveLocale(locale: Locale): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem('prism-strike:locale', locale);
}
