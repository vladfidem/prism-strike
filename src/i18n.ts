import type { BotDifficulty } from './game/ai';
import type { QuickEmoteId } from './game/engine.mjs';
import type { ArenaThemeId, RankTierId } from './game/progression';

export type Locale = 'uk' | 'en';

export interface Dictionary {
  stageAriaLabel: string;
  localeToggleAria: string;
  tagline: string;
  modeAi: string;
  modeAiHint: string;
  modeHotseat: string;
  modeHotseatHint: string;
  modeLan: string;
  modeLanHint: string;
  modeDaily: (num: number) => string;
  modeDailyHint: string;
  modeDailyDoneBadge: (shots: number) => string;
  modeDailyTodayBadge: string;
  profileButtonLabel: string;
  profileTitle: string;
  profileClose: string;
  profileRankLabel: string;
  profileWins: string;
  profileAccuracy: string;
  profileBestCombo: string;
  profileDailyStreak: string;
  profileTabProfile: string;
  profileTabDaily: string;
  profileTabElo: string;
  nicknameLabel: string;
  nicknamePlaceholder: string;
  nicknameSave: string;
  nicknameChange: string;
  nicknameSaved: string;
  nicknameChanged: string;
  nicknamePromptTitle: string;
  nicknamePromptHint: string;
  nicknamePromptSkip: string;
  nicknameNudgeHint: string;
  nicknameErrorTaken: string;
  nicknameErrorTooShort: string;
  nicknameErrorTooLong: string;
  nicknameErrorInvalid: string;
  nicknameErrorNetwork: string;
  syncSectionTitle: string;
  syncSectionHint: string;
  syncRevealCode: string;
  syncHideCode: string;
  syncCopyCode: string;
  syncCopied: string;
  syncInputPlaceholder: string;
  syncRestoreAction: string;
  syncRestored: string;
  syncErrorNotFound: string;
  syncErrorInvalid: string;
  leaderboardLoading: string;
  leaderboardOffline: string;
  leaderboardDailyEmpty: string;
  leaderboardEloEmpty: string;
  leaderboardColPlayer: string;
  leaderboardColShots: string;
  leaderboardColAcc: string;
  leaderboardColElo: string;
  leaderboardColWins: string;
  leaderboardYourRank: string;
  eloDeltaLabel: (delta: number, after: number) => string;
  themesSectionTitle: string;
  themeNames: Record<ArenaThemeId, string>;
  themeUnlockHints: Record<ArenaThemeId, string>;
  themeUnlockedToast: (themeName: string) => string;
  rankNames: Record<RankTierId, string>;
  shareResultAction: string;
  shareResultCopied: string;
  shareCardWin: string;
  shareCardLoss: string;
  shareCardShotsUnit: string;
  shareCardComboUnit: string;
  dailyBadge: (num: number) => string;
  botDifficultyLabel: string;
  botDifficultyName: Record<BotDifficulty, string>;
  botDifficultyBlurb: Record<BotDifficulty, string>;
  overdriveLabel: string;
  overdriveHint: string;
  quickBattleLabel: string;
  quickBattleHint: string;
  createRoom: string;
  joinRoom: string;
  startBattleAction: string;
  startDuelAction: string;
  aiSetupHint: string;
  hotseatSetupHint: string;
  quickMatchAction: string;
  quickMatchHint: string;
  privateRoomDivider: string;
  matchmakingTitle: string;
  matchmakingHint: string;
  matchmakingSlowHint: string;
  matchmakingPlayBot: string;
  matchmakingCancel: string;
  matchFoundNotice: string;
  roomCodePlaceholder: string;
  joinAction: string;
  backAction: string;
  copyLink: string;
  copied: string;
  shareLink: string;
  shareInviteTitle: string;
  shareInviteText: (code: string) => string;
  waitingOpponent: string;
  waitingOpponentFleet: string;
  scanQrHint: string;
  scanQrHintPublic: string;
  openOnWifiHint: string;
  roomCodeLabel: string;
  lanErrorConnect: string;
  lanErrorRoomNotFound: string;
  lanErrorRoomFull: string;
  lanErrorRoomExpired: string;
  lanErrorGeneric: string;
  opponentDisconnected: string;
  opponentLeftRoomTitle: string;
  opponentLeftRoomHint: string;
  reconnectingNotice: string;
  peerReconnectingNotice: string;
  placementTitle: (playerLabel: string) => string;
  placementTrayCaption: string;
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
  shieldBody: string;
  shieldRevealNow: string;
  webglTitle: string;
  webglSummary: string;
  webglHintsTitle: string;
  webglHints: readonly string[];
  webglRetryAction: string;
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
  leaveConfirmTitle: string;
  leaveConfirmLanTitle: string;
  leaveConfirmBody: string;
  leaveConfirmYes: string;
  leaveConfirmNo: string;
  touchConfirmHint: string;
  orientationH: string;
  orientationV: string;
  cellsUnit: string;
  ghostLock: string;
  quickBattleBadge: string;
  perfActive: string;
  perfIdle: string;
  qualityLabel: string;
  qualityAuto: string;
  qualityHigh: string;
  qualityMedium: string;
  settingsLabel: string;
  languageLabel: string;
  soundLabel: string;
  soundOn: string;
  soundOff: string;
  fleetDetailsHint: string;
  echoScanShort: string;
  ricochetShort: string;
  zoomInLabel: string;
  zoomOutLabel: string;
  zoomResetLabel: string;
  cameraViewLabel: string;
  cameraView3D: string;
  cameraViewTop: string;
  cameraViewToggleAria: string;
  popupHit: string;
  popupChain: (combo: number) => string;
  popupShattered: string;
  popupVoid: string;
  popupScan: (label: string) => string;
  popupRicochet: string;
  turnAutoFireNotice: string;
  victoryForfeitHint: string;
  defeatForfeitHint: string;
  emotesLabel: string;
  emoteLabels: Record<QuickEmoteId, string>;
  resonatorRole: Record<'titan' | 'prism' | 'pulse' | 'spark', string>;
}

