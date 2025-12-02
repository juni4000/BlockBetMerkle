import { ContractState, Bet, Deposit } from '../types';
import { ALLOWED_MULTIPLIERS } from '../constants';

// Configuration
const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:3000/api';

// Helper: Convert PubKeyHash to placeholder address (backend uses PubKeyHash, UI expects address)
// Note: This is a temporary solution. Ideally, backend should return actual addresses.
const pubKeyHashToAddress = (pubKeyHash: string | undefined): string => {
  // Handle missing or undefined pubKeyHash
  if (!pubKeyHash || typeof pubKeyHash !== 'string') {
    return 'Unknown';
  }
  // For now, return truncated hash as identifier
  // In production, you'd convert PubKeyHash to proper Bitcoin address
  return `addr_${pubKeyHash.substring(0, 12)}...`;
};

// Helper: Make API request with error handling
async function apiRequest<T>(endpoint: string, options?: RequestInit): Promise<T> {
  const url = `${API_BASE_URL}${endpoint}`;

  try {
    const response = await fetch(url, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...options?.headers,
      },
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({ error: 'Request failed' }));
      throw new Error(errorData.error || `HTTP ${response.status}: ${response.statusText}`);
    }

    return await response.json();
  } catch (error) {
    console.error(`API request failed for ${endpoint}:`, error);
    throw error;
  }
}

