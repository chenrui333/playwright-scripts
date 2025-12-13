#!/usr/bin/env bun

/**
 * GitHub Authentication Setup Script
 *
 * Purpose: Create a persistent browser context with GitHub authentication
 * that can be reused by the main automation script.
 *
 * This script opens a browser where you can manually log into GitHub.
 * Once authenticated, the session cookies are saved to ./browser-data/
 * for future use by make-packages-public.mjs.
 *
 * Usage:
 *   bun run setup-auth.mjs
 */

import { chromium } from 'playwright';

const CONFIG = {
  userDataDir: './browser-data',
  githubUrl: 'https://github.com',
  timeout: 300000, // 5 minutes for manual login
};

console.log('🔐 GitHub Authentication Setup');
console.log('='.repeat(50));
console.log('\nThis script will:');
console.log('1. Open a browser window');
console.log('2. Navigate to GitHub');
console.log('3. Wait for you to log in manually');
console.log('4. Save your session for future use\n');
console.log('⏳ Please log in when the browser opens...\n');

async function setupAuth() {
  // Launch persistent context (this creates the browser-data directory)
  const browser = await chromium.launchPersistentContext(CONFIG.userDataDir, {
    headless: false,
    viewport: { width: 1280, height: 720 },
  });

  const page = await browser.newPage();

  try {
    // Navigate to GitHub
    await page.goto(CONFIG.githubUrl, { waitUntil: 'domcontentloaded' });

    console.log('✅ Browser opened at GitHub.com');
    console.log('\n📝 Instructions:');
    console.log('   1. Log into your GitHub account');
    console.log('   2. Complete any 2FA challenges');
    console.log('   3. Navigate to any page (to confirm login)');
    console.log('   4. Press Enter in this terminal when done\n');

    // Wait for user confirmation
    await new Promise((resolve) => {
      process.stdin.once('data', () => resolve());
    });

    // Verify authentication by checking for user-specific elements
    console.log('\n🔍 Verifying authentication...');

    // Check if user is logged in by looking for various indicators
    // Try multiple selectors to be robust against UI changes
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

    if (!isLoggedIn) {
      console.log('\n⚠️  Warning: Could not automatically verify GitHub login.');
      console.log('    If you are logged in, this is fine - just a detection issue.');
      console.log('    If you are NOT logged in, please cancel and log in first.\n');
      console.log('Continue? (y/n): ');
      const response = await new Promise((resolve) => {
        process.stdin.once('data', (data) => resolve(data.toString().trim().toLowerCase()));
      });

      if (response !== 'y' && response !== 'yes') {
        console.log('\n❌ Setup cancelled.');
        await browser.close();
        process.exit(1);
      }
      console.log('✅ Proceeding with session save...');
    } else {
      console.log('✅ Authentication verified!');
    }

    console.log('\n💾 Saving session...');
    await Bun.sleep(2000);

    console.log('✅ Session saved to ./browser-data/\n');
    console.log('🎉 Setup complete! You can now run:');
    console.log('   bun run make-packages-public.mjs\n');

  } catch (error) {
    console.error('\n❌ Error during setup:', error.message);
    process.exit(1);
  } finally {
    await browser.close();
  }
}

// Run setup
setupAuth().catch((error) => {
  console.error('❌ Fatal error:', error.message);
  process.exit(1);
});
