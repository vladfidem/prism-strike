import type { BotDifficulty } from '../game/ai';
import type {
  ClientMatchView,
  GameMode,
  Orientation,
  PlacedResonator,
  QuickEmoteId,
  ResonatorType,
} from '../game/engine.mjs';
import type { ArenaThemeId, PlayerProfile } from '../game/progression';
import { DICTIONARIES, type Locale } from '../i18n';
import type { LeaderboardData } from '../net/cloud-client';
import type { LanInviteInfo } from '../net/lan-client';
import type { BoardSide, TargetTool } from '../scene/board-view';
import { MAX_ZOOM, MIN_ZOOM, type CameraViewMode } from '../scene/camera-rig';
import type { QualityPreset } from '../scene/quality';
import {
  formatMatchmakingElapsed,
  formatTurnTimer,
  formatZoomLabel,
  renderAiSetupBody,
  renderBattleScreen,
  renderHandoffScreen,
  renderHotseatSetupBody,
  renderLanMatchmakingBody,
  renderLanSetupBody,
  renderLanWaitingBody,
  renderLobbyBody,
  renderPlacementScreen,
  renderProfileModal,
  renderUtilities,
} from './hud-templates';

export type ScreenKind =
  | 'lobby'
  | 'ai-setup'
  | 'hotseat-setup'
  | 'lan-setup'
  | 'lan-matchmaking'
  | 'lan-waiting'
  | 'placement'
  | 'handoff'
  | 'battle'
  | 'finished';

export type ProfileModalTab = 'profile' | 'daily' | 'elo';

export interface HudSnapshot {
  screen: ScreenKind;
  locale: Locale;
  muted: boolean;
  qualityPreset: QualityPreset;
  cameraViewMode: CameraViewMode;
  settingsOpen: boolean;
  fleetPopoverSide: BoardSide | null;
  zoom: number;
  mode: GameMode;
  botDifficulty: BotDifficulty;
  overdriveEnabled: boolean;
  quickBattle: boolean;
  leaveConfirmOpen: boolean;
  roomCode: string;
  joinCodeDraft: string;
  lanInvite: LanInviteInfo | null;
  lanError: string | null;
  lanBusy: boolean;
  copiedLink: boolean;
  reconnecting: boolean;
  peerReconnecting: boolean;
  placementPlayerLabel: string;
  placementResonators: PlacedResonator[];
  selectedType: ResonatorType | null;
  orientation: Orientation;
  waitingOpponentFleet: boolean;
  handoffTargetLabel: string;
  shieldTargetLabel: string | null;
  shieldKey: number;
  matchView: ClientMatchView | null;
  selfLabel: string;
  enemyLabel: string;
  turnText: string;
  isEnemyTurnTone: boolean;
  activeTool: TargetTool;
  ghostActive: boolean;
  waitingRematch: boolean;
  peerDisconnected: boolean;
  peerLeftOpenRoom: boolean;
  matchmakingElapsedSec: number;
  matchmakingSlow: boolean;
  turnSecondsLeft: number | null;
  turnNotice: string | null;
  forfeitOutcome: 'won' | 'lost' | null;
  emotePopoverOpen: boolean;
  emoteCooldownActive: boolean;
  activeEmote: { side: 'self' | 'enemy'; text: string; key: number } | null;
  profile: PlayerProfile;
  profileOpen: boolean;
  profileTab: ProfileModalTab;
  nicknameDraft: string;
  nicknameBusy: boolean;
  nicknameStatus: { kind: 'ok' | 'err'; text: string } | null;
  nicknamePromptOpen: boolean;
  nicknamePromptDismissed: boolean;
  syncCodeRevealed: boolean;
  syncCodeCopied: boolean;
  syncCodeDraft: string;
  syncBusy: boolean;
  syncStatus: { kind: 'ok' | 'err'; text: string } | null;
  leaderboardLoading: boolean;
  leaderboardData: LeaderboardData | null;
  eloDelta: { delta: number; after: number } | null;
  dailyDateKey: string;
  isDailyMatch: boolean;
  copiedResultCard: boolean;
  newlyUnlockedThemes: ArenaThemeId[];
}

