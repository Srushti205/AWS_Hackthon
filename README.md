# AWS Hackathon

Full-stack starter project using **React**, **Node.js (Express)**, and **Tailwind CSS** (stable releases).

## Project Structure

- `client/` — React + Vite + Tailwind CSS frontend
- `server/` — Node.js + Express REST API backend

## Getting Started

1. Run both the Node.js server and React dev server from the project root:
   ```bash
   npm run dev
   ```
2. Open the Vite dev server URL shown in the terminal (default: `http://localhost:5173`).
   - API requests to `/api/*` are proxied to the Node.js backend at `http://localhost:5000`.

## Available Scripts

- `npm run dev` — Run both backend and frontend concurrently
- `npm run dev:server` — Run only the Node.js server (`node --watch`)
- `npm run dev:client` — Run only the React + Vite dev server
- `npm run build` — Build the React frontend for production
- `npm start` — Start the Node.js server in production mode

## Browserless Managed Browsers

One Playwright workflow can run against Browserless managed browsers. It reads the
API token from the `BROWSERLESS_TOKEN` environment variable and connects over CDP.

1. Copy `server/.env.example` to `server/.env` and set `BROWSERLESS_TOKEN` to your
   token from the [Browserless dashboard](https://browserless.io/account/).
2. Run the example (it opens `https://example.com/` and prints the page title):
   ```bash
   npm --prefix server run browserless:example
   ```

The example lives in `server/src/browserless-example.js` and uses `wss://production-sfo.browserless.io`.