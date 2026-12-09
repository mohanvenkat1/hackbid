# HackBid Live — Real-Time Hackathon Problem Statement Bidding

Real-time auction platform supporting **1 Master Admin** and **100 concurrent Participant Teams** built with **React (Vite + Tailwind CSS)**, **Node.js**, **Express**, **Socket.IO**, and **MongoDB (Mongoose)**.

## Prerequisites
- **Node.js 18+** (tested on Node 23.4)
- **MongoDB 6+ configured as a Replica Set** (required for atomic `mongoose.startSession()` multi-document transactions when locking/unlocking team budgets).
  - For local dev: start `mongod --replSet rs0` and run `rs.initiate()` in `mongosh`.

## Quick Start

### 1. Server Setup & 100-Team Seeder
```bash
cd server
cp .env.example .env
npm install
npm run seed
```
`npm run seed` creates:
- 1 Master Admin (`MASTER` / `MASTER-ADMIN-2026` or `MASTER_PASSCODE` from `.env`)
- 100 Participant Teams (`TEAM_001` to `TEAM_100`) with unique team names & passcodes
- `server/seed-credentials.csv` for distributing credentials to teams

Start the server:
```bash
npm run dev
```

### 2. Client Setup
```bash
cd client
npm install
npm run dev
```
Open `http://localhost:5173`.