export interface HudActions {
  onToggleLocale: () => void;
  onSetLocale: (locale: Locale) => void;
  onSetQuality: (preset: QualityPreset) => void;
  onSetCameraView: (mode: CameraViewMode) => void;
  onToggleCameraView: () => void;
  onToggleSettings: () => void;
  onToggleFleetPopover: (side: BoardSide) => void;
  onClosePopovers: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onZoomReset: () => void;
  onToggleMute: () => void;
  onLeaveToLobby: () => void;
  onConfirmLeave: () => void;
  onCancelLeave: () => void;
  onSetBotDifficulty: (difficulty: BotDifficulty) => void;
  onOpenAi: () => void;
  onStartAi: () => void;
  onStartDaily: () => void;
  onOpenHotseat: () => void;
  onStartHotseat: () => void;
  onOpenLan: () => void;
  onToggleProfile: () => void;
  onSetProfileTab: (tab: ProfileModalTab) => void;
  onNicknameInput: (value: string) => void;
  onSaveNickname: (nickname: string) => void;
  onDismissNicknamePrompt: () => void;
  onToggleRevealSyncCode: () => void;
  onCopySyncCode: () => void;
  onSyncCodeInput: (value: string) => void;
  onLinkSyncCode: (code: string) => void;
  onSelectTheme: (themeId: ArenaThemeId) => void;
  onShareResultCard: () => void;
  onToggleOverdrive: (enabled: boolean) => void;
  onToggleQuickBattle: (enabled: boolean) => void;
  onLanCreate: () => void;
  onLanJoin: (code: string) => void;
  onQuickMatch: () => void;
  onCancelQuickMatch: () => void;
  onMatchmakingFallbackBot: () => void;
  onJoinCodeInput: (value: string) => void;
  onCopyInvite: () => void;
  onShareInvite: () => void;
  onToggleEmotes: () => void;
  onSendEmote: (emoteId: QuickEmoteId) => void;
  onSelectBlueprint: (type: ResonatorType) => void;
  onDragBlueprintStart: (type: ResonatorType) => void;
  onRotate: () => void;
  onRandomize: () => void;
  onClearFleet: () => void;
  onConfirmFleet: () => void;
  onContinueHandoff: () => void;
  onRevealShieldNow: () => void;
  onSelectTool: (tool: TargetTool) => void;
  onRematch: () => void;
}

export class HudView {
  private lastHtml = '';
  private patchedZoom: number | null = null;
  private patchedTurnSeconds: number | null | undefined = undefined;
  private patchedQueueSeconds: number | null = null;
  private pendingBlueprintDrag: { type: ResonatorType; pointerId: number; x: number; y: number } | null = null;

  constructor(
    private readonly root: HTMLElement,
    private readonly actions: HudActions,
  ) {
    this.root.addEventListener('click', this.onClick);
    this.root.addEventListener('change', this.onChange);
    this.root.addEventListener('input', this.onInput);
    this.root.addEventListener('submit', this.onSubmit);
    this.root.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointerdown', this.onWindowPointerDown);
    window.addEventListener('pointermove', this.onWindowPointerMove);
    window.addEventListener('pointerup', this.onWindowPointerEnd);
    window.addEventListener('pointercancel', this.onWindowPointerEnd);
  }

