import {
    bsv,
    TestWallet,
    ByteString,
    MethodCallOptions,
    PubKey,
    PubKeyHash,
    Utils,
    hash160,
    hash256,
    sha256,
    toByteString,
    FixedArray,
    findSig,
    len,
    slice,
    reverseByteString,
    StatefulNext,
    Scrypt,
    TaalProvider,
    Sha256,
    toHex,
    int2ByteString,
    ContractTransaction,
    UTXO,
    Signer,
    Provider,
    ProviderEvent,
    AddressOption,
    UtxoQueryOptions,
    TxHash,
    WhatsonchainProvider,
    Sig,
    Tx,
    Ripemd160,
    HashedMap,
    SignatureResponse,
} from 'scrypt-ts';
import { BlockBetPoolMerkle } from '../contracts/BlockBetPoolMerkle';
import { MerkleProof, Blockchain, BlockHeader, MerklePath, Node } from 'scrypt-ts-lib';
import { MerkleManager } from '../contracts/MerkleManager';
import axios from 'axios';
import artifact from '../artifacts/contracts/BlockBetPoolMerkle.json';
import * as fs from 'fs/promises';
import * as path from 'path';
import superagent from 'superagent'

// Global provider and instance
let globalProvider: ArcTaalProvider | null = null;
let globalInstance: BlockBetPoolMerkle | null = null;

// --- START: Custom ArcTaalProvider ---
class ArcTaalProvider extends Provider {
    private apiKey: string;
    private network: bsv.Networks.Network;
    private whatsonchainProvider: WhatsonchainProvider; // For other provider methods
    private wocProvider: WhatsonchainProvider;
    private connected: boolean = false;

    constructor(apiKey: string, network: bsv.Networks.Network = bsv.Networks.mainnet) {
        super();
        this.apiKey = apiKey;
        this.network = network;
        // Use WhatsonchainProvider for non-broadcast functions like listUnspent, getBalance, etc.
        this.whatsonchainProvider = new WhatsonchainProvider(this.network);
        this.wocProvider = new WhatsonchainProvider(bsv.Networks.testnet);
        this._initializeConnection(); // Initialize event listeners
    }

    get apiPrefix(): string {
        // Define the base URL for the ARC API
        return 'https://arc.taal.com/v1';
    }

    isConnected(): boolean {
        // Rely on WhatsonchainProvider for connection status for other functionalities
        return this.whatsonchainProvider.isConnected();
    }

    async connect(): Promise<this> {
        try {
            await this.whatsonchainProvider.connect(); // Connect underlying provider
            this.emit(ProviderEvent.Connected, true);
        } catch (error) {
            this.emit(ProviderEvent.Connected, false);
            throw error;
        }
        return this;
    }

    updateNetwork(network: bsv.Networks.Network): void {
        this.network = network;
        this.whatsonchainProvider.updateNetwork(network); // Update underlying provider
        this.emit(ProviderEvent.NetworkChange, network);
    }

    getNetwork(): bsv.Networks.Network {
        return this.network;
    }

    async waitForTransactionConfirmation(txId: string, maxAttempts = 10, delay = 5000): Promise<boolean> {
        for (let attempt = 0; attempt < maxAttempts; attempt++) {
            try {
                const status = await this.getTransactionStatus(txId);
                console.log(`Transaction ${txId} status:`, status);

                if (status.txStatus === 'SEEN_ON_NETWORK' || status.txStatus === 'CONFIRMED') {
                    return true;
                }

                if (status.txStatus === 'SEEN_IN_ORPHAN_MEMPOOL') {
                    console.log(`Transaction ${txId} still in orphan mempool, waiting...`);
                    await new Promise(resolve => setTimeout(resolve, delay));
                    continue;
                }

                if (status.txStatus === 'DOUBLE_SPEND_ATTEMPTED') {
                    console.log(`Transaction ${txId} had a double spend attempt, may need to be rebroadcast or use a different wallet`);
                    return false;
                }

                if (status.txStatus === 'UNKNOWN' || status.txStatus === 'NOT_FOUND') {
                    console.log(`Transaction ${txId} not found, may need to be rebroadcast`);
                    return false;
                }
            } catch (error) {
                console.error(`Error checking transaction status:`, error);
            }
            await new Promise(resolve => setTimeout(resolve, delay));
        }
        return false;
    }

    async sendRawTransaction(rawTxHex: string): Promise<TxHash> {
        await this._ready();

        const broadcastUrl = `${this.apiPrefix}/tx`;
        const size = Math.max(1, rawTxHex.length / 2 / 1024);
        const timeout = Math.max(10000, 1000 * size);

        try {
            console.log(`Broadcasting Tx to ARC: ${broadcastUrl}`);
            const res = await superagent
                .post(broadcastUrl)
                .timeout({
                    response: timeout,
                    deadline: 60000,
                })
                .set('Content-Type', 'application/json')
                .set('Authorization', `Bearer ${this.apiKey}`)
                .send({ rawTx: rawTxHex });

            if (res.body && res.body.txid) {
                console.log(`ARC Broadcast Response: Status ${res.status}, Body:`, res.body);
                
                // Wait for transaction to be seen on network
                const confirmed = await this.waitForTransactionConfirmation(res.body.txid);
                if (!confirmed) {
                    // Check transaction status for specific issues
                    const status = await this.getTransactionStatus(res.body.txid);
                    if (status.txStatus === 'DOUBLE_SPEND_ATTEMPTED') {
                        throw new Error(`Transaction ${res.body.txid} DOUBLE_SPEND_ATTEMPTED - Please wait for confirmation or use another wallet`);
                    } else {
                        throw new Error(`Transaction ${res.body.txid} failed to be confirmed on network`);
                    }
                }
                
                return res.body.txid;
            } else {
                throw new Error(`ARC Broadcast Error: Unexpected response format. Status: ${res.status}, Body: ${JSON.stringify(res.body)}`);
            }
        } catch (error: any) {
            console.error("ARC Broadcast Failed:", error);
            let errorMessage = `ARC Broadcast ERROR: ${error.message}`;
            if (error.response && error.response.body) {
                console.error("ARC Error Response Body:", error.response.body);
                errorMessage += ` - ${JSON.stringify(error.response.body)}`;
            }
            throw new Error(errorMessage);
        }
    }

    // Delegate other necessary Provider methods to WhatsonchainProvider
    async listUnspent(address: AddressOption, options?: UtxoQueryOptions): Promise<UTXO[]> {
        await this._ready();
        return this.whatsonchainProvider.listUnspent(address, options);
    }

    async getBalance(address: AddressOption): Promise<{ confirmed: number; unconfirmed: number }> {
         await this._ready();
        return this.whatsonchainProvider.getBalance(address);
    }

    async getTransaction(txHash: TxHash): Promise<bsv.Transaction> {
        await this._ready();
        return this.whatsonchainProvider.getTransaction(txHash);
    }

    async getFeePerKb(): Promise<number> {
        await this._ready();
        // ARC requires sufficient fees - using 100 sat/KB as specified
        const feeRate = 100;
        console.log(`[ArcTaalProvider] Returning fee rate: ${feeRate} sat/KB`);
        return feeRate;
    }

    async getTransactionStatus(txId: string): Promise<any> {
        await this._ready();

        // Try TAAL ARC first
        const arcUrl = `${this.apiPrefix}/tx/${txId}`;
        try {
            console.log(`Checking transaction status at TAAL ARC: ${arcUrl}`);
            const res = await superagent
                .get(arcUrl)
                .set('Authorization', `Bearer ${this.apiKey}`)
                .set('Content-Type', 'application/json');

            console.log(`Transaction status response from ARC:`, res.body);
            return res.body;
        } catch (arcError: any) {
            console.log(`ARC lookup failed, falling back to WhatsOnChain...`);

            // Fallback to WhatsOnChain for transaction verification
            const networkPrefix = this.network === bsv.Networks.mainnet ? 'main' : 'test';
            const wocUrl = `https://api.whatsonchain.com/v1/bsv/${networkPrefix}/tx/${txId}`;

            try {
                console.log(`Checking transaction status at WhatsOnChain: ${wocUrl}`);
                const wocRes = await superagent.get(wocUrl);

                console.log(`Transaction found on WhatsOnChain`);

                // Transform WhatsOnChain response to ARC format
                const confirmations = wocRes.body.confirmations || 0;
                return {
                    txStatus: confirmations > 0 ? 'CONFIRMED' : 'SEEN_ON_NETWORK',
                    txid: txId,
                    confirmations: confirmations,
                    blockHash: wocRes.body.blockhash,
                    blockHeight: wocRes.body.blockheight
                };
            } catch (wocError: any) {
                console.error(`Transaction not found on WhatsOnChain either`);
                if (wocError.response && wocError.response.status === 404) {
                    return {
                        txStatus: 'NOT_FOUND',
                        txid: txId
                    };
                }
                throw wocError;
            }
        }
    }

