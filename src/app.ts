import { BattleDirector } from './app/battle-director';
import { PlacementController } from './app/placement-controller';
import { SoundEngine } from './audio/synth';
import {
  chooseBotAction,
  loadBotDifficulty,
  saveBotDifficulty,
  type BotDifficulty,
} from './game/ai';
import {
  BOARD_SIZE,
  OVERDRIVE_MAX,
  clampScanAnchor,
  cloneFleet,
  coordKey,
  createMatchState,
  generateRandomFleet,
  performAction,
  setPlayerFleet,
  toClientView,
  type ActionResult,
  type ClientMatchView,
  type GameMode,
  type GridCoord,
  type MatchState,
  type PlayerIndex,
  type QuickEmoteId,
  type TurnAction,
} from './game/engine.mjs';
import {
  buildShareableMatchCard,
  generateDailyFleet,
  getArenaTheme,
  getDailyChallengeNumber,
  getLocalDateKey,
  isThemeUnlocked,
  loadNicknamePromptState,
  loadPlayerProfile,
  recordMatchOutcome,
  saveNicknamePromptState,
  savePlayerProfile,
  type ArenaThemeId,
  type NicknamePromptState,
  type PlayerProfile,
} from './game/progression';
import { DICTIONARIES, detectInitialLocale, saveLocale, type Locale } from './i18n';
import {
  claimCloudNickname,
  fetchCloudLeaderboard,
  linkCloudProfile,
  syncCloudProfile,
  type LeaderboardData,
} from './net/cloud-client';
import { LanClient, fetchLanInvite, type LanInviteInfo, type LanServerEvent } from './net/lan-client';
import { ArenaScene } from './scene/arena-scene';
import type { BoardSide, TargetTool } from './scene/board-view';
import type { QualityPreset } from './scene/quality';
import { HudView, type ProfileModalTab, type ScreenKind } from './ui/hud';
import { copyTextToClipboard } from './utils/clipboard';

export class PrismStrikeApp {
  private readonly sound = new SoundEngine();
  private readonly arena: ArenaScene;
  private readonly hud: HudView;
  private readonly lan: LanClient;
  private readonly placement: PlacementController;
  private readonly battle: BattleDirector;

  private locale: Locale = detectInitialLocale();
  private screen: ScreenKind = 'lobby';
  private mode: GameMode = 'ai';
  private botDifficulty: BotDifficulty = loadBotDifficulty();
  private overdriveEnabled = true;
  private quickBattle = false;
  private zoomLevel = 1.0;
  private settingsOpen = false;
  private fleetPopoverSide: BoardSide | null = null;
  private leaveConfirmOpen = false;

  // Local match state (ai & hotseat)
  private localMatch: MatchState | null = null;
  private localViewer: PlayerIndex = 0;

  // Displayed view snapshot (shared by local and LAN)
  private displayedView: ClientMatchView | null = null;

  // Combat & transitions
  private hoverEnemyCoord: GridCoord | null = null;
  private activeTool: TargetTool = 'fire';
  private awaitingLanAction = false;
  private shieldTargetLabel: string | null = null;
  private shieldKey = 0;
  private readonly botTimers = new Set<number>();
  private copyResetTimer: number | null = null;
  private ghostActive = false;

  // LAN / online metadata
  private roomCode = '';
  private joinCodeDraft = '';
  private lanInvite: LanInviteInfo | null = null;
  private lanError: string | null = null;
  private lanBusy = false;
  private copiedLink = false;
  private waitingRematch = false;
  private peerDisconnected = false;
  private peerLeftOpenRoom = false;
  private reconnecting = false;
  private peerReconnecting = false;

  // Stage 2: Quick matchmaking, turn timer & quick emotes
  private matchmakingStartedAt: number | null = null;
  private matchmakingElapsedSec = 0;
  private matchmakingSlow = false;
  private matchmakingTimer: number | null = null;
  private turnDeadlineLocalMs: number | null = null;
  private turnSecondsLeft: number | null = null;
  private turnCountdownTimer: number | null = null;
  private turnNotice: string | null = null;
  private turnNoticeTimer: number | null = null;
  private forfeitOutcome: 'won' | 'lost' | null = null;
  private emotePopoverOpen = false;
  private emoteCooldownActive = false;
  private emoteCooldownTimer: number | null = null;
  private activeEmote: { side: 'self' | 'enemy'; text: string; key: number } | null = null;
  private activeEmoteTimer: number | null = null;
  private emoteSeq = 0;

  // Stage 3 & 4: Daily Prism, cloud progression, themes, sync code & global leaderboards
  private profile: PlayerProfile = loadPlayerProfile();
  private profileOpen = false;
  private profileTab: ProfileModalTab = 'profile';
  private nicknameDraft = this.profile.nickname ?? '';
  private nicknameBusy = false;
  private nicknameStatus: { kind: 'ok' | 'err'; text: string } | null = null;
  private nicknamePromptState: NicknamePromptState = loadNicknamePromptState();
  private nicknamePromptOpen = false;
  private syncCodeRevealed = false;
  private syncCodeCopied = false;
  private syncCodeCopyTimer: number | null = null;
  private syncCodeDraft = '';
  private syncBusy = false;
  private syncStatus: { kind: 'ok' | 'err'; text: string } | null = null;
  private leaderboardLoading = false;
  private leaderboardData: LeaderboardData | null = null;
  private opponentCallsign: string | null = null;
  private eloDelta: { delta: number; after: number } | null = null;
  private dailyDateKey = getLocalDateKey();
  private isDailyMatch = false;
  private matchOutcomeRecorded = false;
  private newlyUnlockedThemes: ArenaThemeId[] = [];
  private copiedResultCard = false;
  private copyResultTimer: number | null = null;

