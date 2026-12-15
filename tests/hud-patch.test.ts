import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultProfile } from '../src/game/progression';
import { HudView, type HudActions, type HudSnapshot } from '../src/ui/hud';

interface FakeButton {
  textContent: string;
  disabled: boolean;
}

function createFakeRoot() {
  let innerHtmlWrites = 0;
  let currentHtml = '';
  const zoomVals: FakeButton[] = [{ textContent: '1.0×', disabled: false }];
  const zoomOutBtns: FakeButton[] = [{ textContent: '−', disabled: true }];
  const zoomInBtns: FakeButton[] = [{ textContent: '+', disabled: false }];

  const root = {
    dataset: {},
    get innerHTML() {
      return currentHtml;
    },
    set innerHTML(val: string) {
      innerHtmlWrites += 1;
      currentHtml = val;
    },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    querySelector: vi.fn(() => null),
    querySelectorAll: vi.fn((selector: string) => {
      if (selector === '.zoom-btn--val') return zoomVals;
      if (selector === '[data-action="zoom-out"]') return zoomOutBtns;
      if (selector === '[data-action="zoom-in"]') return zoomInBtns;
      return [];
    }),
  };

  return {
    root: root as unknown as HTMLElement,
    getWrites: () => innerHtmlWrites,
    zoomVals,
    zoomOutBtns,
    zoomInBtns,
  };
}

function makeBattleSnapshot(zoom = 1.0): HudSnapshot {
  return {
    screen: 'placement',
    locale: 'en',
    muted: false,
    qualityPreset: 'auto',
    cameraViewMode: 'perspective',
    settingsOpen: false,
    fleetPopoverSide: null,
    zoom,
    mode: 'ai',
    botDifficulty: 'operator',
    overdriveEnabled: true,
    quickBattle: false,
    leaveConfirmOpen: false,
    roomCode: '',
    joinCodeDraft: '',
    lanInvite: null,
    lanError: null,
    lanBusy: false,
    copiedLink: false,
    reconnecting: false,
    peerReconnecting: false,
    placementPlayerLabel: 'You',
    placementResonators: [],
    selectedType: 'titan',
    orientation: 'h',
    waitingOpponentFleet: false,
    handoffTargetLabel: 'Player 2',
    shieldTargetLabel: null,
    shieldKey: 0,
    matchView: null,
    selfLabel: 'You',
    enemyLabel: 'Operator',
    turnText: 'Your turn',
    isEnemyTurnTone: false,
    activeTool: 'fire',
    ghostActive: false,
    waitingRematch: false,
    peerDisconnected: false,
    peerLeftOpenRoom: false,
    matchmakingElapsedSec: 0,
    matchmakingSlow: false,
    turnSecondsLeft: null,
    turnNotice: null,
    forfeitOutcome: null,
    emotePopoverOpen: false,
    emoteCooldownActive: false,
    activeEmote: null,
    profile: createDefaultProfile(),
    profileOpen: false,
    profileTab: 'profile',
    nicknameDraft: '',
    nicknameBusy: false,
    nicknameStatus: null,
    nicknamePromptOpen: false,
    nicknamePromptDismissed: false,
    syncCodeRevealed: false,
    syncCodeCopied: false,
    syncCodeDraft: '',
    syncBusy: false,
    syncStatus: null,
    leaderboardLoading: false,
    leaderboardData: null,
    eloDelta: null,
    dailyDateKey: '2026-12-15',
    isDailyMatch: false,
    copiedResultCard: false,
    newlyUnlockedThemes: [],
  };
}

const noopActions = new Proxy(
  {},
  {
    get: () => () => undefined,
  },
) as unknown as HudActions;