    // _fetchFeePerKb is not needed if using Whatsonchain's getFeePerKb
}
// --- END: Custom ArcTaalProvider ---

// Types for UI data
interface BetData {
    userIndex: number;
    amount: string;
    targetBlock: string;
    multiplierIndex: number;
}

interface CompletedBetData extends BetData {
    txId: string;
    outcome: 'win' | 'loss';
    randomNumber: string;
    payout?: string;
}

interface DepositData {
    index: number;
    amount: string;
    pubKeyHash: string;
}

interface BlockInfo {
    height: number;
    hash: string;
    timestamp: number;
}

interface DepositHistoryItem {
    depositIndex: string;
    amount: string;
    pubKeyHash: string;
    timestamp: number;
    txId: string;
}

interface WithdrawalHistoryItem {
    depositIndex: string;
    amount: string;
    timestamp: number;
    txId: string;
}

interface LastBlockHistoryItem {
    txId: string;
    blockHeight: number;
    timestamp: number;
}

export class ContractService {
    private owner_WIF: string;
    private user1_WIF: string;
    private user2_WIF: string;
    private user3_WIF: string;
    private API_KEY: string;
    private TAAL_API_KEY: string;
    private MERKLE_TREE_DEPTH: number;
    private MAX_ENTRIES: bigint;
    private USER_DATA_SIZE: bigint;
    private DEPOSIT_DATA_SIZE: bigint;
    private STATE_FILE_PATH: string;

    private ownerWallet: TestWallet | null = null;
    private user1Wallet: TestWallet | null = null;
    private ownerPubKey: bsv.PublicKey | null = null;
    private userPubKey: bsv.PublicKey | null = null;
    private ownerPubKeyHash: PubKeyHash | null = null;
    private userPubKeyHash: PubKeyHash | null = null;
    private instance: BlockBetPoolMerkle | null = null;
    private currentUtxo: UTXO | undefined = undefined;
    private usersTreeManager: MerkleManager | null = null;
    private depositorsTreeManager: MerkleManager | null = null;
    private activeBets: Map<bigint, ByteString> = new Map();
    private activeDeposits: Map<bigint, ByteString> = new Map();
    private completedBets: Map<string, CompletedBetData> = new Map();
    private depositHistory: DepositHistoryItem[] = [];
    private withdrawalHistory: WithdrawalHistoryItem[] = [];
    private lastBlockHistory: LastBlockHistoryItem[] = [];

    // Store multiplier values for each index
    private multiplierTable = [
        1.5, 2.0, 2.5, 3.0, 3.5, 4.0, 5.0, 6.0,
        7.0, 8.0, 10.0, 12.0, 15.0, 20.0, 25.0, 30.0
    ];

    // Export for use in server.ts and UI
    static ALLOWED_MULTIPLIERS = [
        2, 3, 4, 5, 6, 7, 8, 9,
        10, 20, 30, 50, 100, 150, 200, 500
    ];

    constructor() {
        // Initialize from environment variables or config
        this.user1_WIF = Buffer.from("S3ppMUpTYmVFZUtOUHJFZ3hxREppVmpmZnQ3dm90c2NDNWlIRGVmNmdrQmNiQWs1UnlDaQ==", 'base64').toString('utf-8');
        // {
        //     "address": "1BSViackk3zpnUgRY5po3ChXHfs3dYC8i4",
        //     "privateKeyWIF": "L1bEfkGi8EWXb1rVDg3QL7f2zUhVmo8iWb5qs1f3Prw6WPqMJVHq",
        this.user2_WIF = Buffer.from("L1bEfkGi8EWXb1rVDg3QL7f2zUhVmo8iWb5qs1f3Prw6WPqMJVHq", 'base64').toString('utf-8');
        // {
        //     "address": "1CSWwL3z8YvApRtfsHGktZ7xLx1gnu25N2",
        //     "privateKeyWIF": "Kye6uKySpFvTaEXgogQK1YmC5tJLF9xKUsqNHvu1g8WMJMYjrBnu",
        this.user3_WIF = Buffer.from("Kye6uKySpFvTaEXgogQK1YmC5tJLF9xKUsqNHvu1g8WMJMYjrBnu", 'base64').toString('utf-8');
        this.owner_WIF = Buffer.from("TDExN1JFdFJZUlVkR0hzRFozekhmQkVVREtRRVhCS1hQVm1FZkZ0d2E0M0JoVTM5NmZ2cQ==", 'base64').toString('utf-8');
        this.API_KEY = '4T2vKkTNg7tfaOVsvmOeEh7E1rMUNk9dbYfjCejmLY6A6R2n';
        this.TAAL_API_KEY = 'mainnet_bf0d115a342ef216d0445041cb405a37';
        this.MERKLE_TREE_DEPTH = 10;
        this.MAX_ENTRIES = 1000n;
        this.USER_DATA_SIZE = 35n;
        this.DEPOSIT_DATA_SIZE = 28n;
        this.STATE_FILE_PATH = path.join(__dirname, '../contract_state.json');

        this.initialize();
    }

    private async initialize() {
        try {
            console.log('ContractService initialization started...');
            
            console.log('Setting up private keys...');
            const privateKeyOwner = bsv.PrivateKey.fromWIF(this.owner_WIF);
            const privateKeyUser = bsv.PrivateKey.fromWIF(this.user1_WIF);
            
            // Initialize global provider if not already set
            if (!globalProvider) {
                console.log('Setting up global ArcTaalProvider...');
                globalProvider = new ArcTaalProvider(this.TAAL_API_KEY, bsv.Networks.mainnet);
                await globalProvider.connect();
            }
            
            console.log('Initializing Scrypt...');
            await Scrypt.init({
                apiKey: this.API_KEY,
                network: bsv.Networks.mainnet,
            });
            
            console.log('Loading BlockBetPoolMerkle artifact...');
            await BlockBetPoolMerkle.loadArtifact(artifact);

            console.log('Creating wallets...');
            this.ownerWallet = new TestWallet(privateKeyOwner, globalProvider);
            this.user1Wallet = new TestWallet(privateKeyUser, globalProvider);

            console.log('Setting up public keys...');
            this.ownerPubKey = privateKeyOwner.publicKey;
            this.userPubKey = privateKeyUser.publicKey;
            this.ownerPubKeyHash = hash160(this.ownerPubKey.toByteString());
            this.userPubKeyHash = hash160(this.userPubKey.toByteString());

            console.log('Loading contract state...');
            await this.loadContractState();
            console.log('ContractService initialization completed!');
        } catch (error) {
            console.error('Initialization failed:', error);
        }
    }