const UK: Dictionary = {
  stageAriaLabel: 'Ігрова арена PRISM STRIKE',
  localeToggleAria: 'Перемкнути мову інтерфейсу',
  tagline: 'Кінетична неонова 2.5D дуель кристалічних резонаторів.',
  modeAi: 'Соло проти бота',
  modeAiHint: 'Швидка партія проти тактичного ШІ з аналізом щільності поля.',
  modeHotseat: 'На одному екрані',
  modeHotseatHint: 'Класична дуель на двох на одному пристрої.',
  modeLan: 'Онлайн-арена',
  modeLanHint: 'Швидкий матч або приватна кімната за кодом і QR.',
  modeDaily: (num) => `Щоденна Призма #${num}`,
  modeDailyHint: 'Однакова матриця для всіх сьогодні. Знищ за мінімум ходів.',
  modeDailyDoneBadge: (shots) => `✓ ${shots} пострілів`,
  modeDailyTodayBadge: 'Сьогодні',
  profileButtonLabel: 'Профіль',
  profileTitle: 'Профіль і рейтинг',
  profileClose: 'Закрити',
  profileRankLabel: 'Статус',
  profileWins: 'Перемог',
  profileAccuracy: 'Влучність',
  profileBestCombo: 'Макс. серія',
  profileDailyStreak: 'Щоденна серія',
  profileTabProfile: 'Профіль',
  profileTabDaily: 'Топ дня',
  profileTabElo: 'Онлайн ELO',
  nicknameLabel: 'Унікальний позивний (для рейтингу)',
  nicknamePlaceholder: '3–16 символів, напр. NeonFox',
  nicknameSave: 'Зберегти',
  nicknameChange: 'Змінити',
  nicknameSaved: 'Позивний збережено в хмарі!',
  nicknameChanged: 'Позивний змінено! Попередній тепер вільний.',
  nicknamePromptTitle: 'Як підписати тебе в рейтингу?',
  nicknamePromptHint: 'Необов’язково — завжди можна задати або змінити в профілі.',
  nicknamePromptSkip: 'Пропустити',
  nicknameNudgeHint: 'Задай позивний у профілі для таблиці лідерів',
  nicknameErrorTaken: 'Цей позивний уже зайнятий іншим гравцем.',
  nicknameErrorTooShort: 'Мінімум 3 символи.',
  nicknameErrorTooLong: 'Максимум 16 символів.',
  nicknameErrorInvalid: 'Дозволені літери, цифри, пробіл, _ та -.',
  nicknameErrorNetwork: 'Немає зв’язку із сервером. Спробуйте пізніше.',
  syncSectionTitle: 'Перенесення між пристроями',
  syncSectionHint: 'Скопіюй свій код на цьому пристрої та введи на іншому, щоб перенести ранг, теми й ELO.',
  syncRevealCode: 'Показати код',
  syncHideCode: 'Сховати код',
  syncCopyCode: 'Копіювати код',
  syncCopied: 'Код скопійовано',
  syncInputPlaceholder: 'PRSM-XXXX-XXXX',
  syncRestoreAction: 'Перенести',
  syncRestored: 'Профіль успішно відновлено!',
  syncErrorNotFound: 'Профіль із таким кодом не знайдено.',
  syncErrorInvalid: 'Невірний формат коду (PRSM-XXXX-XXXX).',
  leaderboardLoading: 'Завантаження рейтингу…',
  leaderboardOffline: 'Рейтинг недоступний офлайн.',
  leaderboardDailyEmpty: 'Сьогодні ще ніхто не пройшов Щоденну Призму — стань першим!',
  leaderboardEloEmpty: 'Поки немає зіграних рейтингових партій.',
  leaderboardColPlayer: 'Гравець',
  leaderboardColShots: 'Ходи',
  leaderboardColAcc: 'Влучн.',
  leaderboardColElo: 'ELO',
  leaderboardColWins: 'Онлайн',
  leaderboardYourRank: 'Ваша позиція',
  eloDeltaLabel: (delta, after) => `${delta >= 0 ? `+${delta}` : delta} ELO (${after})`,
  themesSectionTitle: 'Теми арени',
  themeNames: {
    cyber: 'Кібер-ціан',
    solar: 'Сонячний спалах',
    amethyst: 'Аметист порожнечі',
    emerald: 'Смарагдова матриця',
  },
  themeUnlockHints: {
    cyber: 'Доступно одразу',
    solar: 'За 3 перемоги',
    amethyst: 'Переможи Титана або Щоденну',
    emerald: 'Серія 4× влучань',
  },
  themeUnlockedToast: (themeName) => `Відкрито тему арени: ${themeName}!`,
  rankNames: {
    cadet: 'Іскра',
    operator: 'Імпульс',
    prism_master: 'Призма',
    architect: 'Титан',
  },
  shareResultAction: 'Поділитися результатом',
  shareResultCopied: 'Картку скопійовано',
  shareCardWin: 'ПЕРЕМОГА',
  shareCardLoss: 'ПОРАЗКА',
  shareCardShotsUnit: 'пострілів',
  shareCardComboUnit: 'серія',
  dailyBadge: (num) => `ЩОДЕННА #${num}`,
  botDifficultyLabel: 'Рівень бота',
  botDifficultyName: {
    cadet: 'Іскра',
    operator: 'Імпульс',
    architect: 'Титан',
  },
  botDifficultyBlurb: {
    cadet: 'Стріляє навмання, добиває через раз.',
    operator: 'Теплова карта з живими людськими помилками.',
    architect: 'Максимум щільності поля та Овердрайв без жалю.',
  },
  overdriveLabel: 'Режим Овердрайв',
  overdriveHint: '3 влучання заряджають ЕХО-СКАН (2×2) або РИКОШЕТ-ПРОМІНЬ.',
  quickBattleLabel: 'Швидкий бій',
  quickBattleHint: 'У грі на одному екрані приховує цілі власні модулі, щоб битися без пауз.',
  createRoom: 'Створити кімнату',
  joinRoom: 'Приєднатися за кодом',
  startBattleAction: 'Почати бій',
  startDuelAction: 'Почати дуель',
  aiSetupHint: 'Оберіть рівень тактичного ШІ та налаштування партії.',
  hotseatSetupHint: 'Локальна дуель на двох на одному пристрої.',
  quickMatchAction: 'Швидкий матч',
  quickMatchHint: 'Автопошук випадкового суперника онлайн',
  privateRoomDivider: 'або приватна кімната',
  matchmakingTitle: 'Пошук суперника…',
  matchmakingHint: 'З’єднуємо з онлайн-чергою. Щойно знайдеться суперник, дуель почнеться миттєво.',
  matchmakingSlowHint: 'Зараз у черзі тихо. Можеш зачекати або зіграти проти бота «Імпульс»!',
  matchmakingPlayBot: 'Зіграти з ботом',
  matchmakingCancel: 'Скасувати пошук',
  matchFoundNotice: 'Суперника знайдено!',
  roomCodePlaceholder: 'Наприклад, K7XM',
  joinAction: 'Увійти',
  backAction: 'Назад',
  copyLink: 'Скопіювати посилання',
  copied: 'Скопійовано',
  shareLink: 'Поділитися',
  shareInviteTitle: 'PRISM STRIKE — Виклик на дуель',
  shareInviteText: (code) => `Зіграймо в PRISM STRIKE! Код кімнати: ${code}`,
  waitingOpponent: 'Очікуємо другого гравця у кімнаті…',
  waitingOpponentFleet: 'Матрицю зафіксовано. Чекаємо готовність суперника…',
  scanQrHint: 'Відскануйте QR телефоном у тому ж Wi-Fi або відкрийте посилання:',
  scanQrHintPublic: 'Поділіться посиланням або QR — працює з будь-якої мережі:',
  openOnWifiHint: 'Створіть приватну кімнату та надішліть посилання другу — працює з будь-якої мережі.',
  roomCodeLabel: 'Код кімнати',
  lanErrorConnect: 'Не вдалося підключитися до сервера гри.',
  lanErrorRoomNotFound: 'Кімнату з таким кодом не знайдено.',
  lanErrorRoomFull: 'У цій кімнаті вже двоє гравців.',
  lanErrorRoomExpired: 'Час очікування кімнати вичерпано. Створіть нову.',
  lanErrorGeneric: 'Помилка мережі. Спробуйте ще раз.',
  opponentDisconnected: 'З’єднання з кімнатою втрачено.',
  opponentLeftRoomTitle: 'Суперник вийшов із кімнати',
  opponentLeftRoomHint: 'Кімната відкрита — суперник або інший гравець може зайти за цим кодом і продовжити партію:',
  reconnectingNotice: 'Відновлюємо з’єднання з кімнатою…',
  peerReconnectingNotice: 'Суперник відновлює зв’язок…',
  placementTitle: (playerLabel) => `Розстановка щита: ${playerLabel}`,
  placementTrayCaption: 'Резонатори',
  placementHint: 'Перетягни модуль із 3D-лотка або клікни. Поворот — R, ПКМ чи клік по модулю.',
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
  shieldBody: 'Поле суперника зашифровано. Передайте керування й натисніть кнопку, коли будете готові.',
  shieldRevealNow: 'Готово, почати хід',
  webglTitle: 'Для запуску гри потрібен WebGL',
  webglSummary:
    'Браузер не зміг створити 3D-контекст WebGL, тому ігрова арена не може відобразитися. Це часто трапляється у хмарних браузерах або коли вимкнено апаратне прискорення.',
  webglHintsTitle: 'Що можна зробити:',
  webglHints: [
    'Увімкніть апаратне прискорення (Hardware Acceleration) у налаштуваннях браузера та перезапустіть його.',
    'Оновіть драйвери відеокарти або відкрийте гру в іншому браузері (Chrome, Firefox, Safari, Edge).',
    'Якщо гра відкрита в хмарному чи віртуальному середовищі без GPU — запустіть її на звичайному комп’ютері або телефоні.',
  ],
  webglRetryAction: 'Спробувати ще раз',
  overdriveReady: 'Овердрайв готовий [1 / 2]',
  overdriveCharge: (value, max) => `Заряд ${value}/${max}`,
  echoScanName: 'ЕХО-СКАН 2×2',
  echoScanHint: 'Показує кількість сегментів у квадраті 2×2 (0, 1, 2+). Клавіша [1].',
  ricochetName: 'РИКОШЕТ-ПРОМІНЬ',
  ricochetHint: 'При влучанні автоматично добиває сусідню клітинку. Клавіша [2].',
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
  leaveConfirmTitle: 'Вийти в меню?',
  leaveConfirmLanTitle: 'Покинути кімнату?',
  leaveConfirmBody: 'Поточний прогрес партії буде втрачено.',
  leaveConfirmYes: 'Вийти',
  leaveConfirmNo: 'Грати далі',
  touchConfirmHint: 'Торкніться клітинки ще раз для пострілу',
  orientationH: 'Гор.',
  orientationV: 'Верт.',
  cellsUnit: 'кл.',
  ghostLock: 'Приціл суперника на вашому полі',
  quickBattleBadge: 'Щит замасковано',
  perfActive: 'Активно',
  perfIdle: 'Очікування',
  qualityLabel: 'Графіка',
  qualityAuto: 'Авто',
  qualityHigh: 'Висока',
  qualityMedium: 'Середня',
  settingsLabel: 'Налаштування',
  languageLabel: 'Мова',
  soundLabel: 'Звук',
  soundOn: 'Увімкнено',
  soundOff: 'Вимкнено',
  fleetDetailsHint: 'Показати склад флоту',
  echoScanShort: 'ЕХО-СКАН',
  ricochetShort: 'РИКОШЕТ',
  zoomInLabel: 'Наблизити',
  zoomOutLabel: 'Віддалити',
  zoomResetLabel: 'Скинути масштаб і центр',
  cameraViewLabel: 'Камера',
  cameraView3D: '3D',
  cameraViewTop: 'Зверху',
  cameraViewToggleAria: 'Перемкнути вигляд камери: 3D / Зверху (V)',
  popupHit: 'ВЛУЧАННЯ!',
  popupChain: (combo) => `${combo}× СЕРІЯ!`,
  popupShattered: 'ЗНИЩЕНО!',
  popupVoid: 'ПРОМАХ',
  popupScan: (label) => `СКАН ${label}`,
  popupRicochet: 'РИКОШЕТ!',
  turnAutoFireNotice: 'Час ходу вийшов — автопостріл!',
  victoryForfeitHint: 'Перемога через неактивність суперника (AFK).',
  defeatForfeitHint: 'Технічна поразка: 2 пропущені ходи поспіль.',
  emotesLabel: 'Реакції',
  emoteLabels: {
    gg: 'GG',
    nice: 'Влучно!',
    incoming: 'Тримайся!',
    rematch: 'Реванш?',
  },
  resonatorRole: {
    titan: 'Реактор',
    prism: 'Лазерне реле',
    pulse: 'Конденсатор',
    spark: 'Кристал-маяк',
  },
};

