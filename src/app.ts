import { SoundEngine } from './audio/synth';
import { chooseBotAction } from './game/ai';
import {
  RESONATOR_CATALOG,
  canPlaceResonator,
  cloneFleet,
  coordKey,
  createBlueprintIds,
  createMatchState,
  generateRandomFleet,
  getResonatorCells,
  performAction,
  setPlayerFleet,
  toClientView,
  type ActionResult,
  type ClientMatchView,
  type GameMode,
  type GridCoord,
  type MatchState,
  type Orientation,
  type PlacedResonator,
  type PlayerIndex,
  type ResonatorType,
  type ShotImpact,
  type ShotMark,
  type TurnAction,
} from './game/engine.mjs';
import { DICTIONARIES, detectInitialLocale, saveLocale, type Locale } from './i18n';
import { LanClient, fetchLanInvite, type LanInviteInfo, type LanServerEvent } from './net/lan-client';
import { ArenaScene } from './scene/arena-scene';
import type { BoardSide, TargetTool } from './scene/board-view';
import type { PopupTone } from './scene/vfx';
import { HudView, type ScreenKind } from './ui/hud';

interface DraggingPiece {
  id: string;
  type: ResonatorType;
  size: number;
  origin: PlacedResonator | null;
}

interface QueuedResolution {
  result: Extract<ActionResult, { ok: true }>;
  nextView: ClientMatchView;
}

const ALL_BLUEPRINTS = createBlueprintIds();

export class PrismStrikeApp {
  private readonly sound = new SoundEngine();
  private readonly arena: ArenaScene;
  private readonly hud: HudView;
  private readonly lan: LanClient;

  private locale: Locale = detectInitialLocale();
  private screen: ScreenKind = 'lobby';
  private mode: GameMode = 'ai';
  private overdriveEnabled = true;
  private quickBattle = false;

  // Local match state (ai & hotseat)
  private localMatch: MatchState | null = null;
  private localViewer: PlayerIndex = 0;

  // Displayed view snapshot (shared by local and LAN)
  private displayedView: ClientMatchView | null = null;

  // Placement draft state
  private placementPlayer: PlayerIndex = 0;
  private draftFleet: PlacedResonator[] = [];
  private selectedType: ResonatorType | null = 'titan';
  private orientation: Orientation = 'h';
  private hoverSelfCoord: GridCoord | null = null;
  private hoverEnemyCoord: GridCoord | null = null;
  private dragging: DraggingPiece | null = null;

  // Combat & transitions
  private activeTool: TargetTool = 'fire';
  private animating = false;
  private awaitingLanAction = false;
  private resolutionQueue: QueuedResolution[] = [];
  private shieldTargetLabel: string | null = null;
  private shieldKey = 0;
  private shieldTimer: number | null = null;
  private botTimer: number | null = null;
  private ghostActive = false;

  // LAN metadata
  private roomCode = '';
  private joinCodeDraft = '';
  private lanInvite: LanInviteInfo | null = null;
  private lanError: string | null = null;
  private lanBusy = false;
  private copiedLink = false;
  private waitingRematch = false;
  private peerDisconnected = false;