    async getState() {
        if (!this.instance) {
            return { error: 'Contract not initialized' };
        }

        // Get wallet balances
        const ownerAddress = await this.ownerWallet?.getDefaultAddress();
        const userAddress = await this.user1Wallet?.getDefaultAddress();
        
        const ownerBalance = ownerAddress ? await globalProvider?.getBalance(ownerAddress) : null;
        const userBalance = userAddress ? await globalProvider?.getBalance(userAddress) : null;

        // Process active bets for the frontend
        const parsedActiveBets = Array.from(this.activeBets.entries()).map(([userIndex, betData]) => {
            const pubKeyHash = slice(betData, 0n, 20n);
            const amount = Utils.fromLEUnsigned(slice(betData, 20n, 28n));
            const targetBlock = Utils.fromLEUnsigned(slice(betData, 28n, 32n));
            const multiplierIndex = Utils.fromLEUnsigned(slice(betData, 33n, 35n));

            return {
                userIndex: userIndex.toString(),
                pubKeyHash: toHex(pubKeyHash),
                amount: amount.toString(),
                targetBlock: targetBlock.toString(),
                multiplierIndex: Number(multiplierIndex)
            };
        });

        // Process active deposits for the frontend
        const parsedActiveDeposits = Array.from(this.activeDeposits.entries()).map(([depositIndex, depositData]) => {
            const pubKeyHash = slice(depositData, 0n, 20n);
            const amount = Utils.fromLEUnsigned(slice(depositData, 20n, 28n));

            return {
                index: depositIndex.toString(),
                pubKeyHash: toHex(pubKeyHash),
                amount: amount.toString()
            };
        });

        // Process completed bets for the frontend
        const parsedCompletedBets = Array.from(this.completedBets.entries()).map(([txId, betData]) => {
            return {
                txId,
                userIndex: betData.userIndex?.toString(),
                amount: betData.amount,
                targetBlock: betData.targetBlock,
                multiplierIndex: betData.multiplierIndex,
                outcome: betData.outcome,
                randomNumber: betData.randomNumber,
                payout: betData.payout
            };
        });

        return {
            demo_wallets_info: {
                owner: {
                    confirmed: ownerBalance?.confirmed || 0,
                    unconfirmed: ownerBalance?.unconfirmed || 0
                },
                user: {
                    confirmed: userBalance?.confirmed || 0,
                    unconfirmed: userBalance?.unconfirmed || 0
                }
            },
            stateProps: {
                usersRoot: toHex(this.instance.usersRoot),
                depositorsRoot: toHex(this.instance.depositorsRoot),
                lastBlock: this.instance.lastBlock.toString(),
                bank: this.instance.bank.toString(),
                lockedBank: this.instance.lockedBank.toString(),
                totalDeposits: this.instance.totalDeposits.toString(),
                activeUsers: this.instance.activeUsers.toString(),
                owner: toHex(this.instance.owner)
            },
            currentUtxo: this.currentUtxo ? {
                txId: this.currentUtxo.txId,
                outputIndex: this.currentUtxo.outputIndex,
                satoshis: this.currentUtxo.satoshis
            } : null,
            activeBets: parsedActiveBets,
            activeDeposits: parsedActiveDeposits,
            parsedActiveBets: parsedActiveBets,
            parsedActiveDeposits: parsedActiveDeposits,
            completedBets: parsedCompletedBets,
            depositHistory: this.depositHistory,
            withdrawalHistory: this.withdrawalHistory,
            lastBlockHistory: this.lastBlockHistory
        };
    }

    async handleDeposit(amount: number, userPubKeyHex?: string) {
        if (!this.depositorsTreeManager || !this.currentUtxo || !this.userPubKeyHash || !this.user1Wallet || !this.userPubKey) {
            throw new Error('Contract service or user wallet not fully initialized');
        }

        const depositIndex = this.findEmptyDepositSlot();
        if (depositIndex === null) {
            throw new Error('No empty deposit slots available');
        }

        // Use provided user public key or fall back to TestWallet
        let depositPubKeyHash: PubKeyHash;
        if (userPubKeyHex) {
            console.log(`[Deposit] Using provided user public key: ${userPubKeyHex}`);
            const userPubKeyBuffer = Buffer.from(userPubKeyHex, 'hex');
            depositPubKeyHash = hash160(toByteString(userPubKeyHex)) as PubKeyHash;
            console.log(`[Deposit] Computed pubKeyHash: ${toHex(depositPubKeyHash)}`);
        } else {
            console.log(`[Deposit] Using TestWallet pubKeyHash (fallback)`);
            depositPubKeyHash = this.userPubKeyHash;
        }

        const emptySlotMerklePath = this.depositorsTreeManager.getMerkleProof(Number(depositIndex)) as FixedArray<ByteString, 10>;
        const newDepositData = this.createDepositData(depositPubKeyHash, BigInt(amount));
        const newDepositLeaf = hash256(newDepositData);
        const expectedNewRoot = this.depositorsTreeManager.computeNewRoot(
            newDepositLeaf as Sha256,
            emptySlotMerklePath as unknown as FixedArray<Sha256, 10>,
            depositIndex
        );

        // Use global instance if available, otherwise fetch latest
        let depositInstance = globalInstance;
        if (!depositInstance || !depositInstance.lockingScript) {
            console.log(`[Deposit] Fetching latest instance state for UTXO: ${this.currentUtxo.txId}:${this.currentUtxo.outputIndex}`);
            try {
                depositInstance = await Scrypt.contractApi.getLatestInstance(
                    BlockBetPoolMerkle,
                    { txId: this.currentUtxo.txId, outputIndex: this.currentUtxo.outputIndex }
                );
                console.log(`[Deposit] Successfully fetched latest instance`);
                globalInstance = depositInstance;
            } catch (error: unknown) {
                console.error(`[Deposit] Error fetching latest instance:`, error);
                if (error instanceof Error) {
                    throw new Error(`Failed to fetch latest contract instance: ${error.message}`);
                }
                throw error;
            }
        } else {
            console.log(`[Deposit] Using existing global instance`);
        }

        // Connect the user's wallet as the signer for this action to the latest instance
        await depositInstance.connect(this.user1Wallet);

        // Bind the custom transaction builder to the latest instance
        depositInstance.bindTxBuilder('deposit', BlockBetPoolMerkle.buildTxForDeposit);

        const callOptions: MethodCallOptions<BlockBetPoolMerkle> = {
            fromUTXO: this.currentUtxo,
            changeAddress: await this.user1Wallet.getDefaultAddress(),
            pubKeyOrAddrToSign: this.userPubKey,
        };

        try {
            const result = await depositInstance.methods.deposit(
                depositIndex,
                this.userPubKeyHash,
                BigInt(amount),
                emptySlotMerklePath,
                callOptions
            );

            console.log(`[Deposit] Transaction successful with txId: ${result.tx.id}`);

            // Update the class's instance and UTXO state based on the result
            this.updateStateAfterCall(result);
            this.depositorsTreeManager.updateLeaf(Number(depositIndex), newDepositLeaf as Sha256);
            this.activeDeposits.set(depositIndex, newDepositData);
            
            // Add to deposit history
            const depositHistoryItem: DepositHistoryItem = {
                depositIndex: depositIndex.toString(),
                amount: amount.toString(),
                pubKeyHash: toHex(this.userPubKeyHash),
                timestamp: Date.now(),
                txId: result.tx.id
            };
            this.depositHistory.push(depositHistoryItem);
            
            await this.saveContractState();

            return {
                txId: result.tx.id,
                depositIndex: depositIndex.toString(),
                amount: amount.toString()
            };
        } catch (error: unknown) {
            console.error(`[Deposit] Error in deposit method call:`, error);
            if (error instanceof Error) {
                console.error(`[Deposit] Error details:`, error.message, error.stack);
            }
            throw error;
        }
    }

