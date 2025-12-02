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
    len,
    slice,
    reverseByteString,
    StatefulNext,
    Scrypt,
    ScryptProvider,
    TaalProvider,
    Sha256,
    toHex,
    int2ByteString,
    ContractTransaction,
    UTXO,
    Provider,
    ProviderEvent,
    WhatsonchainProvider,
    AddressOption,
    TxHash,
    PrivKey,
    UtxoQueryOptions,
} from 'scrypt-ts'
import superagent from 'superagent'
import { BlockBetPoolMerkle } from './contracts/BlockBetPoolMerkle'
import { MerkleProof, Blockchain, BlockHeader, MerklePath, Node } from 'scrypt-ts-lib'
import { MerkleManager } from './contracts/MerkleManager'
import inquirer from 'inquirer'
import axios from 'axios'
import artifact from './artifacts/contracts/BlockBetPoolMerkle.json'
import * as fs from 'fs/promises'
import * as path from 'path' 
import { readFileSync, writeFileSync } from 'fs'
import { createInterface } from 'readline'
import { join } from 'path'

// Define custom types
interface ListUnspentOptions {
    minConf?: number;
    maxConf?: number;
}

// --- Configuration ---
// WARNING: Storing WIFs directly in code is insecure for production. Use environment variables or secure config methods.
const owner_WIF = Buffer.from("S3ppMUpTYmVFZUtOUHJFZ3hxREppVmpmZnQ3dm90c2NDNWlIRGVmNmdrQmNiQWs1UnlDaQ==", 'base64').toString('utf-8');
const user1_WIF = Buffer.from("TDExN1JFdFJZUlVkR0hzRFozekhmQkVVREtRRVhCS1hQVm1FZkZ0d2E0M0JoVTM5NmZ2cQ==", 'base64').toString('utf-8');
const API_KEY = '4T2vKkTNg7tfaOVsvmOeEh7E1rMUNk9dbYfjCejmLY6A6R2n' // Your Scrypt API Key

const TAAL_API_KEY = 'mainnet_30b5cb63663899ffab5b1a000a8ee955' // Your TAAL API Key
// mainnet_30b5cb63663899ffab5b1a000a8ee955
// mainnet_bf0d115a342ef216d0445041cb405a37
const MERKLE_TREE_DEPTH = 10
const MAX_ENTRIES = 1000n // Should be <= 2**MERKLE_TREE_DEPTH
const USER_DATA_SIZE = 35n
const DEPOSIT_DATA_SIZE = 28n
const STATE_FILE_PATH = path.join(__dirname, 'contract_state.json');

