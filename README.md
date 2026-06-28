# AM/AZ Bank

LAN-shared family earnings tracker with:
- 2 parent accounts
- 2 child read-only accounts

## Run

```bash
cd family-earnings-tracker
node server.js
```

Then open:
- Local: `http://localhost:3087`
- On your network: use your machine's LAN IP with port `3087`

## Default PINs

- Parent 1: `1111` → forced to change on next login
- Parent 2: `2222`
- Child 1: `3333`
- Child 2: `4444`

## Data

Shared data lives here:
- `data/tracker-data.json`
- Commit `data/tracker-data.example.json`, keep live `data/tracker-data.json` out of Git

That means all machines on your network see the same entries as long as they access the running server on your Mac.