    async handleAddBet(amount: number, targetBlockOffset: number, multiplierIndex: number, userIndex?: number, userPubKeyHex?: string) {
        if (!this.usersTreeManager || !this.currentUtxo || !this.userPubKeyHash || !this.user1Wallet || !this.userPubKey || !this.instance) {
            throw new Error('Contract service or user wallet not fully initialized');
        }

        // Use provided user index or find empty slot
        const userIdx = userIndex !== undefined ?
            BigInt(userIndex) :
            this.findEmptyUserSlot();

        if (userIdx === null) {
            throw new Error('No empty user slots available');
        }

        // Validate that the slot is actually empty
        const currentLeaf = this.usersTreeManager.getLeaf(Number(userIdx));
        if (currentLeaf !== BlockBetPoolMerkle.EMPTY_USER_LEAF) {
            throw new Error(`Slot ${userIdx} is already occupied`);
        }

        // Use provided user public key or fall back to TestWallet
        let betPubKeyHash: PubKeyHash;
        if (userPubKeyHex) {
            console.log(`[AddBet] Using provided user public key: ${userPubKeyHex}`);
            const userPubKeyBuffer = Buffer.from(userPubKeyHex, 'hex');
            betPubKeyHash = hash160(toByteString(userPubKeyHex)) as PubKeyHash;
            console.log(`[AddBet] Computed pubKeyHash: ${toHex(betPubKeyHash)}`);
        } else {
            console.log(`[AddBet] Using TestWallet pubKeyHash (fallback)`);
            betPubKeyHash = this.userPubKeyHash;
        }

        const targetBlock = this.instance.lastBlock + BigInt(targetBlockOffset);
        const newUserData = this.createUserData(
            betPubKeyHash,
            BigInt(amount),
            targetBlock,
            BigInt(multiplierIndex)
        );

        const emptySlotMerklePath = this.usersTreeManager.getMerkleProof(Number(userIdx)) as FixedArray<ByteString, 10>;
        const newUserLeaf = hash256(newUserData);
        const expectedNewRoot = this.usersTreeManager.computeNewRoot(
            newUserLeaf as Sha256,
            emptySlotMerklePath as unknown as FixedArray<Sha256, 10>,
            userIdx
        );

        console.log("[AddBet] Building add_bet TX. Expected state:", {
            usersRoot: toHex(expectedNewRoot),
            activeUsers: (this.instance.activeUsers + 1n).toString(),
            lockedBank: (this.instance.lockedBank + BigInt(amount)).toString()
        });

        // Use global instance if available, otherwise fetch latest
        let betInstance = globalInstance;
        if (!betInstance || !betInstance.lockingScript) {
            console.log(`[AddBet] Fetching latest instance state for UTXO: ${this.currentUtxo.txId}:${this.currentUtxo.outputIndex}`);
            try {
                betInstance = await Scrypt.contractApi.getLatestInstance(
                    BlockBetPoolMerkle,
                    { txId: this.currentUtxo.txId, outputIndex: this.currentUtxo.outputIndex }
                );
                console.log(`[AddBet] Successfully fetched latest instance`);
                globalInstance = betInstance;
            } catch (error: unknown) {
                console.error(`[AddBet] Error fetching latest instance:`, error);
                if (error instanceof Error) {
                    throw new Error(`Failed to fetch latest contract instance: ${error.message}`);
                }
                throw error;
            }
        } else {
            console.log(`[AddBet] Using existing global instance`);
        }

        // Connect the user's wallet as the signer for this action to the latest instance
        await betInstance.connect(this.user1Wallet);

        // Bind the custom transaction builder to the latest instance
        betInstance.bindTxBuilder('add_bet', BlockBetPoolMerkle.buildTxForAddBet);

        const callOptions: MethodCallOptions<BlockBetPoolMerkle> = {
            fromUTXO: this.currentUtxo,
            changeAddress: await this.user1Wallet.getDefaultAddress(),
            pubKeyOrAddrToSign: this.userPubKey,
        };

        try {
            const result = await betInstance.methods.add_bet(
                userIdx,
                newUserData,
                emptySlotMerklePath,
                callOptions
            );

            console.log(`[AddBet] Transaction successful with txId: ${result.tx.id}`);

            // Update the class's instance and UTXO state based on the result
            this.updateStateAfterCall(result);
            this.usersTreeManager.updateLeaf(Number(userIdx), newUserLeaf as Sha256);
            this.activeBets.set(userIdx, newUserData);

            // Save contract state after successful operation
            await this.saveContractState();

            return {
                txId: result.tx.id,
                userIndex: userIdx.toString(),
                amount: amount.toString(),
                targetBlock: targetBlock.toString(),
                multiplierIndex: multiplierIndex
            };
        } catch (error: unknown) {
            console.error(`[AddBet] Error in add_bet method call:`, error);
            if (error instanceof Error) {
                console.error(`[AddBet] Error details:`, error.message, error.stack);
            }
            throw error;
        }
    }

    async handleComputeBet(userIndex: number) {
        if (!this.instance || !this.usersTreeManager || !this.currentUtxo || !this.ownerWallet || !this.ownerPubKey) {
            throw new Error('Contract service or owner wallet not fully initialized');
        }

        const userData = this.activeBets.get(BigInt(userIndex));
        if (!userData) {
            throw new Error('No active bet found for user index');
        }

        const userMerklePath = this.usersTreeManager.getMerkleProof(userIndex) as FixedArray<ByteString, 10>;
        const targetBlock = Utils.fromLEUnsigned(slice(userData, 28n, 32n));

        const blockInfo = await this.getBlockInfo(Number(targetBlock));
        const targetBlockHeader = blockInfo.header;
        const coinbaseTxId = Sha256(reverseByteString(toByteString(blockInfo.txId, false), 32n));
        const coinbaseTx = blockInfo.txbytes;
        const merkleProof = blockInfo.nodes;

        const expectedNewRoot = this.usersTreeManager.computeNewRoot(
            BlockBetPoolMerkle.EMPTY_USER_LEAF as Sha256,
            userMerklePath as unknown as FixedArray<Sha256, 10>,
            BigInt(userIndex)
        );

        // Fetch the latest instance before the call
        const latestInstance = await Scrypt.contractApi.getLatestInstance(
            BlockBetPoolMerkle,
            { txId: this.currentUtxo.txId, outputIndex: this.currentUtxo.outputIndex }
        );
        console.log("latestInstance", latestInstance);
        console.log("this.currentUtxo", this.currentUtxo);
        // Connect the owner's wallet as the signer for this action to the latest instance
        await latestInstance.connect(this.ownerWallet);
        console.log("latestInstance connected");
        // Bind the custom transaction builder to the latest instance
        latestInstance.bindTxBuilder('compute_bet', BlockBetPoolMerkle.buildTxForComputeBet);

        const callOptions: MethodCallOptions<BlockBetPoolMerkle> = {
            fromUTXO: this.currentUtxo,
            changeAddress: await this.ownerWallet.getDefaultAddress(),
            pubKeyOrAddrToSign: this.ownerPubKey,
        };

        const result = await latestInstance.methods.compute_bet(
            BigInt(userIndex),
            userData,
            userMerklePath,
            targetBlockHeader,
            coinbaseTxId,
            coinbaseTx,
            merkleProof,
            callOptions
        );

        // Extract bet data from userData for history
        const pubKeyHash = slice(userData, 0n, 20n);
        const amount = Utils.fromLEUnsigned(slice(userData, 20n, 28n));
        const multiplierIndex = Utils.fromLEUnsigned(slice(userData, 33n, 35n));
        
        // Calculate the random number from block hash (similar to contract logic)
        const blockHash = hash256(targetBlockHeader.merkleRoot);
        const randomNumber = Utils.fromLEUnsigned(slice(blockHash, len(blockHash) - 8n));
        
        // Determine outcome (win/loss) based on the same logic as in contract
        const multiplier = this.multiplierTable[Number(multiplierIndex)];
        const isWin = randomNumber % BigInt(Math.floor(multiplier)) === 0n;
        console.log("Win condition check:", { isWin, randomNumber: randomNumber.toString() });
        
        // Calculate payout if applicable
        let payout = undefined;
        if (isWin) {
            const fee = amount / 100n; // Example 1% fee
            const payoutBase = amount - fee;
            const fullPayout = payoutBase * BigInt(Math.floor(multiplier * 100)) / 100n;
            payout = fullPayout.toString();
        }
        
        // Store the completed bet in history
        const completedBet: CompletedBetData = {
            txId: result.tx.id,
            userIndex: userIndex,
            amount: amount.toString(),
            targetBlock: targetBlock.toString(),
            multiplierIndex: Number(multiplierIndex),
            outcome: isWin ? 'win' : 'loss',
            randomNumber: randomNumber.toString(),
            payout: payout
        };
        // console.log("completedBet", completedBet);
        // Use txId as key for completed bets
        this.completedBets.set(result.tx.id, completedBet);

        // Update the class's instance and UTXO state based on the result
        this.updateStateAfterCall(result);
        this.usersTreeManager.updateLeaf(userIndex, BlockBetPoolMerkle.EMPTY_USER_LEAF as Sha256);
        this.activeBets.delete(BigInt(userIndex));
        await this.saveContractState();

        return {
            txId: result.tx.id,
            userIndex: userIndex.toString(),
            targetBlock: targetBlock.toString(),
            randomNumber: randomNumber.toString(),
            outcome: isWin ? 'win' : 'loss',
            payout
        };
    }