  constructor(stageEl: HTMLElement, popupsEl: HTMLElement, hudEl: HTMLElement) {
    const t = DICTIONARIES[this.locale];
    document.documentElement.lang = this.locale;

    this.arena = new ArenaScene(
      stageEl,
      popupsEl,
      {
        onCellHover: (side, coord) => this.handleCellHover(side, coord),
        onCellClick: (side, coord) => this.handleCellClick(side, coord),
        onCellRightClick: (side, coord) => this.handleCellRightClick(side, coord),
        onPlacementDragStart: (coord) => this.handleBoardDragStart(coord),
        onPlacementDragEnd: (coord) => this.handleDragEnd(coord),
      },
      { self: t.ownMatrix, enemy: t.enemyMatrix },
    );

    this.hud = new HudView(hudEl, {
      onToggleLocale: () => this.toggleLocale(),
      onToggleMute: () => {
        this.sound.toggleMute();
        this.renderHud();
      },
      onLeaveToLobby: () => this.returnToLobby(),
      onStartAi: () => this.startLocalMatch('ai'),
      onStartHotseat: () => this.startLocalMatch('hotseat'),
      onOpenLan: () => this.openLanSetup(),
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
      onJoinCodeInput: (value) => {
        const hadError = this.lanError !== null;
        this.joinCodeDraft = value;
        this.lanError = null;
        if (hadError) this.renderHud();
      },
      onCopyInvite: () => void this.copyInviteLink(),
      onSelectBlueprint: (type) => {
        this.sound.unlock();
        this.selectedType = type;
        this.refreshPlacementPreview();
        this.renderHud();
      },
      onDragBlueprintStart: (type) => this.handleTrayDragStart(type),
      onRotate: () => this.rotateActive(false),
      onRandomize: () => this.randomizeDraftFleet(),
      onClearFleet: () => this.clearDraftFleet(),
      onConfirmFleet: () => this.confirmDraftFleet(),
      onContinueHandoff: () => this.continueAfterHandoff(),
      onRevealShieldNow: () => this.finishPrivacyShield(),
      onSelectTool: (tool) => {
        this.sound.unlock();
        this.activeTool = this.activeTool === tool && tool !== 'fire' ? 'fire' : tool;
        this.refreshEnemyHover();
        this.renderHud();
      },
      onRematch: () => this.requestRematch(),
    });

    this.lan = new LanClient((ev) => this.handleLanEvent(ev));

    window.addEventListener('pointerdown', this.unlockAudioOnce, { passive: true });
    window.addEventListener('keydown', this.onKeyDown);

    this.renderHud();

    // Auto-open and join if landed via a LAN QR link (?room=XXXX)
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

  private onKeyDown = (e: KeyboardEvent): void => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    this.sound.unlock();

    if (this.screen === 'placement' && (e.code === 'KeyR' || e.code === 'Space')) {
      e.preventDefault();
      this.rotateActive(true);
    } else if (this.screen === 'battle' && e.code === 'Escape' && this.activeTool !== 'fire') {
      this.activeTool = 'fire';
      this.refreshEnemyHover();
      this.renderHud();
    }
  };

  private clearTimers(): void {
    if (this.botTimer !== null) {
      window.clearTimeout(this.botTimer);
      this.botTimer = null;
    }
    if (this.shieldTimer !== null) {
      window.clearTimeout(this.shieldTimer);
      this.shieldTimer = null;
    }
  }

  private toggleLocale(): void {
    this.locale = this.locale === 'uk' ? 'en' : 'uk';
    saveLocale(this.locale);
    document.documentElement.lang = this.locale;
    const t = DICTIONARIES[this.locale];
    this.arena.setCaptions(t.ownMatrix, t.enemyMatrix);
    this.renderHud();
  }

