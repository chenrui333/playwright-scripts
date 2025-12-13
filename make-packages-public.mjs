#!/usr/bin/env bun

/**
 * GitHub Package Visibility Automation Script
 *
 * Purpose: Automatically change all private GitHub packages to public
 * for user chenrui333.
 *
 * Requirements:
 * - Bun 1.0+
 * - Playwright installed (bun add playwright)
 * - Authenticated browser context (cookies saved)
 *
 * Usage:
 *   bun run make-packages-public.mjs
 */

import { chromium } from 'playwright';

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

  // Optional parallel processing (experimental)
  parallelProcessing: false,
  maxParallel: 3,
  stabilityWait: 500,
  scrollDelay: 1000,
  packageDelay: 500
};

// ============================================================================
// Performance Metrics
// ============================================================================

const metrics = {
  startTime: Date.now(),
  packageTimes: [],

  recordPackageTime(duration) {
    this.packageTimes.push(duration);
  },

  getStats() {
    const total = Date.now() - this.startTime;
    const avg = this.packageTimes.length > 0
      ? this.packageTimes.reduce((a, b) => a + b, 0) / this.packageTimes.length
      : 0;
    const min = this.packageTimes.length > 0 ? Math.min(...this.packageTimes) : 0;
    const max = this.packageTimes.length > 0 ? Math.max(...this.packageTimes) : 0;

    return {
      totalTime: (total / 1000).toFixed(2),
      avgPerPackage: (avg / 1000).toFixed(2),
      minTime: (min / 1000).toFixed(2),
      maxTime: (max / 1000).toFixed(2),
    };
  }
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
  perf: (msg) => console.log(`⚡ ${msg}`),
};

// ============================================================================
// Helper Functions
// ============================================================================

/**
 * Wait for network idle and DOM stability
 * Uses lenient timeout - if network doesn't idle, continues anyway
 */
async function waitForStability(page) {
  try {
    await page.waitForLoadState('networkidle', { timeout: CONFIG.timeout });
  } catch (error) {
    // Network didn't reach idle state - continue anyway
    // This is common with GitHub's continuous polling
    log.warn('Network did not reach idle state, continuing...');
  }
  await Bun.sleep(CONFIG.stabilityWait);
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
      await Bun.sleep(CONFIG.retryDelay);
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
    await Bun.sleep(CONFIG.scrollDelay);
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
 * Returns { success: boolean, message: string, duration: number }
 */
async function changePackageVisibility(page, packageUrl) {
  const packageName = extractPackageName(packageUrl);
  const startTime = Date.now();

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
      const duration = Date.now() - startTime;
      log.warn(`Package ${packageName} is already public, skipping`);
      return { success: true, message: 'Already public', duration };
    }

    // Find and click "Change visibility" button
    // GitHub uses various button patterns - try multiple approaches
    const changeVisibilityBtn = page.getByRole('button', { name: /change.*visibility/i });

    if (!(await changeVisibilityBtn.isVisible({ timeout: 5000 }))) {
      throw new Error('Change visibility button not found');
    }

    await changeVisibilityBtn.click();
    await Bun.sleep(800); // Wait for modal

    // Select "Public" radio option
    // Look for radio button or option with "Public" label
    const publicOption = page.getByRole('radio', { name: /public/i })
      .or(page.getByLabel(/public/i))
      .or(page.getByText('Public').locator('..').locator('input[type="radio"]'));

    if (!(await publicOption.isVisible({ timeout: 5000 }))) {
      throw new Error('Public visibility option not found');
    }

    await publicOption.click();
    await Bun.sleep(300);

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
    await confirmInput.type(confirmationString, { delay: 30 });
    await Bun.sleep(300);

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

    const duration = Date.now() - startTime;
    log.success(`Successfully changed ${packageName} to public (${(duration/1000).toFixed(1)}s)`);
    return { success: true, message: 'Changed to public', duration };

  } catch (error) {
    const duration = Date.now() - startTime;
    log.error(`Failed to change ${packageName}: ${error.message}`);
    return { success: false, message: error.message, duration };
  }
}

// ============================================================================
// Parallel Processing (Experimental)
// ============================================================================

/**
 * Process packages in parallel batches (experimental feature)
 */