  /** Targeted DOM patch for zoom readout & buttons without rebuilding the entire HUD. */
  patchZoom(zoom: number): void {
    this.patchedZoom = zoom;
    const label = formatZoomLabel(zoom);
    const canOut = zoom > MIN_ZOOM + 0.01;
    const canIn = zoom < MAX_ZOOM - 0.01;

    const valBtns = this.root.querySelectorAll<HTMLButtonElement>('.zoom-btn--val');
    for (let i = 0; i < valBtns.length; i += 1) {
      const el = valBtns[i]!;
      if (el.textContent !== label) el.textContent = label;
    }

    const outBtns = this.root.querySelectorAll<HTMLButtonElement>('[data-action="zoom-out"]');
    for (let i = 0; i < outBtns.length; i += 1) {
      outBtns[i]!.disabled = !canOut;
    }

    const inBtns = this.root.querySelectorAll<HTMLButtonElement>('[data-action="zoom-in"]');
    for (let i = 0; i < inBtns.length; i += 1) {
      inBtns[i]!.disabled = !canIn;
    }
  }

  /** Targeted DOM patch for online battle turn countdown without rebuilding the HUD. */
  patchTurnTimer(secondsLeft: number | null): void {
    this.patchedTurnSeconds = secondsLeft;
    const badge = this.root.querySelector<HTMLElement>('[data-turn-timer]');
    if (!badge) return;
    if (secondsLeft === null) {
      badge.textContent = '';
      badge.classList.add('is-hidden');
      badge.classList.remove('is-urgent');
      return;
    }
    badge.textContent = formatTurnTimer(secondsLeft);
    badge.classList.remove('is-hidden');
    badge.classList.toggle('is-urgent', secondsLeft <= 8);
  }

  /** Targeted DOM patch for matchmaking queue elapsed time without rebuilding the HUD. */
  patchMatchmakingTimer(elapsedSec: number): void {
    this.patchedQueueSeconds = elapsedSec;
    const el = this.root.querySelector<HTMLElement>('[data-queue-timer]');
    if (!el) return;
    el.textContent = formatMatchmakingElapsed(elapsedSec);
  }

  render(snap: HudSnapshot): void {
    if (this.root.dataset.quality !== snap.qualityPreset) this.root.dataset.quality = snap.qualityPreset;
    const t = DICTIONARIES[snap.locale];

    // Preserve active input caret when minor flags update
    const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
    const focusedInputId =
      typeof HTMLInputElement !== 'undefined' &&
      activeEl instanceof HTMLInputElement &&
      (activeEl.id === 'lan-code-input' || activeEl.id === 'nickname-input' || activeEl.id === 'sync-code-input')
        ? activeEl.id
        : null;
    const selStart = focusedInputId && activeEl instanceof HTMLInputElement ? activeEl.selectionStart : null;

    let nextHtml: string;
    if (
      snap.screen === 'lobby' ||
      snap.screen === 'ai-setup' ||
      snap.screen === 'hotseat-setup' ||
      snap.screen === 'lan-setup' ||
      snap.screen === 'lan-matchmaking' ||
      snap.screen === 'lan-waiting'
    ) {
      nextHtml = `
        <header class="top-bar top-bar--lobby">
          ${renderUtilities(snap, t, { includeLeave: false, includeZoomInline: false, showDirectLang: true, showProfileBtn: snap.screen === 'lobby' })}
        </header>
        <main class="lobby-wrap hud-interactive">
          <h1 class="brand-title">PRISM STRIKE</h1>
          ${snap.screen === 'lobby' ? renderLobbyBody(snap, t) : ''}
          ${snap.screen === 'ai-setup' ? renderAiSetupBody(snap, t) : ''}
          ${snap.screen === 'hotseat-setup' ? renderHotseatSetupBody(snap, t) : ''}
          ${snap.screen === 'lan-setup' ? renderLanSetupBody(snap, t) : ''}
          ${snap.screen === 'lan-matchmaking' ? renderLanMatchmakingBody(snap, t) : ''}
          ${snap.screen === 'lan-waiting' ? renderLanWaitingBody(snap, t) : ''}
        </main>
        <div></div>
        ${renderProfileModal(snap, t)}
      `;
    } else if (snap.screen === 'placement') {
      nextHtml = renderPlacementScreen(snap, t);
    } else if (snap.screen === 'handoff') {
      nextHtml = renderHandoffScreen(snap, t);
    } else {
      nextHtml = renderBattleScreen(snap, t);
    }

    if (nextHtml === this.lastHtml) {
      if (this.patchedZoom !== null && this.patchedZoom !== snap.zoom) {
        this.patchZoom(snap.zoom);
      }
      if (this.patchedTurnSeconds !== undefined && this.patchedTurnSeconds !== snap.turnSecondsLeft) {
        this.patchTurnTimer(snap.turnSecondsLeft);
      }
      if (this.patchedQueueSeconds !== null && this.patchedQueueSeconds !== snap.matchmakingElapsedSec) {
        this.patchMatchmakingTimer(snap.matchmakingElapsedSec);
      }
      return;
    }

    this.lastHtml = nextHtml;
    this.patchedZoom = snap.zoom;
    this.patchedTurnSeconds = snap.turnSecondsLeft;
    this.patchedQueueSeconds = snap.matchmakingElapsedSec;
    this.root.innerHTML = nextHtml;

    if (focusedInputId) {
      const input = this.root.querySelector<HTMLInputElement>(`#${focusedInputId}`);
      if (input) {
        input.focus();
        if (selStart !== null) input.setSelectionRange(selStart, selStart);
      }
    }
  }