  constructor(
    private readonly stageEl: HTMLElement,
    popupsEl: HTMLElement,
    hudEl: HTMLElement,
  ) {
    const t = DICTIONARIES[this.locale];
    document.documentElement.lang = this.locale;
    this.stageEl.setAttribute('aria-label', t.stageAriaLabel);

    this.arena = new ArenaScene(
      stageEl,
      popupsEl,
      {
        onCellHover: (side, coord) => this.handleCellHover(side, coord),
        onCellClick: (side, coord) => this.handleCellClick(side, coord),
        onCellRightClick: (side, coord) => this.handleCellRightClick(side, coord),
        onPlacementDragStart: (coord) => this.placement.startBoardDrag(coord),
        onPlacementDragEnd: (coord) => this.placement.endDrag(coord),
        onPlacementDragRotate: () => this.placement.rotateActive(false),
        onTraySelect: (type, slotId) => this.placement.selectBlueprint(type, slotId),
        onTrayDragStart: (type, slotId) => this.placement.startTrayDrag(type, slotId),
        onZoomChange: (zoom) => {
          const rounded = Math.round(zoom * 100) / 100;
          if (rounded !== this.zoomLevel) {
            this.zoomLevel = rounded;
            this.hud.patchZoom(rounded);
          }
        },
      },
      { tray: t.placementTrayCaption },
    );
    this.applyArenaTheme(this.profile.selectedTheme);

    this.placement = new PlacementController(
      this.arena,
      this.sound,
      () => this.screen === 'placement' && !this.isWaitingLanFleet() && !this.peerLeftOpenRoom,
      () => this.renderHud(),
    );

    this.battle = new BattleDirector(this.arena, this.sound, {
      getLocale: () => this.locale,
      getDisplayedView: () => this.displayedView,
      setDisplayedView: (view) => {
        this.displayedView = view;
      },
      isActiveSession: () => this.screen !== 'lobby' && !this.peerDisconnected && !this.peerLeftOpenRoom,
      syncSceneFromView: (view, immediate) => this.syncSceneFromView(view, immediate),
      onRenderHud: () => this.renderHud(),
      onResolutionComplete: (result, resolvedView) => this.finalizeResolution(result, resolvedView),
    });

    this.hud = new HudView(hudEl, {
      onToggleLocale: () => this.toggleLocale(),
      onSetLocale: (locale) => this.setLocale(locale),
      onSetQuality: (preset) => this.setQuality(preset),
      onSetCameraView: (mode) => {
        this.arena.setCameraViewMode(mode);
        this.renderHud();
      },
      onToggleCameraView: () => {
        this.arena.toggleCameraViewMode();
        this.renderHud();
      },
      onToggleSettings: () => {
        this.settingsOpen = !this.settingsOpen;
        if (this.settingsOpen) {
          this.fleetPopoverSide = null;
          this.emotePopoverOpen = false;
        }
        this.renderHud();
      },
      onToggleFleetPopover: (side) => {
        this.fleetPopoverSide = this.fleetPopoverSide === side ? null : side;
        if (this.fleetPopoverSide) {
          this.settingsOpen = false;
          this.emotePopoverOpen = false;
        }
        this.renderHud();
      },
      onClosePopovers: () => {
        if (!this.settingsOpen && this.fleetPopoverSide === null && !this.emotePopoverOpen) return;
        this.settingsOpen = false;
        this.fleetPopoverSide = null;
        this.emotePopoverOpen = false;
        this.renderHud();
      },
      onZoomIn: () => {
        this.zoomLevel = this.arena.zoomIn();
        this.hud.patchZoom(this.zoomLevel);
      },
      onZoomOut: () => {
        this.zoomLevel = this.arena.zoomOut();
        this.hud.patchZoom(this.zoomLevel);
      },
      onZoomReset: () => {
        this.zoomLevel = this.arena.resetZoom();
        this.hud.patchZoom(this.zoomLevel);
      },
      onToggleMute: () => {
        this.sound.toggleMute();
        this.renderHud();
      },
      onLeaveToLobby: () => this.requestLeaveToLobby(),
      onConfirmLeave: () => this.returnToLobby(),
      onCancelLeave: () => {
        if (!this.leaveConfirmOpen) return;
        this.leaveConfirmOpen = false;
        this.renderHud();
      },
      onSetBotDifficulty: (difficulty) => {
        this.botDifficulty = difficulty;
        saveBotDifficulty(difficulty);
        this.renderHud();
      },
      onOpenAi: () => {
        this.sound.unlock();
        this.profileOpen = false;
        this.screen = 'ai-setup';
        this.renderHud();
      },
      onStartAi: () => this.startLocalMatch('ai'),
      onStartDaily: () => this.startDailyMatch(),
      onOpenHotseat: () => {
        this.sound.unlock();
        this.profileOpen = false;
        this.screen = 'hotseat-setup';
        this.renderHud();
      },
      onStartHotseat: () => this.startLocalMatch('hotseat'),
      onOpenLan: () => this.openLanSetup(),
      onToggleProfile: () => {
        this.profileOpen = !this.profileOpen;
        if (this.profileOpen) {
          this.settingsOpen = false;
          this.fleetPopoverSide = null;
          this.dailyDateKey = getLocalDateKey();
          this.nicknameDraft = this.profile.nickname ?? '';
          this.nicknameStatus = null;
          this.syncStatus = null;
          this.syncCodeRevealed = false;
          if (!this.profile.syncCode) {
            void this.syncProfileInBackground();
          }
          if (this.profileTab !== 'profile') {
            void this.loadLeaderboardTab(this.profileTab);
          }
        }
        this.renderHud();
      },
      onSetProfileTab: (tab) => {
        if (this.profileTab === tab) return;
        this.profileTab = tab;
        this.renderHud();
        if (tab !== 'profile') {
          void this.loadLeaderboardTab(tab);
        }
      },
      onNicknameInput: (value) => {
        this.nicknameDraft = value;
        if (this.nicknameStatus) {
          this.nicknameStatus = null;
          this.renderHud();
        }
      },
      onSaveNickname: (nickname) => void this.saveCloudNickname(nickname),
      onDismissNicknamePrompt: () => {
        this.dismissNicknamePrompt(true);
      },
      onToggleRevealSyncCode: () => {
        this.syncCodeRevealed = !this.syncCodeRevealed;
        this.renderHud();
      },
      onCopySyncCode: () => void this.copyOwnSyncCode(),
      onSyncCodeInput: (value) => {
        this.syncCodeDraft = value;
        if (this.syncStatus) {
          this.syncStatus = null;
          this.renderHud();
        }
      },
      onLinkSyncCode: (code) => void this.restoreFromSyncCode(code),
      onSelectTheme: (themeId) => this.selectArenaTheme(themeId),
      onShareResultCard: () => void this.shareResultCard(),
      onToggleOverdrive: (enabled) => {
        this.overdriveEnabled = enabled;
        this.renderHud();
      },
      onToggleQuickBattle: (enabled) => {
        this.quickBattle = enabled;
        this.renderHud();
      },
      onLanCreate: () => void this.createLanRoom(),
      onLanJoin: (code) => void this.joinLanRoom(code),
      onQuickMatch: () => void this.startQuickMatch(),
      onCancelQuickMatch: () => this.cancelQuickMatch(),
      onMatchmakingFallbackBot: () => this.fallbackMatchmakingToBot(),
      onJoinCodeInput: (value) => {
        const hadError = this.lanError !== null;
        this.joinCodeDraft = value;
        this.lanError = null;
        if (hadError) this.renderHud();
      },
      onCopyInvite: () => void this.copyInviteLink(),
      onShareInvite: () => void this.shareInviteLink(),
      onToggleEmotes: () => {
        this.emotePopoverOpen = !this.emotePopoverOpen;
        if (this.emotePopoverOpen) {
          this.settingsOpen = false;
          this.fleetPopoverSide = null;
        }
        this.renderHud();
      },
      onSendEmote: (emoteId) => this.sendQuickEmote(emoteId),
      onSelectBlueprint: (type) => this.placement.selectBlueprint(type),
      onDragBlueprintStart: (type) => this.placement.startTrayDrag(type),
      onRotate: () => this.placement.rotateActive(false),
      onRandomize: () => this.placement.randomize(),
      onClearFleet: () => this.placement.clear(),
      onConfirmFleet: () => this.confirmDraftFleet(),
      onContinueHandoff: () => this.continueAfterHandoff(),
      onRevealShieldNow: () => this.finishPrivacyShield(),
      onSelectTool: (tool) => {
        this.sound.unlock();
        const nextTool = this.activeTool === tool && tool !== 'fire' ? 'fire' : tool;
        if (nextTool !== this.activeTool) {
          this.sound.playRotate();
        }
        this.activeTool = nextTool;
        this.refreshEnemyHover();
        this.renderHud();
      },
      onRematch: () => this.requestRematch(),
    });

    this.lan = new LanClient((ev) => this.handleLanEvent(ev));
    this.lan.setPlayerId(this.profile.playerId);
    void this.syncProfileInBackground();

    window.addEventListener('pointerdown', this.unlockAudioOnce, { passive: true, capture: true });
    window.addEventListener('touchstart', this.unlockAudioOnce, { passive: true, capture: true });
    window.addEventListener('touchend', this.unlockAudioOnce, { passive: true, capture: true });
    window.addEventListener('click', this.unlockAudioOnce, { passive: true, capture: true });
    window.addEventListener('pageshow', this.onVisibilityChange);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    window.addEventListener('pointerup', this.requestGyroPermissionOnce, { once: true, passive: true });
    window.addEventListener('keydown', this.onKeyDown);
    document.addEventListener('pointerover', this.onUiPointerOver);
    document.addEventListener('click', this.onUiClick);
    document.addEventListener('gesturestart', this.preventBrowserZoom, { passive: false });
    document.addEventListener('gesturechange', this.preventBrowserZoom, { passive: false });
    document.addEventListener('dblclick', this.preventBrowserZoom, { passive: false });

    this.renderHud();

    // Auto-open and join if landed via a room QR link (?room=XXXX)
    const params = new URLSearchParams(window.location.search);
    const roomParam = (params.get('room') ?? '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
    if (roomParam.length === 4) {
      this.joinCodeDraft = roomParam;
      this.openLanSetup();
      void this.joinLanRoom(roomParam);
    }
  }

  private unlockAudioOnce = (): void => {
    this.sound.unlock();
  };

  private onVisibilityChange = (): void => {
    this.sound.onVisibilityChange(document.visibilityState === 'visible');
  };

  private requestGyroPermissionOnce = (): void => {
    const devOri = window.DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<string>;
    } | undefined;
    if (devOri && typeof devOri.requestPermission === 'function') {
      void devOri.requestPermission().catch(() => undefined);
    }
  };

  private onUiPointerOver = (e: PointerEvent): void => {
    const target = e.target;
    if (!(target instanceof Element)) return;
    const btn = target.closest('.btn:not(:disabled), .mode-btn:not(:disabled), .icon-btn:not(:disabled), .seg-btn:not(:disabled)');
    if (!btn) return;
    if (e.relatedTarget instanceof Node && btn.contains(e.relatedTarget)) return;
    this.sound.playUiHover();
  };

  private onUiClick = (e: MouseEvent): void => {
    const target = e.target;
    if (!(target instanceof Element)) return;
    if (target.closest('.btn:not(:disabled), .mode-btn:not(:disabled), .icon-btn:not(:disabled), .seg-btn:not(:disabled), .toggle-row')) {
      this.sound.playUiClick();
    }
  };

