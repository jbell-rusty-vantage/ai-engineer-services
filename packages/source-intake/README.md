# AI Engineer source intake

The daily job stages all public uploads from AI Engineer and Matthew Berman. It walks each channel’s uploads playlist and adds available World’s Fair playlist IDs to new AI Engineer records. Missing event playlists do not block ingestion. It creates one `youtube-metadata/<video-id>.json` per video in the source's existing Supabase bucket, then collects missing English transcripts using `starvibe/youtube-video-transcript`. Existing transcript paths are `matthew-berman/<video-id>.txt` and `ai-dot-engineer/<video-id>.txt`. All uploads are create-only.

From the services checkout, register the Windows task using PowerShell 7 and Node 24 or later:

```powershell
.\scripts\register-source-intake-task.ps1 -GoogleProject <personal-youtube-project> -ApifyProfile <profile> -StorageRef <aieng-storage-project-ref>
```

The runner resolves the personal project's key named `YoutubeAPI`, the selected Apify CLI session and the BellLabs storage env file at runtime. Run `scripts/source-intake-daily.ps1` with the same arguments for a manual pass. The standalone `scripts/stage-youtube.mjs` continues to support metadata-only preview and staging without Apify. Pass `--source aiDotEngineer` to limit it to AI Engineer. Existing files retain their original metadata and playlist IDs.

The task runs at 06:00 local while the user is signed in, with catch-up enabled. Change the time with `-At` and the daily attempt budget with `-DailyLimit` when registering. The default is 12 starts across both sources per local calendar day. The job prioritizes saved run receipts, then the newest missing transcripts. It uses at most $0.005 in actor charges per start and checks included monthly credit and the configured account limit. When funds run out, metadata collection continues. Failed or unavailable captions are eligible for retry after seven days.

Daily logs and SQLite run receipts live under `%LOCALAPPDATA%\BellLabs\ai-engineer-source-intake\<storage-ref>`. The local lock covers scheduled and manual runs. Receipts let the next pass retrieve previously requested results after a network or upload failure. Source discovery and storage errors set a nonzero exit code and are recorded in the daily log.
