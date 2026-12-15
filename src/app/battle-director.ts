import type { SoundEngine } from '../audio/synth';
import {
  coordKey,
  type ActionResult,
  type ClientMatchView,
  type GridCoord,
  type ShotImpact,
  type ShotMark,
} from '../game/engine.mjs';
import { DICTIONARIES, type Locale } from '../i18n';
import type { ArenaScene } from '../scene/arena-scene';
import type { BoardSide } from '../scene/board-view';
import type { PopupTone } from '../scene/vfx';

export interface QueuedResolution {
  result: Extract<ActionResult, { ok: true }>;
  nextView: ClientMatchView;
}

export interface BattleDirectorCallbacks {
  getLocale: () => Locale;
  getDisplayedView: () => ClientMatchView | null;
  setDisplayedView: (view: ClientMatchView) => void;
  isActiveSession: () => boolean;
  syncSceneFromView: (view: ClientMatchView, immediate?: boolean) => void;
  onRenderHud: () => void;
  onResolutionComplete: (result: Extract<ActionResult, { ok: true }>, resolvedView: ClientMatchView) => void;
}

/**
 * Choreographs combat beams, ricochets, scans, and localized popups with
 * centrally tracked timers so leaving or restarting a match never leaks stale callbacks.
 */
export class BattleDirector {
  private readonly queue: QueuedResolution[] = [];
  private readonly timers = new Set<number>();
  private animating = false;

  constructor(
    private readonly arena: ArenaScene,
    private readonly sound: SoundEngine,
    private readonly cb: BattleDirectorCallbacks,
  ) {}

  isAnimating(): boolean {
    return this.animating;
  }

  scheduleTimer(fn: () => void, delayMs: number): number {
    const id = window.setTimeout(() => {
      this.timers.delete(id);
      fn();
    }, delayMs);
    this.timers.add(id);
    return id;
  }

  clear(): void {
    for (const id of this.timers) {
      window.clearTimeout(id);
    }
    this.timers.clear();
    this.queue.length = 0;
    this.animating = false;
  }

  enqueue(item: QueuedResolution): void {
    this.queue.push(item);
    this.drain();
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

  private applyIncrementalImpact(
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
    const t = DICTIONARIES[this.cb.getLocale()];
    if (impact.outcome === 'miss') return { text: t.popupVoid, tone: 'void' };
    if (impact.outcome === 'shattered') return { text: t.popupShattered, tone: 'shattered' };
    if (impact.combo >= 2) return { text: t.popupChain(impact.combo), tone: 'chain' };
    return { text: t.popupHit, tone: 'hit' };
  }

  private triggerImpactFeedback(targetSide: BoardSide, impact: ShotImpact): void {
    const current = this.cb.getDisplayedView();
    if (current) {
      const updated = this.applyIncrementalImpact(current, targetSide, impact);
      this.cb.setDisplayedView(updated);
      this.cb.syncSceneFromView(updated, false);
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
      combo: impact.combo,
    });
    if (impact.outcome === 'miss') {
      this.sound.playMiss();
    } else if (impact.outcome === 'shattered') {
      this.sound.playShatter(impact.combo);
    } else {
      this.sound.playHit(impact.combo);
    }
  }

  private drain(): void {
    if (this.animating) return;
    const next = this.queue.shift();
    if (!next) {
      this.cb.onRenderHud();
      return;
    }

    this.animating = true;
    const currentView = this.cb.getDisplayedView() ?? next.nextView;
    const targetSide: BoardSide = next.result.defender === currentView.viewerIndex ? 'self' : 'enemy';

    const completeStep = (delayMs: number) => {
      this.scheduleTimer(() => {
        if (!this.cb.isActiveSession()) return;
        this.finishStep(next.result, next.nextView);
      }, delayMs);
    };

    if (next.result.kind === 'scan') {
      const t = DICTIONARIES[this.cb.getLocale()];
      this.sound.playEchoScan(next.result.scan.count);
      this.arena.playScanFx(targetSide, next.result.scan, t.popupScan(next.result.scan.label));
      this.cb.setDisplayedView(next.nextView);
      this.cb.syncSceneFromView(next.nextView, false);
      this.cb.onRenderHud();
      completeStep(next.nextView.config.quickBattle ? 1550 : 720);
      return;
    }

    const [primary, secondary] = next.result.impacts;
    if (!primary) {
      this.finishStep(next.result, next.nextView);
      return;
    }

    const isRicochet = next.result.kind === 'ricochet';
    const beamColor = isRicochet ? 0xffd644 : targetSide === 'enemy' ? 0x2ef2ff : 0xff2d8d;
    this.sound.playShot(isRicochet);

    // Pre-build shattered wireframe holograms during projectile flight (360ms before impact)
    if (primary.outcome === 'shattered' && primary.resonator) {
      this.arena.prepareShatterHologram(targetSide, primary.resonator);
    }
    if (secondary?.outcome === 'shattered' && secondary.resonator) {
      this.arena.prepareShatterHologram(targetSide, secondary.resonator);
    }

    this.arena.launchShot({
      targetSide,
      row: primary.row,
      col: primary.col,
      color: beamColor,
      originCell: this.pickLaunchOrigin(currentView, targetSide),
      onImpact: () => {
        if (!this.cb.isActiveSession()) return;
        this.triggerImpactFeedback(targetSide, primary);

        if (secondary) {
          this.scheduleTimer(() => {
            if (!this.cb.isActiveSession()) return;
            const t = DICTIONARIES[this.cb.getLocale()];
            this.sound.playRicochetBounce();
            this.arena.launchRicochet({
              targetSide,
              from: { row: primary.row, col: primary.col },
              to: { row: secondary.row, col: secondary.col },
              popupText: t.popupRicochet,
              onImpact: () => {
                if (!this.cb.isActiveSession()) return;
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

  private finishStep(result: Extract<ActionResult, { ok: true }>, resolvedView: ClientMatchView): void {
    this.animating = false;
    if (this.queue.length > 0) {
      this.cb.setDisplayedView(resolvedView);
      this.cb.syncSceneFromView(resolvedView, false);
      this.drain();
      return;
    }
    this.cb.onResolutionComplete(result, resolvedView);
  }
}
