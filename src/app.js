import { auth, db } from './lib/firebase.js';
import {
  signOut,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  updateProfile,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  getDocFromServer,
  setDoc,
  collection,
  query,
  where,
  onSnapshot,
} from 'firebase/firestore';
import {
  getEmailDocId,
  otpDispatchRateLimiter,
  parseTimestampMs,
  loginRateLimiter,
  sanitizeResourceUrl,
  sanitizeCsvCell,
  sanitizeUserProfile,
  sanitizeResourceLinksList,
  escapeHtml,
  sanitizeTextInput,
  sanitizeEmailInput,
  sanitizeCourseItem,
  sanitizeStudyLogItem,
  sanitizeAssignmentItem,
  stripUndefinedDeep,
  reconcileStudyLogs,
} from './lib/authService.js';
import {
  fetchUserSquads,
  syncSquadToUserDoc,
  leaveSquadCleanly,
  saveSquadMemberToCloud,
  updateSquadAdminDetails,
  removeMemberFromSquad,
  deleteSquadCompletely,
  createSquadInvite,
  resolveSquadByInviteCode,
  joinSquadInCloud,
  syncFriendProfileAndLookup,
  setMemberLiveStatus,
  clearMemberLiveStatus,
  addSquadFeedNote,
  deleteSquadFeedNote,
  updateSquadNextSession,
  sendFriendRequest,
  acceptFriendRequest,
  declineOrRemoveFriendship,
  fetchUserFriendships,
  fetchFriendProfileTelemetry,
  FRIENDSHIPS_STORAGE_KEY,
} from './lib/squadService.js';
import {
  runOneTimeLegacyMigration,
} from './lib/migrationService.js';
import {
  deleteCurrentUserAccount,
} from './lib/accountDeletionService.js';
import {
  normalizeUserId,
  buildFriendProfilePayload,
  formatStudyDuration,
  getLocalDateString,
  getWeekDaysSummary,
  groupStudyLogsByWeek,
  getWeekKeyForDate,
  getDashboardWeekView,
  calculateTableScrollMaxHeight,
  calculateDurationFromHoursMinutes,
  calculateDurationFromRange,
  addMinutesToTimeString,
  updateStreak,
  calculateCurrentStreak,
  countCompletedTasksThisWeek,
  getMemberEffectiveTelemetry,
  getWeeklyDailyMinutesMap,
  getWeeklySubjectMinutesMap,
  aggregateSquadWeeklyDays,
  aggregateSquadSubjectHours,
  getMemberWeekDaysSummary,
  formatLiveElapsed,
  canManageSquad,
  sortSquadMembers,
  deduplicateSquadMembers,
  isCurrentUserRemovedFromSquad,
  getFriendshipId,
  doesFriendshipMatchUser,
  partitionFriendships,
  filterFriendsByQuery,
  buildFriendTelemetrySummary,
  calculateElo,
  generateSquadCode,
} from './utils/telemetry.js';
import {
  calculateMediaGrades,
  getItemExamGrade,
  formatExamDate,
  formatExamDateShort,
  normalizeAssignmentType,
  getAssignmentDisplayGrade,
  getExamUrgencyState,
  sortAssignmentsForTable,
  shouldRenderCompletedDivider,
  findCourseForName,
  isValidGradeInput,
} from './utils/grades.js';
import {
  COUNTRY_PRESETS,
  DEFAULT_COUNTRY_CODE,
  DEFAULT_CUSTOM_GRADING,
  resolveGradingSystem,
  sanitizeCustomGrading,
  validateCustomGradingInput,
  parseGradeInput,
  isGradePassing,
  formatGradeValue,
  formatDashboardGradeSummary,
  getGradeValidationError,
  formatScaleSummary,
} from './utils/gradingSystems.js';
import {
  sanitizeGoalItem,
  normalizeGoalsList,
  sortGoalsForDisplay,
  upsertGoalItem,
  toggleGoalCompletion,
  deleteGoalItem,
} from './utils/checklist.js';
import {
  formatSyncStatus,
  parseDashboardQueryParams,
  buildDashboardUrl,
  THEME_STORAGE_KEY,
  normalizeThemePreference,
  resolveEffectiveTheme,
  getNextTheme,
  getThemeToggleDisplay,
  SPACING_STORAGE_KEY,
  normalizeSpacingPreference,
  FONT_FAMILY_STORAGE_KEY,
  normalizeFontFamilyPreference,
  FONT_SIZE_STORAGE_KEY,
  normalizeFontSizePreference,
  PERSONALIZATION_STORAGE_KEYS,
  isSettingsRoute,
  resolveSettingsRouteFromPath,
} from './utils/uiState.js';
import {
  resolveLoginFocusTarget,
  resolveActiveAuthMode,
  validateRegistrationTermsAccepted,
} from './utils/introRouting.js';

const STORAGE_KEY = 'unisphere_workspace';

const INITIAL_PROFILE = {
  name: '',
  studentId: '',
  country: DEFAULT_COUNTRY_CODE,
  customGrading: null,
  degreeName: '',
  degreeType: 'Laurea Triennale',
  status: 'Enrolled',
  currentSession: 'Current Semester',
  academicYear: 'Year 1',
  enrolledYear: '',
  totalTargetCFU: 180,
  weeklyGoalHours: 20,
  avatarUrl: '',
  logoUrl: '',
  thesisPointsExpected: 0,
  institution: '',
  xp: 0,
  currentStreak: 0,
  minutesStudiedThisWeek: 0,
  tasksCompletedThisWeek: 0,
  squadIds: [],
};

const PAGE_PATHS = {
  login: '/pages/login.html',
  dashboard: '/pages/dashboard.html',
  courses: '/pages/courses.html',
  logs: '/pages/logs.html',
  assignments: '/pages/assignments.html',
  squads: '/pages/squads.html',
  settings: '/pages/settings.html',
  'settings-personalization': '/pages/settings-personalization.html',
  'settings-general': '/pages/settings-general.html',
};

function sanitizeCourseList(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((item) => item?.id !== 'course-analisi-1')
    .map((item) => sanitizeCourseItem(item))
    .filter(Boolean);
}

function sanitizeStudyLogList(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((item) => item?.id !== 'log-starter-1')
    .map((item) => sanitizeStudyLogItem(item))
    .filter(Boolean);
}

function sanitizeAssignmentList(list, gradingSystem = DEFAULT_COUNTRY_CODE) {
  if (!Array.isArray(list)) return [];
  return list
    .map((item) => sanitizeAssignmentItem(item, { gradingSystem, clampOutOfRange: false }))
    .filter(Boolean);
}

function formatStatusLabel(status) {
  if (status === 'active') return 'Active';
  if (status === 'completed') return 'Passed';
  return 'Planned';
}

function renderCourseStatusHtml(status) {
  const label = escapeHtml(formatStatusLabel(status));
  if (status === 'completed') {
    return `<span class="course-status-passed">${label}</span>`;
  }
  return label;
}

function renderWeekDayHoursCell(d) {
  if (d.minutes > 0) {
    return `<td><strong class="study-hours-positive">${escapeHtml(d.hours)}</strong></td>`;
  }
  if (d.isFuture) {
    return `<td><span class="study-hours-future" aria-label="Upcoming day">–</span></td>`;
  }
  return `<td><strong class="study-hours-zero">${escapeHtml(d.hours)}</strong></td>`;
}

function formatReadableDate(dateStr) {
  if (!dateStr) return '-';
  const parts = String(dateStr).split('-');
  if (parts.length !== 3) return dateStr;
  const year = Number(parts[0]);
  const monthIdx = Number(parts[1]) - 1;
  const day = Number(parts[2]);
  const months = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ];
  if (monthIdx >= 0 && monthIdx < 12 && !Number.isNaN(day) && !Number.isNaN(year)) {
    return `${day} ${months[monthIdx]} ${year}`;
  }
  return dateStr;
}