  private preventBrowserZoom = (e: Event): void => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    e.preventDefault();
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    this.sound.unlock();

    if (e.code === 'KeyM') {
      this.sound.toggleMute();
      this.renderHud();
      return;
    }

    if (e.code === 'KeyV' && (this.screen === 'placement' || (this.screen === 'battle' && this.shieldTargetLabel === null))) {
      this.arena.toggleCameraViewMode();
      this.sound.playUiClick();
      this.renderHud();
      return;
    }

    if (e.code === 'Escape' && this.leaveConfirmOpen) {
      this.leaveConfirmOpen = false;
      this.renderHud();
      return;
    }

    if (e.code === 'Escape' && (this.settingsOpen || this.fleetPopoverSide !== null)) {
      this.settingsOpen = false;
      this.fleetPopoverSide = null;
      this.renderHud();
      return;
    }

    if (this.screen === 'placement' && (e.code === 'KeyR' || e.code === 'Space')) {
      e.preventDefault();
      this.placement.rotateActive(true);
    } else if (this.screen === 'battle') {
      if (e.code === 'Escape' && this.activeTool !== 'fire') {
        this.activeTool = 'fire';
        this.refreshEnemyHover();
        this.renderHud();
        return;
      }
      if ((e.code === 'Digit1' || e.code === 'Digit2') && this.canCurrentViewerAct()) {
        const view = this.displayedView;
        if (view?.config.overdriveEnabled && view.self.overdrive >= OVERDRIVE_MAX) {
          const desired: TargetTool = e.code === 'Digit1' ? 'scan' : 'ricochet';
          this.activeTool = this.activeTool === desired ? 'fire' : desired;
          this.sound.playRotate();
          this.refreshEnemyHover();
          this.renderHud();
          return;
        }
      }
    }

