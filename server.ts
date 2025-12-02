import express from 'express';
import cors from 'cors';
import { ContractService } from './services/contractService';
import { bsv } from 'scrypt-ts';

const app = express();
const port = 3000;

console.log('Starting BlockBetMerkle server with advanced logging...');

// Helper: Multiplier table matching contract logic
const ALLOWED_MULTIPLIERS = [
    2, 3, 4, 5, 6, 7, 8, 9,
    10, 20, 30, 50, 100, 150, 200, 500
];

// Helper: Convert PubKeyHash (hex string) to Bitcoin address
const convertPubKeyHashToAddress = (pubKeyHashHex: string): string => {
    try {
        // Convert hex to buffer
        const pubKeyHashBuffer = Buffer.from(pubKeyHashHex, 'hex');

        // Create P2PKH address from hash160
        const address = bsv.Address.fromPublicKeyHash(
            pubKeyHashBuffer,
            bsv.Networks.mainnet // Use appropriate network
        );

        return address.toString();
    } catch (error) {
        console.error('Error converting pubKeyHash to address:', error);
        // Fallback to truncated hash if conversion fails
        return `addr_${pubKeyHashHex.substring(0, 12)}...`;
    }
};

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static('public'));

// Initialize contract service
console.log('Creating ContractService instance...');
let contractServiceReady = false;
const contractService = new ContractService();

// Middleware to check if contract service is ready
app.use((req, res, next) => {
    if (req.path === '/api/status') {
        return next(); // Always allow status endpoint
    }
    
    if (!contractServiceReady && req.path !== '/api/state') {
        console.log(`Request to ${req.path} blocked: Contract service not ready`);
        return res.status(503).json({ error: 'Contract service initializing - please try again in a moment' });
    }
    next();
});

// Status endpoint
app.get('/api/status', (req, res) => {
    res.json({ 
        ready: contractServiceReady,
        time: new Date().toISOString()
    });
});

// API Endpoints
app.get('/api/state', async (req, res) => {
    try {
        const state = await contractService.getState();
        if (!state.error) {
            contractServiceReady = true;
            console.log('Contract service is now ready');
        }

        // Transform response for UI compatibility
        const transformedState = {
            stateProps: state.stateProps,
            activeBets: (state.parsedActiveBets || state.activeBets || []).map((bet: any) => ({
                slot: parseInt(bet.userIndex),
                amount: bet.amount, // Keep as string for JSON
                targetBlock: bet.targetBlock,
                multiplierIndex: bet.multiplierIndex,
                multiplier: ALLOWED_MULTIPLIERS[bet.multiplierIndex], // Add computed multiplier
                address: convertPubKeyHashToAddress(bet.pubKeyHash), // Convert to address
                status: 'active'
            })),
            deposits: (state.parsedActiveDeposits || state.activeDeposits || []).map((deposit: any) => ({
                index: parseInt(deposit.index),
                amount: deposit.amount,
                address: convertPubKeyHashToAddress(deposit.pubKeyHash),
                status: 'active'
            }))
        };

        res.json(transformedState);
    } catch (error) {
        console.error('Error in /api/state:', error);
        res.status(500).json({ error: 'Failed to get contract state' });
    }
});

app.post('/api/deposit', async (req, res) => {
    try {
        const { amount, userPubKey } = req.body;
        if (!amount || amount <= 0) {
            return res.status(400).json({ error: 'Invalid amount' });
        }
        console.log(`Processing deposit request: amount=${amount}, userPubKey=${userPubKey ? userPubKey.substring(0, 20) + '...' : 'none'}`);
        const result = await contractService.handleDeposit(amount, userPubKey);
        console.log('Deposit successful:', result);

        // UI expects { success, txId, depositIndex }
        res.json({
            success: true,
            txId: result.txId,
            depositIndex: result.depositIndex
        });
    } catch (error) {
        console.error('Error in /api/deposit:', error);
        res.status(500).json({ error: error instanceof Error ? error.message : 'Deposit failed' });
    }
});

// Legacy endpoint: Uses TestWallet to sign (for backward compatibility)
app.post('/api/add-bet', async (req, res) => {
    try {
        const { amount, targetBlockOffset, multiplierIndex, userIndex, userPubKey } = req.body;
        console.log(`[Legacy] Processing add-bet request: amount=${amount}, targetBlockOffset=${targetBlockOffset}, multiplierIndex=${multiplierIndex}, userIndex=${userIndex || 'auto'}, userPubKey=${userPubKey ? userPubKey.substring(0, 20) + '...' : 'none'}`);
        const result = await contractService.handleAddBet(amount, targetBlockOffset, multiplierIndex, userIndex, userPubKey);
        console.log('[Legacy] Add bet successful:', result);

        // UI expects { success, txId, userIndex }
        res.json({
            success: true,
            txId: result.txId,
            userIndex: result.userIndex
        });
    } catch (error) {
        console.error('[Legacy] Error in /api/add-bet:', error);
        res.status(500).json({ error: error instanceof Error ? error.message : 'Add bet failed' });
    }
});