    async handleWithdraw(depositIndex: number) {
        if (!this.instance || !this.depositorsTreeManager || !this.currentUtxo || !this.user1Wallet || !this.userPubKey) {
            throw new Error('Contract service or user wallet not fully initialized');
        }

        const depositData = this.activeDeposits.get(BigInt(depositIndex));
        if (!depositData) {
            throw new Error('No active deposit found for index');
        }

        const depositorMerklePath = this.depositorsTreeManager.getMerkleProof(depositIndex) as FixedArray<ByteString, 10>;
        const expectedNewRoot = this.depositorsTreeManager.computeNewRoot(
            BlockBetPoolMerkle.EMPTY_DEPOSIT_LEAF as Sha256,
            depositorMerklePath as unknown as FixedArray<Sha256, 10>,
            BigInt(depositIndex)
        );

        // Extract the amount from the deposit data for history
        const amount = Utils.fromLEUnsigned(slice(depositData, 20n, 28n));

        // Fetch the latest instance before the call
        const latestInstance = await Scrypt.contractApi.getLatestInstance(
            BlockBetPoolMerkle,
            { txId: this.currentUtxo.txId, outputIndex: this.currentUtxo.outputIndex }
        );

        // Connect the user's wallet as the signer for this action to the latest instance
        await latestInstance.connect(this.user1Wallet);

        // Bind the custom transaction builder to the latest instance
        latestInstance.bindTxBuilder('withdraw', BlockBetPoolMerkle.buildTxForWithdraw);

        const callOptions: MethodCallOptions<BlockBetPoolMerkle> = {
            fromUTXO: this.currentUtxo,
            changeAddress: await this.user1Wallet.getDefaultAddress(),
            pubKeyOrAddrToSign: this.userPubKey,
        };

        const result = await latestInstance.methods.withdraw(
            BigInt(depositIndex),
            depositData,
            depositorMerklePath,
            this.userPubKey.toByteString() as PubKey,
            (sigResps: SignatureResponse[]) => {
                if (!this.userPubKey) throw new Error('User public key is null');
                return findSig(sigResps, this.userPubKey);
            },
            callOptions
        );

        // Update the class's instance and UTXO state based on the result
        this.updateStateAfterCall(result);
        this.depositorsTreeManager.updateLeaf(depositIndex, BlockBetPoolMerkle.EMPTY_DEPOSIT_LEAF as Sha256);
        this.activeDeposits.delete(BigInt(depositIndex));
        
        // Add to withdrawal history
        const withdrawalHistoryItem: WithdrawalHistoryItem = {
            depositIndex: depositIndex.toString(),
            amount: amount.toString(),
            timestamp: Date.now(),
            txId: result.tx.id
        };
        this.withdrawalHistory.push(withdrawalHistoryItem);
        
        await this.saveContractState();

        return {
            txId: result.tx.id,
            depositIndex: depositIndex.toString(),
            amount: amount.toString()
        };
    }

    async handleSetLastBlock(blockHeight: number) {
        if (!this.instance || !this.currentUtxo || !this.ownerWallet || !this.ownerPubKey) {
            throw new Error('Contract service or owner wallet not fully initialized');
        }
        const blockInfo = await this.getBlockInfo(blockHeight);
        const targetHeader = blockInfo.header;
        const coinbaseTxBytes = blockInfo.txbytes;
        const coinbaseTxId = Sha256(reverseByteString(toByteString(blockInfo.txId, false), 32n));
        const merkleProof = blockInfo.nodes;
        // Fetch the latest instance before the call
        const latestInstance = await Scrypt.contractApi.getLatestInstance(
            BlockBetPoolMerkle,
            { txId: this.currentUtxo.txId, outputIndex: this.currentUtxo.outputIndex }
        );
        await latestInstance.connect(this.ownerWallet);
        latestInstance.bindTxBuilder('set_lastblock', BlockBetPoolMerkle.buildTxForSetLastBlock);
        const callOptions: MethodCallOptions<BlockBetPoolMerkle> = {
            fromUTXO: this.currentUtxo,
            changeAddress: await this.ownerWallet.getDefaultAddress(),
            pubKeyOrAddrToSign: this.ownerPubKey,
        };

        const result = await latestInstance.methods.set_lastblock(
            targetHeader,
            coinbaseTxBytes,
            coinbaseTxId,
            merkleProof,
            callOptions
        );
        console.log("result", result);
        // Update the class's instance and UTXO state based on the result
        this.updateStateAfterCall(result);
        // Add to lastBlockHistory
        this.lastBlockHistory.unshift({
            txId: result.tx.id,
            blockHeight: blockHeight,
            timestamp: Date.now()
        });
        this.lastBlockHistory = this.lastBlockHistory.slice(0, 3);
        await this.saveContractState();
        return {
            txId: result.tx.id,
            newBlockHeight: blockHeight.toString()
        };
    }

    private findEmptyDepositSlot(): bigint | null {
        if (!this.depositorsTreeManager) {
            return null;
        }
        for (let i = 0; i < Number(this.MAX_ENTRIES); i++) {
            const currentLeaf = this.depositorsTreeManager.getLeaf(i);
            if (currentLeaf === BlockBetPoolMerkle.EMPTY_DEPOSIT_LEAF) {
                return BigInt(i);
            }
        }
        return null;
    }

    private createDepositData(pubkeyHash: PubKeyHash, amount: bigint): ByteString {
        if (len(pubkeyHash) !== 20n) throw new Error("Invalid PubKeyHash length");
        const amountBytes = Utils.toLEUnsigned(amount, 8n);
        const depositData = pubkeyHash + amountBytes;
        if (len(depositData) !== this.DEPOSIT_DATA_SIZE) {
            throw new Error(`Generated depositData length ${len(depositData)} does not match expected ${this.DEPOSIT_DATA_SIZE}`);
        }
        return depositData;
    }

    private updateStateAfterCall(result: ContractTransaction, nextInstanceIndex = 0) {
        if (!result || !result.nexts || result.nexts.length <= nextInstanceIndex) {
            throw new Error("Invalid transaction result or missing next state.");
        }
        const nextStateInfo = result.nexts[nextInstanceIndex];
        const nextInstance = nextStateInfo.instance as BlockBetPoolMerkle;

        if (!nextInstance || !nextInstance.lockingScript) {
            throw new Error("Next contract instance is invalid or missing locking script.");
        }

        // Update both local and global instance
        this.instance = nextInstance;
        globalInstance = nextInstance;

        this.currentUtxo = {
            txId: result.tx.id,
            outputIndex: nextStateInfo.atOutputIndex,
            script: nextInstance.lockingScript.toHex(),
            satoshis: nextStateInfo.balance
        };
    }

    private async loadContractState(): Promise<boolean> {
        try {
            console.log(`Reading contract state from ${this.STATE_FILE_PATH}...`);
            const stateData = await fs.readFile(this.STATE_FILE_PATH, 'utf8');
            const state = JSON.parse(stateData);
            console.log(`State file loaded, initializing Merkle tree managers...`);

            this.usersTreeManager = MerkleManager.fromDumpedState(state.usersTreeState);
            this.depositorsTreeManager = MerkleManager.fromDumpedState(state.depositorsTreeState);

            if (!this.usersTreeManager || !this.depositorsTreeManager) {
                throw new Error("Failed to restore Merkle tree managers");
            }

            console.log(`Creating BlockBetPoolMerkle instance from state...`);
            this.instance = new BlockBetPoolMerkle(
                toByteString(state.stateProps.usersRoot),
                toByteString(state.stateProps.depositorsRoot),
                BigInt(state.stateProps.lastBlock),
                BigInt(state.stateProps.bank),
                BigInt(state.stateProps.lockedBank),
                BigInt(state.stateProps.totalDeposits),
                BigInt(state.stateProps.activeUsers),
                PubKeyHash(toByteString(state.stateProps.owner))
            );

            // Check transaction status of the last instance
            if (state.contractUtxo && state.contractUtxo.txId) {
                console.log(`Checking status of last instance transaction: ${state.contractUtxo.txId}`);
                try {
                    const txStatus = await globalProvider?.getTransactionStatus(state.contractUtxo.txId);
                    console.log(`Last instance transaction status:`, txStatus);

                    if (txStatus.txStatus === 'CONFIRMED' || txStatus.txStatus === 'SEEN_ON_NETWORK') {
                        console.log(`✓ Transaction ${state.contractUtxo.txId} verified on chain`);
                    } else if (txStatus.txStatus === 'SEEN_IN_ORPHAN_MEMPOOL') {
                        console.log(`⚠ Transaction ${state.contractUtxo.txId} in orphan mempool, waiting...`);
                        const confirmed = await globalProvider?.waitForTransactionConfirmation(state.contractUtxo.txId);
                        if (!confirmed) {
                            console.warn(`⚠ Transaction ${state.contractUtxo.txId} not confirmed, but continuing...`);
                        }
                    } else if (txStatus.txStatus === 'NOT_FOUND') {
                        console.warn(`⚠ Transaction ${state.contractUtxo.txId} not found in ARC or WhatsOnChain`);
                        console.log(`   This is normal for old transactions. Continuing with saved state...`);
                    }
                } catch (error) {
                    console.error(`Error checking last instance transaction status:`, error);
                    console.log(`Continuing with saved contract state despite verification error...`);
                    // Don't throw - allow the service to start with saved state
                }
            }

            // Set global instance
            if (this.ownerWallet) {
                await this.instance.connect(this.ownerWallet);
            }
            globalInstance = this.instance;

            console.log(`BlockBetPoolMerkle instance created with state: bank=${state.stateProps.bank}, activeUsers=${state.stateProps.activeUsers}`);

            // Check if we have valid UTXO information
            if (state.contractUtxo) {
                console.log("Using existing contract UTXO from state file:", {
                    txId: state.contractUtxo.txId.substring(0, 10) + '...',
                    outputIndex: state.contractUtxo.outputIndex,
                    satoshis: state.contractUtxo.satoshis
                });
                this.currentUtxo = {
                    txId: state.contractUtxo.txId,
                    outputIndex: state.contractUtxo.outputIndex,
                    script: state.contractUtxo.script,
                    satoshis: state.contractUtxo.satoshis,
                };
            } else {
                console.log("No valid UTXO found in state file. Deploying a new contract instance...");
                await this.deployNewInstance();
            }

            console.log(`Loading bets, deposits, and history data...`);
            this.activeBets = new Map(state.activeBets.map(([k, v]: [string, string]) => [BigInt(k), toByteString(v)]));
            this.activeDeposits = new Map(state.activeDeposits.map(([k, v]: [string, string]) => [BigInt(k), toByteString(v)]));
            
            // Load completed bets history if available
            if (state.completedBets && Array.isArray(state.completedBets)) {
                // Handle array of entries format [txId, betData]
                if (state.completedBets.length > 0 && Array.isArray(state.completedBets[0])) {
                    this.completedBets = new Map(state.completedBets.map(([txId, betData]: [string, CompletedBetData]) => [txId, betData]));
                } else {
                    // Handle array of objects format
                    this.completedBets = new Map();
                    state.completedBets.forEach((bet: CompletedBetData) => {
                        if (bet.txId) {
                            this.completedBets.set(bet.txId, bet);
                        }
                    });
                }
            } else {
                this.completedBets = new Map();
            }
            
            // Load deposit and withdrawal history
            if (state.depositHistory && Array.isArray(state.depositHistory)) {
                this.depositHistory = state.depositHistory;
            }
            
            if (state.withdrawalHistory && Array.isArray(state.withdrawalHistory)) {
                this.withdrawalHistory = state.withdrawalHistory;
            }

            // Load lastBlockHistory
            if (state.lastBlockHistory && Array.isArray(state.lastBlockHistory)) {
                this.lastBlockHistory = state.lastBlockHistory;
            } else {
                this.lastBlockHistory = [];
            }

            console.log(`Connecting instance to owner wallet...`);
            await this.instance.connect(this.ownerWallet!);
            console.log(`Contract state loaded successfully`);
            return true;
        } catch (error: any) {
            if (error.code === 'ENOENT') {
                console.log("State file not found. Deploying new contract...");
                await this.deployNewInstance();
                return true;
            }
            console.error("Error loading contract state:", error);
            return false;
        }
    }

