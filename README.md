# YouTube Content Automation

A Google Apps Script system that updates promotional text in the descriptions of a large YouTube library. It backs up every description it plans to change, works in resumable batches across several days, and sends unclear cases to manual review instead of guessing.

## Project Overview

Editing more than a thousand video descriptions by hand is slow and easy to get wrong. This project does it through the YouTube Data API, with Google Sheets as the backup and audit log and a daily trigger to continue the work.

The repository contains two generations:

| File | Generation | Purpose |
| --- | --- | --- |
| [`src/BilingualCampaign.gs`](src/BilingualCampaign.gs) | V2, current | Two-language promo block, row statuses, manual review, daily scheduling |
| [`src/Code.gs`](src/Code.gs) | V1 | Single-language campaign with a separate read-only audit |

V2 is the production code with channel-specific values moved to Script Properties. V1 is a generalized edition of the first campaign's code. They use different function names and property keys, so both can be in one Apps Script project.

## Key Features

- **Resumable batches:** progress is saved after every row, and the next run continues from there.
- **Backup first:** original descriptions are written to a new Google Sheet before any update.
- **Conservative text changes:** a known promo block is replaced, unrelated lines are kept, and ambiguous descriptions are marked `REVIEW`.
- **Change detection:** a description edited after the backup is not overwritten.
- **Visibility rules:** private videos are skipped, and unlisted videos that match a configurable pattern are excluded.
- **Quota-aware operation:** updates per run are capped, and a run stops at the first API error.
- **Scheduled execution:** a daily trigger continues the active campaign or scans for new work.
- **Local tests:** the full workflow runs against mocked Google services, with no YouTube access.

## Technology Stack

JavaScript (Apps Script V8) · Google Apps Script · YouTube Data API v3 · Google Sheets · time-driven triggers · Node.js test runner (development only, no dependencies)

## Architecture and Workflow

```mermaid
flowchart TD
    T[Daily trigger: hb2Daily] --> A{Campaign active?}
    A -- no --> S[Scan the uploads playlist]
    S --> B[Back up and classify rows in a new Google Sheet]
    B --> R[Process PENDING rows from the cursor]
    A -- yes --> R
    R --> C{Still safe to update?}
    C -- yes --> U[Update the snippet, mark UPDATED]
    C -- no --> M[Mark as skipped or for review]
    U --> P[Save status and cursor]
    M --> P
    P --> L{Limit, API error or end?}
    L -- no --> R
    L -- limit or error --> W[Stop and continue in the next run]
    L -- end --> D[BATCH COMPLETE, next daily run scans again]
```

Row statuses, failure behavior and the V1/V2 comparison are in the [technical notes](docs/TECHNICAL_NOTES.md).

## Real-World Campaign Results

### V2: bilingual campaign, completed December 28, 2026

- **1,109 video descriptions updated** over a multi-day automated campaign
- **1,241 inventory rows processed**

These figures come from the execution logs. They have not been independently reconciled with the final status of each row in the tracking sheet.

The two numbers measure different things. A processed row is one the cursor has passed. It may have been updated, skipped by a protection rule, or marked for manual review. The last two groups are not broken down here because their exact counts have not been confirmed.

The last three runs:

```text
Dec 26  UPDATED THIS RUN 180; CURSOR 993/1241
Dec 27  UPDATED THIS RUN 180; CURSOR 1196/1241
Dec 28  UPDATED THIS RUN 40; CURSOR 1241/1241
        BATCH COMPLETE.
```

### V1: single-language campaign, December 2026

- **1,027 of 1,027 public videos** verified with the promotion.
- **203 unlisted videos** updated and individually rechecked; all remained unlisted.
- A separate audit found the promotion on **206 of 206 discoverable unlisted videos**. An earlier inventory had counted 215 unlisted videos, and that difference remains unexplained.

## Installation and Configuration