const EN: Dictionary = {
  stageAriaLabel: 'PRISM STRIKE battle arena',
  localeToggleAria: 'Switch interface language',
  tagline: 'Kinetic neon 2.5D crystalline resonator duel.',
  modeAi: 'Solo vs Bot',
  modeAiHint: 'Play against a density-hunting tactical AI.',
  modeHotseat: 'Local Hotseat',
  modeHotseatHint: 'Classic two-player duel on a single device.',
  modeLan: 'Online Arena',
  modeLanHint: 'Quick match or private room with code & QR.',
  modeDaily: (num) => `Daily Prism #${num}`,
  modeDailyHint: 'Same daily matrix for everyone. Shatter it in fewest shots.',
  modeDailyDoneBadge: (shots) => `✓ ${shots} shots`,
  modeDailyTodayBadge: 'Today',
  profileButtonLabel: 'Profile',
  profileTitle: 'Profile & Leaderboards',
  profileClose: 'Close',
  profileRankLabel: 'Tier',
  profileWins: 'Wins',
  profileAccuracy: 'Accuracy',
  profileBestCombo: 'Best chain',
  profileDailyStreak: 'Daily streak',
  profileTabProfile: 'Profile',
  profileTabDaily: 'Daily Top',
  profileTabElo: 'Online ELO',
  nicknameLabel: 'Unique callsign (for leaderboards)',
  nicknamePlaceholder: '3–16 chars, e.g. NeonFox',
  nicknameSave: 'Save',
  nicknameChange: 'Change',
  nicknameSaved: 'Callsign saved to cloud!',
  nicknameChanged: 'Callsign updated! Your previous one is now available.',
  nicknamePromptTitle: 'Choose a callsign for leaderboards?',
  nicknamePromptHint: 'Optional — you can set or change it anytime in your profile.',
  nicknamePromptSkip: 'Skip',
  nicknameNudgeHint: 'Set a callsign in your profile for leaderboards',
  nicknameErrorTaken: 'That callsign is already taken.',
  nicknameErrorTooShort: 'At least 3 characters required.',
  nicknameErrorTooLong: 'Maximum 16 characters.',
  nicknameErrorInvalid: 'Use letters, digits, space, _ or -.',
  nicknameErrorNetwork: 'Could not reach server. Try again later.',
  syncSectionTitle: 'Cross-device sync',
  syncSectionHint: 'Copy your sync code here and enter it on another device to carry over rank, themes & ELO.',
  syncRevealCode: 'Show code',
  syncHideCode: 'Hide code',
  syncCopyCode: 'Copy code',
  syncCopied: 'Code copied',
  syncInputPlaceholder: 'PRSM-XXXX-XXXX',
  syncRestoreAction: 'Link',
  syncRestored: 'Profile synced from cloud!',
  syncErrorNotFound: 'No profile found for that sync code.',
  syncErrorInvalid: 'Invalid code format (PRSM-XXXX-XXXX).',
  leaderboardLoading: 'Loading leaderboard…',
  leaderboardOffline: 'Leaderboard unavailable offline.',
  leaderboardDailyEmpty: 'No one has beaten today’s Daily Prism yet — be the first!',
  leaderboardEloEmpty: 'No rated online matches recorded yet.',
  leaderboardColPlayer: 'Player',
  leaderboardColShots: 'Shots',
  leaderboardColAcc: 'Acc.',
  leaderboardColElo: 'ELO',
  leaderboardColWins: 'Online',
  leaderboardYourRank: 'Your rank',
  eloDeltaLabel: (delta, after) => `${delta >= 0 ? `+${delta}` : delta} ELO (${after})`,
  themesSectionTitle: 'Arena themes',
  themeNames: {
    cyber: 'Cyber Cyan',
    solar: 'Solar Flare',
    amethyst: 'Void Amethyst',
    emerald: 'Emerald Matrix',
  },
  themeUnlockHints: {
    cyber: 'Unlocked',
    solar: '3 wins',
    amethyst: 'Beat Titan or Daily',
    emerald: '4× hit chain',
  },
  themeUnlockedToast: (themeName) => `Unlocked arena theme: ${themeName}!`,
  rankNames: {
    cadet: 'Spark',
    operator: 'Pulse',
    prism_master: 'Prism',
    architect: 'Titan',
  },
  shareResultAction: 'Share result',
  shareResultCopied: 'Result card copied',
  shareCardWin: 'VICTORY',
  shareCardLoss: 'DEFEAT',
  shareCardShotsUnit: 'shots',
  shareCardComboUnit: 'chain',
  dailyBadge: (num) => `ЩОДЕННА #${num}`,
  botDifficultyLabel: 'Bot tier',
  botDifficultyName: {
    cadet: 'Spark',
    operator: 'Pulse',
    architect: 'Titan',
  },
  botDifficultyBlurb: {
    cadet: 'Fires mostly at random, follows hits occasionally.',
    operator: 'Probability heatmap with realistic human slips.',
    architect: 'Full density solver with ruthless OVERDRIVE use.',
  },
  overdriveLabel: 'OVERDRIVE mode',
  overdriveHint: '3 hits charge ECHO SCAN (2×2) or RICOCHET BEAM.',
  quickBattleLabel: 'Quick Battle',
  quickBattleHint: 'Masks intact own resonators in Hotseat for instant turns.',
  createRoom: 'Create room',
  joinRoom: 'Join with code',
  startBattleAction: 'Start battle',
  startDuelAction: 'Start duel',
  aiSetupHint: 'Choose tactical AI difficulty and match rules.',
  hotseatSetupHint: 'Local two-player duel on a single device.',
  quickMatchAction: 'Quick Match',
  quickMatchHint: 'Auto-match with a random online opponent',
  privateRoomDivider: 'or private room',
  matchmakingTitle: 'Searching for opponent…',
  matchmakingHint: 'Connected to the online queue. Your duel will start as soon as a match is found.',
  matchmakingSlowHint: 'The queue is quiet right now. Keep waiting or jump into a match vs Pulse bot!',
  matchmakingPlayBot: 'Play vs Bot',
  matchmakingCancel: 'Cancel search',
  matchFoundNotice: 'Opponent found!',
  roomCodePlaceholder: 'e.g. K7XM',
  joinAction: 'Join',
  backAction: 'Back',
  copyLink: 'Copy invite link',
  copied: 'Copied',
  shareLink: 'Share invite',
  shareInviteTitle: 'PRISM STRIKE — Duel Invite',
  shareInviteText: (code) => `Challenge me in PRISM STRIKE! Room code: ${code}`,
  waitingOpponent: 'Waiting for opponent to join…',
  waitingOpponentFleet: 'Matrix locked. Waiting for opponent…',
  scanQrHint: 'Scan on a phone over the same Wi-Fi or open this address:',
  scanQrHintPublic: 'Share this link or QR — works from any network:',
  openOnWifiHint: 'Create a private room and share the link with a friend — works from any network.',
  roomCodeLabel: 'Room code',
  lanErrorConnect: 'Could not reach the game server.',
  lanErrorRoomNotFound: 'No room found with that code.',
  lanErrorRoomFull: 'That room already has two players.',
  lanErrorRoomExpired: 'Room expired due to inactivity. Create a new one.',
  lanErrorGeneric: 'Network error. Please try again.',
  opponentDisconnected: 'Connection to the room was lost.',
  opponentLeftRoomTitle: 'Opponent left the room',
  opponentLeftRoomHint: 'Room stays open — the opponent or another player can join with this code and continue the match:',
  reconnectingNotice: 'Reconnecting to room…',
  peerReconnectingNotice: 'Opponent is reconnecting…',
  placementTitle: (playerLabel) => `Deploy matrix: ${playerLabel}`,
  placementTrayCaption: 'Resonators',
  placementHint: 'Drag from the 3D tray or click to place. Rotate with R, right-click, or click a placed module.',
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
  shieldBody: 'The opposing fleet is cloaked. Pass control and press the button when you are ready.',
  shieldRevealNow: 'Ready, start turn',
  webglTitle: 'WebGL is required to play',
  webglSummary:
    'Your browser could not create a 3D WebGL context, so the battle arena cannot render. This often happens in cloud browsers or when hardware acceleration is turned off.',
  webglHintsTitle: 'What you can try:',
  webglHints: [
    'Enable Hardware Acceleration in your browser settings and restart the browser.',
    'Update your graphics drivers or try another browser (Chrome, Firefox, Safari, or Edge).',
    'If you are using a cloud or virtual browser without a GPU, open the game on a local computer or phone.',
  ],
  webglRetryAction: 'Try again',
  overdriveReady: 'OVERDRIVE charged [1 / 2]',
  overdriveCharge: (value, max) => `Charge ${value}/${max}`,
  echoScanName: 'ECHO SCAN 2×2',
  echoScanHint: 'Reveals enemy segment count inside a 2×2 square (0, 1, 2+). Key [1].',
  ricochetName: 'RICOCHET BEAM',
  ricochetHint: 'On hit, bounces onto a random adjacent tile. Key [2].',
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
  leaveConfirmTitle: 'Return to lobby?',
  leaveConfirmLanTitle: 'Leave room?',
  leaveConfirmBody: 'Current match progress will be lost.',
  leaveConfirmYes: 'Leave',
  leaveConfirmNo: 'Keep playing',
  touchConfirmHint: 'Tap the locked tile again to fire',
  orientationH: 'Horiz.',
  orientationV: 'Vert.',
  cellsUnit: 'cells',
  ghostLock: 'Enemy targeting marker active',
  quickBattleBadge: 'Cloak active',
  perfActive: 'Active',
  perfIdle: 'Idle',
  qualityLabel: 'Graphics',
  qualityAuto: 'Auto',
  qualityHigh: 'High',
  qualityMedium: 'Med',
  settingsLabel: 'Settings',
  languageLabel: 'Language',
  soundLabel: 'Audio',
  soundOn: 'On',
  soundOff: 'Off',
  fleetDetailsHint: 'Show fleet details',
  echoScanShort: 'ECHO SCAN',
  ricochetShort: 'RICOCHET',
  zoomInLabel: 'Zoom in',
  zoomOutLabel: 'Zoom out',
  zoomResetLabel: 'Reset zoom & camera',
  cameraViewLabel: 'Camera',
  cameraView3D: '3D',
  cameraViewTop: 'Top',
  cameraViewToggleAria: 'Toggle camera view: 3D / Top-down (V)',
  popupHit: 'HIT!',
  popupChain: (combo) => `${combo}× CHAIN!`,
  popupShattered: 'SHATTERED!',
  popupVoid: 'VOID',
  popupScan: (label) => `SCAN ${label}`,
  popupRicochet: 'RICOCHET!',
  turnAutoFireNotice: 'Turn timed out — auto-fire!',
  victoryForfeitHint: 'Victory by opponent inactivity (AFK).',
  defeatForfeitHint: 'Forfeit: 2 consecutive missed turns.',
  emotesLabel: 'Signals',
  emoteLabels: {
    gg: 'GG',
    nice: 'Nice shot!',
    incoming: 'Incoming!',
    rematch: 'Rematch?',
  },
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
  try {
    const stored = window.localStorage.getItem('prism-strike:locale');
    if (stored === 'uk' || stored === 'en') return stored;
  } catch {
    // Ignore storage access errors
  }
  return 'uk';
}

export function saveLocale(locale: Locale): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem('prism-strike:locale', locale);
  } catch {
    // Ignore storage access errors
  }
}