    private async deployNewInstance(): Promise<void> {
        if (!this.ownerWallet || !this.ownerPubKeyHash) {
            throw new Error("Cannot deploy new instance: Owner wallet or pubkey not initialized");
        }

        console.log("Starting new contract instance deployment...");
        
        try {
            // Initialize Merkle managers
            this.usersTreeManager = new MerkleManager(this.MERKLE_TREE_DEPTH, BlockBetPoolMerkle.EMPTY_USER_LEAF as Sha256);
            this.depositorsTreeManager = new MerkleManager(this.MERKLE_TREE_DEPTH, BlockBetPoolMerkle.EMPTY_DEPOSIT_LEAF as Sha256);

            const initialUsersRoot = this.usersTreeManager.computeMerkleRoot();
            const initialDepositorsRoot = this.depositorsTreeManager.computeMerkleRoot();
            const initialBank = 10n;
            
            // Fetch latest block height for deployment
            const latestHeight = await this.getLatestBlockHeight();
            const initialLastBlock = BigInt(latestHeight);

            console.log("Initial Owner PubKeyHash:", toHex(this.ownerPubKeyHash));
            console.log(`Setting initial lastBlock to: ${initialLastBlock}`);

            const contract = new BlockBetPoolMerkle(
                initialUsersRoot,
                initialDepositorsRoot,
                initialLastBlock,
                initialBank,
                0n, // lockedBank
                0n, // totalDeposits
                0n, // activeUsers
                this.ownerPubKeyHash
            );

            // Connect the owner wallet to the new contract instance
            await contract.connect(this.ownerWallet);

            // Deploy with initial bank + fee buffer
            const deployAmount = Number(initialBank) + 10; // e.g., 10 sat buffer
            console.log(`Deploying contract with amount: ${deployAmount} satoshis`);
            const deployTx = await contract.deploy(deployAmount);

            // Wait for transaction to be seen on network
            console.log(`Waiting for deployment transaction ${deployTx.id} to be confirmed...`);
            const confirmed = await globalProvider?.waitForTransactionConfirmation(deployTx.id);
            if (!confirmed) {
                throw new Error(`Deployment transaction ${deployTx.id} failed to be confirmed`);
            }

            // Update global instance and UTXO after successful deployment
            this.instance = contract;
            this.currentUtxo = {
                txId: deployTx.id,
                outputIndex: 0,
                script: this.instance.lockingScript.toHex(),
                satoshis: deployAmount
            };

            // Set global instance
            globalInstance = this.instance;

            console.log(`New contract deployed successfully! TxID: ${deployTx.id}`);
            await this.saveContractState();
            console.log("Contract state saved after deployment");

            // Reset active bets/deposits for the new contract
            this.activeBets = new Map();
            this.activeDeposits = new Map();
            console.log("Cleared active bets/deposits for new contract");

        } catch (error) {
            console.error('Fresh deployment failed:', error);
            if (error instanceof Error) {
                console.error("Error Message:", error.message);
                console.error("Stack Trace:", error.stack);
            }
            throw error;
        }
    }

    private async saveContractState(): Promise<boolean> {
        try {
            if (!this.instance || !this.currentUtxo || !this.usersTreeManager || !this.depositorsTreeManager) {
                throw new Error("Cannot save state: Contract not fully initialized");
            }
            const stateToSave = {
                stateProps: {
                    usersRoot: toHex(this.instance.usersRoot),
                    depositorsRoot: toHex(this.instance.depositorsRoot),
                    lastBlock: this.instance.lastBlock.toString(),
                    bank: this.instance.bank.toString(),
                    lockedBank: this.instance.lockedBank.toString(),
                    totalDeposits: this.instance.totalDeposits.toString(),
                    activeUsers: this.instance.activeUsers.toString(),
                    owner: toHex(this.instance.owner)
                },
                contractUtxo: this.currentUtxo,
                usersTreeState: this.usersTreeManager.dumpTreeState(),
                depositorsTreeState: this.depositorsTreeManager.dumpTreeState(),
                activeBets: Array.from(this.activeBets.entries()).map(([k, v]) => [k.toString(), toHex(v)]),
                activeDeposits: Array.from(this.activeDeposits.entries()).map(([k, v]) => [k.toString(), toHex(v)]),
                completedBets: Array.from(this.completedBets.entries()),
                depositHistory: this.depositHistory,
                withdrawalHistory: this.withdrawalHistory,
                lastBlockHistory: this.lastBlockHistory
            };
            await fs.writeFile(this.STATE_FILE_PATH, JSON.stringify(stateToSave, null, 2));
            return true;
        } catch (error) {
            console.error("Error saving contract state:", error);
            return false;
        }
    }

    private findEmptyUserSlot(): bigint | null {
        if (!this.usersTreeManager) {
            return null;
        }
        for (let i = 0; i < Number(this.MAX_ENTRIES); i++) {
            const currentLeaf = this.usersTreeManager.getLeaf(i);
            if (currentLeaf === BlockBetPoolMerkle.EMPTY_USER_LEAF) {
                return BigInt(i);
            }
        }
        return null;
    }

    private createUserData(pubkeyHash: PubKeyHash, amount: bigint, targetBlock: bigint, multiplierIndex: bigint): ByteString {
        if (len(pubkeyHash) !== 20n) throw new Error("Invalid PubKeyHash length");
        if (multiplierIndex >= 16n || multiplierIndex < 0n) throw new Error("Invalid multiplier index");

        const amountBytes = Utils.toLEUnsigned(amount, 8n);
        const targetBlockBytes = Utils.toLEUnsigned(targetBlock, 4n);
        const emptyByte = toByteString('00');
        const multiplierIndexBytes = Utils.toLEUnsigned(multiplierIndex, 2n);

        const userData = pubkeyHash + amountBytes + targetBlockBytes + emptyByte + multiplierIndexBytes;
        if (len(userData) !== this.USER_DATA_SIZE) {
            throw new Error(`Generated userData length ${len(userData)} does not match expected ${this.USER_DATA_SIZE}`);
        }
        return userData;
    }