1. Create a standalone project at [script.google.com](https://script.google.com/).
2. Add a script file named `BilingualCampaign` and paste in [`src/BilingualCampaign.gs`](src/BilingualCampaign.gs). Add [`src/Code.gs`](src/Code.gs) only if you want V1 or its audit.
3. Under **Project Settings**, enable the `appsscript.json` manifest and copy in [`appsscript.json`](appsscript.json). It enables the YouTube service.
4. Under **Project Settings → Script Properties**, add the values below. A complete example is in [`examples/script-properties.example.json`](examples/script-properties.example.json).

| Property | Meaning | Example |
| --- | --- | --- |
| `HB2_CHANNEL_ID` | Only this channel can be updated | `UC_YOUR_CHANNEL_ID` |
| `HB2_PROMO_CODE` | Promo code | `WELCOME10` |
| `HB2_PRIMARY_LEAD` | First-language text before the code | `Iskoristi promo kod` |
| `HB2_PRIMARY_TAIL` | First-language text after the code | `i ostvari 10% popusta u prodavnici.` |
| `HB2_SECONDARY_LEAD` | Second-language text before the code | `Use promo code` |
| `HB2_SECONDARY_TAIL` | Second-language text after the code | `for 10% off at the store!` |
| `HB2_STORE_URL` | Store link | `https://store.example.com/` |
| `HB2_PROTECTED_PATTERN` | Case-insensitive regular expression for unlisted videos that must not be changed, checked against title and description | `evidence\|staff review` |

In Script Properties, separate the alternatives in `HB2_PROTECTED_PATTERN` with a plain `|`. All eight values are required, and a missing value stops the run when it is first needed. The example produces:

```text
💸 Iskoristi promo kod "WELCOME10" i ostvari 10% popusta u prodavnici.
💸 Use promo code "WELCOME10" for 10% off at the store!
👉 https://store.example.com/ 👈
▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬
```

The script creates and manages `HB2_BACKUP_SHEET_ID`, `HB2_CURSOR` and `HB2_READY`. Do not add these yourself.

<details>
<summary>V1 setup</summary>

Set `YCA_PROMO_TEXT`, `YCA_STORE_URL`, `YCA_VISIBILITY` (`public` or `unlisted`) and optionally `YCA_OLD_PROMO_TEXT`, an exact old promo line to replace. Run `prepareCampaign()` once, check the backup sheet, then run `runCampaignBatch()` until it reports completion. `auditCampaign()` reports coverage without changing anything.

V1 keeps one campaign state per project. To start another, archive the backup and then clear `YCA_BACKUP_SPREADSHEET_ID`, `YCA_CHANNEL_ID`, `YCA_CURSOR` and `YCA_DONE`.

</details>

## Google Services and API Requirements

- A Google account that can manage the target YouTube channel
- The **YouTube Data API v3** advanced service. If you link your own Google Cloud project, enable the API there too.
- Authorization on first run for YouTube, Google Sheets and script triggers

## Dry Run and Verification

Run these from the Apps Script editor, in this order:

1. `hb2TestTransform()` checks the text transformation with your settings. It changes nothing.
2. `hb2Prepare()` scans the channel and creates the backup sheet. It does not change YouTube. Check the rows and statuses before continuing.
3. `hb2DryRun()` checks up to 15 pending rows against the live descriptions and logs the result. It changes nothing.
4. `hb2UpdateOneTest()` **updates one live video**, then reads it back to verify the description and visibility.

To check coverage after a campaign, add V1, set `YCA_PROMO_TEXT` to the complete second-language line, set `YCA_STORE_URL`, and run `auditCampaign()`. Run it once for each `YCA_VISIBILITY` value.

### Local tests

With a current version of Node.js:

```sh
node --test
```

The tests cover text transformation, repeated runs, batching, recovery, protection rules, triggers, and agreement between the documentation and the code. They use in-memory mocks. They are not integration tests against Google services, and this configurable edition has not been run against a live channel.

## Batch Processing and Scheduling

| Function | Effect |
| --- | --- |
| `hb2RunBatch()` | Processes pending rows. **Updates live videos.** |
| `hb2Daily()` | Prepares a new campaign if none is active, then runs one batch. **Updates live videos.** |
| `hb2InstallDaily()` | Schedules `hb2Daily` for about 10:00 Europe/Belgrade. Replaces an existing V2 trigger and the first campaign's `autoUpdateMissing` trigger. |
| `hb2DisableDaily()` | Removes the V2 trigger |
| `hb2Status()` | Logs the active flag, cursor and backup sheet ID |
| `hb2RepairExistingBackup()` | Reclassifies unfinished rows in the current sheet and resets the cursor. Does not change YouTube. |

A batch stops after 180 updates, or stops starting new rows after 200 seconds. Both limits are in the `HB2` object, and the schedule is in `hb2InstallDaily()`.

**New videos:** `BATCH COMPLETE` ends the current campaign but leaves the trigger installed. The next daily run scans the whole channel again and queues any eligible video without the current block. Videos uploaded during an active campaign wait for that next scan. This behavior is confirmed by the code and local tests, not yet by production logs.

## API Quota Management and Recovery

Google's documented default is 10,000 units per day for these endpoints. A video update costs 50 units and a read costs 1, so 180 updates use about 9,200 units. Other tools in the same Google Cloud project share the allowance. See Google's [quota costs](https://developers.google.com/youtube/v3/determine_quota_cost).

V2 does not treat quota errors differently from other errors. Any error while processing a row ends the batch and leaves the cursor on that row, and the next run tries it again. This works well for quota and temporary errors. A permanent error on one video keeps blocking the rows behind it until someone resolves it.

If a run ends after YouTube accepts an update but before the sheet is written, the next run sees that the description has changed and marks the row `REVIEW_CHANGED`. The block is not inserted twice, but that row needs a manual check.

## Backup and Data Protection

- Each campaign creates its own sheet with the original description, title and visibility. Older sheets stay in Google Drive.
- There is no automatic restore. The backup is for manual or custom recovery.
- Updates send only the video's `snippet`, never its privacy status.
- A script lock prevents overlapping batches.
- Backup sheets and logs contain video IDs, titles and descriptions, possibly for unlisted videos. Keep them private.
- Never commit credentials, exported sheets or real Script Properties.

## Limitations and Operational Considerations

- A permanent error on one video can block a campaign, as described above.
- Every scan creates a new sheet, even when there is nothing to update. With the daily trigger installed, that means one sheet per day after completion.
- `REVIEW` rows are not resolved automatically and appear again in later scans.
- The protected-video check is a text pattern. It cannot recognize a sensitive video whose title and description do not match.
- Line endings are normalized, and blank lines at the start and end of a description are removed.
- Google Sheets can interpret text that starts with `=` as a formula, so the backup of such a description may not be exact.
- Only videos returned by the channel's uploads playlist are included.
- The block layout, including its emoji and separator, is fixed in the code.

Test on a small or noncritical channel before using this in production.

## Future Improvements

- Mark a row that fails permanently and continue, while still stopping on quota errors
- Skip creating a sheet when a scan finds nothing to update
- Store backups as plain text so formulas are never interpreted
- Add a restore function that uses the backup sheet
- Add a read-only summary of row statuses

## License

MIT. See [LICENSE](LICENSE).
