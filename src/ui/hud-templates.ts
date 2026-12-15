import type { BotDifficulty } from '../game/ai';
import {
  OVERDRIVE_MAX,
  QUICK_EMOTES,
  RESONATOR_CATALOG,
  type FleetStatusEntry,
  type ResonatorType,
} from '../game/engine.mjs';
import {
  ARENA_THEMES,
  getDailyChallengeNumber,
  getProfileAccuracy,
  getRankTier,
  isThemeUnlocked,
} from '../game/progression';
import type { Dictionary } from '../i18n';
import { MAX_ZOOM, MIN_ZOOM } from '../scene/camera-rig';
import type { QualityPreset } from '../scene/quality';
import type { HudSnapshot } from './hud';

export function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function gearIconSvg(): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`;
}

function soundIconSvg(muted: boolean): string {
  if (muted) {
    return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 5L6 9H2v6h4l5 4V5z"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`;
  }
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a9.5 9.5 0 0 1 0 14"/></svg>`;
}

function cameraViewIconSvg(topdown: boolean): string {
  if (topdown) {
    // Crisp flat 2D top-down grid icon
    return `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="2"/><line x1="3.5" y1="12" x2="20.5" y2="12"/><line x1="12" y1="3.5" x2="12" y2="20.5"/></svg>`;
  }
  // Angled 3D isometric plane icon
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><polygon points="12 3.5 21 8.5 12 13.5 3 8.5 12 3.5"/><polyline points="3 13.5 12 18.5 21 13.5"/></svg>`;
}

function emoteIconSvg(): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>`;
}

function trophyIconSvg(): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 21h8"/><path d="M12 17v4"/><path d="M7 4h10v5a5 5 0 0 1-10 0V4z"/><path d="M7 6H4a2 2 0 0 0 0 4h3"/><path d="M17 6h3a2 2 0 0 1 0 4h-3"/></svg>`;
}

export function formatTurnTimer(secondsLeft: number): string {
  return `${Math.max(0, Math.ceil(secondsLeft))}s`;
}

