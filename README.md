# TWE Wine Walk Poll

A small web app for Theater West End's Wine Walk fundraiser. Each stop displays a QR code. Attendees
scan it and rate the stop with 1–5 stars, with no app and no sign-up. TWE admins set up events and
watch live results.

- **Stack:** Node.js (≥ 22.13) + Express + SQLite (Node's built-in `node:sqlite`, so nothing to compile), pages built on the server, almost no client JS.
- **Footprint:** one Node process and one database file (`data/poll.db`). There's no separate database server.

## Screens

| URL | Who | What |
|---|---|---|
| `/v/<code>` | Attendees | Mobile rating page for one stop (scanned from its QR code) |
| `/admin` | TWE | List of events; create, edit, delete |
| `/admin/events/:id` | TWE | Event setup: stops, QR downloads (PNG/SVG/ZIP), printable table signs, voting control |
| `/admin/events/:id/results` | TWE | Live results (refreshes every 15 s), CSV export, **Big screen** mode for projecting |
| `/admin/businesses` | TWE | Reusable business directory |

## How it works

**Event setup.** Create an event (date, start/end time in Eastern, grace period). Choose which
questions to ask: Snacks, Wine, and/or Hospitality, each with editable wording. Then add stops one at
a time or paste a list. Each stop gets its own random URL and QR code. Businesses are remembered, and
a new event can start from the stops of a previous one. Stops copied this way get *new* QR codes.

**Voting window.** Voting opens at the start time and closes at end time + grace. An admin can
**Force open** voting (for testing before the event) or **Force closed** it, then set it back to
Automatic. Use **Clear all ratings** after testing.

**One vote per phone per stop.** A long-lived signed cookie identifies the browser, and a backup copy
of the ID is kept in localStorage in case cookies are cleared. The database enforces uniqueness for
each stop and device. Votes are also rate-limited per network address, generously, since a whole
venue may share one Wi-Fi. Each vote stores a keyed hash of the network address and a light device
profile, never the raw values. A second vote at the same stop from the same network *and* same device
profile is flagged as a **possible repeat** in the report, and the admin can exclude those with one
click. No login-free system is airtight (a private browsing window acts as a new phone), but this
stops casual stuffing without adding friction.

**Scoring.** The ranking uses a Bayesian ("IMDb-style") weighted average:

```
score = (n × R + m × C) / (n + m)
  n = ratings for the stop, R = stop's average stars (mean of the questions asked)
  C = event-wide average, m = prior weight (default: average ratings per stop)
```

Each stop starts with *m* phantom ratings at the event average, so a few lucky ratings can't win. A
high average on many ratings beats a slightly higher average on few: 400 ratings at 4.45 beat 100
at 4.55. A **minimum ratings to win** setting (default 10) keeps a stop with one or two ratings
off the top spot. Ties go to the stop with more ratings. The report also shows a separate **Most
ratings** award.

## Local development

```bash
npm install
cp .env.example .env        # then edit: set ADMIN_PASSWORD=something for local use, NODE_ENV=development
npm run dev                 # http://localhost:3100/admin
npm test
```

On the same Wi-Fi, a phone can test the voting page if you set `BASE_URL=http://<your-pc-ip>:3100`
and `HOST=0.0.0.0`.

## Deployment (EC2, alongside other Node apps)

1. Clone the repo on the server and run `npm ci --omit=dev`. There are no native modules, so no
   compilers are needed.
2. Create `.env` from `.env.example`:
   - `PORT`: a port not used by your other apps
   - `BASE_URL=https://twe-survey.mialokconsulting.com`
   - `ADMIN_PASSWORD_HASH=`: generate with `npm run hash-password -- "a strong password"`
   - `NODE_ENV=production`
3. Run it with PM2: `pm2 start npm --name twe-survey -- start && pm2 save`. The npm `start` script hides
   Node 22's one-line "SQLite is experimental" warning.
4. nginx server block (your wildcard cert already covers the subdomain):

   ```nginx
   server {
     listen 443 ssl http2;
     server_name twe-survey.mialokconsulting.com;
     # ssl_certificate / ssl_certificate_key: your wildcard cert
     location / {
       proxy_pass http://127.0.0.1:3100;
       proxy_set_header Host $host;                 # required: admin forms check Origin against Host
       proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
       proxy_set_header X-Forwarded-Proto $scheme;
     }
   }
   ```

5. **Backups:** everything lives in `data/` (`poll.db` plus `.secret`). Copy it while the app runs
   with `sqlite3 data/poll.db ".backup /path/to/backup.db"`, or stop the app and copy the folder.

### Important: QR codes contain the domain

Each QR code encodes `BASE_URL/v/<code>`. If the app moves to a different domain after signs are
printed, the old codes stop working. Either finalize the domain before printing, or keep the old
domain redirecting to the new one (for example nginx `return 301 https://new-domain$request_uri;`).

## Health check

`GET /healthz` returns `ok`.

## Credits

Theater West End logo © Theater West End. Montserrat font by Julieta Ulanovsky et al., SIL Open
Font License 1.1 (self-hosted in `public/fonts/`).