  private onWindowPointerDown = (e: PointerEvent): void => {
    const target = e.target;
    if (!(target instanceof Element)) return;
    if (target.closest('.settings-anchor, .status-anchor, .emote-anchor')) return;
    this.actions.onClosePopovers();
  };

  private onClick = (e: MouseEvent): void => {
    const target = e.target;
    if (!(target instanceof Element)) return;
    if (target instanceof HTMLElement && target.dataset.backdropCancel === '1') {
      this.actions.onCancelLeave();
      return;
    }
    if (target instanceof HTMLElement && target.dataset.backdropProfile === '1') {
      this.actions.onToggleProfile();
      return;
    }
    const btn = target.closest<HTMLElement>(
      '[data-action], [data-blueprint], [data-tool], [data-emote], [data-theme-id], [data-profile-tab], [data-set-locale], [data-set-quality], [data-set-camera-view], [data-set-bot-difficulty]',
    );
    if (!btn) return;

    const profileTab = btn.dataset.profileTab as ProfileModalTab | undefined;
    if (profileTab === 'profile' || profileTab === 'daily' || profileTab === 'elo') {
      this.actions.onSetProfileTab(profileTab);
      return;
    }

    const themeId = btn.dataset.themeId as ArenaThemeId | undefined;
    if (themeId === 'cyber' || themeId === 'solar' || themeId === 'amethyst' || themeId === 'emerald') {
      this.actions.onSelectTheme(themeId);
      return;
    }

    const emoteId = btn.dataset.emote as QuickEmoteId | undefined;
    if (emoteId === 'gg' || emoteId === 'nice' || emoteId === 'incoming' || emoteId === 'rematch') {
      this.actions.onSendEmote(emoteId);
      return;
    }

    const setBotDiff = btn.dataset.setBotDifficulty as BotDifficulty | undefined;
    if (setBotDiff === 'cadet' || setBotDiff === 'operator' || setBotDiff === 'architect') {
      this.actions.onSetBotDifficulty(setBotDiff);
      return;
    }

    const setCameraView = btn.dataset.setCameraView as CameraViewMode | undefined;
    if (setCameraView === 'perspective' || setCameraView === 'topdown') {
      this.actions.onSetCameraView(setCameraView);
      return;
    }

    const setLocale = btn.dataset.setLocale as Locale | undefined;
    if (setLocale === 'uk' || setLocale === 'en') {
      this.actions.onSetLocale(setLocale);
      return;
    }

    const setQuality = btn.dataset.setQuality as QualityPreset | undefined;
    if (setQuality === 'auto' || setQuality === 'high' || setQuality === 'medium') {
      this.actions.onSetQuality(setQuality);
      return;
    }

    const action = btn.dataset.action;
    if (action) {
      switch (action) {
        case 'toggle-locale':
          this.actions.onToggleLocale();
          break;
        case 'toggle-camera-view':
          this.actions.onToggleCameraView();
          break;
        case 'toggle-settings':
          this.actions.onToggleSettings();
          break;
        case 'toggle-fleet-popover': {
          const side = btn.dataset.side as BoardSide | undefined;
          if (side === 'self' || side === 'enemy') {
            this.actions.onToggleFleetPopover(side);
          }
          break;
        }
        case 'zoom-in':
          this.actions.onZoomIn();
          break;
        case 'zoom-out':
          this.actions.onZoomOut();
          break;
        case 'zoom-reset':
          this.actions.onZoomReset();
          break;
        case 'toggle-mute':
          this.actions.onToggleMute();
          break;
        case 'leave':
          this.actions.onLeaveToLobby();
          break;
        case 'confirm-leave':
          this.actions.onConfirmLeave();
          break;
        case 'cancel-leave':
          this.actions.onCancelLeave();
          break;
        case 'open-ai':
          this.actions.onOpenAi();
          break;
        case 'start-ai':
          this.actions.onStartAi();
          break;
        case 'start-daily':
          this.actions.onStartDaily();
          break;
        case 'open-hotseat':
          this.actions.onOpenHotseat();
          break;
        case 'start-hotseat':
          this.actions.onStartHotseat();
          break;
        case 'open-lan':
          this.actions.onOpenLan();
          break;
        case 'toggle-profile':
          this.actions.onToggleProfile();
          break;
        case 'dismiss-nickname-prompt':
          this.actions.onDismissNicknamePrompt();
          break;
        case 'reveal-sync-code':
          this.actions.onToggleRevealSyncCode();
          break;
        case 'copy-sync-code':
          this.actions.onCopySyncCode();
          break;
        case 'share-result':
          this.actions.onShareResultCard();
          break;
        case 'lan-create':
          this.actions.onLanCreate();
          break;
        case 'quick-match':
          this.actions.onQuickMatch();
          break;
        case 'cancel-quick-match':
          this.actions.onCancelQuickMatch();
          break;
        case 'matchmaking-bot':
          this.actions.onMatchmakingFallbackBot();
          break;
        case 'toggle-emotes':
          this.actions.onToggleEmotes();
          break;
        case 'copy-invite':
          this.actions.onCopyInvite();
          break;
        case 'share-invite':
          this.actions.onShareInvite();
          break;
        case 'rotate':
          this.actions.onRotate();
          break;
        case 'random':
          this.actions.onRandomize();
          break;
        case 'clear':
          this.actions.onClearFleet();
          break;
        case 'confirm-fleet':
          this.actions.onConfirmFleet();
          break;
        case 'continue-handoff':
          this.actions.onContinueHandoff();
          break;
        case 'reveal-shield':
          this.actions.onRevealShieldNow();
          break;
        case 'rematch':
          this.actions.onRematch();
          break;
      }
      return;
    }

    const blueprint = btn.dataset.blueprint as ResonatorType | undefined;
    if (blueprint) {
      this.actions.onSelectBlueprint(blueprint);
      return;
    }

    const tool = btn.dataset.tool as TargetTool | undefined;
    if (tool) {
      this.actions.onSelectTool(tool);
    }
  };

