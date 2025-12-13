# GitHub Package Visibility Automation

Automate changing GitHub package visibility from private to public using Playwright.

## Features

- ✅ Automatically collects all private packages
- ✅ Handles pagination/infinite scroll
- ✅ Extracts and uses confirmation strings dynamically
- ✅ Skips packages already public
- ✅ Retry logic for transient failures
- ✅ Detailed progress logging
- ✅ Final summary report
- ✅ Uses persistent browser context (no repeated login)

## Prerequisites

- **Node.js 18+** installed
- **Playwright** installed
- **Authenticated browser session** saved locally

## Installation

1. Clone or download this repository

2. Install dependencies:
```bash
npm install
```

3. Set up authenticated browser context (one-time setup):
```bash
node setup-auth.mjs
```

This will open a browser where you can log into GitHub. The session cookies will be saved in `./browser-data/` for future use.

## Usage

### Run the automation script:

```bash
node make-packages-public.mjs
```

### Configuration

Edit the `CONFIG` object in `make-packages-public.mjs`:

```javascript
const CONFIG = {
  username: 'chenrui333',              // Your GitHub username
  packagesUrl: '...',                  // URL to your private packages
  userDataDir: './browser-data',       // Persistent auth storage
  headless: false,                     // Set true for background execution
  timeout: 30000,                      // Operation timeout (ms)
  retryAttempts: 1,                    // Retry count for failures
  retryDelay: 2000,                    // Delay between retries (ms)
};
```

## How It Works

1. **Collect Packages**: Visits your private packages page and collects all package URLs with pagination handling

2. **For Each Package**:
   - Navigate to settings page
   - Check if already public (skip if yes)
   - Click "Change visibility"
   - Select "Public" option
   - Extract required confirmation string from dialog
   - Type confirmation string
   - Click final confirmation button

3. **Error Handling**:
   - Retries transient failures once
   - Continues to next package on failure
   - Logs all errors for review

4. **Summary**: Prints final report with success/failure counts

## Output Example

```
ℹ️  GitHub Package Visibility Automation Script
============================================

ℹ️  Collecting package links from private packages page...
ℹ️  Found 15 packages so far...
✅ Collected 15 total package(s)

ℹ️  Starting visibility change for 15 package(s)...

📦 Progress: 1/15
ℹ️  Processing package: my-package
ℹ️  Confirmation string required: "my-package"
✅ Successfully changed my-package to public

📦 Progress: 2/15
ℹ️  Processing package: another-pkg
⚠️  Package another-pkg is already public, skipping

...

============================================================
ℹ️  SUMMARY
============================================================
Total packages found:     15
Successfully changed:     12
Already public (skipped): 2
Failed:                   1
============================================================
```

## Troubleshooting

### "Change visibility button not found"

**Cause**: GitHub UI changed or selector needs updating.

**Fix**: Inspect the settings page and update the selector in `changePackageVisibility()`.

### "Confirmation input not found"

**Cause**: Modal didn't load or selector mismatch.

**Fix**: Increase delay after clicking "Change visibility" button or update selector.

### Authentication issues

**Cause**: Browser context expired or cookies invalid.

**Fix**: Re-run `node setup-auth.mjs` to refresh authentication.

### Rate limiting

**Cause**: Processing packages too quickly.

**Fix**: Increase delay between packages in main loop (currently 1000ms).

## Security Notes

- **No API keys required**: Uses browser automation only
- **Local authentication**: Cookies stored locally in `./browser-data/`
- **No hardcoded credentials**: Manual login preserved between runs
- **Read-only except visibility**: Script only modifies package visibility settings

## Limitations

- Only works for packages where you have admin access
- Requires packages to be in container registry format
- GitHub must not have CAPTCHA or 2FA challenges during automation
- Browser must remain visible if `headless: false` (recommended for monitoring)

## Contributing

Feel free to open issues or submit pull requests if you encounter GitHub UI changes or want to add features.

## License

MIT

---

**Disclaimer**: This tool automates browser interactions with GitHub's UI. Use responsibly and in accordance with GitHub's Terms of Service. Automated actions should not violate rate limits or abuse GitHub's services
