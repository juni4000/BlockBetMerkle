# BlockBet Pool UI - Setup Guide

This UI connects to your BlockBetMerkle backend service.

## Prerequisites

- Node.js 18+ and npm
- Backend server running on `http://localhost:3000`

## Quick Start

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Configure API endpoint (optional):**

   The UI is pre-configured to connect to `http://localhost:3000/api`.

   To change it, edit `.env.local`:
   ```bash
   VITE_API_URL=http://your-backend-url:3000/api
   ```

3. **Start development server:**
   ```bash
   npm run dev
   ```

4. **Open in browser:**
   ```
   http://localhost:5173
   ```

## Architecture

### API Adapter Layer

The `services/apiService.ts` file acts as an adapter between the UI and your backend:

- **Transforms data formats**: Converts backend responses to UI-compatible structures
- **Handles BigInt conversions**: Backend returns strings, UI uses BigInt
- **Maps field names**: `userIndex` → `slot`, `pubKeyHash` → `address`, etc.
- **Adds computed fields**: `multiplier` (from `multiplierIndex`), `status` flags

### Data Flow

```
UI Component → apiService.ts → Backend API → contractService.ts → Smart Contract
                    ↓
              Data Transformation
                    ↓
              UI Component Render
```

## Current Limitations

1. **Wallet Integration**: The UI has wallet detection (Yours/Panda), but the backend uses hardcoded test wallets. All transactions go through the same demo wallet.

2. **Address Display**: `pubKeyHash` is shown as truncated identifier instead of full Bitcoin address.

3. **Real-time Updates**: UI polls every 5 seconds. Consider WebSocket for production.

## Components

- **ActionPanel**: Place bets and make deposits
- **ActiveBetsTable**: View and compute active bets
- **DepositsTable**: View and withdraw deposits
- **StatCard**: Display contract statistics
- **Visualizer**: Visual representation of pool state
- **Header**: Wallet connection interface

## API Endpoints Used

- `GET /api/state` - Get contract state
- `POST /api/add-bet` - Place a bet
- `POST /api/deposit` - Make a deposit
- `POST /api/compute-bet` - Compute bet result
- `POST /api/withdraw` - Withdraw deposit

## Development

### Build for production:
```bash
npm run build
```

### Preview production build:
```bash
npm run preview
```

## Next Steps

See `BACKEND_CHANGES.md` for improvements needed in the backend to fully support this UI.
