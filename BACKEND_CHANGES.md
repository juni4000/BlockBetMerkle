# Backend Changes for Full UI Compatibility (Option 2)

This document outlines the changes needed in your backend to make it fully compatible with the BlockBet Pool UI without requiring the adapter layer.

## Overview

Currently, the UI uses an adapter layer (`extracted-ui/services/apiService.ts`) to transform backend responses. These changes would eliminate the need for that adapter by making the backend return UI-compatible data directly.

---

## File: `server.ts`

### Change 1: Transform `/api/state` Response

**Location**: `server.ts:42-54`

**Current Code:**
```typescript
app.get('/api/state', async (req, res) => {
    try {
        const state = await contractService.getState();
        if (!state.error) {
            contractServiceReady = true;
            console.log('Contract service is now ready');
        }
        res.json(state);
    } catch (error) {
        console.error('Error in /api/state:', error);
        res.status(500).json({ error: 'Failed to get contract state' });
    }
});
```

**Proposed Change:**
```typescript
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
            activeBets: state.parsedActiveBets?.map((bet: any) => ({
                slot: parseInt(bet.userIndex),
                amount: bet.amount, // Keep as string for JSON
                targetBlock: bet.targetBlock,
                multiplierIndex: bet.multiplierIndex,
                multiplier: ALLOWED_MULTIPLIERS[bet.multiplierIndex], // Add computed multiplier
                address: convertPubKeyHashToAddress(bet.pubKeyHash), // Convert to address
                status: 'active'
            })) || [],
            deposits: state.parsedActiveDeposits?.map((deposit: any) => ({
                index: parseInt(deposit.index),
                amount: deposit.amount,
                address: convertPubKeyHashToAddress(deposit.pubKeyHash),
                status: 'active'
            })) || []
        };

        res.json(transformedState);
    } catch (error) {
        console.error('Error in /api/state:', error);
        res.status(500).json({ error: 'Failed to get contract state' });
    }
});
```

**Why**: Adds `multiplier`, `status`, and `address` fields, maps `userIndex` to `slot`.

---

### Change 2: Add Helper Functions

**Location**: Add near top of `server.ts` (after imports)

```typescript
import { ContractService } from './services/contractService';
import { bsv } from 'scrypt-ts';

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
```

**Why**: Provides multiplier lookup and address conversion utilities.

---

### Change 3: Update `/api/add-bet` Response

**Location**: `server.ts:72-83`

**Current Code:**
```typescript
app.post('/api/add-bet', async (req, res) => {
    try {
        const { amount, targetBlockOffset, multiplierIndex, userIndex } = req.body;
        console.log(`Processing add-bet request: amount=${amount}, targetBlockOffset=${targetBlockOffset}, multiplierIndex=${multiplierIndex}, userIndex=${userIndex || 'auto'}`);
        const result = await contractService.handleAddBet(amount, targetBlockOffset, multiplierIndex, userIndex);
        console.log('Add bet successful:', result);
        res.json(result);
    } catch (error) {
        console.error('Error in /api/add-bet:', error);
        res.status(500).json({ error: error instanceof Error ? error.message : 'Add bet failed' });
    }
});
```

**Proposed Change:**
```typescript
app.post('/api/add-bet', async (req, res) => {
    try {
        const { amount, targetBlockOffset, multiplierIndex, userIndex } = req.body;
        console.log(`Processing add-bet request: amount=${amount}, targetBlockOffset=${targetBlockOffset}, multiplierIndex=${multiplierIndex}, userIndex=${userIndex || 'auto'}`);
        const result = await contractService.handleAddBet(amount, targetBlockOffset, multiplierIndex, userIndex);
        console.log('Add bet successful:', result);

        // UI expects 'userIndex' field (already present)
        res.json({
            success: true,
            txId: result.txId,
            userIndex: result.userIndex
        });
    } catch (error) {
        console.error('Error in /api/add-bet:', error);
        res.status(500).json({ error: error instanceof Error ? error.message : 'Add bet failed' });
    }
});
```

**Why**: Ensures consistent response format with `success` flag.

---

### Change 4: Update `/api/compute-bet` Response

**Location**: `server.ts:85-99`

**Current Code:**
```typescript
app.post('/api/compute-bet', async (req, res) => {
    try {
        const { userIndex } = req.body;
        if (userIndex === undefined) {
            return res.status(400).json({ error: 'userIndex is required' });
        }
        console.log(`Processing compute-bet request: userIndex=${userIndex}`);
        const result = await contractService.handleComputeBet(userIndex);
        console.log('Compute bet successful:', result);
        res.json(result);
    } catch (error) {
        console.error('Error in /api/compute-bet:', error);
        res.status(500).json({ error: error instanceof Error ? error.message : 'Compute bet failed' });
    }
});
```

**Proposed Change:**
```typescript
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
```

**Why**: Renames `payout` to `amount` for UI consistency, adds `success` flag.

---

### Change 5: Update `/api/withdraw` Response

**Location**: `server.ts:101-115`