export const apiService = {
  /**
   * Get current contract state
   * Transforms backend response to UI-compatible format
   */
  getState: async (): Promise<ContractState> => {
    const data = await apiRequest<any>('/state');

    // Transform backend response to UI format
    const stateProps = {
      lastBlock: BigInt(data.stateProps.lastBlock),
      bank: BigInt(data.stateProps.bank),
      lockedBank: BigInt(data.stateProps.lockedBank),
      totalDeposits: BigInt(data.stateProps.totalDeposits),
      activeUsers: BigInt(data.stateProps.activeUsers),
      usersRoot: data.stateProps.usersRoot,
      depositorsRoot: data.stateProps.depositorsRoot,
      owner: data.stateProps.owner,
    };

    // Transform active bets: backend now returns transformed data with address, slot, multiplier
    // UI expects: { slot, amount, targetBlock, multiplierIndex, multiplier, address, status }
    const activeBets: Bet[] = (data.activeBets || data.parsedActiveBets || []).map((bet: any) => ({
      slot: bet.slot !== undefined ? bet.slot : parseInt(bet.userIndex),
      amount: BigInt(bet.amount),
      targetBlock: BigInt(bet.targetBlock),
      multiplierIndex: bet.multiplierIndex,
      multiplier: bet.multiplier || ALLOWED_MULTIPLIERS[bet.multiplierIndex],
      address: bet.address || pubKeyHashToAddress(bet.pubKeyHash), // Use backend address if available
      status: bet.status || 'active' as const,
    }));

    // Transform deposits: backend now returns transformed data with address, status
    // UI expects: { index, amount, address, status }
    const deposits: Deposit[] = (data.activeDeposits || data.parsedActiveDeposits || []).map((deposit: any) => ({
      index: parseInt(deposit.index),
      amount: BigInt(deposit.amount),
      address: deposit.address || pubKeyHashToAddress(deposit.pubKeyHash), // Use backend address if available
      status: deposit.status || 'active' as const,
    }));

    return {
      stateProps,
      activeBets,
      deposits,
    };
  },

  /**
   * CLIENT-SIDE SIGNING: Add bet using user's wallet
   * @param amountNum - Bet amount in satoshis
   * @param targetBlockOffset - Number of blocks to wait before bet can be computed
   * @param multiplierIndex - Index in ALLOWED_MULTIPLIERS array (0-15)
   * @param userPubKey - User's public key from wallet
   * @param walletProvider - Wallet provider for signing
   */
  addBetClientSigned: async (
    amountNum: number,
    targetBlockOffset: number,
    multiplierIndex: number,
    userPubKey: string,
    walletProvider: any
  ): Promise<{ success: boolean; txId: string; userIndex: number }> => {
    console.log('[apiService] addBetClientSigned - HYBRID SIGNING approach');

    // Step 1: Get user's payment UTXOs from wallet
    console.log('[apiService] Step 1: Getting user UTXOs from wallet...');

    let userUtxos: any[];
    try {
      userUtxos = await walletProvider.getPaymentUtxos();
      console.log(`[apiService] Got ${userUtxos.length} UTXOs from wallet:`, userUtxos);

      if (!userUtxos || userUtxos.length === 0) {
        throw new Error('No UTXOs available in wallet. Please fund your wallet first.');
      }
    } catch (error) {
      console.error('[apiService] Failed to get UTXOs:', error);
      throw new Error(`Failed to get wallet UTXOs: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }

    // Step 2: Prepare transaction with user UTXOs
    console.log('[apiService] Step 2: Preparing transaction with user funding...');

    const prepareResponse = await apiRequest<any>('/prepare-bet', {
      method: 'POST',
      body: JSON.stringify({
        amount: amountNum,
        targetBlockOffset,
        multiplierIndex,
        userPubKey: userPubKey,
        userUtxos: userUtxos
      }),
    });

    console.log('[apiService] Prepare response:', prepareResponse);

    const { userIndex, rawTx, sigRequests } = prepareResponse;

    console.log(`[apiService] Transaction prepared with ${sigRequests ? sigRequests.length : 0} signature requests`);

    // Step 3: Request signatures from Yours Wallet for user inputs only
    console.log('[apiService] Step 3: Requesting signatures from wallet for user inputs...');
    console.log('[apiService] Signature requests:', sigRequests);

    let userSignatures: any[];
    try {
      // Check if wallet supports getSignatures
      if (typeof walletProvider.getSignatures !== 'function') {
        throw new Error('Wallet does not support getSignatures() method required for hybrid signing');
      }

      const getSignaturesResponse = await walletProvider.getSignatures({
        rawtx: rawTx,
        sigRequests: sigRequests
      });

      console.log('[apiService] Wallet returned signatures:', getSignaturesResponse);
      userSignatures = getSignaturesResponse;

      if (!userSignatures || userSignatures.length === 0) {
        throw new Error('Wallet did not return any signatures');
      }

      console.log(`[apiService] Successfully obtained ${userSignatures.length} signature(s) from wallet`);
    } catch (error) {
      console.error('[apiService] Wallet signing failed:', error);
      throw new Error(`Wallet signing failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }

    // Step 4: Send user signatures to backend for final broadcast
    console.log('[apiService] Step 4: Sending signatures to backend for broadcast...');

    const broadcastResponse = await apiRequest<any>('/broadcast-bet', {
      method: 'POST',
      body: JSON.stringify({
        userSignatures: userSignatures,
        userIndex: userIndex,
      }),
    });

    console.log('[apiService] Broadcast successful:', broadcastResponse);

    return {
      success: true,
      txId: broadcastResponse.txId,
      userIndex: parseInt(broadcastResponse.userIndex),
    };
  },

  /**
   * LEGACY: Add a new bet (uses TestWallet for signing)
   * @param amountNum - Bet amount in satoshis
   * @param targetBlockOffset - Number of blocks to wait before bet can be computed
   * @param multiplierIndex - Index in ALLOWED_MULTIPLIERS array (0-15)
   * @param userAddress - User's wallet address
   * @param userPubKey - User's public key from wallet (optional, falls back to TestWallet)
   */
  addBet: async (
    amountNum: number,
    targetBlockOffset: number,
    multiplierIndex: number,
    userAddress: string,
    userPubKey: string | null
  ): Promise<{ success: boolean; txId: string; userIndex: number }> => {
    console.log('[apiService] addBet called with:', {
      amount: amountNum,
      targetBlockOffset,
      multiplierIndex,
      userPubKey: userPubKey ? userPubKey.substring(0, 20) + '...' : 'none'
    });

    const requestBody = {
      amount: amountNum,
      targetBlockOffset,
      multiplierIndex,
      userPubKey: userPubKey || undefined, // Send pubKey if available
    };

    console.log('[apiService] Sending POST to /add-bet:', requestBody);

    const result = await apiRequest<any>('/add-bet', {
      method: 'POST',
      body: JSON.stringify(requestBody),
    });

    console.log('[apiService] Received response from /add-bet:', result);

    return {
      success: true,
      txId: result.txId,
      userIndex: parseInt(result.userIndex),
    };
  },

  /**
   * Make a deposit to the liquidity pool
   * @param amountNum - Deposit amount in satoshis
   * @param userAddress - User's wallet address
   * @param userPubKey - User's public key from wallet (optional, falls back to TestWallet)
   */
  deposit: async (
    amountNum: number,
    userAddress: string,
    userPubKey: string | null
  ): Promise<{ success: boolean; txId: string; depositIndex: number }> => {
    const result = await apiRequest<any>('/deposit', {
      method: 'POST',
      body: JSON.stringify({
        amount: amountNum,
        userPubKey: userPubKey || undefined, // Send pubKey if available
      }),
    });

    return {
      success: true,
      txId: result.txId,
      depositIndex: parseInt(result.depositIndex),
    };
  },

  /**
   * Compute a bet result after target block is reached
   * @param slot - The bet slot/userIndex to compute
   */
  computeBet: async (
    slot: number
  ): Promise<{ success: boolean; txId: string; outcome: 'win' | 'loss'; amount: number }> => {
    const result = await apiRequest<any>('/compute-bet', {
      method: 'POST',
      body: JSON.stringify({
        userIndex: slot, // Backend expects 'userIndex'
      }),
    });

    return {
      success: true,
      txId: result.txId,
      outcome: result.outcome,
      amount: result.payout ? parseInt(result.payout) : 0,
    };
  },

  /**
   * Withdraw a deposit from the liquidity pool
   * @param depositIndex - Index of the deposit to withdraw
   */
  withdraw: async (
    depositIndex: number
  ): Promise<{ success: boolean; txId: string; payout: number }> => {
    const result = await apiRequest<any>('/withdraw', {
      method: 'POST',
      body: JSON.stringify({
        depositIndex,
      }),
    });

    return {
      success: true,
      txId: result.txId,
      payout: parseInt(result.amount),
    };
  },
};