    if (this.screen === 'placement' || (this.screen === 'battle' && this.shieldTargetLabel === null)) {
      if (e.key === '+' || e.key === '=') {
        this.zoomLevel = this.arena.zoomIn();
        this.hud.patchZoom(this.zoomLevel);
      } else if (e.key === '-') {
        this.zoomLevel = this.arena.zoomOut();
        this.hud.patchZoom(this.zoomLevel);
      } else if (e.key === '0') {
        this.zoomLevel = this.arena.resetZoom();
        this.hud.patchZoom(this.zoomLevel);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        this.arena.panBy(-1.4, 0);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        this.arena.panBy(1.4, 0);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        this.arena.panBy(0, -1.4);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        this.arena.panBy(0, 1.4);
      }
    }
  };

  private clearTimers(): void {
    this.battle.clear();
    for (const id of this.botTimers) {
      window.clearTimeout(id);
    }
    this.botTimers.clear();
    if (this.copyResetTimer !== null) {
      window.clearTimeout(this.copyResetTimer);
      this.copyResetTimer = null;
    }
    this.stopMatchmakingTimers();
    this.clearTurnCountdown();
    if (this.turnNoticeTimer !== null) {
      window.clearTimeout(this.turnNoticeTimer);
      this.turnNoticeTimer = null;
    }
    if (this.emoteCooldownTimer !== null) {
      window.clearTimeout(this.emoteCooldownTimer);
      this.emoteCooldownTimer = null;
    }
    if (this.activeEmoteTimer !== null) {
      window.clearTimeout(this.activeEmoteTimer);
      this.activeEmoteTimer = null;
    }
    if (this.copyResultTimer !== null) {
      window.clearTimeout(this.copyResultTimer);
      this.copyResultTimer = null;
    }
    if (this.syncCodeCopyTimer !== null) {
      window.clearTimeout(this.syncCodeCopyTimer);
      this.syncCodeCopyTimer = null;
    }
  }

  private async syncProfileInBackground(): Promise<void> {
    const synced = await syncCloudProfile(this.profile);
    if (!synced || synced.playerId !== this.profile.playerId) return;
    this.profile = synced;
    savePlayerProfile(this.profile);
    if (!this.nicknameDraft && synced.nickname) {
      this.nicknameDraft = synced.nickname;
    }
    if (this.profileOpen) {
      this.renderHud();
    }
  }

  private dismissNicknamePrompt(shouldRender: boolean): void {
    this.nicknamePromptOpen = false;
    if (this.nicknamePromptState === 'unseen') {
      this.nicknamePromptState = 'dismissed';
      saveNicknamePromptState('dismissed');
    }
    if (shouldRender) {
      this.renderHud();
    }
  }

  private async saveCloudNickname(rawNickname: string): Promise<void> {
    const t = DICTIONARIES[this.locale];
    const previousNickname = this.profile.nickname;
    this.nicknameDraft = rawNickname;
    this.nicknameBusy = true;
    this.nicknameStatus = null;
    this.renderHud();

    const res = await claimCloudNickname(this.profile.playerId, rawNickname);
    this.nicknameBusy = false;
    if (res.ok) {
      this.profile = res.profile;
      this.nicknameDraft = res.profile.nickname ?? rawNickname.trim();
      this.nicknamePromptOpen = false;
      this.nicknamePromptState = 'completed';
      saveNicknamePromptState('completed');
      this.leaderboardData = null;
      savePlayerProfile(this.profile);
      const changed = Boolean(previousNickname && previousNickname !== res.profile.nickname);
      this.nicknameStatus = { kind: 'ok', text: changed ? t.nicknameChanged : t.nicknameSaved };
      this.sound.playConfirm();
    } else {
      const msg =
        res.reason === 'nickname-taken'
          ? t.nicknameErrorTaken
          : res.reason === 'nickname-too-short'
            ? t.nicknameErrorTooShort
            : res.reason === 'nickname-too-long'
              ? t.nicknameErrorTooLong
              : res.reason === 'nickname-invalid'
                ? t.nicknameErrorInvalid
                : t.nicknameErrorNetwork;
      this.nicknameStatus = { kind: 'err', text: msg };
      this.sound.playReject();
    }
    this.renderHud();
  }

  private async copyOwnSyncCode(): Promise<void> {
    if (!this.profile.syncCode) return;
    const ok = await copyTextToClipboard(this.profile.syncCode);
    if (!ok) return;
    this.syncCodeCopied = true;
    this.renderHud();
    if (this.syncCodeCopyTimer !== null) window.clearTimeout(this.syncCodeCopyTimer);
    this.syncCodeCopyTimer = window.setTimeout(() => {
      this.syncCodeCopyTimer = null;
      this.syncCodeCopied = false;
      this.renderHud();
    }, 1800);
  }

  private async restoreFromSyncCode(code: string): Promise<void> {
    const t = DICTIONARIES[this.locale];
    this.syncBusy = true;
    this.syncStatus = null;
    this.renderHud();

    const res = await linkCloudProfile(code);
    this.syncBusy = false;
    if (res.ok) {
      this.profile = res.profile;
      savePlayerProfile(this.profile);
      this.lan.setPlayerId(this.profile.playerId);
      this.nicknameDraft = this.profile.nickname ?? '';
      this.nicknameStatus = null;
      if (this.profile.nickname) {
        this.nicknamePromptOpen = false;
        this.nicknamePromptState = 'completed';
        saveNicknamePromptState('completed');
      }
      this.syncCodeDraft = '';
      this.syncCodeRevealed = false;
      this.applyArenaTheme(this.profile.selectedTheme);
      this.syncStatus = { kind: 'ok', text: t.syncRestored };
      this.sound.playConfirm();
    } else {
      const msg =
        res.reason === 'sync-code-not-found'
          ? t.syncErrorNotFound
          : res.reason === 'sync-code-invalid'
            ? t.syncErrorInvalid
            : t.nicknameErrorNetwork;
      this.syncStatus = { kind: 'err', text: msg };
      this.sound.playReject();
    }
    this.renderHud();
  }

  private async loadLeaderboardTab(tab: 'daily' | 'elo'): Promise<void> {
    this.leaderboardLoading = true;
    this.renderHud();
    const data = await fetchCloudLeaderboard(tab, this.dailyDateKey, this.profile.playerId);
    if (this.profileTab !== tab) return;
    this.leaderboardLoading = false;
    this.leaderboardData = data;
    this.renderHud();
  }

  private applyArenaTheme(themeId: ArenaThemeId): void {
    const spec = getArenaTheme(themeId);
    if (themeId === 'cyber') {
      delete document.documentElement.dataset.theme;
    } else {
      document.documentElement.dataset.theme = themeId;
    }
    const themeMeta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (themeMeta) {
      themeMeta.content = spec.chromeColor;
    }
    this.arena.setTheme(spec);
  }

  private selectArenaTheme(themeId: ArenaThemeId): void {
    if (!isThemeUnlocked(this.profile, themeId)) return;
    if (this.profile.selectedTheme === themeId) return;
    this.profile = { ...this.profile, selectedTheme: themeId };
    savePlayerProfile(this.profile);
    this.applyArenaTheme(themeId);
    this.sound.playConfirm();
    this.renderHud();
    void this.syncProfileInBackground();
  }

  private async shareResultCard(): Promise<void> {
    const view = this.displayedView;
    if (!view) return;
    const t = DICTIONARIES[this.locale];
    const won = this.mode === 'hotseat' ? true : view.winner === view.viewerIndex;
    const stats = this.mode === 'hotseat' && view.winner !== view.viewerIndex ? view.enemy.stats : view.self.stats;
    const accuracy = stats.shots > 0 ? Math.round((stats.hits / stats.shots) * 100) : 0;
    const origin = window.location.origin.startsWith('http') ? window.location.origin : '';
    const cardText = buildShareableMatchCard({
      won,
      isDaily: this.isDailyMatch,
      dailyDateKey: this.dailyDateKey,
      shots: stats.shots,
      accuracy,
      maxCombo: stats.maxCombo,
      enemyBoard: view.enemy,
      url: origin || undefined,
      labels: {
        win: t.shareCardWin,
        loss: t.shareCardLoss,
        shotsUnit: t.shareCardShotsUnit,
        comboUnit: t.shareCardComboUnit,
      },
    });

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: 'PRISM STRIKE',
          text: cardText,
        });
        return;
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
      }
    }

    const ok = await copyTextToClipboard(cardText);
    if (!ok) return;
    this.copiedResultCard = true;
    this.renderHud();
    if (this.copyResultTimer !== null) window.clearTimeout(this.copyResultTimer);
    this.copyResultTimer = window.setTimeout(() => {
      this.copyResultTimer = null;
      this.copiedResultCard = false;
      this.renderHud();
    }, 2000);
  }

  private stopMatchmakingTimers(): void {
    if (this.matchmakingTimer !== null) {
      window.clearInterval(this.matchmakingTimer);
      this.matchmakingTimer = null;
    }
    this.matchmakingStartedAt = null;
    this.matchmakingElapsedSec = 0;
    this.matchmakingSlow = false;
  }

  private startMatchmakingTimers(): void {
    this.stopMatchmakingTimers();
    this.matchmakingStartedAt = Date.now();
    this.matchmakingElapsedSec = 0;
    this.matchmakingSlow = false;
    this.matchmakingTimer = window.setInterval(() => {
      if (this.matchmakingStartedAt === null || this.screen !== 'lan-matchmaking') {
        this.stopMatchmakingTimers();
        return;
      }
      const elapsed = Math.max(0, Math.floor((Date.now() - this.matchmakingStartedAt) / 1000));
      this.matchmakingElapsedSec = elapsed;
      if (!this.matchmakingSlow && elapsed >= 15) {
        this.matchmakingSlow = true;
        this.renderHud();
      } else {
        this.hud.patchMatchmakingTimer(elapsed);
      }
    }, 1000);
  }

  private clearTurnCountdown(): void {
    if (this.turnCountdownTimer !== null) {
      window.clearInterval(this.turnCountdownTimer);
      this.turnCountdownTimer = null;
    }
    this.turnDeadlineLocalMs = null;
    this.turnSecondsLeft = null;
  }

  private syncOnlineTurnTimer(turnRemainingMs: number | null | undefined): void {
    if (typeof turnRemainingMs !== 'number' || !Number.isFinite(turnRemainingMs)) {
      this.clearTurnCountdown();
      this.hud.patchTurnTimer(null);
      return;
    }
    this.turnDeadlineLocalMs = Date.now() + Math.max(0, turnRemainingMs);
    const nextSec = Math.max(0, Math.ceil(turnRemainingMs / 1000));
    this.turnSecondsLeft = nextSec;
    this.hud.patchTurnTimer(nextSec);

    if (this.turnCountdownTimer === null) {
      this.turnCountdownTimer = window.setInterval(() => {
        if (this.turnDeadlineLocalMs === null || this.screen !== 'battle') {
          this.clearTurnCountdown();
          this.hud.patchTurnTimer(null);
          return;
        }
        const rem = Math.max(0, this.turnDeadlineLocalMs - Date.now());
        const sec = Math.max(0, Math.ceil(rem / 1000));
        if (sec !== this.turnSecondsLeft) {
          this.turnSecondsLeft = sec;
          this.hud.patchTurnTimer(sec);
        }
      }, 250);
    }
  }

  private showTurnNotice(message: string): void {
    this.turnNotice = message;
    if (this.turnNoticeTimer !== null) window.clearTimeout(this.turnNoticeTimer);
    this.turnNoticeTimer = window.setTimeout(() => {
      this.turnNoticeTimer = null;
      this.turnNotice = null;
      this.renderHud();
    }, 2800);
    this.renderHud();
  }

  private sendQuickEmote(emoteId: QuickEmoteId): void {
    if (this.mode !== 'lan' || this.emoteCooldownActive) return;
    this.sound.unlock();
    this.lan.sendEmote(emoteId);
    this.emotePopoverOpen = false;
    this.emoteCooldownActive = true;
    if (this.emoteCooldownTimer !== null) window.clearTimeout(this.emoteCooldownTimer);
    this.emoteCooldownTimer = window.setTimeout(() => {
      this.emoteCooldownTimer = null;
      this.emoteCooldownActive = false;
      this.renderHud();
    }, 2600);
    this.renderHud();
  }

  private scheduleBotStep(fn: () => void, ms: number): void {
    const id = window.setTimeout(() => {
      this.botTimers.delete(id);
      fn();
    }, ms);
    this.botTimers.add(id);
  }

  private toggleLocale(): void {
    this.setLocale(this.locale === 'uk' ? 'en' : 'uk');
  }

  private setLocale(next: Locale): void {
    if (next === this.locale) return;
    this.locale = next;
    saveLocale(this.locale);
    document.documentElement.lang = this.locale;
    const t = DICTIONARIES[this.locale];
    this.stageEl.setAttribute('aria-label', t.stageAriaLabel);
    this.arena.setTrayCaption(t.placementTrayCaption);
    this.renderHud();
  }

  private setQuality(preset: QualityPreset): void {
    this.arena.setQualityPreset(preset);
    this.renderHud();
  }

  private requestLeaveToLobby(): void {
    const needsConfirm =
      this.screen === 'battle' ||
      this.screen === 'handoff' ||
      (this.screen === 'placement' && (this.mode === 'lan' || this.placement.draftFleet.length > 0));
    if (needsConfirm && !this.peerDisconnected && !this.peerLeftOpenRoom) {
      this.leaveConfirmOpen = true;
      this.settingsOpen = false;
      this.fleetPopoverSide = null;
      this.renderHud();
      return;
    }
    this.returnToLobby();
  }

  private returnToLobby(): void {
    this.clearTimers();
    this.lan.disconnect();
    this.localMatch = null;
    this.displayedView = null;
    this.awaitingLanAction = false;
    this.placement.cancelDrag();
    this.shieldTargetLabel = null;
    this.roomCode = '';
    this.lanInvite = null;
    this.lanError = null;
    this.lanBusy = false;
    this.copiedLink = false;
    this.waitingRematch = false;
    this.peerDisconnected = false;
    this.peerLeftOpenRoom = false;
    this.reconnecting = false;
    this.peerReconnecting = false;
    this.ghostActive = false;
    this.leaveConfirmOpen = false;
    this.activeTool = 'fire';
    this.settingsOpen = false;
    this.fleetPopoverSide = null;
    this.emotePopoverOpen = false;
    this.emoteCooldownActive = false;
    this.activeEmote = null;
    this.turnNotice = null;
    this.forfeitOutcome = null;
    this.isDailyMatch = false;
    this.matchOutcomeRecorded = false;
    this.newlyUnlockedThemes = [];
    this.copiedResultCard = false;
    this.profileOpen = false;
    if (this.nicknamePromptOpen) {
      this.dismissNicknamePrompt(false);
    }
    this.opponentCallsign = null;
    this.eloDelta = null;
    this.dailyDateKey = getLocalDateKey();
    this.screen = 'lobby';
    this.sound.setPulseState(false, 0);
    this.arena.setOpponentGhostCursor(null);
    this.arena.clearHovers();
    this.arena.setFocusMode('lobby');
    this.zoomLevel = this.arena.getZoom();
    this.arena.showLobbyShowcase();
    this.cleanUrlRoomParam();
    this.renderHud();
  }

  private cleanUrlRoomParam(): void {
    const url = new URL(window.location.href);
    if (url.searchParams.has('room')) {
      url.searchParams.delete('room');
      window.history.replaceState({}, '', url.pathname + url.search);
    }
  }

  private startLocalMatch(mode: 'ai' | 'hotseat'): void {
    this.sound.unlock();
    this.clearTimers();
    this.mode = mode;
    this.isDailyMatch = false;
    this.matchOutcomeRecorded = false;
    this.newlyUnlockedThemes = [];
    this.copiedResultCard = false;
    this.profileOpen = false;
    this.localMatch = createMatchState({
      mode,
      overdriveEnabled: this.overdriveEnabled,
      quickBattle: mode === 'hotseat' && this.quickBattle,
    });
    if (mode === 'ai') {
      setPlayerFleet(this.localMatch, 1, generateRandomFleet());
    }
    this.localViewer = 0;
    this.beginPlacement(0);
  }

  private startDailyMatch(): void {
    this.sound.unlock();
    this.clearTimers();
    this.dailyDateKey = getLocalDateKey();
    this.mode = 'ai';
    this.isDailyMatch = true;
    this.matchOutcomeRecorded = false;
    this.newlyUnlockedThemes = [];
    this.copiedResultCard = false;
    this.profileOpen = false;
    this.botDifficulty = 'operator';
    this.localMatch = createMatchState({
      mode: 'ai',
      overdriveEnabled: true,
      quickBattle: false,
    });
    setPlayerFleet(this.localMatch, 1, generateDailyFleet(this.dailyDateKey));
    this.localViewer = 0;
    this.beginPlacement(0);
  }

  private beginPlacement(player: PlayerIndex): void {
    this.matchOutcomeRecorded = false;
    this.newlyUnlockedThemes = [];
    this.copiedResultCard = false;
    this.eloDelta = null;
    this.screen = 'placement';
    this.sound.setMusicLevel(0.65);
    this.sound.setPulseState(false, 0);
    this.arena.setFocusMode('placement');
    this.placement.reset(player);
    this.renderHud();
  }

  private openLanSetup(): void {
    this.sound.unlock();
    this.clearTimers();
    this.lan.disconnect();
    this.mode = 'lan';
    this.lanError = null;
    this.lanBusy = false;
    this.roomCode = '';
    this.lanInvite = null;
    this.peerDisconnected = false;
    this.peerLeftOpenRoom = false;
    this.reconnecting = false;
    this.peerReconnecting = false;
    this.forfeitOutcome = null;
    this.turnNotice = null;
    this.activeEmote = null;
    this.emotePopoverOpen = false;
    this.screen = 'lan-setup';
    this.arena.setFocusMode('lobby');
    this.renderHud();
  }

  private async startQuickMatch(): Promise<void> {
    this.sound.unlock();
    this.lanBusy = true;
    this.lanError = null;
    this.forfeitOutcome = null;
    this.renderHud();
    try {
      await this.lan.quickMatch(this.overdriveEnabled);
    } catch {
      this.lanBusy = false;
      this.lanError = DICTIONARIES[this.locale].lanErrorConnect;
      this.renderHud();
    }
  }

  private cancelQuickMatch(): void {
    this.stopMatchmakingTimers();
    this.lan.disconnect();
    this.lanBusy = false;
    this.screen = 'lan-setup';
    this.renderHud();
  }

  private fallbackMatchmakingToBot(): void {
    this.stopMatchmakingTimers();
    this.lan.disconnect();
    this.lanBusy = false;
    this.botDifficulty = 'operator';
    saveBotDifficulty('operator');
    this.startLocalMatch('ai');
  }

  private async createLanRoom(): Promise<void> {
    this.lanBusy = true;
    this.lanError = null;
    this.renderHud();
    try {
      await this.lan.createRoom(this.overdriveEnabled);
    } catch {
      this.lanBusy = false;
      this.lanError = DICTIONARIES[this.locale].lanErrorConnect;
      this.renderHud();
    }
  }

  private async joinLanRoom(code: string): Promise<void> {
    const clean = code.trim().toUpperCase();
    if (clean.length !== 4) return;
    this.lanBusy = true;
    this.lanError = null;
    this.renderHud();
    try {
      await this.lan.joinRoom(clean);
    } catch {
      this.lanBusy = false;
      this.lanError = DICTIONARIES[this.locale].lanErrorConnect;
      this.renderHud();
    }
  }

  private async copyInviteLink(): Promise<void> {
    const url = this.lanInvite?.roomUrl ?? `${window.location.origin}/?room=${this.roomCode}`;
    const ok = await copyTextToClipboard(url);
    if (!ok) return;
    this.copiedLink = true;
    this.renderHud();
    if (this.copyResetTimer !== null) window.clearTimeout(this.copyResetTimer);
    this.copyResetTimer = window.setTimeout(() => {
      this.copyResetTimer = null;
      this.copiedLink = false;
      this.renderHud();
    }, 1800);
  }

  private async shareInviteLink(): Promise<void> {
    const url = this.lanInvite?.roomUrl ?? `${window.location.origin}/?room=${this.roomCode}`;
    const t = DICTIONARIES[this.locale];
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: t.shareInviteTitle,
          text: t.shareInviteText(this.roomCode),
          url,
        });
        return;
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
      }
    }
    await this.copyInviteLink();
  }

  private mapLanError(reason: string): string {
    const t = DICTIONARIES[this.locale];
    if (reason === 'room-not-found') return t.lanErrorRoomNotFound;
    if (reason === 'room-full') return t.lanErrorRoomFull;
    if (reason === 'room-expired') return t.lanErrorRoomExpired;
    return t.lanErrorGeneric;
  }

  private handleLanEvent(event: LanServerEvent): void {
    if (event.type === 'queue_waiting') {
      this.lanBusy = false;
      this.lanError = null;
      this.overdriveEnabled = event.overdriveEnabled;
      this.screen = 'lan-matchmaking';
      this.startMatchmakingTimers();
      this.renderHud();
      return;
    }

    if (event.type === 'match_found') {
      this.stopMatchmakingTimers();
      this.roomCode = event.code;
      this.overdriveEnabled = event.overdriveEnabled;
      this.lanBusy = false;
      this.forfeitOutcome = null;
      this.sound.playConfirm();
      this.renderHud();
      return;
    }

    if (event.type === 'room_created') {
      this.roomCode = event.code;
      this.overdriveEnabled = event.overdriveEnabled;
      this.lanBusy = false;
      this.screen = 'lan-waiting';
      this.renderHud();
      void fetchLanInvite(event.code)
        .then((info) => {
          if (this.roomCode === event.code) {
            this.lanInvite = info;
            this.renderHud();
          }
        })
        .catch(() => undefined);
      return;
    }

    if (event.type === 'room_joined') {
      this.roomCode = event.code;
      this.overdriveEnabled = event.overdriveEnabled;
      this.lanBusy = false;
      this.peerLeftOpenRoom = false;
      this.peerDisconnected = false;
      this.cleanUrlRoomParam();
      void fetchLanInvite(event.code)
        .then((info) => {
          if (this.roomCode === event.code) {
            this.lanInvite = info;
          }
        })
        .catch(() => undefined);
      return;
    }

    if (event.type === 'peer_joined') {
      const wasOpenWaiting = this.peerLeftOpenRoom || this.peerReconnecting;
      this.peerLeftOpenRoom = false;
      this.peerReconnecting = false;
      this.peerDisconnected = false;
      if (wasOpenWaiting) {
        this.sound.playConfirm();
      }
      this.renderHud();
      return;
    }

    if (event.type === 'reconnecting') {
      this.reconnecting = true;
      this.awaitingLanAction = false;
      this.renderHud();
      return;
    }

    if (event.type === 'reconnected' || event.type === 'room_resumed') {
      this.stopMatchmakingTimers();
      this.reconnecting = false;
      if (event.type === 'room_resumed') {
        this.roomCode = event.code;
        this.overdriveEnabled = event.overdriveEnabled;
        this.lanBusy = false;
      }
      this.renderHud();
      return;
    }

    if (event.type === 'peer_reconnecting') {
      this.peerReconnecting = true;
      this.ghostActive = false;
      this.arena.setOpponentGhostCursor(null);
      this.renderHud();
      return;
    }

    if (event.type === 'peer_reconnected') {
      this.peerReconnecting = false;
      this.peerLeftOpenRoom = false;
      this.renderHud();
      return;
    }

    if (event.type === 'error') {
      this.lanBusy = false;
      this.awaitingLanAction = false;
      if (event.reason === 'room-expired') {
        this.stopMatchmakingTimers();
        this.clearTurnCountdown();
        this.lanError = this.mapLanError(event.reason);
        this.screen = 'lan-setup';
        this.roomCode = '';
        this.lanInvite = null;
        this.peerDisconnected = false;
        this.peerLeftOpenRoom = false;
      } else if (this.screen === 'lan-setup' || this.screen === 'lan-waiting' || this.screen === 'lan-matchmaking') {
        this.stopMatchmakingTimers();
        if (this.screen === 'lan-matchmaking') this.screen = 'lan-setup';
        this.lanError = this.mapLanError(event.reason);
      }
      this.renderHud();
      return;
    }

    if (event.type === 'peer_left') {
      this.clearTimers();
      this.awaitingLanAction = false;
      this.peerReconnecting = false;
      this.peerLeftOpenRoom = true;
      this.ghostActive = false;
      this.arena.setOpponentGhostCursor(null);
      this.sound.setPulseState(false, 0);
      if (this.roomCode && !this.lanInvite) {
        void fetchLanInvite(this.roomCode)
          .then((info) => {
            if (this.roomCode === event.code) {
              this.lanInvite = info;
              this.renderHud();
            }
          })
          .catch(() => undefined);
      }
      this.renderHud();
      return;
    }

    if (event.type === 'disconnected') {
      this.clearTimers();
      this.awaitingLanAction = false;
      this.reconnecting = false;
      this.peerReconnecting = false;
      this.peerLeftOpenRoom = false;
      this.peerDisconnected = true;
      this.ghostActive = false;
      this.arena.setOpponentGhostCursor(null);
      this.sound.setPulseState(false, 0);
      if (this.screen === 'lan-waiting' || this.screen === 'placement') {
        this.screen = 'battle';
      }
      this.renderHud();
      return;
    }

    if (event.type === 'ghost_cursor') {
      const nextGhost = event.coord !== null && this.screen === 'battle';
      this.arena.setOpponentGhostCursor(event.coord);
      if (nextGhost !== this.ghostActive) {
        this.ghostActive = nextGhost;
        this.renderHud();
      }
      return;
    }

    if (event.type === 'rematch_requested') {
      this.renderHud();
      return;
    }

    if (event.type === 'emote') {
      const t = DICTIONARIES[this.locale];
      const viewerIdx = this.displayedView?.viewerIndex ?? 0;
      const side: 'self' | 'enemy' = event.fromPlayer === viewerIdx ? 'self' : 'enemy';
      this.emoteSeq += 1;
      this.activeEmote = {
        side,
        text: t.emoteLabels[event.emoteId],
        key: this.emoteSeq,
      };
      if (side === 'enemy') {
        this.sound.playTurn();
      } else {
        this.sound.playPick();
      }
      if (this.activeEmoteTimer !== null) window.clearTimeout(this.activeEmoteTimer);
      this.activeEmoteTimer = window.setTimeout(() => {
        this.activeEmoteTimer = null;
        this.activeEmote = null;
        this.renderHud();
      }, 2600);
      this.renderHud();
      return;
    }

    if (event.type === 'turn_timeout') {
      this.awaitingLanAction = false;
      this.ghostActive = false;
      this.arena.setOpponentGhostCursor(null);
      this.clearTurnCountdown();
      this.displayedView = event.state;
      if (event.forfeited) {
        this.forfeitOutcome = event.playerIndex === event.state.viewerIndex ? 'lost' : 'won';
        this.enterFinishedView(event.state);
      }
      return;
    }

    if (event.type === 'elo_updated') {
      this.eloDelta = { delta: event.delta, after: event.after };
      this.profile = { ...this.profile, elo: event.after };
      savePlayerProfile(this.profile);
      this.renderHud();
      return;
    }

    if (event.type === 'state') {
      this.stopMatchmakingTimers();
      const prevPhase = this.displayedView?.phase;
      this.displayedView = event.state;
      this.waitingRematch = false;
      if (event.opponentName !== undefined) {
        this.opponentCallsign = event.opponentName;
      }
      if (event.connectedCount >= 2) {
        this.peerLeftOpenRoom = false;
        this.peerReconnecting = false;
        this.peerDisconnected = false;
      }

      if (event.state.phase === 'placement') {
        this.forfeitOutcome = null;
        this.clearTurnCountdown();
        if (this.screen !== 'placement' || prevPhase === 'finished') {
          this.beginPlacement(event.state.viewerIndex);
          if (event.state.self.ready && event.state.self.resonators.length > 0) {
            this.arena.syncPlacementBoard(event.state.self.resonators, true);
          }
        } else {
          this.renderHud();
        }
        return;
      }

      if (event.state.phase === 'battle') {
        this.forfeitOutcome = null;
        this.enterBattleView(event.state, true);
        this.syncOnlineTurnTimer(event.turnRemainingMs);
      } else {
        this.clearTurnCountdown();
        this.enterFinishedView(event.state);
      }
      return;
    }

    if (event.type === 'action_resolved') {
      this.awaitingLanAction = false;
      this.ghostActive = false;
      this.arena.setOpponentGhostCursor(null);
      if (event.state.phase === 'battle') {
        this.syncOnlineTurnTimer(event.turnRemainingMs);
      } else {
        this.clearTurnCountdown();
      }
      if (event.autoFired) {
        this.sound.playReject();
        this.showTurnNotice(DICTIONARIES[this.locale].turnAutoFireNotice);
      }
      this.battle.enqueue({ result: event.result, nextView: event.state });
    }
  }

  private confirmDraftFleet(): void {
    if (!this.placement.isComplete()) return;
    this.sound.unlock();
    this.sound.playConfirm();

    if (this.mode === 'lan') {
      this.lan.submitFleet(cloneFleet(this.placement.draftFleet));
      if (this.displayedView) {
        this.displayedView = {
          ...this.displayedView,
          self: { ...this.displayedView.self, ready: true },
        };
      }
      this.arena.setPlacementPreview(null);
      this.renderHud();
      return;
    }

    if (!this.localMatch) return;
    const res = setPlayerFleet(this.localMatch, this.placement.player, this.placement.draftFleet);
    if (!res.ok) return;

    if (this.mode === 'hotseat' && this.placement.player === 0) {
      this.arena.syncPlacementBoard([], true);
      this.arena.setPlacementPreview(null);
      this.screen = 'handoff';
      this.renderHud();
      return;
    }

    if (this.mode === 'hotseat' && !this.quickBattle) {
      this.localViewer = 0;
      const view = this.computeLocalView(0, true);
      this.displayedView = view;
      this.enterBattleView(view, true, true);
      this.triggerPrivacyShield(0);
      return;
    }

    this.localViewer = 0;
    const view = this.computeLocalView(0);
    this.enterBattleView(view, true);
  }

  private continueAfterHandoff(): void {
    this.sound.unlock();
    this.beginPlacement(1);
  }

  private isWaitingLanFleet(): boolean {
    return this.mode === 'lan' && this.screen === 'placement' && Boolean(this.displayedView?.self.ready);
  }

  // ---------- Pointer Events from 3D Scene ----------

  private handleCellHover(side: BoardSide | null, coord: GridCoord | null): void {
    this.hoverEnemyCoord = side === 'enemy' ? coord : null;

    if (this.screen === 'placement') {
      this.arena.setEnemyTargetHover(null, 'fire');
      if (side === 'self' && coord) {
        this.sound.playHover(coord.row, coord.col);
      }
      this.placement.setHover(side === 'self' ? coord : null);
      return;
    }

    if (this.screen === 'battle') {
      this.arena.setPlacementPreview(null);
      const canAim = this.canCurrentViewerAct();
      if (canAim && side === 'enemy' && coord) {
        this.sound.playHover(coord.row, coord.col);
        this.arena.setEnemyTargetHover(coord, this.activeTool);
        if (this.mode === 'lan') {
          this.lan.sendHover(coord);
        }
      } else {
        this.arena.setEnemyTargetHover(null, 'fire');
        if (this.mode === 'lan') {
          this.lan.sendHover(null);
        }
      }
    }
  }

  private refreshEnemyHover(): void {
    if (this.screen === 'battle' && this.canCurrentViewerAct() && this.hoverEnemyCoord) {
      this.arena.setEnemyTargetHover(this.hoverEnemyCoord, this.activeTool);
    } else {
      this.arena.setEnemyTargetHover(null, 'fire');
    }
  }

  private handleCellClick(side: BoardSide, coord: GridCoord): void {
    this.sound.unlock();
    if (this.screen === 'placement' && side === 'self' && !this.isWaitingLanFleet()) {
      this.placement.handleCellClick(coord);
      return;
    }

    if (this.screen === 'battle' && side === 'enemy' && this.canCurrentViewerAct()) {
      const view = this.displayedView;
      if (!view) return;

      const effCoord = this.activeTool === 'scan' ? clampScanAnchor(coord.row, coord.col) : coord;
      if (this.activeTool !== 'scan' && view.enemy.shots[coordKey(effCoord.row, effCoord.col)] !== undefined) {
        this.sound.playReject();
        return;
      }

      const action: TurnAction =
        this.activeTool === 'scan'
          ? { kind: 'scan', row: effCoord.row, col: effCoord.col }
          : this.activeTool === 'ricochet'
            ? { kind: 'ricochet', row: effCoord.row, col: effCoord.col }
            : { kind: 'fire', row: effCoord.row, col: effCoord.col };
      this.dispatchPlayerAction(action);
    }
  }

  private handleCellRightClick(side: BoardSide, coord: GridCoord): void {
    if (this.screen === 'placement' && side === 'self') {
      this.placement.hoverCoord = coord;
      this.placement.rotateActive(true);
    } else if (this.screen === 'battle' && this.activeTool !== 'fire') {
      this.activeTool = 'fire';
      this.refreshEnemyHover();
      this.renderHud();
    }
  }

  // ---------- Battle State & Transitions ----------

  private canCurrentViewerAct(): boolean {
    if (
      this.screen !== 'battle' ||
      this.battle.isAnimating() ||
      this.awaitingLanAction ||
      this.shieldTargetLabel !== null ||
      this.peerDisconnected ||
      this.peerLeftOpenRoom ||
      this.reconnecting
    ) {
      return false;
    }
    const view = this.displayedView;
    if (!view || view.phase !== 'battle') return false;
    if (this.mode === 'ai' && view.activePlayer === 1) return false;
    return view.activePlayer === view.viewerIndex;
  }

  private computeLocalView(viewer: PlayerIndex, forceHideOwn = false): ClientMatchView {
    const hideOwn = forceHideOwn || (this.mode === 'hotseat' && this.quickBattle && this.localMatch!.phase === 'battle');
    return toClientView(this.localMatch!, viewer, { hideOwnResonators: hideOwn });
  }

  private syncSceneFromView(view: ClientMatchView, immediate = false, forceHideOwn = false): void {
    const selfCloaked = forceHideOwn || (this.mode === 'hotseat' && this.quickBattle && view.phase === 'battle');
    this.arena.syncBattleBoards({
      selfResonators: selfCloaked ? [] : view.self.resonators,
      selfShattered: view.self.shatteredResonators,
      selfShots: view.self.shots,
      selfScans: view.self.scans,
      selfCloaked,
      enemyResonators: view.enemy.resonators,
      enemyShattered: view.enemy.shatteredResonators,
      enemyShots: view.enemy.shots,
      enemyScans: view.enemy.scans,
      isSelfTurn: view.activePlayer === view.viewerIndex,
      immediate,
    });
  }

  private enterBattleView(view: ClientMatchView, immediate = false, forceHideOwn = false): void {
    const wasInBattle = this.screen === 'battle';
    this.screen = 'battle';
    this.displayedView = view;
    this.activeTool = 'fire';
    this.leaveConfirmOpen = false;
    this.arena.setFocusMode(this.mode === 'hotseat' && this.quickBattle ? 'quick-battle' : 'battle');
    this.syncSceneFromView(view, immediate, forceHideOwn);
    this.sound.setMusicLevel(1.0);
    this.sound.setPulseState(true, view.tension);
    if (!wasInBattle) {
      this.sound.playBattleStart();
    }
    this.renderHud();
  }

  private enterFinishedView(view: ClientMatchView): void {
    this.clearTimers();
    this.screen = 'finished';
    this.displayedView = view;
    this.activeTool = 'fire';
    this.ghostActive = false;
    this.arena.setOpponentGhostCursor(null);
    this.arena.clearHovers();
    this.arena.setFocusMode('victory');
    this.arena.flashVictory();
    this.zoomLevel = this.arena.getZoom();
    this.syncSceneFromView(view, false, false);
    this.sound.setPulseState(false, 0);
    if (!this.matchOutcomeRecorded && (this.mode === 'ai' || this.mode === 'lan')) {
      this.matchOutcomeRecorded = true;
      const won = view.winner === view.viewerIndex;
      const { profile, newlyUnlockedThemes } = recordMatchOutcome(this.profile, {
        won,
        isOnline: this.mode === 'lan',
        isDaily: this.isDailyMatch,
        dailyDateKey: this.isDailyMatch ? this.dailyDateKey : undefined,
        botDifficulty: this.mode === 'ai' ? this.botDifficulty : undefined,
        shots: view.self.stats.shots,
        hits: view.self.stats.hits,
        maxCombo: view.self.stats.maxCombo,
      });
      this.profile = profile;
      this.newlyUnlockedThemes = newlyUnlockedThemes;
      savePlayerProfile(this.profile);
      void this.syncProfileInBackground();
    }
    if (!this.profile.nickname && this.nicknamePromptState === 'unseen') {
      this.nicknamePromptOpen = true;
      this.nicknameDraft = '';
      this.nicknameStatus = null;
    }
    if (this.mode === 'hotseat' || view.winner === view.viewerIndex) {
      this.sound.playVictory();
    } else {
      this.sound.playDefeat();
    }
    this.renderHud();
  }

  private triggerPrivacyShield(nextViewer: PlayerIndex): void {
    const t = DICTIONARIES[this.locale];
    this.shieldKey += 1;
    this.shieldTargetLabel = nextViewer === 0 ? t.player1 : t.player2;
    this.settingsOpen = false;
    this.fleetPopoverSide = null;
    this.arena.clearHovers();
    if (this.displayedView) {
      this.syncSceneFromView(this.displayedView, true, true);
    }
    this.renderHud();
  }

  private finishPrivacyShield(): void {
    if (this.shieldTargetLabel === null) return;
    this.shieldTargetLabel = null;
    if (this.localMatch && this.localMatch.phase === 'battle') {
      const next = this.computeLocalView(this.localViewer);
      this.displayedView = next;
      this.syncSceneFromView(next, true, false);
    }
    this.renderHud();
  }

  private dispatchPlayerAction(action: TurnAction): void {
    const view = this.displayedView;
    if (!view) return;
    if (action.kind !== 'scan' && view.enemy.shots[coordKey(action.row, action.col)] !== undefined) {
      return;
    }
    this.activeTool = 'fire';
    this.arena.setEnemyTargetHover(null, 'fire');

    if (this.mode === 'lan') {
      this.awaitingLanAction = true;
      this.lan.sendAction(action);
      this.renderHud();
      return;
    }

    if (!this.localMatch) return;
    const result = performAction(this.localMatch, view.activePlayer, action);
    if (!result.ok) return;
    const postSameViewer = this.computeLocalView(this.localViewer);
    this.battle.enqueue({ result, nextView: postSameViewer });
  }

  private finalizeResolution(
    result: Extract<ActionResult, { ok: true }>,
    resolvedView: ClientMatchView,
  ): void {
    if (resolvedView.phase === 'finished') {
      if (this.localMatch) {
        this.enterFinishedView(toClientView(this.localMatch, this.localViewer, { hideOwnResonators: false }));
      } else {
        this.enterFinishedView(resolvedView);
      }
      return;
    }

    const prevOverdrive = this.displayedView?.self.overdrive ?? 0;
    const prevActivePlayer = this.displayedView?.activePlayer;

    this.sound.setPulseState(true, resolvedView.tension);

    if (
      resolvedView.config.overdriveEnabled &&
      prevOverdrive < OVERDRIVE_MAX &&
      resolvedView.self.overdrive >= OVERDRIVE_MAX
    ) {
      this.sound.playCharged();
    }

    if (this.mode === 'hotseat' && this.localMatch && result.nextPlayer !== this.localViewer) {
      this.localViewer = result.nextPlayer;
      const swapped = this.computeLocalView(this.localViewer);
      this.displayedView = swapped;
      this.sound.playTurn();
      if (this.quickBattle) {
        this.syncSceneFromView(swapped, true, true);
        this.renderHud();
      } else {
        this.triggerPrivacyShield(this.localViewer);
      }
      return;
    }

    if (prevActivePlayer !== undefined && resolvedView.activePlayer !== prevActivePlayer) {
      this.sound.playTurn();
    }

    this.displayedView = resolvedView;
    this.syncSceneFromView(resolvedView, false);
    this.refreshEnemyHover();
    this.renderHud();

    if (this.mode === 'ai' && this.localMatch && this.localMatch.activePlayer === 1) {
      this.scheduleBotTurn();
    }
  }

  private scheduleBotTurn(): void {
    for (const id of this.botTimers) window.clearTimeout(id);
    this.botTimers.clear();

    this.scheduleBotStep(() => {
      if (!this.localMatch || this.localMatch.phase !== 'battle' || this.localMatch.activePlayer !== 1) return;
      const botView = toClientView(this.localMatch, 1);
      const action = chooseBotAction(botView, Math.random, this.botDifficulty);
      const reticleSize = action.kind === 'scan' ? 2 : 1;
      const maxIdx = BOARD_SIZE - reticleSize;
      const hops = this.botDifficulty === 'architect' ? 1 : 2;

      // Animate bot's magenta laser reticle hunting across the player's defense grid before firing
      let delay = 0;
      for (let i = 0; i < hops; i += 1) {
        const hopRow = Math.max(0, Math.min(maxIdx, action.row + Math.round((Math.random() - 0.5) * 5)));
        const hopCol = Math.max(0, Math.min(maxIdx, action.col + Math.round((Math.random() - 0.5) * 5)));
        this.scheduleBotStep(() => {
          if (!this.localMatch || this.localMatch.phase !== 'battle' || this.localMatch.activePlayer !== 1) return;
          this.arena.setOpponentGhostCursor({ row: hopRow, col: hopCol }, reticleSize);
        }, delay);
        delay += 210 + Math.floor(Math.random() * 110);
      }

      // Lock onto real target cell briefly, then fire
      this.scheduleBotStep(() => {
        if (!this.localMatch || this.localMatch.phase !== 'battle' || this.localMatch.activePlayer !== 1) return;
        this.arena.setOpponentGhostCursor({ row: action.row, col: action.col }, reticleSize);
      }, delay);

      this.scheduleBotStep(() => {
        this.arena.setOpponentGhostCursor(null);
        if (!this.localMatch || this.localMatch.phase !== 'battle' || this.localMatch.activePlayer !== 1) return;
        const result = performAction(this.localMatch, 1, action);
        if (!result.ok) return;
        const postPlayerView = this.computeLocalView(0);
        this.battle.enqueue({ result, nextView: postPlayerView });
      }, delay + 250);
    }, 320);
  }

  private requestRematch(): void {
    this.sound.unlock();
    if (this.nicknamePromptOpen) {
      this.dismissNicknamePrompt(false);
    }
    if (this.mode === 'lan') {
      this.waitingRematch = true;
      this.lan.requestRematch();
      this.renderHud();
      return;
    }
    if (this.isDailyMatch) {
      this.startDailyMatch();
      return;
    }
    this.startLocalMatch(this.mode);
  }

  private renderHud(): void {
    const t = DICTIONARIES[this.locale];
    const view = this.displayedView;

    let selfLabel = this.mode === 'lan' && this.profile.nickname ? this.profile.nickname : t.you;
    let enemyLabel = this.isDailyMatch
      ? t.dailyBadge(getDailyChallengeNumber(this.dailyDateKey))
      : this.mode === 'ai'
        ? t.botDifficultyName[this.botDifficulty]
        : this.opponentCallsign || t.opponent;
    let placementPlayerLabel = t.you;
    let turnText = '';
    let isEnemyTurnTone = false;

    if (this.mode === 'hotseat') {
      placementPlayerLabel = this.placement.player === 0 ? t.player1 : t.player2;
      selfLabel = this.localViewer === 0 ? t.player1 : t.player2;
      enemyLabel = this.localViewer === 0 ? t.player2 : t.player1;
      turnText = t.playerTurn(selfLabel);
      isEnemyTurnTone = this.localViewer === 1;
    } else if (view) {
      const myTurn = view.activePlayer === view.viewerIndex;
      isEnemyTurnTone = !myTurn;
      turnText = myTurn ? t.yourTurn : this.mode === 'ai' ? t.botThinking : t.enemyTurn;
    }

    if (this.screen === 'handoff' || this.shieldTargetLabel !== null) {
      this.arena.setRenderPaused(true, 620);
    } else if (this.peerLeftOpenRoom || this.peerDisconnected) {
      this.arena.setRenderPaused(true, 0);
    } else {
      this.arena.setRenderPaused(false);
    }

    this.hud.render({
      screen: this.screen,
      locale: this.locale,
      muted: this.sound.isMuted(),
      qualityPreset: this.arena.getQualityPreset(),
      cameraViewMode: this.arena.getCameraViewMode(),
      settingsOpen: this.settingsOpen,
      fleetPopoverSide: this.fleetPopoverSide,
      zoom: this.zoomLevel,
      mode: this.mode,
      botDifficulty: this.botDifficulty,
      overdriveEnabled: this.overdriveEnabled,
      quickBattle: this.quickBattle,
      leaveConfirmOpen: this.leaveConfirmOpen,
      roomCode: this.roomCode,
      joinCodeDraft: this.joinCodeDraft,
      lanInvite: this.lanInvite,
      lanError: this.lanError,
      lanBusy: this.lanBusy,
      copiedLink: this.copiedLink,
      reconnecting: this.reconnecting,
      peerReconnecting: this.peerReconnecting,
      placementPlayerLabel,
      placementResonators: this.placement.draftFleet,
      selectedType: this.placement.selectedType,
      orientation: this.placement.orientation,
      waitingOpponentFleet: this.isWaitingLanFleet(),
      handoffTargetLabel: t.player2,
      shieldTargetLabel: this.shieldTargetLabel,
      shieldKey: this.shieldKey,
      matchView: view,
      selfLabel,
      enemyLabel,
      turnText,
      isEnemyTurnTone,
      activeTool: this.activeTool,
      ghostActive: this.ghostActive,
      waitingRematch: this.waitingRematch,
      peerDisconnected: this.peerDisconnected,
      peerLeftOpenRoom: this.peerLeftOpenRoom,
      matchmakingElapsedSec: this.matchmakingElapsedSec,
      matchmakingSlow: this.matchmakingSlow,
      turnSecondsLeft: this.turnSecondsLeft,
      turnNotice: this.turnNotice,
      forfeitOutcome: this.forfeitOutcome,
      emotePopoverOpen: this.emotePopoverOpen,
      emoteCooldownActive: this.emoteCooldownActive,
      activeEmote: this.activeEmote,
      profile: this.profile,
      profileOpen: this.profileOpen,
      profileTab: this.profileTab,
      nicknameDraft: this.nicknameDraft,
      nicknameBusy: this.nicknameBusy,
      nicknameStatus: this.nicknameStatus,
      nicknamePromptOpen: this.nicknamePromptOpen,
      nicknamePromptDismissed: this.nicknamePromptState === 'dismissed',
      syncCodeRevealed: this.syncCodeRevealed,
      syncCodeCopied: this.syncCodeCopied,
      syncCodeDraft: this.syncCodeDraft,
      syncBusy: this.syncBusy,
      syncStatus: this.syncStatus,
      leaderboardLoading: this.leaderboardLoading,
      leaderboardData: this.leaderboardData,
      eloDelta: this.eloDelta,
      dailyDateKey: this.dailyDateKey,
      isDailyMatch: this.isDailyMatch,
      copiedResultCard: this.copiedResultCard,
      newlyUnlockedThemes: this.newlyUnlockedThemes,
    });
  }

  dispose(): void {
    this.clearTimers();
    this.lan.disconnect();
    this.sound.dispose();
    this.hud.dispose();
    this.arena.dispose();
    window.removeEventListener('pointerdown', this.unlockAudioOnce, { capture: true });
    window.removeEventListener('touchstart', this.unlockAudioOnce, { capture: true });
    window.removeEventListener('touchend', this.unlockAudioOnce, { capture: true });
    window.removeEventListener('click', this.unlockAudioOnce, { capture: true });
    window.removeEventListener('pageshow', this.onVisibilityChange);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    window.removeEventListener('pointerup', this.requestGyroPermissionOnce);
    window.removeEventListener('keydown', this.onKeyDown);
    document.removeEventListener('pointerover', this.onUiPointerOver);
    document.removeEventListener('click', this.onUiClick);
    document.removeEventListener('gesturestart', this.preventBrowserZoom);
    document.removeEventListener('gesturechange', this.preventBrowserZoom);
    document.removeEventListener('dblclick', this.preventBrowserZoom);
  }
}
