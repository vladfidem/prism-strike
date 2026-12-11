import {
  OVERDRIVE_MAX,
  RESONATOR_CATALOG,
  type ClientMatchView,
  type FleetStatusEntry,
  type GameMode,
  type Orientation,
  type PlacedResonator,
  type ResonatorType,
} from '../game/engine.mjs';
import { DICTIONARIES, type Dictionary, type Locale } from '../i18n';
import type { LanInviteInfo } from '../net/lan-client';
import type { TargetTool } from '../scene/board-view';

export type ScreenKind = 'lobby' | 'lan-setup' | 'lan-waiting' | 'placement' | 'handoff' | 'battle' | 'finished';

export interface HudSnapshot {
  screen: ScreenKind;
  locale: Locale;
  muted: boolean;
  mode: GameMode;
  overdriveEnabled: boolean;
  quickBattle: boolean;
  roomCode: string;
  joinCodeDraft: string;
  lanInvite: LanInviteInfo | null;
  lanError: string | null;
  lanBusy: boolean;
  copiedLink: boolean;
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
}

export interface HudActions {
  onToggleLocale: () => void;
  onToggleMute: () => void;
  onLeaveToLobby: () => void;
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

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function soundIconSvg(muted: boolean): string {
  if (muted) {
    return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 5L6 9H2v6h4l5 4V5z"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`;
  }
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a9.5 9.5 0 0 1 0 14"/></svg>`;
}

function renderFleetPips(status: FleetStatusEntry[]): string {
  return status
    .map((entry) => {
      let units = '';
      for (let i = 0; i < entry.total; i += 1) {
        const alive = i < entry.remaining;
        const cells = '<span class="pip-cell"></span>'.repeat(entry.size);
        units += `<span class="pip-unit ${alive ? '' : 'pip-unit--dead'}" title="${escapeHtml(entry.name)}">${cells}</span>`;
      }
      return units;
    })
    .join('');
}

function renderUtilities(snap: HudSnapshot, t: Dictionary, includeLeave: boolean): string {
  const nextLocale = snap.locale === 'uk' ? 'EN' : 'UA';
  return `
    <div class="utility-bar hud-interactive">
      <button type="button" class="icon-btn" data-action="toggle-locale">${nextLocale}</button>
      <button type="button" class="icon-btn" data-action="toggle-mute" aria-label="${escapeHtml(snap.muted ? t.unmuteLabel : t.muteLabel)}">
        ${soundIconSvg(snap.muted)}
      </button>
      ${includeLeave ? `<button type="button" class="icon-btn icon-btn--danger" data-action="leave">${escapeHtml(t.leaveLabel)}</button>` : ''}
    </div>
  `;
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
  }

