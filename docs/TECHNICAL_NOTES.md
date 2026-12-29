# Technical Notes

Details of the V2 implementation in [`src/BilingualCampaign.gs`](../src/BilingualCampaign.gs). For setup, see the [README](../README.md).

## Tracking sheet

`hb2Prepare()` creates one row for each video that needs an update, a review or an exclusion. Private videos and videos that already start with the current block are only counted in the log.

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
| `REVIEW` | The promo text is ambiguous or the result is too long | Prepare, repair, batch |
| `REVIEW_CHANGED` | The live description differs from the backup | Batch |
| `EXCLUDED_EVIDENCE` | Unlisted video that matches the protected pattern | Prepare, repair, batch |
| `SKIP_VISIBILITY` | The video is now private or unavailable | Batch |
| `ALREADY_OK` | The current block is already in place | Batch |
| `SKIP_DUPLICATE` | The video ID appears earlier in the sheet | Repair |

Only `PENDING` rows can lead to an update.

## State between runs

| Script Property | Purpose |
| --- | --- |
| `HB2_BACKUP_SHEET_ID` | Sheet used by the current campaign |
| `HB2_CURSOR` | Index of the next row to process, starting at 0 |
| `HB2_READY` | `true` while a campaign is active |

For each row, the order is: update YouTube, write the status, save the cursor. If a run is interrupted, this order decides what happens next:

| Interrupted | Next run |
| --- | --- |
| Before the YouTube update | Processes the row normally |
| After the update, before the status is written | Finds a changed description and marks the row `REVIEW_CHANGED` |
| After the status, before the cursor is saved | Sees a status other than `PENDING` and moves on |

## Description rules

1. If the description already starts with the full block, it is left alone.
2. One known first-language line, or a nearby pair of known lines in both languages, is removed together with its store link and one separator. The new block is then placed at the top.
3. If there is no promotion, the block is placed above the existing text.
4. Any of these goes to `REVIEW`:
   - repeated or widely separated promo lines
   - a second-language line on its own
   - a known opening followed by different wording
   - the promo code used elsewhere near promo wording or the store name
   - a result longer than 5,000 characters, measured as JavaScript string length

Before each update, the batch reads the live video again and repeats the visibility, protected-pattern and change checks.

## V1 and V2

| | V1 `Code.gs` | V2 `BilingualCampaign.gs` |
| --- | --- | --- |
| Promo block | One language | Two languages |
| Scope | One visibility per campaign | Public and unlisted together |
| Row status | Cursor and log totals only | Status and time for each row |
| Unclear descriptions | No review state | `REVIEW` |
| Edited after backup | Updates the live text | Stops and marks `REVIEW_CHANGED` |
| Updates per run | 150 | 180 |
| Scheduling | Not included | Daily trigger |
| Audit | `auditCampaign()` | Uses V1's audit |

V1 stays in the repository because its audit is still useful and it is a simpler option for single-language campaigns. The original V1 scripts also contained channel-specific maintenance and diagnostic functions. These are not included.

## Relationship to the production script

The published V2 differs from the production script in these ways only:

- The channel ID, promo text, store link and protected pattern come from Script Properties. The matching rules are built from those values.
- The name of the backup sheet is neutral.
- Comments no longer refer to a specific channel.

Before publication, both versions were run locally against the same mocked services with the production settings. They gave identical results for 6,000 generated descriptions and for a simulated multi-run campaign with injected quota errors and edited videos. That comparison needs the private original, so it is not part of this repository.