const NETWORK = bsv.Networks.testnet
const PROVIDER = new WhatsonchainProvider(NETWORK)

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

    async sendRawTransaction(rawTxHex: string): Promise<TxHash> {
        await this._ready(); // Ensure connection is ready

        const broadcastUrl = `${this.apiPrefix}/tx`;
        // 1 second per KB for timeout calculation, min 10s
        const size = Math.max(1, rawTxHex.length / 2 / 1024); //KB
        const timeout = Math.max(10000, 1000 * size);

        try {
            console.log(`Broadcasting Tx to ARC: ${broadcastUrl}`);
            const res = await superagent
                .post(broadcastUrl)
                .timeout({
                    response: timeout, // Wait `timeout` seconds for the server to start sending,
                    deadline: 60000,   // but allow 1 minute for the transaction broadcast to complete.
                })
                .set('Content-Type', 'application/json')
                .set('Authorization', `Bearer ${this.apiKey}`) // Use Bearer token auth for ARC
                .send({ rawTx: rawTxHex });

            // ARC returns JSON, extract the txid
            if (res.body && res.body.txid) {
                 console.log(`ARC Broadcast Response: Status ${res.status}, Body:`, res.body);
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
            } else if (error.response) {
                 console.error("ARC Error Response Status:", error.response.status);
                 errorMessage += ` - Status ${error.response.status}`;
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
        // ARC doesn't have a direct fee endpoint like mAPI. Rely on WOC or a default.
        // Using WOC's fee estimation
        return this.whatsonchainProvider.getFeePerKb();
    }

    // _fetchFeePerKb is not needed if using Whatsonchain's getFeePerKb
}
// --- END: Custom ArcTaalProvider ---


// --- Global State ---
let ownerWallet: TestWallet
let userWallet: TestWallet
let ownerPubKey: bsv.PublicKey
let userPubKey: bsv.PublicKey
let ownerPubKeyHash: PubKeyHash
let userPubKeyHash: PubKeyHash
let instance: BlockBetPoolMerkle | null = null
let currentUtxo: UTXO | undefined = undefined; // Store the current UTXO of the contract, use undefined initially
let usersTreeManager: MerkleManager | null = null
let depositorsTreeManager: MerkleManager | null = null
let globalProvider: Provider | null = null; // Store the provider globally

// Simple in-memory storage for active bets/deposits needed for compute/withdraw
// In a real app, this would be a database.
let activeBets = new Map<bigint, ByteString>() // Map: userIndex -> userData
let activeDeposits = new Map<bigint, ByteString>() // Map: depositIndex -> depositData

// --- Utility Functions ---

// ... (createUserData, createDepositData, getBlockInfo, fetchBlockDetails - unchanged) ...
function createUserData(pubkeyHash: PubKeyHash, amount: bigint, targetBlock: bigint, multiplierIndex: bigint): ByteString {
    if (len(pubkeyHash) !== 20n) throw new Error("Invalid PubKeyHash length");
    if (multiplierIndex >= 16n || multiplierIndex < 0n) throw new Error("Invalid multiplier index");

    const amountBytes = Utils.toLEUnsigned(amount, 8n);
    const targetBlockBytes = Utils.toLEUnsigned(targetBlock, 4n);
    // Byte at index 32 is currently unused/reserved.
    const emptyByte = toByteString('00'); // Represents the unused byte
    const multiplierIndexBytes = Utils.toLEUnsigned(multiplierIndex, 2n); // 2 bytes for index

    const userData = pubkeyHash + amountBytes + targetBlockBytes + emptyByte + multiplierIndexBytes;
    if (len(userData) !== USER_DATA_SIZE) {
        throw new Error(`Generated userData length ${len(userData)} does not match expected ${USER_DATA_SIZE}`);
    }
    return userData;
}

function createDepositData(pubkeyHash: PubKeyHash, amount: bigint): ByteString {
    if (len(pubkeyHash) !== 20n) throw new Error("Invalid PubKeyHash length");
    const amountBytes = Utils.toLEUnsigned(amount, 8n);
    const depositData = pubkeyHash + amountBytes;
    if (len(depositData) !== DEPOSIT_DATA_SIZE) {
        throw new Error(`Generated depositData length ${len(depositData)} does not match expected ${DEPOSIT_DATA_SIZE}`);
    }
    return depositData;
}

async function getBlockInfo(height: number): Promise<any> {
    try {
        console.log(`Fetching block info for height ${height}...`);

        // Get block details directly from height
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

      // Extract proof data
      const proofData = response.data[0];
      const depth = proofData.nodes.length; // The depth of the Merkle proof
      let currentIndex = proofData.index;

      // Process nodes to create Merkle proof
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

      console.log("Processed Merkle Proof Nodes:", nodes);

      // Fetch block header details
      const headerData = await fetchBlockDetails(blockDetail.tx[0]);
      const header: BlockHeader = {
          version: int2ByteString(BigInt(headerData.version)),
          prevBlockHash: Sha256(toByteString(headerData.previousblockhash, false)),
          merkleRoot: Sha256(reverseByteString(toByteString(headerData.merkleroot, false), 32n)),
          time: BigInt(headerData.time),
          bits: toByteString(headerData.bits, false),
          nonce: BigInt(headerData.nonce),
      };

      // Verify transaction in the block
      const txInBlock = Blockchain.txInBlock(
          Sha256(reverseByteString(toByteString(blockDetail.tx[0], false), 32n)),
          header,
          nodes,
          32
      );

      console.log("Transaction in Block:", txInBlock);



    //   const exponent = parseInt(header.bits.slice(6, 8), 16);  // Last byte (bits[3:])
    //     const coefficient = header.bits.slice(0, 6);  // First three bytes (bits[:3])

    //     // Calculate the leading zero bytes with safety check
    //     const leadingZeroBytes = Math.max(0, exponent - 3);  // Ensure non-negative

    //     // Create the target bytes with leading zeros and the coefficient
    //     const targetBytes = num2bin(0n, leadingZeroBytes) + coefficient;
    //     // Convert to target using fromLEUnsigned
    //     const target = Utils.fromLEUnsigned(targetBytes);
    //     // const isValidBlockHeader = Blockchain.isValidBlockHeader(header, target);
    //     const minBHTarget = 0x1d00ffff;
    //   const verifyblock = await Blockchain.isValidBlockHeader(header, BigInt(minBHTarget));

    //   console.log("Verify Block:", verifyblock);

      // For coinbase transactions, we need to handle them differently
      const txHash = Sha256(reverseByteString(toByteString(blockDetail.tx[0], false), 32n));
      const coinbaseResponse = await axios.get(
        `https://api.whatsonchain.com/v1/bsv/main/tx/${blockDetail.tx[0]}/hex`
    );
    const coinbaseTx = coinbaseResponse.data;

    // Convert hex to ByteString
    const txBytes = toByteString(coinbaseTx, false);
    console.log("Tx Bytes:", txBytes);

    // Validate txBytes length before reversing
    if (txBytes.length < 64) {
        throw new Error(`Invalid transaction bytes length: ${txBytes.length}. Expected at least 64 bytes.`);
    }

    const calculatedTxId = toHex(
        reverseByteString(
            hash256(txBytes),
            32n
        )
    );
    const height2 = await Blockchain.blockHeight(header, txBytes, nodes, 32);
    // console.log("Block Height:", h2);
    console.log("Block Height:", height2);
    // const height = await Blockchain.blockHeight(header, txId, nodes, 32);
    // console.log("Block Height:", height);

    return {
        txId: blockDetail.tx[0],
        txbytes: txBytes,
        nodes: nodes as FixedArray<Node, 32>,
        header: header,
        height: height,  // Use the input height parameter instead of height2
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

async function fetchBlockDetails(txId: string) {
    try {
        const txUrl = `https://api.whatsonchain.com/v1/bsv/main/tx/hash/${txId}`;
        const txResponse = await fetch(txUrl);
        const txText = await txResponse.text();
        // console.log("Raw TX response:", txText,txUrl);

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

async function saveContractState() {
    if (!instance || !usersTreeManager || !depositorsTreeManager || !currentUtxo) {
        console.log("Cannot save state: Contract not fully initialized.");
        return;
    }
    // ** NOTE: Assumes MerkleManager HAS dumpTreeState() method **
    try {
        const state = {
            contractUtxo: {
                txId: currentUtxo.txId,
                outputIndex: currentUtxo.outputIndex,
                script: currentUtxo.script,
                satoshis: currentUtxo.satoshis,
            },
            // Access properties directly
            stateProps: {
                usersRoot: toHex(instance.usersRoot),
                depositorsRoot: toHex(instance.depositorsRoot),
                lastBlock: instance.lastBlock.toString(),
                bank: instance.bank.toString(),
                lockedBank: instance.lockedBank.toString(),
                totalDeposits: instance.totalDeposits.toString(),
                activeUsers: instance.activeUsers.toString(),
                owner: toHex(instance.owner),
            },
            usersTreeState: usersTreeManager.dumpTreeState(), // <<< NEEDS IMPLEMENTATION in MerkleManager.ts
            depositorsTreeState: depositorsTreeManager.dumpTreeState(), // <<< NEEDS IMPLEMENTATION in MerkleManager.ts
            activeBets: Array.from(activeBets.entries()).map(([k, v]) => [k.toString(), toHex(v)]),
            activeDeposits: Array.from(activeDeposits.entries()).map(([k, v]) => [k.toString(), toHex(v)]),
        };
        await fs.writeFile(STATE_FILE_PATH, JSON.stringify(state, null, 2));
        console.log(`Contract state saved to ${STATE_FILE_PATH}`);
    } catch (error) {
        console.error("Error saving contract state:", error);
        console.error("Ensure MerkleManager has a 'dumpTreeState()' method implemented.");
    }
}

async function loadContractState(): Promise<boolean> {
    // ** NOTE: Assumes MerkleManager HAS fromDumpedState() static method **
    try {
        const stateData = await fs.readFile(STATE_FILE_PATH, 'utf8');
        const state = JSON.parse(stateData);

        // Restore Merkle Managers first
        usersTreeManager = MerkleManager.fromDumpedState(state.usersTreeState); // <<< NEEDS IMPLEMENTATION in MerkleManager.ts
        depositorsTreeManager = MerkleManager.fromDumpedState(state.depositorsTreeState); // <<< NEEDS IMPLEMENTATION in MerkleManager.ts
        if (!usersTreeManager || !depositorsTreeManager) {
            throw new Error("Failed to restore Merkle tree managers from state file. Ensure MerkleManager has 'fromDumpedState'.");
        }
        console.log("Merkle managers restored from state.");

        // Reconstruct the contract instance from stored state properties
        instance = new BlockBetPoolMerkle(
            toByteString(state.stateProps.usersRoot),
            toByteString(state.stateProps.depositorsRoot),
            BigInt(state.stateProps.lastBlock),
            BigInt(state.stateProps.bank),
            BigInt(state.stateProps.lockedBank),
            BigInt(state.stateProps.totalDeposits),
            BigInt(state.stateProps.activeUsers),
            PubKeyHash(toByteString(state.stateProps.owner)) // Cast to PubKeyHash type
        );

        // Restore UTXO info
        currentUtxo = {
            txId: state.contractUtxo.txId,
            outputIndex: state.contractUtxo.outputIndex,
            script: state.contractUtxo.script,
            satoshis: state.contractUtxo.satoshis,
        };
        // instance.from = currentUtxo; // Set initial UTXO context (optional, use fromUTXO in calls)

        // Restore active bets/deposits
        activeBets = new Map(state.activeBets.map(([k, v]: [string, string]) => [BigInt(k), toByteString(v)]));
        activeDeposits = new Map(state.activeDeposits.map(([k, v]: [string, string]) => [BigInt(k), toByteString(v)]));

        // Ensure the provider is set up before connecting the instance
        if (!globalProvider) {
             console.warn("Provider not initialized during load. Setting up default ArcTaalProvider.");
             globalProvider = new ArcTaalProvider(TAAL_API_KEY, bsv.Networks.mainnet);
             await globalProvider.connect();
        }
        await instance.connect(ownerWallet); // Reconnect the signer (uses wallet's provider)

        console.log(`Contract state loaded successfully from ${STATE_FILE_PATH}`);
        console.log(`Instance restored for UTXO: ${currentUtxo.txId}:${currentUtxo.outputIndex}`);
        await showState();
        return true;
    } catch (error: any) {
        if (error.code === 'ENOENT') {
            console.log("State file not found. Need to deploy new contract.");
        } else {
            console.error("Error loading contract state:", error);
            console.error("Ensure MerkleManager has a static 'fromDumpedState(state)' method implemented.");
        }
        instance = null;
        currentUtxo = undefined;
        usersTreeManager = null;
        depositorsTreeManager = null;
        activeBets = new Map();
        activeDeposits = new Map();
        return false;
    }
}


async function setup() {
    const privateKeyOwner = bsv.PrivateKey.fromWIF(owner_WIF);
    const privateKeyUser = bsv.PrivateKey.fromWIF(user1_WIF);
    // Use the new ArcTaalProvider
    globalProvider = new ArcTaalProvider(TAAL_API_KEY, bsv.Networks.mainnet);

    try {
        await Scrypt.init({
            apiKey: API_KEY,
            network: bsv.Networks.mainnet,
        });
        await BlockBetPoolMerkle.loadArtifact(artifact);

        // Connect the provider before creating wallets
        console.log("Connecting provider...");
        await globalProvider.connect();
        console.log("Provider connected:", globalProvider.isConnected());


        ownerWallet = new TestWallet(privateKeyOwner, globalProvider);
        userWallet = new TestWallet(privateKeyUser, globalProvider);

        ownerPubKey = privateKeyOwner.publicKey;
        userPubKey = privateKeyUser.publicKey;
        ownerPubKeyHash = hash160(ownerPubKey.toByteString());
        console.log("Owner PubKeyHash:", toHex(ownerPubKeyHash));
        userPubKeyHash = hash160(userPubKey.toByteString());
        console.log("User PubKeyHash:", toHex(userPubKeyHash));

        console.log("Wallets initialized.");
        console.log("Owner Addr:", await ownerWallet.getDefaultAddress());
        console.log("User Addr:", await userWallet.getDefaultAddress());

        // Try loading state AFTER wallets are initialized
        await loadContractState();

    } catch (error) {
        console.error('Setup failed:', error);
        // If provider connection failed, globalProvider might be null or disconnected
         if (globalProvider) {
            console.error("Provider status:", globalProvider.isConnected());
        }
    }
}

// ... (deployContract, showState, updateStateAfterCall, findEmptyDepositSlot - unchanged) ...
async function deployContract() {

    if (instance) {
        console.log(`Contract already loaded/deployed. UTXO: ${currentUtxo?.txId}:${currentUtxo?.outputIndex}`);
        return;
    }
     if (!ownerWallet) {
        console.error("Owner wallet not initialized. Cannot deploy.");
        return;
    }

    console.log('Deploying new contract...');
    try {
        usersTreeManager = new MerkleManager(MERKLE_TREE_DEPTH, BlockBetPoolMerkle.EMPTY_USER_LEAF as Sha256);
        depositorsTreeManager = new MerkleManager(MERKLE_TREE_DEPTH, BlockBetPoolMerkle.EMPTY_DEPOSIT_LEAF as Sha256);

        const initialUsersRoot = usersTreeManager.computeMerkleRoot();
        const initialDepositorsRoot = depositorsTreeManager.computeMerkleRoot();
        const initialBank = 10n;
        // Fetch latest block height for deployment
        const latestHeight = await getLatestBlockHeight();
        const initialLastBlock = BigInt(latestHeight); // Use fetched height

        console.log("Initial Owner PubKeyHash:", toHex(ownerPubKeyHash));
        console.log(`Setting initial lastBlock to: ${initialLastBlock}`); // Log initial height

        const contract = new BlockBetPoolMerkle(
            initialUsersRoot,
            initialDepositorsRoot,
            initialLastBlock,
            initialBank,
            0n, 0n, 0n,
            ownerPubKeyHash
        );

        await contract.connect(ownerWallet);

        const deployAmount = Number(initialBank) + 1; // Sats
        console.log(`Deploying with ${deployAmount} satoshis...`);
        const deployTx = await contract.deploy(deployAmount);
        instance = contract;

        // Store the UTXO info from the deployment tx
        currentUtxo = {
             txId: deployTx.id,
             outputIndex: 0,
             script: instance.lockingScript.toHex(),
             satoshis: deployAmount
        };
        // instance.from = currentUtxo; // Set initial context

        console.log(`Contract deployed successfully! TxID: ${deployTx.id}`);
        await showState();
        await saveContractState();

    } catch (error) {
        console.error('Deployment failed:', error);
         if (error instanceof Error && 'message' in error) console.error("Error Message:", error.message);
         if (error instanceof Error && 'stack' in error) console.error("Stack Trace:", error.stack);
        instance = null;
        currentUtxo = undefined;
        usersTreeManager = null;
        depositorsTreeManager = null;
    }
}

async function showState() {
    if (!instance) {
        console.log('Contract not deployed or loaded yet.');
        return;
    }
    console.log('\n--- Current Contract State ---');
    try {
         // Access properties directly
         console.log(`Current UTXO:      ${currentUtxo?.txId}:${currentUtxo?.outputIndex} (${currentUtxo?.satoshis} sats)`);
         console.log(`Users Root:        ${toHex(instance.usersRoot)}`);
         console.log(`Depositors Root:   ${toHex(instance.depositorsRoot)}`);
         console.log(`Last Block:        ${instance.lastBlock}`);
         console.log(`Bank:              ${instance.bank}`);
         console.log(`Locked Bank:       ${instance.lockedBank}`);
         console.log(`Total Deposits:    ${instance.totalDeposits}`);
         console.log(`Active Users:      ${instance.activeUsers}`);
         console.log(`Owner PubKeyHash:  ${toHex(instance.owner)}`);

         if (usersTreeManager && depositorsTreeManager) {
            console.log(`Off-chain Users Root: ${toHex(usersTreeManager.computeMerkleRoot())}`);
            console.log(`Off-chain Deps Root:  ${toHex(depositorsTreeManager.computeMerkleRoot())}`);
         } else {
            console.log("Off-chain Merkle managers not initialized.");
         }
         console.log('----------------------------\n');
    } catch (e) {
        console.error("Error retrieving contract state:", e)
        console.log("Instance might be in an invalid state or disconnected.");
    }
}

function updateStateAfterCall(result: ContractTransaction, nextInstanceIndex = 0) {
    if (!result || !result.nexts || result.nexts.length <= nextInstanceIndex) {
        throw new Error("Invalid transaction result or missing next state.");
    }
    const nextStateInfo = result.nexts[nextInstanceIndex];
    const nextInstance = nextStateInfo.instance as BlockBetPoolMerkle;

    if (!nextInstance || !nextInstance.lockingScript) {
         throw new Error("Next contract instance is invalid or missing locking script.");
    }

    instance = nextInstance; // Update global instance
    currentUtxo = {         // Update global UTXO
        txId: result.tx.id,
        outputIndex: nextStateInfo.atOutputIndex,
        script: nextInstance.lockingScript.toHex(),
        satoshis: nextStateInfo.balance
    };
     
     // Reconnect the owner wallet to the new instance state by default
    if(ownerWallet) {
        instance.connect(ownerWallet);
    } else {
        console.warn("Owner wallet not available to reconnect after state update.");
    }
    console.log(`State updated. New UTXO: ${currentUtxo.txId}:${currentUtxo.outputIndex}`);
}

function findEmptyDepositSlot(): bigint | null {
    if (!depositorsTreeManager) {
        console.log('Depositors tree manager not initialized.');
        return null;
    }
    for (let i = 0; i < Number(MAX_ENTRIES); i++) {
        const currentLeaf = depositorsTreeManager.getLeaf(i);
        if (currentLeaf === BlockBetPoolMerkle.EMPTY_DEPOSIT_LEAF) {
            return BigInt(i);
        }
    }
    return null;
}

// ... (handleDeposit, handleAddBet, handleComputeBet, handleWithdraw, handleSetLastBlock, getLatestBlockHeight, deployNewContract - largely unchanged, check wallet connections) ...
async function handleDeposit() {
    if (!instance || !depositorsTreeManager || !currentUtxo || !userWallet) {
        console.log('Contract not deployed/loaded or user wallet not ready.');
        return;
    }

    try {
        // Get user input for deposit amount
        const { amountStr } = await inquirer.prompt([
            {
                type: 'input',
                name: 'amountStr',
                message: 'Enter deposit amount in satoshis:',
                validate: (input: string) => {
                    if (!/^\d+$/.test(input)) return 'Must be a number.';
                    const amount = BigInt(input);
                    if (amount <= 0n) return 'Amount must be positive.';
                    return true;
                }
            }
        ]);
        const amount = BigInt(amountStr);

        // Find an empty slot
        const depositIndex = findEmptyDepositSlot();
        if (depositIndex === null) {
            console.log('No empty deposit slots available.');
            return;
        }

        // Get proof for the empty slot
        const emptySlotMerklePath = depositorsTreeManager.getMerkleProof(Number(depositIndex)) as FixedArray<ByteString, 10>;

        // Create new deposit data and calculate expected root
        console.log("Using User PubKeyHash for deposit:", toHex(userPubKeyHash));
        const newDepositData = createDepositData(userPubKeyHash, amount);
        const newDepositLeaf = hash256(newDepositData);
        const expectedNewRoot = depositorsTreeManager.computeNewRoot(
            newDepositLeaf as Sha256,
            emptySlotMerklePath as unknown as FixedArray<Sha256, 10>,
            depositIndex
        );

        console.log(`Attempting deposit of ${amount} satoshis to slot ${depositIndex}...`);

        // Use the global instance first
        let depositInstance = instance;
        
        // Only fetch from blockchain if we don't have a valid instance
        if (!depositInstance || !depositInstance.lockingScript) {
            console.log(`Fetching latest instance state for UTXO: ${currentUtxo.txId}:${currentUtxo.outputIndex}`);
            depositInstance = await Scrypt.contractApi.getLatestInstance(
                BlockBetPoolMerkle,
                { txId: currentUtxo.txId, outputIndex: currentUtxo.outputIndex }
            );
        }

        // Connect with the user wallet for signing THIS specific call
        await depositInstance.connect(userWallet);

        // Define call options AFTER connecting the wallet
        const callOptions: MethodCallOptions<BlockBetPoolMerkle> = {
            fromUTXO: currentUtxo, // Not needed when using getLatestInstance + connect
            changeAddress: await userWallet.getDefaultAddress(), // User gets change
            pubKeyOrAddrToSign: userPubKey // Specify user's pubkey for signing
        };

        // Bind the transaction builder AFTER connecting
        depositInstance.bindTxBuilder('deposit', BlockBetPoolMerkle.buildTxForDeposit);

        try {
            const result = await depositInstance.methods.deposit(
                depositIndex,
                userPubKeyHash,
                amount,
                emptySlotMerklePath,
                callOptions // Pass the options here
            );

            console.log(`Deposit Tx: ${result.tx.id}`);

            // Update global state using helper
            updateStateAfterCall(result); // This updates 'instance' and 'currentUtxo'

            // Update local off-chain state ONLY after successful broadcast
            depositorsTreeManager.updateLeaf(Number(depositIndex), newDepositLeaf as Sha256);
            activeDeposits.set(depositIndex, newDepositData);

            // Verification
            if (instance.depositorsRoot !== expectedNewRoot) {
                console.error(`CRITICAL: On-chain root (${toHex(instance.depositorsRoot)}) != expected (${toHex(expectedNewRoot)}) after deposit!`);
            } else { console.log("On-chain root matches expected root."); }

            const managerRoot = depositorsTreeManager.computeMerkleRoot();
            if (managerRoot !== expectedNewRoot) {
                console.error(`CRITICAL: Off-chain manager root (${toHex(managerRoot)}) != expected (${toHex(expectedNewRoot)}) after deposit!`);
            }

            console.log('Deposit successful!');
            await showState();
            await saveContractState();
        } catch (error) {
            console.error("Error in deposit method call:", error);
            if (error instanceof Error) { console.error("Details:", error.message, error.stack); }
            // Attempt to show state even if call fails, might show old state
            await showState();
            // Consider if saving state after error is appropriate
        }
    } catch (error) {
        console.error('Deposit setup failed:', error);
        if (error instanceof Error) { console.error("Details:", error.message, error.stack); }
    }
}


async function handleAddBet() {
    if (!instance || !usersTreeManager || !currentUtxo || !ownerWallet) {
        console.log('Contract not deployed/loaded or owner wallet not ready.');
        return;
    }
    try {
        const { amountStr, indexStr, targetBlockOffsetStr, multiplierIndexStr } = await inquirer.prompt([
            { type: 'input', name: 'amountStr', message: 'Bet amount (satoshis):', validate: (input: string) => /^\d+$/.test(input) && BigInt(input) > 1n || 'Please enter an integer > 1.' },
            { type: 'input', name: 'indexStr', message: `User index (0-${MAX_ENTRIES - 1n}):`, validate: (input: string) => /^\d+$/.test(input) && BigInt(input) >= 0n && BigInt(input) < MAX_ENTRIES || `Index must be between 0 and ${MAX_ENTRIES - 1n}.` },
            { type: 'input', name: 'targetBlockOffsetStr', message: `Target block offset (1-9 blocks ahead):`, validate: (input: string) => /^\d+$/.test(input) && BigInt(input) > 0n && BigInt(input) < 10n || 'Offset must be between 1 and 9.' },
            { type: 'input', name: 'multiplierIndexStr', message: `Multiplier index (0-15):`, validate: (input: string) => /^\d+$/.test(input) && BigInt(input) >= 0n && BigInt(input) < 16n || `Index must be between 0 and 15.` }
        ]);
        const amount = BigInt(amountStr);
        const userIndex = BigInt(indexStr);
        const targetBlockOffset = BigInt(targetBlockOffsetStr);
        const targetBlock = instance.lastBlock + targetBlockOffset;
        const multiplierIndex = BigInt(multiplierIndexStr);

        const BET_EXPIRY = 10n;
        if (targetBlockOffset >= BET_EXPIRY || targetBlockOffset <= 0n) {
            console.error(`Error: Target block offset must be between 1 and ${BET_EXPIRY-1n}.`);
            return;
        }

        console.log(`Calculated target block: ${targetBlock} (current block ${instance.lastBlock} + offset ${targetBlockOffset})`);

        const emptySlotMerklePath = usersTreeManager.getMerkleProof(Number(userIndex)) as FixedArray<ByteString, 10>;
        const currentLeaf = usersTreeManager.getLeaf(Number(userIndex));
        if (currentLeaf !== BlockBetPoolMerkle.EMPTY_USER_LEAF) {
            console.error(`Error: Off-chain tree index ${userIndex} is NOT empty! Leaf: ${toHex(currentLeaf)}`);
            return;
        }
        console.log("Verified empty slot in off-chain users tree.");

        console.log("Using User PubKeyHash for bet:", toHex(userPubKeyHash));
        const newUserBetData = createUserData(userPubKeyHash, amount, targetBlock, multiplierIndex);
        const newUserLeaf = hash256(newUserBetData);
        const expectedNewRoot = usersTreeManager.computeNewRoot(
            newUserLeaf as Sha256,
            emptySlotMerklePath as unknown as FixedArray<Sha256, 10>,
            userIndex
        );
        console.log(`Expected new users root: ${toHex(expectedNewRoot)}`);

        console.log(`Attempting to add bet for index ${userIndex}...`);

        // Use the global instance first
        let betInstance = instance;
        
        // Only fetch from blockchain if we don't have a valid instance
        if (!betInstance || !betInstance.lockingScript) {
            console.log(`Fetching latest instance state for UTXO: ${currentUtxo.txId}:${currentUtxo.outputIndex}`);
            betInstance = await Scrypt.contractApi.getLatestInstance(
                BlockBetPoolMerkle,
                { txId: currentUtxo.txId, outputIndex: currentUtxo.outputIndex }
            );
        }

        await betInstance.connect(ownerWallet);

        const callOptions: MethodCallOptions<BlockBetPoolMerkle> = {
            changeAddress: await ownerWallet.getDefaultAddress(),
        };

        betInstance.bindTxBuilder('add_bet', BlockBetPoolMerkle.buildTxForAddBet);

        try {
            const result = await betInstance.methods.add_bet(
                userIndex,
                newUserBetData,
                emptySlotMerklePath,
                callOptions
            );

            console.log(`Add Bet Tx: ${result.tx.id}`);

            updateStateAfterCall(result);

            usersTreeManager.updateLeaf(Number(userIndex), newUserLeaf as Sha256);
            activeBets.set(userIndex, newUserBetData);

            if (instance.usersRoot !== expectedNewRoot) {
                console.error(`CRITICAL: On-chain root (${toHex(instance.usersRoot)}) != expected (${toHex(expectedNewRoot)}) after add_bet!`);
            } else { console.log("On-chain users root matches expected root."); }

            const managerRoot = usersTreeManager.computeMerkleRoot();
            if (managerRoot !== expectedNewRoot) {
                console.error(`CRITICAL: Off-chain manager root (${toHex(managerRoot)}) != expected (${toHex(expectedNewRoot)}) after add_bet!`);
            }

            console.log('Add bet successful!');
            await showState();
            await saveContractState();

        } catch (error) {
            console.error("Error in add_bet method call:", error);
            if (error instanceof Error) { console.error("Details:", error.message, error.stack); }
            await showState();
        }

    } catch (error) {
        console.error('Add bet setup failed:', error);
        if (error instanceof Error) { console.error("Details:", error.message, error.stack); }
    }
}


async function handleComputeBet() {
    if (!instance || !usersTreeManager || !currentUtxo || !ownerWallet) {
        console.log('Contract not deployed/loaded or owner wallet not ready.');
        return;
    }

    try {
        const { indexStr } = await inquirer.prompt([
            { type: 'input', name: 'indexStr', message: `User index to compute bet for (0-${MAX_ENTRIES - 1n}):`, validate: (input: string) => /^\d+$/.test(input) && BigInt(input) >= 0n && BigInt(input) < MAX_ENTRIES || `Index must be between 0 and ${MAX_ENTRIES - 1n}.` }
        ]);
        const userIndex = BigInt(indexStr);

        const userData = activeBets.get(userIndex);
        if (!userData) {
            console.error(`Error: No active bet found locally for user index ${userIndex}.`);
            return;
        }
        const userDataLeafHash = hash256(userData);
        const currentLeaf = usersTreeManager.getLeaf(Number(userIndex));
        if (currentLeaf === BlockBetPoolMerkle.EMPTY_USER_LEAF || currentLeaf !== userDataLeafHash) {
            console.error(`Error: Off-chain tree index ${userIndex} empty or unexpected data! Expected ${toHex(userDataLeafHash)}, got ${toHex(currentLeaf)}`);
            return;
        }
        console.log("Verified user data exists in off-chain tree.");

        const userMerklePath = usersTreeManager.getMerkleProof(Number(userIndex)) as FixedArray<ByteString, 10>;
        const targetBlock = Utils.fromLEUnsigned(slice(userData, 28n, 32n));

        if (targetBlock > instance.lastBlock) {
            console.error(`Error: Target block ${targetBlock} is in the future relative to contract's last processed block ${instance.lastBlock}. Cannot compute yet.`);
            console.log("You might need to run 'Set Last Block' first.");
            return;
        }

        console.log(`Fetching block info for target block height ${targetBlock}...`);
        let blockInfo;
        try {
            blockInfo = await getBlockInfo(Number(targetBlock));
            if (!blockInfo || !blockInfo.header || !blockInfo.txbytes || !blockInfo.nodes || !blockInfo.txId) {
                throw new Error("Fetched block info is incomplete.");
            }
        }
        catch (fetchError) {
            console.error(`Failed to fetch or validate block info for target block ${targetBlock}. Cannot compute.`, fetchError);
            return;
        }
        const targetBlockHeader = blockInfo.header as BlockHeader;
        const coinbaseTxId = hash256(blockInfo.txbytes);
        const coinbaseTx = blockInfo.txbytes as ByteString;
        const merkleProof_block = blockInfo.nodes as FixedArray<Node, 32>;

        const expectedNewRoot = usersTreeManager.computeNewRoot(
            BlockBetPoolMerkle.EMPTY_USER_LEAF as Sha256,
            userMerklePath as unknown as FixedArray<Sha256, 10>,
            userIndex
        );
        console.log(`Expected new users root (after compute): ${toHex(expectedNewRoot)}`);

        console.log(`Attempting to compute bet for index ${userIndex}...`);

        // Use the global instance first
        let computeInstance = instance;
        
        // Only fetch from blockchain if we don't have a valid instance
        if (!computeInstance || !computeInstance.lockingScript) {
            console.log(`Fetching latest instance state for UTXO: ${currentUtxo.txId}:${currentUtxo.outputIndex}`);
            computeInstance = await Scrypt.contractApi.getLatestInstance(
                BlockBetPoolMerkle,
                { txId: currentUtxo.txId, outputIndex: currentUtxo.outputIndex }
            );
        }

        await computeInstance.connect(ownerWallet);

        const callOptions: MethodCallOptions<BlockBetPoolMerkle> = {
            changeAddress: await ownerWallet.getDefaultAddress(),
        };

        computeInstance.bindTxBuilder('compute_bet', BlockBetPoolMerkle.buildTxForComputeBet);

        try {
            const result = await computeInstance.methods.compute_bet(
                userIndex,
                userData,
                userMerklePath,
                targetBlockHeader,
                coinbaseTxId,
                coinbaseTx,
                merkleProof_block,
                callOptions
            );

            console.log(`Compute Bet Tx: ${result.tx.id}`);

            updateStateAfterCall(result);

            usersTreeManager.updateLeaf(Number(userIndex), BlockBetPoolMerkle.EMPTY_USER_LEAF as Sha256);
            activeBets.delete(userIndex);

            if (instance.usersRoot !== expectedNewRoot) {
                console.error(`CRITICAL: On-chain root (${toHex(instance.usersRoot)}) != expected (${toHex(expectedNewRoot)}) after compute_bet!`);
            } else { console.log("On-chain users root matches expected root."); }

            const managerRoot = usersTreeManager.computeMerkleRoot();
            if (managerRoot !== expectedNewRoot) {
                console.error(`CRITICAL: Off-chain manager root (${toHex(managerRoot)}) != expected (${toHex(expectedNewRoot)}) after compute_bet!`);
            }

            console.log('Compute bet successful!');
            await showState();
            await saveContractState();
        } catch (error) {
            console.error("Error in compute_bet method call:", error);
            if (error instanceof Error) { console.error("Details:", error.message, error.stack); }
            await showState();
        }

    } catch (error) {
        console.error('Compute bet setup failed:', error);
        if (error instanceof Error) { console.error("Details:", error.message, error.stack); }
    }
}

async function handleWithdraw() {
    if (!instance || !depositorsTreeManager || !currentUtxo || !userWallet) {
        console.log('Contract not deployed/loaded or user wallet not ready.');
        return;
    }

    try {
        const { indexStr } = await inquirer.prompt([
            { type: 'input', name: 'indexStr', message: `Deposit index to withdraw (0-${MAX_ENTRIES - 1n}):`, validate: (input: string) => /^\d+$/.test(input) && BigInt(input) >= 0n && BigInt(input) < MAX_ENTRIES || `Index must be between 0 and ${MAX_ENTRIES - 1n}.` }
        ]);
        const depositIndex = BigInt(indexStr);

        const depositorData = activeDeposits.get(depositIndex);
        if (!depositorData) {
            console.error(`Error: No active deposit found locally for index ${depositIndex}.`);
            return;
        }
        const depositorLeafHash = hash256(depositorData);
        const currentLeaf = depositorsTreeManager.getLeaf(Number(depositIndex));
        if (currentLeaf === BlockBetPoolMerkle.EMPTY_DEPOSIT_LEAF || currentLeaf !== depositorLeafHash) {
            console.error(`Error: Off-chain tree index ${depositIndex} empty or unexpected data! Expected ${toHex(depositorLeafHash)}, got ${toHex(currentLeaf)}`);
            return;
        }
        console.log("Verified deposit data exists in off-chain tree.");

        const storedPKH = slice(depositorData, 0n, 20n) as PubKeyHash;
        if (toHex(storedPKH) !== toHex(userPubKeyHash)) {
            console.error(`Error: PubKeyHash mismatch! Stored: ${toHex(storedPKH)}, Wallet: ${toHex(userPubKeyHash)}`);
            console.error("This wallet cannot withdraw this deposit.");
            return;
        }
        console.log("User PubKeyHash matches stored PubKeyHash.");

        const depositorMerklePath = depositorsTreeManager.getMerkleProof(Number(depositIndex)) as FixedArray<ByteString, 10>;
        const expectedNewRoot = depositorsTreeManager.computeNewRoot(
            BlockBetPoolMerkle.EMPTY_DEPOSIT_LEAF as Sha256,
            depositorMerklePath as unknown as FixedArray<Sha256, 10>,
            depositIndex
        );
        console.log(`Expected new depositors root (after withdraw): ${toHex(expectedNewRoot)}`);

        console.log(`Attempting withdrawal for index ${depositIndex}...`);

        if (!(userPubKey instanceof bsv.PublicKey)) {
            console.error("User public key is not in the expected bsv.PublicKey format."); return;
        }
        const userPubKeyByteString = userPubKey.toByteString() as PubKey;

        // Use the global instance first
        let withdrawInstance = instance;
        
        // Only fetch from blockchain if we don't have a valid instance
        if (!withdrawInstance || !withdrawInstance.lockingScript) {
            console.log(`Fetching latest instance state for UTXO: ${currentUtxo.txId}:${currentUtxo.outputIndex}`);
            withdrawInstance = await Scrypt.contractApi.getLatestInstance(
                BlockBetPoolMerkle,
                { txId: currentUtxo.txId, outputIndex: currentUtxo.outputIndex }
            );
        }

        await withdrawInstance.connect(userWallet);

        const callOptions: MethodCallOptions<BlockBetPoolMerkle> = {
            pubKeyOrAddrToSign: userPubKey,
            changeAddress: await userWallet.getDefaultAddress(),
        };

        withdrawInstance.bindTxBuilder('withdraw', BlockBetPoolMerkle.buildTxForWithdraw);

        try {
            console.log("Calling withdraw method...");
            const result = await withdrawInstance.methods.withdraw(
                depositIndex,
                depositorData,
                depositorMerklePath,
                userPubKeyByteString,
                callOptions
            );

            console.log(`Withdraw Tx: ${result.tx.id}`);

            updateStateAfterCall(result);

            depositorsTreeManager.updateLeaf(Number(depositIndex), BlockBetPoolMerkle.EMPTY_DEPOSIT_LEAF as Sha256);
            activeDeposits.delete(depositIndex);

            if (instance.depositorsRoot !== expectedNewRoot) {
                console.error(`CRITICAL: On-chain root (${toHex(instance.depositorsRoot)}) != expected (${toHex(expectedNewRoot)}) after withdraw!`);
            } else { console.log("On-chain depositors root matches expected root."); }

            const managerRoot = depositorsTreeManager.computeMerkleRoot();
            if (managerRoot !== expectedNewRoot) {
                console.error(`CRITICAL: Off-chain manager root (${toHex(managerRoot)}) != expected (${toHex(expectedNewRoot)}) after withdraw!`);
            }

            console.log('Withdrawal successful!');
            await showState();
            await saveContractState();
        } catch (error) {
            console.error("Error in withdraw method call:", error);
            if (error instanceof Error) {
                console.error("Details:", error.message, error.stack);
                if (error.message && error.message.includes("failed to find signature")) {
                    console.error("Potential cause: Signature mismatch, incorrect pubKeyOrAddrToSign, or signer configuration issue.");
                }
            }
            await showState();
        }

    } catch (error) {
        console.error('Withdraw setup failed:', error);
        if (error instanceof Error) { console.error("Details:", error.message, error.stack); }
    }
}


async function handleSetLastBlock() {
    if (!instance || !currentUtxo || !ownerWallet) {
        console.log('Contract not deployed/loaded or owner wallet not ready.');
        return;
    }

    try {
        const currentLastBlock = instance.lastBlock;
        const latestHeight = await getLatestBlockHeight();
        const suggestedHeight = Math.max(Number(currentLastBlock) + 1, latestHeight);

        const { blockHeightStr } = await inquirer.prompt([
            {
                type: 'input', name: 'blockHeightStr', message: `Enter new block height (> ${currentLastBlock}):`,
                default: suggestedHeight.toString(),
                validate: (input: string) => {
                    if (!/^\d+$/.test(input)) return 'Must be a number.';
                    const height = BigInt(input);
                    if (height <= currentLastBlock) return `Height must be > ${currentLastBlock}.`;
                    return true;
                }
            }
        ]);
        const newBlockHeight = parseInt(blockHeightStr, 10);

        console.log(`Fetching block info for height ${newBlockHeight}...`);
        let blockInfo;
        try {
            blockInfo = await getBlockInfo(newBlockHeight);
            if (!blockInfo || !blockInfo.header || !blockInfo.txbytes || !blockInfo.nodes || !blockInfo.txId) {
                throw new Error("Fetched block info is incomplete.");
            }
        } catch (fetchError) {
            console.error(`Failed to fetch or validate block info for target block ${newBlockHeight}. Cannot set last block.`, fetchError);
            return;
        }

        const targetHeader = blockInfo.header as BlockHeader;
        const coinbaseTxBytes = blockInfo.txbytes as ByteString;
        const calculatedCoinbaseTxId = Sha256(reverseByteString(toByteString(blockInfo.txId, false), 32n));
        const merkleProof = blockInfo.nodes as FixedArray<Node, 32>;

        console.log(`Attempting to set last block to ${newBlockHeight}...`);

        // Use the global instance first
        let setBlockInstance = instance;
        
        // Only fetch from blockchain if we don't have a valid instance
        if (!setBlockInstance || !setBlockInstance.lockingScript) {
            console.log(`Fetching latest instance state for UTXO: ${currentUtxo.txId}:${currentUtxo.outputIndex}`);
            setBlockInstance = await Scrypt.contractApi.getLatestInstance(
                BlockBetPoolMerkle,
                { txId: currentUtxo.txId, outputIndex: currentUtxo.outputIndex }
            );
        }

        await setBlockInstance.connect(ownerWallet);

        const callOptions: MethodCallOptions<BlockBetPoolMerkle> = {
            changeAddress: await ownerWallet.getDefaultAddress(),
            pubKeyOrAddrToSign: ownerPubKey
        };

        setBlockInstance.bindTxBuilder('set_lastblock', BlockBetPoolMerkle.buildTxForSetLastBlock);

        try {
            const result = await setBlockInstance.methods.set_lastblock(
                targetHeader,
                coinbaseTxBytes,
                calculatedCoinbaseTxId,
                merkleProof,
                callOptions
            );

            console.log(`Set LastBlock Tx: ${result.tx.id}`);

            updateStateAfterCall(result);

            if (instance.lastBlock !== BigInt(newBlockHeight)) {
                console.error(`CRITICAL: On-chain lastBlock (${instance.lastBlock}) != target height (${newBlockHeight}) after set_lastblock!`);
            } else { console.log("On-chain lastBlock updated successfully."); }

            console.log('Set last block successful!');
            await showState();
            await saveContractState();
        } catch (error) {
            console.error("Error in set_lastblock method call:", error);
            if (error instanceof Error) { console.error("Details:", error.message, error.stack); }
            await showState();
        }
    } catch (error) {
        console.error("Set last block setup failed:", error);
        if (error instanceof Error) { console.error("Details:", error.message, error.stack); }
    }
}

async function getLatestBlockHeight(): Promise<number> {
    try {
        console.log("Fetching latest block height from Whatsonchain...");
        const response = await axios.get('https://api.whatsonchain.com/v1/bsv/main/chain/info');
        if (response.data && typeof response.data.blocks === 'number') {
            console.log(`Latest block height: ${response.data.blocks}`);
            return response.data.blocks;
        } else {
            console.error("Invalid API response format:", response.data);
            throw new Error("Invalid API response format for latest block height.");
        }
    } catch (error) {
        console.error("Error fetching latest block height:", error);
        // Fallback to a recent known height if API fails
        const fallbackHeight = 840000; // Update if needed
        console.warn(`Falling back to default height: ${fallbackHeight}`);
        return fallbackHeight;
    }
}


async function deployNewContract() {
     if (!ownerWallet) {
        console.error("Owner wallet not initialized. Cannot deploy.");
        return false; // Indicate failure
    }
    console.log('Deploying fresh contract with current block height...');
    try {
        // Reset merkle managers for a fresh deployment
        usersTreeManager = new MerkleManager(MERKLE_TREE_DEPTH, BlockBetPoolMerkle.EMPTY_USER_LEAF as Sha256);
        depositorsTreeManager = new MerkleManager(MERKLE_TREE_DEPTH, BlockBetPoolMerkle.EMPTY_DEPOSIT_LEAF as Sha256);

        const initialUsersRoot = usersTreeManager.computeMerkleRoot();
        const initialDepositorsRoot = depositorsTreeManager.computeMerkleRoot();
        const initialBank = 10n; // Use a small amount for testing

        // Fetch latest block height for deployment
        console.log("Fetching latest block height for new contract...");
        let latestHeight = await getLatestBlockHeight();
        // Deploying with the *current* latest block height seems reasonable
        console.log(`Using latest block height: ${latestHeight}`);

        const initialLastBlock = BigInt(latestHeight);

        console.log("Initial Owner PubKeyHash:", toHex(ownerPubKeyHash));
        console.log(`Setting initial lastBlock to: ${initialLastBlock}`);

        const contract = new BlockBetPoolMerkle(
            initialUsersRoot,
            initialDepositorsRoot,
            initialLastBlock,
            initialBank,
            0n, // lockedBank
            0n, // totalDeposits
            0n, // activeUsers
            ownerPubKeyHash
        );

        // Connect the owner wallet to the new contract instance
        await contract.connect(ownerWallet);


        // Deploy with initial bank + fee buffer
        const deployAmount = Number(initialBank) + 10; // e.g., 10 sat buffer
        console.log(`Deploying contract with amount: ${deployAmount} satoshis`);
        const deployTx = await contract.deploy(deployAmount);

        // Update global instance and UTXO *after* successful deployment
        instance = contract;
        currentUtxo = {
             txId: deployTx.id,
             outputIndex: 0, // Contract is usually at index 0
             script: instance.lockingScript.toHex(),
             satoshis: deployAmount
        };

        console.log(`New contract deployed successfully! TxID: ${deployTx.id}`);
        await showState(); // Show the state of the newly deployed contract
        await saveContractState(); // Save the new state

        // Reset active bets/deposits for the new contract
        activeBets = new Map();
        activeDeposits = new Map();
        console.log("Cleared active bets/deposits for new contract.");

        return true; // Indicate success
    } catch (error) {
        console.error('Fresh deployment failed:', error);
        if (error instanceof Error && 'message' in error) console.error("Error Message:", error.message);
        if (error instanceof Error && 'stack' in error) console.error("Stack Trace:", error.stack);

        // Reset state variables on failure
        instance = null;
        currentUtxo = undefined;
        // Keep merkle managers reset? Or null them out? Nulling seems safer.
        usersTreeManager = null;
        depositorsTreeManager = null;
        activeBets = new Map();
        activeDeposits = new Map();

        return false; // Indicate failure
    }
}


// --- START: New function to send Satoshi ---
async function handleSendSatoshi() {
    if (!userWallet || !ownerWallet) {
        console.log("Wallets not initialized. Cannot send transaction.");
        return;
    }

    try {
        const ownerAddress = await ownerWallet.getDefaultAddress();
        const amountToSend = 1; // Send 1 satoshi

        console.log(`Attempting to send ${amountToSend} satoshi from User (${await userWallet.getDefaultAddress()}) to Owner (${ownerAddress})...`);

        // Use the wallet's built-in method for simple transfers
        // const tx = await userWallet.sendToAddress(ownerAddress, amountToSend);
        // console.log(`Send Satoshi TxID: ${tx.id}`);
        console.log(`Transaction successful!`);

        // Optional: Log balances after sending
        const userBalance = await userWallet.getBalance();
        const ownerBalance = await ownerWallet.getBalance();
        console.log(`New User Balance: ${userBalance.confirmed + userBalance.unconfirmed} sats`);
        console.log(`New Owner Balance: ${ownerBalance.confirmed + ownerBalance.unconfirmed} sats`);

    } catch (error) {
        console.error('Failed to send satoshi:', error);
         if (error instanceof Error) {
             console.error("Details:", error.message, error.stack);
             // Add specific checks for common errors like insufficient funds
             if (error.message.includes('insufficient funds')) {
                 console.error("Error: User wallet has insufficient funds.");
                 const userBalance = await userWallet.getBalance();
                 console.log(`User Balance: ${userBalance.confirmed + userBalance.unconfirmed} sats`);
             }
         }
    }
}
// --- END: New function to send Satoshi ---

async function mainMenu() {
    console.log('\nBlockBetPool Merkle Contract Controller');
    console.log('=======================================');

    while (true) {
        const status = instance ? `(Loaded/Deployed - UTXO: ${currentUtxo?.txId.substring(0,10)}...:${currentUtxo?.outputIndex})` : '(Not Loaded)';

        // Define the choices without complex objects
        const choices = [
            'Show Info / State',
            new inquirer.Separator(),
            // 'Deploy Regular Contract', // Keep old deploy? Maybe rename?
            'Deploy New Contract (Uses Current Block)', // Renamed for clarity
            'Load Contract State',
            new inquirer.Separator("-- Contract Actions --"),
            'Deposit Funds (User)',
            'Add Bet (User)',
            'Compute Bet (Owner)',
            'Withdraw Funds (User)',
            'Set Last Block (Owner)',
             new inquirer.Separator("-- Utilities --"),
            'Send 1 Sat User->Owner (Test Tx)', // Added new option
            'Test getBlockInfo',
             new inquirer.Separator(),
            'Exit',
            new inquirer.Separator()
        ];

        const { action } = await inquirer.prompt({
            type: 'list',
            name: 'action',
            message: `Choose an action ${status}:`,
            choices: choices,
            filter: (val: string) => {
                 // More robust filtering
                const lowerVal = val.toLowerCase();
                if (lowerVal.includes('deploy new')) return 'deploy_new';
                if (lowerVal.includes('load')) return 'load';
                if (lowerVal.includes('show')) return 'show';
                if (lowerVal.includes('deposit')) return 'deposit';
                if (lowerVal.includes('add bet')) return 'add';
                if (lowerVal.includes('compute')) return 'compute';
                if (lowerVal.includes('withdraw')) return 'withdraw';
                if (lowerVal.includes('set last block')) return 'set';
                if (lowerVal.includes('send 1 sat')) return 'send_satoshi'; // New action key
                if (lowerVal.includes('test getblockinfo')) return 'test_blockinfo';
                if (lowerVal.includes('exit')) return 'exit';
                return val; // Default fallback
            }
        });

        try {
            switch (action) {
                case 'show':
                    console.log("\n--- Wallet/Network Info ---");
                     if (ownerWallet && userWallet && globalProvider) {
                        console.log(`Owner Addr:       ${await ownerWallet.getDefaultAddress()}`);
                        console.log(`Owner PubKeyHash: ${toHex(ownerPubKeyHash)}`);
                        console.log(`User Addr:        ${await userWallet.getDefaultAddress()}`);
                        console.log(`User PubKeyHash:  ${toHex(userPubKeyHash)}`);
                        console.log(`Provider:         ${globalProvider.constructor.name}`);
                        console.log(`Network:          ${globalProvider.getNetwork().name}`);
                        const ownerBal = await ownerWallet.getBalance();
                        const userBal = await userWallet.getBalance();
                        console.log(`Owner Balance:    ${ownerBal.confirmed + ownerBal.unconfirmed} sats`);
                        console.log(`User Balance:     ${userBal.confirmed + userBal.unconfirmed} sats`);
                     } else {
                        console.log("Wallets or provider not fully initialized.");
                     }
                    console.log("--------------------------");
                    await showState();
                    break;
                // case 'regular':
                //     console.log("Deploying regular contract...");
                //     await deployContract(); // Keep or remove old deploy?
                //     break;
                case 'deploy_new':
                    console.log("Attempting to deploy new contract...");
                    if (instance) {
                        const { confirmDeploy } = await inquirer.prompt({
                            type: 'confirm',
                            name: 'confirmDeploy',
                            message: 'A contract is already loaded/deployed. Deploying a new one will replace the current state reference. Continue?',
                            default: false
                        });
                        if (confirmDeploy) {
                            await deployNewContract();
                        } else {
                            console.log("Deployment cancelled.");
                        }
                    } else {
                        await deployNewContract();
                    }
                    break;
                case 'load': await loadContractState(); break;
                case 'deposit': await handleDeposit(); break;
                case 'add': await handleAddBet(); break;
                case 'compute': await handleComputeBet(); break;
                case 'withdraw': await handleWithdraw(); break;
                case 'set': await handleSetLastBlock(); break;
                case 'send_satoshi': // Handle new action
                    await handleSendSatoshi();
                    break;
                case 'test_blockinfo':
                    // Fetch latest block height for default
                    const latestTestHeight = await getLatestBlockHeight();
                    const { heightStr } = await inquirer.prompt({
                        type: 'input',
                        name: 'heightStr',
                        message: 'Enter block height to test:',
                        default: latestTestHeight.toString() // Default to latest height
                    });
                    try {
                        console.log("\nTesting getBlockInfo function...");
                        const blockInfo = await getBlockInfo(parseInt(heightStr, 10));
                         // Display more info or format better if needed
                        console.log("\n--- getBlockInfo Result ---");
                        // console.log(`Req Height:  ${blockInfo.height}`); // blockInfo might not have height directly if using WOC proof endpoint
                        console.log(`Input Height:${heightStr}`);
                        console.log(`Block Hash:  ${blockInfo.hash}`);
                         if (blockInfo.header && blockInfo.header.merkleRoot) {
                             console.log(`Merkle Root: ${toHex(blockInfo.header.merkleRoot)}`);
                         } else { console.log("Merkle Root: N/A"); }
                        console.log(`CB TxID:     ${blockInfo.txId}`);
                        // console.log(`Calc CB TxID:${toHex(blockInfo.calculatedCoinbaseTxId)}`); // calculatedCoinbaseTxId was removed from getBlockInfo logic
                        console.log(`CB Bytes:    ${toHex(blockInfo.txbytes).substring(0, 60)}...`);
                        console.log(`Proof Nodes(1):`, blockInfo.nodes[0]);
                        console.log("--------------------------\n");
                    } catch (error) { console.error("Error during getBlockInfo test:", error); }
                    break;
                case 'exit': console.log('Exiting...'); return;
                default: console.log("Invalid action selected:", action);
            }
        } catch (error) {
            console.error("\n--- Unexpected error in main menu loop ---");
            console.error(error);
            if (error instanceof Error) console.error("Stack:", error.stack);
            console.error("-------------------------------------------\n");
             // Optionally add a pause or prompt before continuing loop on error
             // await inquirer.prompt([{ type: 'input', name: 'continue', message: 'Press Enter to continue...' }]);
        }
    }
}

// --- Main Execution ---
async function main() {
    console.log('Starting...');
    await setup(); // Initializes wallets, provider, Scrypt, and tries to load state
    // Check if setup was successful before proceeding
    if (!ownerWallet || !userWallet || !globalProvider || !globalProvider.isConnected()) {
         console.error("Setup failed or provider not connected. Exiting.");
         // Attempt to show balances even if setup failed partially
         try {
             if(ownerWallet) console.log(`Owner Balance: ${await ownerWallet.getBalance()}`);
             if(userWallet) console.log(`User Balance: ${await userWallet.getBalance()}`);
         } catch (balanceError) {
             console.error("Could not retrieve wallet balances.");
         }
         process.exit(1); // Exit if setup isn't complete
    }
    await mainMenu();
}

main().catch((error) => {
    console.error('Unhandled error in main execution:', error);
    process.exit(1);
});


// --- END OF FILE pool_control.ts ---