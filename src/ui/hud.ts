import type { BotDifficulty } from '../game/ai';
import type {
  ClientMatchView,
  GameMode,
  Orientation,
  PlacedResonator,
  ResonatorType,
} from '../game/engine.mjs';
import { DICTIONARIES, type Locale } from '../i18n';
import type { LanInviteInfo } from '../net/lan-client';
import type { BoardSide, TargetTool } from '../scene/board-view';
import type { CameraViewMode } from '../scene/camera-rig';
import type { QualityPreset } from '../scene/quality';
import {
  renderBattleScreen,
  renderHandoffScreen,
  renderLanSetupBody,
  renderLanWaitingBody,
  renderLobbyBody,
  renderPlacementScreen,
  renderUtilities,
} from './hud-templates';

export type ScreenKind = 'lobby' | 'lan-setup' | 'lan-waiting' | 'placement' | 'handoff' | 'battle' | 'finished';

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
  touchArmed: boolean;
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
  onStartAi: () => void;
  onStartHotseat: () => void;
  onOpenLan: () => void;
  onToggleOverdrive: (enabled: boolean) => void;
  onToggleQuickBattle: (enabled: boolean) => void;
  onLanCreate: () => void;
  onLanJoin: (code: string) => void;
  onJoinCodeInput: (value: string) => void;
  onCopyInvite: () => void;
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
  }

  render(snap: HudSnapshot): void {
    const t = DICTIONARIES[snap.locale];

    // Preserve active room-code input caret when minor flags update on lan-setup
    const activeEl = document.activeElement;
    const keepJoinFocus = activeEl instanceof HTMLInputElement && activeEl.id === 'lan-code-input';
    const selStart = keepJoinFocus ? activeEl.selectionStart : null;

    if (snap.screen === 'lobby' || snap.screen === 'lan-setup' || snap.screen === 'lan-waiting') {
      this.root.innerHTML = `
        <header class="top-bar top-bar--lobby">
          ${renderUtilities(snap, t, { includeLeave: false, includeZoomInline: false, showDirectLang: true })}
        </header>
        <main class="lobby-wrap hud-interactive">
          <h1 class="brand-title">PRISM STRIKE</h1>
          ${snap.screen === 'lobby' ? renderLobbyBody(snap, t) : ''}
          ${snap.screen === 'lan-setup' ? renderLanSetupBody(snap, t) : ''}
          ${snap.screen === 'lan-waiting' ? renderLanWaitingBody(snap, t) : ''}
        </main>
        <div></div>
      `;

      if (keepJoinFocus) {
        const input = this.root.querySelector<HTMLInputElement>('#lan-code-input');
        if (input) {
          input.focus();
          if (selStart !== null) input.setSelectionRange(selStart, selStart);
        }
      }
      return;
    }

    if (snap.screen === 'placement') {
      this.root.innerHTML = renderPlacementScreen(snap, t);
      return;
    }

    if (snap.screen === 'handoff') {
      this.root.innerHTML = renderHandoffScreen(snap, t);
      return;
    }

    this.root.innerHTML = renderBattleScreen(snap, t);
  }

  private onWindowPointerDown = (e: PointerEvent): void => {
    const target = e.target;
    if (!(target instanceof Element)) return;
    if (target.closest('.settings-anchor, .status-anchor')) return;
    this.actions.onClosePopovers();
  };

  private onClick = (e: MouseEvent): void => {
    const target = e.target;
    if (!(target instanceof Element)) return;
    if (target instanceof HTMLElement && target.dataset.backdropCancel === '1') {
      this.actions.onCancelLeave();
      return;
    }
    const btn = target.closest<HTMLElement>(
      '[data-action], [data-blueprint], [data-tool], [data-set-locale], [data-set-quality], [data-set-camera-view], [data-set-bot-difficulty]',
    );
    if (!btn) return;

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
        case 'start-ai':
          this.actions.onStartAi();
          break;
        case 'start-hotseat':
          this.actions.onStartHotseat();
          break;
        case 'open-lan':
          this.actions.onOpenLan();
          break;
        case 'lan-create':
          this.actions.onLanCreate();
          break;
        case 'copy-invite':
          this.actions.onCopyInvite();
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
      this.actions.onDragBlueprintStart(type);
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
    if (target instanceof HTMLInputElement && target.id === 'lan-code-input') {
      const cleaned = target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
      if (target.value !== cleaned) target.value = cleaned;
      const submitBtn = target.form?.querySelector<HTMLButtonElement>('button[type="submit"]');
      if (submitBtn) submitBtn.disabled = cleaned.length < 4;
      this.actions.onJoinCodeInput(cleaned);
    }
  };

  private onSubmit = (e: SubmitEvent): void => {
    const form = e.target;
    if (!(form instanceof HTMLFormElement) || form.dataset.form !== 'lan-join') return;
    e.preventDefault();
    const input = form.querySelector<HTMLInputElement>('#lan-code-input');
    if (input && input.value.trim().length === 4) {
      this.actions.onLanJoin(input.value.trim());
    }
  };

  dispose(): void {
    this.root.removeEventListener('click', this.onClick);
    this.root.removeEventListener('change', this.onChange);
    this.root.removeEventListener('input', this.onInput);
    this.root.removeEventListener('submit', this.onSubmit);
    this.root.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointerdown', this.onWindowPointerDown);
  }
}