    private async getBlockInfo(height: number): Promise<any> {
        try {
            console.log(`Fetching block info for height ${height}...`);
            
            const blockDetailResponse = await axios.get(
                `https://api.whatsonchain.com/v1/bsv/main/block/height/${height}`,
                { maxRedirects: 5 }
            );
            
            console.log('Block detail response received');
            const blockDetail = blockDetailResponse.data;

            const response = await axios.get(
                `https://api.whatsonchain.com/v1/bsv/main/tx/${blockDetail.tx[0]}/proof/tsc`
            );
            console.log('Fetching Merkle proof for:', blockDetail.tx[0]);

            if (!response.data) {
                throw new Error('No Merkle proof data returned');
            }

            const proofData = response.data[0];
            const depth = proofData.nodes.length;
            let currentIndex = proofData.index;

            const nodes = proofData.nodes.map((nodeHash: string) => {
                const position = currentIndex % 2 === 0 ? "R" : "L";
                currentIndex = Math.floor(currentIndex / 2);
                return {
                    hash: Sha256(reverseByteString(toByteString(nodeHash, false), 32n)),
                    pos: position === "R" ? MerklePath.RIGHT_NODE : MerklePath.LEFT_NODE,
                };
            });

            while (nodes.length < 32) {
                nodes.push({
                    hash: Sha256(
                        '0000000000000000000000000000000000000000000000000000000000000000'
                    ),
                    pos: MerklePath.INVALID_NODE
                });
            }

            const headerData = await this.fetchBlockDetails(blockDetail.tx[0]);
            const header: BlockHeader = {
                version: int2ByteString(BigInt(headerData.version)),
                prevBlockHash: Sha256(toByteString(headerData.previousblockhash, false)),
                merkleRoot: Sha256(reverseByteString(toByteString(headerData.merkleroot, false), 32n)),
                time: BigInt(headerData.time),
                bits: toByteString(headerData.bits, false),
                nonce: BigInt(headerData.nonce),
            };

            const coinbaseResponse = await axios.get(
                `https://api.whatsonchain.com/v1/bsv/main/tx/${blockDetail.tx[0]}/hex`
            );
            const coinbaseTx = coinbaseResponse.data;
            const txBytes = toByteString(coinbaseTx, false);

            if (txBytes.length < 64) {
                throw new Error(`Invalid transaction bytes length: ${txBytes.length}. Expected at least 64 bytes.`);
            }

            const calculatedTxId = toHex(
                reverseByteString(
                    hash256(txBytes), 
                    32n
                )
            );

            return {
                txId: blockDetail.tx[0],
                txbytes: txBytes,
                nodes: nodes as FixedArray<Node, 32>,
                header: header,
                height: height,
                hash: blockDetail.hash
            };

        } catch (error) {
            console.error(`Error fetching block info for height ${height}:`, error);
            if (axios.isAxiosError(error)) {
                console.error('Response data:', error.response?.data);
                console.error('Response status:', error.response?.status);
                console.error('Response headers:', error.response?.headers);
                throw new Error(`API Error: ${error.response?.status} - ${JSON.stringify(error.response?.data)}`);
            }
            throw error;
        }
    }

    private async fetchBlockDetails(txId: string) {
        try {
            const txUrl = `https://api.whatsonchain.com/v1/bsv/main/tx/hash/${txId}`;
            const txResponse = await fetch(txUrl);
            const txText = await txResponse.text();

            let txData;
            try {
                txData = JSON.parse(txText) as { blockhash: string };
            } catch (parseError) {
                console.error("Error parsing TX data:", parseError);
                console.log("Raw TX data:", txText);
                throw new Error("Failed to parse transaction data");
            }

            const blockHash = txData.blockhash;
            const blockUrl = `https://api.whatsonchain.com/v1/bsv/main/block/${blockHash}/header`;
            const blockResponse = await fetch(blockUrl);
            const blockText = await blockResponse.text();
            console.log("Raw block response:", blockText);

            let blockData;
            try {
                blockData = JSON.parse(blockText) as {
                    hash: string;
                    version: number;
                    previousblockhash: string;
                    merkleroot: string;
                    time: number;
                    bits: string;
                    nonce: number;
                };
            } catch (parseError) {
                console.error("Error parsing block data:", parseError);
                console.log("Raw block data:", blockText);
                throw new Error("Failed to parse block data");
            }

            return {
                hash: blockData.hash,
                version: blockData.version,
                previousblockhash: blockData.previousblockhash,
                merkleroot: blockData.merkleroot,
                time: blockData.time,
                bits: blockData.bits,
                nonce: blockData.nonce
            };
        } catch (error) {
            console.error("Error in fetchBlockDetails:", error);
            throw error;
        }
    }

    private async getLatestBlockHeight(): Promise<number> {
        try {
            const response = await axios.get('https://api.whatsonchain.com/v1/bsv/main/chain/info');
            return response.data.blocks;
        } catch (error) {
            console.error('Error fetching latest block height:', error);
            throw error;
        }
    }

