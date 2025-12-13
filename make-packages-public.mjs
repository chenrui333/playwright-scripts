#!/usr/bin/env node

/**
 * GitHub Package Visibility Automation Script
 *
 * Purpose: Automatically change all private GitHub packages to public
 * for user chenrui333.
 *
 * Requirements:
 * - Node.js 18+
 * - Playwright installed (npm install playwright)
 * - Authenticated browser context (cookies saved)
 *
 * Usage:
 *   node make-packages-public.mjs
 */

import { chromium } from 'playwright';
import { setTimeout as sleep } from 'timers/promises';

// ============================================================================
// Configuration
// ============================================================================

const CONFIG = {
  username: 'chenrui333',
  packagesUrl: 'https://github.com/chenrui333?tab=packages&visibility=private',
  userDataDir: './browser-data', // Persistent auth context
  headless: false, // Set to true for production runs
  timeout: 30000,
  retryAttempts: 1,
  retryDelay: 2000,
};

// ============================================================================
// Logging Utilities
// ============================================================================

const log = {
  info: (msg) => console.log(`ℹ️  ${msg}`),
  success: (msg) => console.log(`✅ ${msg}`),
  error: (msg) => console.error(`❌ ${msg}`),
  warn: (msg) => console.warn(`⚠️  ${msg}`),
  progress: (current, total) => console.log(`📦 Progress: ${current}/${total}`),
};

// ============================================================================
// Helper Functions
// ============================================================================

/**
 * Wait for network idle and DOM stability
 */
async function waitForStability(page) {
  await page.waitForLoadState('networkidle', { timeout: CONFIG.timeout });
  await sleep(1000); // Additional stability buffer
}

/**
 * Retry wrapper for operations that may fail transiently
 */
async function withRetry(operation, description, maxAttempts = CONFIG.retryAttempts) {
  for (let attempt = 1; attempt <= maxAttempts + 1; attempt++) {
    try {
      return await operation();
    } catch (error) {
      if (attempt > maxAttempts) {
        throw error;
      }
      log.warn(`${description} failed (attempt ${attempt}/${maxAttempts + 1}), retrying...`);
      await sleep(CONFIG.retryDelay);
    }
  }
}

/**
 * Extract package name from URL
 * Example: /users/chenrui333/packages/container/my-pkg -> my-pkg
 */
function extractPackageName(url) {
  const match = url.match(/\/packages\/[^/]+\/([^/]+)/);
  return match ? match[1] : url;
}

// ============================================================================
// Package Collection
// ============================================================================

/**
 * Collect all private package URLs from the packages page
 * Handles pagination/infinite scroll
 */
async function collectPackageLinks(page) {
  log.info('Collecting package links from private packages page...');

  await page.goto(CONFIG.packagesUrl, { waitUntil: 'domcontentloaded' });
  await waitForStability(page);

  const packages = new Set();
  let lastCount = 0;
  let scrollAttempts = 0;
  const maxScrollAttempts = 10;

  while (scrollAttempts < maxScrollAttempts) {
    // Find all package links on current view
    // GitHub package links typically follow pattern: /users/{username}/packages/container/{package-name}
    const links = await page.locator('a[href*="/packages/container/"]').all();

    for (const link of links) {
      try {
        const href = await link.getAttribute('href');
        if (href && href.includes(`/users/${CONFIG.username}/packages/`)) {
          const fullUrl = href.startsWith('http') ? href : `https://github.com${href}`;
          packages.add(fullUrl);
        }
      } catch (e) {
        // Stale element, continue
      }
    }

    // Check if we found new packages
    if (packages.size === lastCount) {
      scrollAttempts++;
      log.info(`No new packages found, scroll attempt ${scrollAttempts}/${maxScrollAttempts}`);
    } else {
      scrollAttempts = 0; // Reset counter when we find new packages
      lastCount = packages.size;
      log.info(`Found ${packages.size} packages so far...`);
    }

    // Scroll to bottom to trigger lazy loading
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await sleep(1500); // Wait for potential lazy load
  }

  const packageList = Array.from(packages);
  log.success(`Collected ${packageList.length} total package(s)`);
  return packageList;
}

// ============================================================================
// Visibility Change Logic
// ============================================================================

/**
 * Check if package is already public by examining the settings page
 */
async function isPackagePublic(page) {
  try {
    // Look for visibility indicator - public packages show "Public" badge
    const publicBadge = page.getByText('Public', { exact: true }).first();
    const isVisible = await publicBadge.isVisible({ timeout: 3000 });
    return isVisible;
  } catch {
    return false;
  }
}

/**
 * Change a single package from private to public
 * Returns { success: boolean, message: string }
 */
