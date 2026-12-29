# Technical Notes

Details of the V2 implementation in [`src/BilingualCampaign.gs`](../src/BilingualCampaign.gs). For setup, see the [README](../README.md).

## Tracking sheet

When a scan finds new work, `hb2Prepare()` creates a sheet with one row for each video that needs an update, a review or an exclusion. Private videos and videos that already start with the current block are only counted in the log.

A scan compares its results with the current sheet by video ID, status and description:

- A video to update always counts as new work.
- A `REVIEW` or `EXCLUDED_EVIDENCE` case counts as new work unless the sheet already has it.
- A video already marked `ERROR` with the same description stays `ERROR` and does not count as new work.

Without new work, no sheet is created and no state is changed. If the current sheet cannot be read, for example because it was deleted, nothing counts as recorded and a new sheet is created when needed.

| Column | Content |
| --- | --- |
| A | Video ID |
| B | Title at backup time |
| C | Original description |
| D | Original visibility |
| E | Status |
| F | Time processed |

## Row statuses

| Status | Meaning | Set by |
| --- | --- | --- |
| `PENDING` | Waiting for an update | Prepare, repair |
| `UPDATED` | YouTube accepted the update | Batch, single-video test |
| `REVIEW` | The promo text is ambiguous, the result is too long, or the backup is not exact | Prepare, repair, batch |
| `REVIEW_CHANGED` | The live description differs from the backup | Batch |
| `EXCLUDED_EVIDENCE` | Unlisted video that matches the protected pattern | Prepare, repair, batch |
| `SKIP_VISIBILITY` | The video is now private or unavailable | Batch |
| `ALREADY_OK` | The current block is already in place, including after an update whose status was not saved | Batch |
| `ERROR` | Processing failed in three consecutive runs | Batch; carried over by prepare |
| `SKIP_DUPLICATE` | The video ID appears earlier in the sheet | Repair |

Only `PENDING` rows can lead to an update. `hb2RetryErrors()` and `hb2RepairExistingBackup()` can return `ERROR` rows to `PENDING`.

## State between runs

| Script Property | Purpose |
| --- | --- |
| `HB2_BACKUP_SHEET_ID` | Sheet used by the current campaign |
| `HB2_CURSOR` | Index of the next row to process, starting at 0 |
| `HB2_READY` | `true` while a campaign is active |
| `HB2_FAILURES` | Video ID and number of consecutive failed attempts; removed on success |

For each row, the order is: update YouTube, write the status, save the cursor. If a run is interrupted, this order decides what happens next:

| Interrupted | Next run |
| --- | --- |
| Before the YouTube update | Processes the row normally |
| After the update, before the status is written | Finds exactly the result expected from the backup and marks the row `ALREADY_OK` |
| After the status, before the cursor is saved | Sees a status other than `PENDING` and moves on |

Any other difference from the backup is treated as a manual edit and marked `REVIEW_CHANGED`.

## Error handling

| Error | Recognized by | Counts as an attempt |
| --- | --- | --- |
| Quota or rate limit | API error reason, or the message text | No |
| Saving to Google Sheets | It happens after the video was handled | No |
| Missing or invalid setting | Checked before the first row | No, the run fails at once |
| Anything else while processing a video | All remaining errors | Yes, one per run |

The limit is `maxAttempts` in the `HB2` object. An error during the channel check or scan ends the run with a failed execution, as before. Quota errors at that stage are also logged as `QUOTA STOP`.

## Exact backups

Google Sheets can turn text into formulas, numbers or dates. To prevent that, `hb2Prepare()` formats columns A to C as plain text, writes the rows and reads them back. A row that differs is written again with a leading apostrophe, which Sheets uses to mark text. If it still differs, the row goes to `REVIEW`. V1 does the same but stops with an error, because it has no review status.

Sheets created by earlier versions are not converted.

## Description rules

1. If a previous promotion is configured and the description contains exactly one complete previous block, that block is removed and the new one is placed at the top. Nothing else changes. This also removes a previous block left under the new one.
2. If the description already starts with the full new block, it is otherwise left alone.
3. One known first-language line, or a nearby pair of known lines in both languages, is removed together with its store link and one separator. The new block is then placed at the top.
4. If there is no promotion, the block is placed above the existing text.
5. Any of these goes to `REVIEW`:
   - repeated or widely separated promo lines
   - a second-language line on its own
   - a known opening followed by different wording
   - the current or previous promo code on the same line as promo wording or the store name, outside a block
   - text shaped like a promo block that matches neither the current nor the previous one
   - a result longer than 5,000 characters, measured as JavaScript string length

### Recognizing a previous block

The previous block is built from the `HB2_PREVIOUS_*` properties. A missing property means that part is unchanged. A match needs all of these, on consecutive lines:

1. the exact first-language line
2. the exact second-language line, which may be absent
3. the previous store link between 👉 and 👈; spacing and a final slash may differ
4. the exact separator

Spaces around a line are ignored, but nothing else is approximated. After the block is removed, the remaining text is checked again. If it still holds part of a promotion, the video goes to `REVIEW`.

Text counts as shaped like a promo block if a line starts with 💸, a known lead-in and a quoted code, or if a 💸 line with quoted text is followed within three lines by a 👉 link 👈 line. A line with the previous store link in that format also counts when the link has changed. These rules only send a video to review; they never remove text.

Before each update, the batch reads the live video again and repeats the visibility, protected-pattern and change checks.

## V1 and V2

| | V1 `Code.gs` | V2 `BilingualCampaign.gs` |
| --- | --- | --- |
| Promo block | One language | Two languages |
| Scope | One visibility per campaign | Public and unlisted together |
| Row status | Cursor and log totals only | Status and time for each row |
| Replacing an old promotion | One exact line, with its link and separator | Complete exact block, both languages |
| Unclear descriptions | No review state | `REVIEW` |
| Edited after backup | Updates the live text | Stops and marks `REVIEW_CHANGED` |
| Failing video | Stops on the same row in every run | Marked `ERROR` after three runs |
| Updates per run | 150 | 180 |
| Scheduling | Not included | Optional daily trigger, off by default |
| Audit | `auditCampaign()` | Uses V1's audit |

V1 stays in the repository because its audit is still useful and it is a simpler option for single-language campaigns. The original V1 scripts also contained channel-specific maintenance and diagnostic functions. These are not included.

## Relationship to the production script

The published V2 started as the production script with these changes:

- The channel ID, promo text, store link and protected pattern come from Script Properties. The matching rules are built from those values.
- The name of the backup sheet is neutral.
- Comments no longer refer to a specific channel.

That edition was run locally against the production original, with the same mocked services and the production settings. They gave identical results for 6,000 generated descriptions and for a simulated multi-run campaign with injected quota errors and edited videos.

These reliability fixes were added afterwards and **are not part of the production script**:

1. Quota errors are recognized and logged.
2. A repeatedly failing video is marked `ERROR`, and `hb2RetryErrors()` was added.
3. Scans create a sheet only for new work.
4. Backups are stored and verified as exact text. V1 received this fix too.
5. Completed updates whose status was not saved are recognized.

Replacement of a previous promotion was added after these fixes and is not part of the production script either.

The fixed version was compared with the original again over 40 simulated days with quota stops, edits and a new upload. Without a previous promotion configured, the updates and final descriptions were identical, and the original created 36 sheets where the fixed version created 2. Both comparisons need the private original, so they are not part of this repository.
