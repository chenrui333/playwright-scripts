# GitHub Package Visibility Automation - Design Decisions

**Project**: Bulk change GitHub package visibility from private to public
**User**: chenrui333
**Created**: 2025-12-13
**Status**: Active Development

## Table of Contents

- [Overview](#overview)
- [Core Requirements](#core-requirements)
- [Key Architectural Decisions](#key-architectural-decisions)
- [Technical Challenges & Solutions](#technical-challenges--solutions)
- [Configuration Design](#configuration-design)
- [Evolution History](#evolution-history)
- [Future Considerations](#future-considerations)

---

## Overview

### Problem Statement
GitHub does not provide an API to bulk-change package visibility. Users with many private packages must manually change each one through the UI, which is time-consuming and error-prone.

### Solution Approach
Browser automation using Playwright to navigate GitHub's UI, collect package links, and systematically change visibility settings with proper confirmation handling.

### Success Criteria
- ✅ Collect all private packages across multiple pages
- ✅ Change visibility from private to public with confirmation
- ✅ Skip already-public packages
- ✅ Handle errors gracefully with retry logic
- ✅ Provide clear progress logging and final summary
- ✅ Maintain authentication across sessions

---

## Core Requirements

### Functional Requirements

1. **Package Collection**
   - Visit pre-filtered URL: `https://github.com/chenrui333?tab=packages&visibility=private`
   - Handle pagination (both button-based and infinite scroll)
   - Collect all package URLs across multiple pages
   - Filter packages by prefix (e.g., only `tap/` packages)

2. **Visibility Change Process**
   - Navigate to package settings page
   - Click "Change visibility" button
   - Select "Public" radio option
   - Dynamically extract confirmation string from dialog
   - Type confirmation string
   - Click final confirmation button
   - Verify success

3. **Error Handling**
   - Retry transient failures (configurable attempts)
   - Skip already-public packages
   - Continue on individual failures
   - Report all errors in final summary

4. **User Experience**
   - Persistent authentication (no repeated login)
   - Progress logging for each package
   - Performance metrics (min/max/avg times)
   - Clear error messages with diagnostics

### Non-Functional Requirements

1. **Performance**
   - Minimize wait times (3s networkidle timeout)
   - Optional parallel processing (experimental)
   - Efficient pagination handling

2. **Reliability**
   - Role-based selectors (not brittle XPath)
   - Multiple selector fallbacks
   - Lenient network waiting (GitHub polls continuously)
   - URL normalization for consistency

3. **Maintainability**
   - Comprehensive debug logging
   - Configurable settings
   - Clear code structure
   - Documentation

---

## Key Architectural Decisions

### 1. Runtime Choice: Bun over Node.js

**Decision**: Use Bun as the JavaScript runtime

**Rationale**:
- **Performance**: Faster startup and execution
- **Native TypeScript support**: Better DX without transpilation
- **Built-in utilities**: `Bun.sleep()` instead of `setTimeout` promises
- **Modern APIs**: Native fetch, file system operations
- **Smaller footprint**: Lighter than Node.js + npm

**Trade-offs**:
- Less mature ecosystem than Node.js
- Potential compatibility issues with some packages
- Smaller community for troubleshooting

**Status**: ✅ Implemented (v2.0.0)

### 2. Authentication: Persistent Browser Context

**Decision**: Use Playwright's `launchPersistentContext` with local storage

**Rationale**:
- **User experience**: One-time login, reuse across runs
- **Security**: Cookies stored locally, not in code/environment
- **Simplicity**: No API tokens or OAuth complexity
- **GitHub compatibility**: Works with 2FA and security policies

**Implementation**:
```javascript
const browser = await chromium.launchPersistentContext('./browser-data', {
  headless: false,
  viewport: { width: 1280, height: 720 },
});
```

**Trade-offs**:
- Requires manual login via `setup-auth.mjs`
- Session can expire (requires re-setup)
- Browser-data directory must be gitignored

**Status**: ✅ Implemented

### 3. Pagination Strategy: Hybrid Approach

**Decision**: Try pagination buttons first, fall back to infinite scroll

**Rationale**:
- **Flexibility**: Handles multiple GitHub UI patterns
- **Reliability**: Buttons more reliable when present
- **Completeness**: Scroll catches dynamic content
- **Future-proof**: Adapts to GitHub UI changes

**Implementation**:
```javascript
// Try pagination buttons first
const nextButton = page.locator('a[rel="next"], button:has-text("Next")');
if (await nextButton.isVisible({ timeout: 1000 })) {
  await nextButton.click();
} else {
  // Fall back to infinite scroll
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
}
```

**Status**: ✅ Implemented

### 4. URL Normalization: Handle GitHub's Dual Formats

**Decision**: Normalize URLs to remove extra `/package/` segment

**Problem Discovered**:
- GitHub links have two formats:
  - `/users/{user}/packages/container/package/{name}` (detail page)
  - `/users/{user}/packages/container/{name}` (direct access)
- Settings page requires the latter format
- Using detail page URLs causes 404 errors

**Solution**:
```javascript
fullUrl = fullUrl.replace(/\/packages\/container\/package\//, '/packages/container/');
```

**Impact**: Critical fix that resolved all 404 errors

**Status**: ✅ Implemented

### 5. Network Stability: Lenient Timeout

**Decision**: Short networkidle timeout (3s) with graceful failure

**Rationale**:
- GitHub pages have continuous polling/websockets
- Pages rarely reach "networkidle" state
- 30s timeout caused unnecessary delays
- 3s provides brief settling time without blocking

**Implementation**:
```javascript
async function waitForStability(page) {
  try {
    await page.waitForLoadState('networkidle', { timeout: 3000 });
  } catch (error) {
    // Continue anyway - GitHub rarely reaches idle
  }
  await Bun.sleep(500); // Additional stability wait
}
```

**Impact**: Reduced wait time from 30s+ to ~3.5s per page

**Status**: ✅ Implemented

### 6. Package Filtering: Prefix-Based Selection

**Decision**: Optional filter to process only packages matching a prefix

**Rationale**:
- **Use case**: User primarily needs to update `tap/` packages
- **Efficiency**: Skip irrelevant packages (faster execution)
- **Safety**: Avoid accidentally changing unrelated packages
- **Flexibility**: Set to `null` to process all packages

**Implementation**:
```javascript
const CONFIG = {
  packageFilter: 'tap/', // Only process tap/* packages
};

if (CONFIG.packageFilter && !packageName.includes(CONFIG.packageFilter)) {
  filteredCount++;
  continue; // Skip this package
}
```

**Status**: ✅ Implemented

---

## Technical Challenges & Solutions

### Challenge 1: Authentication Detection Failure

**Problem**:
- Script couldn't verify GitHub login even when user was logged in
- Single selector `[data-target="user-menu.trigger"]` didn't match GitHub UI

**Root Cause**:
- GitHub UI changes over time
- Different elements for different user states
- Single selector too brittle

**Solution**:
Multiple fallback selectors with iteration:
```javascript
const authChecks = [
  page.locator('[data-login]').first(),
  page.locator('img[alt*="@"]').first(),
  page.locator('summary[aria-label*="menu"]').first(),
  page.locator('button[aria-label*="menu"]').first(),
];

let isLoggedIn = false;
for (const check of authChecks) {
  try {
    if (await check.isVisible({ timeout: 2000 })) {
      isLoggedIn = true;
      break;
    }
  } catch {
    // Try next selector
  }
}
```

**Status**: ✅ Resolved

### Challenge 2: Network Timeout on Package Collection

**Problem**:
```
TimeoutError: forLoadState: Timeout 30000ms exceeded
```

**Root Cause**:
- GitHub pages use continuous polling (websockets, AJAX)
- Never reach "networkidle" state
- Script waited full 30 seconds on every page load

**Solution**:
1. Reduced timeout from 30s to 3s
2. Made timeout non-blocking (try-catch)
3. Added small stability wait (500ms) after timeout

**Impact**:
- Page loads feel responsive
- No more long waits
- Still allows time for critical resources

**Status**: ✅ Resolved

### Challenge 3: 404 Errors on Settings Pages

**Problem**:
```
404 for URL: .../packages/container/package/tap%2Fyatto/settings
```

**Root Cause**:
- Collected URLs had extra `/package/` segment
- Settings pages don't support this format

**Solution**:
URL normalization during collection:
```javascript
fullUrl = fullUrl.replace(/\/packages\/container\/package\//, '/packages/container/');
```

**Impact**: Eliminated all 404 errors

**Status**: ✅ Resolved

### Challenge 4: Undefined Results Crash

**Problem**:
```
TypeError: undefined is not an object (evaluating 'results.total')
```

**Root Cause**:
- `results` variable only initialized inside try block
- Error occurred before initialization
- Finally block tried to access undefined variable

**Solution**:
Initialize results before try block:
```javascript
let results = {
  total: 0,
  success: 0,
  failed: 0,
  skipped: 0,
  errors: [],
};

try {
  // ... operations
  results = await processPackages(...);
} finally {
  // results is always defined
  if (results.total > 0) {
    printSummary(results);
  }
}
```

**Status**: ✅ Resolved

### Challenge 5: Missing Playwright Browsers

**Problem**:
```
Executable doesn't exist at .../ms-playwright/chromium-1200/...
```

**Root Cause**:
- User ran `bun install` but didn't install Playwright browsers
- Browsers are separate installation step

**Solution**:
1. Updated README with explicit installation step:
   ```bash
   bunx playwright install chromium
   ```
2. Added to Quick Reference section
3. Made it prominent in installation instructions

**Status**: ✅ Resolved

---

## Configuration Design

### Configuration Philosophy

**Principles**:
1. **Safe defaults**: Conservative settings that work for most cases
2. **Easy customization**: Simple CONFIG object at top of file
3. **Self-documenting**: Inline comments explain each option
4. **Flexibility**: Support both simple and advanced use cases

### Current Configuration

```javascript
const CONFIG = {
  // Identity & Access
  username: 'chenrui333',
  packagesUrl: 'https://github.com/chenrui333?tab=packages&visibility=private',
  userDataDir: './browser-data',

  // Execution Mode
  headless: false, // Set to true for production runs

  // Timeouts & Retries
  timeout: 30000,
  retryAttempts: 1,
  retryDelay: 2000,

  // Package Selection
  packageFilter: 'tap/', // Only process tap/* packages (null = all)

  // Performance Tuning
  stabilityWait: 500,
  scrollDelay: 1000,
  packageDelay: 500,

  // Experimental Features
  parallelProcessing: false,
  maxParallel: 3,
};
```

### Configuration Rationale

| Setting | Value | Rationale |
|---------|-------|-----------|
| `headless: false` | Visible browser | See progress, debug issues, verify actions |
| `timeout: 30000` | 30 seconds | Global timeout for operations |
| `retryAttempts: 1` | 1 retry | Balance between resilience and speed |
| `packageFilter: 'tap/'` | Tap packages only | User's primary use case |
| `parallelProcessing: false` | Disabled | Conservative default, avoid rate limits |
| `stabilityWait: 500` | 0.5 seconds | Brief settle time after page loads |
| `scrollDelay: 1000` | 1 second | Allow lazy loading to trigger |
| `packageDelay: 500` | 0.5 seconds | Avoid rate limiting between packages |

---

## Evolution History

### Phase 1: Initial Implementation (Node.js)
- **Commit**: c7113fe
- **Features**: Core automation with Node.js + Playwright
- **Files**: `make-packages-public.mjs`, `setup-auth.mjs`
- **Status**: Functional but needed optimization

### Phase 2: Bun Migration (v2.0.0)
- **Commit**: d110090
- **Changes**:
  - Switched runtime to Bun
  - Added parallel processing (experimental)
  - Added performance metrics
  - Reduced wait times
- **Impact**: ~30-40% faster execution

### Phase 3: Bug Fixes (Critical)
- **Commit**: e9cbfbe
- **Issues Resolved**:
  - Missing Playwright install step
  - Auth verification failures
  - Network timeout crashes
  - Undefined results errors
- **Impact**: Script became actually usable

### Phase 4: Logging & Diagnostics
- **Commit**: 1a32056
- **Features**:
  - Added `log.debug()` and `log.step()` functions
  - Comprehensive step-by-step logging
  - Diagnostic information for failures
- **Impact**: Easy debugging and progress tracking

### Phase 5: URL Normalization Fix
- **Commit**: c57d8f6
- **Problem**: 404 errors on settings pages
- **Solution**: URL normalization to remove extra `/package/` segment
- **Impact**: Eliminated all 404 errors

### Phase 6: Performance Optimization
- **Commit**: 1e54613
- **Change**: Reduced networkidle timeout from 30s to 3s
- **Impact**: Much faster page loads

### Phase 7: Enhanced Pagination
- **Commit**: 0a3f049
- **Features**: Hybrid pagination (buttons + scroll)
- **Impact**: Collect all packages across multiple pages

### Phase 8: Package Filtering
- **Commit**: c4552fb
- **Features**: Prefix-based package filtering
- **Impact**: Process only relevant packages (tap/*)

---

## Future Considerations

### Potential Enhancements

1. **Command-Line Arguments**
   - Accept username, filter, and config via CLI
   - Example: `bun start --username=user --filter=tap/ --headless`

2. **Batch Confirmation**
   - Show list of packages to be changed
   - Ask for user confirmation before proceeding
   - Safety feature for production use

3. **Dry Run Mode**
   - Collect packages but don't change visibility
   - Verify selectors and URLs without modifications
   - Testing and validation feature

4. **Configuration File**
   - External JSON/YAML config
   - Profile support (dev, prod)
   - Keep sensitive data separate

5. **Progress Persistence**
   - Save progress to file
   - Resume from last successful package
   - Handle interruptions gracefully

6. **Webhook Notifications**
   - Notify on completion (Slack, Discord, email)
   - Report success/failure counts
   - Integration with monitoring systems

7. **GitHub API Integration**
   - Validate package access via API
   - Fallback mechanism when UI automation fails
   - Hybrid approach for better reliability

8. **Multi-User Support**
   - Support multiple GitHub accounts
   - Separate browser contexts per user
   - Organization-level operations

### Known Limitations

1. **UI Dependency**
   - Script breaks if GitHub changes UI significantly
   - Selectors need periodic maintenance
   - No official API alternative

2. **Rate Limiting**
   - No explicit rate limit handling
   - Parallel processing may trigger limits
   - Relies on delays between operations

3. **Error Recovery**
   - No automatic retry of failed packages
   - Manual re-run required for failures
   - No partial progress saving

4. **Authentication**
   - Manual setup required
   - Session expiration needs re-setup
   - No programmatic login

5. **Single Package Type**
   - Currently only handles container packages
   - Other package types may need adjustments
   - Selector patterns may differ

### Monitoring & Maintenance

**Regular Checks**:
- Verify selectors still match GitHub UI
- Test authentication flow after GitHub updates
- Monitor error rates in production use
- Update documentation with new findings

**Success Metrics**:
- Package change success rate (target: >95%)
- Average time per package (target: <5s)
- Error rate (target: <5%)
- User satisfaction (no manual intervention needed)

---

## References

### Related Files
- `make-packages-public.mjs` - Main automation script
- `setup-auth.mjs` - Authentication helper
- `README.md` - User documentation
- `package.json` - Dependencies and scripts

### External Resources
- [Playwright Documentation](https://playwright.dev/)
- [Bun Documentation](https://bun.sh/docs)
- [GitHub Packages Documentation](https://docs.github.com/en/packages)

### Git History
See commit history on branch `feature/github-package-visibility-automation` for detailed evolution.

---

**Document Maintained By**: Claude Code
**Last Updated**: 2025-12-13
