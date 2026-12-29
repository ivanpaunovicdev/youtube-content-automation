# YouTube Content Automation

A Google Apps Script system that updates promotional text in the descriptions of a large YouTube library. It backs up every description it plans to change, works in resumable batches across several days, and sends unclear cases to manual review instead of guessing.

## Project Overview

Editing more than a thousand video descriptions by hand is slow and easy to get wrong. This project does it through the YouTube Data API, with Google Sheets as the backup and audit log and a daily trigger to continue the work.

The repository contains two generations:

| File | Generation | Purpose |
| --- | --- | --- |
| [`src/BilingualCampaign.gs`](src/BilingualCampaign.gs) | V2, current | Two-language promo block, row statuses, manual review, daily scheduling |
| [`src/Code.gs`](src/Code.gs) | V1 | Single-language campaign with a separate read-only audit |

V2 is based on the production script, with channel-specific values moved to Script Properties and a set of [reliability fixes](docs/TECHNICAL_NOTES.md#relationship-to-the-production-script) added afterwards. V1 is a generalized edition of the first campaign's code. They use different function names and property keys, so both can be in one Apps Script project.

## Key Features

- **Resumable batches:** progress is saved after every row, and the next run continues from there.
- **Backup first:** original descriptions are written to a new Google Sheet before any update.
- **Conservative text changes:** a known promo block is replaced, unrelated lines are kept, and ambiguous descriptions are marked `REVIEW`.
- **Change detection:** a description edited after the backup is not overwritten.
- **Visibility rules:** private videos are skipped, and unlisted videos that match a configurable pattern are excluded.
- **Quota-aware operation:** updates per run are capped, and quota errors are recognized, logged and never counted against a video.
- **Failure isolation:** a video that fails in three runs is marked `ERROR` so the rest can continue, and it can be retried later.
- **Scheduled execution:** a daily trigger continues the active campaign or scans for new work.
- **Local tests:** the full workflow runs against mocked Google services, with no YouTube access.

## Technology Stack

JavaScript (Apps Script V8) · Google Apps Script · YouTube Data API v3 · Google Sheets · time-driven triggers · Node.js test runner (development only, no dependencies)

## Architecture and Workflow

```mermaid
flowchart TD
    T[Daily trigger: hb2Daily] --> A{Campaign active?}
    A -- no --> S[Scan the uploads playlist]
    S --> N{New work found?}
    N -- no --> E[Keep the current sheet]
    N -- yes --> B[Back up and classify rows in a new Google Sheet]
    B --> R[Process PENDING rows from the cursor]
    A -- yes --> R
    R --> C{Still safe to update?}
    C -- yes --> U[Update the snippet, mark UPDATED]
    C -- no --> M[Mark as skipped, for review or ERROR]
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

The campaign ran on the production script, before the reliability fixes in this repository. These figures come from the execution logs. They have not been independently reconciled with the final status of each row in the tracking sheet.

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

The script creates and manages `HB2_BACKUP_SHEET_ID`, `HB2_CURSOR`, `HB2_READY` and `HB2_FAILURES`. Do not add these yourself.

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
2. `hb2Prepare()` scans the channel and creates the backup sheet if there is new work. It does not change YouTube. Check the rows and statuses before continuing.
3. `hb2DryRun()` checks up to 15 pending rows against the live descriptions and logs the result. It changes nothing.
4. `hb2UpdateOneTest()` **updates one live video**, then reads it back to verify the description and visibility.

To check coverage after a campaign, add V1, set `YCA_PROMO_TEXT` to the complete second-language line, set `YCA_STORE_URL`, and run `auditCampaign()`. Run it once for each `YCA_VISIBILITY` value.

### Local tests

With a current version of Node.js:

```sh
node --test
```

The tests cover text transformation, batching, quota stops, failed videos, exact backups, interrupted writes, rescans, protection rules, triggers, and agreement between the documentation and the code. One test simulates 60 days of uploads, edits and random failures and checks that no promotion is duplicated, no eligible video is skipped, and every updated video has an exact backup. They use in-memory mocks. They are not integration tests against Google services, and this configurable edition has not been run against a live channel.

## Batch Processing and Scheduling

| Function | Effect |
| --- | --- |
| `hb2RunBatch()` | Processes pending rows. **Updates live videos.** |
| `hb2Daily()` | Prepares a new campaign if none is active, then runs one batch. **Updates live videos.** |
| `hb2InstallDaily()` | Schedules `hb2Daily` for about 10:00 Europe/Belgrade. Replaces an existing V2 trigger and the first campaign's `autoUpdateMissing` trigger. |
| `hb2DisableDaily()` | Removes the V2 trigger |
| `hb2Status()` | Logs the active flag, cursor and backup sheet ID |
| `hb2RetryErrors()` | Returns `ERROR` rows to the queue for the next batch. Does not change YouTube itself. |
| `hb2RepairExistingBackup()` | Reclassifies unfinished rows in the current sheet and resets the cursor. Does not change YouTube. |

A batch stops after 180 updates, or stops starting new rows after 200 seconds. Both limits are in the `HB2` object, and the schedule is in `hb2InstallDaily()`.

**New videos:** `BATCH COMPLETE` ends the current campaign but leaves the trigger installed. The next daily run scans the whole channel again and queues any eligible video without the current block. This includes a video from which the block was removed by hand. Videos uploaded during an active campaign wait for that next scan. This behavior is confirmed by the code and local tests, not yet by production logs.

**When a new sheet is created:** a scan creates one only if it finds a video to update, or a review or protected case that the current sheet does not already contain with the same description. Otherwise it logs `NO NEW WORK` with the number of open cases and keeps the current sheet. A new sheet also lists all cases that are still open, so nothing disappears from view.

## API Quota Management and Recovery

Google's documented default is 10,000 units per day for these endpoints. A video update costs 50 units and a read costs 1, so 180 updates use about 9,200 units. Other tools in the same Google Cloud project share the allowance. See Google's [quota costs](https://developers.google.com/youtube/v3/determine_quota_cost).

| Problem | What happens |
| --- | --- |
| Quota or rate limit | The run stops and logs `QUOTA STOP`. The cursor stays, and the next run retries the same row. It never counts as a failed attempt. |
| Other error on one video | The run stops, and the next run tries again. After the third failed run in a row, the video is marked `ERROR` and the batch continues. |
| Google Sheets error while saving | The run stops. It is not counted against the video. |
| Update accepted, but its status not saved | The next run recognizes the expected result and marks the row `ALREADY_OK`. The update is not repeated. |

`ERROR` videos stay in the tracking sheet with their original description. Run `hb2RetryErrors()` to try them again. A video is also tried again automatically if its description changes.

## Backup and Data Protection

- Each campaign creates its own sheet with the original description, title and visibility. Older sheets stay in Google Drive.
- Video IDs, titles and descriptions are written as plain text and read back. If a value cannot be stored exactly, V2 marks the row `REVIEW` and does not update it, and V1 does not start the campaign.
- There is no automatic restore. The backup is for manual or custom recovery.
- Updates send only the video's `snippet`, never its privacy status.
- A script lock prevents overlapping batches.
- Backup sheets and logs contain video IDs, titles and descriptions, possibly for unlisted videos. Keep them private.
- Never commit credentials, exported sheets or real Script Properties.

## Limitations and Operational Considerations

- A failing video delays the rows behind it by up to two runs before it is marked `ERROR`.
- During a general outage, up to one video in every three failed runs can be marked `ERROR`. Use `hb2RetryErrors()` afterwards.
- `REVIEW` and `ERROR` rows need a person to resolve or retry them. The number of open cases is logged after each scan.
- Do not edit columns A to E of the tracking sheet, because later scans compare against them.
- If YouTube itself alters the text while saving, an interrupted update can still be marked `REVIEW_CHANGED`.
- The protected-video check is a text pattern. It cannot recognize a sensitive video whose title and description do not match.
- Line endings are normalized, and blank lines at the start and end of a description are removed.
- Exact text storage is tested against a mock of Google Sheets and has not yet been confirmed in a real spreadsheet. The read-back check guards against a difference.
- Only videos returned by the channel's uploads playlist are included.
- The block layout, including its emoji and separator, is fixed in the code.

Test on a small or noncritical channel before using this in production.

## Future Improvements

- Run an integration test on a separate test channel
- Send a notification when `REVIEW` or `ERROR` rows need attention
- Add a restore function that uses the backup sheet
- Add a read-only summary of row statuses

## License

MIT. See [LICENSE](LICENSE).