export function formatMatchmakingElapsed(elapsedSec: number): string {
  const safe = Math.max(0, Math.floor(elapsedSec));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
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

function renderFleetPopoverRows(status: FleetStatusEntry[], t: Dictionary): string {
  return status
    .map((entry) => {
      let units = '';
      for (let i = 0; i < entry.total; i += 1) {
        const alive = i < entry.remaining;
        const cells = '<span class="pip-cell"></span>'.repeat(entry.size);
        units += `<span class="pip-unit ${alive ? '' : 'pip-unit--dead'}">${cells}</span>`;
      }
      return `
        <div class="fleet-pop-row ${entry.remaining === 0 ? 'is-depleted' : ''}">
          <span class="fleet-pop-row__meta">
            <strong>${escapeHtml(entry.name)}</strong>
            <small>${escapeHtml(t.resonatorRole[entry.type])}</small>
          </span>
          <span class="fleet-pop-row__pips">${units}</span>
          <span class="fleet-pop-row__qty">${entry.remaining}/${entry.total}</span>
        </div>
      `;
    })
    .join('');
}

export function formatZoomLabel(zoom: number): string {
  return `${zoom.toFixed(2).replace(/0$/, '')}×`;
}

export function renderZoomControls(zoom: number, t: Dictionary, extraClass = ''): string {
  const canOut = zoom > MIN_ZOOM + 0.01;
  const canIn = zoom < MAX_ZOOM - 0.01;
  const zoomLabel = formatZoomLabel(zoom);
  return `
    <div class="zoom-bar hud-interactive ${extraClass}" role="group" aria-label="${escapeHtml(t.zoomResetLabel)}">
      <button type="button" class="icon-btn zoom-btn" data-action="zoom-out" aria-label="${escapeHtml(t.zoomOutLabel)}" title="${escapeHtml(t.zoomOutLabel)}" ${canOut ? '' : 'disabled'}>−</button>
      <button type="button" class="icon-btn zoom-btn zoom-btn--val" data-action="zoom-reset" aria-label="${escapeHtml(t.zoomResetLabel)}" title="${escapeHtml(t.zoomResetLabel)}">${zoomLabel}</button>
      <button type="button" class="icon-btn zoom-btn" data-action="zoom-in" aria-label="${escapeHtml(t.zoomInLabel)}" title="${escapeHtml(t.zoomInLabel)}" ${canIn ? '' : 'disabled'}>+</button>
    </div>
  `;
}

function renderSettingsPopover(snap: HudSnapshot, t: Dictionary): string {
  if (!snap.settingsOpen) return '';
  const qualityOptions: Array<{ id: QualityPreset; label: string }> = [
    { id: 'auto', label: t.qualityAuto },
    { id: 'high', label: t.qualityHigh },
    { id: 'medium', label: t.qualityMedium },
  ];
  const themesHtml = ARENA_THEMES.map((theme) => {
    const unlocked = isThemeUnlocked(snap.profile, theme.id);
    const active = snap.profile.selectedTheme === theme.id;
    return `
      <button
        type="button"
        class="theme-card theme-card--compact ${active ? 'is-active' : ''} ${unlocked ? '' : 'is-locked'}"
        data-theme-id="${theme.id}"
        title="${escapeHtml(t.themeUnlockHints[theme.id])}"
        ${unlocked ? '' : 'disabled'}
      >
        <span class="theme-swatches" aria-hidden="true">
          <i style="background:${theme.swatchA}"></i>
          <i style="background:${theme.swatchB}"></i>
        </span>
        <span class="theme-card__meta">
          <strong>${escapeHtml(t.themeNames[theme.id])}</strong>
          <small>${escapeHtml(t.themeUnlockHints[theme.id])}</small>
        </span>
      </button>
    `;
  }).join('');
  return `
    <div class="settings-popover hud-interactive" role="dialog" aria-label="${escapeHtml(t.settingsLabel)}">
      <div class="settings-row">
        <span class="settings-row__label">${escapeHtml(t.languageLabel)}</span>
        <div class="seg-group">
          <button type="button" class="seg-btn ${snap.locale === 'uk' ? 'is-active' : ''}" data-set-locale="uk">UA</button>
          <button type="button" class="seg-btn ${snap.locale === 'en' ? 'is-active' : ''}" data-set-locale="en">EN</button>
        </div>
      </div>
      <div class="settings-row">
        <span class="settings-row__label">${escapeHtml(t.qualityLabel)}</span>
        <div class="seg-group">
          ${qualityOptions
            .map(
              (opt) =>
                `<button type="button" class="seg-btn ${snap.qualityPreset === opt.id ? 'is-active' : ''}" data-set-quality="${opt.id}">${escapeHtml(opt.label)}</button>`,
            )
            .join('')}
        </div>
      </div>
      <div class="settings-row">
        <span class="settings-row__label">${escapeHtml(t.cameraViewLabel)}</span>
        <div class="seg-group">
          <button type="button" class="seg-btn ${snap.cameraViewMode === 'perspective' ? 'is-active' : ''}" data-set-camera-view="perspective">${escapeHtml(t.cameraView3D)}</button>
          <button type="button" class="seg-btn ${snap.cameraViewMode === 'topdown' ? 'is-active' : ''}" data-set-camera-view="topdown">${escapeHtml(t.cameraViewTop)}</button>
        </div>
      </div>
      <div class="settings-row">
        <span class="settings-row__label">${escapeHtml(t.soundLabel)}</span>
        <button type="button" class="seg-btn seg-btn--wide ${snap.muted ? '' : 'is-active'}" data-action="toggle-mute">
          ${soundIconSvg(snap.muted)}
          <span>${escapeHtml(snap.muted ? t.soundOff : t.soundOn)}</span>
        </button>
      </div>
      <div class="settings-themes">
        <span class="settings-row__label">${escapeHtml(t.themesSectionTitle)}</span>
        <div class="settings-themes__grid">${themesHtml}</div>
      </div>
    </div>
  `;
}

export function renderUtilities(
  snap: HudSnapshot,
  t: Dictionary,
  options: {
    includeLeave: boolean;
    includeZoomInline: boolean;
    showDirectLang?: boolean;
    includeViewToggle?: boolean;
    showProfileBtn?: boolean;
  },
): string {
  const isTopDown = snap.cameraViewMode === 'topdown';
  const rankTier = getRankTier(snap.profile);
  const showNickNudge = !snap.profile.nickname && snap.nicknamePromptDismissed;
  const profileTooltip = showNickNudge ? t.nicknameNudgeHint : t.profileTitle;
  return `
    <div class="utility-bar hud-interactive">
      ${options.includeZoomInline ? renderZoomControls(snap.zoom, t, 'zoom-bar--inline') : ''}
      <div class="utility-actions">
        ${
          options.showProfileBtn
            ? `<button
                type="button"
                class="icon-btn profile-pill ${snap.profileOpen ? 'is-open' : ''} ${showNickNudge ? 'has-nick-nudge' : ''}"
                data-action="toggle-profile"
                aria-expanded="${snap.profileOpen ? 'true' : 'false'}"
                aria-label="${escapeHtml(showNickNudge ? t.nicknameNudgeHint : t.profileButtonLabel)}"
                title="${escapeHtml(profileTooltip)}"
              >
                ${trophyIconSvg()}
                <span>${escapeHtml(t.rankNames[rankTier])}</span>
                ${showNickNudge ? '<span class="profile-pill__dot" aria-hidden="true"></span>' : ''}
              </button>`
            : ''
        }
        ${
          options.includeViewToggle
            ? `<button
                type="button"
                class="icon-btn view-pill ${isTopDown ? 'is-open' : ''}"
                data-action="toggle-camera-view"
                aria-pressed="${isTopDown ? 'true' : 'false'}"
                aria-label="${escapeHtml(t.cameraViewToggleAria)}"
                title="${escapeHtml(t.cameraViewToggleAria)}"
              >
                ${cameraViewIconSvg(isTopDown)}
                <span>${escapeHtml(isTopDown ? t.cameraViewTop : t.cameraView3D)}</span>
              </button>`
            : ''
        }
        ${
          options.showDirectLang
            ? `<button
                type="button"
                class="icon-btn lang-pill"
                data-action="toggle-locale"
                aria-label="${escapeHtml(t.localeToggleAria)}"
                title="${escapeHtml(t.localeToggleAria)}"
              >
                <span class="lang-pill__item ${snap.locale === 'uk' ? 'is-active' : ''}">UA</span>
                <span class="lang-pill__sep" aria-hidden="true">/</span>
                <span class="lang-pill__item ${snap.locale === 'en' ? 'is-active' : ''}">EN</span>
              </button>`
            : ''
        }
        <div class="settings-anchor">
          <button
            type="button"
            class="icon-btn ${snap.settingsOpen ? 'is-open' : ''}"
            data-action="toggle-settings"
            aria-expanded="${snap.settingsOpen ? 'true' : 'false'}"
            aria-label="${escapeHtml(t.settingsLabel)}"
            title="${escapeHtml(t.settingsLabel)}"
          >
            ${gearIconSvg()}
          </button>
          ${renderSettingsPopover(snap, t)}
        </div>
        ${options.includeLeave ? `<button type="button" class="icon-btn icon-btn--danger" data-action="leave">${escapeHtml(t.leaveLabel)}</button>` : ''}
      </div>
    </div>
  `;
}

function canNativeShare(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.share === 'function';
}

function renderPeerLeftOpenRoomOverlay(snap: HudSnapshot, t: Dictionary): string {
  if (!snap.peerLeftOpenRoom) return '';
  const hasShare = canNativeShare();
  return `
    <div class="curtain-overlay hud-interactive">
      <div class="curtain-card">
        <h2>${escapeHtml(t.opponentLeftRoomTitle)}</h2>
        <p>${escapeHtml(t.opponentLeftRoomHint)}</p>
        ${
          snap.roomCode
            ? `<div class="room-code-display room-code-display--compact">
                <span>${escapeHtml(t.roomCodeLabel)}</span>
                <span class="room-code-display__value">${escapeHtml(snap.roomCode)}</span>
              </div>`
            : ''
        }
        <div class="card-actions">
          ${
            snap.roomCode && hasShare
              ? `<button type="button" class="btn btn--primary" data-action="share-invite">
                  ${escapeHtml(t.shareLink)}
                </button>`
              : ''
          }
          ${
            snap.roomCode
              ? `<button type="button" class="btn ${hasShare ? '' : 'btn--primary'}" data-action="copy-invite">
                  ${escapeHtml(snap.copiedLink ? t.copied : t.copyLink)}
                </button>`
              : ''
          }
          <button type="button" class="btn" data-action="leave">${escapeHtml(t.lobbyAction)}</button>
        </div>
      </div>
    </div>
  `;
}

function renderLeaveConfirmModal(snap: HudSnapshot, t: Dictionary): string {
  if (!snap.leaveConfirmOpen) return '';
  const title = snap.mode === 'lan' ? t.leaveConfirmLanTitle : t.leaveConfirmTitle;
  return `
    <div class="modal-backdrop hud-interactive" data-backdrop-cancel="1" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
      <div class="modal-card">
        <h3>${escapeHtml(title)}</h3>
        <p>${escapeHtml(t.leaveConfirmBody)}</p>
        <div class="card-actions">
          <button type="button" class="btn btn--magenta" data-action="confirm-leave">${escapeHtml(t.leaveConfirmYes)}</button>
          <button type="button" class="btn btn--primary" data-action="cancel-leave">${escapeHtml(t.leaveConfirmNo)}</button>
        </div>
      </div>
    </div>
  `;
}

function renderShutterBars(): string {
  return `<div class="curtain-bars" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i></div>`;
}

export function renderProfileModal(snap: HudSnapshot, t: Dictionary): string {
  if (!snap.profileOpen) return '';
  const rank = getRankTier(snap.profile);
  const accuracy = getProfileAccuracy(snap.profile);
  const dailyNum = getDailyChallengeNumber(snap.dailyDateKey);

  const tabsHtml = `
    <div class="profile-tabs" role="tablist">
      <button type="button" role="tab" aria-selected="${snap.profileTab === 'profile' ? 'true' : 'false'}" class="profile-tab ${snap.profileTab === 'profile' ? 'is-active' : ''}" data-profile-tab="profile">
        ${escapeHtml(t.profileTabProfile)}
      </button>
      <button type="button" role="tab" aria-selected="${snap.profileTab === 'daily' ? 'true' : 'false'}" class="profile-tab ${snap.profileTab === 'daily' ? 'is-active' : ''}" data-profile-tab="daily">
        ${escapeHtml(t.profileTabDaily)}
      </button>
      <button type="button" role="tab" aria-selected="${snap.profileTab === 'elo' ? 'true' : 'false'}" class="profile-tab ${snap.profileTab === 'elo' ? 'is-active' : ''}" data-profile-tab="elo">
        ${escapeHtml(t.profileTabElo)}
      </button>
    </div>
  `;

  let bodyHtml = '';
  if (snap.profileTab === 'profile') {
    const syncCodeText = snap.profile.syncCode
      ? snap.syncCodeRevealed
        ? snap.profile.syncCode
        : 'PRSM-••••-••••'
      : '—';
    const syncToggleLabel = snap.syncCodeRevealed ? t.syncHideCode : t.syncRevealCode;
    const currentNickname = snap.profile.nickname ?? '';
    const normalizedDraft = snap.nicknameDraft.trim().replace(/\s+/g, ' ');
    const nicknameUnchanged = currentNickname.length > 0 && normalizedDraft === currentNickname;
    const nicknameSubmitDisabled = snap.nicknameBusy || normalizedDraft.length < 3 || nicknameUnchanged;
    const nicknameBtnLabel = currentNickname ? t.nicknameChange : t.nicknameSave;

    bodyHtml = `
      <form class="cloud-field-form" data-form="save-nickname">
        <label class="cloud-field-label" for="nickname-input">${escapeHtml(t.nicknameLabel)}</label>
        <div class="cloud-field-row">
          <input
            id="nickname-input"
            class="cloud-input"
            type="text"
            maxlength="16"
            autocomplete="off"
            spellcheck="false"
            data-current-nickname="${escapeHtml(currentNickname)}"
            value="${escapeHtml(snap.nicknameDraft)}"
            placeholder="${escapeHtml(t.nicknamePlaceholder)}"
          />
          <button type="submit" class="btn btn--primary btn--sm" ${nicknameSubmitDisabled ? 'disabled' : ''}>
            ${escapeHtml(nicknameBtnLabel)}
          </button>
        </div>
        ${
          snap.nicknameStatus
            ? `<div class="cloud-status cloud-status--${snap.nicknameStatus.kind}" role="status">${escapeHtml(snap.nicknameStatus.text)}</div>`
            : ''
        }
      </form>
      <div class="stats-grid">
        <div class="stat-box"><strong>${snap.profile.wins}</strong><span>${escapeHtml(t.profileWins)}</span></div>
        <div class="stat-box"><strong>${accuracy}%</strong><span>${escapeHtml(t.profileAccuracy)}</span></div>
        <div class="stat-box"><strong>${snap.profile.bestCombo}×</strong><span>${escapeHtml(t.profileBestCombo)}</span></div>
        <div class="stat-box"><strong>${snap.profile.dailyStreak}</strong><span>${escapeHtml(t.profileDailyStreak)}</span></div>
      </div>
      <div class="sync-section">
        <div class="themes-section__title">${escapeHtml(t.syncSectionTitle)}</div>
        <p class="sync-hint">${escapeHtml(t.syncSectionHint)}</p>
        <div class="sync-own-row">
          <button
            type="button"
            class="sync-code-pill"
            data-action="reveal-sync-code"
            aria-pressed="${snap.syncCodeRevealed ? 'true' : 'false'}"
            aria-label="${escapeHtml(syncToggleLabel)}"
            title="${escapeHtml(syncToggleLabel)}"
            ${snap.profile.syncCode ? '' : 'disabled'}
          >
            ${escapeHtml(syncCodeText)}
          </button>
          ${
            snap.profile.syncCode
              ? `<button type="button" class="btn btn--sm" data-action="copy-sync-code">
                  ${escapeHtml(snap.syncCodeCopied ? t.syncCopied : t.syncCopyCode)}
                </button>`
              : ''
          }
        </div>
        <form class="cloud-field-row" data-form="link-sync-code">
          <input
            id="sync-code-input"
            class="cloud-input cloud-input--mono"
            type="text"
            maxlength="14"
            autocomplete="off"
            spellcheck="false"
            value="${escapeHtml(snap.syncCodeDraft)}"
            placeholder="${escapeHtml(t.syncInputPlaceholder)}"
          />
          <button type="submit" class="btn btn--magenta btn--sm" ${snap.syncBusy || snap.syncCodeDraft.trim().length < 8 ? 'disabled' : ''}>
            ${escapeHtml(t.syncRestoreAction)}
          </button>
        </form>
        ${
          snap.syncStatus
            ? `<div class="cloud-status cloud-status--${snap.syncStatus.kind}" role="status">${escapeHtml(snap.syncStatus.text)}</div>`
            : ''
        }
      </div>
    `;
  } else {
    const data = snap.leaderboardData;
    if (snap.leaderboardLoading) {
      bodyHtml = `<div class="lb-empty">${escapeHtml(t.leaderboardLoading)}</div>`;
    } else if (!data || data.tab !== snap.profileTab) {
      bodyHtml = `<div class="lb-empty">${escapeHtml(t.leaderboardOffline)}</div>`;
    } else if (data.tab === 'daily') {
      const rowsHtml =
        data.entries.length === 0
          ? `<div class="lb-empty">${escapeHtml(t.leaderboardDailyEmpty)}</div>`
          : `
            <div class="lb-table">
              <div class="lb-row lb-row--head">
                <span class="lb-head-rank">#</span>
                <span>${escapeHtml(t.leaderboardColPlayer)}</span>
                <span class="lb-head-num">${escapeHtml(t.leaderboardColShots)}</span>
                <span class="lb-head-num">${escapeHtml(t.leaderboardColAcc)}</span>
              </div>
              ${data.entries
                .map(
                  (e) => `
                    <div class="lb-row ${e.isSelf ? 'is-self' : ''}">
                      <span class="lb-rank">${e.rank}</span>
                      <span class="lb-name">${escapeHtml(e.nickname)}</span>
                      <span class="lb-val">${e.shots}</span>
                      <span class="lb-val">${e.accuracy}%</span>
                    </div>
                  `,
                )
                .join('')}
            </div>
            ${
              data.selfEntry && !data.entries.some((e) => e.isSelf)
                ? `<div class="lb-self-footer">
                    <span>${escapeHtml(t.leaderboardYourRank)}: <strong>#${data.selfEntry.rank}</strong></span>
                    <span>${data.selfEntry.shots} · ${data.selfEntry.accuracy}%</span>
                  </div>`
                : ''
            }
          `;
      bodyHtml = `
        <div class="lb-subhead">${escapeHtml(t.modeDaily(dailyNum))} · ${escapeHtml(data.dateKey)}</div>
        ${rowsHtml}
      `;
    } else {
      const rowsHtml =
        data.entries.length === 0
          ? `<div class="lb-empty">${escapeHtml(t.leaderboardEloEmpty)}</div>`
          : `
            <div class="lb-table">
              <div class="lb-row lb-row--head">
                <span class="lb-head-rank">#</span>
                <span>${escapeHtml(t.leaderboardColPlayer)}</span>
                <span class="lb-head-num">${escapeHtml(t.leaderboardColElo)}</span>
                <span class="lb-head-num">${escapeHtml(t.leaderboardColWins)}</span>
              </div>
              ${data.entries
                .map(
                  (e) => `
                    <div class="lb-row ${e.isSelf ? 'is-self' : ''}">
                      <span class="lb-rank">${e.rank}</span>
                      <span class="lb-name">${escapeHtml(e.nickname)}</span>
                      <span class="lb-val lb-val--elo">${e.elo}</span>
                      <span class="lb-val">${e.onlineWins}</span>
                    </div>
                  `,
                )
                .join('')}
            </div>
            ${
              data.selfEntry && !data.entries.some((e) => e.isSelf)
                ? `<div class="lb-self-footer">
                    <span>${escapeHtml(t.leaderboardYourRank)}: <strong>#${data.selfEntry.rank}</strong></span>
                    <span>${data.selfEntry.elo} ELO</span>
                  </div>`
                : ''
            }
          `;
      bodyHtml = rowsHtml;
    }
  }

  return `
    <div class="modal-backdrop hud-interactive" data-backdrop-profile="1" role="dialog" aria-modal="true" aria-label="${escapeHtml(t.profileTitle)}">
      <div class="modal-card modal-card--profile">
        <div class="profile-head">
          <h3>${escapeHtml(snap.profile.nickname || t.rankNames[rank])}</h3>
          <div class="profile-badges">
            <span class="rank-badge">${escapeHtml(t.rankNames[rank])}</span>
            <span class="elo-badge">${snap.profile.elo} ELO</span>
          </div>
        </div>
        ${tabsHtml}
        <div class="profile-tab-body">
          ${bodyHtml}
        </div>
        <div class="card-actions">
          <button type="button" class="btn btn--primary" data-action="toggle-profile">${escapeHtml(t.profileClose)}</button>
        </div>
      </div>
    </div>
  `;
}

export function renderLobbyBody(snap: HudSnapshot, t: Dictionary): string {
  const dailyNum = getDailyChallengeNumber(snap.dailyDateKey);
  const dailyRec = snap.profile.dailyHistory[snap.dailyDateKey];
  const dailyBadge = dailyRec?.won ? t.modeDailyDoneBadge(dailyRec.shots) : t.modeDailyTodayBadge;
  return `
    <p class="brand-tagline">${escapeHtml(t.tagline)}</p>
    <div class="mode-list">
      <button type="button" class="mode-btn mode-btn--daily" data-action="start-daily">
        <span class="mode-btn__head">
          <span class="mode-btn__title">${escapeHtml(t.modeDaily(dailyNum))}</span>
          <span class="daily-pill ${dailyRec?.won ? 'is-done' : ''}">${escapeHtml(dailyBadge)}</span>
        </span>
        <span class="mode-btn__hint">${escapeHtml(t.modeDailyHint)}</span>
      </button>
      <button type="button" class="mode-btn mode-btn--lan" data-action="open-lan">
        <span class="mode-btn__title">${escapeHtml(t.modeLan)}</span>
        <span class="mode-btn__hint">${escapeHtml(t.modeLanHint)}</span>
      </button>
      <button type="button" class="mode-btn" data-action="open-ai">
        <span class="mode-btn__title">${escapeHtml(t.modeAi)}</span>
        <span class="mode-btn__hint">${escapeHtml(t.modeAiHint)}</span>
      </button>
      <button type="button" class="mode-btn mode-btn--hotseat" data-action="open-hotseat">
        <span class="mode-btn__title">${escapeHtml(t.modeHotseat)}</span>
        <span class="mode-btn__hint">${escapeHtml(t.modeHotseatHint)}</span>
      </button>
    </div>
  `;
}

export function renderAiSetupBody(snap: HudSnapshot, t: Dictionary): string {
  const levels: BotDifficulty[] = ['cadet', 'operator', 'architect'];
  return `
    <p class="brand-tagline">${escapeHtml(t.aiSetupHint)}</p>
    <div class="submenu-section">
      <div class="submenu-label">${escapeHtml(t.botDifficultyLabel)}</div>
      <div class="bot-level-stack" role="radiogroup" aria-label="${escapeHtml(t.botDifficultyLabel)}">
        ${levels
          .map(
            (lvl) => `
              <button
                type="button"
                role="radio"
                aria-checked="${snap.botDifficulty === lvl ? 'true' : 'false'}"
                class="bot-level-card ${snap.botDifficulty === lvl ? 'is-active' : ''}"
                data-set-bot-difficulty="${lvl}"
              >
                <strong>${escapeHtml(t.botDifficultyName[lvl])}</strong>
                <small>${escapeHtml(t.botDifficultyBlurb[lvl])}</small>
              </button>
            `,
          )
          .join('')}
      </div>
    </div>
    <label class="toggle-row">
      <input type="checkbox" data-toggle="overdrive" ${snap.overdriveEnabled ? 'checked' : ''} />
      <span>
        <span class="toggle-row__label">${escapeHtml(t.overdriveLabel)}</span>
        <span class="toggle-row__hint">${escapeHtml(t.overdriveHint)}</span>
      </span>
    </label>
    <button type="button" class="btn btn--primary" data-action="start-ai">
      ${escapeHtml(t.startBattleAction)}
    </button>
    <button type="button" class="btn" data-action="leave">${escapeHtml(t.backAction)}</button>
  `;
}

export function renderHotseatSetupBody(snap: HudSnapshot, t: Dictionary): string {
  return `
    <p class="brand-tagline">${escapeHtml(t.hotseatSetupHint)}</p>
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
    <button type="button" class="btn btn--primary" data-action="start-hotseat">
      ${escapeHtml(t.startDuelAction)}
    </button>
    <button type="button" class="btn" data-action="leave">${escapeHtml(t.backAction)}</button>
  `;
}

export function renderLanSetupBody(snap: HudSnapshot, t: Dictionary): string {
  return `
    <p class="brand-tagline">${escapeHtml(t.openOnWifiHint)}</p>
    ${snap.lanError ? `<div class="error-banner" role="alert">${escapeHtml(snap.lanError)}</div>` : ''}
    <button type="button" class="btn btn--primary btn--quickmatch" data-action="quick-match" ${snap.lanBusy ? 'disabled' : ''}>
      <span class="quickmatch-btn__title">
        <span class="radar-dot" aria-hidden="true"></span>
        ${escapeHtml(t.quickMatchAction)}
      </span>
      <span class="quickmatch-btn__hint">${escapeHtml(t.quickMatchHint)}</span>
    </button>
    <label class="toggle-row">
      <input type="checkbox" data-toggle="overdrive" ${snap.overdriveEnabled ? 'checked' : ''} />
      <span>
        <span class="toggle-row__label">${escapeHtml(t.overdriveLabel)}</span>
        <span class="toggle-row__hint">${escapeHtml(t.overdriveHint)}</span>
      </span>
    </label>
    <div class="section-divider"><span>${escapeHtml(t.privateRoomDivider)}</span></div>
    <button type="button" class="btn" data-action="lan-create" ${snap.lanBusy ? 'disabled' : ''}>
      ${escapeHtml(t.createRoom)}
    </button>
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

export function renderLanMatchmakingBody(snap: HudSnapshot, t: Dictionary): string {
  return `
    <div class="matchmaking-card">
      <div class="radar-spinner" aria-hidden="true">
        <span></span><span></span><span></span>
      </div>
      <h2 class="matchmaking-title">${escapeHtml(t.matchmakingTitle)}</h2>
      <div class="matchmaking-meta">
        <span class="matchmaking-timer" data-queue-timer>${escapeHtml(formatMatchmakingElapsed(snap.matchmakingElapsedSec))}</span>
        ${snap.overdriveEnabled ? `<span class="room-chip">${escapeHtml(t.overdriveLabel)}</span>` : ''}
      </div>
      <p class="brand-tagline">${escapeHtml(snap.matchmakingSlow ? t.matchmakingSlowHint : t.matchmakingHint)}</p>
      <div class="card-actions">
        ${
          snap.matchmakingSlow
            ? `<button type="button" class="btn btn--primary" data-action="matchmaking-bot">
                ${escapeHtml(t.matchmakingPlayBot)}
              </button>`
            : ''
        }
        <button type="button" class="btn" data-action="cancel-quick-match">
          ${escapeHtml(t.matchmakingCancel)}
        </button>
      </div>
    </div>
  `;
}

export function renderLanWaitingBody(snap: HudSnapshot, t: Dictionary): string {
  const inviteUrl = snap.lanInvite?.roomUrl ?? `${window.location.origin}/?room=${snap.roomCode}`;
  const qrHint = snap.lanInvite?.isPublic ? t.scanQrHintPublic : t.scanQrHint;
  const hasShare = canNativeShare();
  return `
    <div class="room-code-display">
      <span>${escapeHtml(t.roomCodeLabel)}</span>
      <span class="room-code-display__value">${escapeHtml(snap.roomCode)}</span>
    </div>
    <p class="brand-tagline">${escapeHtml(qrHint)}</p>
    <div class="qr-frame">
      ${snap.lanInvite?.qrDataUrl ? `<img src="${snap.lanInvite.qrDataUrl}" alt="QR ${escapeHtml(snap.roomCode)}" />` : ''}
      <div class="invite-url">${escapeHtml(inviteUrl)}</div>
      <div class="invite-actions">
        ${
          hasShare
            ? `<button type="button" class="btn btn--primary" data-action="share-invite">
                ${escapeHtml(t.shareLink)}
              </button>`
            : ''
        }
        <button type="button" class="btn ${hasShare ? '' : 'btn--primary'}" data-action="copy-invite">
          ${escapeHtml(snap.copiedLink ? t.copied : t.copyLink)}
        </button>
      </div>
    </div>
    <p class="waiting-note">${escapeHtml(t.waitingOpponent)}</p>
    <button type="button" class="btn" data-action="leave">${escapeHtml(t.backAction)}</button>
  `;
}

export function renderPlacementScreen(snap: HudSnapshot, t: Dictionary): string {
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

  return `
    <header class="top-bar top-bar--placement">
      <div class="top-left-slot">${snap.roomCode ? `<span class="room-chip">${escapeHtml(t.roomCodeLabel)}: ${escapeHtml(snap.roomCode)}</span>` : ''}</div>
      <div class="turn-pill-stack">
        <div class="turn-pill">${escapeHtml(t.placementTitle(snap.placementPlayerLabel))}</div>
        ${snap.waitingOpponentFleet ? `<div class="combo-chip">${escapeHtml(t.waitingOpponentFleet)}</div>` : ''}
        ${snap.reconnecting ? `<div class="reconnect-chip">${escapeHtml(t.reconnectingNotice)}</div>` : ''}
        ${snap.peerReconnecting ? `<div class="reconnect-chip">${escapeHtml(t.peerReconnectingNotice)}</div>` : ''}
      </div>
      <div class="top-right-group">
        ${renderUtilities(snap, t, { includeLeave: true, includeZoomInline: true, includeViewToggle: true })}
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
    ${renderPeerLeftOpenRoomOverlay(snap, t)}
    ${renderLeaveConfirmModal(snap, t)}
  `;
}

export function renderHandoffScreen(snap: HudSnapshot, t: Dictionary): string {
  return `
    <header class="top-bar top-bar--lobby">
      ${renderUtilities(snap, t, { includeLeave: true, includeZoomInline: false })}
    </header>
    <div class="curtain-overlay curtain-overlay--shutter hud-interactive">
      ${renderShutterBars()}
      <div class="curtain-card">
        <h2>${escapeHtml(t.handoffTitle(snap.handoffTargetLabel))}</h2>
        <p>${escapeHtml(t.handoffPlacementBody)}</p>
        <button type="button" class="btn btn--primary" data-action="continue-handoff">
          ${escapeHtml(t.handoffContinue)}
        </button>
      </div>
    </div>
    ${renderLeaveConfirmModal(snap, t)}
  `;
}

export function renderBattleScreen(snap: HudSnapshot, t: Dictionary): string {
  const view = snap.matchView;
  const isMyTurn = view !== null && view.activePlayer === view.viewerIndex && view.phase === 'battle';
  const combo = view ? view.self.combo : 0;
  const showOverdrive = snap.screen === 'battle' && view !== null && view.config.overdriveEnabled;
  const odCharge = view?.self.overdrive ?? 0;
  const odReady = isMyTurn && odCharge >= OVERDRIVE_MAX;

  let overlayHtml = '';
  if (snap.peerLeftOpenRoom) {
    overlayHtml = renderPeerLeftOpenRoomOverlay(snap, t);
  } else if (snap.peerDisconnected) {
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
      <div class="curtain-overlay curtain-overlay--shield curtain-overlay--shutter hud-interactive" data-shield-key="${snap.shieldKey}">
        ${renderShutterBars()}
        <div class="curtain-card">
          <h2>${escapeHtml(t.shieldTitle(snap.shieldTargetLabel))}</h2>
          <p>${escapeHtml(t.shieldBody)}</p>
          <button type="button" class="btn btn--primary" data-action="reveal-shield">${escapeHtml(t.shieldRevealNow)}</button>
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
    const forfeitText =
      snap.forfeitOutcome === 'won'
        ? t.victoryForfeitHint
        : snap.forfeitOutcome === 'lost'
          ? t.defeatForfeitHint
          : null;
    const endgameEmotesHtml =
      snap.mode === 'lan'
        ? `<div class="emote-row emote-row--endgame">
            ${QUICK_EMOTES.map(
              (id) =>
                `<button type="button" class="emote-pill" data-emote="${id}" ${snap.emoteCooldownActive ? 'disabled' : ''}>${escapeHtml(t.emoteLabels[id])}</button>`,
            ).join('')}
          </div>`
        : '';
    const dailyNum = getDailyChallengeNumber(snap.dailyDateKey);
    const unlockBannerHtml =
      snap.newlyUnlockedThemes.length > 0
        ? `<div class="unlock-banner">${escapeHtml(
            t.themeUnlockedToast(snap.newlyUnlockedThemes.map((id) => t.themeNames[id]).join(', ')),
          )}</div>`
        : '';
    const eloDeltaHtml =
      snap.eloDelta !== null
        ? `<div class="elo-delta-pill ${snap.eloDelta.delta >= 0 ? 'is-gain' : 'is-loss'}">${escapeHtml(
            t.eloDeltaLabel(snap.eloDelta.delta, snap.eloDelta.after),
          )}</div>`
        : '';
    const postgameNickPromptHtml =
      snap.nicknamePromptOpen && !snap.profile.nickname
        ? `<form class="postgame-nick-prompt" data-form="save-nickname">
            <div class="postgame-nick-prompt__head">
              <span class="postgame-nick-prompt__title">${escapeHtml(t.nicknamePromptTitle)}</span>
              <button type="button" class="postgame-nick-prompt__skip" data-action="dismiss-nickname-prompt">
                ${escapeHtml(t.nicknamePromptSkip)}
              </button>
            </div>
            <p class="postgame-nick-prompt__hint">${escapeHtml(t.nicknamePromptHint)}</p>
            <div class="cloud-field-row">
              <input
                id="nickname-input"
                class="cloud-input"
                type="text"
                maxlength="16"
                autocomplete="off"
                spellcheck="false"
                data-current-nickname=""
                value="${escapeHtml(snap.nicknameDraft)}"
                placeholder="${escapeHtml(t.nicknamePlaceholder)}"
              />
              <button type="submit" class="btn btn--primary btn--sm" ${snap.nicknameBusy || snap.nicknameDraft.trim().replace(/\s+/g, ' ').length < 3 ? 'disabled' : ''}>
                ${escapeHtml(t.nicknameSave)}
              </button>
            </div>
            ${
              snap.nicknameStatus
                ? `<div class="cloud-status cloud-status--${snap.nicknameStatus.kind}" role="status">${escapeHtml(snap.nicknameStatus.text)}</div>`
                : ''
            }
          </form>`
        : '';
    overlayHtml = `
      <div class="curtain-overlay curtain-overlay--endgame hud-interactive">
        <div class="curtain-card">
          ${snap.isDailyMatch ? `<span class="daily-pill daily-pill--endgame">${escapeHtml(t.dailyBadge(dailyNum))}</span>` : ''}
          <h2>${escapeHtml(heading)}</h2>
          ${eloDeltaHtml}
          ${forfeitText ? `<p class="forfeit-note">${escapeHtml(forfeitText)}</p>` : ''}
          ${unlockBannerHtml}
          <div class="stats-grid">
            <div class="stat-box"><strong>${stats.shots}</strong><span>${escapeHtml(t.statShots)}</span></div>
            <div class="stat-box"><strong>${accuracy}%</strong><span>${escapeHtml(t.statAccuracy)}</span></div>
            <div class="stat-box"><strong>${stats.maxCombo}×</strong><span>${escapeHtml(t.statMaxCombo)}</span></div>
            <div class="stat-box"><strong>${stats.shattered}</strong><span>${escapeHtml(t.statShattered)}</span></div>
          </div>
          ${postgameNickPromptHtml}
          ${endgameEmotesHtml}
          ${snap.waitingRematch ? `<p class="waiting-note">${escapeHtml(t.waitingRematch)}</p>` : ''}
          <div class="card-actions">
            <button type="button" class="btn btn--gold" data-action="share-result">
              ${escapeHtml(snap.copiedResultCard ? t.shareResultCopied : t.shareResultAction)}
            </button>
            <button type="button" class="btn btn--primary" data-action="rematch" ${snap.waitingRematch ? 'disabled' : ''}>
              ${escapeHtml(t.rematchAction)}
            </button>
            <button type="button" class="btn" data-action="leave">${escapeHtml(t.lobbyAction)}</button>
          </div>
        </div>
      </div>
    `;
  }

  const selfOpen = snap.fleetPopoverSide === 'self';
  const enemyOpen = snap.fleetPopoverSide === 'enemy';

  return `
    <header class="top-bar top-bar--battle">
      ${
        view
          ? `<div class="status-anchor status-anchor--self hud-interactive">
              <button
                type="button"
                class="status-wing status-wing--self ${selfOpen ? 'is-open' : ''}"
                data-action="toggle-fleet-popover"
                data-side="self"
                aria-expanded="${selfOpen ? 'true' : 'false'}"
                title="${escapeHtml(t.fleetDetailsHint)}"
              >
                <div class="status-wing__head">
                  <span class="status-wing__name">${escapeHtml(snap.selfLabel)}</span>
                  <span class="status-wing__count">${view.self.remainingSegments}</span>
                  <span class="status-wing__caret" aria-hidden="true">▾</span>
                </div>
                <div class="fleet-pips">${renderFleetPips(view.self.fleetStatus)}</div>
              </button>
              ${
                selfOpen
                  ? `<div class="fleet-popover fleet-popover--self" role="dialog" aria-label="${escapeHtml(snap.selfLabel)}">
                      ${renderFleetPopoverRows(view.self.fleetStatus, t)}
                    </div>`
                  : ''
              }
            </div>`
          : '<div></div>'
      }
      <div class="turn-pill-stack">
        <div class="turn-pill ${snap.isEnemyTurnTone ? 'turn-pill--enemy' : ''}">
          <span>${escapeHtml(snap.turnText)}</span>
          ${
            snap.mode === 'lan' && snap.screen === 'battle'
              ? `<span class="turn-timer ${snap.turnSecondsLeft === null ? 'is-hidden' : ''} ${snap.turnSecondsLeft !== null && snap.turnSecondsLeft <= 8 ? 'is-urgent' : ''}" data-turn-timer>${snap.turnSecondsLeft !== null ? escapeHtml(formatTurnTimer(snap.turnSecondsLeft)) : ''}</span>`
              : ''
          }
        </div>
        ${snap.turnNotice ? `<div class="turn-notice-chip">${escapeHtml(snap.turnNotice)}</div>` : ''}
        ${combo >= 2 && isMyTurn ? `<div class="combo-chip">${escapeHtml(t.popupChain(combo))}</div>` : ''}
        ${snap.ghostActive ? `<div class="ghost-chip">${escapeHtml(t.ghostLock)}</div>` : ''}
        ${snap.reconnecting ? `<div class="reconnect-chip">${escapeHtml(t.reconnectingNotice)}</div>` : ''}
        ${snap.peerReconnecting ? `<div class="reconnect-chip">${escapeHtml(t.peerReconnectingNotice)}</div>` : ''}
        ${snap.mode === 'hotseat' && snap.quickBattle && snap.screen === 'battle' ? `<div class="room-chip">${escapeHtml(t.quickBattleBadge)}</div>` : ''}
      </div>
      <div class="top-right-group">
        ${
          view
            ? `<div class="status-anchor status-anchor--enemy hud-interactive">
                <button
                  type="button"
                  class="status-wing status-wing--enemy ${enemyOpen ? 'is-open' : ''}"
                  data-action="toggle-fleet-popover"
                  data-side="enemy"
                  aria-expanded="${enemyOpen ? 'true' : 'false'}"
                  title="${escapeHtml(t.fleetDetailsHint)}"
                >
                  <div class="status-wing__head">
                    <span class="status-wing__caret" aria-hidden="true">▾</span>
                    <span class="status-wing__count">${view.enemy.remainingSegments}</span>
                    <span class="status-wing__name">${escapeHtml(snap.enemyLabel)}</span>
                  </div>
                  <div class="fleet-pips">${renderFleetPips(view.enemy.fleetStatus)}</div>
                </button>
                ${
                  enemyOpen
                    ? `<div class="fleet-popover fleet-popover--enemy" role="dialog" aria-label="${escapeHtml(snap.enemyLabel)}">
                        ${renderFleetPopoverRows(view.enemy.fleetStatus, t)}
                      </div>`
                    : ''
                }
              </div>`
            : ''
        }
        ${renderUtilities(snap, t, { includeLeave: true, includeZoomInline: snap.screen === 'battle', includeViewToggle: snap.screen === 'battle' })}
      </div>
    </header>
    <footer class="bottom-battle-bar">
      ${
        showOverdrive
          ? `<section class="overdrive-dock hud-interactive ${odReady ? 'is-ready' : ''}">
              <div class="od-meter">
                <span class="od-cells">
                  ${Array.from({ length: OVERDRIVE_MAX }, (_, i) => `<span class="od-cell ${i < odCharge ? 'is-filled' : ''}"></span>`).join('')}
                </span>
                <span class="od-label od-label--full">${escapeHtml(odReady ? t.overdriveReady : t.overdriveCharge(odCharge, OVERDRIVE_MAX))}</span>
                <span class="od-label od-label--short">${odCharge}/${OVERDRIVE_MAX}</span>
              </div>
              <div class="od-actions">
                <button
                  type="button"
                  class="btn btn--gold ${snap.activeTool === 'scan' ? 'is-active' : ''}"
                  data-tool="scan"
                  title="${escapeHtml(t.echoScanHint)}"
                  ${!odReady ? 'disabled' : ''}
                >
                  <span class="btn-label--full">${escapeHtml(t.echoScanName)}</span>
                  <span class="btn-label--short">${escapeHtml(t.echoScanShort)}</span>
                </button>
                <button
                  type="button"
                  class="btn btn--gold ${snap.activeTool === 'ricochet' ? 'is-active' : ''}"
                  data-tool="ricochet"
                  title="${escapeHtml(t.ricochetHint)}"
                  ${!odReady ? 'disabled' : ''}
                >
                  <span class="btn-label--full">${escapeHtml(t.ricochetName)}</span>
                  <span class="btn-label--short">${escapeHtml(t.ricochetShort)}</span>
                </button>
                ${snap.activeTool !== 'fire' ? `<button type="button" class="btn btn--cancel" data-tool="fire">${escapeHtml(t.cancelAbility)}</button>` : ''}
              </div>
            </section>`
          : '<div></div>'
      }
      ${
        snap.mode === 'lan' && snap.screen === 'battle'
          ? `<div class="emote-anchor hud-interactive">
              ${
                snap.emotePopoverOpen
                  ? `<div class="emote-popover" role="menu" aria-label="${escapeHtml(t.emotesLabel)}">
                      ${QUICK_EMOTES.map(
                        (id) =>
                          `<button type="button" class="emote-pill" data-emote="${id}" ${snap.emoteCooldownActive ? 'disabled' : ''}>${escapeHtml(t.emoteLabels[id])}</button>`,
                      ).join('')}
                    </div>`
                  : ''
              }
              <button
                type="button"
                class="icon-btn emote-toggle-btn ${snap.emotePopoverOpen ? 'is-open' : ''}"
                data-action="toggle-emotes"
                aria-expanded="${snap.emotePopoverOpen ? 'true' : 'false'}"
                aria-label="${escapeHtml(t.emotesLabel)}"
                title="${escapeHtml(t.emotesLabel)}"
              >
                ${emoteIconSvg()}
                <span class="emote-toggle-btn__label">${escapeHtml(t.emotesLabel)}</span>
              </button>
            </div>`
          : ''
      }
      ${snap.screen === 'battle' ? renderZoomControls(snap.zoom, t, 'zoom-bar--desktop') : ''}
    </footer>
    ${
      snap.activeEmote
        ? `<div class="emote-toast emote-toast--${snap.activeEmote.side}" data-emote-key="${snap.activeEmote.key}" role="status" aria-live="polite">
            <span class="emote-toast__sender">${escapeHtml(snap.activeEmote.side === 'self' ? snap.selfLabel : snap.enemyLabel)}</span>
            <span class="emote-toast__text">${escapeHtml(snap.activeEmote.text)}</span>
          </div>`
        : ''
    }
    ${overlayHtml}
    ${renderLeaveConfirmModal(snap, t)}
  `;
}