  render(snap: HudSnapshot): void {
    const t = DICTIONARIES[snap.locale];

    // Preserve active room-code input caret when only minor flags update on lan-setup
    const activeEl = document.activeElement;
    const keepJoinFocus = activeEl instanceof HTMLInputElement && activeEl.id === 'lan-code-input';
    const selStart = keepJoinFocus ? activeEl.selectionStart : null;

    if (snap.screen === 'lobby' || snap.screen === 'lan-setup' || snap.screen === 'lan-waiting') {
      this.root.innerHTML = `
        <header class="top-bar top-bar--lobby">
          ${renderUtilities(snap, t, false)}
        </header>
        <main class="lobby-wrap hud-interactive">
          <h1 class="brand-title">PRISM STRIKE</h1>
          ${snap.screen === 'lobby' ? this.renderLobbyBody(snap, t) : ''}
          ${snap.screen === 'lan-setup' ? this.renderLanSetupBody(snap, t) : ''}
          ${snap.screen === 'lan-waiting' ? this.renderLanWaitingBody(snap, t) : ''}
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
      const counts = new Map<ResonatorType, number>();
      for (const r of snap.placementResonators) {
        counts.set(r.type, (counts.get(r.type) ?? 0) + 1);
      }
      const allPlaced = snap.placementResonators.length === 10;
      const blueprintsHtml = RESONATOR_CATALOG.map((spec) => {
        const left = spec.count - (counts.get(spec.type) ?? 0);
        const selected = snap.selectedType === spec.type && left > 0;
        return `
          <button
            type="button"
            class="blueprint-btn ${selected ? 'is-selected' : ''}"
            data-blueprint="${spec.type}"
            ${left <= 0 || snap.waitingOpponentFleet ? 'disabled' : ''}
          >
            <span class="blueprint-blocks">${'<span></span>'.repeat(spec.size)}</span>
            <span class="blueprint-meta">
              <strong>${spec.name}</strong>
              <small>${escapeHtml(t.resonatorRole[spec.type])}</small>
            </span>
            <span class="blueprint-qty">×${left}</span>
          </button>
        `;
      }).join('');

      this.root.innerHTML = `
        <header class="top-bar">
          <div>${snap.roomCode ? `<span class="room-chip">${escapeHtml(t.roomCodeLabel)}: ${escapeHtml(snap.roomCode)}</span>` : ''}</div>
          <div class="turn-pill-stack">
            <div class="turn-pill">${escapeHtml(t.placementTitle(snap.placementPlayerLabel))}</div>
            ${snap.waitingOpponentFleet ? `<div class="combo-chip">${escapeHtml(t.waitingOpponentFleet)}</div>` : ''}
          </div>
          <div class="top-right-group">
            ${renderUtilities(snap, t, true)}
          </div>
        </header>
        <section class="bottom-dock hud-interactive">
          <p class="placement-hint">${escapeHtml(t.placementHint)}</p>
          <div class="dock-row">
            ${blueprintsHtml}
            <span class="dock-divider" aria-hidden="true"></span>
            <button type="button" class="btn" data-action="rotate" ${snap.waitingOpponentFleet ? 'disabled' : ''}>
              ${escapeHtml(t.rotateAction)} · ${escapeHtml(snap.orientation === 'h' ? t.orientationH : t.orientationV)}
            </button>
            <button type="button" class="btn" data-action="random" ${snap.waitingOpponentFleet ? 'disabled' : ''}>
              ${escapeHtml(t.randomAction)}
            </button>
            <button type="button" class="btn" data-action="clear" ${snap.placementResonators.length === 0 || snap.waitingOpponentFleet ? 'disabled' : ''}>
              ${escapeHtml(t.clearAction)}
            </button>
            <button type="button" class="btn btn--primary" data-action="confirm-fleet" ${!allPlaced || snap.waitingOpponentFleet ? 'disabled' : ''}>
              ${escapeHtml(t.readyAction)}
            </button>
          </div>
        </section>
      `;
      return;
    }

    if (snap.screen === 'handoff') {
      this.root.innerHTML = `
        <header class="top-bar top-bar--lobby">
          ${renderUtilities(snap, t, true)}
        </header>
        <div class="curtain-overlay hud-interactive">
          <div class="curtain-card">
            <h2>${escapeHtml(t.handoffTitle(snap.handoffTargetLabel))}</h2>
            <p>${escapeHtml(t.handoffPlacementBody)}</p>
            <button type="button" class="btn btn--primary" data-action="continue-handoff">
              ${escapeHtml(t.handoffContinue)}
            </button>
          </div>
        </div>
      `;
      return;
    }

    const view = snap.matchView;
    const isMyTurn = view !== null && view.activePlayer === view.viewerIndex && view.phase === 'battle';
    const combo = view ? view.self.combo : 0;
    const showOverdrive = snap.screen === 'battle' && view !== null && view.config.overdriveEnabled;
    const odCharge = view?.self.overdrive ?? 0;
    const odReady = isMyTurn && odCharge >= OVERDRIVE_MAX;

    let overlayHtml = '';
    if (snap.peerDisconnected) {
      overlayHtml = `
        <div class="curtain-overlay hud-interactive">
          <div class="curtain-card">
            <h2>${escapeHtml(t.opponentDisconnected)}</h2>
            <div class="card-actions">
              <button type="button" class="btn btn--primary" data-action="leave">${escapeHtml(t.lobbyAction)}</button>
            </div>
          </div>
        </div>
      `;
    } else if (snap.shieldTargetLabel) {
      overlayHtml = `
        <div class="curtain-overlay curtain-overlay--shield hud-interactive" data-shield-key="${snap.shieldKey}">
          <div class="curtain-card">
            <h2>${escapeHtml(t.shieldTitle(snap.shieldTargetLabel))}</h2>
            <div class="shield-progress"><div class="shield-progress__bar"></div></div>
            <button type="button" class="btn" data-action="reveal-shield">${escapeHtml(t.shieldRevealNow)}</button>
          </div>
        </div>
      `;
    } else if (snap.screen === 'finished' && view) {
      const iWon = view.winner === view.viewerIndex;
      const heading =
        snap.mode === 'hotseat'
          ? t.victoryTitle(view.winner === 0 ? t.player1 : t.player2)
          : iWon
            ? t.victoryTitle(t.you)
            : t.defeatTitle;
      const stats = snap.mode === 'hotseat' && view.winner !== view.viewerIndex ? view.enemy.stats : view.self.stats;
      const accuracy = stats.shots > 0 ? Math.round((stats.hits / stats.shots) * 100) : 0;
      overlayHtml = `
        <div class="curtain-overlay curtain-overlay--endgame hud-interactive">
          <div class="curtain-card">
            <h2>${escapeHtml(heading)}</h2>
            <div class="stats-grid">
              <div class="stat-box"><strong>${stats.shots}</strong><span>${escapeHtml(t.statShots)}</span></div>
              <div class="stat-box"><strong>${accuracy}%</strong><span>${escapeHtml(t.statAccuracy)}</span></div>
              <div class="stat-box"><strong>${stats.maxCombo}×</strong><span>${escapeHtml(t.statMaxCombo)}</span></div>
              <div class="stat-box"><strong>${stats.shattered}</strong><span>${escapeHtml(t.statShattered)}</span></div>
            </div>
            ${snap.waitingRematch ? `<p class="waiting-note">${escapeHtml(t.waitingRematch)}</p>` : ''}
            <div class="card-actions">
              <button type="button" class="btn btn--primary" data-action="rematch" ${snap.waitingRematch ? 'disabled' : ''}>
                ${escapeHtml(t.rematchAction)}
              </button>
              <button type="button" class="btn" data-action="leave">${escapeHtml(t.lobbyAction)}</button>
            </div>
          </div>
        </div>
      `;
    }

    this.root.innerHTML = `
      <header class="top-bar">
        ${
          view
            ? `<div class="status-wing status-wing--self">
                <div class="status-wing__head">
                  <span class="status-wing__name">${escapeHtml(snap.selfLabel)}</span>
                  <span class="status-wing__count">${view.self.remainingSegments}</span>
                </div>
                <div class="fleet-pips">${renderFleetPips(view.self.fleetStatus)}</div>
              </div>`
            : '<div></div>'
        }
        <div class="turn-pill-stack">
          <div class="turn-pill ${snap.isEnemyTurnTone ? 'turn-pill--enemy' : ''}">${escapeHtml(snap.turnText)}</div>
          ${combo >= 2 && isMyTurn ? `<div class="combo-chip">${combo}× CHAIN!</div>` : ''}
          ${snap.ghostActive ? `<div class="ghost-chip">${escapeHtml(t.ghostLock)}</div>` : ''}
          ${snap.mode === 'hotseat' && snap.quickBattle && snap.screen === 'battle' ? `<div class="room-chip">${escapeHtml(t.quickBattleBadge)}</div>` : ''}
        </div>
        <div class="top-right-group">
          ${
            view
              ? `<div class="status-wing status-wing--enemy">
                  <div class="status-wing__head">
                    <span class="status-wing__count">${view.enemy.remainingSegments}</span>
                    <span class="status-wing__name">${escapeHtml(snap.enemyLabel)}</span>
                  </div>
                  <div class="fleet-pips">${renderFleetPips(view.enemy.fleetStatus)}</div>
                </div>`
              : ''
          }
          ${renderUtilities(snap, t, true)}
        </div>
      </header>
      ${
        showOverdrive
          ? `<section class="overdrive-dock hud-interactive ${odReady ? 'is-ready' : ''}">
              <div class="od-meter">
                <span class="od-cells">
                  ${Array.from({ length: OVERDRIVE_MAX }, (_, i) => `<span class="od-cell ${i < odCharge ? 'is-filled' : ''}"></span>`).join('')}
                </span>
                <span class="od-label">${escapeHtml(odReady ? t.overdriveReady : t.overdriveCharge(odCharge, OVERDRIVE_MAX))}</span>
              </div>
              <button
                type="button"
                class="btn btn--gold ${snap.activeTool === 'scan' ? 'is-active' : ''}"
                data-tool="scan"
                title="${escapeHtml(t.echoScanHint)}"
                ${!odReady ? 'disabled' : ''}
              >${escapeHtml(t.echoScanName)}</button>
              <button
                type="button"
                class="btn btn--gold ${snap.activeTool === 'ricochet' ? 'is-active' : ''}"
                data-tool="ricochet"
                title="${escapeHtml(t.ricochetHint)}"
                ${!odReady ? 'disabled' : ''}
              >${escapeHtml(t.ricochetName)}</button>
              ${snap.activeTool !== 'fire' ? `<button type="button" class="btn" data-tool="fire">${escapeHtml(t.cancelAbility)}</button>` : ''}
            </section>`
          : '<div></div>'
      }
      ${overlayHtml}
    `;
  }

  private renderLobbyBody(snap: HudSnapshot, t: Dictionary): string {
    return `
      <p class="brand-tagline">${escapeHtml(t.tagline)}</p>
      <div class="mode-list">
        <button type="button" class="mode-btn" data-action="start-ai">
          <span class="mode-btn__title">${escapeHtml(t.modeAi)}</span>
          <span class="mode-btn__hint">${escapeHtml(t.modeAiHint)}</span>
        </button>
        <button type="button" class="mode-btn mode-btn--hotseat" data-action="start-hotseat">
          <span class="mode-btn__title">${escapeHtml(t.modeHotseat)}</span>
          <span class="mode-btn__hint">${escapeHtml(t.modeHotseatHint)}</span>
        </button>
        <button type="button" class="mode-btn mode-btn--lan" data-action="open-lan">
          <span class="mode-btn__title">${escapeHtml(t.modeLan)}</span>
          <span class="mode-btn__hint">${escapeHtml(t.modeLanHint)}</span>
        </button>
      </div>
      <div class="lobby-toggles">
        <label class="toggle-row">
          <input type="checkbox" data-toggle="overdrive" ${snap.overdriveEnabled ? 'checked' : ''} />
          <span>
            <span class="toggle-row__label">${escapeHtml(t.overdriveLabel)}</span>
            <span class="toggle-row__hint">${escapeHtml(t.overdriveHint)}</span>
          </span>
        </label>
        <label class="toggle-row">
          <input type="checkbox" data-toggle="quick-battle" ${snap.quickBattle ? 'checked' : ''} />
          <span>
            <span class="toggle-row__label">${escapeHtml(t.quickBattleLabel)}</span>
            <span class="toggle-row__hint">${escapeHtml(t.quickBattleHint)}</span>
          </span>
        </label>
      </div>
    `;
  }

  private renderLanSetupBody(snap: HudSnapshot, t: Dictionary): string {
    return `
      <p class="brand-tagline">${escapeHtml(t.openOnWifiHint)}</p>
      ${snap.lanError ? `<div class="error-banner" role="alert">${escapeHtml(snap.lanError)}</div>` : ''}
      <button type="button" class="btn btn--primary" data-action="lan-create" ${snap.lanBusy ? 'disabled' : ''}>
        ${escapeHtml(t.createRoom)}
      </button>
      <label class="toggle-row">
        <input type="checkbox" data-toggle="overdrive" ${snap.overdriveEnabled ? 'checked' : ''} />
        <span>
          <span class="toggle-row__label">${escapeHtml(t.overdriveLabel)}</span>
          <span class="toggle-row__hint">${escapeHtml(t.overdriveHint)}</span>
        </span>
      </label>
      <form class="lan-form-row" data-form="lan-join">
        <input
          id="lan-code-input"
          class="code-input"
          type="text"
          maxlength="4"
          autocomplete="off"
          spellcheck="false"
          value="${escapeHtml(snap.joinCodeDraft)}"
          placeholder="${escapeHtml(t.roomCodePlaceholder)}"
          aria-label="${escapeHtml(t.roomCodeLabel)}"
        />
        <button type="submit" class="btn btn--magenta" ${snap.lanBusy || snap.joinCodeDraft.trim().length < 4 ? 'disabled' : ''}>
          ${escapeHtml(t.joinAction)}
        </button>
      </form>
      <button type="button" class="btn" data-action="leave">${escapeHtml(t.backAction)}</button>
    `;
  }

  private renderLanWaitingBody(snap: HudSnapshot, t: Dictionary): string {
    const inviteUrl = snap.lanInvite?.roomUrl ?? `${window.location.origin}/?room=${snap.roomCode}`;
    return `
      <div class="room-code-display">
        <span>${escapeHtml(t.roomCodeLabel)}</span>
        <span class="room-code-display__value">${escapeHtml(snap.roomCode)}</span>
      </div>
      <p class="brand-tagline">${escapeHtml(t.scanQrHint)}</p>
      <div class="qr-frame">
        ${snap.lanInvite?.qrDataUrl ? `<img src="${snap.lanInvite.qrDataUrl}" alt="QR ${escapeHtml(snap.roomCode)}" />` : ''}
        <div class="invite-url">${escapeHtml(inviteUrl)}</div>
        <button type="button" class="btn btn--primary" data-action="copy-invite">
          ${escapeHtml(snap.copiedLink ? t.copied : t.copyLink)}
        </button>
      </div>
      <p class="waiting-note">${escapeHtml(t.waitingOpponent)}</p>
      <button type="button" class="btn" data-action="leave">${escapeHtml(t.backAction)}</button>
    `;
  }

  private onClick = (e: MouseEvent): void => {
    const target = e.target;
    if (!(target instanceof Element)) return;
    const btn = target.closest<HTMLElement>('[data-action], [data-blueprint], [data-tool]');
    if (!btn) return;

    const action = btn.dataset.action;
    if (action) {
      switch (action) {
        case 'toggle-locale':
          this.actions.onToggleLocale();
          break;
        case 'toggle-mute':
          this.actions.onToggleMute();
          break;
        case 'leave':
          this.actions.onLeaveToLobby();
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
  }
}
