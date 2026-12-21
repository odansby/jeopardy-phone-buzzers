# Jeopardy game with optional phone buzzers

## What is included
- `index.html` — your existing trivia game with an optional phone-buzzer panel and player phone screen.
- `server.js` — small WebSocket relay for live rooms and first-buzz handling.
- `package.json` — server dependency and start command.

## Important
The game still works offline when opened as a local HTML file. Phone buzzers work only when the game is served by this Node server over the internet. A room is temporary and lives in server memory; restarting/redeploying the server ends active rooms. No player accounts are required.

## Deploy (one-time setup)
1. Upload these files to a private GitHub repository.
2. On Render, create a **Web Service** connected to that repository.
3. Set **Build Command** to `npm install` and **Start Command** to `npm start`.
4. Deploy. Render provides an HTTPS website URL.
5. Open that URL on the host computer. Click **Play**, then **Phone Buzzers**, then **Create Buzzer Room**.
6. Display the QR code. Each team scans it, chooses its team, and taps **Join Game**.
7. Open a clue. Let the selected first-attempt team answer aloud. If incorrect, click **Open Buzzers**. The first phone tap wins.
8. If that team is wrong, click **Incorrect – Next Team** to lock them out and reopen buzzers. If correct, click **Correct – Award Points**.

## Local test
Requires Node.js 18+.
```bash
npm install
npm start
```
Then open `http://localhost:3000`. For phone testing, localhost on a computer is not reachable from phones unless you use a public deployment or a secure tunnel.

## Notes for selling
- Each customer can use the hosted game URL you provide, or deploy their own copy of this package.
- This starter server does not have persistent rooms, user accounts, rate limiting, or abuse protection. For a large commercial audience, host it on a managed service and add production hardening before public launch.
- QR code generation uses an external QR image service, so the QR image requires internet access. The player link is also shown and can be copied.