async function processPackagesParallel(browser, packageUrls) {
  const results = {
    total: packageUrls.length,
    success: 0,
    failed: 0,
    skipped: 0,
    errors: [],
  };

  log.perf(`Parallel processing enabled: ${CONFIG.maxParallel} concurrent operations`);

  // Process in batches
  for (let i = 0; i < packageUrls.length; i += CONFIG.maxParallel) {
    const batch = packageUrls.slice(i, i + CONFIG.maxParallel);
    log.progress(i + 1, packageUrls.length);

    // Create pages and process in parallel
    const promises = batch.map(async (packageUrl) => {
      const page = await browser.newPage();
      try {
        const result = await withRetry(
          () => changePackageVisibility(page, packageUrl),
          `Visibility change for ${extractPackageName(packageUrl)}`,
          CONFIG.retryAttempts
        );

        metrics.recordPackageTime(result.duration);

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
      } finally {
        await page.close();
      }
    });

    await Promise.all(promises);

    // Small delay between batches
    if (i + CONFIG.maxParallel < packageUrls.length) {
      await Bun.sleep(CONFIG.packageDelay);
    }
  }

  return results;
}

/**
 * Process packages sequentially (safer, default)
 */
async function processPackagesSequential(page, packageUrls) {
  const results = {
    total: packageUrls.length,
    success: 0,
    failed: 0,
    skipped: 0,
    errors: [],
  };

  for (let i = 0; i < packageUrls.length; i++) {
    const packageUrl = packageUrls[i];
    log.progress(i + 1, packageUrls.length);

    const result = await withRetry(
      () => changePackageVisibility(page, packageUrl),
      `Visibility change for ${extractPackageName(packageUrl)}`,
      CONFIG.retryAttempts
    );

    metrics.recordPackageTime(result.duration);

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
      await Bun.sleep(CONFIG.packageDelay);
    }
  }

  return results;
}

// ============================================================================
// Main Execution
// ============================================================================

async function main() {
  log.info('GitHub Package Visibility Automation Script');
  log.info('='.repeat(70) + '\n');

  const browser = await chromium.launchPersistentContext(CONFIG.userDataDir, {
    headless: CONFIG.headless,
    viewport: { width: 1280, height: 720 },
  });

  // Initialize results to prevent undefined errors
  let results = {
    total: 0,
    success: 0,
    failed: 0,
    skipped: 0,
    errors: [],
  };

  try {
    // Step 1: Collect all package links
    const page = await browser.newPage();
    const packageUrls = await collectPackageLinks(page);

    if (packageUrls.length === 0) {
      log.warn('No private packages found. Either all are public or page structure changed.');
      await page.close();
      await browser.close();
      return;
    }

    log.info(`\nStarting visibility change for ${packageUrls.length} package(s)...\n`);

    // Step 2: Process packages (parallel or sequential)
    if (CONFIG.parallelProcessing) {
      await page.close();
      results = await processPackagesParallel(browser, packageUrls);
    } else {
      results = await processPackagesSequential(page, packageUrls);
      await page.close();
    }

  } catch (error) {
    log.error(`Fatal error: ${error.message}`);
    console.error(error);
  } finally {
    await browser.close();
  }

  // Print summary (only if we have results)
  if (results.total > 0) {
    const stats = metrics.getStats();

    console.log('\n' + '='.repeat(70));
    log.info('SUMMARY');
    console.log('='.repeat(70));
    console.log(`Total packages found:     ${results.total}`);
    console.log(`Successfully changed:     ${results.success}`);
    console.log(`Already public (skipped): ${results.skipped}`);
    console.log(`Failed:                   ${results.failed}`);
    console.log('='.repeat(70));

    // Performance metrics
    console.log('\n⚡ Performance Metrics:');
    console.log(`   Total time:           ${stats.totalTime}s`);
    console.log(`   Avg per package:      ${stats.avgPerPackage}s`);
    console.log(`   Fastest:              ${stats.minTime}s`);
    console.log(`   Slowest:              ${stats.maxTime}s`);
    console.log('='.repeat(70));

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
}

// ============================================================================
// Entry Point
// ============================================================================

main().catch(error => {
  log.error(`Unhandled error: ${error.message}`);
  console.error(error);
  process.exit(1);
});