// New endpoint: Prepare unsigned transaction for HYBRID signing
app.post('/api/prepare-bet', async (req, res) => {
    try {
        const { amount, targetBlockOffset, multiplierIndex, userIndex, userPubKey, userUtxos } = req.body;

        if (!userPubKey) {
            return res.status(400).json({ error: 'userPubKey is required for client-side signing' });
        }

        if (!userUtxos || userUtxos.length === 0) {
            return res.status(400).json({ error: 'userUtxos are required - user must provide funding' });
        }

        console.log(`[HybridSign] Preparing bet transaction: amount=${amount}, targetBlockOffset=${targetBlockOffset}, multiplierIndex=${multiplierIndex}, userPubKey=${userPubKey.substring(0, 20)}..., UTXOs=${userUtxos.length}`);

        const result = await contractService.prepareAddBet(
            amount,
            targetBlockOffset,
            multiplierIndex,
            userPubKey,
            userIndex,
            userUtxos
        );

        console.log(`[HybridSign] Transaction prepared: userIndex=${result.userIndex}, inputs=${result.sigRequests?.length || 0}, txHex length=${result.rawTx.length}`);

        res.json({
            success: true,
            userIndex: result.userIndex,
            rawTx: result.rawTx,
            sigRequests: result.sigRequests,
            contractInputIndex: result.contractInputIndex
        });
    } catch (error) {
        console.error('[HybridSign] Error in /api/prepare-bet:', error);
        res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to prepare bet transaction' });
    }
});

// New endpoint: Broadcast HYBRID signed transaction (user sigs + backend contract sig)
app.post('/api/broadcast-bet', async (req, res) => {
    try {
        const { userSignatures, userIndex } = req.body;

        if (!userSignatures || !Array.isArray(userSignatures)) {
            return res.status(400).json({ error: 'userSignatures array is required' });
        }

        console.log(`[HybridSign] Broadcasting hybrid signed transaction: userIndex=${userIndex}, user sigs=${userSignatures.length}`);

        const result = await contractService.broadcastAddBet(userSignatures, userIndex);

        console.log(`[HybridSign] Broadcast successful: txId=${result.txId}`);

        res.json({
            success: true,
            txId: result.txId,
            userIndex: result.userIndex
        });
    } catch (error) {
        console.error('[HybridSign] Error in /api/broadcast-bet:', error);
        res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to broadcast transaction' });
    }
});

app.post('/api/compute-bet', async (req, res) => {
    try {
        const { userIndex } = req.body;
        if (userIndex === undefined) {
            return res.status(400).json({ error: 'userIndex is required' });
        }
        console.log(`Processing compute-bet request: userIndex=${userIndex}`);
        const result = await contractService.handleComputeBet(userIndex);
        console.log('Compute bet successful:', result);

        // UI expects { success, txId, outcome, amount }
        res.json({
            success: true,
            txId: result.txId,
            outcome: result.outcome,
            amount: result.payout || '0' // UI calls this 'amount' in the response
        });
    } catch (error) {
        console.error('Error in /api/compute-bet:', error);
        res.status(500).json({ error: error instanceof Error ? error.message : 'Compute bet failed' });
    }
});

app.post('/api/withdraw', async (req, res) => {
    try {
        const { depositIndex } = req.body;
        if (depositIndex === undefined) {
            return res.status(400).json({ error: 'depositIndex is required' });
        }
        console.log(`Processing withdraw request: depositIndex=${depositIndex}`);
        const result = await contractService.handleWithdraw(depositIndex);
        console.log('Withdrawal successful:', result);

        // UI expects { success, txId, payout }
        // contractService returns 'amount', but UI expects 'payout'
        res.json({
            success: true,
            txId: result.txId,
            payout: result.amount // Rename amount to payout
        });
    } catch (error) {
        console.error('Error in /api/withdraw:', error);
        res.status(500).json({ error: error instanceof Error ? error.message : 'Withdrawal failed' });
    }
});

app.post('/api/set-lastblock', async (req, res) => {
    try {
        const { blockHeight } = req.body;
        if (!blockHeight || blockHeight <= 0) {
            return res.status(400).json({ error: 'Invalid blockHeight' });
        }
        console.log(`Processing set-lastblock request: blockHeight=${blockHeight}`);
        const result = await contractService.handleSetLastBlock(blockHeight);
        console.log('Set lastblock successful:', result);
        res.json(result);
    } catch (error) {
        console.error('Error in /api/set-lastblock:', error);
        res.status(500).json({ error: error instanceof Error ? error.message : 'Set lastblock failed' });
    }
});

// --- Background last block updater ---
let isUpdatingLastBlock = false;
setInterval(async () => {
    if (isUpdatingLastBlock) return;
    isUpdatingLastBlock = true;
    try {
        // Get current contract state
        const state = await contractService.getState();
        const currentLastBlock = parseInt(state.stateProps?.lastBlock || '0');
        // Get latest block height from WhatsOnChain
        const resp = await fetch('https://api.whatsonchain.com/v1/bsv/main/chain/info');
        const data = await resp.json();
        const latestBlock = data.blocks;
        if (latestBlock > currentLastBlock) {
            console.log(`[Auto] New block detected: ${latestBlock} > ${currentLastBlock}. Updating lastBlock...`);
            try {
                const result = await contractService.handleSetLastBlock(latestBlock);
                console.log(`[Auto] set_lastblock tx: ${result.txId} for block ${latestBlock}`);
            } catch (err) {
                console.error('[Auto] Error in auto set_lastblock:', err);
            }
        }
    } catch (err) {
        console.error('[Auto] Error in last block updater:', err);
    } finally {
        isUpdatingLastBlock = false;
    }
}, 60000);

app.listen(port, () => {
    console.log(`Server running at http://localhost:${port}`);
}); 