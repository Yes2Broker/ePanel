# WhatsApp templates (submit in the AT Social API panel)

ePanel sends these two templates (Daily Reports > WhatsApp). Submit them exactly as below. The
template names can be changed on that page if the approved names differ.

## 1. Daily report

| Field | Value |
|---|---|
| Name | `y2b_daily_report` |
| Category | UTILITY |
| Language | en (English) |
| Header | Image (media) |
| Footer | none |
| Buttons | none |

**Body**

```
Hello team, here is the Yes2Broker daily report for {{1}}. Thank you for your effort today.
```

Sample values: `{{1}}` = `15 Dec 2026`

Header sample: any image of the daily team table (ePanel sends a PNG it renders each night).

## 2. Fortnight report

| Field | Value |
|---|---|
| Name | `y2b_fortnight_report` |
| Category | UTILITY |
| Language | en (English) |
| Header | Image (media) |
| Footer | none |
| Buttons | none |

**Body**

```
Yes2Broker fortnight performance for {{1}}. Top performer: {{2}} with {{3}} site visits. Great work, team, keep it up!
```

Sample values: `{{1}}` = `1–15 Dec 2026`, `{{2}}` = `Pavan Gelotar`, `{{3}}` = `12`

Header sample: any image of the Performance table (ePanel sends the landscape Performance PNG).

## What ePanel sends

`POST https://waba.atsocialapi.com/WAApi/send`, header `apikey`, multipart form:
`userid`, `wabaNumber`, `output=json`, `sendMethod=quick`, `mobile` (up to 100 numbers per call,
`91XXXXXXXXXX`, comma-separated), `msgType=media`, `mediaType=image`, `mediaUrl` (public PNG in the
Supabase bucket `wa-reports`, random file name, deleted after 30 days), `templateName`, `msg` (the
body above with the values filled in).

- `{{2}}`/`{{3}}`: the person with the most Site Visits (Visit Done) in the fortnight; if nobody
  has any, `the whole team` and `0`.
- Env vars (Vercel only): `WABA_API_KEY`, `WABA_USER_ID`, `WABA_NUMBER` (default `919512516886`).
  Without the first two, ePanel only logs what it would send (dry run).
