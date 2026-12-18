# YouTube Content Automation

A Google Apps Script project for safely updating promotional text across large YouTube video libraries using the **YouTube Data API v3** and **Google Sheets**.

## Why this project?

Manually editing hundreds of video descriptions is repetitive and error-prone. This project demonstrates a workflow that inventories video metadata, backs up original descriptions, performs resumable batch updates, and independently audits results.

## Features

- OAuth-based access through the YouTube Data API v3 Advanced Service
- Separate `public` and `unlisted` campaigns; `private` videos are excluded
- Original descriptions backed up to a new Google Sheet before updates
- Idempotent promo detection and optional replacement of an exact old header
- Batch limits, execution-time bounds, script locks, and persistent cursor
- Stops on API errors, including quota exhaustion, without skipping the failed video
- Snippet-only updates that do **not** change video privacy settings
- Read-only post-run audit of discoverable videos

## Results from the original deployment (December 2026)

- **1,027 / 1,027 public videos** verified with the new promotion.
- **203 unlisted videos** successfully updated and individually rechecked; all remained unlisted.
- A separate audit found **206 / 206 currently discoverable unlisted videos** with the promotion. The earlier inventory counted 215 unlisted videos; that discrepancy remains unexplained and is **not** represented as fully reconciled.

The repository contains a generalized portfolio edition of the original implementation, not an export of private account data.

## Setup

1. Create a standalone project at [Google Apps Script](https://script.google.com/).
2. Copy `src/Code.gs` into the Apps Script editor.
3. Enable **YouTube Data API v3** under **Services** (Advanced Google Services). Enable the corresponding API in the linked Google Cloud project if required.
4. Under **Project Settings → Script Properties**, configure:

   | Property | Example / meaning |
   | --- | --- |
   | `YCA_PROMO_TEXT` | `Use code EXAMPLE for 10% off.` |
   | `YCA_STORE_URL` | `https://example.com/store` |
   | `YCA_OLD_PROMO_TEXT` | Optional exact old promo line |
   | `YCA_VISIBILITY` | `public` or `unlisted` |

5. Run `prepareCampaign` **once**. Review the backup Google Sheet and confirm the channel and scope before proceeding.
6. Run `runCampaignBatch` as needed. The saved cursor allows safe resumption after quota limits.
7. Run `auditCampaign` to verify current coverage. Audit output is logged and does not modify videos.

**Important:** Each campaign has its own backup/cursor state. To start a new scope, create a new Apps Script project or intentionally archive and clear the four `YCA_*` campaign state properties. Never overwrite an active backup. This sample does not automatically schedule triggers.

## Architecture

```text
YouTube uploads playlist → Video metadata inventory
                              ↓
                       Visibility filter
                              ↓
                     Google Sheets backup
                              ↓
                 Resumable batch update loop
                              ↓
                     Read-only final audit
```

## Safety and limitations

- This project modifies live YouTube descriptions. Test on a small, noncritical channel or a controlled set of videos before production use.
- API quotas and permissions are enforced by Google; an update may stop when quota is exhausted.
- Only videos returned by the uploads playlist are included in the inventory; compare with other channel records if complete coverage is critical.
- The description builder detects the new promo by an exact line. Old promo removal is also exact-match and only applies at the beginning of the description.
- Google Apps Script Script Properties and the backup spreadsheet should remain private. Do not commit credentials, tokens, real video IDs, or exported description backups.
- This portfolio edition has not been re-run against a live YouTube account; verify in a test environment before use.

## Technologies

JavaScript · Google Apps Script · YouTube Data API v3 · Google Sheets

## License

MIT — see [LICENSE](LICENSE).