  private returnToLobby(): void {
    this.clearTimers();
    this.lan.disconnect();
    this.localMatch = null;
    this.displayedView = null;
    this.resolutionQueue = [];
    this.animating = false;
    this.awaitingLanAction = false;
    this.dragging = null;
    this.shieldTargetLabel = null;
    this.roomCode = '';
    this.lanInvite = null;
    this.lanError = null;
    this.lanBusy = false;
    this.copiedLink = false;
    this.waitingRematch = false;
    this.peerDisconnected = false;
    this.ghostActive = false;
    this.activeTool = 'fire';
    this.screen = 'lobby';
    this.sound.setPulseState(false, 0);
    this.arena.setOpponentGhostCursor(null);
    this.arena.clearHovers();
    this.arena.setFocusMode('lobby');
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

  private beginPlacement(player: PlayerIndex): void {
    this.placementPlayer = player;
    this.draftFleet = [];
    this.orientation = 'h';
    this.selectedType = 'titan';
    this.dragging = null;
    this.hoverSelfCoord = null;
    this.screen = 'placement';
    this.sound.setPulseState(false, 0);
    this.arena.setFocusMode('placement');
    this.arena.syncPlacementBoard([], true);
    this.arena.setPlacementPreview(null);
    this.renderHud();
  }

  private openLanSetup(): void {
    this.sound.unlock();
    this.lan.disconnect();
    this.mode = 'lan';
    this.lanError = null;
    this.lanBusy = false;
    this.roomCode = '';
    this.lanInvite = null;
    this.peerDisconnected = false;
    this.screen = 'lan-setup';
    this.arena.setFocusMode('lobby');
    this.renderHud();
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
    try {
      await navigator.clipboard.writeText(url);
      this.copiedLink = true;
      this.renderHud();
      window.setTimeout(() => {
        this.copiedLink = false;
        this.renderHud();
      }, 1800);
    } catch {
      // Clipboard blocked on non-HTTPS LAN IP — URL remains selectable in UI
    }
  }

  private mapLanError(reason: string): string {
    const t = DICTIONARIES[this.locale];
    if (reason === 'room-not-found') return t.lanErrorRoomNotFound;
    if (reason === 'room-full') return t.lanErrorRoomFull;
    return t.lanErrorGeneric;
  }

  private handleLanEvent(event: LanServerEvent): void {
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
      this.cleanUrlRoomParam();
      return;
    }

    if (event.type === 'error') {
      this.lanBusy = false;
      this.awaitingLanAction = false;
      if (this.screen === 'lan-setup' || this.screen === 'lan-waiting') {
        this.lanError = this.mapLanError(event.reason);
      }
      this.renderHud();
      return;
    }

    if (event.type === 'peer_left' || event.type === 'disconnected') {
      this.clearTimers();
      this.awaitingLanAction = false;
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

    if (event.type === 'state') {
      const prevPhase = this.displayedView?.phase;
      this.displayedView = event.state;
      this.waitingRematch = false;

      if (event.state.phase === 'placement') {
        if (this.screen !== 'placement' || prevPhase === 'finished') {
          this.beginPlacement(event.state.viewerIndex);
        } else {
          this.renderHud();
        }
        return;
      }

      if (event.state.phase === 'battle') {
        this.enterBattleView(event.state, true);
      } else {
        this.enterFinishedView(event.state);
      }
      return;
    }

    if (event.type === 'action_resolved') {
      this.awaitingLanAction = false;
      this.ghostActive = false;
      this.arena.setOpponentGhostCursor(null);
      this.resolutionQueue.push({ result: event.result, nextView: event.state });
      this.drainResolutionQueue();
    }
  }

  // ---------- Placement Controls ----------

  private nextAvailableBlueprint(preferred: ResonatorType | null): { id: string; type: ResonatorType; size: number } | null {
    const usedIds = new Set(this.draftFleet.map((r) => r.id));
    if (preferred) {
      const match = ALL_BLUEPRINTS.find((b) => b.type === preferred && !usedIds.has(b.id));
      if (match) return match;
    }
    return ALL_BLUEPRINTS.find((b) => !usedIds.has(b.id)) ?? null;
  }

  private pickNextSelectedType(current: ResonatorType | null): ResonatorType | null {
    return this.nextAvailableBlueprint(current)?.type ?? null;
  }

  private findDraftAt(coord: GridCoord): PlacedResonator | null {
    return (
      this.draftFleet.find((r) =>
        getResonatorCells(r).some((c) => c.row === coord.row && c.col === coord.col),
      ) ?? null
    );
  }

  private activePlacementPiece(): { id: string; type: ResonatorType; size: number; ignoreId?: string } | null {
    if (this.dragging) {
      return {
        id: this.dragging.id,
        type: this.dragging.type,
        size: this.dragging.size,
        ignoreId: this.dragging.id,
      };
    }
    if (!this.selectedType) return null;
    const bp = this.nextAvailableBlueprint(this.selectedType);
    return bp ? { id: bp.id, type: bp.type, size: bp.size } : null;
  }

  private fitAnchorOnBoard(coord: GridCoord, size: number, orientation: Orientation): GridCoord {
    const maxRow = orientation === 'v' ? 10 - size : 9;
    const maxCol = orientation === 'h' ? 10 - size : 9;
    return {
      row: Math.max(0, Math.min(maxRow, coord.row)),
      col: Math.max(0, Math.min(maxCol, coord.col)),
    };
  }

  private refreshPlacementPreview(didRotate = false): void {
    if (this.screen !== 'placement' || this.isWaitingLanFleet() || !this.hoverSelfCoord) {
      this.arena.setPlacementPreview(null);
      return;
    }
    if (!this.dragging && this.findDraftAt(this.hoverSelfCoord)) {
      this.arena.setPlacementPreview(null);
      return;
    }
    const piece = this.activePlacementPiece();
    if (!piece) {
      this.arena.setPlacementPreview(null);
      return;
    }
    const anchor = this.fitAnchorOnBoard(this.hoverSelfCoord, piece.size, this.orientation);
    const candidate: PlacedResonator = {
      id: piece.id,
      type: piece.type,
      size: piece.size,
      row: anchor.row,
      col: anchor.col,
      orientation: this.orientation,
    };
    const valid = canPlaceResonator(this.draftFleet, candidate, piece.ignoreId);
    this.arena.setPlacementPreview(
      {
        type: piece.type,
        size: piece.size,
        row: anchor.row,
        col: anchor.col,
        orientation: this.orientation,
        valid,
      },
      didRotate,
    );
  }

  private handleTrayDragStart(type: ResonatorType): void {
    if (this.screen !== 'placement' || this.isWaitingLanFleet()) return;
    this.sound.unlock();
    const bp = this.nextAvailableBlueprint(type);
    if (!bp) return;
    this.selectedType = type;
    this.dragging = { id: bp.id, type: bp.type, size: bp.size, origin: null };
    this.arena.startExternalDrag();
    this.renderHud();
  }

  private handleBoardDragStart(coord: GridCoord): boolean {
    if (this.screen !== 'placement' || this.isWaitingLanFleet()) return false;
    const existing = this.findDraftAt(coord);
    if (!existing) return false;
    this.dragging = {
      id: existing.id,
      type: existing.type,
      size: existing.size,
      origin: { ...existing },
    };
    this.orientation = existing.orientation;
    this.draftFleet = this.draftFleet.filter((r) => r.id !== existing.id);
    this.arena.syncPlacementBoard(this.draftFleet, true);
    this.refreshPlacementPreview();
    return true;
  }

  private handleDragEnd(dropCoord: GridCoord | null): void {
    const active = this.dragging;
    this.dragging = null;
    if (!active || this.screen !== 'placement') {
      this.arena.setPlacementPreview(null);
      return;
    }

    if (dropCoord) {
      const anchor = this.fitAnchorOnBoard(dropCoord, active.size, this.orientation);
      const candidate: PlacedResonator = {
        id: active.id,
        type: active.type,
        size: active.size,
        row: anchor.row,
        col: anchor.col,
        orientation: this.orientation,
      };
      if (canPlaceResonator(this.draftFleet, candidate)) {
        this.draftFleet.push(candidate);
        this.arena.syncPlacementBoard(this.draftFleet);
        this.arena.pulsePlacementCells(getResonatorCells(candidate));
        this.sound.playPlace();
        this.selectedType = this.pickNextSelectedType(active.type);
        this.refreshPlacementPreview();
        this.renderHud();
        return;
      }
      this.sound.playReject();
    }

    // Restore original location when drag ends off-grid or on invalid cell
    if (active.origin) {
      this.draftFleet.push(active.origin);
      this.arena.syncPlacementBoard(this.draftFleet);
    }
    this.refreshPlacementPreview();
    this.renderHud();
  }

  private tryRotatePlaced(target: PlacedResonator): void {
    const nextOri: Orientation = target.orientation === 'h' ? 'v' : 'h';
    for (let shift = 0; shift < target.size; shift += 1) {
      const row = nextOri === 'v' ? target.row - shift : target.row;
      const col = nextOri === 'h' ? target.col - shift : target.col;
      const candidate: PlacedResonator = { ...target, row, col, orientation: nextOri };
      if (canPlaceResonator(this.draftFleet, candidate, target.id)) {
        this.draftFleet = this.draftFleet.map((r) => (r.id === target.id ? candidate : r));
        this.orientation = nextOri;
        this.arena.syncPlacementBoard(this.draftFleet);
        this.arena.pulsePlacementCells(getResonatorCells(candidate));
        this.sound.playRotate();
        this.renderHud();
        return;
      }
    }
    this.arena.triggerSelfResonatorReject(target.id);
    this.sound.playReject();
  }

  private rotateActive(allowHoveredExisting: boolean): void {
    if (this.screen !== 'placement' || this.isWaitingLanFleet()) return;
    if (allowHoveredExisting && !this.dragging && this.hoverSelfCoord) {
      const existing = this.findDraftAt(this.hoverSelfCoord);
      if (existing) {
        this.tryRotatePlaced(existing);
        return;
      }
    }
    this.orientation = this.orientation === 'h' ? 'v' : 'h';
    this.sound.playRotate();
    this.refreshPlacementPreview(true);
    this.renderHud();
  }

  private randomizeDraftFleet(): void {
    if (this.screen !== 'placement' || this.isWaitingLanFleet()) return;
    this.sound.unlock();
    this.draftFleet = generateRandomFleet();
    this.selectedType = null;
    this.dragging = null;
    this.arena.syncPlacementBoard(this.draftFleet, false);
    for (const r of this.draftFleet) {
      this.arena.pulsePlacementCells(getResonatorCells(r));
    }
    this.arena.setPlacementPreview(null);
    this.sound.playPlace();
    this.renderHud();
  }

  private clearDraftFleet(): void {
    if (this.screen !== 'placement' || this.isWaitingLanFleet()) return;
    this.draftFleet = [];
    this.selectedType = RESONATOR_CATALOG[0]!.type;
    this.dragging = null;
    this.arena.syncPlacementBoard([], true);
    this.refreshPlacementPreview();
    this.renderHud();
  }

  private confirmDraftFleet(): void {
    if (this.draftFleet.length !== 10) return;
    this.sound.unlock();
    this.sound.playPlace();

    if (this.mode === 'lan') {
      this.lan.submitFleet(cloneFleet(this.draftFleet));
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
    const res = setPlayerFleet(this.localMatch, this.placementPlayer, this.draftFleet);
    if (!res.ok) return;

    if (this.mode === 'hotseat' && this.placementPlayer === 0) {
      this.arena.syncPlacementBoard([], true);
      this.arena.setPlacementPreview(null);
      this.screen = 'handoff';
      this.renderHud();
      return;
    }

    if (this.mode === 'hotseat' && !this.quickBattle) {
      // Briefly hand back to Player 1 behind curtain before opening battle
      this.localViewer = 0;
      const view = this.computeLocalView(0);
      this.displayedView = view;
      this.enterBattleView(view, true);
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
    this.hoverSelfCoord = side === 'self' ? coord : null;
    this.hoverEnemyCoord = side === 'enemy' ? coord : null;

    if (this.screen === 'placement') {
      this.arena.setEnemyTargetHover(null, 'fire');
      if (side === 'self' && coord) {
        this.sound.playHover(coord.row, coord.col);
      }
      this.refreshPlacementPreview();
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
      const existing = this.findDraftAt(coord);
      if (existing) {
        this.tryRotatePlaced(existing);
        return;
      }
      const piece = this.activePlacementPiece();
      if (!piece) return;
      const anchor = this.fitAnchorOnBoard(coord, piece.size, this.orientation);
      const candidate: PlacedResonator = {
        id: piece.id,
        type: piece.type,
        size: piece.size,
        row: anchor.row,
        col: anchor.col,
        orientation: this.orientation,
      };
      if (canPlaceResonator(this.draftFleet, candidate)) {
        this.draftFleet.push(candidate);
        this.arena.syncPlacementBoard(this.draftFleet);
        this.arena.pulsePlacementCells(getResonatorCells(candidate));
        this.sound.playPlace();
        this.selectedType = this.pickNextSelectedType(piece.type);
        this.refreshPlacementPreview();
        this.renderHud();
      } else {
        this.sound.playReject();
      }
      return;
    }

    if (this.screen === 'battle' && side === 'enemy' && this.canCurrentViewerAct()) {
      const action: TurnAction =
        this.activeTool === 'scan'
          ? { kind: 'scan', row: coord.row, col: coord.col }
          : this.activeTool === 'ricochet'
            ? { kind: 'ricochet', row: coord.row, col: coord.col }
            : { kind: 'fire', row: coord.row, col: coord.col };
      this.dispatchPlayerAction(action);
    }
  }

  private handleCellRightClick(side: BoardSide, coord: GridCoord): void {
    if (this.screen === 'placement' && side === 'self') {
      this.hoverSelfCoord = coord;
      this.rotateActive(true);
    } else if (this.screen === 'battle' && this.activeTool !== 'fire') {
      this.activeTool = 'fire';
      this.refreshEnemyHover();
      this.renderHud();
    }
  }

  // ---------- Battle Execution & Choreography ----------

  private canCurrentViewerAct(): boolean {
    if (
      this.screen !== 'battle' ||
      this.animating ||
      this.awaitingLanAction ||
      this.shieldTargetLabel !== null ||
      this.peerDisconnected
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

  private enterBattleView(view: ClientMatchView, immediate = false): void {
    this.screen = 'battle';
    this.displayedView = view;
    this.activeTool = 'fire';
    this.arena.setFocusMode(this.mode === 'hotseat' && this.quickBattle ? 'quick-battle' : 'battle');
    this.syncSceneFromView(view, immediate);
    this.sound.setPulseState(true, view.tension);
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
    this.syncSceneFromView(view, false, false);
    this.sound.setPulseState(false, 0);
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
    this.arena.clearHovers();
    if (this.displayedView) {
      this.syncSceneFromView(this.displayedView, true, true);
    }
    this.renderHud();
    if (this.shieldTimer !== null) window.clearTimeout(this.shieldTimer);
    this.shieldTimer = window.setTimeout(() => this.finishPrivacyShield(), 1000);
  }

  private finishPrivacyShield(): void {
    if (this.shieldTimer !== null) {
      window.clearTimeout(this.shieldTimer);
      this.shieldTimer = null;
    }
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
    this.resolutionQueue.push({ result, nextView: postSameViewer });
    this.drainResolutionQueue();
  }

  private pickLaunchOrigin(view: ClientMatchView, targetSide: BoardSide): GridCoord | undefined {
    const pool = targetSide === 'enemy' ? view.self.resonators : view.enemy.resonators;
    const shatteredIds = new Set(
      (targetSide === 'enemy' ? view.self.shatteredResonators : view.enemy.shatteredResonators).map((r) => r.id),
    );
    const intact = pool.filter((r) => !shatteredIds.has(r.id));
    if (intact.length === 0) return undefined;
    const pick = intact[Math.floor(Math.random() * intact.length)]!;
    return { row: pick.row, col: pick.col };
  }

  private applyIncrementalImpactToView(
    base: ClientMatchView,
    targetSide: BoardSide,
    impact: ShotImpact,
  ): ClientMatchView {
    const sideData = targetSide === 'enemy' ? base.enemy : base.self;
    const shots: Record<string, ShotMark> = {
      ...sideData.shots,
      [coordKey(impact.row, impact.col)]: impact.outcome === 'miss' ? 'miss' : 'hit',
    };
    for (const c of impact.clearedCells) {
      shots[coordKey(c.row, c.col)] = 'cleared';
    }
    const shatteredResonators =
      impact.outcome === 'shattered' && impact.resonator
        ? [...sideData.shatteredResonators, impact.resonator]
        : sideData.shatteredResonators;
    const updatedSide = { ...sideData, shots, shatteredResonators };
    return targetSide === 'enemy' ? { ...base, enemy: updatedSide } : { ...base, self: updatedSide };
  }

  private formatPopup(impact: ShotImpact): { text: string; tone: PopupTone } {
    if (impact.outcome === 'miss') return { text: 'VOID', tone: 'void' };
    if (impact.outcome === 'shattered') return { text: 'SHATTERED!', tone: 'shattered' };
    if (impact.combo >= 2) return { text: `${impact.combo}× CHAIN!`, tone: 'chain' };
    return { text: 'HIT!', tone: 'hit' };
  }

  private triggerImpactFeedback(targetSide: BoardSide, impact: ShotImpact): void {
    if (this.displayedView) {
      this.displayedView = this.applyIncrementalImpactToView(this.displayedView, targetSide, impact);
      this.syncSceneFromView(this.displayedView, false);
    }
    const popup = this.formatPopup(impact);
    this.arena.playImpactFx({
      targetSide,
      row: impact.row,
      col: impact.col,
      outcome: impact.outcome,
      shatteredResonator: impact.resonator,
      popupText: popup.text,
      popupTone: popup.tone,
    });
    if (impact.outcome === 'miss') {
      this.sound.playMiss();
    } else if (impact.outcome === 'shattered') {
      this.sound.playShatter(impact.combo);
    } else {
      this.sound.playHit(impact.combo);
    }
  }

  private drainResolutionQueue(): void {
    if (this.animating) return;
    const next = this.resolutionQueue.shift();
    if (!next) {
      this.renderHud();
      return;
    }

    this.animating = true;
    const currentView = this.displayedView ?? next.nextView;
    const targetSide: BoardSide = next.result.defender === currentView.viewerIndex ? 'self' : 'enemy';

    const completeStep = (delayMs: number) => {
      window.setTimeout(() => {
        if (this.screen === 'lobby' || this.peerDisconnected) return;
        this.finalizeResolution(next.result, next.nextView);
      }, delayMs);
    };

    if (next.result.kind === 'scan') {
      this.sound.playEchoScan(next.result.scan.count);
      this.arena.playScanFx(targetSide, next.result.scan);
      this.displayedView = next.nextView;
      this.syncSceneFromView(next.nextView, false);
      this.renderHud();
      completeStep(720);
      return;
    }

    const [primary, secondary] = next.result.impacts;
    if (!primary) {
      this.finalizeResolution(next.result, next.nextView);
      return;
    }

    const isRicochet = next.result.kind === 'ricochet';
    const beamColor = isRicochet ? 0xffd644 : targetSide === 'enemy' ? 0x2ef2ff : 0xff2d8d;
    this.sound.playShot(isRicochet);

    this.arena.launchShot({
      targetSide,
      row: primary.row,
      col: primary.col,
      color: beamColor,
      originCell: this.pickLaunchOrigin(currentView, targetSide),
      onImpact: () => {
        if (this.screen === 'lobby') return;
        this.triggerImpactFeedback(targetSide, primary);

        if (secondary) {
          window.setTimeout(() => {
            if (this.screen === 'lobby') return;
            this.sound.playRicochetBounce();
            this.arena.launchRicochet({
              targetSide,
              from: { row: primary.row, col: primary.col },
              to: { row: secondary.row, col: secondary.col },
              onImpact: () => {
                if (this.screen === 'lobby') return;
                this.triggerImpactFeedback(targetSide, secondary);
                completeStep(next.result.nextPlayer === next.result.attacker ? 260 : 580);
              },
            });
          }, 140);
          return;
        }

        const turnChanged = next.result.nextPlayer !== next.result.attacker;
        completeStep(turnChanged ? 540 : 210);
      },
    });
  }

  private finalizeResolution(
    result: Extract<ActionResult, { ok: true }>,
    resolvedView: ClientMatchView,
  ): void {
    this.animating = false;
    if (this.resolutionQueue.length > 0) {
      this.displayedView = resolvedView;
      this.syncSceneFromView(resolvedView, false);
      this.drainResolutionQueue();
      return;
    }

    if (resolvedView.phase === 'finished') {
      if (this.localMatch) {
        this.enterFinishedView(toClientView(this.localMatch, this.localViewer, { hideOwnResonators: false }));
      } else {
        this.enterFinishedView(resolvedView);
      }
      return;
    }

    this.sound.setPulseState(true, resolvedView.tension);

    if (this.mode === 'hotseat' && this.localMatch && result.nextPlayer !== this.localViewer) {
      this.localViewer = result.nextPlayer;
      const swapped = this.computeLocalView(this.localViewer);
      this.displayedView = swapped;
      if (this.quickBattle) {
        this.syncSceneFromView(swapped, true, true);
        this.renderHud();
      } else {
        this.triggerPrivacyShield(this.localViewer);
      }
      return;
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
    if (this.botTimer !== null) window.clearTimeout(this.botTimer);
    this.botTimer = window.setTimeout(() => {
      this.botTimer = null;
      if (!this.localMatch || this.localMatch.phase !== 'battle' || this.localMatch.activePlayer !== 1) return;
      const botView = toClientView(this.localMatch, 1);
      const action = chooseBotAction(botView);
      const result = performAction(this.localMatch, 1, action);
      if (!result.ok) return;
      const postPlayerView = this.computeLocalView(0);
      this.resolutionQueue.push({ result, nextView: postPlayerView });
      this.drainResolutionQueue();
    }, 640);
  }

  private requestRematch(): void {
    this.sound.unlock();
    if (this.mode === 'lan') {
      this.waitingRematch = true;
      this.lan.requestRematch();
      this.renderHud();
      return;
    }
    this.startLocalMatch(this.mode);
  }

  private renderHud(): void {
    const t = DICTIONARIES[this.locale];
    const view = this.displayedView;

    let selfLabel = t.you;
    let enemyLabel = this.mode === 'ai' ? t.bot : t.opponent;
    let placementPlayerLabel = t.you;
    let turnText = '';
    let isEnemyTurnTone = false;

    if (this.mode === 'hotseat') {
      placementPlayerLabel = this.placementPlayer === 0 ? t.player1 : t.player2;
      selfLabel = this.localViewer === 0 ? t.player1 : t.player2;
      enemyLabel = this.localViewer === 0 ? t.player2 : t.player1;
      turnText = t.playerTurn(selfLabel);
      isEnemyTurnTone = this.localViewer === 1;
    } else if (view) {
      const myTurn = view.activePlayer === view.viewerIndex;
      isEnemyTurnTone = !myTurn;
      turnText = myTurn ? t.yourTurn : this.mode === 'ai' ? t.botThinking : t.enemyTurn;
    }

    this.hud.render({
      screen: this.screen,
      locale: this.locale,
      muted: this.sound.isMuted(),
      mode: this.mode,
      overdriveEnabled: this.overdriveEnabled,
      quickBattle: this.quickBattle,
      roomCode: this.roomCode,
      joinCodeDraft: this.joinCodeDraft,
      lanInvite: this.lanInvite,
      lanError: this.lanError,
      lanBusy: this.lanBusy,
      copiedLink: this.copiedLink,
      placementPlayerLabel,
      placementResonators: this.draftFleet,
      selectedType: this.selectedType,
      orientation: this.orientation,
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
    });
  }

  dispose(): void {
    this.clearTimers();
    this.lan.disconnect();
    this.sound.dispose();
    this.hud.dispose();
    this.arena.dispose();
    window.removeEventListener('pointerdown', this.unlockAudioOnce);
    window.removeEventListener('keydown', this.onKeyDown);
  }
}
