# BlockBetPoolMerkle

A smart contract for a betting pool using Merkle trees to efficiently store and validate user bets.

## Project Overview

BlockBetPoolMerkle is a Bitcoin SV smart contract that implements a betting system where:

1. Users can deposit funds into the contract
2. Users can place bets on future blocks
3. Bets are resolved using randomness derived from block headers
4. Merkle trees are used to efficiently store and validate user data and deposits

The project includes:
- Smart contract implementation (`BlockBetPoolMerkle.ts`)
- Merkle tree management helper (`MerkleManager.ts`)
- Test scripts for various contract functions

## Requirements

- Node.js (v14+)
- npm

## Installation

```bash
npm install
```

## Building the Contract

```bash
npm run build
```

This will compile the TypeScript contracts to JavaScript in the `dist` directory.

## Testing

The project includes multiple test scripts for different contract functions:

### Verify Contract Compilation

```bash
npm run verify
```

### Test Contract Deployment

```bash
npm run test:deploy
```

### Test Deposit Functionality

```bash
npm run test:deposit
```

### Test Bet Placement

```bash
npm run test:bet
```

### Test Bet Computation (Win/Loss)

```bash
npm run test:compute
```

### Run All Tests

```bash
npm run test:all
```

## Contract Methods

The contract implements the following main methods:

- `deposit`: Allow users to deposit funds into the contract
- `add_bet`: Place a bet on a future block
- `compute_bet`: Resolve a bet based on the target block's header
- `withdraw`: Allow users to withdraw their deposits plus any profits
- `set_lastblock`: Update the contract's latest known block

## Merkle Tree Implementation

The contract uses Merkle trees to efficiently store and validate:

1. User bets
2. User deposits

Each tree has a depth of 10, allowing for up to 1024 entries. Empty leaf nodes use predefined default values.

## Notes on Testing

- The test scripts use real private keys (WIFs) for user and owner wallets
- The ScryptProvider is used for contract interactions
- Each test script focuses on a specific contract function
- The tests verify both the transaction execution and the state updates

## License

ISC

# BlockBet Pool Web Interface

A web-based interface for interacting with the BlockBet Pool smart contract on Bitcoin SV.

## Features

- Real-time contract state monitoring
- Deposit funds
- Add bets
- Compute bets
- Withdraw funds
- Modern, responsive UI
- Auto-refreshing state

## Prerequisites

- Node.js (v14 or higher)
- npm or yarn
- Bitcoin SV wallet with funds

## Installation

1. Clone the repository:
```bash
git clone <repository-url>
cd blockbet-pool-web
```

2. Install dependencies:
```bash
npm install
```

3. Create a `.env` file in the root directory with your configuration:
```env
OWNER_WIF=your_owner_wif
USER_WIF=your_user_wif
API_KEY=your_scrypt_api_key
TAAL_API_KEY=your_taal_api_key
```

## Running the Application

1. Start the development server:
```bash
npm run dev
```

2. Open your browser and navigate to:
```
http://localhost:3000
```

## Project Structure

```
blockbet-pool-web/
├── public/              # Frontend files
│   ├── index.html      # Main HTML file
│   ├── styles.css      # CSS styles
│   └── app.js          # Frontend JavaScript
├── services/           # Backend services
│   └── contractService.ts  # Contract interaction logic
├── contracts/          # Smart contracts
├── artifacts/          # Compiled contract artifacts
├── server.ts          # Express server
├── package.json       # Project dependencies
└── tsconfig.json      # TypeScript configuration
```

## API Endpoints

- `GET /api/state` - Get current contract state
- `POST /api/deposit` - Deposit funds
- `POST /api/add-bet` - Add a new bet
- `POST /api/compute-bet` - Compute a bet
- `POST /api/withdraw` - Withdraw funds

## Security Notes

- Never commit your `.env` file or private keys
- Always validate inputs on both frontend and backend
- Use HTTPS in production
- Keep your API keys secure

## License

MIT 