describe('HudView incremental zoom patch and innerHTML deduplication', () => {
  it('updates the HUD quality even when the menu is closed and markup is unchanged', () => {
    const fake = createFakeRoot();
    const hud = new HudView(fake.root, noopActions);
    const snap = makeBattleSnapshot();
    hud.render(snap);
    expect(fake.root.dataset.quality).toBe('auto');
    hud.render({ ...snap, qualityPreset: 'high' });
    expect(fake.root.dataset.quality).toBe('high');
    expect(fake.getWrites()).toBe(1);
    hud.dispose();
  });

  beforeEach(() => {
    vi.stubGlobal('window', {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      location: { origin: 'http://localhost:5173' },
    });
    vi.stubGlobal('document', { activeElement: null });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('skips innerHTML rebuild when rendered snapshot HTML is unchanged', () => {
    const fake = createFakeRoot();
    const hud = new HudView(fake.root, noopActions);
    const snap = makeBattleSnapshot(1.0);

    hud.render(snap);
    expect(fake.getWrites()).toBe(1);

    // Calling render again with identical state must not rewrite innerHTML
    hud.render(snap);
    expect(fake.getWrites()).toBe(1);

    // Calling render with a changed flag rewrites once
    hud.render({ ...snap, settingsOpen: true });
    expect(fake.getWrites()).toBe(2);

    hud.dispose();
  });

  it('patches zoom label and button disabled state in-place without rebuilding HUD DOM', () => {
    const fake = createFakeRoot();
    const hud = new HudView(fake.root, noopActions);
    const snap = makeBattleSnapshot(1.0);

    hud.render(snap);
    expect(fake.getWrites()).toBe(1);

    hud.patchZoom(1.25);
    expect(fake.getWrites()).toBe(1);
    expect(fake.zoomVals[0]!.textContent).toBe('1.25×');
    expect(fake.zoomOutBtns[0]!.disabled).toBe(false);
    expect(fake.zoomInBtns[0]!.disabled).toBe(false);

    hud.patchZoom(1.55);
    expect(fake.getWrites()).toBe(1);
    expect(fake.zoomVals[0]!.textContent).toBe('1.55×');
    expect(fake.zoomOutBtns[0]!.disabled).toBe(false);
    expect(fake.zoomInBtns[0]!.disabled).toBe(true);

    // If render is called again with zoom 1.0 (matching cached HTML), DOM zoom still syncs back to 1.0×
    hud.render(snap);
    expect(fake.getWrites()).toBe(1);
    expect(fake.zoomVals[0]!.textContent).toBe('1.0×');
    expect(fake.zoomOutBtns[0]!.disabled).toBe(true);
    expect(fake.zoomInBtns[0]!.disabled).toBe(false);

    hud.dispose();
  });

  it('renders manual-confirm hotseat privacy curtain without an auto-dismiss progress bar', () => {
    const fake = createFakeRoot();
    const hud = new HudView(fake.root, noopActions);
    const snap: HudSnapshot = {
      ...makeBattleSnapshot(1.0),
      screen: 'battle',
      mode: 'hotseat',
      locale: 'uk',
      shieldTargetLabel: 'Гравець 2',
      shieldKey: 2,
    };

    hud.render(snap);
    expect(fake.root.innerHTML).toContain('Хід переходить: Гравець 2');
    expect(fake.root.innerHTML).toContain('data-action="reveal-shield"');
    expect(fake.root.innerHTML).toContain('btn btn--primary');
    expect(fake.root.innerHTML).not.toContain('shield-progress');

    hud.dispose();
  });

  it('renders post-game nickname prompt once and shows lobby profile dot when skipped without nickname', () => {
    const fake = createFakeRoot();
    const hud = new HudView(fake.root, noopActions);
    const finishedSnap: HudSnapshot = {
      ...makeBattleSnapshot(1.0),
      screen: 'finished',
      locale: 'uk',
      nicknamePromptOpen: true,
      matchView: {
        phase: 'finished',
        viewerIndex: 0,
        activePlayer: 0,
        winner: 0,
        tension: 0,
        config: { overdriveEnabled: true },
        self: {
          remainingSegments: 8,
          overdrive: 0,
          combo: 2,
          fleetStatus: [],
          stats: { shots: 24, hits: 20, maxCombo: 4, shattered: 10 },
        },
        enemy: {
          remainingSegments: 0,
          overdrive: 0,
          combo: 0,
          fleetStatus: [],
          stats: { shots: 20, hits: 12, maxCombo: 2, shattered: 5 },
        },
      } as unknown as HudSnapshot['matchView'],
    };

    hud.render(finishedSnap);
    expect(fake.root.innerHTML).toContain('postgame-nick-prompt');
    expect(fake.root.innerHTML).toContain('data-action="dismiss-nickname-prompt"');

    const lobbyDismissedSnap: HudSnapshot = {
      ...makeBattleSnapshot(1.0),
      screen: 'lobby',
      locale: 'uk',
      nicknamePromptDismissed: true,
    };
    hud.render(lobbyDismissedSnap);
    expect(fake.root.innerHTML).toContain('profile-pill__dot');

    const lobbyNamedSnap: HudSnapshot = {
      ...lobbyDismissedSnap,
      profile: { ...lobbyDismissedSnap.profile, nickname: 'NeonFox' },
    };
    hud.render(lobbyNamedSnap);
    expect(fake.root.innerHTML).not.toContain('profile-pill__dot');

    hud.dispose();
  });

  it('renders sync code pill as a direct click-to-reveal button without an eye icon', () => {
    const fake = createFakeRoot();
    const hud = new HudView(fake.root, noopActions);
    const base = makeBattleSnapshot(1.0);
    const profileSnap: HudSnapshot = {
      ...base,
      screen: 'lobby',
      locale: 'uk',
      profileOpen: true,
      profile: { ...base.profile, syncCode: 'PRSM-ABCD-2345' },
    };

    hud.render(profileSnap);
    expect(fake.root.innerHTML).toContain('class="sync-code-pill"');
    expect(fake.root.innerHTML).toContain('data-action="reveal-sync-code"');
    expect(fake.root.innerHTML).toContain('data-action="copy-sync-code"');
    expect(fake.root.innerHTML).not.toContain('sync-code-pill__icon');

    hud.dispose();
  });
});