  private onPointerDown = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    const target = e.target;
    if (!(target instanceof Element)) return;
    const btn = target.closest<HTMLButtonElement>('[data-blueprint]');
    if (!btn || btn.disabled) return;
    const type = btn.dataset.blueprint as ResonatorType | undefined;
    if (type) {
      this.pendingBlueprintDrag = { type, pointerId: e.pointerId, x: e.clientX, y: e.clientY };
    }
  };

  private onWindowPointerMove = (e: PointerEvent): void => {
    const pending = this.pendingBlueprintDrag;
    if (!pending || e.pointerId !== pending.pointerId) return;
    const threshold = e.pointerType === 'touch' ? 9 : 7;
    if (Math.hypot(e.clientX - pending.x, e.clientY - pending.y) >= threshold) {
      this.pendingBlueprintDrag = null;
      this.actions.onDragBlueprintStart(pending.type);
    }
  };

  private onWindowPointerEnd = (e: PointerEvent): void => {
    if (this.pendingBlueprintDrag && e.pointerId === this.pendingBlueprintDrag.pointerId) {
      this.pendingBlueprintDrag = null;
    }
  };

  private onChange = (e: Event): void => {
    const target = e.target;
    if (!(target instanceof HTMLInputElement)) return;
    if (target.dataset.toggle === 'overdrive') {
      this.actions.onToggleOverdrive(target.checked);
    } else if (target.dataset.toggle === 'quick-battle') {
      this.actions.onToggleQuickBattle(target.checked);
    }
  };

  private onInput = (e: Event): void => {
    const target = e.target;
    if (!(target instanceof HTMLInputElement)) return;
    if (target.id === 'lan-code-input') {
      const cleaned = target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
      if (target.value !== cleaned) target.value = cleaned;
      const submitBtn = target.form?.querySelector<HTMLButtonElement>('button[type="submit"]');
      if (submitBtn) submitBtn.disabled = cleaned.length < 4;
      this.actions.onJoinCodeInput(cleaned);
    } else if (target.id === 'nickname-input') {
      const submitBtn = target.form?.querySelector<HTMLButtonElement>('button[type="submit"]');
      if (submitBtn) {
        const normalized = target.value.trim().replace(/\s+/g, ' ');
        const current = target.dataset.currentNickname ?? '';
        const unchanged = current.length > 0 && normalized === current;
        submitBtn.disabled = normalized.length < 3 || unchanged;
      }
      this.actions.onNicknameInput(target.value);
    } else if (target.id === 'sync-code-input') {
      const cleaned = target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 14);
      if (target.value !== cleaned) target.value = cleaned;
      const submitBtn = target.form?.querySelector<HTMLButtonElement>('button[type="submit"]');
      if (submitBtn) submitBtn.disabled = cleaned.replace(/-/g, '').length < 8;
      this.actions.onSyncCodeInput(cleaned);
    }
  };

  private onSubmit = (e: SubmitEvent): void => {
    const form = e.target;
    if (!(form instanceof HTMLFormElement)) return;
    const kind = form.dataset.form;
    if (kind === 'lan-join') {
      e.preventDefault();
      const input = form.querySelector<HTMLInputElement>('#lan-code-input');
      if (input && input.value.trim().length === 4) {
        this.actions.onLanJoin(input.value.trim());
      }
      return;
    }
    if (kind === 'save-nickname') {
      e.preventDefault();
      const input = form.querySelector<HTMLInputElement>('#nickname-input');
      if (input) {
        this.actions.onSaveNickname(input.value);
      }
      return;
    }
    if (kind === 'link-sync-code') {
      e.preventDefault();
      const input = form.querySelector<HTMLInputElement>('#sync-code-input');
      if (input && input.value.trim().length >= 8) {
        this.actions.onLinkSyncCode(input.value.trim());
      }
    }
  };

  dispose(): void {
    this.root.removeEventListener('click', this.onClick);
    this.root.removeEventListener('change', this.onChange);
    this.root.removeEventListener('input', this.onInput);
    this.root.removeEventListener('submit', this.onSubmit);
    this.root.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointerdown', this.onWindowPointerDown);
    window.removeEventListener('pointermove', this.onWindowPointerMove);
    window.removeEventListener('pointerup', this.onWindowPointerEnd);
    window.removeEventListener('pointercancel', this.onWindowPointerEnd);
  }
}