    /**
     * CLIENT-SIDE SIGNING: Prepare unsigned transaction for add_bet with user funding
     * HYBRID APPROACH: User provides UTXOs, signs their inputs, backend signs contract input
     */
    async prepareAddBet(
        amount: number,
        targetBlockOffset: number,
        multiplierIndex: number,
        userPubKeyHex: string,
        userIndex?: number,
        userUtxos?: any[]  // User's payment UTXOs from wallet
    ) {
        console.log('[PrepareAddBet] Starting HYBRID signing preparation...');
        console.log('[PrepareAddBet] User UTXOs provided:', userUtxos ? userUtxos.length : 0);

        if (!this.usersTreeManager || !this.currentUtxo || !this.instance || !this.user1Wallet) {
            throw new Error('Contract service not fully initialized');
        }

        // Use provided user index or find empty slot
        const userIdx = userIndex !== undefined ? BigInt(userIndex) : this.findEmptyUserSlot();
        if (userIdx === null) {
            throw new Error('No empty user slots available');
        }

        // Validate empty slot
        const currentLeaf = this.usersTreeManager.getLeaf(Number(userIdx));
        if (currentLeaf !== BlockBetPoolMerkle.EMPTY_USER_LEAF) {
            throw new Error(`Slot ${userIdx} is already occupied`);
        }

        // Compute user's pubKeyHash from their public key
        const betPubKeyHash = hash160(toByteString(userPubKeyHex)) as PubKeyHash;
        const userPubKey = bsv.PublicKey.fromString(userPubKeyHex);
        console.log(`[PrepareAddBet] User pubKeyHash: ${toHex(betPubKeyHash)}`);

        // Build user data
        const targetBlock = this.instance.lastBlock + BigInt(targetBlockOffset);
        const newUserData = this.createUserData(
            betPubKeyHash,
            BigInt(amount),
            targetBlock,
            BigInt(multiplierIndex)
        );

        const emptySlotMerklePath = this.usersTreeManager.getMerkleProof(Number(userIdx)) as FixedArray<ByteString, 10>;
        const newUserLeaf = hash256(newUserData);
        const expectedNewRoot = this.usersTreeManager.computeNewRoot(
            newUserLeaf as Sha256,
            emptySlotMerklePath as unknown as FixedArray<Sha256, 10>,
            userIdx
        );

        console.log('[PrepareAddBet] Expected state after bet:', {
            usersRoot: toHex(expectedNewRoot),
            activeUsers: (this.instance.activeUsers + 1n).toString(),
            lockedBank: (this.instance.lockedBank + BigInt(amount)).toString()
        });

        // Get latest instance
        let betInstance = globalInstance;
        if (!betInstance || !betInstance.lockingScript) {
            console.log(`[PrepareAddBet] Fetching latest instance state...`);
            betInstance = await Scrypt.contractApi.getLatestInstance(
                BlockBetPoolMerkle,
                { txId: this.currentUtxo.txId, outputIndex: this.currentUtxo.outputIndex }
            );
            globalInstance = betInstance;
        }

        // Build transaction with contract input + user funding inputs
        const tx = new bsv.Transaction();

        // Input 0: Contract UTXO (backend will sign this later)
        tx.from(this.currentUtxo);

        // Calculate required fee (estimate 500 sats)
        const estimatedFee = 500;
        const totalRequired = amount + estimatedFee;

        // Add user's funding UTXOs
        let totalInputValue = this.currentUtxo.satoshis;
        const userInputs: any[] = [];

        if (userUtxos && userUtxos.length > 0) {
            console.log(`[PrepareAddBet] Adding ${userUtxos.length} user UTXOs...`);

            for (const utxo of userUtxos) {
                // Add user UTXO as input
                tx.from({
                    txId: utxo.txid,
                    outputIndex: utxo.vout,
                    script: utxo.script,
                    satoshis: utxo.satoshis
                });

                totalInputValue += utxo.satoshis;
                userInputs.push({
                    index: tx.inputs.length - 1,
                    txid: utxo.txid,
                    vout: utxo.vout,
                    satoshis: utxo.satoshis,
                    script: utxo.script
                });

                console.log(`[PrepareAddBet] Added user UTXO ${utxo.txid}:${utxo.vout} (${utxo.satoshis} sats)`);

                // Stop when we have enough
                if (totalInputValue >= this.currentUtxo.satoshis + totalRequired) {
                    break;
                }
            }
        }

        console.log(`[PrepareAddBet] Total input value: ${totalInputValue} sats (need ${this.currentUtxo.satoshis + totalRequired})`);

        if (totalInputValue < this.currentUtxo.satoshis + totalRequired) {
            throw new Error(`Insufficient funds. Need ${totalRequired} sats for bet + fees, but user UTXOs only provide ${totalInputValue - this.currentUtxo.satoshis} sats`);
        }

        // Output 0: New contract state
        const newContractValue = this.currentUtxo.satoshis + amount;
        tx.addOutput(new bsv.Transaction.Output({
            script: betInstance.lockingScript,
            satoshis: newContractValue
        }));

        // Output 1: Change back to user (if any)
        const changeAmount = totalInputValue - newContractValue - estimatedFee;
        if (changeAmount > 546) {  // Dust limit
            const userAddress = bsv.Address.fromPublicKey(userPubKey);
            tx.to(userAddress, changeAmount);
            console.log(`[PrepareAddBet] Change output: ${changeAmount} sats to ${userAddress.toString()}`);
        }

        const rawTx = tx.uncheckedSerialize();
        console.log(`[PrepareAddBet] Transaction built with ${tx.inputs.length} inputs, ${tx.outputs.length} outputs`);
        console.log(`[PrepareAddBet] Raw tx length: ${rawTx.length} chars`);

        // Build signature requests for user's inputs (not input 0 which is contract)
        const sigRequests = userInputs.map(input => ({
            prevTxid: input.txid,
            outputIndex: input.vout,
            inputIndex: input.index,
            satoshis: input.satoshis,
            address: bsv.Address.fromPublicKey(userPubKey).toString(),
            script: input.script,
            sigHashType: bsv.crypto.Signature.SIGHASH_ALL | bsv.crypto.Signature.SIGHASH_FORKID
        }));

        console.log(`[PrepareAddBet] Created ${sigRequests.length} signature requests for user inputs`);

        // Store pending bet data for broadcast step
        const pendingBetData = {
            userIdx,
            newUserData,
            newUserLeaf,
            emptySlotMerklePath,
            expectedNewRoot,
            targetBlock,
            amount,
            multiplierIndex,
            betInstance,
            rawTx,
            userInputs,
            userPubKey: userPubKeyHex
        };

        // Store in memory
        (this as any).pendingBets = (this as any).pendingBets || new Map();
        (this as any).pendingBets.set(userIdx.toString(), pendingBetData);

        return {
            success: true,
            userIndex: userIdx.toString(),
            rawTx: rawTx,
            sigRequests: sigRequests,  // For wallet.getSignatures()
            contractInputIndex: 0  // Backend will sign this
        };
    }

    /**
     * CLIENT-SIDE SIGNING: Broadcast transaction with hybrid signatures
     * User signs their inputs, backend signs contract input, then broadcasts
     */
    async broadcastAddBet(userSignatures: any[], userIndex: string) {
        console.log(`[BroadcastAddBet] HYBRID signing for userIndex=${userIndex}`);
        console.log(`[BroadcastAddBet] Received ${userSignatures ? userSignatures.length : 0} user signatures`);

        if (!this.usersTreeManager || !globalProvider || !this.user1Wallet || !this.userPubKey) {
            throw new Error('Contract service not fully initialized');
        }

        // Retrieve pending bet data
        const pendingBets = (this as any).pendingBets || new Map();
        const pendingBet = pendingBets.get(userIndex);

        if (!pendingBet) {
            throw new Error(`No pending bet found for userIndex ${userIndex}`);
        }

        try {
            // Step 1: First, let sCrypt build and sign the contract input (input 0)
            console.log(`[BroadcastAddBet] Step 1: Building and signing contract input...`);

            // Connect contract instance to wallet for signing
            await pendingBet.betInstance.connect(this.user1Wallet);
            pendingBet.betInstance.bindTxBuilder('add_bet', BlockBetPoolMerkle.buildTxForAddBet);

            // Call contract method to build transaction and sign input 0
            const callOptions: MethodCallOptions<BlockBetPoolMerkle> = {
                fromUTXO: this.currentUtxo,
                changeAddress: await this.user1Wallet.getDefaultAddress(),
                pubKeyOrAddrToSign: this.userPubKey,
            };

            // Execute contract call - this builds the transaction and signs input 0
            const result = await pendingBet.betInstance.methods.add_bet(
                pendingBet.userIdx,
                pendingBet.newUserData,
                pendingBet.emptySlotMerklePath,
                callOptions
            );

            console.log(`[BroadcastAddBet] Contract method call successful, txId: ${result.tx.id}`);
            console.log(`[BroadcastAddBet] Transaction has ${result.tx.inputs.length} inputs`);

            // Step 2: Now apply user signatures to their inputs (input 1+)
            const finalTx = result.tx;

            if (userSignatures && userSignatures.length > 0) {
                console.log(`[BroadcastAddBet] Step 2: Applying ${userSignatures.length} user signature(s) to their inputs...`);

                for (const userSig of userSignatures) {
                    const inputIndex = userSig.inputIndex;
                    console.log(`[BroadcastAddBet] Applying user signature to input ${inputIndex}`);

                    // Create signature script for P2PKH input
                    const signature = bsv.crypto.Signature.fromString(userSig.sig);
                    const publicKey = bsv.PublicKey.fromString(userSig.pubKey);

                    // Build P2PKH unlocking script
                    const unlockingScript = bsv.Script.buildPublicKeyHashIn(
                        publicKey,
                        signature,
                        userSig.sigHashType
                    );

                    finalTx.inputs[inputIndex].setScript(unlockingScript);
                    console.log(`[BroadcastAddBet] Set unlocking script for input ${inputIndex}`);
                }
            }

            // Step 3: Broadcast the fully signed transaction
            const txHex = finalTx.uncheckedSerialize();
            console.log(`[BroadcastAddBet] Final transaction hex length: ${txHex.length}`);
            console.log(`[BroadcastAddBet] Broadcasting transaction...`);

            const txId = await globalProvider.sendRawTransaction(txHex);
            console.log(`[BroadcastAddBet] Transaction broadcast successful: ${txId}`);

            // Update state
            this.usersTreeManager.updateLeaf(Number(pendingBet.userIdx), pendingBet.newUserLeaf as Sha256);
            this.activeBets.set(pendingBet.userIdx, pendingBet.newUserData);

            // Update current UTXO to point to new transaction
            this.currentUtxo = {
                txId: txId,
                outputIndex: 0,
                script: finalTx.outputs[0].script.toHex(),
                satoshis: finalTx.outputs[0].satoshis
            };

            // Update instance state
            if (this.instance) {
                this.instance.usersRoot = pendingBet.expectedNewRoot;
                this.instance.activeUsers += 1n;
                this.instance.lockedBank += BigInt(pendingBet.amount);
            }

            globalInstance = this.instance;

            await this.saveContractState();

            // Clean up pending bet
            pendingBets.delete(userIndex);

            return {
                txId: txId,
                userIndex: userIndex,
                amount: pendingBet.amount.toString(),
                targetBlock: pendingBet.targetBlock.toString(),
                multiplierIndex: pendingBet.multiplierIndex
            };
        } catch (error) {
            console.error(`[BroadcastAddBet] Hybrid signing failed:`, error);
            throw error;
        }
    }
} 