**Current Code:**
```typescript
app.post('/api/withdraw', async (req, res) => {
    try {
        const { depositIndex } = req.body;
        if (depositIndex === undefined) {
            return res.status(400).json({ error: 'depositIndex is required' });
        }
        console.log(`Processing withdraw request: depositIndex=${depositIndex}`);
        const result = await contractService.handleWithdraw(depositIndex);
        console.log('Withdrawal successful:', result);
        res.json(result);
    } catch (error) {
        console.error('Error in /api/withdraw:', error);
        res.status(500).json({ error: error instanceof Error ? error.message : 'Withdrawal failed' });
    }
});
```

**Proposed Change:**
```typescript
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
        // contractService already returns 'amount', but UI expects 'payout'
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
```

**Why**: Renames `amount` to `payout` for UI consistency, adds `success` flag.

---

### Change 6: Update `/api/deposit` Response

**Location**: `server.ts:56-70`

**Current Code:**
```typescript
app.post('/api/deposit', async (req, res) => {
    try {
        const { amount } = req.body;
        if (!amount || amount <= 0) {
            return res.status(400).json({ error: 'Invalid amount' });
        }
        console.log(`Processing deposit request: amount=${amount}`);
        const result = await contractService.handleDeposit(amount);
        console.log('Deposit successful:', result);
        res.json(result);
    } catch (error) {
        console.error('Error in /api/deposit:', error);
        res.status(500).json({ error: error instanceof Error ? error.message : 'Deposit failed' });
    }
});
```

**Proposed Change:**
```typescript
app.post('/api/deposit', async (req, res) => {
    try {
        const { amount } = req.body;
        if (!amount || amount <= 0) {
            return res.status(400).json({ error: 'Invalid amount' });
        }
        console.log(`Processing deposit request: amount=${amount}`);
        const result = await contractService.handleDeposit(amount);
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
```

**Why**: Ensures consistent response format with `success` flag.

---

## File: `services/contractService.ts`

### Change 7: Export Multiplier Table

**Location**: `contractService.ts:338-342`

**Current Code:**
```typescript
// Store multiplier values for each index
private multiplierTable = [
    1.5, 2.0, 2.5, 3.0, 3.5, 4.0, 5.0, 6.0,
    7.0, 8.0, 10.0, 12.0, 15.0, 20.0, 25.0, 30.0
];
```

**Proposed Change:**
```typescript
// Store multiplier values for each index (also export for server.ts)
private multiplierTable = [
    1.5, 2.0, 2.5, 3.0, 3.5, 4.0, 5.0, 6.0,
    7.0, 8.0, 10.0, 12.0, 15.0, 20.0, 25.0, 30.0
];

// Export for use in server.ts
static ALLOWED_MULTIPLIERS = [
    2, 3, 4, 5, 6, 7, 8, 9,
    10, 20, 30, 50, 100, 150, 200, 500
];
```

**Why**: Makes multiplier table available to server for response transformation.

---

## Summary of Changes

| File | Lines | Change Type | Purpose |
|------|-------|-------------|---------|
| `server.ts` | 1-20 | Add | Import helper functions and constants |
| `server.ts` | 42-54 | Modify | Transform `/api/state` response format |
| `server.ts` | 72-83 | Modify | Standardize `/api/add-bet` response |
| `server.ts` | 85-99 | Modify | Rename `payout` to `amount` in compute-bet |
| `server.ts` | 101-115 | Modify | Rename `amount` to `payout` in withdraw |
| `server.ts` | 56-70 | Modify | Standardize `/api/deposit` response |
| `contractService.ts` | 338-342 | Add | Export multiplier constants |

---

## Benefits of These Changes

1. **Eliminates Adapter Layer**: UI can call backend directly without transformations
2. **Consistent API**: All endpoints return standardized response format with `success` flag
3. **Better Type Safety**: Computed fields like `multiplier` and `status` included in responses
4. **Address Display**: Real Bitcoin addresses instead of truncated hashes
5. **Cleaner Code**: Less duplication between UI and backend

---

## Implementation Priority

### High Priority (Required for basic functionality)
- ✅ Change 2: Helper functions (multipliers, address conversion)
- ✅ Change 1: Transform `/api/state` response

### Medium Priority (Improves UX)
- ✅ Change 3-6: Standardize all endpoint responses
- ✅ Change 7: Export multiplier table

### Low Priority (Nice to have)
- Add validation for multiplier indices
- Add request logging middleware
- Add rate limiting for public deployments

---

## Testing

After implementing these changes, test each endpoint:

```bash
# Test state endpoint
curl http://localhost:3000/api/state

# Test add-bet
curl -X POST http://localhost:3000/api/add-bet \
  -H "Content-Type: application/json" \
  -d '{"amount": 1000, "targetBlockOffset": 2, "multiplierIndex": 0}'

# Test compute-bet
curl -X POST http://localhost:3000/api/compute-bet \
  -H "Content-Type: application/json" \
  -d '{"userIndex": 0}'
```

Verify responses match the UI's expected format.
