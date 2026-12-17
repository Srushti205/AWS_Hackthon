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