export function initApp() {
  // --- Application State ---
  let profile = (() => {
    try {
      const saved = localStorage.getItem(`${STORAGE_KEY}_profile`);
      if (saved) return sanitizeUserProfile(JSON.parse(saved), INITIAL_PROFILE);
    } catch {}
    return { ...INITIAL_PROFILE };
  })();

  let courses = (() => {
    try {
      const saved = localStorage.getItem(`${STORAGE_KEY}_courses`);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return sanitizeCourseList(parsed);
      }
    } catch {}
    return [];
  })();

  let studyLogs = (() => {
    try {
      const saved = localStorage.getItem(`${STORAGE_KEY}_logs`);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return sanitizeStudyLogList(parsed);
      }
    } catch {}
    return [];
  })();

  let assignments = (() => {
    try {
      const saved = localStorage.getItem(`${STORAGE_KEY}_assignments`);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return sanitizeAssignmentList(parsed, resolveGradingSystem(profile));
        }
      }
    } catch {}
    return [];
  })();

  function getActiveGradingSystem() {
    return resolveGradingSystem(profile);
  }

  let quickNotes = (() => {
    try {
      const saved = localStorage.getItem(`${STORAGE_KEY}_quick_notes`);
      if (saved !== null) return sanitizeTextInput(saved, 5000, true);
    } catch {}
    return '';
  })();

  let checklist = (() => {
    try {
      const saved = localStorage.getItem(`${STORAGE_KEY}_checklist`);
      if (saved !== null) return normalizeGoalsList(saved);
    } catch {}
    return [];
  })();

  let resourceLinks = (() => {
    try {
      const saved = localStorage.getItem(`${STORAGE_KEY}_resource_links`);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return sanitizeResourceLinksList(
            parsed.filter(
              (r) =>
                !['res-1', 'res-2', 'res-3', 'res-4', 'res-gomp', 'res-celestrack'].includes(
                  r?.id
                ) && !r?.url?.includes('unirand.it')
            )
          );
        }
      }
    } catch {}
    return [];
  })();

  let sessionEmail = (() => {
    try {
      return localStorage.getItem(`${STORAGE_KEY}_session_email`);
    } catch {
      return null;
    }
  })();

  let sessionUid = auth?.currentUser?.uid ? normalizeUserId(auth.currentUser.uid) : '';
  const migratedUidsThisSession = new Set();

  let isAuthenticated = Boolean(sessionEmail);

  function getActiveAuthUid() {
    const authUid = normalizeUserId(auth?.currentUser?.uid || sessionUid || '');
    if (authUid) return authUid;
    if (!db) {
      return getEmailDocId(sessionEmail || profile.email || 'local_student') || 'local_student';
    }
    return '';
  }

  function getStoredThemePreference() {
    try {
      return normalizeThemePreference(localStorage.getItem(THEME_STORAGE_KEY));
    } catch {
      return null;
    }
  }

  function getStoredSpacingPreference() {
    try {
      return normalizeSpacingPreference(localStorage.getItem(SPACING_STORAGE_KEY));
    } catch {
      return 'default';
    }
  }

  function getStoredFontFamilyPreference() {
    try {
      return normalizeFontFamilyPreference(localStorage.getItem(FONT_FAMILY_STORAGE_KEY));
    } catch {
      return 'serif';
    }
  }

  function getStoredFontSizePreference() {
    try {
      return normalizeFontSizePreference(localStorage.getItem(FONT_SIZE_STORAGE_KEY));
    } catch {
      return 'default';
    }
  }

  function getSystemPrefersDark() {
    return Boolean(
      typeof window !== 'undefined' &&
        window.matchMedia &&
        window.matchMedia('(prefers-color-scheme: dark)').matches
    );
  }

  function syncPersonalizationControls() {
    if (typeof document === 'undefined' || !document.documentElement) return;
    const root = document.documentElement;
    const activeTheme = resolveEffectiveTheme(
      root.getAttribute('data-theme'),
      getSystemPrefersDark()
    );
    const activeSpacing = normalizeSpacingPreference(root.getAttribute('data-spacing'));
    const activeFontFamily = normalizeFontFamilyPreference(root.getAttribute('data-font-family'));
    const activeFontSize = normalizeFontSizePreference(root.getAttribute('data-font-size'));

    const syncGroup = (attr, activeValue) => {
      document.querySelectorAll(`[${attr}]`).forEach((btn) => {
        const isMatch = btn.getAttribute(attr) === activeValue;
        btn.classList.toggle('active', isMatch);
        btn.setAttribute('aria-pressed', isMatch ? 'true' : 'false');
      });
    };

    syncGroup('data-pref-theme', activeTheme);
    syncGroup('data-pref-spacing', activeSpacing);
    syncGroup('data-pref-font-family', activeFontFamily);
    syncGroup('data-pref-font-size', activeFontSize);
  }

  function applyTheme(theme) {
    const effective = theme === 'dark' ? 'dark' : 'light';
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.setAttribute('data-theme', effective);
    }
    const toggleBtn =
      typeof document !== 'undefined' ? document.getElementById('btn-theme-toggle') : null;
    if (toggleBtn) {
      const display = getThemeToggleDisplay(effective);
      toggleBtn.textContent = display.label;
      toggleBtn.setAttribute('aria-label', display.ariaLabel);
    }
    syncPersonalizationControls();
  }

  function setThemePreference(theme) {
    const next = normalizeThemePreference(theme) || 'light';
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {}
    applyTheme(next);
  }

  function applySpacing(spacing) {
    const normalized = normalizeSpacingPreference(spacing);
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.setAttribute('data-spacing', normalized);
    }
    syncPersonalizationControls();
  }

  function setSpacingPreference(spacing) {
    const normalized = normalizeSpacingPreference(spacing);
    try {
      localStorage.setItem(SPACING_STORAGE_KEY, normalized);
    } catch {}
    applySpacing(normalized);
  }

  function applyFontFamily(family) {
    const normalized = normalizeFontFamilyPreference(family);
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.setAttribute('data-font-family', normalized);
    }
    syncPersonalizationControls();
  }

  function setFontFamilyPreference(family) {
    const normalized = normalizeFontFamilyPreference(family);
    try {
      localStorage.setItem(FONT_FAMILY_STORAGE_KEY, normalized);
    } catch {}
    applyFontFamily(normalized);
  }

  function applyFontSize(size) {
    const normalized = normalizeFontSizePreference(size);
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.setAttribute('data-font-size', normalized);
    }
    syncPersonalizationControls();
  }

  function setFontSizePreference(size) {
    const normalized = normalizeFontSizePreference(size);
    try {
      localStorage.setItem(FONT_SIZE_STORAGE_KEY, normalized);
    } catch {}
    applyFontSize(normalized);
  }

  function toggleTheme() {
    const current =
      typeof document !== 'undefined' && document.documentElement
        ? document.documentElement.getAttribute('data-theme')
        : null;
    const effectiveCurrent = resolveEffectiveTheme(current, getSystemPrefersDark());
    const next = getNextTheme(effectiveCurrent);
    setThemePreference(next);
  }

  // Filter states for views
  const initialDashQuery = parseDashboardQueryParams(window.location.search);
  let dashCourseStatusFilter = initialDashQuery.courseStatus;
  let dashResourceNotesTab = initialDashQuery.panel;
  let dashSelectedWeekKey = null;
  let courseYearFilter = 'all';
  let courseStatusFilter = 'active';
  let courseSearchQuery = '';
  let logSubjectFilter = 'all';
  let assignmentTypeFilter = 'all';
  const expandedAssignmentIds = new Set();
  let lastAssignmentsDateKey = getLocalDateString();
  let assignmentsDailyInterval = null;

  // Squads & Friends state (isolated to squads.html)
  let squads = [];
  let activeSquadId = profile.activeSquadId || null;
  let squadMembers = [];
  let squadPresence = [];
  let squadActivities = [];
  let squadMembersSort = 'hours';
  let myLiveSession = null;
  let squadDocUnsub = null;
  let squadMembersUnsub = null;
  let squadPresenceUnsub = null;
  let squadActivitiesUnsub = null;
  let liveTimerInterval = null;
  let friendships = [];
  let friendSearchQuery = '';
  let selectedFriendUid = null;
  let selectedFriendTelemetry = null;
  let friendActionNotice = null;
  let dismissedIncomingNoticeKey = null;
  let friendshipsUnsub = null;
  let activeFriendshipsUid = null;
  let selectedFriendDocUnsub = null;

  // Auth UI state
  let authNotice = null;
  let verificationSentTo = null;
  let showLoginResendVerification = false;
  let pendingVerificationCreds = null;
  let isLoggingOut = false;
  let pendingUndo = null;
  let undoTimer = null;
  let quickNotesDirty = false;
  let quickNotesAutosaveTimer = null;

  // HTML page template cache for instant switching between /pages/*.html
  const pageHtmlCache = new Map();
  const pageTitleCache = new Map();
  const PAGE_TITLES = {
    login: 'UniSphere - Login',
    dashboard: 'UniSphere - Dashboard',
    courses: 'UniSphere - Courses',
    logs: 'UniSphere - Session Logs',
    assignments: 'UniSphere - Exams & Assignments',
    squads: 'UniSphere - Squads',
    settings: 'UniSphere - Account Settings',
    'settings-personalization': 'UniSphere - Personalization Settings',
    'settings-general': 'UniSphere - General Settings',
  };

  // Firestore real-time listener management
  let userSnapshotUnsub = null;
  let activeSyncDocId = null;
  let hasInitialServerSnapshot = false;
  let lastCloudPullMs = 0;
  let isPushInFlight = false;
  let hasQueuedPush = false;
  let lastLocalMutationAt = 0;
  let lastAppliedRemoteUpdatedAt = 0;
  let lastHiddenAtMs = 0;
  let isInitialCloudLoading = Boolean(
    isAuthenticated &&
      db &&
      courses.length === 0 &&
      studyLogs.length === 0 &&
      checklist.length === 0 &&
      resourceLinks.length === 0
  );
  let cloudSyncState = db ? 'syncing' : 'local';
  let currentActionNotice = '';
  let statusResetTimer = null;
  const syncClientId = `client-${Date.now()}-${Math.random().toString(36).slice(2)}`;

  function withTimeout(
    promise,
    ms = 8000,
    timeoutMessage = 'Operation timed out. Please check your connection and try again.'
  ) {
    let timer = null;
    const timeoutPromise = new Promise((_, reject) => {
      timer = window.setTimeout(() => reject(new Error(timeoutMessage)), ms);
    });
    return Promise.race([Promise.resolve(promise), timeoutPromise]).finally(() => {
      if (timer !== null) {
        window.clearTimeout(timer);
      }
    });
  }

  function mergeRemoteItemsById(localItems = [], remoteItems = []) {
    const merged = [...(Array.isArray(localItems) ? localItems : [])];
    const seenIds = new Set(merged.map((item) => item?.id).filter(Boolean));
    for (const item of Array.isArray(remoteItems) ? remoteItems : []) {
      if (item && (!item.id || !seenIds.has(item.id))) {
        if (item.id) seenIds.add(item.id);
        merged.push(item);
      }
    }
    return merged;
  }

  // --- Helpers ---
  function getSyncedLogIds() {
    try {
      const raw = localStorage.getItem(`${STORAGE_KEY}_synced_log_ids`);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  function saveSyncedLogIds(logs) {
    try {
      if (Array.isArray(logs)) {
        const ids = logs.map((l) => l?.id).filter((id) => id && id !== 'log-starter-1');
        localStorage.setItem(`${STORAGE_KEY}_synced_log_ids`, JSON.stringify(ids));
      }
    } catch {}
  }

  function hasPendingLocalSync() {
    try {
      return localStorage.getItem(`${STORAGE_KEY}_pending_sync`) === '1';
    } catch {
      return false;
    }
  }

  function setPendingLocalSync(pending) {
    try {
      if (pending) {
        localStorage.setItem(`${STORAGE_KEY}_pending_sync`, '1');
      } else {
        localStorage.removeItem(`${STORAGE_KEY}_pending_sync`);
      }
    } catch {}
  }

  function renderSyncStatus() {
    const el = document.getElementById('sync-status');
    if (!el) return;
    const isOnline = typeof navigator !== 'undefined' ? navigator.onLine !== false : true;
    const status = formatSyncStatus({
      isAuthenticated,
      email: sessionEmail || profile.email,
      syncState: cloudSyncState,
      isOnline,
      hasPendingLocalSync: hasPendingLocalSync(),
      hasDb: Boolean(db),
      actionMessage: currentActionNotice,
    });

    el.classList.remove('sync-status-ok', 'sync-status-warn', 'sync-status-error');
    if (status.tone === 'ok') el.classList.add('sync-status-ok');
    else if (status.tone === 'warn') el.classList.add('sync-status-warn');
    else if (status.tone === 'error') el.classList.add('sync-status-error');

    el.textContent = status.text;
    if (status.showRetry) {
      const retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.id = 'btn-sync-retry';
      retryBtn.className = 'sync-retry-btn';
      retryBtn.textContent = 'Retry';
      el.appendChild(document.createTextNode(' '));
      el.appendChild(retryBtn);
    }
  }

  function setStatus(msg, autoResetMs = 3000) {
    if (statusResetTimer) {
      window.clearTimeout(statusResetTimer);
      statusResetTimer = null;
    }
    currentActionNotice = msg && msg !== 'Ready' ? msg : '';
    renderSyncStatus();
    if (autoResetMs > 0 && currentActionNotice) {
      const expectedNotice = currentActionNotice;
      statusResetTimer = window.setTimeout(() => {
        if (currentActionNotice === expectedNotice) {
          currentActionNotice = '';
          renderSyncStatus();
        }
      }, autoResetMs);
    }
  }

  function saveToLocalStorage() {
    try {
      localStorage.setItem(`${STORAGE_KEY}_profile`, JSON.stringify(profile));
      localStorage.setItem(`${STORAGE_KEY}_courses`, JSON.stringify(courses));
      localStorage.setItem(`${STORAGE_KEY}_logs`, JSON.stringify(studyLogs));
      localStorage.setItem(`${STORAGE_KEY}_assignments`, JSON.stringify(assignments));
      localStorage.setItem(`${STORAGE_KEY}_quick_notes`, quickNotes);
      localStorage.setItem(`${STORAGE_KEY}_checklist`, JSON.stringify(normalizeGoalsList(checklist)));
      localStorage.setItem(`${STORAGE_KEY}_resource_links`, JSON.stringify(resourceLinks));
    } catch (err) {
      console.warn('Local storage save notice:', err);
    }
  }

  async function fetchFreshUserDoc(userRef) {
    return await withTimeout(getDocFromServer(userRef), 6000, 'Cloud pull timed out.');
  }

  function applyRemoteWorkspaceData(data, targetEmail, { isInitialHydration = false } = {}) {
    if (!data) return false;
    if (!isInitialHydration && data.updatedBy === syncClientId) return false;

    const remoteUpdatedMs = parseTimestampMs(data.updatedAt);
    if (
      !isInitialHydration &&
      (isPushInFlight || hasQueuedPush) &&
      remoteUpdatedMs > 0 &&
      remoteUpdatedMs < lastLocalMutationAt
    ) {
      return false;
    }
    if (
      !isInitialHydration &&
      remoteUpdatedMs > 0 &&
      lastAppliedRemoteUpdatedAt > 0 &&
      remoteUpdatedMs < lastAppliedRemoteUpdatedAt
    ) {
      return false;
    }
    if (remoteUpdatedMs > 0) {
      lastAppliedRemoteUpdatedAt = Math.max(lastAppliedRemoteUpdatedAt, remoteUpdatedMs);
    }

    const pendingSync = hasPendingLocalSync();
    let shouldPushMergedToCloud = false;

    profile = sanitizeUserProfile(data, profile, targetEmail);

    if (Array.isArray(data.courses)) {
      courses = sanitizeCourseList(data.courses);
    }

    if (Array.isArray(data.studyLogs)) {
      const sanitizedRemoteLogs = sanitizeStudyLogList(data.studyLogs);
      if (isInitialHydration || pendingSync) {
        const { logs: mergedLogs, hasUnsyncedLocalAdditions } = reconcileStudyLogs(
          studyLogs,
          sanitizedRemoteLogs,
          data.updatedAt,
          pendingSync,
          getSyncedLogIds()
        );
        studyLogs = mergedLogs;
        if (hasUnsyncedLocalAdditions) {
          shouldPushMergedToCloud = true;
        } else {
          saveSyncedLogIds(studyLogs);
        }
      } else {
        studyLogs = sanitizedRemoteLogs;
        saveSyncedLogIds(studyLogs);
      }
    }

    if (Array.isArray(data.assignments)) {
      assignments = sanitizeAssignmentList(data.assignments, getActiveGradingSystem());
    }
    if (typeof data.quickNotes === 'string' && !quickNotesDirty) {
      quickNotes = sanitizeTextInput(data.quickNotes, 5000, true);
    }
    if (Array.isArray(data.checklist) || typeof data.checklist === 'string') {
      checklist = normalizeGoalsList(data.checklist);
    }
    if (Array.isArray(data.resourceLinks)) {
      resourceLinks = sanitizeResourceLinksList(
        data.resourceLinks.filter(
          (r) =>
            !['res-1', 'res-2', 'res-3', 'res-4', 'res-gomp', 'res-celestrack'].includes(r?.id) &&
            !r?.url?.includes('unirand.it')
        )
      );
    }

    // Recalculate dynamic weekly metrics from actual logs
    const currentWeekMinutes = getWeekDaysSummary(studyLogs).weekTotalMinutes;
    const currentStreak = calculateCurrentStreak(studyLogs, profile);
    profile = {
      ...profile,
      minutesStudiedThisWeek: currentWeekMinutes,
      currentStreak,
    };

    saveToLocalStorage();
    if (
      squads.length > 0 ||
      (Array.isArray(profile.squadIds) && profile.squadIds.length > 0) ||
      Boolean(activeSquadId)
    ) {
      void syncUserSquadTelemetry();
    }
    populateCurrentPageData();

    if (shouldPushMergedToCloud) {
      hasInitialServerSnapshot = true;
      void pushWorkstationToCloud();
    }

    return true;
  }

  async function pullWorkstationFromCloud({ force = false } = {}) {
    const targetEmail = sessionEmail || profile.email;
    const docId = getActiveAuthUid();
    if (!isAuthenticated || !targetEmail) return;
    if (!db || !docId) {
      cloudSyncState = !db ? 'local' : 'syncing';
      renderSyncStatus();
      return;
    }

    const now = Date.now();
    if (!force && now - lastCloudPullMs < 1000) return;
    lastCloudPullMs = now;

    const userRef = doc(db, 'users', docId);
    cloudSyncState = 'syncing';
    renderSyncStatus();

    try {
      const snap = await fetchFreshUserDoc(userRef);
      const wasInitial = !hasInitialServerSnapshot;
      hasInitialServerSnapshot = true;
      isInitialCloudLoading = false;
      if (snap && snap.exists()) {
        applyRemoteWorkspaceData(snap.data(), targetEmail, { isInitialHydration: wasInitial });
      } else {
        populateCurrentPageData();
      }
      cloudSyncState = hasPendingLocalSync() ? 'pending' : 'synced';
      renderSyncStatus();
    } catch (err) {
      console.warn('Cloud sync pull notice:', err);
      isInitialCloudLoading = false;
      cloudSyncState = 'error';
      populateCurrentPageData();
      renderSyncStatus();
    }
  }

  async function pushWorkstationToCloud() {
    lastLocalMutationAt = Date.now();
    setPendingLocalSync(true);
    saveToLocalStorage();
    const targetEmail = sessionEmail || profile.email;
    const docId = getActiveAuthUid();
    if (!isAuthenticated || !targetEmail) return;
    if (!db || !docId) {
      cloudSyncState = !db ? 'local' : 'pending';
      renderSyncStatus();
      return;
    }

    if (isPushInFlight) {
      hasQueuedPush = true;
      return;
    }

    isPushInFlight = true;
    hasQueuedPush = false;
    cloudSyncState = 'syncing';
    renderSyncStatus();
    try {
      const userRef = doc(db, 'users', docId);
      // Prevent accidental overwrite of existing cloud workspace with starter local defaults
      // before the initial server snapshot has been received.
      if (!hasInitialServerSnapshot) {
        try {
          const existingSnap = await fetchFreshUserDoc(userRef);
          if (existingSnap.exists()) {
            const existingData = existingSnap.data();
            hasInitialServerSnapshot = true;

            if (Array.isArray(existingData?.studyLogs)) {
              const { logs: mergedLogs } = reconcileStudyLogs(
                studyLogs,
                existingData.studyLogs,
                existingData.updatedAt,
                true,
                getSyncedLogIds()
              );
              studyLogs = mergedLogs;
            }

            if (Array.isArray(existingData?.courses) && existingData.courses.length > 0) {
              courses = mergeRemoteItemsById(courses, sanitizeCourseList(existingData.courses));
            }
            if (Array.isArray(existingData?.assignments) && existingData.assignments.length > 0) {
              assignments = mergeRemoteItemsById(
                assignments,
                sanitizeAssignmentList(existingData.assignments, getActiveGradingSystem())
              );
            }
            if (Array.isArray(existingData?.checklist) || typeof existingData?.checklist === 'string') {
              checklist = mergeRemoteItemsById(
                normalizeGoalsList(checklist),
                normalizeGoalsList(existingData.checklist)
              );
            }
            if (Array.isArray(existingData?.resourceLinks) && existingData.resourceLinks.length > 0) {
              resourceLinks = mergeRemoteItemsById(
                resourceLinks,
                sanitizeResourceLinksList(existingData.resourceLinks)
              );
            }

            profile = sanitizeUserProfile(existingData, profile, targetEmail);
            saveToLocalStorage();
            populateCurrentPageData();
          }
        } catch {}
      }

      const writeTimestamp = Date.now();
      const activeSystem = getActiveGradingSystem();
      const payload = stripUndefinedDeep({
        name: profile.name || '',
        studentId: profile.studentId || '',
        email: targetEmail.toLowerCase().trim(),
        country: profile.country || DEFAULT_COUNTRY_CODE,
        customGrading:
          profile.country === 'CUSTOM' ? sanitizeCustomGrading(profile.customGrading) : null,
        degreeLevel: profile.degreeLevel || '',
        degreeName: profile.degreeName || '',
        degreeType: profile.degreeType || activeSystem.degreeTypes[0]?.value || 'Laurea Triennale',
        totalTargetCFU: Math.min(
          600,
          Math.max(30, Number(profile.totalTargetCFU) || activeSystem.defaultTargetCredits)
        ),
        enrolledYear: profile.enrolledYear ?? '',
        academicYear: profile.academicYear || 'Year 1',
        institution: profile.institution || '',
        status: profile.status || 'Enrolled',
        currentSession: profile.currentSession || 'Current Semester',
        weeklyGoalHours: Number(profile.weeklyGoalHours) || 20,
        avatarUrl: profile.avatarUrl || '',
        logoUrl: profile.logoUrl || '',
        thesisPointsExpected: Number(profile.thesisPointsExpected) || 0,
        courses: sanitizeCourseList(courses),
        studyLogs: sanitizeStudyLogList(studyLogs),
        assignments: sanitizeAssignmentList(assignments, activeSystem),
        quickNotes: typeof quickNotes === 'string' ? quickNotes : '',
        checklist: normalizeGoalsList(checklist),
        resourceLinks: sanitizeResourceLinksList(resourceLinks),
        activeSquadId: profile.activeSquadId || null,
        squadIds: Array.isArray(profile.squadIds) ? profile.squadIds : [],
        xp: profile.xp ?? 0,
        currentStreak: profile.currentStreak ?? 0,
        minutesStudiedThisWeek: Math.min(10080, Math.max(0, Number(profile.minutesStudiedThisWeek) || 0)),
        tasksCompletedThisWeek: profile.tasksCompletedThisWeek ?? 0,
        lastActiveDate: profile.lastActiveDate || null,
        updatedAt: writeTimestamp,
        updatedBy: syncClientId,
      });

      await withTimeout(setDoc(userRef, payload, { merge: true }), 8000, 'Cloud sync write timed out.');
      lastAppliedRemoteUpdatedAt = Math.max(lastAppliedRemoteUpdatedAt, writeTimestamp);
      const friendProfile = buildFriendProfilePayload({
        uid: docId,
        profile,
        courses,
        studyLogs,
        assignments,
      });
      void syncFriendProfileAndLookup({ uid: docId, email: targetEmail, friendProfile });
      if (!hasQueuedPush) {
        setPendingLocalSync(false);
        cloudSyncState = 'synced';
      }
      saveSyncedLogIds(studyLogs);
      renderSyncStatus();
    } catch (err) {
      console.warn('Cloud sync push notice:', err);
      cloudSyncState = 'error';
      renderSyncStatus();
    } finally {
      isPushInFlight = false;
      if (hasQueuedPush) {
        hasQueuedPush = false;
        void pushWorkstationToCloud();
      }
    }
  }

  function setupRealtimeFirestoreSync(forceResubscribe = false, { skipInitialPull = false } = {}) {
    const targetEmail = sessionEmail || profile.email;
    const docId = getActiveAuthUid();
    if (!isAuthenticated || !targetEmail || !db || !docId) {
      if (userSnapshotUnsub) {
        userSnapshotUnsub();
        userSnapshotUnsub = null;
      }
      activeSyncDocId = null;
      isInitialCloudLoading = false;
      cloudSyncState = isAuthenticated && targetEmail && db ? 'syncing' : db ? 'synced' : 'local';
      if (isAuthenticated && targetEmail && db) {
        renderSyncStatus();
      } else {
        setStatus('Ready', 0);
      }
      return;
    }

    if (!forceResubscribe && userSnapshotUnsub && activeSyncDocId === docId) {
      return;
    }

    if (userSnapshotUnsub) {
      userSnapshotUnsub();
      userSnapshotUnsub = null;
    }

    activeSyncDocId = docId;
    const userRef = doc(db, 'users', docId);
    hasInitialServerSnapshot = Boolean(skipInitialPull);
    isInitialCloudLoading =
      !skipInitialPull &&
      courses.length === 0 &&
      studyLogs.length === 0 &&
      checklist.length === 0 &&
      resourceLinks.length === 0;
    cloudSyncState = skipInitialPull ? (hasPendingLocalSync() ? 'pending' : 'synced') : 'syncing';

    userSnapshotUnsub = onSnapshot(
      userRef,
      { includeMetadataChanges: true },
      (snapshot) => {
        if (snapshot.metadata.hasPendingWrites) return;
        if (snapshot.metadata.fromCache && !hasInitialServerSnapshot) return;
        const wasInitial = !hasInitialServerSnapshot;
        hasInitialServerSnapshot = true;
        isInitialCloudLoading = false;

        if (snapshot.exists()) {
          const data = snapshot.data();
          applyRemoteWorkspaceData(data, targetEmail, { isInitialHydration: wasInitial });
        } else {
          populateCurrentPageData();
        }
        cloudSyncState = hasPendingLocalSync() ? 'pending' : 'synced';
        renderSyncStatus();
      },
      (err) => {
        console.warn('Firestore real-time listener notice:', err);
        isInitialCloudLoading = false;
        cloudSyncState = 'error';
        populateCurrentPageData();
        renderSyncStatus();
      }
    );

    if (!skipInitialPull) {
      void pullWorkstationFromCloud({ force: true });
    }
    setStatus('Ready', 0);
  }

  function clearLocalWorkspaceStorage() {
    const keysToRemove = [
      `${STORAGE_KEY}_session_email`,
      `${STORAGE_KEY}_profile`,
      `${STORAGE_KEY}_courses`,
      `${STORAGE_KEY}_logs`,
      `${STORAGE_KEY}_assignments`,
      `${STORAGE_KEY}_quick_notes`,
      `${STORAGE_KEY}_checklist`,
      `${STORAGE_KEY}_resource_links`,
      `${STORAGE_KEY}_synced_log_ids`,
      `${STORAGE_KEY}_pending_sync`,
      'unisphere_workstation_v1_logs',
    ];
    for (const k of keysToRemove) {
      try {
        localStorage.removeItem(k);
      } catch {}
    }
  }

  function cleanupActiveSquadListeners() {
    if (squadDocUnsub) {
      squadDocUnsub();
      squadDocUnsub = null;
    }
    if (squadMembersUnsub) {
      squadMembersUnsub();
      squadMembersUnsub = null;
    }
    if (squadPresenceUnsub) {
      squadPresenceUnsub();
      squadPresenceUnsub = null;
    }
    if (squadActivitiesUnsub) {
      squadActivitiesUnsub();
      squadActivitiesUnsub = null;
    }
    if (liveTimerInterval) {
      window.clearInterval(liveTimerInterval);
      liveTimerInterval = null;
    }
  }

  function cleanupSquadListeners() {
    cleanupActiveSquadListeners();
    if (friendshipsUnsub) {
      friendshipsUnsub();
      friendshipsUnsub = null;
    }
    activeFriendshipsUid = null;
    if (selectedFriendDocUnsub) {
      selectedFriendDocUnsub();
      selectedFriendDocUnsub = null;
    }
  }

  function clearAllUniSphereBrowserStorage() {
    clearLocalWorkspaceStorage();
    for (const extraKey of [
      FRIENDSHIPS_STORAGE_KEY,
      'unisphere_workspace_left_squad_ids',
    ]) {
      try {
        localStorage.removeItem(extraKey);
      } catch {}
    }
    try {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k && k.startsWith('unisphere_') && !PERSONALIZATION_STORAGE_KEYS.includes(k)) {
          localStorage.removeItem(k);
        }
      }
    } catch {}
    try {
      for (let i = sessionStorage.length - 1; i >= 0; i--) {
        const k = sessionStorage.key(i);
        if (k && k.startsWith('unisphere_')) {
          sessionStorage.removeItem(k);
        }
      }
    } catch {}
  }

  function cleanupAllRealtimeListeners() {
    if (userSnapshotUnsub) {
      userSnapshotUnsub();
      userSnapshotUnsub = null;
    }
    activeSyncDocId = null;
    cleanupSquadListeners();
  }

  async function handleLogout() {
    if (isLoggingOut) return;
    isLoggingOut = true;
    try {
      cleanupAllRealtimeListeners();
      hasInitialServerSnapshot = false;
      isInitialCloudLoading = false;
      isPushInFlight = false;
      hasQueuedPush = false;
      lastLocalMutationAt = 0;
      lastAppliedRemoteUpdatedAt = 0;
      clearLocalWorkspaceStorage();
      sessionEmail = null;
      sessionUid = '';
      isAuthenticated = false;
      verificationSentTo = null;
      showLoginResendVerification = false;
      pendingVerificationCreds = null;
      profile = { ...INITIAL_PROFILE };
      courses = [];
      studyLogs = [];
      assignments = [];
      quickNotes = '';
      checklist = [];
      resourceLinks = [];
      squads = [];
      activeSquadId = null;
      squadMembers = [];
      squadPresence = [];
      squadActivities = [];
      myLiveSession = null;
      friendships = [];
      friendSearchQuery = '';
      selectedFriendUid = null;
      selectedFriendTelemetry = null;
      friendActionNotice = null;
      clearUndoBanner();
      if (quickNotesAutosaveTimer) {
        window.clearTimeout(quickNotesAutosaveTimer);
        quickNotesAutosaveTimer = null;
      }
      quickNotesDirty = false;
      authNotice = { type: 'success', text: 'You have been logged out.' };
      await Promise.all([
        auth ? withTimeout(signOut(auth), 2000).catch(() => {}) : Promise.resolve(),
        loadAndRenderPage('login', true),
      ]);
      setStatus('Logged out');
    } finally {
      isLoggingOut = false;
    }
  }

  // --- Multi-Page HTML Detection & Loader ---
  function getRouteFromLocation() {
    const pathname = window.location.pathname.toLowerCase();
    const hash = window.location.hash.replace('#', '').trim().toLowerCase();

    if (pathname.endsWith('/login.html') || hash === 'login') return 'login';
    if (pathname.endsWith('/courses.html') || hash === 'courses') return 'courses';
    if (pathname.endsWith('/logs.html') || hash === 'logs') return 'logs';
    if (pathname.endsWith('/assignments.html') || hash === 'assignments') return 'assignments';
    if (pathname.endsWith('/squads.html') || hash === 'squads') return 'squads';
    const settingsRoute = resolveSettingsRouteFromPath(pathname, hash);
    if (settingsRoute) return settingsRoute;
    return 'dashboard';
  }

  function updateNavHighlight(route) {
    const navList = document.getElementById('nav-list');
    if (navList) {
      navList.hidden = !isAuthenticated;
    }
    const headerLogoutBtn = document.getElementById('btn-header-logout');
    if (headerLogoutBtn) {
      headerLogoutBtn.hidden = !isAuthenticated;
    }
    const topNavRoute = isSettingsRoute(route) ? 'settings' : route;
    const links = document.querySelectorAll('#nav-list a[data-nav]');
    links.forEach((a) => {
      const isCurrent = a.dataset.nav === topNavRoute;
      a.classList.toggle('active-nav', isCurrent);
      if (isCurrent) {
        a.setAttribute('aria-current', 'page');
      } else {
        a.removeAttribute('aria-current');
      }
    });
    document.querySelectorAll('.settings-nav-link[data-nav]').forEach((a) => {
      const isCurrent = a.dataset.nav === route;
      a.classList.toggle('active', isCurrent);
      if (isCurrent) {
        a.setAttribute('aria-current', 'page');
      } else {
        a.removeAttribute('aria-current');
      }
    });
  }

  function populateGoalCourseSelect(selectedCourse = '') {
    const goalCourseSelect = document.getElementById('goal-course');
    if (!goalCourseSelect) return;
    const courseTitles = Array.from(
      new Set(courses.map((c) => c.title).filter((t) => t && t !== 'Skill'))
    );
    const hasCustomCourse =
      selectedCourse && selectedCourse !== 'Skill' && !courseTitles.includes(selectedCourse);

    const allOptions = [
      ...(hasCustomCourse ? [selectedCourse] : []),
      ...courseTitles,
    ];

    if (allOptions.length === 0) {
      goalCourseSelect.innerHTML = `<option value="">No courses added yet</option>`;
      goalCourseSelect.value = '';
      return;
    }

    goalCourseSelect.innerHTML = allOptions
      .map((t) => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`)
      .join('');

    goalCourseSelect.value =
      selectedCourse && allOptions.includes(selectedCourse) ? selectedCourse : allOptions[0];
  }

  function syncGoalModalFields() {
    const typeEl = document.getElementById('goal-type');
    const courseRow = document.getElementById('goal-course-row');
    const courseSelect = document.getElementById('goal-course');
    if (!typeEl || !courseRow) return;
    const isCourse = typeEl.value === 'course';
    courseRow.hidden = !isCourse;
    if (courseSelect) {
      courseSelect.required = isCourse && courses.length > 0;
    }
  }

  function updateCourseSuggestionsDatalist() {
    const datalist = document.getElementById('course-suggestions');
    if (datalist) {
      datalist.innerHTML = courses
        .map((c) => `<option value="${escapeHtml(c.title)}"></option>`)
        .join('');
    }
    const goalCourseSelect = document.getElementById('goal-course');
    if (goalCourseSelect) {
      populateGoalCourseSelect(goalCourseSelect.value || '');
    }
  }

  async function loadAndRenderPage(targetRoute, pushHistory = false, { replaceHistory = false } = {}) {
    const effectiveRoute = !isAuthenticated ? 'login' : targetRoute === 'login' ? 'dashboard' : targetRoute;
    updateNavHighlight(effectiveRoute);
    const mainEl = document.getElementById('app-main');
    if (!mainEl) {
      document.documentElement.classList.remove('auth-booting');
      return;
    }

    const currentLoadedPage = mainEl.getAttribute('data-page');
    if (currentLoadedPage === 'dashboard' && effectiveRoute !== 'dashboard' && quickNotesDirty) {
      saveQuickNotesFromEditor({ showStatus: false });
    }
    if (currentLoadedPage && !pageHtmlCache.has(currentLoadedPage)) {
      pageHtmlCache.set(currentLoadedPage, mainEl.innerHTML);
    }
    if (currentLoadedPage && !pageTitleCache.has(currentLoadedPage) && document.title) {
      pageTitleCache.set(currentLoadedPage, document.title);
    }

    if (currentLoadedPage !== effectiveRoute) {
      let mainHtml = pageHtmlCache.get(effectiveRoute);
      if (!mainHtml) {
        try {
          const res = await fetch(PAGE_PATHS[effectiveRoute]);
          if (res.ok) {
            const text = await res.text();
            const parser = new DOMParser();
            const docDom = parser.parseFromString(text, 'text/html');
            if (docDom.title) {
              pageTitleCache.set(effectiveRoute, docDom.title);
            }
            const fetchedMain = docDom.getElementById('app-main');
            if (fetchedMain) {
              mainHtml = fetchedMain.innerHTML;
              pageHtmlCache.set(effectiveRoute, mainHtml);
            }
            // Ensure any dialogs from the fetched page exist in current document
            const rootEl = document.getElementById('root');
            if (rootEl) {
              docDom.querySelectorAll('dialog').forEach((dlg) => {
                if (dlg.id && !document.getElementById(dlg.id)) {
                  rootEl.appendChild(dlg.cloneNode(true));
                  bindDialogFormEvents();
                }
              });
            }
          }
        } catch (err) {
          console.warn('Page fetch notice:', err);
        }
      }

      if (mainHtml !== undefined) {
        mainEl.setAttribute('data-page', effectiveRoute);
        mainEl.innerHTML = mainHtml;
      }
    }

    document.title = pageTitleCache.get(effectiveRoute) || PAGE_TITLES[effectiveRoute] || 'UniSphere';

    if (PAGE_PATHS[effectiveRoute]) {
      const targetPath = PAGE_PATHS[effectiveRoute];
      if (window.location.pathname !== targetPath) {
        if (replaceHistory) {
          window.history.replaceState({ route: effectiveRoute }, '', targetPath);
        } else if (pushHistory) {
          window.history.pushState({ route: effectiveRoute }, '', targetPath);
        }
      }
    }

    if (isAuthenticated && effectiveRoute === 'squads') {
      void loadUserSquads();
    } else if (effectiveRoute !== 'squads') {
      cleanupSquadListeners();
    }

    updateNavHighlight(effectiveRoute);
    updateCourseSuggestionsDatalist();
    populateCurrentPageData();
    bindDynamicViewEvents(effectiveRoute);
    if (pushHistory && isSettingsRoute(effectiveRoute)) {
      const focusTarget =
        document.querySelector('.settings-nav-link.active') ||
        document.getElementById('app-main');
      if (focusTarget && typeof focusTarget.focus === 'function') {
        focusTarget.focus({ preventScroll: true });
      }
    }
    document.documentElement.classList.remove('auth-booting');
  }

  function updateScrollableTablesMaxHeight() {
    const viewportHeight = window.innerHeight;
    const viewportWidth = window.innerWidth;
    const scrollY = window.scrollY;

    // Phase 1: Batch all layout reads before any style writes to avoid forced reflows
    const scrollContainerMeasurements = [];
    document.querySelectorAll('.table-scroll').forEach((el) => {
      if (el.id === 'assignments-table-scroll') return;
      scrollContainerMeasurements.push({
        el,
        elementTop: el.getBoundingClientRect().top + scrollY,
        isSmall: el.classList.contains('table-scroll-sm')
      });
    });

    const squadFeedEl = document.getElementById('squad-feed-list');
    const squadFeedTop =
      squadFeedEl && !squadFeedEl.closest('[hidden]')
        ? squadFeedEl.getBoundingClientRect().top + scrollY
        : null;

    const friendsSidebarEl = document.getElementById('friends-sidebar');
    const friendsSidebarVisible = Boolean(friendsSidebarEl && !friendsSidebarEl.closest('[hidden]'));
    const friendsSidebarTop =
      friendsSidebarVisible && viewportWidth > 960
        ? friendsSidebarEl.getBoundingClientRect().top + scrollY
        : null;

    const squadUnifiedEl = document.getElementById('squads-active-widgets');
    const squadUnifiedVisible = Boolean(squadUnifiedEl && !squadUnifiedEl.closest('[hidden]'));
    const squadUnifiedTop =
      squadUnifiedVisible && viewportWidth > 960
        ? squadUnifiedEl.getBoundingClientRect().top + scrollY
        : null;

    const friendUnifiedEl = document.getElementById('friend-info-stats-view');
    const friendUnifiedVisible = Boolean(friendUnifiedEl && !friendUnifiedEl.closest('[hidden]'));
    const friendUnifiedTop =
      friendUnifiedVisible && viewportWidth > 960
        ? friendUnifiedEl.getBoundingClientRect().top + scrollY
        : null;

    const assignmentsTableScrollEl = document.getElementById('assignments-table-scroll');
    const assignmentsTableTop =
      assignmentsTableScrollEl && !assignmentsTableScrollEl.closest('[hidden]')
        ? assignmentsTableScrollEl.getBoundingClientRect().top + scrollY
        : null;

    // Phase 2: Apply all computed height writes
    scrollContainerMeasurements.forEach(({ el, elementTop, isSmall }) => {
      if (isSmall) {
        const maxH =
          viewportWidth <= 720
            ? 280
            : Math.max(
                260,
                calculateTableScrollMaxHeight(viewportHeight, elementTop, viewportWidth, 32)
              );
        el.style.maxHeight = `${maxH}px`;
        return;
      }
      const maxH = calculateTableScrollMaxHeight(viewportHeight, elementTop, viewportWidth);
      el.style.maxHeight = `${maxH}px`;
    });

    if (squadFeedTop !== null) {
      const elementTop = squadFeedTop;
      const feedH = calculateTableScrollMaxHeight(viewportHeight, elementTop, viewportWidth, 200);
      squadFeedEl.style.minHeight = `${feedH}px`;
      squadFeedEl.style.maxHeight = `${feedH}px`;
    }

    if (friendsSidebarVisible) {
      if (viewportWidth <= 960) {
        friendsSidebarEl.style.minHeight = '';
        friendsSidebarEl.style.maxHeight = '';
      } else {
        const sidebarH = calculateTableScrollMaxHeight(
          viewportHeight,
          friendsSidebarTop,
          viewportWidth,
          200
        );
        const workspaceMaxH = Math.max(
          sidebarH,
          Math.min(viewportHeight - 100, Math.floor(viewportHeight - friendsSidebarTop - 20))
        );
        friendsSidebarEl.style.minHeight = `${sidebarH}px`;
        friendsSidebarEl.style.maxHeight = `${workspaceMaxH}px`;
      }
    }

    if (squadUnifiedVisible) {
      if (viewportWidth <= 960) {
        squadUnifiedEl.style.maxHeight = '';
      } else {
        const maxH = Math.max(
          360,
          Math.min(viewportHeight - 100, Math.floor(viewportHeight - squadUnifiedTop - 20))
        );
        squadUnifiedEl.style.maxHeight = `${maxH}px`;
      }
    }

    if (friendUnifiedVisible) {
      if (viewportWidth <= 960) {
        friendUnifiedEl.style.maxHeight = '';
      } else {
        const maxH = Math.max(
          360,
          Math.min(viewportHeight - 100, Math.floor(viewportHeight - friendUnifiedTop - 20))
        );
        friendUnifiedEl.style.maxHeight = `${maxH}px`;
      }
    }

    if (assignmentsTableTop !== null) {
      const elementTop = assignmentsTableTop;
      const tableH = calculateTableScrollMaxHeight(viewportHeight, elementTop, viewportWidth, 200);
      assignmentsTableScrollEl.style.minHeight = `${tableH}px`;
      assignmentsTableScrollEl.style.maxHeight = `${tableH}px`;
    }
  }

  function readCustomGradingFromPrefix(prefix) {
    return {
      countryName: document.getElementById(`${prefix}-custom-country`)?.value || '',
      direction: document.getElementById(`${prefix}-custom-direction`)?.value || 'asc',
      min: document.getElementById(`${prefix}-custom-min`)?.value ?? '',
      max: document.getElementById(`${prefix}-custom-max`)?.value ?? '',
      passing: document.getElementById(`${prefix}-custom-passing`)?.value ?? '',
      isPercentage: Boolean(document.getElementById(`${prefix}-custom-percentage`)?.checked),
      creditLabel: document.getElementById(`${prefix}-custom-credit-label`)?.value || '',
      midtermLabel: document.getElementById(`${prefix}-custom-midterm-label`)?.value || '',
    };
  }

  function writeCustomGradingToPrefix(prefix, customRaw) {
    const cg = sanitizeCustomGrading(customRaw || DEFAULT_CUSTOM_GRADING);
    const setVal = (suffix, val) => {
      const el = document.getElementById(`${prefix}-${suffix}`);
      if (el && document.activeElement !== el) el.value = val ?? '';
    };
    setVal('custom-country', cg.countryName);
    setVal('custom-direction', cg.direction);
    setVal('custom-min', cg.min);
    setVal('custom-max', cg.max);
    setVal('custom-passing', cg.passing);
    setVal('custom-credit-label', cg.creditLabel);
    setVal('custom-midterm-label', cg.midtermLabel);
    const pctEl = document.getElementById(`${prefix}-custom-percentage`);
    if (pctEl && document.activeElement !== pctEl) {
      pctEl.checked = Boolean(cg.isPercentage);
    }
  }

  function populateCountrySelectOptions(selectEl, selectedCode) {
    if (!selectEl) return;
    const desired = selectedCode || DEFAULT_COUNTRY_CODE;
    if (selectEl.options.length !== COUNTRY_PRESETS.length) {
      selectEl.innerHTML = COUNTRY_PRESETS.map(
        (preset) =>
          `<option value="${escapeHtml(preset.code)}">${escapeHtml(preset.name)}</option>`
      ).join('');
    }
    if (document.activeElement !== selectEl) {
      selectEl.value = desired;
    }
  }

  function applyGradingSystemToSharedModals(system = getActiveGradingSystem()) {
    const courseCfuLabel = document.getElementById('course-cfu-label');
    if (courseCfuLabel) courseCfuLabel.textContent = system.creditLabel;

    const courseTitleInput = document.getElementById('course-title');
    if (courseTitleInput && system.placeholders?.courseTitle) {
      courseTitleInput.placeholder = system.placeholders.courseTitle;
    }

    const filterMidtermOpt = document.querySelector('#filter-assignment-type option[value="Midterm"]');
    if (filterMidtermOpt) filterMidtermOpt.textContent = system.midtermLabel;

    const modalMidtermOpt = document.querySelector('#assignment-type option[value="Midterm"]');
    if (modalMidtermOpt) modalMidtermOpt.textContent = system.midtermOptionLabel;

    const assignCourseInput = document.getElementById('assignment-course');
    if (assignCourseInput && system.placeholders?.courseTitle) {
      assignCourseInput.placeholder = system.placeholders.courseTitle;
    }

    const isLetterScale = system.archetype === 'letter-gpa';
    const rangeLabel = isLetterScale
      ? 'A+ to F / 0.0–4.0'
      : `${system.min}${system.isPercentage ? '%' : ''}–${system.max}${system.isPercentage ? '%' : ''}`;

    const gradeLabel = document.getElementById('assignment-grade-label');
    if (gradeLabel) gradeLabel.textContent = `Grade (${rangeLabel})`;

    const es1Label = document.getElementById('assignment-esonero1-label');
    if (es1Label) es1Label.textContent = `${system.midtermPartLabels[0]} (${rangeLabel})`;

    const es2Label = document.getElementById('assignment-esonero2-label');
    if (es2Label) es2Label.textContent = `${system.midtermPartLabels[1]} (${rangeLabel})`;

    const datalist = document.getElementById('grade-suggestions');
    if (datalist) {
      datalist.innerHTML = isLetterScale
        ? (system.letterGrades || [])
            .map((g) => `<option value="${escapeHtml(g.letter)}">${escapeHtml(g.letter)} (${escapeHtml(g.gpa)})</option>`)
            .join('')
        : '';
    }

    const gradeInput = document.getElementById('assignment-grade');
    const es1Input = document.getElementById('assignment-esonero1');
    const es2Input = document.getElementById('assignment-esonero2');

    if (gradeInput) {
      gradeInput.placeholder = system.placeholders?.gradeSingle || 'Optional';
      gradeInput.setAttribute('inputmode', isLetterScale ? 'text' : 'decimal');
      if (isLetterScale) gradeInput.setAttribute('list', 'grade-suggestions');
      else gradeInput.removeAttribute('list');
    }

    for (const partEl of [es1Input, es2Input]) {
      if (!partEl) continue;
      partEl.placeholder = system.placeholders?.gradePart || '-';
      partEl.setAttribute('inputmode', isLetterScale ? 'text' : 'decimal');
      if (isLetterScale) partEl.setAttribute('list', 'grade-suggestions');
      else partEl.removeAttribute('list');
    }
  }

  let lastRegisterCountry = DEFAULT_COUNTRY_CODE;
  function syncRegisterCountryFields({ updateTargetDefault = false } = {}) {
    const countrySelect = document.getElementById('auth-reg-country');
    if (!countrySelect) return;
    const code = countrySelect.value || DEFAULT_COUNTRY_CODE;
    const customPanel = document.getElementById('auth-reg-custom-grading');
    if (customPanel) customPanel.hidden = code !== 'CUSTOM';

    const customRaw = code === 'CUSTOM' ? readCustomGradingFromPrefix('auth-reg') : null;
    const sys = resolveGradingSystem(code, customRaw);

    const cfuLabel = document.getElementById('auth-reg-cfu-label');
    if (cfuLabel) cfuLabel.textContent = `Target ${sys.creditLabel} *`;

    const cfuInput = document.getElementById('auth-reg-cfu');
    if (cfuInput && updateTargetDefault) {
      const prevDefault = resolveGradingSystem(lastRegisterCountry).defaultTargetCredits;
      if (!cfuInput.value || Number(cfuInput.value) === prevDefault) {
        cfuInput.value = String(sys.defaultTargetCredits);
      }
    }
    lastRegisterCountry = code;

    const nameEl = document.getElementById('auth-reg-name');
    if (nameEl && sys.placeholders?.studentName) nameEl.placeholder = sys.placeholders.studentName;
    const degEl = document.getElementById('auth-reg-degree');
    if (degEl && sys.placeholders?.degreeName) degEl.placeholder = sys.placeholders.degreeName;
    const instEl = document.getElementById('auth-reg-institution');
    if (instEl && sys.placeholders?.institution) instEl.placeholder = sys.placeholders.institution;
  }

  let lastSettingsCountry = profile.country || DEFAULT_COUNTRY_CODE;
  function syncSettingsCountryUI({ updateTargetDefault = false } = {}) {
    const countrySelect = document.getElementById('set-country');
    const code = countrySelect?.value || profile.country || DEFAULT_COUNTRY_CODE;
    const customPanel = document.getElementById('set-custom-grading');
    if (customPanel) customPanel.hidden = code !== 'CUSTOM';

    const customRaw = code === 'CUSTOM' ? readCustomGradingFromPrefix('set') : null;
    const sys = resolveGradingSystem(code, customRaw);

    const summaryEl = document.getElementById('set-grading-summary');
    if (summaryEl) summaryEl.textContent = formatScaleSummary(sys);

    const studentIdLabel = document.getElementById('set-student-id-label');
    if (studentIdLabel) studentIdLabel.textContent = sys.studentIdLabel;
    const targetCfuLabel = document.getElementById('set-target-cfu-label');
    if (targetCfuLabel) targetCfuLabel.textContent = `Total Target ${sys.creditLabel}`;

    const studentIdInput = document.getElementById('set-student-id');
    if (studentIdInput && sys.placeholders?.studentId) {
      studentIdInput.placeholder = sys.placeholders.studentId;
    }
    const instInput = document.getElementById('set-institution');
    if (instInput && sys.placeholders?.institution) {
      instInput.placeholder = sys.placeholders.institution;
    }
    const degNameInput = document.getElementById('set-degree-name');
    if (degNameInput && sys.placeholders?.degreeName) {
      degNameInput.placeholder = sys.placeholders.degreeName;
    }

    const degTypeSelect = document.getElementById('set-degree-type');
    if (degTypeSelect) {
      const currentVal = degTypeSelect.value || profile.degreeType || '';
      degTypeSelect.innerHTML = sys.degreeTypes
        .map((dt) => `<option value="${escapeHtml(dt.value)}">${escapeHtml(dt.label)}</option>`)
        .join('');
      const hasCurrent = sys.degreeTypes.some((dt) => dt.value === currentVal);
      degTypeSelect.value = hasCurrent ? currentVal : sys.degreeTypes[0]?.value || '';
    }

    const cfuInput = document.getElementById('set-target-cfu');
    if (cfuInput && updateTargetDefault) {
      const prevDefault = resolveGradingSystem(lastSettingsCountry).defaultTargetCredits;
      if (!cfuInput.value || Number(cfuInput.value) === prevDefault) {
        cfuInput.value = String(sys.defaultTargetCredits);
      }
    }
    lastSettingsCountry = code;
  }

  // --- Populate HTML Elements in Current Page ---
  function populateCurrentPageData() {
    const mainEl = document.getElementById('app-main');
    if (!mainEl) return;
    const page = mainEl.getAttribute('data-page');

    updateNavHighlight(page);
    updateCourseSuggestionsDatalist();
    applyGradingSystemToSharedModals(getActiveGradingSystem());

    if (page === 'login') {
      populateLoginPage();
    } else if (page === 'dashboard') {
      populateDashboardPage();
    } else if (page === 'courses') {
      populateCoursesPage();
    } else if (page === 'logs') {
      populateLogsPage();
    } else if (page === 'assignments') {
      populateAssignmentsPage();
    } else if (page === 'squads') {
      populateSquadsPage();
    } else if (page === 'settings') {
      populateSettingsAccountPage();
    } else if (page === 'settings-personalization') {
      populateSettingsPersonalizationPage();
    } else if (page === 'settings-general') {
      populateSettingsGeneralPage();
    }

    updateScrollableTablesMaxHeight();
  }

  function populateLoginPage() {
    const noticeContainer = document.getElementById('auth-notice-container');
    const loginErrEl = document.getElementById('auth-login-error');
    const regErrEl = document.getElementById('auth-reg-error');

    if (noticeContainer) noticeContainer.innerHTML = '';
    if (loginErrEl) {
      loginErrEl.hidden = true;
      loginErrEl.textContent = '';
    }
    if (regErrEl) {
      regErrEl.hidden = true;
      regErrEl.textContent = '';
    }

    if (authNotice && authNotice.text) {
      if (authNotice.type === 'error' && authNotice.scope === 'login' && loginErrEl) {
        loginErrEl.hidden = false;
        loginErrEl.textContent = authNotice.text;
      } else if (authNotice.type === 'error' && authNotice.scope === 'register' && regErrEl) {
        regErrEl.hidden = false;
        regErrEl.textContent = authNotice.text;
      } else if (noticeContainer) {
        noticeContainer.innerHTML = `<div class="notice-box ${authNotice.type === 'error' ? 'notice-error' : 'notice-success'}">${escapeHtml(authNotice.text)}</div>`;
      }
    }
    const loginEmail = document.getElementById('auth-login-email');
    if (loginEmail && !loginEmail.value && profile.email) {
      loginEmail.value = profile.email;
    }
    const regEmail = document.getElementById('auth-reg-email');
    if (regEmail && !regEmail.value && (verificationSentTo || profile.email)) {
      regEmail.value = verificationSentTo || profile.email || '';
    }

    const regCountrySelect = document.getElementById('auth-reg-country');
    if (regCountrySelect) {
      populateCountrySelectOptions(regCountrySelect, regCountrySelect.value || DEFAULT_COUNTRY_CODE);
      syncRegisterCountryFields();
    }

    const focusTarget = resolveLoginFocusTarget(window.location.hash);
    const activeMode = resolveActiveAuthMode({
      hash: window.location.hash,
      noticeScope: authNotice?.scope || '',
    });
    const loginCard = document.getElementById('auth-card-login');
    const regCard = document.getElementById('auth-card-register');
    const resendWrap = document.getElementById('auth-login-resend-wrap');
    const loginTab = document.getElementById('tab-auth-login');
    const regTab = document.getElementById('tab-auth-register');
    const authTitleEl = document.getElementById('auth-page-title');
    const authSubtitleEl = document.getElementById('auth-page-subtitle');

    if (resendWrap) {
      resendWrap.hidden = !showLoginResendVerification;
    }
    if (loginCard) {
      loginCard.hidden = activeMode !== 'login';
      loginCard.classList.toggle('auth-card-targeted', activeMode === 'login');
    }
    if (regCard) {
      regCard.hidden = activeMode !== 'register';
      regCard.classList.toggle('auth-card-targeted', activeMode === 'register');
    }
    if (loginTab) {
      const isLogin = activeMode === 'login';
      loginTab.classList.toggle('active', isLogin);
      loginTab.setAttribute('aria-selected', isLogin ? 'true' : 'false');
      loginTab.setAttribute('tabindex', isLogin ? '0' : '-1');
    }
    if (regTab) {
      const isReg = activeMode === 'register';
      regTab.classList.toggle('active', isReg);
      regTab.setAttribute('aria-selected', isReg ? 'true' : 'false');
      regTab.setAttribute('tabindex', isReg ? '0' : '-1');
    }
    if (authTitleEl) {
      authTitleEl.textContent =
        activeMode === 'register' ? 'Create your UniSphere account' : 'Sign in to UniSphere';
    }
    if (authSubtitleEl) {
      authSubtitleEl.textContent =
        activeMode === 'register'
          ? 'Built by students, for students · Free & open source.'
          : 'Welcome back. Pick up right where you left off.';
    }

    if (!authNotice) {
      if (focusTarget === 'register' || activeMode === 'register') {
        document.getElementById('auth-reg-name')?.focus({ preventScroll: true });
      } else if (focusTarget === 'login') {
        document.getElementById('auth-login-email')?.focus({ preventScroll: true });
      }
    }
  }

  function switchAuthMode(mode) {
    const nextMode = mode === 'register' ? 'register' : 'login';
    authNotice = null;
    showLoginResendVerification = false;
    if (window.location.hash !== `#${nextMode}`) {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#${nextMode}`);
    }
    populateLoginPage();
  }

  function renderUndoBanner() {
    const el = document.getElementById('dash-undo-banner');
    if (!el) return;
    if (!pendingUndo) {
      el.hidden = true;
      el.innerHTML = '';
      return;
    }
    el.hidden = false;
    el.innerHTML = `
      <span>${escapeHtml(pendingUndo.message)}</span>
      <span class="undo-banner-actions">
        <button type="button" id="btn-undo-action">Undo</button>
        <button type="button" id="btn-dismiss-undo" class="notice-dismiss-btn" aria-label="Dismiss">&times;</button>
      </span>
    `;
  }

  function clearUndoBanner() {
    if (undoTimer) {
      window.clearTimeout(undoTimer);
      undoTimer = null;
    }
    pendingUndo = null;
    renderUndoBanner();
  }

  function showUndoBanner(message, restoreFn) {
    if (undoTimer) {
      window.clearTimeout(undoTimer);
    }
    pendingUndo = { message, restore: restoreFn };
    renderUndoBanner();
    undoTimer = window.setTimeout(() => {
      pendingUndo = null;
      undoTimer = null;
      renderUndoBanner();
    }, 10000);
  }

  function populateDashboardPage() {
    renderUndoBanner();
    const system = getActiveGradingSystem();
    const completedCFU = courses
      .filter((c) => c.status === 'completed')
      .reduce((sum, c) => sum + c.cfu, 0);
    const targetCFU = profile.totalTargetCFU || system.defaultTargetCredits;
    const media = calculateMediaGrades(assignments, courses, system);
    const { weekTotalMinutes } = getWeekDaysSummary(studyLogs);
    const dashWeekView = getDashboardWeekView(studyLogs, dashSelectedWeekKey);
    if (dashSelectedWeekKey && dashSelectedWeekKey !== dashWeekView.selectedWeekKey) {
      dashSelectedWeekKey = dashWeekView.selectedWeekKey;
    }

    const elDegree = document.getElementById('summary-degree');
    if (elDegree) {
      elDegree.textContent =
        profile.degreeName || (isInitialCloudLoading ? 'Loading…' : 'Not set');
    }

    const elInst = document.getElementById('summary-institution');
    if (elInst) {
      elInst.textContent =
        profile.institution || (isInitialCloudLoading ? 'Loading…' : 'Not set');
    }

    const elCfuLabel = document.getElementById('summary-cfu-label');
    if (elCfuLabel) elCfuLabel.textContent = `My Total ${system.creditLabel}`;

    const elCfu = document.getElementById('summary-cfu');
    if (elCfu) elCfu.textContent = `${completedCFU} / ${targetCFU} ${system.creditLabel}`;

    const elGradeLabel = document.getElementById('summary-grade-label');
    if (elGradeLabel) elGradeLabel.textContent = system.primaryAverageLabel;

    const elGrade = document.getElementById('summary-grade');
    if (elGrade) {
      elGrade.textContent = formatDashboardGradeSummary(media, system);
    }

    const elDashCfuTh = document.getElementById('dash-courses-th-cfu');
    if (elDashCfuTh) elDashCfuTh.textContent = system.creditLabel;

    const elWeekly = document.getElementById('summary-weekly-study');
    if (elWeekly) elWeekly.textContent = formatStudyDuration(weekTotalMinutes);

    const statusSelect = document.getElementById('dash-course-status');
    if (statusSelect) statusSelect.value = dashCourseStatusFilter;

    const filteredDashCourses = courses.filter(
      (c) => dashCourseStatusFilter === 'all' || c.status === dashCourseStatusFilter
    );

    const coursesTbody = document.getElementById('dash-courses-tbody');
    if (coursesTbody) {
      coursesTbody.innerHTML =
        isInitialCloudLoading && courses.length === 0
          ? `<tr><td colspan="4" class="empty-cell">Loading courses…</td></tr>`
          : courses.length === 0
          ? `<tr><td colspan="4" class="empty-cell">No courses added yet. Click &quot;Add Course&quot; to add your first course.</td></tr>`
          : filteredDashCourses.length === 0
          ? `<tr><td colspan="4" class="empty-cell">No matching courses found.</td></tr>`
          : filteredDashCourses
              .map(
                (c) => `
              <tr>
                <td>${escapeHtml(c.title)}</td>
                <td>${renderCourseStatusHtml(c.status)}</td>
                <td>${escapeHtml(c.cfu)}</td>
                <td><button type="button" class="btn-inline-action" data-open-course="${escapeHtml(c.id)}">Open</button></td>
              </tr>`
              )
              .join('');
    }

    const weekPrevBtn = document.getElementById('btn-dash-week-prev');
    if (weekPrevBtn) {
      weekPrevBtn.disabled = !dashWeekView.prevWeekKey;
    }
    const weekNextBtn = document.getElementById('btn-dash-week-next');
    if (weekNextBtn) {
      weekNextBtn.disabled = !dashWeekView.nextWeekKey;
    }
    const weekSelectEl = document.getElementById('dash-week-select');
    if (weekSelectEl) {
      weekSelectEl.innerHTML = dashWeekView.weeks
        .map(
          (w) =>
            `<option value="${escapeHtml(w.weekKey)}" ${w.weekKey === dashWeekView.selectedWeekKey ? 'selected' : ''}>${escapeHtml(w.label)}</option>`
        )
        .join('');
      weekSelectEl.value = dashWeekView.selectedWeekKey;
    }

    const dash5DayThead = document.getElementById('dash-5day-thead');
    if (dash5DayThead) {
      dash5DayThead.innerHTML = dashWeekView.widgetDays
        .map(
          (d) =>
            `<th>${escapeHtml(d.shortDay)}<span class="day-sub">${escapeHtml(d.formattedDate)}</span></th>`
        )
        .join('');
    }

    const dash5DayTbody = document.getElementById('dash-5day-tbody');
    if (dash5DayTbody) {
      dash5DayTbody.innerHTML = dashWeekView.widgetDays.map((d) => renderWeekDayHoursCell(d)).join('');
    }

    const logsTbody = document.getElementById('dash-logs-tbody');
    if (logsTbody) {
      const hasOtherLogs = dashWeekView.totalLogCount > dashWeekView.logs.length;
      const viewAllRow = hasOtherLogs
        ? `<tr class="logs-view-all-row"><td colspan="4"><a href="/pages/logs.html" data-nav="logs">View all ${dashWeekView.totalLogCount} logs in Session Logs</a></td></tr>`
        : '';
      logsTbody.innerHTML =
        isInitialCloudLoading && studyLogs.length === 0
          ? `<tr><td colspan="4" class="empty-cell">Loading session logs…</td></tr>`
          : studyLogs.length === 0
          ? `<tr><td colspan="4" class="empty-cell">No session logs recorded yet.</td></tr>`
          : dashWeekView.logs.length === 0
          ? `<tr><td colspan="4" class="empty-cell">No session logs recorded this week.</td></tr>${viewAllRow}`
          : `${dashWeekView.logs
              .map(
                (l) => `
              <tr>
                <td>${escapeHtml(formatExamDateShort(l.date))}</td>
                <td>${escapeHtml(l.courseName)}</td>
                <td>${escapeHtml(formatStudyDuration(l.durationMinutes))}</td>
                <td><button type="button" class="btn-inline-danger" data-delete-log="${escapeHtml(l.id)}" aria-label="Delete ${escapeHtml(l.courseName)} session">Delete</button></td>
              </tr>`
              )
              .join('')}${viewAllRow}`;
    }

    const isNotesTab = dashResourceNotesTab === 'notes';
    const tabResBtn = document.getElementById('tab-dash-resources');
    const tabNotesBtn = document.getElementById('tab-dash-notes');
    const resPanel = document.getElementById('dash-resources-panel');
    const notesPanel = document.getElementById('dash-notes-panel');
    const addResBtn = document.getElementById('btn-dash-add-resource');
    const saveNotesBtn = document.getElementById('btn-dash-save-notes');

    if (tabResBtn) {
      tabResBtn.classList.toggle('active', !isNotesTab);
      tabResBtn.setAttribute('aria-selected', String(!isNotesTab));
      tabResBtn.setAttribute('tabindex', !isNotesTab ? '0' : '-1');
    }
    if (tabNotesBtn) {
      tabNotesBtn.classList.toggle('active', isNotesTab);
      tabNotesBtn.setAttribute('aria-selected', String(isNotesTab));
      tabNotesBtn.setAttribute('tabindex', isNotesTab ? '0' : '-1');
    }
    if (resPanel) resPanel.hidden = isNotesTab;
    if (notesPanel) notesPanel.hidden = !isNotesTab;
    if (addResBtn) addResBtn.hidden = isNotesTab;
    if (saveNotesBtn) saveNotesBtn.hidden = !isNotesTab;

    const resList = document.getElementById('dash-resources-list');
    if (resList) {
      const showResEmpty = resourceLinks.length === 0;
      resList.classList.toggle('resource-list-empty', showResEmpty);
      resList.innerHTML =
        isInitialCloudLoading && showResEmpty
          ? `<li class="empty-cell">Loading resources…</li>`
          : showResEmpty
          ? `<li class="empty-cell">No resource links added yet.</li>`
          : resourceLinks
              .map((r) => {
                const safeHref = sanitizeResourceUrl(r.url) || '#';
                return `
              <li>
                <a href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer">${escapeHtml(r.title)}</a>
                <button type="button" class="btn-inline-danger resource-delete-btn" data-delete-resource="${escapeHtml(r.id)}" aria-label="Delete resource ${escapeHtml(r.title)}">Delete</button>
              </li>`;
              })
              .join('');
    }

    const notesEl = document.getElementById('dash-quick-notes');
    if (notesEl && document.activeElement !== notesEl && !quickNotesDirty) {
      notesEl.value = quickNotes;
    }
    const notesStatusEl = document.getElementById('dash-notes-status');
    if (notesStatusEl && quickNotesDirty) {
      notesStatusEl.textContent = 'Unsaved changes…';
    }

    const goalsListEl = document.getElementById('dash-goals-list');
    if (goalsListEl) {
      const sortedGoals = sortGoalsForDisplay(checklist);
      goalsListEl.innerHTML =
        isInitialCloudLoading && sortedGoals.length === 0
          ? `<li class="empty-cell">Loading goals…</li>`
          : sortedGoals.length === 0
          ? `<li class="empty-cell">No goals added yet.</li>`
          : sortedGoals
              .map(
                (g) => `
              <li class="goal-item${g.completed ? ' goal-completed' : ''}">
                <input
                  type="checkbox"
                  class="goal-checkbox"
                  data-toggle-goal="${escapeHtml(g.id)}"
                  ${g.completed ? 'checked' : ''}
                  aria-label="Mark ${escapeHtml(g.title)} as ${g.completed ? 'incomplete' : 'completed'}"
                />
                <button
                  type="button"
                  class="goal-item-btn"
                  data-open-goal="${escapeHtml(g.id)}"
                  title="Edit or delete goal"
                >
                  <span class="goal-title">${escapeHtml(g.title)}</span>
                  <span class="goal-tag-badge" title="${escapeHtml(g.tag)}">${escapeHtml(g.tag)}</span>
                </button>
              </li>`
              )
              .join('');
    }
  }

  function populateCoursesPage() {
    const system = getActiveGradingSystem();
    const completedCFU = courses
      .filter((c) => c.status === 'completed')
      .reduce((sum, c) => sum + c.cfu, 0);
    const activeCFU = courses
      .filter((c) => c.status === 'active')
      .reduce((sum, c) => sum + c.cfu, 0);
    const plannedCFU = courses
      .filter((c) => c.status === 'planned')
      .reduce((sum, c) => sum + c.cfu, 0);
    const targetCFU = profile.totalTargetCFU || system.defaultTargetCredits;
    const media = calculateMediaGrades(assignments, courses, system);

    const thComp = document.getElementById('courses-th-completed-cfu');
    if (thComp) thComp.textContent = `Completed ${system.creditLabel}`;
    const thActive = document.getElementById('courses-th-active-cfu');
    if (thActive) thActive.textContent = `Active ${system.creditLabel}`;
    const thPlanned = document.getElementById('courses-th-planned-cfu');
    if (thPlanned) thPlanned.textContent = `Planned ${system.creditLabel}`;
    const thAvg = document.getElementById('courses-th-weighted-avg');
    if (thAvg) thAvg.textContent = system.primaryAverageLabel;
    const thSec = document.getElementById('courses-th-secondary-metric');
    if (thSec) thSec.textContent = system.secondarySummaryLabel;
    const thRegCfu = document.getElementById('courses-registry-th-cfu');
    if (thRegCfu) thRegCfu.textContent = system.creditLabel;

    const summaryTbody = document.getElementById('courses-summary-tbody');
    if (summaryTbody) {
      summaryTbody.innerHTML = `
        <tr>
          <td>${completedCFU} / ${targetCFU} ${escapeHtml(system.creditLabel)} (${Math.round((completedCFU / targetCFU) * 100)}%)</td>
          <td>${activeCFU} ${escapeHtml(system.creditLabel)}</td>
          <td>${plannedCFU} ${escapeHtml(system.creditLabel)}</td>
          <td>${escapeHtml(media.weightedAverage !== null ? media.primaryAverageText : '-')}</td>
          <td>${escapeHtml(media.weightedAverage !== null ? media.secondarySummaryText : '-')}</td>
        </tr>
      `;
    }

    const yearSelect = document.getElementById('filter-course-year');
    if (yearSelect) yearSelect.value = courseYearFilter;

    const statusSelect = document.getElementById('filter-course-status');
    if (statusSelect) statusSelect.value = courseStatusFilter;

    const searchInput = document.getElementById('filter-course-search');
    if (searchInput && document.activeElement !== searchInput) {
      searchInput.value = courseSearchQuery;
    }

    const filtered = courses.filter((c) => {
      if (courseYearFilter !== 'all' && String(c.year) !== courseYearFilter) return false;
      if (courseStatusFilter !== 'all' && c.status !== courseStatusFilter) return false;
      if (courseSearchQuery.trim()) {
        const q = courseSearchQuery.toLowerCase();
        return (
          c.title.toLowerCase().includes(q) ||
          (c.email && c.email.toLowerCase().includes(q)) ||
          (c.notes && c.notes.toLowerCase().includes(q))
        );
      }
      return true;
    });

    const registryTbody = document.getElementById('courses-registry-tbody');
    if (registryTbody) {
      registryTbody.innerHTML =
        filtered.length === 0
          ? `<tr><td colspan="7" class="empty-cell">No matching courses found.</td></tr>`
          : filtered
              .map((c) => {
                const validProfEmail =
                  c.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(c.email).trim())
                    ? String(c.email).trim()
                    : '';
                return `
              <tr>
                <td>${escapeHtml(c.title)}</td>
                <td>Year ${escapeHtml(c.year)} / Sem ${escapeHtml(c.semester)}</td>
                <td>${renderCourseStatusHtml(c.status)}</td>
                <td>${escapeHtml(c.cfu)}</td>
                <td>${validProfEmail ? `<a href="mailto:${escapeHtml(validProfEmail)}">${escapeHtml(validProfEmail)}</a>` : '-'}</td>
                <td>${escapeHtml(c.officeHours || '-')}</td>
                <td>
                  <a href="#" data-open-course="${escapeHtml(c.id)}">Open</a> |
                  <a href="#" data-delete-course="${escapeHtml(c.id)}">Delete</a>
                </td>
              </tr>`;
              })
              .join('');
    }
  }

  function populateLogsPage() {
    const { widgetDays } = getWeekDaysSummary(studyLogs);
    const totalMinutesAllTime = studyLogs.reduce((sum, l) => sum + l.durationMinutes, 0);

    const headerEl = document.getElementById('logs-5day-header');
    if (headerEl) {
      headerEl.textContent = `Current 7-Day Week Study Time (Total All-Time: ${formatStudyDuration(totalMinutesAllTime)})`;
    }

    const theadEl = document.getElementById('logs-5day-thead');
    if (theadEl) {
      theadEl.innerHTML = widgetDays
        .map((d) => `<th>${escapeHtml(d.shortDay)} (${escapeHtml(d.formattedDate)})</th>`)
        .join('');
    }

    const tbodyEl = document.getElementById('logs-5day-tbody');
    if (tbodyEl) {
      tbodyEl.innerHTML = widgetDays.map((d) => renderWeekDayHoursCell(d)).join('');
    }

    const uniqueSubjects = Array.from(
      new Set([
        ...courses.map((c) => c.title),
        ...studyLogs.map((l) => l.courseName),
      ].filter(Boolean))
    );

    const subjSelect = document.getElementById('filter-log-subject');
    if (subjSelect) {
      subjSelect.innerHTML = `
        <option value="all" ${logSubjectFilter === 'all' ? 'selected' : ''}>All Subjects</option>
        ${uniqueSubjects
          .map(
            (subj) =>
              `<option value="${escapeHtml(subj)}" ${logSubjectFilter === subj ? 'selected' : ''}>${escapeHtml(subj)}</option>`
          )
          .join('')}
      `;
    }

    const filteredLogs = studyLogs.filter((l) => {
      if (logSubjectFilter !== 'all' && l.courseName !== logSubjectFilter) return false;
      return true;
    });

    const registryTbody = document.getElementById('logs-registry-tbody');
    if (registryTbody) {
      const weekGroups = groupStudyLogsByWeek(filteredLogs);
      registryTbody.innerHTML =
        weekGroups.length === 0
          ? `<tr><td colspan="6" class="empty-cell">No study session logs recorded.</td></tr>`
          : weekGroups
              .map(
                (group) => `
              <tr class="week-separator-row">
                <td colspan="6">${escapeHtml(group.label)}</td>
              </tr>
              ${group.logs
                .map(
                  (l) => `
              <tr>
                <td>${escapeHtml(formatReadableDate(l.date))}</td>
                <td>${escapeHtml(l.courseName)}</td>
                <td>${escapeHtml(formatStudyDuration(l.durationMinutes))}</td>
                <td>${escapeHtml(l.tag)}</td>
                <td>${escapeHtml(l.notes || '-')}</td>
                <td><a href="#" data-delete-log="${escapeHtml(l.id)}">Delete</a></td>
              </tr>`
                )
                .join('')}`
              )
              .join('');
    }
  }

  function renderAssignmentGradePartsHtml(gradeInfo, system = getActiveGradingSystem()) {
    const parts = Array.isArray(gradeInfo?.parts) ? gradeInfo.parts : [];
    if (parts.length === 0) {
      return `<span class="exam-grade-part exam-grade-ungraded">${escapeHtml(system.ungradedText)}</span>`;
    }
    return parts
      .map(
        (part) =>
          `<span class="exam-grade-part exam-grade-${escapeHtml(part.status)}${part.isOutOfScale ? ' exam-grade-out-of-scale' : ''}">${escapeHtml(part.displayText)}</span>`
      )
      .join('<span class="exam-grade-sep"> - </span>');
  }

  function renderAssignmentDetailInfoHtml(
    item,
    displayType,
    gradeInfo,
    urgency,
    system = getActiveGradingSystem()
  ) {
    const isCompleted = item.status === 'completed';
    const statusLabel = urgency?.hint ? urgency.hint : isCompleted ? 'Completed' : 'Scheduled';
    const pendingLabel = system.code === 'IT' ? 'Pending (0/30)' : 'Pending';
    const gradeSummaryHtml = gradeInfo.isSplit
      ? `${gradeInfo.parts
          .map(
            (part) =>
              `${escapeHtml(part.label)}: <span class="exam-grade-part exam-grade-${escapeHtml(part.status)}${part.isOutOfScale ? ' exam-grade-out-of-scale' : ''}">${escapeHtml(part.displayText)}</span>`
          )
          .join(' · ')} · Average: <span class="exam-grade-part exam-grade-${escapeHtml(gradeInfo.averageStatus)}">${escapeHtml(gradeInfo.averageText)}</span>`
      : `Grade: <span class="exam-grade-part exam-grade-${escapeHtml(gradeInfo.averageStatus)}${gradeInfo.isOutOfScale ? ' exam-grade-out-of-scale' : ''}">${escapeHtml(gradeInfo.isOutOfScale ? gradeInfo.text : gradeInfo.averageText === '-' ? pendingLabel : gradeInfo.averageText)}</span>`;

    return `
      <div class="assignment-detail-card">
        <div class="assignment-detail-row-meta">
          <span><strong>Type:</strong> ${escapeHtml(displayType)}</span>
          <span><strong>Status:</strong> ${escapeHtml(statusLabel)}</span>
        </div>
        <div class="assignment-detail-grade">${gradeSummaryHtml}</div>
        <div class="assignment-detail-actions">
          <strong>Actions:</strong>
          <a href="#" data-toggle-assignment="${escapeHtml(item.id)}">${isCompleted ? 'Reopen' : 'Mark as complete'}</a> |
          <a href="#" data-open-assignment="${escapeHtml(item.id)}">Edit</a> |
          <a href="#" data-delete-assignment="${escapeHtml(item.id)}">Delete</a>
        </div>
      </div>
    `;
  }

  function toggleAssignmentDetailRow(assignmentId) {
    if (!assignmentId) return;
    if (expandedAssignmentIds.has(assignmentId)) {
      expandedAssignmentIds.delete(assignmentId);
    } else {
      expandedAssignmentIds.add(assignmentId);
    }
    const isExpanded = expandedAssignmentIds.has(assignmentId);
    const mainRow = document.querySelector(
      `tr[data-toggle-assignment-row="${CSS.escape(assignmentId)}"]`
    );
    const detailRow = document.querySelector(
      `tr[data-assignment-detail="${CSS.escape(assignmentId)}"]`
    );
    if (mainRow) {
      mainRow.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');
      const indicator = mainRow.querySelector('.mobile-expand-indicator');
      if (indicator) indicator.textContent = isExpanded ? '▾' : '▸';
    }
    if (detailRow) {
      detailRow.hidden = !isExpanded;
    }
  }

  function populateAssignmentsPage() {
    const todayRef = new Date();
    lastAssignmentsDateKey = getLocalDateString(todayRef);

    const typeSelect = document.getElementById('filter-assignment-type');
    if (typeSelect) typeSelect.value = assignmentTypeFilter;

    const filtered = assignments.filter((a) => {
      if (assignmentTypeFilter !== 'all' && normalizeAssignmentType(a.type) !== assignmentTypeFilter) {
        return false;
      }
      return true;
    });

    const sorted = sortAssignmentsForTable(filtered, todayRef);
    const visibleIds = new Set(sorted.map((item) => item.id));
    for (const id of expandedAssignmentIds) {
      if (!visibleIds.has(id)) expandedAssignmentIds.delete(id);
    }

    const system = getActiveGradingSystem();
    const registryTbody = document.getElementById('assignments-registry-tbody');
    if (registryTbody) {
      registryTbody.innerHTML =
        sorted.length === 0
          ? `<tr><td colspan="5" class="empty-cell">No exams or assignments scheduled yet.</td></tr>`
          : sorted
              .map((a, idx) => {
                const displayType = normalizeAssignmentType(a.type);
                const typeDisplayLabel =
                  displayType === 'Midterm' ? system.midtermLabel : displayType;
                const urgency = getExamUrgencyState(a, todayRef);
                const gradeInfo = getAssignmentDisplayGrade(a, system);
                const isCompleted = a.status === 'completed';
                const hasCompletedDivider = shouldRenderCompletedDivider(sorted, idx);
                const isExpanded = expandedAssignmentIds.has(a.id);

                const hintHtml = urgency.hint
                  ? `<span class="exam-date-hint">(${escapeHtml(urgency.hint)})</span>`
                  : '';

                return `
                <tr
                  class="${escapeHtml(urgency.rowClass)} assignment-main-row${hasCompletedDivider ? ' assignments-completed-divider' : ''}"
                  data-urgency="${escapeHtml(urgency.level)}"
                  data-toggle-assignment-row="${escapeHtml(a.id)}"
                  tabindex="0"
                  aria-expanded="${isExpanded ? 'true' : 'false'}"
                >
                  <td>
                    <a href="#" data-open-course-info="${escapeHtml(a.courseName)}">${escapeHtml(a.courseName)}</a><span class="mobile-expand-indicator" aria-hidden="true">${isExpanded ? '▾' : '▸'}</span>
                  </td>
                  <td>${escapeHtml(typeDisplayLabel)}</td>
                  <td>
                    <span class="exam-date-full">${escapeHtml(formatExamDate(a.dueDate))}${hintHtml}</span>
                    <span class="exam-date-short">${escapeHtml(formatExamDateShort(a.dueDate))}</span>
                  </td>
                  <td>${renderAssignmentGradePartsHtml(gradeInfo, system)}</td>
                  <td>
                    <a href="#" data-toggle-assignment="${escapeHtml(a.id)}">${isCompleted ? 'Reopen' : 'Mark as complete'}</a> |
                    <a href="#" data-open-assignment="${escapeHtml(a.id)}">Edit</a> |
                    <a href="#" data-delete-assignment="${escapeHtml(a.id)}">Delete</a>
                  </td>
                </tr>
                <tr
                  class="assignment-detail-row ${escapeHtml(urgency.rowClass)}"
                  data-assignment-detail="${escapeHtml(a.id)}"
                  ${isExpanded ? '' : 'hidden'}
                >
                  <td colspan="5">${renderAssignmentDetailInfoHtml(a, typeDisplayLabel, gradeInfo, urgency, system)}</td>
                </tr>`;
              })
              .join('');
    }
  }

  function checkAssignmentsDailyRollover() {
    const todayKey = getLocalDateString();
    if (todayKey === lastAssignmentsDateKey) return;
    lastAssignmentsDateKey = todayKey;
    if (document.getElementById('app-main')?.getAttribute('data-page') === 'assignments') {
      populateAssignmentsPage();
    }
  }

  function formatFeedRelativeTime(val) {
    if (!val) return 'Just now';
    const d = typeof val === 'number' ? new Date(val) : new Date(String(val));
    if (isNaN(d.getTime())) return 'Recently';
    const diffSec = Math.max(0, Math.floor((Date.now() - d.getTime()) / 1000));
    if (diffSec < 60) return 'Just now';
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHours = Math.floor(diffMin / 60);
    if (diffHours < 24) return `${diffHours}h ago`;
    const diffDays = Math.floor(diffHours / 24);
    if (diffDays === 1) return 'Yesterday';
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return `${d.getDate()} ${months[d.getMonth()]}`;
  }

  function getMySquadIdentity() {
    const email = sessionEmail || profile.email || auth?.currentUser?.email || '';
    const myUid = getActiveAuthUid();
    return {
      myUid,
      myDisplayName: sanitizeTextInput(profile.name || 'Student', 100),
      authUid: auth?.currentUser?.uid || '',
      studentId: profile.studentId || '',
      email,
    };
  }

  function isCurrentUserSquadCreator(squad) {
    if (!squad) return false;
    const identity = getMySquadIdentity();
    return canManageSquad(squad, identity.myUid, {
      authUid: identity.authUid,
      studentId: identity.studentId,
      email: identity.email,
      displayName: identity.myDisplayName,
    });
  }

  const cleanedStaleMemberKeys = new Set();
  const removedSquadMemberKeys = new Set();

  function getProcessedSquadMembers(activeSquad) {
    const identity = getMySquadIdentity();
    const { myUid } = identity;
    const myWeekMinutes = getWeekDaysSummary(studyLogs).weekTotalMinutes;
    const myStreak = calculateCurrentStreak(studyLogs, profile);
    const myTasksThisWeek = countCompletedTasksThisWeek(assignments);
    const myElo = calculateElo(myWeekMinutes, myTasksThisWeek, myStreak);
    const myDailyMinutes = getWeeklyDailyMinutesMap(studyLogs);
    const mySubjectMinutes = getWeeklySubjectMinutesMap(studyLogs);

    const { members: dedupedMembers, staleLegacyUids } = deduplicateSquadMembers(
      squadMembers,
      identity
    );

    if (activeSquad?.id && staleLegacyUids.length > 0) {
      for (const staleUid of staleLegacyUids) {
        const cleanKey = `${activeSquad.id}:${staleUid}`;
        if (!cleanedStaleMemberKeys.has(cleanKey)) {
          cleanedStaleMemberKeys.add(cleanKey);
          void removeMemberFromSquad(activeSquad.id, staleUid, '', false);
        }
      }
    }

    const removedUidsInCloud = new Map();
    const removedNamesInCloud = new Map();
    const rejoinedUidsInCloud = new Map();
    for (const act of squadActivities) {
      if (!act) continue;
      const actTs = Date.parse(String(act.updatedAt || act.createdAt || '')) || Date.now();
      if (act.type === 'member_removed' && act.status === 'removed') {
        if (act.uid) {
          const k = normalizeUserId(act.uid);
          removedUidsInCloud.set(k, Math.max(removedUidsInCloud.get(k) || 0, actTs));
        }
        if (act.displayName && act.displayName !== 'Removed Member') {
          const k = String(act.displayName).trim().toLowerCase();
          removedNamesInCloud.set(k, Math.max(removedNamesInCloud.get(k) || 0, actTs));
        }
      } else if (act.type === 'member_rejoined' && act.uid) {
        const k = normalizeUserId(act.uid);
        rejoinedUidsInCloud.set(k, Math.max(rejoinedUidsInCloud.get(k) || 0, actTs));
      }
    }

    const processedMembersMap = new Map();
    for (const m of dedupedMembers) {
      if (!m || !m.uid) continue;
      if (m.uid === myUid) {
        processedMembersMap.set(myUid, {
          ...m,
          uid: myUid,
          displayName: sanitizeTextInput(profile.name || m.displayName || 'Student', 100),
          minutesThisWeek: myWeekMinutes,
          currentStreak: myStreak,
          tasksThisWeek: myTasksThisWeek,
          dailyMinutes: myDailyMinutes,
          subjectMinutes: mySubjectMinutes,
          status: myLiveSession ? 'live' : m.status || 'online',
          liveSubject: myLiveSession ? myLiveSession.subject : m.liveSubject || null,
          liveStartedAt: myLiveSession ? myLiveSession.startedAt : m.liveStartedAt || null,
          elo: myElo,
          isCurrentWeek: true,
          isStreakActive: myStreak > 0,
        });
      } else {
        const normMemberUid = normalizeUserId(m.uid);
        const normMemberName = String(m.displayName || '').trim().toLowerCase();
        const joinedAtMs = Date.parse(String(m.joinedAt || '')) || 0;
        const rejoinedAtMs = rejoinedUidsInCloud.get(normMemberUid) || 0;
        const effectiveJoinedAt = Math.max(joinedAtMs, rejoinedAtMs);
        const removedUidAt = removedUidsInCloud.get(normMemberUid) || 0;
        const removedNameAt = normMemberName ? removedNamesInCloud.get(normMemberName) || 0 : 0;
        const latestRemovedAt = Math.max(removedUidAt, removedNameAt);
        if (
          (activeSquad?.id && removedSquadMemberKeys.has(`${activeSquad.id}:${normMemberUid}`)) ||
          (latestRemovedAt > 0 && effectiveJoinedAt <= latestRemovedAt)
        ) {
          continue;
        }
        processedMembersMap.set(m.uid, getMemberEffectiveTelemetry(m));
      }
    }

    if (activeSquad && !processedMembersMap.has(myUid)) {
      processedMembersMap.set(myUid, {
        uid: myUid,
        displayName: sanitizeTextInput(profile.name || 'Student', 100),
        color: '#3B77BC',
        minutesThisWeek: myWeekMinutes,
        currentStreak: myStreak,
        tasksThisWeek: myTasksThisWeek,
        dailyMinutes: myDailyMinutes,
        subjectMinutes: mySubjectMinutes,
        status: myLiveSession ? 'live' : 'online',
        liveSubject: myLiveSession ? myLiveSession.subject : null,
        liveStartedAt: myLiveSession ? myLiveSession.startedAt : null,
        elo: myElo,
        isCurrentWeek: true,
        isStreakActive: myStreak > 0,
      });
    }

    return {
      myUid,
      myWeekMinutes,
      myStreak,
      myTasksThisWeek,
      myElo,
      allMembers: activeSquad ? Array.from(processedMembersMap.values()) : [],
    };
  }

  function populateSquadsPage() {
    const activeSquad = squads.find((s) => s.id === activeSquadId) || squads[0] || null;
    if (activeSquad && activeSquad.id !== activeSquadId) {
      activeSquadId = activeSquad.id;
    } else if (!activeSquad) {
      activeSquadId = null;
    }

    if (
      activeSquad &&
      isCurrentUserRemovedFromSquad(
        activeSquad,
        squadMembers,
        squadActivities,
        getMySquadIdentity()
      )
    ) {
      void performLeaveSquad(activeSquad.id);
      return;
    }

    const { myUid, myWeekMinutes, myStreak, allMembers } = getProcessedSquadMembers(activeSquad);

    // 1. Header Links (#36 Admin Panel only for creator, Leave Squad when in squad)
    const adminBtn = document.getElementById('btn-open-admin-panel');
    if (adminBtn) {
      adminBtn.hidden = !isCurrentUserSquadCreator(activeSquad);
    }
    const leaveBtn = document.getElementById('btn-leave-active-squad');
    if (leaveBtn) {
      leaveBtn.hidden = !activeSquad;
    }

    const emptyStateEl = document.getElementById('squads-empty-state');
    if (emptyStateEl) {
      emptyStateEl.hidden = Boolean(activeSquad);
    }
    const activeWidgetsEl = document.getElementById('squads-active-widgets');
    if (activeWidgetsEl) {
      activeWidgetsEl.hidden = !activeSquad;
    }

    // 2. Top Summary Bar
    const summaryNameEl = document.getElementById('squad-summary-name');
    if (summaryNameEl) {
      summaryNameEl.textContent = activeSquad ? activeSquad.name : 'No Active Squad';
    }

    const activeSelectEl = document.getElementById('squad-active-select');
    if (activeSelectEl) {
      if (squads.length > 1) {
        activeSelectEl.hidden = false;
        activeSelectEl.innerHTML = squads
          .map(
            (s) =>
              `<option value="${escapeHtml(s.id)}" ${s.id === activeSquadId ? 'selected' : ''}>${escapeHtml(s.name)}</option>`
          )
          .join('');
      } else {
        activeSelectEl.hidden = true;
        activeSelectEl.innerHTML = '';
      }
    }

    const descEl = document.getElementById('squad-summary-description');
    if (descEl) {
      if (activeSquad?.description) {
        descEl.hidden = false;
        descEl.textContent = activeSquad.description;
      } else {
        descEl.hidden = true;
        descEl.textContent = '';
      }
    }

    const squadTotalMinutes = allMembers.reduce(
      (sum, m) => sum + (Number(m.minutesThisWeek) || 0),
      0
    );
    const squadGoalHours = Math.max(1, Number(activeSquad?.weeklyGoalHours) || 60);
    const squadGoalMinutes = squadGoalHours * 60;
    const squadGoalPct = activeSquad
      ? Math.min(100, Math.round((squadTotalMinutes / squadGoalMinutes) * 100))
      : 0;

    const summaryWeeklyEl = document.getElementById('squad-summary-weekly-time');
    if (summaryWeeklyEl) {
      summaryWeeklyEl.textContent = `${formatStudyDuration(squadTotalMinutes)} / ${squadGoalHours}h`;
    }

    const summaryMyTimeEl = document.getElementById('squad-summary-my-time');
    if (summaryMyTimeEl) {
      summaryMyTimeEl.textContent = formatStudyDuration(myWeekMinutes);
    }

    const summaryStreakEl = document.getElementById('squad-summary-my-streak');
    if (summaryStreakEl) {
      summaryStreakEl.textContent = `${myStreak} days`;
    }

    const summaryCodeEl = document.getElementById('squad-summary-code');
    if (summaryCodeEl) {
      summaryCodeEl.textContent = activeSquad ? activeSquad.code : '-';
    }

    // 3. Left Card: Live Library & Hours by Subject
    const progressFillEl = document.getElementById('squad-goal-progress-fill');
    if (progressFillEl) {
      progressFillEl.style.width = `${squadGoalPct}%`;
    }
    const progressLabelEl = document.getElementById('squad-goal-progress-label');
    if (progressLabelEl) {
      progressLabelEl.textContent = `${formatStudyDuration(squadTotalMinutes)} of ${squadGoalHours}h weekly goal`;
    }
    const progressPctEl = document.getElementById('squad-goal-progress-pct');
    if (progressPctEl) {
      progressPctEl.textContent = `${squadGoalPct}%`;
    }

    // Build unified live studiers list from squadPresence + members with status === 'live'
    const liveMap = new Map();
    for (const p of squadPresence) {
      if (p && p.uid && p.status === 'live') {
        liveMap.set(p.uid, p);
      }
    }
    for (const m of allMembers) {
      if (m && m.uid && m.status === 'live' && m.liveSubject && !liveMap.has(m.uid)) {
        liveMap.set(m.uid, {
          uid: m.uid,
          displayName: m.displayName || 'Student',
          status: 'live',
          subject: m.liveSubject,
          startedAt: m.liveStartedAt || m.updatedAt,
        });
      }
    }
    if (myLiveSession && activeSquad) {
      liveMap.set(myUid, {
        uid: myUid,
        displayName: sanitizeTextInput(profile.name || 'Student', 100),
        status: 'live',
        subject: myLiveSession.subject,
        startedAt: myLiveSession.startedAt,
      });
    }

    const liveStudiers = Array.from(liveMap.values());
    const isMeLive = liveMap.has(myUid);

    const goLiveBtn = document.getElementById('btn-go-live-toggle');
    if (goLiveBtn) {
      goLiveBtn.disabled = !activeSquad;
      if (isMeLive) {
        const myLiveEntry = liveMap.get(myUid);
        const elapsed = formatLiveElapsed(myLiveEntry?.startedAt);
        goLiveBtn.textContent = `End Live (${elapsed.formatted})`;
      } else {
        goLiveBtn.textContent = 'Go Live';
      }
    }

    const liveSummaryEl = document.getElementById('squad-live-library-summary');
    if (liveSummaryEl) {
      if (!activeSquad) {
        liveSummaryEl.textContent = 'Create or join a squad to enter the Live Library.';
      } else if (liveStudiers.length === 0) {
        liveSummaryEl.textContent =
          'No one is studying live right now. Click Go Live to open a study table!';
      } else {
        liveSummaryEl.textContent = `${liveStudiers.length} member${liveStudiers.length === 1 ? '' : 's'} currently studying in the Live Library:`;
      }
    }

    const liveListEl = document.getElementById('squad-live-library-list');
    if (liveListEl) {
      if (!activeSquad || liveStudiers.length === 0) {
        liveListEl.innerHTML = '';
      } else {
        liveListEl.innerHTML = liveStudiers
          .map((liveItem) => {
            const memberRecord = allMembers.find((m) => m.uid === liveItem.uid);
            const weeklyMins = Number(memberRecord?.minutesThisWeek) || 0;
            const elapsed = formatLiveElapsed(liveItem.startedAt);
            const isCurrentUser = liveItem.uid === myUid;
            return `
              <li class="live-library-item">
                <div class="live-library-user">
                  <div>
                    <span class="live-badge-dot" aria-hidden="true"></span>
                    <strong>${escapeHtml(liveItem.displayName || 'Student')}${isCurrentUser ? ' (You)' : ''}</strong>
                    — <span class="live-library-meta">${escapeHtml(liveItem.subject || 'General Study')}</span>
                  </div>
                  <div class="live-library-submeta">
                    Studying live for <strong>${escapeHtml(elapsed.formatted)}</strong> · Weekly total: ${escapeHtml(formatStudyDuration(weeklyMins))}
                  </div>
                </div>
                ${
                  isCurrentUser
                    ? `<div><button type="button" data-stop-live="true">Finish &amp; Log</button></div>`
                    : ''
                }
              </li>`;
          })
          .join('');
      }
    }

    // 4. Right Card: Squad Members & 7-Day Weekly Tracker
    const sortSelectEl = document.getElementById('squad-members-sort');
    if (sortSelectEl) {
      sortSelectEl.value = squadMembersSort;
    }

    const squadWeekDays = aggregateSquadWeeklyDays(allMembers);
    const squad7DayThead = document.getElementById('squad-7day-thead');
    if (squad7DayThead) {
      squad7DayThead.innerHTML = squadWeekDays
        .map(
          (d) =>
            `<th>${escapeHtml(d.shortDay)}<span class="day-sub">${escapeHtml(d.formattedDate)}</span></th>`
        )
        .join('');
    }

    const squad7DayTbody = document.getElementById('squad-7day-tbody');
    if (squad7DayTbody) {
      squad7DayTbody.innerHTML = squadWeekDays.map((d) => renderWeekDayHoursCell(d)).join('');
    }

    if (isAuthenticated && myUid && myUid !== 'local_student' && activeFriendshipsUid !== myUid) {
      void subscribeToUserFriendships(myUid);
    }

    const { acceptedFriends, incomingRequests, outgoingRequests } = partitionFriendships(
      friendships,
      myUid,
      profile.name
    );
    const acceptedSet = new Set(acceptedFriends.map((f) => f.uid));
    const pendingSet = new Set(
      [...incomingRequests, ...outgoingRequests].map((r) => r.uid)
    );

    const sortedMembers = sortSquadMembers(allMembers, squadMembersSort);
    const membersTbody = document.getElementById('squad-members-tbody');
    if (membersTbody) {
      membersTbody.innerHTML =
        !activeSquad || sortedMembers.length === 0
          ? `<tr><td colspan="5" class="empty-cell">${
              activeSquad
                ? 'No members found in this squad.'
                : 'Click "+ Create or Join a Squad" above to get started.'
            }</td></tr>`
          : sortedMembers
              .map((m) => {
                const isMe = m.uid === myUid;
                const normMemberUid = normalizeUserId(m.uid || '');
                const liveEntry = liveMap.get(m.uid);
                let statusHtml = '<span class="status-offline">Offline</span>';
                if (liveEntry) {
                  statusHtml = `<span class="status-live">Live · ${escapeHtml(liveEntry.subject || 'General Study')}</span>`;
                } else if (isMe || m.isStreakActive || m.status === 'online') {
                  statusHtml = '<span class="status-online">Online</span>';
                }

                let friendActionHtml = '';
                if (!isMe && normMemberUid) {
                  if (acceptedSet.has(normMemberUid)) {
                    friendActionHtml = ` · <a href="#" data-select-friend="${escapeHtml(normMemberUid)}">Friend Stats</a>`;
                  } else if (pendingSet.has(normMemberUid)) {
                    friendActionHtml = ` · <span class="item-meta" style="margin-left:0;">Pending</span>`;
                  } else {
                    friendActionHtml = ` · <a href="#" data-send-friend-request="${escapeHtml(normMemberUid)}" data-friend-name="${escapeHtml(m.displayName || 'Student')}">+ Friend</a>`;
                  }
                }

                return `
              <tr>
                <td>
                  <a href="#" class="member-name-link" data-open-friend-calendar="${escapeHtml(m.uid)}" title="View 7-day study calendar">
                    <strong>${escapeHtml(m.displayName || 'Student')}${isMe ? ' (You)' : ''}</strong>
                  </a>
                </td>
                <td>${statusHtml}</td>
                <td>${escapeHtml(formatStudyDuration(m.minutesThisWeek || 0))}</td>
                <td>${escapeHtml(m.currentStreak || 0)} days</td>
                <td>
                  ${
                    isMe
                      ? `<span class="item-meta" style="margin-left: 0;">You · <a href="#" data-open-friend-calendar="${escapeHtml(m.uid)}">Calendar</a></span>`
                      : `<a href="#" data-open-friend-calendar="${escapeHtml(m.uid)}">Calendar</a>${friendActionHtml}`
                  }
                </td>
              </tr>`;
              })
              .join('');
    }

    // 5. Bottom Card: Squad Feed (Bold author names) & Next Group Session
    const visibleFeedActivities = squadActivities.filter(
      (item) =>
        item &&
        item.type !== 'member_removed' &&
        item.type !== 'member_rejoined' &&
        item.type !== 'member_active' &&
        !String(item.id || '').startsWith('removed_')
    );
    const feedListEl = document.getElementById('squad-feed-list');
    if (feedListEl) {
      if (!activeSquad || visibleFeedActivities.length === 0) {
        feedListEl.innerHTML = `<li class="empty-cell">${
          activeSquad
            ? 'No recent notes or shared resources yet. Click "Add Note" to share with your squad.'
            : 'Join or create a squad to view the Squad Feed.'
        }</li>`;
      } else {
        feedListEl.innerHTML = visibleFeedActivities
          .map((item) => {
            const safeUrl = item.url ? sanitizeResourceUrl(item.url) : null;
            const openActionHtml = safeUrl
              ? `(<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">Open</a>)`
              : `(<a href="#" data-open-squad-note="${escapeHtml(item.id)}">Open</a>)`;
            const courseSuffix = item.courseName ? ` — ${escapeHtml(item.courseName)}` : '';
            return `
              <li>
                <strong>${escapeHtml(item.displayName || 'Student')}</strong> ${escapeHtml(item.text || '')}${courseSuffix}
                <span class="item-meta">· ${escapeHtml(formatFeedRelativeTime(item.createdAt))} ${openActionHtml} (<a href="#" data-delete-squad-note="${escapeHtml(item.id)}">Delete</a>)</span>
              </li>`;
          })
          .join('');
      }
    }

    const nextSession = activeSquad?.nextSession || null;
    const nextSessionTitleEl = document.getElementById('squad-next-session-title');
    const nextSessionAttendeesEl = document.getElementById('squad-next-session-attendees');
    const attendBtn = document.getElementById('btn-toggle-session-attending');

    if (nextSessionTitleEl) {
      if (nextSession && (nextSession.title || nextSession.when)) {
        nextSessionTitleEl.textContent = `${nextSession.title || 'Group Session'}${
          nextSession.when ? ` — ${nextSession.when}` : ''
        }`;
      } else {
        nextSessionTitleEl.textContent = 'No group session scheduled yet';
      }
    }
    if (nextSessionAttendeesEl) {
      const attendees = Array.isArray(nextSession?.attendees) ? nextSession.attendees : [];
      nextSessionAttendeesEl.textContent =
        attendees.length > 0
          ? `${attendees.join(', ')} attending`
          : activeSquad
          ? 'Be the first to join this session'
          : 'Join a squad to schedule group sessions';
    }
    if (attendBtn) {
      attendBtn.disabled = !activeSquad;
      const myName = sanitizeTextInput(profile.name || 'Student', 100);
      const attendeeUids = Array.isArray(nextSession?.attendeeUids) ? nextSession.attendeeUids : [];
      const attendees = Array.isArray(nextSession?.attendees) ? nextSession.attendees : [];
      const isAttending = attendeeUids.includes(myUid) || attendees.includes(myName);
      attendBtn.textContent = isAttending ? "I'm In ✓" : "I'm In";
    }

    // 6. Populate Modal Tables (#modal-squad-create-join & #modal-squad-admin)
    const squadsTbody = document.getElementById('squads-list-tbody');
    if (squadsTbody) {
      squadsTbody.innerHTML =
        squads.length === 0
          ? `<tr><td colspan="3" class="empty-cell">You have not joined or created any squads yet.</td></tr>`
          : squads
              .map(
                (s) => `
              <tr>
                <td><strong>${escapeHtml(s.name)}</strong> ${s.id === activeSquadId ? '(Active)' : ''}</td>
                <td><code>${escapeHtml(s.code)}</code></td>
                <td>
                  <a href="#" data-select-squad="${escapeHtml(s.id)}">View</a> |
                  <a href="#" data-leave-squad="${escapeHtml(s.id)}">Leave</a>
                </td>
              </tr>`
              )
              .join('');
    }

    const adminMembersTbody = document.getElementById('admin-members-tbody');
    if (adminMembersTbody && activeSquad) {
      adminMembersTbody.innerHTML =
        sortedMembers.length === 0
          ? `<tr><td colspan="4" class="empty-cell">No members in squad.</td></tr>`
          : sortedMembers
              .map((m) => {
                const isCreator =
                  m.uid === myUid
                    ? isCurrentUserSquadCreator(activeSquad)
                    : canManageSquad(activeSquad, m.uid);
                return `
              <tr>
                <td><strong>${escapeHtml(m.displayName || 'Student')}</strong></td>
                <td>${escapeHtml(formatStudyDuration(m.minutesThisWeek || 0))}</td>
                <td>${isCreator ? 'Creator / Admin' : 'Member'}</td>
                <td>
                  ${
                    isCreator
                      ? '<span class="item-meta" style="margin-left:0;">Creator</span>'
                      : `<a href="#" class="squad-leave-link" data-admin-remove-member="${escapeHtml(m.uid)}" data-admin-remove-name="${escapeHtml(m.displayName || 'Student')}">Remove</a>`
                  }
                </td>
              </tr>`;
              })
              .join('');
    }

    // 7. Populate Friends Left Sidebar & Right Dual-View (#44)
    populateFriendsSidebarAndStatsView(
      myUid,
      acceptedFriends,
      incomingRequests,
      outgoingRequests,
      allMembers,
      liveMap
    );

    updateScrollableTablesMaxHeight();
  }

  function populateFriendsSidebarAndStatsView(
    myUid,
    acceptedFriends = [],
    incomingRequests = [],
    outgoingRequests = [],
    allMembers = [],
    liveMap = new Map()
  ) {
    if (selectedFriendUid && !acceptedFriends.some((f) => f.uid === selectedFriendUid)) {
      selectedFriendUid = null;
      selectedFriendTelemetry = null;
      if (selectedFriendDocUnsub) {
        selectedFriendDocUnsub();
        selectedFriendDocUnsub = null;
      }
    }

    const searchInputEl = document.getElementById('friend-search-input');
    if (searchInputEl && document.activeElement !== searchInputEl) {
      searchInputEl.value = friendSearchQuery;
    }

    const noticeEl = document.getElementById('friend-action-notice');
    if (noticeEl) {
      const incomingSignature = incomingRequests.map((r) => r.friendshipId).join(',');
      if (friendActionNotice && friendActionNotice.text) {
        noticeEl.hidden = false;
        noticeEl.className = `notice-box ${
          friendActionNotice.type === 'error' ? 'notice-error' : 'notice-success'
        }`;
        noticeEl.innerHTML = `<span>${escapeHtml(friendActionNotice.text)}</span><button type="button" class="notice-dismiss-btn" data-dismiss-friend-notice="action" aria-label="Dismiss notification">&times;</button>`;
      } else if (incomingRequests.length > 0 && dismissedIncomingNoticeKey !== incomingSignature) {
        const senderNames = incomingRequests.map((r) => r.displayName).join(', ');
        const msg =
          incomingRequests.length === 1
            ? `New friend request from ${senderNames}! Click Accept below.`
            : `You have ${incomingRequests.length} incoming friend requests (${senderNames}).`;
        noticeEl.hidden = false;
        noticeEl.className = 'notice-box notice-success';
        noticeEl.innerHTML = `<span>${escapeHtml(msg)}</span><button type="button" class="notice-dismiss-btn" data-dismiss-friend-notice="incoming:${escapeHtml(incomingSignature)}" aria-label="Dismiss notification">&times;</button>`;
      } else {
        noticeEl.hidden = true;
        noticeEl.innerHTML = '';
      }
    }

    const requestsSectionEl = document.getElementById('friends-requests-section');
    const incomingWrapEl = document.getElementById('friends-incoming-wrap');
    const incomingListEl = document.getElementById('friends-incoming-list');
    const outgoingWrapEl = document.getElementById('friends-outgoing-wrap');
    const outgoingListEl = document.getElementById('friends-outgoing-list');

    const hasIncoming = incomingRequests.length > 0;
    const hasOutgoing = outgoingRequests.length > 0;

    if (requestsSectionEl) {
      requestsSectionEl.hidden = !hasIncoming && !hasOutgoing;
    }
    if (incomingWrapEl && incomingListEl) {
      incomingWrapEl.hidden = !hasIncoming;
      const incomingLabel = incomingWrapEl.querySelector('.friends-subsection-label');
      if (incomingLabel) {
        incomingLabel.textContent =
          incomingRequests.length > 0
            ? `Incoming Requests (${incomingRequests.length})`
            : 'Incoming Requests';
      }
      incomingListEl.innerHTML = incomingRequests
        .map(
          (req) => `
          <li class="friend-request-item">
            <div>
              <strong>${escapeHtml(req.displayName)}</strong>
              <div class="friend-sidebar-meta">${escapeHtml(req.email)}</div>
            </div>
            <div class="friend-request-actions">
              <button type="button" data-accept-friend-request="${escapeHtml(req.friendshipId)}">Accept</button>
              <button type="button" class="btn-danger" data-decline-friend-request="${escapeHtml(req.friendshipId)}">Decline</button>
            </div>
          </li>`
        )
        .join('');
    }
    if (outgoingWrapEl && outgoingListEl) {
      outgoingWrapEl.hidden = !hasOutgoing;
      outgoingListEl.innerHTML = outgoingRequests
        .map(
          (req) => `
          <li class="friend-request-item">
            <div>
              <strong>${escapeHtml(req.displayName)}</strong>
              <span class="friend-sidebar-meta">(Pending)</span>
            </div>
            <div class="friend-request-actions">
              <a href="#" class="squad-leave-link" data-decline-friend-request="${escapeHtml(req.friendshipId)}">Cancel</a>
            </div>
          </li>`
        )
        .join('');
    }

    const filteredFriends = filterFriendsByQuery(acceptedFriends, friendSearchQuery);
    const friendsListEl = document.getElementById('friends-sidebar-list');
    if (friendsListEl) {
      if (acceptedFriends.length === 0) {
        friendsListEl.innerHTML = `<li class="empty-cell">No friends yet. Enter an email above and click Add to send a request.</li>`;
      } else if (filteredFriends.length === 0) {
        friendsListEl.innerHTML = `<li class="empty-cell">No matching friends. Press Add to send a request to "${escapeHtml(friendSearchQuery.trim())}".</li>`;
      } else {
        friendsListEl.innerHTML = filteredFriends
          .map((friend) => {
            const isSelected = friend.uid === selectedFriendUid;
            const squadMatch = allMembers.find(
              (m) => normalizeUserId(m.uid || '') === friend.uid
            );
            const isLive = liveMap.has(friend.uid) || squadMatch?.status === 'live';
            const isOnline =
              !isLive && (squadMatch?.isStreakActive || squadMatch?.status === 'online');
            let statusLabel = 'Offline';
            let statusClass = 'status-offline';
            if (isLive) {
              statusLabel = 'Live';
              statusClass = 'status-live';
            } else if (isOnline) {
              statusLabel = 'Online';
              statusClass = 'status-online';
            }

            return `
              <li
                class="friend-sidebar-item ${isSelected ? 'active' : ''}"
                data-select-friend="${escapeHtml(friend.uid)}"
                title="View ${escapeHtml(friend.displayName)}'s Infos and Stats"
              >
                <span class="friend-sidebar-name">
                  ${isLive ? '<span class="live-badge-dot" aria-hidden="true"></span>' : ''}
                  ${escapeHtml(friend.displayName)}
                </span>
                <span class="friend-sidebar-meta ${statusClass}">${escapeHtml(statusLabel)}</span>
              </li>`;
          })
          .join('');
      }
    }

    const squadViewContainer = document.getElementById('squads-current-view-container');
    const friendStatsView = document.getElementById('friend-info-stats-view');
    if (squadViewContainer) {
      squadViewContainer.hidden = Boolean(selectedFriendUid);
    }
    if (friendStatsView) {
      friendStatsView.hidden = !selectedFriendUid;
    }

    if (!selectedFriendUid) return;

    const friendObj = acceptedFriends.find((f) => f.uid === selectedFriendUid) || {
      uid: selectedFriendUid,
      displayName: 'Friend',
      email: '',
    };
    const squadMemberFallback =
      allMembers.find((m) => normalizeUserId(m.uid || '') === selectedFriendUid) || {};
    const stats =
      selectedFriendTelemetry && selectedFriendTelemetry.uid === selectedFriendUid
        ? selectedFriendTelemetry
        : buildFriendTelemetrySummary(squadMemberFallback, friendObj);

    const nameEl = document.getElementById('friend-view-name');
    if (nameEl) {
      nameEl.textContent = stats.displayName;
    }

    const removeBtn = document.getElementById('btn-remove-friend');
    if (removeBtn) {
      removeBtn.setAttribute(
        'data-friendship-id',
        friendObj.friendshipId || getFriendshipId(myUid, selectedFriendUid)
      );
      removeBtn.setAttribute('data-friend-name', stats.displayName || 'Friend');
    }

    const weeklyTimeEl = document.getElementById('friend-summary-weekly-time');
    if (weeklyTimeEl) {
      weeklyTimeEl.textContent = `${stats.weekTotalHours} / ${stats.weeklyGoalHours}h`;
    }
    const goalPctEl = document.getElementById('friend-summary-goal-pct');
    if (goalPctEl) {
      goalPctEl.textContent = `${stats.weeklyGoalPercent}%`;
    }
    const streakEl = document.getElementById('friend-summary-streak');
    if (streakEl) {
      streakEl.textContent = `${stats.currentStreak} days`;
    }
    const eloEl = document.getElementById('friend-summary-elo');
    if (eloEl) {
      eloEl.textContent = String(stats.elo || 1000);
    }

    const thead7Day = document.getElementById('friend-view-7day-thead');
    if (thead7Day) {
      thead7Day.innerHTML = stats.weekDays
        .map(
          (d) =>
            `<th>${escapeHtml(d.shortDay)}<span class="day-sub">${escapeHtml(d.formattedDate)}</span></th>`
        )
        .join('');
    }
    const tbody7Day = document.getElementById('friend-view-7day-tbody');
    if (tbody7Day) {
      tbody7Day.innerHTML = stats.weekDays.map((d) => renderWeekDayHoursCell(d)).join('');
    }

    const subjTbody = document.getElementById('friend-view-subjects-tbody');
    if (subjTbody) {
      subjTbody.innerHTML =
        stats.subjects.length === 0
          ? `<tr><td colspan="2" class="empty-cell">No subjects logged this week yet.</td></tr>`
          : stats.subjects
              .map(
                (s) => `
              <tr>
                <td>${escapeHtml(s.subject)}</td>
                <td><strong>${escapeHtml(s.hours)}</strong></td>
              </tr>`
              )
              .join('');
    }

    const profileTbody = document.getElementById('friend-view-profile-tbody');
    if (profileTbody) {
      profileTbody.innerHTML = `
        <tr>
          <th>Name</th>
          <td><strong>${escapeHtml(stats.displayName)}</strong></td>
        </tr>
        <tr>
          <th>Email</th>
          <td>${escapeHtml(stats.email || '-')}</td>
        </tr>
        <tr>
          <th>Institution</th>
          <td>${escapeHtml(stats.institution || 'Not specified')}</td>
        </tr>
        <tr>
          <th>Degree Program</th>
          <td>${escapeHtml(
            [stats.degreeName, stats.degreeType].filter(Boolean).join(' — ') || 'Not specified'
          )}</td>
        </tr>
        <tr>
          <th>Academic Year &amp; Status</th>
          <td>${escapeHtml([stats.academicYear, stats.status].filter(Boolean).join(' · ') || 'Enrolled')}</td>
        </tr>
      `;
    }

    const coursesTbody = document.getElementById('friend-view-courses-tbody');
    if (coursesTbody) {
      const activeCourses = (Array.isArray(stats.courses) ? stats.courses : []).filter(
        (c) => String(c?.status || '').toLowerCase() === 'active'
      );
      coursesTbody.innerHTML =
        activeCourses.length === 0
          ? `<tr><td colspan="2" class="empty-cell">No active courses shared on profile yet.</td></tr>`
          : activeCourses
              .map(
                (c) => `
              <tr>
                <td><strong>${escapeHtml(c.title)}</strong></td>
                <td>${escapeHtml(c.status || 'Active')}</td>
              </tr>`
              )
              .join('');
    }
  }

  function populateSettingsAccountPage() {
    const setField = (id, val) => {
      const el = document.getElementById(id);
      if (el && document.activeElement !== el) el.value = val ?? '';
    };

    const activeSystem = getActiveGradingSystem();
    const studentIdLabel = document.getElementById('set-student-id-label');
    if (studentIdLabel) studentIdLabel.textContent = activeSystem.studentIdLabel;
    const studentIdInput = document.getElementById('set-student-id');
    if (studentIdInput && activeSystem.placeholders?.studentId) {
      studentIdInput.placeholder = activeSystem.placeholders.studentId;
    }
    const instInput = document.getElementById('set-institution');
    if (instInput && activeSystem.placeholders?.institution) {
      instInput.placeholder = activeSystem.placeholders.institution;
    }

    setField('set-name', profile.name || '');
    setField('set-email', sessionEmail || profile.email || '');
    const emailEl = document.getElementById('set-email');
    if (emailEl) {
      emailEl.readOnly = Boolean(isAuthenticated && sessionEmail);
    }
    setField('set-student-id', profile.studentId || '');
    setField('set-institution', profile.institution || '');

    const accountTbody = document.getElementById('settings-account-tbody');
    if (accountTbody) {
      accountTbody.innerHTML = `
        <tr>
          <th>Sync Account</th>
          <td>${escapeHtml(sessionEmail || profile.email || 'Local Only')}</td>
        </tr>
        <tr>
          <th>Courses Stored</th>
          <td>${courses.length}</td>
        </tr>
        <tr>
          <th>Session Logs Stored</th>
          <td>${studyLogs.length}</td>
        </tr>
        <tr>
          <th>Exams &amp; Assignments</th>
          <td>${assignments.length}</td>
        </tr>
      `;
    }
  }

  function setSettingsNotice(id, text = '', tone = '') {
    const el = document.getElementById(id);
    if (!el) return;
    const clean = String(text || '').trim();
    if (!clean) {
      el.hidden = true;
      el.textContent = '';
      el.className = 'notice-box';
      el.setAttribute('role', 'status');
      return;
    }
    el.hidden = false;
    el.textContent = clean;
    el.className =
      tone === 'error'
        ? 'notice-box notice-error'
        : tone === 'success'
          ? 'notice-box notice-success'
          : 'notice-box';
    el.setAttribute('role', tone === 'error' ? 'alert' : 'status');
  }

  function populateSettingsPersonalizationPage() {
    syncPersonalizationControls();
    const activeSystem = getActiveGradingSystem();
    const creditsCell = document.getElementById('preview-credits-cell');
    if (creditsCell) {
      creditsCell.textContent = `9 ${activeSystem.creditLabel}`;
    }
    const gradeCell = document.getElementById('preview-grade-cell');
    if (gradeCell) {
      const isDesc = activeSystem.direction === 'desc';
      const sampleRaw = isDesc
        ? activeSystem.minGrade + (activeSystem.passingGrade - activeSystem.minGrade) * 0.25
        : activeSystem.passingGrade + (activeSystem.maxGrade - activeSystem.passingGrade) * 0.85;
      const sampleVal =
        activeSystem.maxGrade <= 10 ? Math.round(sampleRaw * 10) / 10 : Math.round(sampleRaw);
      gradeCell.textContent = formatGradeValue(sampleVal, activeSystem);
    }
  }

  function populateSettingsGeneralPage() {
    const setField = (id, val) => {
      const el = document.getElementById(id);
      if (el && document.activeElement !== el) el.value = val ?? '';
    };

    const countrySelect = document.getElementById('set-country');
    const activeCountry = profile.country || DEFAULT_COUNTRY_CODE;
    populateCountrySelectOptions(countrySelect, activeCountry);
    writeCustomGradingToPrefix('set', profile.customGrading || DEFAULT_CUSTOM_GRADING);
    lastSettingsCountry = countrySelect?.value || activeCountry;
    syncSettingsCountryUI();

    const activeSystem = getActiveGradingSystem();
    setField('set-degree-name', profile.degreeName || '');
    setField(
      'set-degree-type',
      profile.degreeType || activeSystem.degreeTypes[0]?.value || 'Laurea Triennale'
    );
    setField('set-academic-year', profile.academicYear || 'Year 1');
    setField('set-target-cfu', profile.totalTargetCFU || activeSystem.defaultTargetCredits);
    setField('set-weekly-goal', profile.weeklyGoalHours || 20);
  }

  // --- Squads Real-time Helpers ---
  async function syncUserSquadTelemetry(targetSquadId = null) {
    if (!db) return;
    const email = sessionEmail || profile.email;
    const uid = getActiveAuthUid();
    if (!uid && !email && !auth?.currentUser) return;

    const weekMinutes = getWeekDaysSummary(studyLogs).weekTotalMinutes;
    const streak = calculateCurrentStreak(studyLogs, profile);
    const tasksThisWeek = countCompletedTasksThisWeek(assignments);
    const elo = calculateElo(weekMinutes, tasksThisWeek, streak);
    const dailyMinutes = getWeeklyDailyMinutesMap(studyLogs);
    const subjectMinutes = getWeeklySubjectMinutesMap(studyLogs);
    const now = new Date().toISOString();

    profile = {
      ...profile,
      minutesStudiedThisWeek: weekMinutes,
      currentStreak: streak,
      tasksCompletedThisWeek: tasksThisWeek,
      lastActiveDate: streak > 0 ? (profile.lastActiveDate || getLocalDateString()) : profile.lastActiveDate,
    };

    const memberPayload = {
      uid,
      displayName: sanitizeTextInput(profile.name || 'Student', 100),
      color: '#3B77BC',
      elo,
      minutesThisWeek: Math.min(10080, Math.max(0, weekMinutes)),
      tasksThisWeek: Math.min(10000, Math.max(0, tasksThisWeek)),
      currentStreak: Math.min(10000, Math.max(0, streak)),
      dailyMinutes,
      subjectMinutes,
      status: myLiveSession ? 'live' : 'online',
      ...(myLiveSession
        ? { liveSubject: myLiveSession.subject, liveStartedAt: myLiveSession.startedAt }
        : {}),
      updatedAt: now,
    };

    const targetSquadIds = targetSquadId
      ? [targetSquadId]
      : Array.from(
          new Set([
            ...squads.map((s) => s.id),
            ...(Array.isArray(profile.squadIds) ? profile.squadIds : []),
            ...(activeSquadId ? [activeSquadId] : []),
          ])
        ).filter(Boolean);

    if (targetSquadIds.length === 0) return;

    for (const sqId of targetSquadIds) {
      try {
        await saveSquadMemberToCloud(sqId, memberPayload);
      } catch (err) {
        console.warn(`Failed to sync squad member telemetry for squad ${sqId}:`, err);
      }
    }
  }

  async function loadUserSquads() {
    const email = sessionEmail || profile.email;
    const uid = getActiveAuthUid();
    void subscribeToUserFriendships(uid);
    try {
      const result = await fetchUserSquads(uid, email);
      const loaded = Array.isArray(result)
        ? result
        : Array.isArray(result?.squads)
        ? result.squads
        : [];
      squads = loaded;
      if (loaded.length > 0) {
        if (!activeSquadId || !squads.some((s) => s.id === activeSquadId)) {
          activeSquadId = result?.activeSquadId || squads[0].id;
        }
        subscribeToSquadMembers(activeSquadId);
        void syncUserSquadTelemetry(activeSquadId);
      } else {
        activeSquadId = null;
        cleanupActiveSquadListeners();
        squadMembers = [];
        squadPresence = [];
        squadActivities = [];
      }
      populateCurrentPageData();
    } catch (err) {
      console.warn('Squad fetch notice:', err);
    }
  }

  async function subscribeToUserFriendships(myUid) {
    const normUid = normalizeUserId(myUid || getActiveAuthUid());
    activeFriendshipsUid = normUid;
    if (friendshipsUnsub) {
      friendshipsUnsub();
      friendshipsUnsub = null;
    }

    try {
      const initial = await fetchUserFriendships(normUid, profile.name);
      if (Array.isArray(initial)) {
        friendships = initial;
        populateCurrentPageData();
      }
    } catch {}

    if (!db || !normUid) return;

    try {
      const friendshipsQ = query(
        collection(db, 'friendships'),
        where('users', 'array-contains', normUid)
      );
      friendshipsUnsub = onSnapshot(
        friendshipsQ,
        (snap) => {
          const prevIncomingIds = new Set(
            partitionFriendships(friendships, normUid, profile.name).incomingRequests.map(
              (r) => r.friendshipId
            )
          );
          const nextList = [];
          snap.docs.forEach((d) => {
            const record = { id: d.id, ...d.data() };
            if (!record.id || record.status === 'removed' || record.status === 'declined') {
              return;
            }
            if (doesFriendshipMatchUser(record, normUid, profile.name)) {
              nextList.push(record);
            }
          });
          friendships = nextList;
          const nextIncoming = partitionFriendships(
            friendships,
            normUid,
            profile.name
          ).incomingRequests;
          const newlyArrived = nextIncoming.find((r) => !prevIncomingIds.has(r.friendshipId));
          if (newlyArrived) {
            setStatus(`New friend request from ${newlyArrived.displayName}!`);
          }
          populateCurrentPageData();
        },
        (err) => {
          console.warn('Friendships listener notice:', err);
        }
      );
    } catch (err) {
      console.warn('Friendships subscription notice:', err);
    }
  }

  async function selectFriendForStatsView(friendUid) {
    const normUid = friendUid ? normalizeUserId(friendUid) : null;
    if (!normUid || selectedFriendUid === normUid) {
      selectedFriendUid = null;
      selectedFriendTelemetry = null;
      if (selectedFriendDocUnsub) {
        selectedFriendDocUnsub();
        selectedFriendDocUnsub = null;
      }
      populateSquadsPage();
      return;
    }

    selectedFriendUid = normUid;
    if (selectedFriendDocUnsub) {
      selectedFriendDocUnsub();
      selectedFriendDocUnsub = null;
    }

    const myUid = getActiveAuthUid();
    const { acceptedFriends } = partitionFriendships(friendships, myUid, profile.name);
    const friendMeta = acceptedFriends.find((f) => f.uid === normUid) || {
      uid: normUid,
      email: normUid.includes('@') ? normUid : '',
    };
    const activeSquad = squads.find((s) => s.id === activeSquadId) || squads[0] || null;
    const { allMembers } = getProcessedSquadMembers(activeSquad);
    const squadMatch = allMembers.find((m) => normalizeUserId(m.uid || '') === normUid);

    selectedFriendTelemetry = buildFriendTelemetrySummary(squadMatch || {}, friendMeta);
    populateSquadsPage();

    try {
      const fetched = await fetchFriendProfileTelemetry(normUid, {
        ...squadMatch,
        ...friendMeta,
      });
      if (selectedFriendUid === normUid && fetched) {
        selectedFriendTelemetry = fetched;
        populateSquadsPage();
      }
    } catch {}

    if (db) {
      try {
        selectedFriendDocUnsub = onSnapshot(
          doc(db, 'friendProfiles', normUid),
          (snap) => {
            if (selectedFriendUid !== normUid) return;
            if (snap.exists()) {
              selectedFriendTelemetry = buildFriendTelemetrySummary(snap.data(), {
                ...squadMatch,
                ...friendMeta,
              });
              populateSquadsPage();
            }
          },
          () => {}
        );
      } catch {}
    }
  }

  async function handleSendFriendRequest(
    targetInput,
    targetDisplayName = '',
    { fromSearchInput = false } = {}
  ) {
    const myEmail = sessionEmail || profile.email || auth?.currentUser?.email || '';
    const myUid = getActiveAuthUid();
    const myName = sanitizeTextInput(profile.name || 'Student', 100);
    let cleanTarget = String(targetInput || '').trim();
    let resolvedDisplayName = targetDisplayName;

    if (!cleanTarget) {
      friendActionNotice = {
        type: 'error',
        text: 'Enter a friend email address in the search bar to send a request.',
      };
      populateSquadsPage();
      return;
    }

    // If user typed a squadmate's name or username prefix, resolve to their squad member UID
    if (!cleanTarget.includes('@')) {
      const qLower = cleanTarget.toLowerCase();
      const activeSquad = squads.find((s) => s.id === activeSquadId) || squads[0] || null;
      const { allMembers } = getProcessedSquadMembers(activeSquad);
      const matchedMember = allMembers.find((m) => {
        if (!m || normalizeUserId(m.uid || '') === myUid) return false;
        const mName = String(m.displayName || '').trim().toLowerCase();
        const mUid = String(m.uid || '').trim().toLowerCase();
        const mPrefix = mUid.includes('@') ? mUid.split('@')[0] : mUid;
        return mName === qLower || mPrefix === qLower || mUid === qLower;
      });
      if (matchedMember && matchedMember.uid) {
        cleanTarget = matchedMember.uid;
        resolvedDisplayName = resolvedDisplayName || matchedMember.displayName || '';
      } else if (fromSearchInput) {
        friendActionNotice = {
          type: 'error',
          text: 'Enter a valid friend email address or an exact squadmate name.',
        };
        populateSquadsPage();
        return;
      }
    }

    const res = await sendFriendRequest({
      fromUid: myUid,
      fromEmail: myEmail,
      fromName: myName,
      toEmailOrUid: cleanTarget,
      toName: resolvedDisplayName,
    });

    if (!res.ok) {
      friendActionNotice = { type: 'error', text: res.error || 'Could not send friend request.' };
      populateSquadsPage();
      return;
    }

    if (res.friendship) {
      friendships = [
        res.friendship,
        ...friendships.filter((f) => f.id !== res.friendship.id),
      ];
    }

    friendSearchQuery = '';
    const searchInputEl = document.getElementById('friend-search-input');
    if (searchInputEl) searchInputEl.value = '';

    if (res.status === 'already_friends') {
      friendActionNotice = { type: 'success', text: 'You are already friends!' };
    } else if (res.status === 'accepted') {
      friendActionNotice = { type: 'success', text: 'Friend request accepted!' };
    } else {
      friendActionNotice = {
        type: 'success',
        text: `Friend request sent to ${res.friendship?.recipientName || cleanTarget}!`,
      };
    }

    populateSquadsPage();
    setStatus(friendActionNotice.text);
  }

  function subscribeToSquadMembers(squadId) {
    cleanupActiveSquadListeners();
    if (!squadId || !db) {
      squadMembers = [];
      squadPresence = [];
      squadActivities = [];
      populateCurrentPageData();
      return;
    }

    try {
      const squadRef = doc(db, 'squads', squadId);
      squadDocUnsub = onSnapshot(
        squadRef,
        (snap) => {
          if (snap.exists()) {
            const updatedSq = snap.data();
            squads = squads.map((s) => (s.id === squadId ? { ...s, ...updatedSq } : s));
            populateCurrentPageData();
          }
        },
        (err) => {
          console.warn('Squad doc listener notice:', err);
        }
      );

      const membersRef = collection(db, 'squads', squadId, 'members');
      squadMembersUnsub = onSnapshot(
        membersRef,
        (snap) => {
          squadMembers = snap.docs.map((d) => d.data());
          populateCurrentPageData();
        },
        (err) => {
          console.warn('Squad members listener notice:', err);
        }
      );

      const presenceRef = collection(db, 'squads', squadId, 'presence');
      squadPresenceUnsub = onSnapshot(
        presenceRef,
        (snap) => {
          squadPresence = snap.docs.map((d) => d.data());
          populateCurrentPageData();
        },
        (err) => {
          console.warn('Squad presence listener notice:', err);
        }
      );

      const activitiesRef = collection(db, 'squads', squadId, 'activities');
      squadActivitiesUnsub = onSnapshot(
        activitiesRef,
        (snap) => {
          const items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
          items.sort((a, b) => {
            const ta = Date.parse(String(a.createdAt || '')) || 0;
            const tb = Date.parse(String(b.createdAt || '')) || 0;
            return tb - ta;
          });
          squadActivities = items;
          const activeSq = squads.find((s) => s.id === squadId);
          if (
            activeSq &&
            isCurrentUserRemovedFromSquad(
              activeSq,
              squadMembers,
              squadActivities,
              getMySquadIdentity()
            )
          ) {
            void performLeaveSquad(squadId);
            return;
          }
          populateCurrentPageData();
        },
        (err) => {
          console.warn('Squad activities listener notice:', err);
        }
      );

      liveTimerInterval = window.setInterval(() => {
        if (squadPresence.length > 0 || myLiveSession) {
          populateSquadsPage();
        }
      }, 30000);
    } catch (err) {
      console.warn('Squad subscription notice:', err);
    }
  }

  // --- Squad Modal & Action Helpers (#36, #42, #43, Live Library) ---
  function openSquadCreateJoinModal() {
    populateSquadsPage();
    const dialog = document.getElementById('modal-squad-create-join');
    if (dialog && !dialog.open) {
      dialog.showModal();
    }
  }

  function openSquadAdminModal() {
    const activeSquad = squads.find((s) => s.id === activeSquadId) || squads[0] || null;
    if (!activeSquad || !isCurrentUserSquadCreator(activeSquad)) {
      alert('Only the creator of this squad can access the Admin Panel.');
      return;
    }
    const nameInput = document.getElementById('admin-squad-name');
    const goalInput = document.getElementById('admin-squad-goal');
    const descInput = document.getElementById('admin-squad-description');
    if (nameInput) nameInput.value = activeSquad.name || '';
    if (goalInput) goalInput.value = Number(activeSquad.weeklyGoalHours) || 60;
    if (descInput) descInput.value = activeSquad.description || '';
    populateSquadsPage();
    const dialog = document.getElementById('modal-squad-admin');
    if (dialog && !dialog.open) {
      dialog.showModal();
    }
  }

  function openFriendCalendarModal(memberUid) {
    const activeSquad = squads.find((s) => s.id === activeSquadId) || squads[0] || null;
    const { allMembers } = getProcessedSquadMembers(activeSquad);
    const friend = allMembers.find((m) => m.uid === memberUid);
    if (!friend) return;

    const summary = getMemberWeekDaysSummary(friend);
    const titleEl = document.getElementById('friend-calendar-title');
    if (titleEl) {
      titleEl.textContent = `${friend.displayName || 'Student'} — Weekly Study Calendar (${summary.totalHours})`;
    }
    const subEl = document.getElementById('friend-calendar-subtitle');
    if (subEl) {
      subEl.textContent = `Current week study days & hours (Streak: ${friend.currentStreak || 0} days).`;
    }

    const theadEl = document.getElementById('friend-calendar-7day-thead');
    if (theadEl) {
      theadEl.innerHTML = summary.weekDays
        .map(
          (d) =>
            `<th>${escapeHtml(d.shortDay)}<span class="day-sub">${escapeHtml(d.formattedDate)}</span></th>`
        )
        .join('');
    }

    const tbodyEl = document.getElementById('friend-calendar-7day-tbody');
    if (tbodyEl) {
      tbodyEl.innerHTML = summary.weekDays.map((d) => renderWeekDayHoursCell(d)).join('');
    }

    const subjTbody = document.getElementById('friend-calendar-subjects-tbody');
    if (subjTbody) {
      subjTbody.innerHTML =
        summary.subjects.length === 0
          ? `<tr><td colspan="2" class="empty-cell">No subjects logged this week yet.</td></tr>`
          : summary.subjects
              .map(
                (s) => `
              <tr>
                <td>${escapeHtml(s.subject)}</td>
                <td><strong>${escapeHtml(s.hours)}</strong></td>
              </tr>`
              )
              .join('');
    }

    const dialog = document.getElementById('modal-friend-calendar');
    if (dialog && !dialog.open) {
      dialog.showModal();
    }
  }

  function openGoLiveModal(prefillSubject = '') {
    const activeSquad = squads.find((s) => s.id === activeSquadId) || squads[0] || null;
    if (!activeSquad) {
      openSquadCreateJoinModal();
      return;
    }
    const subjInput = document.getElementById('live-study-subject');
    if (subjInput) {
      subjInput.value = prefillSubject || courses[0]?.title || 'Analisi 1';
    }
    const dialog = document.getElementById('modal-go-live');
    if (dialog && !dialog.open) {
      dialog.showModal();
    }
  }

  async function startLiveStudySession(subjectStr) {
    const activeSquad = squads.find((s) => s.id === activeSquadId) || squads[0] || null;
    if (!activeSquad) return;
    const cleanSubject = sanitizeTextInput(subjectStr || courses[0]?.title || 'General Study', 120) || 'General Study';
    const myUid = getActiveAuthUid();
    const myName = sanitizeTextInput(profile.name || 'Student', 100);
    const startedAt = new Date().toISOString();

    myLiveSession = {
      squadId: activeSquad.id,
      subject: cleanSubject,
      startedAt,
    };

    const presenceDoc = await setMemberLiveStatus(activeSquad.id, {
      uid: myUid,
      displayName: myName,
      subject: cleanSubject,
      startedAt,
    });
    if (presenceDoc) {
      squadPresence = [
        presenceDoc,
        ...squadPresence.filter((p) => p.uid !== myUid),
      ];
    }
    populateSquadsPage();
    setStatus(`Live in Library: ${cleanSubject}`);
  }

  async function stopLiveStudySession() {
    const activeSquad = squads.find((s) => s.id === activeSquadId) || squads[0] || null;
    const myUid = getActiveAuthUid();
    const existingLive =
      myLiveSession || squadPresence.find((p) => p.uid === myUid && p.status === 'live');

    myLiveSession = null;
    squadPresence = squadPresence.filter((p) => p.uid !== myUid);

    if (activeSquad) {
      await clearMemberLiveStatus(activeSquad.id, myUid);
    }

    if (existingLive && existingLive.startedAt) {
      const elapsed = formatLiveElapsed(existingLive.startedAt);
      if (elapsed.elapsedMinutes >= 5) {
        const matchedCourse = courses.find(
          (c) => c.title.toLowerCase() === String(existingLive.subject || '').toLowerCase()
        );
        const newLog = sanitizeStudyLogItem({
          id: `log-${Date.now()}`,
          courseId: matchedCourse?.id,
          courseName: matchedCourse ? matchedCourse.title : existingLive.subject || 'General Study',
          durationMinutes: Math.min(720, elapsed.elapsedMinutes),
          date: getLocalDateString(),
          notes: 'Live Library session',
          rating: 5,
          tag: 'Deep Work',
          timestamp: Date.now(),
        });
        if (newLog) {
          studyLogs = [newLog, ...studyLogs];
          void pushWorkstationToCloud();
          void syncUserSquadTelemetry();
        }
      }
    }

    populateSquadsPage();
    setStatus('Ended Live Library session');
  }

  function openSquadNoteModal() {
    const activeSquad = squads.find((s) => s.id === activeSquadId) || squads[0] || null;
    if (!activeSquad) {
      openSquadCreateJoinModal();
      return;
    }
    const textInput = document.getElementById('squad-note-text');
    const courseInput = document.getElementById('squad-note-course');
    const urlInput = document.getElementById('squad-note-url');
    if (textInput) textInput.value = '';
    if (courseInput) courseInput.value = courses[0]?.title || '';
    if (urlInput) urlInput.value = '';
    const dialog = document.getElementById('modal-squad-note');
    if (dialog && !dialog.open) {
      dialog.showModal();
    }
  }

  function openGroupSessionModal() {
    const activeSquad = squads.find((s) => s.id === activeSquadId) || squads[0] || null;
    if (!activeSquad) {
      openSquadCreateJoinModal();
      return;
    }
    const locInput = document.getElementById('group-session-location');
    const dtInput = document.getElementById('group-session-datetime');
    if (locInput) locInput.value = activeSquad.nextSession?.title || '';
    if (dtInput) dtInput.value = activeSquad.nextSession?.when || '';
    const dialog = document.getElementById('modal-group-session');
    if (dialog && !dialog.open) {
      dialog.showModal();
    }
  }

  async function copyActiveSquadInviteCode() {
    const activeSquad = squads.find((s) => s.id === activeSquadId) || squads[0] || null;
    if (!activeSquad?.code) return;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(activeSquad.code);
      }
      setStatus(`Copied Invite Code: ${activeSquad.code}`);
    } catch {
      setStatus(`Invite Code: ${activeSquad.code}`);
    }
  }

  async function performLeaveSquad(leaveSquadId) {
    if (!leaveSquadId) return;
    const email = sessionEmail || profile.email;
    const uid = getActiveAuthUid();
    squads = squads.filter((s) => s.id !== leaveSquadId);
    const nextActive = squads[0]?.id || null;
    activeSquadId = nextActive;
    myLiveSession = null;
    profile = {
      ...profile,
      activeSquadId: nextActive,
      squadIds: (profile.squadIds || []).filter((id) => id !== leaveSquadId),
    };
    saveToLocalStorage();
    await leaveSquadCleanly(email, uid, leaveSquadId, nextActive);
    await pushWorkstationToCloud();
    subscribeToSquadMembers(nextActive);
    populateSquadsPage();
    setStatus('Left squad');
  }

  // --- Modal Helpers ---
  function openCourseModal(courseToEdit = null, prefillTitle = '') {
    const dialog = document.getElementById('modal-course');
    if (!dialog) return;

    const system = getActiveGradingSystem();
    applyGradingSystemToSharedModals(system);

    const titleHeading = document.getElementById('modal-course-title');
    const deleteBtn = document.getElementById('btn-delete-course');

    document.getElementById('course-id').value = courseToEdit ? courseToEdit.id : '';
    document.getElementById('course-title').value = courseToEdit
      ? courseToEdit.title
      : prefillTitle || '';
    document.getElementById('course-status').value = courseToEdit ? courseToEdit.status : 'active';
    document.getElementById('course-cfu').value = courseToEdit
      ? courseToEdit.cfu
      : system.defaultCourseCredits;
    document.getElementById('course-year').value = courseToEdit ? courseToEdit.year : 1;
    document.getElementById('course-semester').value = courseToEdit ? courseToEdit.semester : 1;
    document.getElementById('course-email').value = courseToEdit ? courseToEdit.email || '' : '';
    document.getElementById('course-office').value = courseToEdit
      ? courseToEdit.officeHours || ''
      : '';
    document.getElementById('course-notes').value = courseToEdit ? courseToEdit.notes || '' : '';

    if (titleHeading) {
      titleHeading.textContent = courseToEdit ? 'Edit Course' : 'Add Course';
    }
    if (deleteBtn) {
      deleteBtn.hidden = !courseToEdit;
    }

    if (!dialog.open) {
      dialog.showModal();
    }
  }

  function openCourseInfoModal(courseName) {
    const dialog = document.getElementById('modal-course-info');
    if (!dialog) return;

    const cleanName = sanitizeTextInput(courseName, 120);
    const course = findCourseForName(courses, cleanName);
    const titleEl = document.getElementById('course-info-title');
    const noticeEl = document.getElementById('course-info-missing-notice');
    const detailsEl = document.getElementById('course-info-details');
    const editBtn = document.getElementById('btn-course-info-edit');

    if (titleEl) {
      titleEl.textContent = course ? course.title : cleanName || 'Course Details';
    }

    if (course) {
      if (noticeEl) noticeEl.hidden = true;
      if (detailsEl) {
        detailsEl.hidden = false;
        const validProfEmail =
          course.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(course.email).trim())
            ? String(course.email).trim()
            : '';
        detailsEl.innerHTML = `
          <div class="course-info-item">
            <span class="course-info-label">Status</span>
            <span class="course-info-value">${renderCourseStatusHtml(course.status)}</span>
          </div>
          <div class="course-info-item">
            <span class="course-info-label">${escapeHtml(getActiveGradingSystem().creditLabel)}</span>
            <span class="course-info-value">${escapeHtml(course.cfu)} ${escapeHtml(getActiveGradingSystem().creditLabel)}</span>
          </div>
          <div class="course-info-item">
            <span class="course-info-label">Year / Semester</span>
            <span class="course-info-value">Year ${escapeHtml(course.year)} / Semester ${escapeHtml(course.semester)}</span>
          </div>
          <div class="course-info-item">
            <span class="course-info-label">Office Hours</span>
            <span class="course-info-value">${escapeHtml(course.officeHours || '-')}</span>
          </div>
          <div class="course-info-item course-info-span-2">
            <span class="course-info-label">Professor Email</span>
            <span class="course-info-value">${
              validProfEmail
                ? `<a href="mailto:${escapeHtml(validProfEmail)}">${escapeHtml(validProfEmail)}</a>`
                : '-'
            }</span>
          </div>
          <div class="course-info-item course-info-span-2">
            <span class="course-info-label">Notes / Syllabus</span>
            <span class="course-info-value course-info-notes">${escapeHtml(course.notes || '-')}</span>
          </div>
        `;
      }
      if (editBtn) {
        editBtn.textContent = 'Edit Course';
        editBtn.setAttribute('data-course-info-id', course.id);
        editBtn.setAttribute('data-course-info-name', course.title);
      }
    } else {
      if (noticeEl) noticeEl.hidden = false;
      if (detailsEl) {
        detailsEl.hidden = true;
        detailsEl.innerHTML = '';
      }
      if (editBtn) {
        editBtn.textContent = 'Create Course';
        editBtn.setAttribute('data-course-info-id', '');
        editBtn.setAttribute('data-course-info-name', cleanName);
      }
    }

    if (!dialog.open) {
      dialog.showModal();
    }
  }

  let activeLogTimeMode = 'minutes';

  function updateLogDurationPreview(mins) {
    const canonicalInput = document.getElementById('log-minutes');
    if (canonicalInput) canonicalInput.value = mins;
    const preview = document.getElementById('log-duration-preview');
    if (preview) {
      if (mins >= 5) {
        preview.textContent = `Calculated: ${formatStudyDuration(mins)} (${mins} min)`;
        preview.classList.remove('log-duration-preview-error');
        preview.classList.toggle('log-duration-preview-positive', mins > 1);
      } else {
        preview.textContent = 'Please enter a valid duration (minimum 5 min)';
        preview.classList.remove('log-duration-preview-positive');
        preview.classList.add('log-duration-preview-error');
      }
    }
  }

  function syncLogModeInputsFromMinutes(mins, targetMode) {
    if (targetMode === 'minutes') {
      const input = document.getElementById('log-minutes-input');
      if (input && mins > 0) input.value = mins;
    } else if (targetMode === 'hours-minutes') {
      const hoursInput = document.getElementById('log-hours');
      const subminutesInput = document.getElementById('log-subminutes');
      if (hoursInput) hoursInput.value = Math.floor(mins / 60);
      if (subminutesInput) subminutesInput.value = mins % 60;
    } else if (targetMode === 'range') {
      const startInput = document.getElementById('log-start-time');
      const endInput = document.getElementById('log-end-time');
      const currentStart = startInput?.value || '14:00';
      if (startInput) startInput.value = currentStart;
      if (endInput) {
        endInput.value = addMinutesToTimeString(currentStart, mins > 0 ? mins : 90);
      }
    }
    updateLogDurationPreview(mins);
  }

  function setLogTimeMode(mode) {
    activeLogTimeMode = mode;
    const modal = document.getElementById('modal-log');
    if (!modal) return;

    modal.querySelectorAll('.log-time-tab').forEach((tab) => {
      const isActive = tab.getAttribute('data-time-mode') === mode;
      tab.classList.toggle('active', isActive);
      tab.setAttribute('aria-selected', String(isActive));
      tab.setAttribute('tabindex', isActive ? '0' : '-1');
    });

    const panelMinutes = document.getElementById('log-mode-minutes');
    const panelHoursMin = document.getElementById('log-mode-hours-minutes');
    const panelRange = document.getElementById('log-mode-range');

    if (panelMinutes) panelMinutes.classList.toggle('hidden', mode !== 'minutes');
    if (panelHoursMin) panelHoursMin.classList.toggle('hidden', mode !== 'hours-minutes');
    if (panelRange) panelRange.classList.toggle('hidden', mode !== 'range');

    const parsed = parseInt(document.getElementById('log-minutes')?.value, 10);
    const canonicalVal = Number.isFinite(parsed) ? parsed : 90;
    syncLogModeInputsFromMinutes(canonicalVal, mode);
  }

  function openLogModal() {
    const dialog = document.getElementById('modal-log');
    if (!dialog) return;
    document.getElementById('log-subject').value = courses[0]?.title || '';
    document.getElementById('log-date').value = getLocalDateString();
    document.getElementById('log-tag').value = 'Deep Work';
    document.getElementById('log-notes').value = '';

    const defaultMinutes = 90;
    setLogTimeMode('minutes');
    const minInput = document.getElementById('log-minutes-input');
    if (minInput) minInput.value = defaultMinutes;
    const hoursInput = document.getElementById('log-hours');
    if (hoursInput) hoursInput.value = 1;
    const subminInput = document.getElementById('log-subminutes');
    if (subminInput) subminInput.value = 30;
    const startTimeInput = document.getElementById('log-start-time');
    if (startTimeInput) startTimeInput.value = '14:00';
    const endTimeInput = document.getElementById('log-end-time');
    if (endTimeInput) endTimeInput.value = '15:30';
    updateLogDurationPreview(defaultMinutes);

    if (!dialog.open) {
      dialog.showModal();
    }
  }

  function openResourceModal() {
    const dialog = document.getElementById('modal-resource');
    if (!dialog) return;
    document.getElementById('resource-title').value = '';
    document.getElementById('resource-url').value = '';
    document.getElementById('resource-category').value = 'Portal';
    if (!dialog.open) {
      dialog.showModal();
    }
  }

  function openGoalModal(goalToEdit = null) {
    const dialog = document.getElementById('modal-goal');
    if (!dialog) return;

    const heading = document.getElementById('modal-goal-title');
    const deleteBtn = document.getElementById('btn-delete-goal');
    const idInput = document.getElementById('goal-id');
    const titleInput = document.getElementById('goal-title');
    const typeInput = document.getElementById('goal-type');
    const completedInput = document.getElementById('goal-completed');

    const isCourseGoal = Boolean(goalToEdit && goalToEdit.tag && goalToEdit.tag !== 'Skill');

    if (idInput) idInput.value = goalToEdit ? goalToEdit.id : '';
    if (titleInput) titleInput.value = goalToEdit ? goalToEdit.title : '';
    if (typeInput) typeInput.value = isCourseGoal ? 'course' : 'skill';
    populateGoalCourseSelect(isCourseGoal ? goalToEdit.tag : courses[0]?.title || '');
    syncGoalModalFields();
    if (completedInput) {
      completedInput.checked = goalToEdit ? Boolean(goalToEdit.completed) : false;
    }
    if (heading) {
      heading.textContent = goalToEdit ? 'Edit Goal' : 'Add Goal';
    }
    if (deleteBtn) {
      deleteBtn.hidden = !goalToEdit;
    }

    if (!dialog.open) {
      dialog.showModal();
    }
  }

  function validateAssignmentGradeField(inputEl, shouldValidate = true, system = getActiveGradingSystem()) {
    if (!inputEl) return true;
    if (!shouldValidate) {
      inputEl.setCustomValidity('');
      return true;
    }
    const valid = isValidGradeInput(inputEl.value, system);
    inputEl.setCustomValidity(valid ? '' : getGradeValidationError(system));
    return valid;
  }

  function syncAssignmentModalFields() {
    const system = getActiveGradingSystem();
    const typeEl = document.getElementById('assignment-type');
    const singlePanel = document.getElementById('assignment-single-grade-panel');
    const midtermPanel = document.getElementById('assignment-midterm-grades-panel');
    const previewEl = document.getElementById('assignment-esonero-average-preview');
    const gradeEl = document.getElementById('assignment-grade');
    const es1El = document.getElementById('assignment-esonero1');
    const es2El = document.getElementById('assignment-esonero2');
    if (!typeEl || !singlePanel || !midtermPanel) return;

    const isMidterm = typeEl.value === 'Midterm';
    singlePanel.hidden = isMidterm;
    midtermPanel.hidden = !isMidterm;

    validateAssignmentGradeField(gradeEl, !isMidterm, system);
    validateAssignmentGradeField(es1El, isMidterm, system);
    validateAssignmentGradeField(es2El, isMidterm, system);

    if (isMidterm && previewEl && es1El && es2El) {
      const p1 = parseGradeInput(es1El.value, system);
      const p2 = parseGradeInput(es2El.value, system);
      const g1 = p1.valid && !p1.isEmpty ? p1.value : null;
      const g2 = p2.valid && !p2.isEmpty ? p2.value : null;

      previewEl.classList.remove('exam-grade-pass', 'exam-grade-fail');
      if (g1 !== null && g2 !== null) {
        const avg = Math.round(((g1 + g2) / 2) * 100) / 100;
        previewEl.textContent = `Average Grade: ${formatGradeValue(avg, system)}`;
        previewEl.classList.add(isGradePassing(avg, system) ? 'exam-grade-pass' : 'exam-grade-fail');
      } else {
        previewEl.textContent = 'Average Grade: -';
      }
    }
  }

  function openAssignmentModal(itemToEdit = null) {
    const dialog = document.getElementById('modal-assignment');
    if (!dialog) return;

    const system = getActiveGradingSystem();
    applyGradingSystemToSharedModals(system);

    const heading = document.getElementById('modal-assignment-title');
    const deleteBtn = document.getElementById('btn-delete-assignment');

    document.getElementById('assignment-id').value = itemToEdit ? itemToEdit.id : '';
    document.getElementById('assignment-course').value = itemToEdit
      ? itemToEdit.courseName
      : courses[0]?.title || '';
    document.getElementById('assignment-type').value = itemToEdit
      ? normalizeAssignmentType(itemToEdit.type)
      : 'Exam';
    document.getElementById('assignment-due').value = itemToEdit
      ? itemToEdit.dueDate
      : getLocalDateString();

    const completedCheckbox = document.getElementById('assignment-completed');
    if (completedCheckbox) {
      completedCheckbox.checked = itemToEdit ? itemToEdit.status === 'completed' : false;
    }

    document.getElementById('assignment-grade').value =
      itemToEdit && typeof itemToEdit.grade === 'number'
        ? formatGradeValue(itemToEdit.grade, system, { forInput: true })
        : '';

    const es1 = itemToEdit?.examParts?.[0]?.grade;
    const es2 = itemToEdit?.examParts?.[1]?.grade;
    document.getElementById('assignment-esonero1').value =
      typeof es1 === 'number' ? formatGradeValue(es1, system, { forInput: true }) : '';
    document.getElementById('assignment-esonero2').value =
      typeof es2 === 'number' ? formatGradeValue(es2, system, { forInput: true }) : '';

    syncAssignmentModalFields();

    if (heading) {
      heading.textContent = itemToEdit ? 'Edit Exam / Assignment' : 'Add Exam / Assignment';
    }
    if (deleteBtn) {
      deleteBtn.hidden = !itemToEdit;
    }

    if (!dialog.open) {
      dialog.showModal();
    }
  }

  // --- Export Helpers ---
  function exportLogsCsv() {
    const headers = ['Date', 'Subject', 'DurationMinutes', 'Tag', 'Notes'];
    const rows = studyLogs.map((l) => [
      sanitizeCsvCell(l.date || ''),
      sanitizeCsvCell(l.courseName || ''),
      Number(l.durationMinutes) || 0,
      sanitizeCsvCell(l.tag || ''),
      sanitizeCsvCell(l.notes || ''),
    ]);
    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `unisphere-session-logs-${getLocalDateString()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function exportWorkspaceJson() {
    const payload = {
      profile: sanitizeUserProfile(profile, INITIAL_PROFILE, sessionEmail || profile.email),
      courses,
      studyLogs,
      assignments,
      quickNotes,
      checklist: normalizeGoalsList(checklist),
      resourceLinks: sanitizeResourceLinksList(resourceLinks),
      exportedAt: new Date().toISOString(),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `unisphere-backup-${getLocalDateString()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // --- Auth Events & Cloud Restoration ---
  function completeCloudLogin(
    userData,
    emailStr,
    uidStr = '',
    { skipInitialPull = Boolean(userData) } = {}
  ) {
    const normalizedEmail = emailStr.toLowerCase().trim();
    const resolvedUid = normalizeUserId(uidStr || auth?.currentUser?.uid || userData?.uid || '');
    if (resolvedUid) {
      sessionUid = resolvedUid;
    }
    sessionEmail = normalizedEmail;
    isAuthenticated = true;
    showLoginResendVerification = false;
    try {
      localStorage.setItem(`${STORAGE_KEY}_session_email`, normalizedEmail);
    } catch {}

    if (userData) {
      hasInitialServerSnapshot = true;
      isInitialCloudLoading = false;
      applyRemoteWorkspaceData(userData, normalizedEmail, { isInitialHydration: true });
    } else {
      isInitialCloudLoading = false;
      profile = sanitizeUserProfile(profile, INITIAL_PROFILE, normalizedEmail);
      saveToLocalStorage();
    }

    authNotice = null;
    setupRealtimeFirestoreSync(false, { skipInitialPull });
    void loadAndRenderPage('dashboard', true);
    setStatus(`Logged in as ${normalizedEmail}`);
  }

  const boundElements = new WeakSet();
  function bindOnce(el, eventName, handler) {
    if (!el || boundElements.has(el)) return false;
    boundElements.add(el);
    el.addEventListener(eventName, handler);
    return true;
  }
  let isEmailAuthPending = false;

  function getDocWithTimeout(docRef, timeoutMs = 6000) {
    return withTimeout(
      getDoc(docRef),
      timeoutMs,
      'Cloud connection timed out. Please check your internet connection and try again.'
    );
  }

  function getEmailVerificationActionSettings() {
    if (typeof window !== 'undefined' && /^https?:/i.test(window.location.origin || '')) {
      return {
        url: `${window.location.origin}/pages/login.html#login`,
        handleCodeInApp: false,
      };
    }
    return undefined;
  }

  async function sendVerificationEmailSafe(user) {
    const actionSettings = getEmailVerificationActionSettings();
    try {
      await sendEmailVerification(user, actionSettings);
    } catch (err) {
      const code = String(err?.code || '');
      if (
        actionSettings &&
        (code === 'auth/unauthorized-continue-uri' || code === 'auth/invalid-continue-uri')
      ) {
        await sendEmailVerification(user);
        return;
      }
      throw err;
    }
  }

  function openRegistrationCompleteModal(email, { emailSent = true, errorText = '' } = {}) {
    const dialog = document.getElementById('modal-registration-complete');
    if (!dialog) return;

    const emailEl = document.getElementById('reg-complete-email');
    if (emailEl) {
      emailEl.textContent = email;
    }
    const statusEl = document.getElementById('reg-complete-status');
    if (statusEl) {
      if (emailSent) {
        statusEl.hidden = true;
        statusEl.textContent = '';
        statusEl.classList.remove('notice-error', 'notice-success');
      } else {
        statusEl.hidden = false;
        statusEl.className = 'notice-box notice-error';
        statusEl.textContent =
          errorText ||
          'We created your account, but could not send the verification email yet. Click "Resend Verification Email" below.';
      }
    }

    if (dialog && !dialog.open) {
      dialog.showModal();
    }
  }

  function bindAuthEvents() {
    const loginForm = document.getElementById('form-auth-login');
    if (loginForm && !boundElements.has(loginForm)) {
      boundElements.add(loginForm);
      loginForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const emailInput = document.getElementById('auth-login-email');
        const passInput = document.getElementById('auth-login-password');
        const normalizedEmail = sanitizeEmailInput(emailInput?.value);
        const password = String(passInput?.value || '');
        showLoginResendVerification = false;
        if (!normalizedEmail || !password) {
          authNotice = {
            type: 'error',
            scope: 'login',
            text: 'Please enter a valid email address and password.',
          };
          populateLoginPage();
          return;
        }

        const rateStatus = loginRateLimiter.check(normalizedEmail);
        if (!rateStatus.allowed) {
          authNotice = {
            type: 'error',
            scope: 'login',
            text: `Too many failed sign-in attempts. Please wait ${rateStatus.retryAfterSeconds}s before trying again.`,
          };
          populateLoginPage();
          return;
        }

        const submitBtn = loginForm.querySelector('button[type="submit"]');
        const originalBtnText = submitBtn ? submitBtn.textContent : 'Sign In';
        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.textContent = 'Signing in...';
        }
        isEmailAuthPending = true;

        try {
          if (!auth || !db) {
            loginRateLimiter.reset(normalizedEmail);
            completeCloudLogin(null, normalizedEmail);
            return;
          }

          let cred = null;
          try {
            cred = await withTimeout(
              signInWithEmailAndPassword(auth, normalizedEmail, password),
              12000,
              'Sign-in timed out. Please check your internet connection and try again.'
            );
          } catch (fbErr) {
            const fbCode = String(fbErr?.code || '');
            const consumed = loginRateLimiter.consume(normalizedEmail);
            if (fbCode === 'auth/too-many-requests') {
              authNotice = {
                type: 'error',
                scope: 'login',
                text: 'Account temporarily locked due to too many failed attempts. Please try again later.',
              };
            } else if (
              fbCode === 'auth/wrong-password' ||
              fbCode === 'auth/invalid-credential' ||
              fbCode === 'auth/user-not-found'
            ) {
              authNotice = {
                type: 'error',
                scope: 'login',
                text: consumed.allowed
                  ? `Incorrect email or password (${consumed.remaining} attempts remaining). If you previously used Google Sign-In, click "Forgot password?" to set a password.`
                  : `Too many failed sign-in attempts. Please wait ${consumed.retryAfterSeconds}s.`,
              };
            } else {
              authNotice = {
                type: 'error',
                scope: 'login',
                text: fbErr instanceof Error ? fbErr.message : 'Sign-in failed.',
              };
            }
            populateLoginPage();
            return;
          }

          if (cred.user && !cred.user.emailVerified) {
            await withTimeout(cred.user.reload(), 4000).catch(() => {});
          }
          if (cred.user && !cred.user.emailVerified) {
            await withTimeout(signOut(auth), 2000).catch(() => {});
            loginRateLimiter.reset(normalizedEmail);
            showLoginResendVerification = true;
            authNotice = {
              type: 'error',
              scope: 'login',
              text: 'Please verify your email address before signing in. Check your inbox (and spam folder) for the verification link.',
            };
            populateLoginPage();
            return;
          }

          const authUid = cred.user?.uid || '';
          const userRef = doc(db, 'users', authUid || getEmailDocId(normalizedEmail));
          let snap = null;
          try {
            snap = await getDocWithTimeout(userRef, 6000);
          } catch {
            loginRateLimiter.reset(normalizedEmail);
            completeCloudLogin(null, normalizedEmail, authUid, { skipInitialPull: false });
            return;
          }

          loginRateLimiter.reset(normalizedEmail);
          let userData = snap && snap.exists() ? snap.data() : null;

          if (userData) {
            if (userData.emailVerified !== true) {
              userData = { ...userData, emailVerified: true };
              void setDoc(
                userRef,
                { emailVerified: true, updatedAt: Date.now() },
                { merge: true }
              ).catch(() => {});
            }
            completeCloudLogin(userData, normalizedEmail, authUid, { skipInitialPull: true });
            if (authUid && !migratedUidsThisSession.has(authUid)) {
              migratedUidsThisSession.add(authUid);
              void runOneTimeLegacyMigration({
                authUser: cred.user,
                profile,
                courses,
                studyLogs,
                assignments,
                dbInstance: db,
              }).catch(() => {});
            }
          } else {
            if (authUid && !migratedUidsThisSession.has(authUid)) {
              migratedUidsThisSession.add(authUid);
              await withTimeout(
                runOneTimeLegacyMigration({
                  authUser: cred.user,
                  profile,
                  courses,
                  studyLogs,
                  assignments,
                  dbInstance: db,
                }),
                5000
              ).catch(() => {});
              try {
                const postMigSnap = await getDocWithTimeout(userRef, 4000);
                if (postMigSnap && postMigSnap.exists()) {
                  userData = postMigSnap.data();
                }
              } catch {}
            }
            completeCloudLogin(userData, normalizedEmail, authUid, {
              skipInitialPull: Boolean(userData),
            });
          }
        } catch (err) {
          loginRateLimiter.consume(normalizedEmail);
          authNotice = {
            type: 'error',
            scope: 'login',
            text: err instanceof Error ? err.message : 'Sign-in failed.',
          };
          populateLoginPage();
        } finally {
          isEmailAuthPending = false;
          if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = originalBtnText;
          }
        }
      });
    }

    const resendBtn = document.getElementById('btn-resend-verification');
    bindOnce(resendBtn, 'click', async () => {
      const email = sanitizeEmailInput(document.getElementById('auth-login-email')?.value);
      const password = String(document.getElementById('auth-login-password')?.value || '');
      if (!email || !password) {
        authNotice = {
          type: 'error',
          scope: 'login',
          text: 'Enter your email and password above to resend the verification email.',
        };
        populateLoginPage();
        return;
      }
      if (!auth) {
        authNotice = {
          type: 'error',
          scope: 'login',
          text: 'Email verification is unavailable because authentication is not configured.',
        };
        populateLoginPage();
        return;
      }

      const rate = otpDispatchRateLimiter.consume(email);
      if (!rate.allowed) {
        authNotice = {
          type: 'error',
          scope: 'login',
          text: `Please wait ${rate.retryAfterSeconds}s before requesting another verification email.`,
        };
        populateLoginPage();
        return;
      }

      const origText = resendBtn.textContent;
      resendBtn.disabled = true;
      resendBtn.textContent = 'Sending...';
      isEmailAuthPending = true;
      try {
        const cred = await withTimeout(
          signInWithEmailAndPassword(auth, email, password),
          10000,
          'Could not connect to authentication service.'
        );
        if (cred.user?.emailVerified) {
          await withTimeout(signOut(auth), 2000).catch(() => {});
          showLoginResendVerification = false;
          otpDispatchRateLimiter.reset(email);
          authNotice = {
            type: 'success',
            text: 'Your email is already verified! Click Sign In to open your workspace.',
          };
          populateLoginPage();
          return;
        }
        await withTimeout(
          sendVerificationEmailSafe(cred.user),
          10000,
          'Could not send verification email in time.'
        );
        await withTimeout(signOut(auth), 2000).catch(() => {});
        showLoginResendVerification = true;
        authNotice = {
          type: 'success',
          text: `Verification email resent to ${email}. Check your inbox (and spam folder).`,
        };
        populateLoginPage();
      } catch (err) {
        otpDispatchRateLimiter.reset(email);
        await withTimeout(signOut(auth), 2000).catch(() => {});
        authNotice = {
          type: 'error',
          scope: 'login',
          text:
            err instanceof Error
              ? err.message
              : 'Could not resend verification email. Please try again.',
        };
        populateLoginPage();
      } finally {
        isEmailAuthPending = false;
        resendBtn.disabled = false;
        resendBtn.textContent = origText;
      }
    });

    const forgotBtn = document.getElementById('btn-forgot-password');
    bindOnce(forgotBtn, 'click', async () => {
      const email = sanitizeEmailInput(document.getElementById('auth-login-email')?.value);
      if (!email) {
        authNotice = {
          type: 'error',
          scope: 'login',
          text: 'Enter your email address above, then click "Forgot password?".',
        };
        populateLoginPage();
        return;
      }
      if (!auth) {
        authNotice = {
          type: 'error',
          scope: 'login',
          text: 'Password reset is unavailable because authentication is not configured.',
        };
        populateLoginPage();
        return;
      }
      const origText = forgotBtn.textContent;
      forgotBtn.disabled = true;
      forgotBtn.textContent = 'Sending reset link...';
      try {
        await withTimeout(
          sendPasswordResetEmail(auth, email),
          10000,
          'Password reset request timed out. Please try again.'
        );
        authNotice = {
          type: 'success',
          text: `If an account exists for ${email}, a password reset link has been sent.`,
        };
      } catch (err) {
        authNotice = {
          type: 'error',
          scope: 'login',
          text:
            err instanceof Error
              ? err.message
              : 'Could not send password reset email. Please try again.',
        };
      } finally {
        forgotBtn.disabled = false;
        forgotBtn.textContent = origText;
        populateLoginPage();
      }
    });

    const regCountrySelect = document.getElementById('auth-reg-country');
    if (regCountrySelect && !boundElements.has(regCountrySelect)) {
      boundElements.add(regCountrySelect);
      regCountrySelect.addEventListener('change', () => {
        syncRegisterCountryFields({ updateTargetDefault: true });
      });
    }

    const regForm = document.getElementById('form-auth-register');
    if (regForm && !boundElements.has(regForm)) {
      boundElements.add(regForm);
      regForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const regName = sanitizeTextInput(document.getElementById('auth-reg-name').value, 100);
        const regEmail = sanitizeEmailInput(document.getElementById('auth-reg-email').value);
        const regCountry = document.getElementById('auth-reg-country')?.value || DEFAULT_COUNTRY_CODE;
        let regCustomGrading = null;
        if (regCountry === 'CUSTOM') {
          const customRes = validateCustomGradingInput(readCustomGradingFromPrefix('auth-reg'));
          if (!customRes.valid) {
            authNotice = {
              type: 'error',
              scope: 'register',
              text: customRes.error,
            };
            populateLoginPage();
            return;
          }
          regCustomGrading = customRes.value;
        }
        const regSystem = resolveGradingSystem(regCountry, regCustomGrading);
        const regDegree = sanitizeTextInput(document.getElementById('auth-reg-degree').value, 120);
        const regInstitution = sanitizeTextInput(
          document.getElementById('auth-reg-institution').value,
          120
        );
        const regCFU = Math.min(
          600,
          Math.max(
            30,
            Number(document.getElementById('auth-reg-cfu').value) || regSystem.defaultTargetCredits
          )
        );
        const regPass = String(document.getElementById('auth-reg-password').value || '');
        const termsCheck = validateRegistrationTermsAccepted(
          Boolean(document.getElementById('auth-reg-terms')?.checked)
        );

        if (!termsCheck.valid) {
          authNotice = {
            type: 'error',
            scope: 'register',
            text: termsCheck.error,
          };
          populateLoginPage();
          return;
        }

        if (!regName || !regEmail || regPass.length < 6) {
          authNotice = {
            type: 'error',
            scope: 'register',
            text: 'Please provide your name, a valid email, and a password of at least 6 characters.',
          };
          populateLoginPage();
          return;
        }

        const regSubmitBtn = regForm.querySelector('button[type="submit"]');
        const origRegBtnText = regSubmitBtn ? regSubmitBtn.textContent : 'Create Account';
        if (regSubmitBtn) {
          regSubmitBtn.disabled = true;
          regSubmitBtn.textContent = 'Creating account...';
        }
        isEmailAuthPending = true;

        try {
          if (!auth) {
            throw new Error('Authentication service is not configured.');
          }

          let cred = null;
          try {
            cred = await withTimeout(
              createUserWithEmailAndPassword(auth, regEmail, regPass),
              12000,
              'Account creation timed out. Please check your connection and try again.'
            );
          } catch (fbErr) {
            if (fbErr?.code === 'auth/email-already-in-use') {
              authNotice = {
                type: 'error',
                scope: 'register',
                text: 'An account with this email already exists. Use "Sign In" instead.',
              };
              populateLoginPage();
              return;
            }
            throw fbErr;
          }

          const authUid = cred.user?.uid || '';
          const docId = normalizeUserId(authUid || getEmailDocId(regEmail));

          clearLocalWorkspaceStorage();
          profile = { ...INITIAL_PROFILE };
          courses = [];
          studyLogs = [];
          assignments = [];
          quickNotes = '';
          checklist = [];
          resourceLinks = [];
          sessionEmail = null;
          sessionUid = '';
          isAuthenticated = false;

          const newRecord = {
            uid: docId,
            authUid: authUid || docId,
            email: regEmail,
            name: regName,
            studentId: '',
            authProvider: 'email',
            emailVerified: false,
            country: regCountry,
            customGrading: regCustomGrading,
            degreeName: regDegree,
            institution: regInstitution,
            degreeType: regSystem.degreeTypes[0]?.value || INITIAL_PROFILE.degreeType,
            totalTargetCFU: regCFU,
            academicYear: INITIAL_PROFILE.academicYear,
            courses: [],
            studyLogs: [],
            assignments: [],
            quickNotes: '',
            checklist: [],
            resourceLinks: [],
            createdAt: new Date().toISOString(),
            updatedAt: Date.now(),
          };

          const friendProfile = buildFriendProfilePayload({
            uid: docId,
            profile: newRecord,
            courses: [],
            studyLogs: [],
            assignments: [],
          });

          let verificationEmailSent = false;
          let verificationEmailError = '';

          await Promise.all([
            withTimeout(updateProfile(cred.user, { displayName: regName }), 5000).catch(() => {}),
            db && docId
              ? withTimeout(setDoc(doc(db, 'users', docId), newRecord, { merge: true }), 8000).catch(
                  () => {}
                )
              : Promise.resolve(),
            db && docId
              ? withTimeout(
                  syncFriendProfileAndLookup({ uid: docId, email: regEmail, friendProfile }),
                  6000
                ).catch(() => {})
              : Promise.resolve(),
            withTimeout(
              sendVerificationEmailSafe(cred.user),
              10000,
              'Verification email request timed out.'
            )
              .then(() => {
                verificationEmailSent = true;
              })
              .catch((verErr) => {
                verificationEmailError =
                  verErr instanceof Error && verErr.message
                    ? verErr.message
                    : 'Could not send verification email.';
              }),
          ]);

          await withTimeout(signOut(auth), 2000).catch(() => {});
          clearLocalWorkspaceStorage();
          sessionEmail = null;
          sessionUid = '';
          isAuthenticated = false;
          pendingVerificationCreds = { email: regEmail, password: regPass };

          regForm.reset();
          lastRegisterCountry = DEFAULT_COUNTRY_CODE;
          const regCountryEl = document.getElementById('auth-reg-country');
          if (regCountryEl) regCountryEl.value = DEFAULT_COUNTRY_CODE;
          const cfuInput = document.getElementById('auth-reg-cfu');
          if (cfuInput) cfuInput.value = '180';
          syncRegisterCountryFields();

          switchAuthMode('login');
          const loginEmailInput = document.getElementById('auth-login-email');
          if (loginEmailInput) loginEmailInput.value = regEmail;
          const loginPassInput = document.getElementById('auth-login-password');
          if (loginPassInput) loginPassInput.value = '';

          showLoginResendVerification = true;
          authNotice = verificationEmailSent
            ? {
                type: 'success',
                text: `Registration completed! Verification link sent to ${regEmail}. Verify your email before signing in.`,
              }
            : {
                type: 'error',
                scope: 'login',
                text: `Account created for ${regEmail}, but sending the verification email failed (${verificationEmailError}). Click "Resend Verification Email" below.`,
              };
          populateLoginPage();
          openRegistrationCompleteModal(regEmail, {
            emailSent: verificationEmailSent,
            errorText: verificationEmailError,
          });
        } catch (err) {
          authNotice = {
            type: 'error',
            scope: 'register',
            text: err instanceof Error ? err.message : 'Registration error.',
          };
          populateLoginPage();
        } finally {
          isEmailAuthPending = false;
          if (regSubmitBtn) {
            regSubmitBtn.disabled = false;
            regSubmitBtn.textContent = origRegBtnText;
          }
        }
      });
    }
  }

  function saveQuickNotesFromEditor({ showStatus = true } = {}) {
    if (quickNotesAutosaveTimer) {
      window.clearTimeout(quickNotesAutosaveTimer);
      quickNotesAutosaveTimer = null;
    }
    const notesEl = document.getElementById('dash-quick-notes');
    if (!notesEl) return;
    quickNotes = sanitizeTextInput(notesEl.value, 5000, true);
    if (document.activeElement !== notesEl) {
      notesEl.value = quickNotes;
    }
    quickNotesDirty = false;
    const notesStatusEl = document.getElementById('dash-notes-status');
    if (notesStatusEl) {
      notesStatusEl.textContent = 'Saved';
    }
    void pushWorkstationToCloud();
    if (showStatus) {
      setStatus('Notes saved');
    }
  }

  // --- Bind Events for Active Route ---
  function bindDynamicViewEvents(route) {
    if (route === 'login') {
      bindAuthEvents();
      return;
    }

    if (route === 'dashboard') {
      bindOnce(document.getElementById('dash-course-status'), 'change', (e) => {
        dashCourseStatusFilter = e.target.value;
        if (window.history?.replaceState) {
          const nextUrl = buildDashboardUrl(window.location.pathname, window.location.search, {
            courseStatus: dashCourseStatusFilter,
            panel: dashResourceNotesTab,
          });
          if (nextUrl !== `${window.location.pathname}${window.location.search}`) {
            window.history.replaceState(null, '', nextUrl);
          }
        }
        populateDashboardPage();
      });
      bindOnce(document.getElementById('tab-dash-resources'), 'click', () => {
        dashResourceNotesTab = 'resources';
        if (window.history?.replaceState) {
          const nextUrl = buildDashboardUrl(window.location.pathname, window.location.search, {
            courseStatus: dashCourseStatusFilter,
            panel: dashResourceNotesTab,
          });
          if (nextUrl !== `${window.location.pathname}${window.location.search}`) {
            window.history.replaceState(null, '', nextUrl);
          }
        }
        populateDashboardPage();
      });
      bindOnce(document.getElementById('tab-dash-notes'), 'click', () => {
        dashResourceNotesTab = 'notes';
        if (window.history?.replaceState) {
          const nextUrl = buildDashboardUrl(window.location.pathname, window.location.search, {
            courseStatus: dashCourseStatusFilter,
            panel: dashResourceNotesTab,
          });
          if (nextUrl !== `${window.location.pathname}${window.location.search}`) {
            window.history.replaceState(null, '', nextUrl);
          }
        }
        populateDashboardPage();
      });
      bindOnce(document.getElementById('btn-dash-add-course'), 'click', () => openCourseModal());
      const addGoalBtn = document.getElementById('btn-dash-add-goal');
      if (addGoalBtn && !boundElements.has(addGoalBtn)) {
        boundElements.add(addGoalBtn);
        addGoalBtn.addEventListener('click', () => openGoalModal());
      }
      bindOnce(document.getElementById('btn-dash-add-log'), 'click', () => openLogModal());
      bindOnce(document.getElementById('dash-week-select'), 'change', (e) => {
        dashSelectedWeekKey = e.target.value;
        populateDashboardPage();
      });
      bindOnce(document.getElementById('btn-dash-week-prev'), 'click', () => {
        const { prevWeekKey } = getDashboardWeekView(studyLogs, dashSelectedWeekKey);
        if (!prevWeekKey) return;
        dashSelectedWeekKey = prevWeekKey;
        populateDashboardPage();
      });
      bindOnce(document.getElementById('btn-dash-week-next'), 'click', () => {
        const { nextWeekKey } = getDashboardWeekView(studyLogs, dashSelectedWeekKey);
        if (!nextWeekKey) return;
        dashSelectedWeekKey = nextWeekKey;
        populateDashboardPage();
      });
      bindOnce(document.getElementById('btn-dash-add-resource'), 'click', () => openResourceModal());
      bindOnce(document.getElementById('btn-dash-save-notes'), 'click', () => {
        saveQuickNotesFromEditor({ showStatus: true });
      });
      const quickNotesEl = document.getElementById('dash-quick-notes');
      if (quickNotesEl && !boundElements.has(quickNotesEl)) {
        boundElements.add(quickNotesEl);
        quickNotesEl.addEventListener('input', () => {
          quickNotesDirty = true;
          const notesStatusEl = document.getElementById('dash-notes-status');
          if (notesStatusEl) {
            notesStatusEl.textContent = 'Unsaved changes…';
          }
          if (quickNotesAutosaveTimer) {
            window.clearTimeout(quickNotesAutosaveTimer);
          }
          quickNotesAutosaveTimer = window.setTimeout(() => {
            saveQuickNotesFromEditor({ showStatus: false });
          }, 800);
        });
        quickNotesEl.addEventListener('blur', () => {
          if (quickNotesDirty) {
            saveQuickNotesFromEditor({ showStatus: false });
          }
        });
      }
    }

    if (route === 'courses') {
      bindOnce(document.getElementById('btn-courses-add'), 'click', () => openCourseModal());
      bindOnce(document.getElementById('filter-course-year'), 'change', (e) => {
        courseYearFilter = e.target.value;
        populateCoursesPage();
      });
      bindOnce(document.getElementById('filter-course-status'), 'change', (e) => {
        courseStatusFilter = e.target.value;
        populateCoursesPage();
      });
      bindOnce(document.getElementById('filter-course-search'), 'input', (e) => {
        courseSearchQuery = e.target.value;
        populateCoursesPage();
      });
    }

    if (route === 'logs') {
      bindOnce(document.getElementById('btn-logs-add'), 'click', () => openLogModal());
      bindOnce(document.getElementById('btn-export-logs-csv'), 'click', () => exportLogsCsv());
      bindOnce(document.getElementById('filter-log-subject'), 'change', (e) => {
        logSubjectFilter = e.target.value;
        populateLogsPage();
      });
    }

    if (route === 'assignments') {
      const addAssignmentBtn = document.getElementById('btn-assignments-add');
      if (addAssignmentBtn && !boundElements.has(addAssignmentBtn)) {
        boundElements.add(addAssignmentBtn);
        addAssignmentBtn.addEventListener('click', () => openAssignmentModal());
      }
      const filterAssignmentSelect = document.getElementById('filter-assignment-type');
      if (filterAssignmentSelect && !boundElements.has(filterAssignmentSelect)) {
        boundElements.add(filterAssignmentSelect);
        filterAssignmentSelect.addEventListener('change', (e) => {
          assignmentTypeFilter = e.target.value;
          populateAssignmentsPage();
        });
      }
    }

    if (route === 'squads') {
      const activeSelect = document.getElementById('squad-active-select');
      if (activeSelect && !boundElements.has(activeSelect)) {
        boundElements.add(activeSelect);
        activeSelect.addEventListener('change', (e) => {
          const nextId = e.target.value;
          if (!nextId) return;
          activeSquadId = nextId;
          profile = { ...profile, activeSquadId: nextId };
          void pushWorkstationToCloud();
          subscribeToSquadMembers(nextId);
          void syncUserSquadTelemetry(nextId);
          populateSquadsPage();
        });
      }

      const sortSelect = document.getElementById('squad-members-sort');
      if (sortSelect && !boundElements.has(sortSelect)) {
        boundElements.add(sortSelect);
        sortSelect.addEventListener('change', (e) => {
          squadMembersSort = e.target.value || 'hours';
          populateSquadsPage();
        });
      }

      const friendSearchInput = document.getElementById('friend-search-input');
      if (friendSearchInput && !boundElements.has(friendSearchInput)) {
        boundElements.add(friendSearchInput);
        friendSearchInput.addEventListener('input', (e) => {
          friendSearchQuery = e.target.value || '';
          if (friendActionNotice) friendActionNotice = null;
          populateSquadsPage();
        });
      }

      const friendSearchForm = document.getElementById('form-friend-search-add');
      if (friendSearchForm && !boundElements.has(friendSearchForm)) {
        boundElements.add(friendSearchForm);
        friendSearchForm.addEventListener('submit', (e) => {
          e.preventDefault();
          const inputEl = document.getElementById('friend-search-input');
          const rawVal = inputEl?.value || friendSearchQuery;
          void handleSendFriendRequest(rawVal, '', { fromSearchInput: true });
        });
      }
    }

    if (route === 'settings') {
      bindOnce(document.getElementById('form-settings-account'), 'submit', (e) => {
        e.preventDefault();
        const name = sanitizeTextInput(document.getElementById('set-name').value, 100);
        const rawEmail = String(document.getElementById('set-email')?.value || '').trim();
        const inputEmail = sanitizeEmailInput(rawEmail);
        if (!sessionEmail && rawEmail && !inputEmail) {
          setSettingsNotice('settings-account-notice', 'Please enter a valid email address.', 'error');
          document.getElementById('set-email')?.focus();
          return;
        }
        const email = sessionEmail || inputEmail;
        const studentId = sanitizeTextInput(document.getElementById('set-student-id').value, 40);
        const institution = sanitizeTextInput(
          document.getElementById('set-institution').value,
          120
        );

        profile = sanitizeUserProfile(
          {
            ...profile,
            name,
            email,
            studentId,
            institution,
          },
          profile,
          sessionEmail || null
        );
        void pushWorkstationToCloud();
        populateSettingsAccountPage();
        setSettingsNotice('settings-account-notice', 'Account profile saved.', 'success');
        setStatus('Account settings saved');
      });

      bindOnce(document.getElementById('btn-sync-now'), 'click', async () => {
        const btn = document.getElementById('btn-sync-now');
        if (!btn || btn.disabled) return;
        const originalLabel = btn.textContent || 'Force Cloud Sync Now';
        btn.disabled = true;
        btn.textContent = 'Syncing...';
        setSettingsNotice('settings-sync-notice', '');
        try {
          if (!isAuthenticated || !(sessionEmail || profile.email)) {
            setSettingsNotice(
              'settings-sync-notice',
              'Sign in to synchronize your workspace with Firebase.',
              'error'
            );
            setStatus('Not signed in');
            return;
          }
          if (!db) {
            setSettingsNotice(
              'settings-sync-notice',
              'Cloud sync is unavailable in local-only mode. Your changes are saved in this browser.'
            );
            setStatus('Local only');
            return;
          }
          if (typeof navigator !== 'undefined' && navigator.onLine === false) {
            setSettingsNotice(
              'settings-sync-notice',
              'You are offline. Changes are saved locally and will sync when you reconnect.',
              'error'
            );
            setStatus('Offline — saved locally');
            return;
          }

          await pullWorkstationFromCloud({ force: true });
          await pushWorkstationToCloud();
          if (cloudSyncState === 'synced') {
            setSettingsNotice('settings-sync-notice', 'Synchronized with Firebase.', 'success');
            setStatus('Synchronized with Firebase');
          } else if (cloudSyncState === 'error') {
            setSettingsNotice(
              'settings-sync-notice',
              'Could not reach Firebase. Your changes remain saved locally.',
              'error'
            );
            setStatus('Sync failed — saved locally');
          } else {
            setSettingsNotice(
              'settings-sync-notice',
              'Sync is still pending. Your changes remain saved locally.'
            );
            setStatus('Pending sync');
          }
        } finally {
          btn.disabled = false;
          btn.textContent = originalLabel;
        }
      });

      bindOnce(document.getElementById('btn-open-delete-account'), 'click', () => {
        const dialog = document.getElementById('modal-delete-account');
        const pwdInput = document.getElementById('input-delete-password');
        const chkInput = document.getElementById('chk-delete-confirm');
        const statusEl = document.getElementById('delete-account-status');
        if (pwdInput) pwdInput.value = '';
        if (chkInput) chkInput.checked = false;
        if (statusEl) {
          statusEl.hidden = true;
          statusEl.textContent = '';
          statusEl.classList.remove('notice-error', 'notice-success');
        }
        if (dialog && !dialog.open) {
          dialog.showModal();
        }
      });

      bindOnce(document.getElementById('form-delete-account'), 'submit', async (e) => {
        e.preventDefault();
        const pwdInput = document.getElementById('input-delete-password');
        const chkInput = document.getElementById('chk-delete-confirm');
        const statusEl = document.getElementById('delete-account-status');
        const confirmBtn = document.getElementById('btn-confirm-delete-account');
        const cancelBtn = document.getElementById('btn-cancel-delete-account');

        const password = String(pwdInput?.value || '');
        if (!chkInput?.checked) {
          if (statusEl) {
            statusEl.hidden = false;
            statusEl.className = 'notice-box notice-error';
            statusEl.textContent = 'Please confirm permanent account deletion before continuing.';
          }
          return;
        }
        if (!password) {
          if (statusEl) {
            statusEl.hidden = false;
            statusEl.className = 'notice-box notice-error';
            statusEl.textContent = 'Please enter your current password.';
          }
          return;
        }

        if (confirmBtn) {
          confirmBtn.disabled = true;
          confirmBtn.textContent = 'Deleting Account...';
        }
        if (cancelBtn) cancelBtn.disabled = true;
        if (statusEl) {
          statusEl.hidden = false;
          statusEl.className = 'notice-box';
          statusEl.textContent = 'Verifying password and erasing account data...';
        }

        isEmailAuthPending = true;
        try {
          const result = await deleteCurrentUserAccount({
            authUser: auth?.currentUser,
            password,
            cleanupActiveListeners: cleanupAllRealtimeListeners,
            clearBrowserStorage: clearAllUniSphereBrowserStorage,
          });
          if (!result.ok) {
            if (statusEl) {
              statusEl.hidden = false;
              statusEl.className = 'notice-box notice-error';
              statusEl.textContent = result.error || 'Could not delete account.';
            }
            return;
          }

          window.location.replace('/index.html');
        } finally {
          isEmailAuthPending = false;
          if (confirmBtn) {
            confirmBtn.disabled = false;
            confirmBtn.textContent = 'Permanently Delete Account';
          }
          if (cancelBtn) cancelBtn.disabled = false;
        }
      });
    }

    if (route === 'settings-personalization') {
      document.querySelectorAll('[data-pref-theme]').forEach((btn) => {
        bindOnce(btn, 'click', () => {
          const val = btn.getAttribute('data-pref-theme');
          setThemePreference(val);
          setStatus(`Theme set to ${val === 'dark' ? 'Dark' : 'Light'}`);
        });
      });

      document.querySelectorAll('[data-pref-spacing]').forEach((btn) => {
        bindOnce(btn, 'click', () => {
          const val = btn.getAttribute('data-pref-spacing');
          setSpacingPreference(val);
          setStatus(`Spacing set to ${normalizeSpacingPreference(val)}`);
        });
      });

      document.querySelectorAll('[data-pref-font-family]').forEach((btn) => {
        bindOnce(btn, 'click', () => {
          const val = btn.getAttribute('data-pref-font-family');
          setFontFamilyPreference(val);
          setStatus('Font family updated');
        });
      });

      document.querySelectorAll('[data-pref-font-size]').forEach((btn) => {
        bindOnce(btn, 'click', () => {
          const val = btn.getAttribute('data-pref-font-size');
          setFontSizePreference(val);
          setStatus(`Font size set to ${normalizeFontSizePreference(val)}`);
        });
      });
    }

    if (route === 'settings-general') {
      const settingsCountryEl = document.getElementById('set-country');
      if (settingsCountryEl && !boundElements.has(settingsCountryEl)) {
        boundElements.add(settingsCountryEl);
        settingsCountryEl.addEventListener('change', () => {
          syncSettingsCountryUI({ updateTargetDefault: true });
        });
      }

      for (const customId of [
        'set-custom-country',
        'set-custom-direction',
        'set-custom-min',
        'set-custom-max',
        'set-custom-passing',
        'set-custom-percentage',
        'set-custom-credit-label',
        'set-custom-midterm-label',
      ]) {
        const customEl = document.getElementById(customId);
        if (customEl && !boundElements.has(customEl)) {
          boundElements.add(customEl);
          customEl.addEventListener('input', () => {
            document.getElementById('set-custom-max')?.setCustomValidity('');
            document.getElementById('set-custom-passing')?.setCustomValidity('');
            syncSettingsCountryUI();
          });
          customEl.addEventListener('change', () => {
            document.getElementById('set-custom-max')?.setCustomValidity('');
            document.getElementById('set-custom-passing')?.setCustomValidity('');
            syncSettingsCountryUI();
          });
        }
      }

      bindOnce(document.getElementById('form-settings-general'), 'submit', (e) => {
        e.preventDefault();
        const country = document.getElementById('set-country')?.value || DEFAULT_COUNTRY_CODE;
        const maxCustomEl = document.getElementById('set-custom-max');
        const passCustomEl = document.getElementById('set-custom-passing');
        maxCustomEl?.setCustomValidity('');
        passCustomEl?.setCustomValidity('');

        let customGrading = null;
        if (country === 'CUSTOM') {
          const customRes = validateCustomGradingInput(readCustomGradingFromPrefix('set'));
          if (!customRes.valid) {
            const targetErrEl = customRes.error.includes('Passing') ? passCustomEl : maxCustomEl;
            if (targetErrEl) {
              targetErrEl.setCustomValidity(customRes.error);
              targetErrEl.reportValidity();
            } else {
              alert(customRes.error);
            }
            return;
          }
          customGrading = customRes.value;
        }

        const resolvedSys = resolveGradingSystem(country, customGrading);
        const degreeName = sanitizeTextInput(
          document.getElementById('set-degree-name').value,
          120
        );
        const degreeType = sanitizeTextInput(document.getElementById('set-degree-type').value, 80);
        const academicYear = sanitizeTextInput(
          document.getElementById('set-academic-year').value,
          40
        );
        const totalTargetCFU = Math.min(
          600,
          Math.max(
            30,
            Number(document.getElementById('set-target-cfu').value) ||
              resolvedSys.defaultTargetCredits
          )
        );
        const weeklyGoalHours = Math.min(
          100,
          Math.max(1, Number(document.getElementById('set-weekly-goal').value) || 20)
        );

        profile = sanitizeUserProfile(
          {
            ...profile,
            country,
            customGrading,
            degreeName,
            degreeType,
            academicYear,
            totalTargetCFU,
            weeklyGoalHours,
          },
          profile,
          sessionEmail || null
        );
        void pushWorkstationToCloud();
        populateSettingsGeneralPage();
        applyGradingSystemToSharedModals(getActiveGradingSystem());
        setSettingsNotice('settings-general-notice', 'General settings saved.', 'success');
        setStatus('General settings saved');
      });

      bindOnce(document.getElementById('btn-export-json'), 'click', () => {
        exportWorkspaceJson();
        setSettingsNotice('settings-backup-notice', 'JSON backup downloaded.', 'success');
      });

      bindOnce(document.getElementById('btn-import-json'), 'click', () => {
        document.getElementById('input-import-json')?.click();
      });

      bindOnce(document.getElementById('input-import-json'), 'change', (e) => {
        const inputEl = e.target;
        const file = inputEl?.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = (ev) => {
          try {
            const parsed = JSON.parse(String(ev.target?.result || ''));
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
              throw new Error('Invalid backup object');
            }
            if (parsed.profile && typeof parsed.profile === 'object') {
              profile = sanitizeUserProfile(
                parsed.profile,
                profile,
                sessionEmail || profile.email || null
              );
            }
            if (Array.isArray(parsed.courses)) courses = sanitizeCourseList(parsed.courses);
            if (Array.isArray(parsed.studyLogs)) {
              studyLogs = sanitizeStudyLogList(parsed.studyLogs);
              const currentStreak = calculateCurrentStreak(studyLogs, profile);
              const weekMinutes = getWeekDaysSummary(studyLogs).weekTotalMinutes;
              profile = {
                ...profile,
                currentStreak,
                minutesStudiedThisWeek: weekMinutes,
              };
            }
            if (Array.isArray(parsed.assignments)) {
              assignments = sanitizeAssignmentList(parsed.assignments, getActiveGradingSystem());
            }
            if (typeof parsed.quickNotes === 'string') {
              quickNotes = sanitizeTextInput(parsed.quickNotes, 5000, true);
            }
            if (Array.isArray(parsed.checklist) || typeof parsed.checklist === 'string') {
              checklist = normalizeGoalsList(parsed.checklist);
            }
            if (Array.isArray(parsed.resourceLinks)) {
              resourceLinks = sanitizeResourceLinksList(parsed.resourceLinks);
            }
            void pushWorkstationToCloud();
            void syncUserSquadTelemetry();
            populateCurrentPageData();
            setSettingsNotice('settings-backup-notice', 'Workspace restored from JSON backup.', 'success');
            setStatus('Backup restored from JSON');
          } catch {
            setSettingsNotice(
              'settings-backup-notice',
              'Could not import backup: please choose a valid UniSphere JSON file.',
              'error'
            );
          } finally {
            if (inputEl) inputEl.value = '';
          }
        };
        reader.onerror = () => {
          if (inputEl) inputEl.value = '';
          setSettingsNotice(
            'settings-backup-notice',
            'Could not read the selected backup file. Please try again.',
            'error'
          );
        };
        reader.readAsText(file);
      });

      bindOnce(document.getElementById('btn-reset-data'), 'click', () => {
        const confirmText =
          isAuthenticated && db
            ? 'Clear all courses, study logs, exams, notes, goals, and links? When signed in, this also clears your synced cloud workspace.'
            : 'Clear all courses, study logs, exams, notes, goals, and links from this browser?';
        if (!window.confirm(confirmText)) return;
        const preservedEmail = sessionEmail || profile.email || '';
        profile = sanitizeUserProfile(
          { ...INITIAL_PROFILE, email: preservedEmail },
          INITIAL_PROFILE,
          sessionEmail || null
        );
        courses = [];
        studyLogs = [];
        assignments = [];
        quickNotes = '';
        checklist = [];
        resourceLinks = [];
        void pushWorkstationToCloud();
        void syncUserSquadTelemetry();
        populateCurrentPageData();
        setSettingsNotice('settings-backup-notice', 'Workspace data cleared.', 'success');
        setStatus('All data cleared');
      });
    }
  }

  // --- Global Delegated Click Listeners for Navigation, Table Links & Modals ---
  document.addEventListener('click', (e) => {
    const rawTarget = e.target;
    const target =
      rawTarget && typeof rawTarget.closest === 'function'
        ? rawTarget.closest(
            '[data-nav], [data-auth-mode], [data-auth-switch], [data-close-modal], [data-open-course], [data-open-course-info], [data-delete-course], [data-open-goal], [data-toggle-goal], [data-delete-log], [data-delete-resource], [data-open-assignment], [data-toggle-assignment], [data-delete-assignment], [data-toggle-assignment-row], [data-select-squad], [data-leave-squad], [data-open-friend-calendar], [data-stop-live], [data-open-squad-note], [data-delete-squad-note], [data-admin-remove-member], [data-select-friend], [data-send-friend-request], [data-accept-friend-request], [data-decline-friend-request], [data-dismiss-friend-notice], #btn-header-logout, #btn-theme-toggle, #btn-sync-retry, #btn-undo-action, #btn-dismiss-undo, #btn-course-info-edit, #btn-open-create-join-squad, #btn-empty-create-join-squad, #btn-open-admin-panel, #btn-leave-active-squad, #btn-copy-squad-code-top, #btn-copy-squad-code-card, #btn-go-live-toggle, #btn-add-squad-note, #btn-edit-next-session, #btn-toggle-session-attending, #btn-back-to-squad-view, #btn-remove-friend'
          ) || rawTarget
        : rawTarget;
    if (!target || typeof target.getAttribute !== 'function') return;

    const authModeAttr = target.getAttribute('data-auth-mode') || target.getAttribute('data-auth-switch');
    if (authModeAttr) {
      e.preventDefault();
      switchAuthMode(authModeAttr);
      return;
    }

    if (target.id === 'btn-undo-action') {
      e.preventDefault();
      const restore = pendingUndo?.restore;
      clearUndoBanner();
      if (typeof restore === 'function') {
        restore();
      }
      return;
    }

    if (target.id === 'btn-dismiss-undo') {
      e.preventDefault();
      clearUndoBanner();
      return;
    }

    if (target.id === 'btn-sync-retry') {
      e.preventDefault();
      void (async () => {
        await pullWorkstationFromCloud({ force: true });
        await pushWorkstationToCloud();
      })();
      return;
    }

    if (target.id === 'btn-header-logout') {
      e.preventDefault();
      void handleLogout();
      return;
    }

    if (target.id === 'btn-theme-toggle') {
      e.preventDefault();
      toggleTheme();
      return;
    }

    if (target.id === 'btn-open-create-join-squad' || target.id === 'btn-empty-create-join-squad') {
      e.preventDefault();
      openSquadCreateJoinModal();
      return;
    }

    if (target.id === 'btn-open-admin-panel') {
      e.preventDefault();
      openSquadAdminModal();
      return;
    }

    if (target.id === 'btn-leave-active-squad') {
      e.preventDefault();
      if (activeSquadId) {
        void performLeaveSquad(activeSquadId);
      }
      return;
    }

    if (target.id === 'btn-copy-squad-code-top' || target.id === 'btn-copy-squad-code-card') {
      e.preventDefault();
      void copyActiveSquadInviteCode();
      return;
    }

    if (target.id === 'btn-go-live-toggle') {
      e.preventDefault();
      const myUid = getActiveAuthUid();
      const isLiveNow =
        (myLiveSession && myLiveSession.squadId === activeSquadId) ||
        squadPresence.some((p) => p.uid === myUid && p.status === 'live');
      if (isLiveNow) {
        void stopLiveStudySession();
      } else {
        openGoLiveModal();
      }
      return;
    }

    if (target.id === 'btn-add-squad-note') {
      e.preventDefault();
      openSquadNoteModal();
      return;
    }

    if (target.id === 'btn-edit-next-session') {
      e.preventDefault();
      openGroupSessionModal();
      return;
    }

    if (target.id === 'btn-toggle-session-attending') {
      e.preventDefault();
      const activeSquad = squads.find((s) => s.id === activeSquadId) || squads[0];
      if (!activeSquad) return;
      const myUid = getActiveAuthUid();
      const myName = sanitizeTextInput(profile.name || 'Student', 100);
      const currentSession = activeSquad.nextSession || {
        title: 'Group Study Session',
        when: 'TBD',
        attendees: [],
        attendeeUids: [],
      };
      const uids = Array.isArray(currentSession.attendeeUids)
        ? [...currentSession.attendeeUids]
        : [];
      const names = Array.isArray(currentSession.attendees) ? [...currentSession.attendees] : [];
      const isAttending = uids.includes(myUid) || names.includes(myName);

      let nextUids;
      let nextNames;
      if (isAttending) {
        nextUids = uids.filter((u) => u !== myUid);
        nextNames = names.filter((n) => n !== myName);
      } else {
        nextUids = Array.from(new Set([...uids, myUid]));
        nextNames = Array.from(new Set([...names, myName]));
      }
      const nextSession = {
        title: currentSession.title || currentSession.location || 'Group Study Session',
        when: currentSession.when || currentSession.dateTimeText || '',
        attendeeUids: nextUids,
        attendees: nextNames,
      };
      squads = squads.map((s) => (s.id === activeSquad.id ? { ...s, nextSession } : s));
      void updateSquadNextSession(activeSquad.id, nextSession);
      populateSquadsPage();
      setStatus(isAttending ? 'Left group session' : 'Marked as attending group session');
      return;
    }

    const navTarget = target.getAttribute('data-nav');
    if (navTarget) {
      e.preventDefault();
      void loadAndRenderPage(navTarget, true);
      return;
    }

    const closeModalId = target.getAttribute('data-close-modal');
    if (closeModalId) {
      const dialog = document.getElementById(closeModalId);
      dialog?.close();
      return;
    }

    const openCourseId = target.getAttribute('data-open-course');
    if (openCourseId) {
      e.preventDefault();
      const found = courses.find((c) => c.id === openCourseId);
      if (found) openCourseModal(found);
      return;
    }

    const openCourseInfoName = target.getAttribute('data-open-course-info');
    if (openCourseInfoName) {
      e.preventDefault();
      openCourseInfoModal(openCourseInfoName);
      return;
    }

    if (target.id === 'btn-course-info-edit') {
      e.preventDefault();
      const targetId = target.getAttribute('data-course-info-id') || '';
      const targetName = target.getAttribute('data-course-info-name') || '';
      document.getElementById('modal-course-info')?.close();
      const found = targetId
        ? courses.find((c) => c.id === targetId) || null
        : findCourseForName(courses, targetName);
      openCourseModal(found, found ? '' : targetName);
      return;
    }

    const deleteCourseId = target.getAttribute('data-delete-course');
    if (deleteCourseId) {
      e.preventDefault();
      courses = courses.filter((c) => c.id !== deleteCourseId);
      void pushWorkstationToCloud();
      populateCurrentPageData();
      setStatus('Course deleted');
      return;
    }

    const deleteLogId = target.getAttribute('data-delete-log');
    if (deleteLogId) {
      e.preventDefault();
      const removedIdx = studyLogs.findIndex((l) => l.id === deleteLogId);
      const removedItem = removedIdx >= 0 ? studyLogs[removedIdx] : null;
      if (!removedItem) return;
      studyLogs = studyLogs.filter((l) => l.id !== deleteLogId);
      const currentStreak = calculateCurrentStreak(studyLogs, profile);
      const weekMinutes = getWeekDaysSummary(studyLogs).weekTotalMinutes;
      profile = {
        ...profile,
        currentStreak,
        minutesStudiedThisWeek: weekMinutes,
      };
      showUndoBanner(`Deleted "${removedItem.courseName}" session log.`, () => {
        const next = [...studyLogs];
        next.splice(Math.min(removedIdx, next.length), 0, removedItem);
        studyLogs = next;
        const restoredWeekKey = getWeekKeyForDate(removedItem.date);
        if (restoredWeekKey) {
          dashSelectedWeekKey = restoredWeekKey;
        }
        profile = {
          ...profile,
          currentStreak: calculateCurrentStreak(studyLogs, profile),
          minutesStudiedThisWeek: getWeekDaysSummary(studyLogs).weekTotalMinutes,
        };
        void pushWorkstationToCloud();
        void syncUserSquadTelemetry();
        populateCurrentPageData();
        setStatus('Restored session log');
      });
      void pushWorkstationToCloud();
      void syncUserSquadTelemetry();
      populateCurrentPageData();
      setStatus('Session log deleted');
      return;
    }

    const deleteResourceId = target.getAttribute('data-delete-resource');
    if (deleteResourceId) {
      e.preventDefault();
      const removedIdx = resourceLinks.findIndex((r) => r.id === deleteResourceId);
      const removedItem = removedIdx >= 0 ? resourceLinks[removedIdx] : null;
      if (!removedItem) return;
      resourceLinks = resourceLinks.filter((r) => r.id !== deleteResourceId);
      showUndoBanner(`Deleted resource "${removedItem.title}".`, () => {
        const next = [...resourceLinks];
        next.splice(Math.min(removedIdx, next.length), 0, removedItem);
        resourceLinks = next;
        void pushWorkstationToCloud();
        populateCurrentPageData();
        setStatus('Restored resource');
      });
      void pushWorkstationToCloud();
      populateCurrentPageData();
      setStatus('Resource deleted');
      return;
    }

    const toggleGoalId = target.getAttribute('data-toggle-goal');
    if (toggleGoalId) {
      checklist = toggleGoalCompletion(checklist, toggleGoalId);
      void pushWorkstationToCloud();
      populateCurrentPageData();
      setStatus('Goal updated');
      return;
    }

    const openGoalId = target.getAttribute('data-open-goal');
    if (openGoalId) {
      e.preventDefault();
      const list = normalizeGoalsList(checklist);
      const found = list.find((g) => g.id === openGoalId);
      if (found) openGoalModal(found);
      return;
    }

    const openAssignmentId = target.getAttribute('data-open-assignment');
    if (openAssignmentId) {
      e.preventDefault();
      const found = assignments.find((a) => a.id === openAssignmentId);
      if (found) openAssignmentModal(found);
      return;
    }

    const toggleAssignmentId = target.getAttribute('data-toggle-assignment');
    if (toggleAssignmentId) {
      e.preventDefault();
      assignments = assignments.map((a) => {
        if (a.id !== toggleAssignmentId) return a;
        const nextStatus = a.status === 'completed' ? 'todo' : 'completed';
        if (nextStatus === 'completed') {
          return {
            ...a,
            status: nextStatus,
            completedAt: Date.now(),
          };
        }
        const { completedAt: _removed, ...rest } = a;
        return {
          ...rest,
          status: nextStatus,
        };
      });
      void pushWorkstationToCloud();
      void syncUserSquadTelemetry();
      populateCurrentPageData();
      setStatus('Updated status');
      return;
    }

    const deleteAssignmentId = target.getAttribute('data-delete-assignment');
    if (deleteAssignmentId) {
      e.preventDefault();
      expandedAssignmentIds.delete(deleteAssignmentId);
      assignments = assignments.filter((a) => a.id !== deleteAssignmentId);
      void pushWorkstationToCloud();
      void syncUserSquadTelemetry();
      populateCurrentPageData();
      setStatus('Deleted item');
      return;
    }

    const toggleRowId = target.getAttribute('data-toggle-assignment-row');
    if (toggleRowId) {
      if (
        window.innerWidth <= 720 &&
        !rawTarget?.closest?.('a, button, input, select, textarea')
      ) {
        toggleAssignmentDetailRow(toggleRowId);
      }
      return;
    }

    const selectSquadId = target.getAttribute('data-select-squad');
    if (selectSquadId) {
      e.preventDefault();
      activeSquadId = selectSquadId;
      profile = { ...profile, activeSquadId: selectSquadId };
      void pushWorkstationToCloud();
      subscribeToSquadMembers(selectSquadId);
      void syncUserSquadTelemetry(selectSquadId);
      populateSquadsPage();
      document.getElementById('modal-squad-create-join')?.close();
      return;
    }

    const leaveSquadId = target.getAttribute('data-leave-squad');
    if (leaveSquadId) {
      e.preventDefault();
      void performLeaveSquad(leaveSquadId);
      return;
    }

    const friendCalUid = target.getAttribute('data-open-friend-calendar');
    if (friendCalUid) {
      e.preventDefault();
      openFriendCalendarModal(friendCalUid);
      return;
    }

    const dismissNoticeMode = target.getAttribute('data-dismiss-friend-notice');
    if (dismissNoticeMode !== null) {
      e.preventDefault();
      friendActionNotice = null;
      if (dismissNoticeMode.startsWith('incoming:')) {
        dismissedIncomingNoticeKey = dismissNoticeMode.slice('incoming:'.length);
      }
      populateSquadsPage();
      return;
    }

    if (target.hasAttribute('data-stop-live')) {
      e.preventDefault();
      void stopLiveStudySession();
      return;
    }

    const openNoteId = target.getAttribute('data-open-squad-note');
    if (openNoteId) {
      e.preventDefault();
      const note = squadActivities.find((a) => a.id === openNoteId);
      if (!note) return;
      if (note.url && /^https?:\/\//i.test(note.url)) {
        window.open(note.url, '_blank', 'noopener,noreferrer');
      } else {
        const subjectPart = note.courseName ? ` (${note.courseName})` : '';
        alert(`${note.displayName || 'Squadmate'}: ${note.text || note.title || ''}${subjectPart}`);
      }
      return;
    }

    const deleteNoteId = target.getAttribute('data-delete-squad-note');
    if (deleteNoteId) {
      e.preventDefault();
      const activeSquad = squads.find((s) => s.id === activeSquadId) || squads[0];
      if (!activeSquad) return;
      squadActivities = squadActivities.filter((a) => a.id !== deleteNoteId);
      void deleteSquadFeedNote(activeSquad.id, deleteNoteId);
      populateSquadsPage();
      setStatus('Deleted squad note');
      return;
    }

    const removeMemberUid = target.getAttribute('data-admin-remove-member');
    if (removeMemberUid) {
      e.preventDefault();
      const activeSquad = squads.find((s) => s.id === activeSquadId) || squads[0];
      if (!activeSquad || !isCurrentUserSquadCreator(activeSquad)) return;
      const removeMemberName =
        sanitizeTextInput(target.getAttribute('data-admin-remove-name') || '', 100) || '';
      const normRemoveUid = normalizeUserId(removeMemberUid);
      const normRemoveName = removeMemberName.toLowerCase();
      removedSquadMemberKeys.add(`${activeSquad.id}:${normRemoveUid}`);
      const nowIso = new Date().toISOString();
      squadActivities = [
        {
          id: `removed_${normRemoveUid}`,
          uid: removeMemberUid,
          displayName: removeMemberName || 'Removed Member',
          type: 'member_removed',
          status: 'removed',
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        ...squadActivities.filter(
          (a) => !(a?.type === 'member_removed' && normalizeUserId(a?.uid || '') === normRemoveUid)
        ),
      ];
      squadMembers = squadMembers.filter((m) => {
        const mUid = normalizeUserId(m?.uid || '');
        const mName = String(m?.displayName || '').trim().toLowerCase();
        return mUid !== normRemoveUid && (!normRemoveName || mName !== normRemoveName);
      });
      squadPresence = squadPresence.filter(
        (p) => normalizeUserId(p?.uid || '') !== normRemoveUid
      );
      squads = squads.map((s) =>
        s.id === activeSquad.id
          ? {
              ...s,
              memberUids: Array.isArray(s.memberUids)
                ? s.memberUids.filter((u) => normalizeUserId(u) !== normRemoveUid)
                : [],
            }
          : s
      );
      void removeMemberFromSquad(activeSquad.id, removeMemberUid, removeMemberName);
      populateSquadsPage();
      setStatus(`Removed ${removeMemberName || 'member'} from squad`);
      return;
    }

    if (target.id === 'btn-back-to-squad-view') {
      e.preventDefault();
      void selectFriendForStatsView(null);
      return;
    }

    if (target.id === 'btn-remove-friend') {
      e.preventDefault();
      const friendshipId = target.getAttribute('data-friendship-id');
      const friendName = target.getAttribute('data-friend-name') || 'Friend';
      if (!friendshipId) return;
      const myUid = getActiveAuthUid();
      friendships = friendships.filter((f) => f.id !== friendshipId);
      void selectFriendForStatsView(null);
      void declineOrRemoveFriendship(friendshipId, myUid);
      friendActionNotice = { type: 'success', text: `Removed ${friendName} from friends.` };
      populateSquadsPage();
      setStatus(`Removed ${friendName}`);
      return;
    }

    const selectFriendUidAttr = target.getAttribute('data-select-friend');
    if (selectFriendUidAttr) {
      e.preventDefault();
      void selectFriendForStatsView(selectFriendUidAttr);
      return;
    }

    const sendFriendTarget = target.getAttribute('data-send-friend-request');
    if (sendFriendTarget) {
      e.preventDefault();
      const friendName = target.getAttribute('data-friend-name') || '';
      void handleSendFriendRequest(sendFriendTarget, friendName);
      return;
    }

    const acceptFriendshipId = target.getAttribute('data-accept-friend-request');
    if (acceptFriendshipId) {
      e.preventDefault();
      const myUid = getActiveAuthUid();
      const myName = sanitizeTextInput(profile.name || '', 100);
      friendships = friendships.map((f) =>
        f.id === acceptFriendshipId
          ? {
              ...f,
              ...(myUid && myUid !== 'local_student'
                ? { recipientUid: myUid }
                : {}),
              ...(myName ? { recipientName: myName } : {}),
              status: 'accepted',
              updatedAt: new Date().toISOString(),
            }
          : f
      );
      void acceptFriendRequest(acceptFriendshipId, myUid, myName);
      friendActionNotice = { type: 'success', text: 'Friend request accepted!' };
      populateSquadsPage();
      setStatus('Friend request accepted');
      return;
    }

    const declineFriendshipId = target.getAttribute('data-decline-friend-request');
    if (declineFriendshipId) {
      e.preventDefault();
      const myUid = getActiveAuthUid();
      friendships = friendships.filter((f) => f.id !== declineFriendshipId);
      void declineOrRemoveFriendship(declineFriendshipId, myUid);
      friendActionNotice = null;
      populateSquadsPage();
      setStatus('Friend request removed');
      return;
    }
  });

  // --- Modal Form Submissions ---
  function bindDialogFormEvents() {
    const regCompleteModal = document.getElementById('modal-registration-complete');
    if (regCompleteModal && !boundElements.has(regCompleteModal)) {
      boundElements.add(regCompleteModal);
      regCompleteModal.addEventListener('close', () => {
        pendingVerificationCreds = null;
      });
    }

    const regCompleteSignInBtn = document.getElementById('btn-reg-complete-signin');
    bindOnce(regCompleteSignInBtn, 'click', () => {
      document.getElementById('modal-registration-complete')?.close();
      pendingVerificationCreds = null;
      document.getElementById('auth-login-password')?.focus({ preventScroll: true });
    });

    const regCompleteResendBtn = document.getElementById('btn-reg-complete-resend');
    bindOnce(regCompleteResendBtn, 'click', async () => {
      const statusEl = document.getElementById('reg-complete-status');
      const creds = pendingVerificationCreds;
      if (!creds || !creds.email || !creds.password || !auth) {
        if (statusEl) {
          statusEl.hidden = false;
          statusEl.className = 'notice-box notice-error';
          statusEl.textContent = 'Close this modal, enter your password on Sign In, and click "Resend Verification Email".';
        }
        return;
      }

      const rate = otpDispatchRateLimiter.consume(creds.email);
      if (!rate.allowed) {
        if (statusEl) {
          statusEl.hidden = false;
          statusEl.className = 'notice-box notice-error';
          statusEl.textContent = `Please wait ${rate.retryAfterSeconds}s before requesting another verification email.`;
        }
        return;
      }

      const origText = regCompleteResendBtn.textContent;
      regCompleteResendBtn.disabled = true;
      regCompleteResendBtn.textContent = 'Sending...';
      isEmailAuthPending = true;
      try {
        const cred = await withTimeout(
          signInWithEmailAndPassword(auth, creds.email, creds.password),
          10000,
          'Could not connect to authentication service.'
        );
        if (cred.user?.emailVerified) {
          await withTimeout(signOut(auth), 2000).catch(() => {});
          otpDispatchRateLimiter.reset(creds.email);
          if (statusEl) {
            statusEl.hidden = false;
            statusEl.className = 'notice-box notice-success';
            statusEl.textContent = 'Your email is already verified! Click "Go to Sign In" to continue.';
          }
          return;
        }
        await withTimeout(
          sendVerificationEmailSafe(cred.user),
          10000,
          'Could not send verification email in time.'
        );
        await withTimeout(signOut(auth), 2000).catch(() => {});
        if (statusEl) {
          statusEl.hidden = false;
          statusEl.className = 'notice-box notice-success';
          statusEl.textContent = `Verification email resent to ${creds.email}. Check your inbox (and spam folder).`;
        }
      } catch (err) {
        otpDispatchRateLimiter.reset(creds.email);
        await withTimeout(signOut(auth), 2000).catch(() => {});
        if (statusEl) {
          statusEl.hidden = false;
          statusEl.className = 'notice-box notice-error';
          statusEl.textContent =
            err instanceof Error
              ? err.message
              : 'Could not resend verification email. Please try again.';
        }
      } finally {
        isEmailAuthPending = false;
        regCompleteResendBtn.disabled = false;
        regCompleteResendBtn.textContent = origText;
      }
    });

    const createSquadForm = document.getElementById('form-create-squad');
    if (createSquadForm && !boundElements.has(createSquadForm)) {
      boundElements.add(createSquadForm);
      createSquadForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const nameInput = document.getElementById('squad-new-name');
        const descInput = document.getElementById('squad-new-description');
        const name = sanitizeTextInput(nameInput?.value, 80);
        const description = sanitizeTextInput(descInput?.value || '', 240);
        if (!name) return;

        const code = generateSquadCode();
        const squadId = `squad-${Date.now()}`;
        const uid = getActiveAuthUid();
        const newSquad = {
          id: squadId,
          name,
          description,
          weeklyGoalHours: 60,
          code,
          createdAt: new Date().toISOString(),
          createdBy: uid,
          creatorName: sanitizeTextInput(profile.name || 'Student', 100),
          memberCount: 1,
          memberUids: [uid],
        };

        try {
          if (db) {
            await setDoc(doc(db, 'squads', squadId), newSquad);
            await createSquadInvite({ code, squadId, createdBy: uid });
          }
          const weekMinutes = getWeekDaysSummary(studyLogs).weekTotalMinutes;
          const streak = calculateCurrentStreak(studyLogs, profile);
          const tasksThisWeek = countCompletedTasksThisWeek(assignments);
          const dailyMinutes = getWeeklyDailyMinutesMap(studyLogs);
          const subjectMinutes = getWeeklySubjectMinutesMap(studyLogs);
          const now = new Date().toISOString();
          const member = {
            uid,
            displayName: sanitizeTextInput(profile.name || 'Student', 100),
            color: '#3B77BC',
            elo: calculateElo(weekMinutes, tasksThisWeek, streak),
            minutesThisWeek: Math.min(10080, Math.max(0, weekMinutes)),
            tasksThisWeek: Math.min(10000, Math.max(0, tasksThisWeek)),
            currentStreak: Math.min(10000, Math.max(0, streak)),
            dailyMinutes,
            subjectMinutes,
            status: 'online',
            joinedAt: now,
            updatedAt: now,
          };
          await saveSquadMemberToCloud(squadId, member);
          await syncSquadToUserDoc(sessionEmail || profile.email, uid, squadId, true);
        } catch (err) {
          console.warn('Create squad cloud notice:', err);
        }

        squads = [newSquad, ...squads];
        activeSquadId = squadId;
        profile = {
          ...profile,
          activeSquadId: squadId,
          squadIds: Array.from(new Set([...(profile.squadIds || []), squadId])),
        };
        if (nameInput) nameInput.value = '';
        if (descInput) descInput.value = '';
        document.getElementById('modal-squad-create-join')?.close();
        void pushWorkstationToCloud();
        subscribeToSquadMembers(squadId);
        populateSquadsPage();
        setStatus(`Created Squad: ${name}`);
      });
    }

    const joinSquadForm = document.getElementById('form-join-squad');
    if (joinSquadForm && !boundElements.has(joinSquadForm)) {
      boundElements.add(joinSquadForm);
      joinSquadForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const codeInput = document.getElementById('squad-join-code');
        const code = sanitizeTextInput(codeInput?.value, 20)
          .replace(/[^A-Z0-9-]/gi, '')
          .toUpperCase();
        if (!code || !db) return;

        try {
          const foundSquad = await resolveSquadByInviteCode(code);
          if (!foundSquad) {
            alert(`No squad found with code "${code}".`);
            return;
          }
          const uid = getActiveAuthUid();
          const weekMinutes = getWeekDaysSummary(studyLogs).weekTotalMinutes;
          const streak = calculateCurrentStreak(studyLogs, profile);
          const tasksThisWeek = countCompletedTasksThisWeek(assignments);
          const dailyMinutes = getWeeklyDailyMinutesMap(studyLogs);
          const subjectMinutes = getWeeklySubjectMinutesMap(studyLogs);
          const now = new Date().toISOString();
          const member = {
            uid,
            displayName: sanitizeTextInput(profile.name || 'Student', 100),
            color: '#3B77BC',
            elo: calculateElo(weekMinutes, tasksThisWeek, streak),
            minutesThisWeek: Math.min(10080, Math.max(0, weekMinutes)),
            tasksThisWeek: Math.min(10000, Math.max(0, tasksThisWeek)),
            currentStreak: Math.min(10000, Math.max(0, streak)),
            dailyMinutes,
            subjectMinutes,
            status: 'online',
            joinedAt: now,
            updatedAt: now,
          };
          await joinSquadInCloud({ squadId: foundSquad.id, uid, member });
          await syncSquadToUserDoc(sessionEmail || profile.email, uid, foundSquad.id, true);

          if (!squads.some((s) => s.id === foundSquad.id)) {
            squads = [foundSquad, ...squads];
          }
          activeSquadId = foundSquad.id;
          profile = {
            ...profile,
            activeSquadId: foundSquad.id,
            squadIds: Array.from(new Set([...(profile.squadIds || []), foundSquad.id])),
          };
          if (codeInput) codeInput.value = '';
          document.getElementById('modal-squad-create-join')?.close();
          void pushWorkstationToCloud();
          subscribeToSquadMembers(foundSquad.id);
          populateSquadsPage();
          setStatus(`Joined Squad: ${foundSquad.name}`);
        } catch (err) {
          console.warn('Join squad error:', err);
          alert('Could not join squad. Check your internet connection.');
        }
      });
    }

    const adminSquadForm = document.getElementById('form-squad-admin');
    if (adminSquadForm && !boundElements.has(adminSquadForm)) {
      boundElements.add(adminSquadForm);
      adminSquadForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const activeSquad = squads.find((s) => s.id === activeSquadId) || squads[0];
        if (!activeSquad || !isCurrentUserSquadCreator(activeSquad)) return;

        const name = sanitizeTextInput(document.getElementById('admin-squad-name')?.value, 80);
        const description = sanitizeTextInput(
          document.getElementById('admin-squad-description')?.value || '',
          500
        );
        const weeklyGoalHours = Math.min(
          1000,
          Math.max(1, Number(document.getElementById('admin-squad-goal')?.value) || 60)
        );
        if (!name) return;

        squads = squads.map((s) =>
          s.id === activeSquad.id ? { ...s, name, description, weeklyGoalHours } : s
        );
        await updateSquadAdminDetails(activeSquad.id, { name, description, weeklyGoalHours });
        document.getElementById('modal-squad-admin')?.close();
        populateSquadsPage();
        setStatus(`Updated squad: ${name}`);
      });

      document.getElementById('btn-delete-squad-confirm')?.addEventListener('click', async () => {
        const activeSquad = squads.find((s) => s.id === activeSquadId) || squads[0];
        const myUid = getActiveAuthUid();
        if (!activeSquad || !isCurrentUserSquadCreator(activeSquad)) return;
        if (!window.confirm(`Delete squad "${activeSquad.name}" permanently?`)) return;

        const targetId = activeSquad.id;
        const targetCode = activeSquad.code || '';
        squads = squads.filter((s) => s.id !== targetId);
        const nextActive = squads[0]?.id || null;
        activeSquadId = nextActive;
        profile = {
          ...profile,
          activeSquadId: nextActive || null,
          squadIds: (profile.squadIds || []).filter((id) => id !== targetId),
        };
        await deleteSquadCompletely(
          targetId,
          sessionEmail || profile.email,
          myUid,
          nextActive,
          targetCode
        );
        document.getElementById('modal-squad-admin')?.close();
        void pushWorkstationToCloud();
        if (nextActive) {
          subscribeToSquadMembers(nextActive);
        } else {
          cleanupSquadListeners();
          squadMembers = [];
          squadPresence = [];
          squadActivities = [];
        }
        populateSquadsPage();
        setStatus('Squad deleted');
      });
    }

    const goLiveForm = document.getElementById('form-go-live');
    if (goLiveForm && !boundElements.has(goLiveForm)) {
      boundElements.add(goLiveForm);
      goLiveForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const subject = sanitizeTextInput(
          document.getElementById('live-study-subject')?.value,
          120
        );
        if (!subject) return;
        document.getElementById('modal-go-live')?.close();
        await startLiveStudySession(subject);
      });
    }

    const squadNoteForm = document.getElementById('form-squad-note');
    if (squadNoteForm && !boundElements.has(squadNoteForm)) {
      boundElements.add(squadNoteForm);
      squadNoteForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const activeSquad = squads.find((s) => s.id === activeSquadId) || squads[0];
        if (!activeSquad) return;

        const text = sanitizeTextInput(document.getElementById('squad-note-text')?.value, 240);
        const courseName = sanitizeTextInput(
          document.getElementById('squad-note-course')?.value || '',
          120
        );
        const rawUrl = (document.getElementById('squad-note-url')?.value || '').trim();
        const safeUrl = rawUrl ? sanitizeResourceUrl(rawUrl) || '' : '';
        if (!text) return;

        const myUid = getActiveAuthUid();
        const myName = sanitizeTextInput(profile.name || 'Student', 100);
        const note = await addSquadFeedNote(activeSquad.id, {
          uid: myUid,
          displayName: myName,
          text,
          courseName,
          url: safeUrl,
        });
        if (note && !squadActivities.some((a) => a.id === note.id)) {
          squadActivities = [note, ...squadActivities];
        }
        document.getElementById('modal-squad-note')?.close();
        populateSquadsPage();
        setStatus('Added note to Squad Feed');
      });
    }

    const groupSessionForm = document.getElementById('form-group-session');
    if (groupSessionForm && !boundElements.has(groupSessionForm)) {
      boundElements.add(groupSessionForm);
      groupSessionForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const activeSquad = squads.find((s) => s.id === activeSquadId) || squads[0];
        if (!activeSquad) return;

        const location = sanitizeTextInput(
          document.getElementById('group-session-location')?.value,
          120
        );
        const dateTimeText = sanitizeTextInput(
          document.getElementById('group-session-datetime')?.value,
          120
        );
        if (!location || !dateTimeText) return;

        const prevSession = activeSquad.nextSession || {};
        const nextSession = {
          title: location,
          when: dateTimeText,
          attendees: Array.isArray(prevSession.attendees) ? prevSession.attendees : [],
          attendeeUids: Array.isArray(prevSession.attendeeUids) ? prevSession.attendeeUids : [],
        };
        squads = squads.map((s) => (s.id === activeSquad.id ? { ...s, nextSession } : s));
        await updateSquadNextSession(activeSquad.id, nextSession);
        document.getElementById('modal-group-session')?.close();
        populateSquadsPage();
        setStatus('Updated next group session');
      });
    }

    const courseForm = document.getElementById('form-course');
    if (courseForm && !boundElements.has(courseForm)) {
      boundElements.add(courseForm);
      courseForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const id = sanitizeTextInput(document.getElementById('course-id').value, 80);
        const sanitized = sanitizeCourseItem({
          id: id || `course-${Date.now()}`,
          title: document.getElementById('course-title').value,
          status: document.getElementById('course-status').value,
          cfu: document.getElementById('course-cfu').value,
          year: document.getElementById('course-year').value,
          semester: document.getElementById('course-semester').value,
          email: document.getElementById('course-email').value,
          officeHours: document.getElementById('course-office').value,
          notes: document.getElementById('course-notes').value,
        });

        if (!sanitized) return;

        if (id) {
          courses = courses.map((c) => (c.id === id ? { ...c, ...sanitized } : c));
          setStatus(`Updated course: ${sanitized.title}`);
        } else {
          courses = [sanitized, ...courses];
          setStatus(`Added course: ${sanitized.title}`);
        }

        document.getElementById('modal-course')?.close();
        void pushWorkstationToCloud();
        populateCurrentPageData();
      });

      document.getElementById('btn-delete-course')?.addEventListener('click', () => {
        const id = sanitizeTextInput(document.getElementById('course-id').value, 80);
        if (!id) return;
        courses = courses.filter((c) => c.id !== id);
        document.getElementById('modal-course')?.close();
        void pushWorkstationToCloud();
        populateCurrentPageData();
        setStatus('Course deleted');
      });
    }

    const logForm = document.getElementById('form-log');
    if (logForm && !boundElements.has(logForm)) {
      boundElements.add(logForm);
      logForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const rawSubject = sanitizeTextInput(document.getElementById('log-subject').value, 120);
        const date = document.getElementById('log-date').value;
        const durationMinutes = parseInt(document.getElementById('log-minutes')?.value, 10) || 0;
        if (!rawSubject || !date) return;

        if (durationMinutes < 5) {
          const preview = document.getElementById('log-duration-preview');
          if (preview) {
            preview.textContent = 'Minimum duration is 5 minutes';
            preview.classList.remove('log-duration-preview-positive');
            preview.classList.add('log-duration-preview-error');
          }
          return;
        }

        const matchedCourse = courses.find(
          (c) => c.title.toLowerCase() === rawSubject.toLowerCase()
        );
        const newLog = sanitizeStudyLogItem({
          id: `log-${Date.now()}`,
          courseId: matchedCourse?.id,
          courseName: matchedCourse ? matchedCourse.title : rawSubject,
          durationMinutes,
          date,
          notes: document.getElementById('log-notes').value,
          rating: 5,
          tag: document.getElementById('log-tag').value,
          timestamp: Date.now(),
        });

        if (!newLog) return;

        studyLogs = [newLog, ...studyLogs];
        const addedWeekKey = getWeekKeyForDate(newLog.date);
        if (addedWeekKey) {
          dashSelectedWeekKey = addedWeekKey;
        }

        const xpGained = Math.max(20, Math.round(newLog.durationMinutes * 2));
        const currentStreak = calculateCurrentStreak(studyLogs, profile);
        const weekMinutes = getWeekDaysSummary(studyLogs).weekTotalMinutes;
        profile = {
          ...profile,
          xp: (profile.xp || 0) + xpGained,
          currentStreak,
          minutesStudiedThisWeek: weekMinutes,
          lastActiveDate: newLog.date || getLocalDateString(),
        };

        document.getElementById('modal-log')?.close();
        void pushWorkstationToCloud();
        void syncUserSquadTelemetry();
        populateCurrentPageData();
        setStatus(
          `Added session log: ${newLog.courseName} (${formatStudyDuration(newLog.durationMinutes)})`
        );
      });
    }

    const logModal = document.getElementById('modal-log');
    if (logModal && !boundElements.has(logModal)) {
      boundElements.add(logModal);

      logModal.addEventListener('click', (e) => {
        const tab = e.target.closest?.('.log-time-tab');
        if (tab) {
          e.preventDefault();
          const mode = tab.getAttribute('data-time-mode');
          if (mode) setLogTimeMode(mode);
        }
      });

      const minutesInput = document.getElementById('log-minutes-input');
      const handleMinutesChange = () => {
        const val = Math.min(720, Math.max(0, parseInt(minutesInput?.value, 10) || 0));
        updateLogDurationPreview(val);
      };
      minutesInput?.addEventListener('input', handleMinutesChange);
      minutesInput?.addEventListener('change', handleMinutesChange);

      const hoursInput = document.getElementById('log-hours');
      const subminutesInput = document.getElementById('log-subminutes');
      const handleHoursMinutesChange = () => {
        const total = calculateDurationFromHoursMinutes(hoursInput?.value, subminutesInput?.value);
        updateLogDurationPreview(total);
      };
      hoursInput?.addEventListener('input', handleHoursMinutesChange);
      hoursInput?.addEventListener('change', handleHoursMinutesChange);
      subminutesInput?.addEventListener('input', handleHoursMinutesChange);
      subminutesInput?.addEventListener('change', handleHoursMinutesChange);

      const startTimeInput = document.getElementById('log-start-time');
      const endTimeInput = document.getElementById('log-end-time');
      const handleRangeChange = () => {
        const start = startTimeInput?.value;
        const end = endTimeInput?.value;
        if (!start || !end) {
          updateLogDurationPreview(0);
          return;
        }
        const diff = calculateDurationFromRange(start, end);
        if (diff > 0) {
          updateLogDurationPreview(diff);
        } else {
          updateLogDurationPreview(0);
        }
      };
      startTimeInput?.addEventListener('input', handleRangeChange);
      startTimeInput?.addEventListener('change', handleRangeChange);
      endTimeInput?.addEventListener('input', handleRangeChange);
      endTimeInput?.addEventListener('change', handleRangeChange);
    }

    const resourceForm = document.getElementById('form-resource');
    if (resourceForm && !boundElements.has(resourceForm)) {
      boundElements.add(resourceForm);
      resourceForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const title = sanitizeTextInput(document.getElementById('resource-title').value, 200);
        const rawUrl = document.getElementById('resource-url').value.trim();
        const category = sanitizeTextInput(document.getElementById('resource-category').value, 64);

        const safeUrl = sanitizeResourceUrl(rawUrl);
        if (!title || !safeUrl) {
          alert('Please enter a valid title and http:// or https:// resource URL.');
          return;
        }

        const newRes = {
          id: `res-${Date.now()}`,
          title,
          url: safeUrl,
          category: category || 'Portal',
          createdAt: Date.now(),
        };

        resourceLinks = [...resourceLinks, newRes];
        document.getElementById('modal-resource')?.close();
        void pushWorkstationToCloud();
        populateCurrentPageData();
        setStatus(`Added resource: ${title}`);
      });
    }

    const goalForm = document.getElementById('form-goal');
    if (goalForm && !boundElements.has(goalForm)) {
      boundElements.add(goalForm);

      document
        .getElementById('goal-type')
        ?.addEventListener('change', () => syncGoalModalFields());

      goalForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const id = sanitizeTextInput(document.getElementById('goal-id')?.value, 80);
        const title = sanitizeTextInput(document.getElementById('goal-title')?.value, 150);
        const goalType = document.getElementById('goal-type')?.value || 'skill';
        const selectedCourse = sanitizeTextInput(
          document.getElementById('goal-course')?.value,
          60
        );
        const tag = goalType === 'course' && selectedCourse ? selectedCourse : 'Skill';
        const completed = Boolean(document.getElementById('goal-completed')?.checked);

        if (!title) return;

        checklist = upsertGoalItem(checklist, {
          id: id || `goal-${Date.now()}`,
          title,
          tag,
          completed,
        });

        document.getElementById('modal-goal')?.close();
        void pushWorkstationToCloud();
        populateCurrentPageData();
        setStatus(id ? `Updated goal: ${title}` : `Added goal: ${title}`);
      });

      document.getElementById('btn-delete-goal')?.addEventListener('click', () => {
        const id = sanitizeTextInput(document.getElementById('goal-id')?.value, 80);
        if (!id) return;
        checklist = deleteGoalItem(checklist, id);
        document.getElementById('modal-goal')?.close();
        void pushWorkstationToCloud();
        populateCurrentPageData();
        setStatus('Goal deleted');
      });
    }

    const assignmentForm = document.getElementById('form-assignment');
    if (assignmentForm && !boundElements.has(assignmentForm)) {
      boundElements.add(assignmentForm);

      document
        .getElementById('assignment-type')
        ?.addEventListener('change', () => syncAssignmentModalFields());
      document
        .getElementById('assignment-grade')
        ?.addEventListener('input', () => syncAssignmentModalFields());
      document
        .getElementById('assignment-esonero1')
        ?.addEventListener('input', () => syncAssignmentModalFields());
      document
        .getElementById('assignment-esonero2')
        ?.addEventListener('input', () => syncAssignmentModalFields());

      assignmentForm.addEventListener('submit', (e) => {
        e.preventDefault();
        syncAssignmentModalFields();
        if (!assignmentForm.reportValidity()) return;

        const id = sanitizeTextInput(document.getElementById('assignment-id').value, 80);
        const existingItem = id ? assignments.find((a) => a.id === id) : null;
        const courseName = sanitizeTextInput(
          document.getElementById('assignment-course').value,
          120
        );
        const type = normalizeAssignmentType(document.getElementById('assignment-type').value);
        const dueDate = document.getElementById('assignment-due').value;
        const isCompleted = Boolean(document.getElementById('assignment-completed')?.checked);
        const status = isCompleted ? 'completed' : 'todo';
        const gradeRaw = document.getElementById('assignment-grade').value.trim();
        const es1Raw = document.getElementById('assignment-esonero1').value.trim();
        const es2Raw = document.getElementById('assignment-esonero2').value.trim();

        if (!courseName || !dueDate) return;

        const system = getActiveGradingSystem();
        let grade = undefined;
        let examParts = undefined;

        if (type === 'Midterm') {
          if (es1Raw !== '' || es2Raw !== '') {
            const p1 = parseGradeInput(es1Raw, system);
            const p2 = parseGradeInput(es2Raw, system);
            const g1 = p1.valid && !p1.isEmpty ? p1.value : undefined;
            const g2 = p2.valid && !p2.isEmpty ? p2.value : undefined;
            examParts = [
              { label: system.midtermPartLabels[0], grade: g1 },
              { label: system.midtermPartLabels[1], grade: g2 },
            ];
          }
        } else if (gradeRaw !== '') {
          const parsedGrade = parseGradeInput(gradeRaw, system);
          grade = parsedGrade.valid && !parsedGrade.isEmpty ? parsedGrade.value : undefined;
        }

        const derivedTitle =
          sanitizeTextInput(existingItem?.title, 150) ||
          sanitizeTextInput(`${courseName} ${type}`, 150);

        const sanitizedAsg = sanitizeAssignmentItem(
          {
            id: id || `asg-${Date.now()}`,
            title: derivedTitle,
            courseName,
            type,
            dueDate,
            status,
            grade,
            examParts,
            notes: existingItem?.notes || '',
            completedAt:
              status === 'completed' ? existingItem?.completedAt || Date.now() : undefined,
          },
          { gradingSystem: system, clampOutOfRange: false }
        );

        if (!sanitizedAsg) return;

        if (id) {
          assignments = assignments.map((a) => (a.id === id ? sanitizedAsg : a));
          setStatus(`Updated: ${sanitizedAsg.courseName}`);
        } else {
          assignments = [sanitizedAsg, ...assignments];
          setStatus(`Added: ${sanitizedAsg.courseName}`);
        }

        document.getElementById('modal-assignment')?.close();
        void pushWorkstationToCloud();
        void syncUserSquadTelemetry();
        populateCurrentPageData();
      });

      document.getElementById('btn-delete-assignment')?.addEventListener('click', () => {
        const id = sanitizeTextInput(document.getElementById('assignment-id').value, 80);
        if (!id) return;
        assignments = assignments.filter((a) => a.id !== id);
        document.getElementById('modal-assignment')?.close();
        void pushWorkstationToCloud();
        void syncUserSquadTelemetry();
        populateCurrentPageData();
        setStatus('Deleted item');
      });
    }
  }

  // --- Firebase Auth Listener & Browser History Navigation ---
  if (auth) {
    onAuthStateChanged(auth, async (user) => {
      if (isEmailAuthPending || isLoggingOut) return;
      if (user?.uid && user?.email) {
        if (!user.emailVerified) {
          cleanupAllRealtimeListeners();
          clearLocalWorkspaceStorage();
          sessionUid = '';
          sessionEmail = null;
          isAuthenticated = false;
          showLoginResendVerification = true;
          authNotice = {
            type: 'error',
            scope: 'login',
            text: 'Please verify your email address before signing in. Check your inbox (and spam folder) for the verification link.',
          };
          await withTimeout(signOut(auth), 2000).catch(() => {});
          void loadAndRenderPage('login', true);
          return;
        }

        const cleanEmail = user.email.trim().toLowerCase();
        const wasUnauthenticated = !isAuthenticated || sessionUid !== user.uid;
        sessionUid = normalizeUserId(user.uid);
        sessionEmail = cleanEmail;
        isAuthenticated = true;
        showLoginResendVerification = false;
        try {
          localStorage.setItem(`${STORAGE_KEY}_session_email`, cleanEmail);
        } catch {}

        setupRealtimeFirestoreSync();
        const currentRoute = getRouteFromLocation();
        if (wasUnauthenticated && currentRoute === 'squads') {
          void loadUserSquads();
        }
        void loadAndRenderPage(currentRoute, false);

        if (db && !migratedUidsThisSession.has(sessionUid)) {
          migratedUidsThisSession.add(sessionUid);
          void runOneTimeLegacyMigration({
            authUser: user,
            profile,
            courses,
            studyLogs,
            assignments,
            dbInstance: db,
          }).catch(() => {});
        }
      } else if (!user) {
        cleanupAllRealtimeListeners();
        sessionUid = '';
        if (db && isAuthenticated) {
          clearLocalWorkspaceStorage();
          sessionEmail = null;
          isAuthenticated = false;
          squads = [];
          friendships = [];
          authNotice = {
            type: 'error',
            scope: 'login',
            text: 'Your session expired or was signed out. Please sign in with your password (or select Forgot password? if you previously used Google Sign-In).',
          };
          void loadAndRenderPage('login', true);
        }
      }
    });
  }

  document.addEventListener('keydown', (e) => {
    const rawTarget = e.target;
    if (
      (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End') &&
      rawTarget &&
      typeof rawTarget.closest === 'function'
    ) {
      const tab = rawTarget.closest('[role="tablist"] [role="tab"]');
      const tablist = tab?.closest('[role="tablist"]');
      if (tab && tablist) {
        const tabs = Array.from(tablist.querySelectorAll('[role="tab"]:not([disabled])'));
        const idx = tabs.indexOf(tab);
        if (idx !== -1 && tabs.length > 1) {
          e.preventDefault();
          let nextIdx = idx;
          if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
          else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
          else if (e.key === 'Home') nextIdx = 0;
          else if (e.key === 'End') nextIdx = tabs.length - 1;
          const nextTab = tabs[nextIdx];
          if (nextTab) {
            nextTab.focus();
            nextTab.click();
          }
          return;
        }
      }
    }

    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (window.innerWidth > 720) return;
    if (!rawTarget || typeof rawTarget.closest !== 'function') return;
    if (rawTarget.closest('a, button, input, select, textarea')) return;
    const row = rawTarget.closest('tr[data-toggle-assignment-row]');
    if (!row) return;
    const rowId = row.getAttribute('data-toggle-assignment-row');
    if (!rowId) return;
    if (e.key === ' ') e.preventDefault();
    toggleAssignmentDetailRow(rowId);
  });

  window.addEventListener('popstate', () => {
    const nextDashQuery = parseDashboardQueryParams(window.location.search);
    dashCourseStatusFilter = nextDashQuery.courseStatus;
    dashResourceNotesTab = nextDashQuery.panel;
    void loadAndRenderPage(getRouteFromLocation(), false);
  });

  window.addEventListener('hashchange', () => {
    if (document.getElementById('app-main')?.getAttribute('data-page') === 'login') {
      populateLoginPage();
    }
  });

  let resizeRafId = null;
  window.addEventListener('resize', () => {
    if (resizeRafId !== null) return;
    resizeRafId = window.requestAnimationFrame(() => {
      resizeRafId = null;
      if (window.innerWidth > 720 && expandedAssignmentIds.size > 0) {
        expandedAssignmentIds.clear();
        if (document.getElementById('app-main')?.getAttribute('data-page') === 'assignments') {
          populateAssignmentsPage();
        }
      }
      updateScrollableTablesMaxHeight();
    });
  });

  const handleInstantWakeSync = () => {
    if (!isAuthenticated) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    if (hasPendingLocalSync() && lastLocalMutationAt > 0) {
      void pushWorkstationToCloud();
    } else {
      void pullWorkstationFromCloud();
    }
  };

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      lastHiddenAtMs = Date.now();
      return;
    }
    if (document.visibilityState === 'visible') {
      checkAssignmentsDailyRollover();
      if (isAuthenticated && lastHiddenAtMs > 0 && Date.now() - lastHiddenAtMs > 15000) {
        setupRealtimeFirestoreSync(true);
      }
      handleInstantWakeSync();
    }
  });

  window.addEventListener('focus', () => {
    checkAssignmentsDailyRollover();
    handleInstantWakeSync();
  });

  if (!assignmentsDailyInterval) {
    assignmentsDailyInterval = window.setInterval(() => {
      checkAssignmentsDailyRollover();
    }, 60000);
  }

  window.addEventListener('offline', () => {
    renderSyncStatus();
  });

  window.addEventListener('online', () => {
    renderSyncStatus();
    setupRealtimeFirestoreSync(true);
    if (hasPendingLocalSync()) {
      void pushWorkstationToCloud();
    } else {
      void pullWorkstationFromCloud({ force: true });
    }
  });

  window.addEventListener('storage', (e) => {
    if (e.key === THEME_STORAGE_KEY) {
      applyTheme(resolveEffectiveTheme(getStoredThemePreference(), getSystemPrefersDark()));
      return;
    }
    if (e.key === SPACING_STORAGE_KEY) {
      applySpacing(getStoredSpacingPreference());
      return;
    }
    if (e.key === FONT_FAMILY_STORAGE_KEY) {
      applyFontFamily(getStoredFontFamilyPreference());
      return;
    }
    if (e.key === FONT_SIZE_STORAGE_KEY) {
      applyFontSize(getStoredFontSizePreference());
      return;
    }
    if (e.key === FRIENDSHIPS_STORAGE_KEY || e.key === 'unisphere_workspace_friendships_v1') {
      const myUid = getActiveAuthUid();
      void subscribeToUserFriendships(myUid);
      return;
    }
    if (!e.key || !e.key.startsWith(STORAGE_KEY)) return;
    try {
      if (e.key === `${STORAGE_KEY}_logs` && e.newValue) {
        studyLogs = sanitizeStudyLogList(JSON.parse(e.newValue));
      } else if (e.key === `${STORAGE_KEY}_courses` && e.newValue) {
        courses = sanitizeCourseList(JSON.parse(e.newValue));
      } else if (e.key === `${STORAGE_KEY}_assignments` && e.newValue) {
        assignments = sanitizeAssignmentList(JSON.parse(e.newValue), getActiveGradingSystem());
      } else if (e.key === `${STORAGE_KEY}_profile` && e.newValue) {
        profile = sanitizeUserProfile(JSON.parse(e.newValue), profile, sessionEmail);
      } else if (e.key === `${STORAGE_KEY}_quick_notes` && e.newValue !== null) {
        quickNotes = sanitizeTextInput(e.newValue, 5000, true);
      } else if (e.key === `${STORAGE_KEY}_checklist` && e.newValue !== null) {
        checklist = normalizeGoalsList(e.newValue);
      } else if (e.key === `${STORAGE_KEY}_resource_links` && e.newValue) {
        resourceLinks = sanitizeResourceLinksList(JSON.parse(e.newValue));
      }
      populateCurrentPageData();
    } catch {}
  });

  const colorSchemeMedia =
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-color-scheme: dark)')
      : null;
  if (colorSchemeMedia && typeof colorSchemeMedia.addEventListener === 'function') {
    colorSchemeMedia.addEventListener('change', (e) => {
      if (getStoredThemePreference() === null) {
        applyTheme(resolveEffectiveTheme(null, Boolean(e.matches)));
      }
    });
  }

  // Initial startup
  applyTheme(resolveEffectiveTheme(getStoredThemePreference(), getSystemPrefersDark()));
  applySpacing(getStoredSpacingPreference());
  applyFontFamily(getStoredFontFamilyPreference());
  applyFontSize(getStoredFontSizePreference());
  bindDialogFormEvents();
  setupRealtimeFirestoreSync();
  setStatus('Ready');
  void loadAndRenderPage(getRouteFromLocation(), false, { replaceHistory: !isAuthenticated });
}