async function changePackageVisibility(page, packageUrl) {
  const packageName = extractPackageName(packageUrl);
  log.info(`Processing package: ${packageName}`);

  try {
    // Navigate to settings page
    const settingsUrl = packageUrl.endsWith('/settings')
      ? packageUrl
      : `${packageUrl}/settings`;

    await page.goto(settingsUrl, { waitUntil: 'domcontentloaded', timeout: CONFIG.timeout });
    await waitForStability(page);

    // Check if already public
    if (await isPackagePublic(page)) {
      log.warn(`Package ${packageName} is already public, skipping`);
      return { success: true, message: 'Already public' };
    }

    // Find and click "Change visibility" button
    // GitHub uses various button patterns - try multiple approaches
    const changeVisibilityBtn = page.getByRole('button', { name: /change.*visibility/i });

    if (!(await changeVisibilityBtn.isVisible({ timeout: 5000 }))) {
      throw new Error('Change visibility button not found');
    }

    await changeVisibilityBtn.click();
    await sleep(1000); // Wait for modal to open

    // Select "Public" radio option
    // Look for radio button or option with "Public" label
    const publicOption = page.getByRole('radio', { name: /public/i })
      .or(page.getByLabel(/public/i))
      .or(page.getByText('Public').locator('..').locator('input[type="radio"]'));

    if (!(await publicOption.isVisible({ timeout: 5000 }))) {
      throw new Error('Public visibility option not found');
    }

    await publicOption.click();
    await sleep(500);

    // Extract confirmation string from the dialog
    // Looks for text like "Please type PACKAGE-NAME to confirm"
    const confirmationText = await page.locator('text=/Please type .+ to confirm/i').first().textContent();

    if (!confirmationText) {
      throw new Error('Confirmation text not found');
    }

    // Extract the required confirmation string (usually the package name)
    // Pattern: "Please type CONFIRMATION-STRING to confirm"
    const confirmMatch = confirmationText.match(/Please type\s+(.+?)\s+to confirm/i);

    if (!confirmMatch || !confirmMatch[1]) {
      throw new Error(`Could not extract confirmation string from: "${confirmationText}"`);
    }

    const confirmationString = confirmMatch[1].trim();
    log.info(`Confirmation string required: "${confirmationString}"`);

    // Find the confirmation input field
    const confirmInput = page.getByRole('textbox', { name: /confirm/i })
      .or(page.locator('input[name*="confirm"]'))
      .or(page.locator('input[type="text"]').filter({ hasText: /./i }).last());

    if (!(await confirmInput.isVisible({ timeout: 5000 }))) {
      throw new Error('Confirmation input not found');
    }

    // Type the confirmation string
    await confirmInput.fill('');
    await confirmInput.type(confirmationString, { delay: 50 });
    await sleep(500);

    // Click the final confirmation button
    const confirmButton = page.getByRole('button', { name: /understand.*consequences.*change/i })
      .or(page.getByRole('button', { name: /change.*visibility/i }).last());

    if (!(await confirmButton.isVisible({ timeout: 5000 }))) {
      throw new Error('Final confirmation button not found');
    }

    await confirmButton.click();

    // Wait for success (page reload or success message)
    await Promise.race([
      page.waitForLoadState('networkidle', { timeout: 10000 }),
      page.waitForSelector('text=/success|changed|public/i', { timeout: 10000 }),
    ]);

    log.success(`Successfully changed ${packageName} to public`);
    return { success: true, message: 'Changed to public' };

  } catch (error) {
    log.error(`Failed to change ${packageName}: ${error.message}`);
    return { success: false, message: error.message };
  }
}

// ============================================================================
// Main Execution
// ============================================================================

async function main() {
  log.info('GitHub Package Visibility Automation Script');
  log.info('============================================\n');

  const browser = await chromium.launchPersistentContext(CONFIG.userDataDir, {
    headless: CONFIG.headless,
    viewport: { width: 1280, height: 720 },
  });

  const page = await browser.newPage();

  // Track results
  const results = {
    total: 0,
    success: 0,
    failed: 0,
    skipped: 0,
    errors: [],
  };

  try {
    // Step 1: Collect all package links
    const packageUrls = await collectPackageLinks(page);
    results.total = packageUrls.length;

    if (packageUrls.length === 0) {
      log.warn('No private packages found. Either all are public or page structure changed.');
      return;
    }

    log.info(`\nStarting visibility change for ${packageUrls.length} package(s)...\n`);

    // Step 2: Process each package
    for (let i = 0; i < packageUrls.length; i++) {
      const packageUrl = packageUrls[i];
      log.progress(i + 1, packageUrls.length);

      const result = await withRetry(
        () => changePackageVisibility(page, packageUrl),
        `Visibility change for ${extractPackageName(packageUrl)}`,
        CONFIG.retryAttempts
      );

      if (result.success) {
        if (result.message === 'Already public') {
          results.skipped++;
        } else {
          results.success++;
        }
      } else {
        results.failed++;
        results.errors.push({
          package: extractPackageName(packageUrl),
          error: result.message,
        });
      }

      // Small delay between packages to avoid rate limiting
      if (i < packageUrls.length - 1) {
        await sleep(1000);
      }
    }

  } catch (error) {
    log.error(`Fatal error: ${error.message}`);
    console.error(error);
  } finally {
    await browser.close();
  }

  // Print summary
  console.log('\n' + '='.repeat(60));
  log.info('SUMMARY');
  console.log('='.repeat(60));
  console.log(`Total packages found:     ${results.total}`);
  console.log(`Successfully changed:     ${results.success}`);
  console.log(`Already public (skipped): ${results.skipped}`);
  console.log(`Failed:                   ${results.failed}`);
  console.log('='.repeat(60));

  if (results.errors.length > 0) {
    console.log('\n❌ Failed packages:');
    results.errors.forEach(({ package: pkg, error }) => {
      console.log(`  - ${pkg}: ${error}`);
    });
  }

  if (results.failed > 0) {
    process.exit(1);
  }
}

// ============================================================================
// Entry Point
// ============================================================================

main().catch(error => {
  log.error(`Unhandled error: ${error.message}`);
  console.error(error);
  process.exit(1);
});
