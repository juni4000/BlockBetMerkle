// --- START OF FILE pool_control.ts ---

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
    // findSig,
    len,
    slice,
    reverseByteString,
    StatefulNext,
    Scrypt,
    TaalProvider,
    ScryptProvider,
    Sha256,
    toHex,
    int2ByteString,
    ContractTransaction, // Keep this
    // TransactionContext, // Needed for exec: false
    UTXO,              // Keep this
    // Signer,            // Keep this
    // Sig,               // Keep this
    // Tx,                // Keep this
    // Ripemd160,         // Added for casting
    // MethodCallResult, // Removed - Not standard export
    SigHash,           // Needed for signing
} from 'scrypt-ts'
import { BlockBetPoolMerkle } from './contracts/BlockBetPoolMerkle' // Adjust path to your contract
import { MerkleProof, Blockchain, BlockHeader, MerklePath, Node } from 'scrypt-ts-lib' // Keep for types
import { MerkleManager } from './contracts/MerkleManager' // Adjust path to your helper
import inquirer from 'inquirer'
import axios from 'axios'
import artifact from './artifacts/contracts/BlockBetPoolMerkle.json'
import * as fs from 'fs/promises' // For saving/loading state
import * as path from 'path' // For state file path

// --- Configuration ---
// WARNING: Storing WIFs directly in code is insecure for production. Use environment variables or secure config methods.
const owner_WIF = Buffer.from("S3ppMUpTYmVFZUtOUHJFZ3hxREppVmpmZnQ3dm90c2NDNWlIRGVmNmdrQmNiQWs1UnlDaQ==", 'base64').toString('utf-8');
// const  owner_WIF = Buffer.from("TDQycUZuU1B0MTlaSDdRMUFlWWpyS1FtYjIyUHVZOVVFRTdaemVSVUpGUUJWUlc1QkNWRg==", 'base64').toString('utf-8')
       
const user1_WIF = Buffer.from("TDExN1JFdFJZUlVkR0hzRFozekhmQkVVREtRRVhCS1hQVm1FZkZ0d2E0M0JoVTM5NmZ2cQ==", 'base64').toString('utf-8');
const API_KEY = '4T2vKkTNg7tfaOVsvmOeEh7E1rMUNk9dbYfjCejmLY6A6R2n' // Your Scrypt API Key

let TAAL_API_KEY = 'mainnet_bf0d115a342ef216d0445041cb405a37' // Use your actual TAAL API key for ARC
const SCYPT_API_KEY = '4T2vKkTNg7tfaOVsvmOeEh7E1rMUNk9dbYfjCejmLY6A6R2n'
const MERKLE_TREE_DEPTH = 10
const MAX_ENTRIES = 1000n // Should be <= 2**MERKLE_TREE_DEPTH
const USER_DATA_SIZE = 35n
const DEPOSIT_DATA_SIZE = 28n
const STATE_FILE_PATH = path.join(__dirname, 'contract_state.json');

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

// Simple in-memory storage for active bets/deposits needed for compute/withdraw
// In a real app, this would be a database.
let activeBets = new Map<bigint, ByteString>() // Map: userIndex -> userData
let activeDeposits = new Map<bigint, ByteString>() // Map: depositIndex -> depositData

// Define custom interface for method call options that includes exec property
interface CustomMethodCallOptions<T> extends MethodCallOptions<T> {
    exec?: boolean;
}

// --- Utility Functions ---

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

        await instance.connect(ownerWallet); // Reconnect the signer
        
        // // Bind custom transaction builders
        // instance.bindTxBuilder('deposit', BlockBetPoolMerkle.buildTxForDeposit);
        // instance.bindTxBuilder('add_bet', BlockBetPoolMerkle.buildTxForAddBet);
        // instance.bindTxBuilder('compute_bet', BlockBetPoolMerkle.buildTxForComputeBet);
        // instance.bindTxBuilder('withdraw', BlockBetPoolMerkle.buildTxForWithdraw);
        // instance.bindTxBuilder('set_lastblock', BlockBetPoolMerkle.buildTxForSetLastBlock);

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

async function broadcastViaARC(rawTxHex: string): Promise<{ txid: string; success: boolean; error?: string }> {
    console.log("Broadcasting via ARC...");
    try {
        // Use the correct transaction endpoint
        const response = await axios.post('https://arc.taal.com/v1/tx/broadcast', 
            { rawTx: rawTxHex }, // This is the correct payload property name
            {
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${TAAL_API_KEY}`,
                },
                // Adding timeout to prevent hanging
                timeout: 30000, // 30 seconds timeout
            }
        );

        // ARC returns 200 OK on success with txid in the response
        if (response.status === 200 && response.data && response.data.txid) {
            console.log('ARC Broadcast successful:', response.data.txid);
            return { txid: response.data.txid, success: true };
        } else {
            // Handle cases where ARC might return 200 but without txid
            const errorMsg = `ARC Broadcast unexpected response: ${JSON.stringify(response.data)}`;
            console.error(errorMsg);
            return { txid: '', success: false, error: errorMsg };
        }
    } catch (error: any) {
        console.error('Error broadcasting via ARC:');
        let errorMsg = 'Unknown broadcast error';
        
        if (axios.isAxiosError(error)) {
            console.error('Axios Error:', error.message);
            if (error.response) {
                console.error('Response Status:', error.response.status);
                console.error('Response Data:', error.response.data);
                
                // Try to extract helpful error message
                const errorData = error.response.data;
                if (typeof errorData === 'object' && errorData !== null) {
                    errorMsg = JSON.stringify(errorData);
                } else if (typeof errorData === 'string') {
                    errorMsg = errorData;
                } else {
                    errorMsg = `ARC API Error: ${error.response.status}`;
                }
            } else if (error.request) {
                console.error('No response received:', error.request);
                errorMsg = 'ARC API Error: No response received from server.';
            } else {
                errorMsg = `Axios Error: ${error.message}`;
            }
        } else {
            console.error('Unexpected Error:', error);
            if (error instanceof Error) {
                errorMsg = error.message;
            }
        }
        
        return { txid: '', success: false, error: errorMsg };
    }
}

// --- Setup ---
async function setup() {
    const privateKeyOwner = bsv.PrivateKey.fromWIF(owner_WIF);
    const privateKeyUser = bsv.PrivateKey.fromWIF(user1_WIF);
    
    // Initialize Scrypt FIRST before creating providers
    await Scrypt.init({
        apiKey: API_KEY,
        network: bsv.Networks.mainnet,
    });

    // Create provider AFTER Scrypt is initialized
    const provider = new ScryptProvider();

    try {
        await BlockBetPoolMerkle.loadArtifact(artifact); // Load artifact here once
        ownerWallet = new TestWallet(privateKeyOwner, provider);
        userWallet = new TestWallet(privateKeyUser, provider);

        ownerPubKey = privateKeyOwner.publicKey;
        userPubKey = privateKeyUser.publicKey;
        ownerPubKeyHash = hash160(ownerPubKey.toByteString());
        userPubKeyHash = hash160(userPubKey.toByteString());

        console.log("Wallets initialized.");
        console.log("Owner Addr:", await ownerWallet.getDefaultAddress());
        console.log("User Addr:", await userWallet.getDefaultAddress());

        await loadContractState(); // Try loading existing state

    } catch (error) {
        console.error('Setup failed:', error);
        process.exit(1); // Exit if setup fails critically
    }
}

// Refactored Helper to update state after manual broadcast
function updateStateAfterManualBroadcast(
    nextInstance: BlockBetPoolMerkle,
    broadcastTxId: string,
    atOutputIndex: number,
    balance: number
) {
    if (!nextInstance || !nextInstance.lockingScript) {
        throw new Error("Next contract instance is invalid or missing locking script.");
    }

    instance = nextInstance; // Update global instance
    currentUtxo = {
        txId: broadcastTxId,
        outputIndex: atOutputIndex,
        script: nextInstance.lockingScript.toHex(),
        satoshis: balance
    };

    // Reconnect the owner wallet by default after state update
    instance.connect(ownerWallet);
    console.log(`State updated. New UTXO: ${currentUtxo.txId}:${currentUtxo.outputIndex}`);
}

async function deployContract() {
    if (instance && currentUtxo) {
        console.log(`Contract already loaded/deployed. UTXO: ${currentUtxo.txId}:${currentUtxo.outputIndex}`);
        return;
    }
    console.log('Deploying new contract...');
    try {
        usersTreeManager = new MerkleManager(MERKLE_TREE_DEPTH, BlockBetPoolMerkle.EMPTY_USER_LEAF as Sha256);
        depositorsTreeManager = new MerkleManager(MERKLE_TREE_DEPTH, BlockBetPoolMerkle.EMPTY_DEPOSIT_LEAF as Sha256);

        const initialUsersRoot = usersTreeManager.computeMerkleRoot();
        const initialDepositorsRoot = depositorsTreeManager.computeMerkleRoot();
        const initialBank = 10n;
        const latestHeight = await getLatestBlockHeight();
        const initialLastBlock = BigInt(latestHeight);

        console.log("Initial Owner PubKeyHash:", toHex(ownerPubKeyHash));
        console.log(`Setting initial lastBlock to: ${initialLastBlock}`);

        const contract = new BlockBetPoolMerkle(
            initialUsersRoot, initialDepositorsRoot, initialLastBlock,
            initialBank, 0n, 0n, 0n, ownerPubKeyHash
        );

        await contract.connect(ownerWallet);
         
        const deployAmount = Number(initialBank) + 1; // Sats needed for deployment UTXO

        // --- Pick a UTXO owned by the deployer that can fund bank + fee ---
        const need = initialBank + 500n; // small fee buffer
        const fundingUtxo = await pickFundingUtxo(need);

        // 1. Build the deployment transaction without broadcasting
        const tx = await contract.deploy(
            Number(initialBank),                          // sats locked in output 0
            {
                fromUTXO: fundingUtxo,                    // spend this specific coin
                changeAddress: await ownerWallet.getDefaultAddress(),
                exec: false
            } as CustomMethodCallOptions<BlockBetPoolMerkle>
        );

        // 2. Sign the transaction
        const signedTx = await ownerWallet.signTransaction(tx);

        // 3. Broadcast via ARC
        const broadcastResult = await broadcastViaARC(signedTx.toString()); // Use toString() for raw hex

        if (!broadcastResult.success || !broadcastResult.txid) {
            throw new Error(`ARC Broadcast failed for deployment: ${broadcastResult.error || 'Unknown error'}`);
        }

        const deployTxId = broadcastResult.txid;
        console.log(`Contract deployment broadcasted successfully! TxID: ${deployTxId}`);

        // 4. Update instance and state
        instance = contract; // Keep the initialized instance
        currentUtxo = { // Manually set the current UTXO info
             txId: deployTxId,
             outputIndex: 0, // Deployment output is typically index 0
             script: instance.lockingScript.toHex(),
             satoshis: deployAmount
        };
        instance.from = currentUtxo; // Set context for future calls

        await showState();
        await saveContractState();

    } catch (error) {
        console.error('Deployment failed:', error);
        if (error instanceof Error && 'message' in error) console.error("Error Message:", error.message);
        if (error instanceof Error && 'stack' in error) console.error("Stack Trace:", error.stack);
        // Reset state on failure
        instance = null;
        currentUtxo = undefined;
        usersTreeManager = null;
        depositorsTreeManager = null;
    }
}


/**
 * Look for a UTXO that covers `need` satoshis.
 * Polls the wallet up to `maxTries` times, then fails with a clear error.
 */
async function pickFundingUtxo(
    need: bigint,
    maxTries = 6,
    delayMs = 5_000
  ): Promise<UTXO> {
    const address = await ownerWallet.getDefaultAddress();
  
    for (let attempt = 1; attempt <= maxTries; attempt++) {
      const utxos = await ownerWallet.listUnspent(address);
  
      console.log(
        `UTXO scan ${attempt}/${maxTries} for ${address} — found ${utxos.length} coin(s)`
      );
  
      const utxo = utxos.find((u) => BigInt(u.satoshis) >= need);
      if (utxo) {
        console.log(
          `✔️  Using ${utxo.txId}:${utxo.outputIndex} worth ${utxo.satoshis} sats`
        );
        return utxo;
      }
  
      // Nothing big enough yet — show balance and wait
      const bal = await ownerWallet.getBalance(address);
      console.log(
        `Waiting for funds: confirmed balance ${bal.confirmed} sats, need ≥ ${need}. ` +
          `Retrying in ${delayMs / 1000}s …`
      );
      await new Promise((r) => setTimeout(r, delayMs));
    }
  
    throw new Error(
      `No UTXO ≥ ${need} sats found for ${address} after ${maxTries} tries. ` +
        `Fund the wallet and re‑run deploy.`
    );
  }
//-------------------------------------------------------------------
//  1️⃣  Fresh contract deployment
//-------------------------------------------------------------------
export async function deployNewContract (): Promise<boolean> {
  console.log('Deploying fresh BlockBetPoolMerkle …');
  try {
    //---------------------------------------------------------------
    // A. build initial state
    //---------------------------------------------------------------
    usersTreeManager      = new MerkleManager(MERKLE_TREE_DEPTH,
                           BlockBetPoolMerkle.EMPTY_USER_LEAF as Sha256);
    depositorsTreeManager = new MerkleManager(MERKLE_TREE_DEPTH,
                           BlockBetPoolMerkle.EMPTY_DEPOSIT_LEAF as Sha256);
    const DEPLOY_FEE_BUFFER = 500n;             // 5–6 hundred sats is plenty

    const initialUsersRoot      = usersTreeManager.computeMerkleRoot();
    const initialDepositorsRoot = depositorsTreeManager.computeMerkleRoot();
    const initialBank           = 1n;                // 0.00001 BSV
    const latestHeight          = BigInt((await getLatestBlockHeight()) - 1);

    const contract = new BlockBetPoolMerkle(
        initialUsersRoot,
        initialDepositorsRoot,
        latestHeight,
        initialBank,
        0n,         // totalDeposits
        0n,         // totalBets
        0n,         // totalWins
        ownerPubKeyHash
    );

    //---------------------------------------------------------------
    // B. connect & compose deployment tx
    //---------------------------------------------------------------
    await contract.connect(ownerWallet);

    const fundingUtxo = await pickFundingUtxo(initialBank );

    const tx = await contract.deploy(
      Number(initialBank),                   // satoshis locked in output 0
      {
        /* fromUTXO tells the builder *which* coin to spend           */
        fromUTXO: fundingUtxo,
        changeAddress: await ownerWallet.getDefaultAddress(),
        exec: false                                        // build‑only
      } as CustomMethodCallOptions<BlockBetPoolMerkle>
    );

    //---------------------------------------------------------------
    // C. sign & broadcast
    //---------------------------------------------------------------
    const signedTx = await ownerWallet.signTransaction(tx);
    console.log('Deployment TX built & signed, broadcasting …');

    const res = await broadcastViaARC(signedTx.toString());
    if (!res.success) throw new Error(res.error);

    //---------------------------------------------------------------
    // D. register local state so the app knows where the contract is
    //---------------------------------------------------------------
    instance = contract;
    currentUtxo = {
      txId: res.txid,
      outputIndex: 0,
      script: instance.lockingScript.toHex(),
      satoshis: Number(initialBank)
    };
    instance.from = currentUtxo;

    await saveContractState();
    console.log(`✅  Contract deployed @ ${res.txid}`);
    return true;

  } catch (err) {
    console.error('❌ fresh deploy failed:', err);
    instance = null;
    currentUtxo = undefined;
    usersTreeManager = null;
    depositorsTreeManager = null;
    return false;
  }
}

async function deployNewContract2() {
    console.log('Deploying fresh contract with current block height...');
    try {
        usersTreeManager = new MerkleManager(MERKLE_TREE_DEPTH, BlockBetPoolMerkle.EMPTY_USER_LEAF as Sha256);
        depositorsTreeManager = new MerkleManager(MERKLE_TREE_DEPTH, BlockBetPoolMerkle.EMPTY_DEPOSIT_LEAF as Sha256);

        const initialUsersRoot = usersTreeManager.computeMerkleRoot();
        const initialDepositorsRoot = depositorsTreeManager.computeMerkleRoot();
        const initialBank = 1n;

        console.log("Fetching latest block height for new contract...");
        let latestHeight = await getLatestBlockHeight();
        latestHeight = latestHeight -1; // Use previous block
        console.log(`Using latest block height: ${latestHeight}`);
        const initialLastBlock = BigInt(latestHeight);

        console.log("Initial Owner PubKeyHash:", toHex(ownerPubKeyHash));
        console.log(`Setting initial lastBlock to: ${initialLastBlock}`);

        const contract = new BlockBetPoolMerkle(
            initialUsersRoot, initialDepositorsRoot, initialLastBlock,
            initialBank, 0n, 0n, 0n, ownerPubKeyHash
        );

        await contract.connect(userWallet);

        const deployAmount = Number(initialBank) + 1; // Use slightly more for fees
        console.log(`Deploying contract with amount: ${deployAmount} satoshis`);

        // 1. Build the deployment transaction without broadcasting
        const tx = await contract.deploy(deployAmount, {
            changeAddress: await userWallet.getDefaultAddress(),
            address: await userWallet.getDefaultAddress(),
            exec: false
        } as CustomMethodCallOptions<BlockBetPoolMerkle>);

        // 2. Sign the transaction
        const signedTx = await userWallet.signTransaction(tx);
        console.log("Fresh deployment transaction signed.");

        // 3. Broadcast via ARC
        const broadcastResult = await broadcastViaARC(signedTx.toString());

        if (!broadcastResult.success || !broadcastResult.txid) {
            throw new Error(`ARC Broadcast failed for fresh deployment: ${broadcastResult.error || 'Unknown error'}`);
        }

        const deployTxId = broadcastResult.txid;
        console.log(`New contract deployed successfully! TxID: ${deployTxId}`);

        // 4. Update instance and state
        instance = contract;
        currentUtxo = {
             txId: deployTxId,
             outputIndex: 0,
             script: instance.lockingScript.toHex(),
             satoshis: deployAmount
        };
        instance.from = currentUtxo;

        await showState();
        await saveContractState();

        return true;
    } catch (error) {
        console.error('Fresh deployment failed:', error);
         if (error instanceof Error && 'message' in error) console.error("Error Message:", error.message);
         if (error instanceof Error && 'stack' in error) console.error("Stack Trace:", error.stack);
        // Reset state on failure
        instance = null;
        currentUtxo = undefined;
        usersTreeManager = null;
        depositorsTreeManager = null;
        return false;
    }
}

async function showState() {
    if (!instance) {
        console.log('Contract not deployed or loaded yet.');
        return;
    }
 
     // Ensure the instance is connected to a wallet if needed for state access (might not be necessary just for reading properties)
     if (!instance.signer) {
        console.log("Instance is not connected to a signer. Connecting owner wallet.");
        await instance.connect(ownerWallet); // Connect owner by default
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
             console.log("Off-chain Merkle Managers not initialized.");
         }
         console.log('----------------------------\n');
    } catch (e) {
        console.error("Error retrieving contract state:", e)
        console.log("Instance might be in an invalid state, disconnected, or artifact not loaded.");
        // Attempt to log specific instance properties if available
        if (instance) {
            console.log("Instance properties (partial):", {
                usersRoot: instance.usersRoot ? toHex(instance.usersRoot) : 'N/A',
                lastBlock: instance.lastBlock !== undefined ? instance.lastBlock.toString() : 'N/A',
                // Add others if helpful for debugging
            });
        }
    }
}

// --- Method Handlers (Example: handleDeposit) ---

async function handleDeposit() {
    if (!instance || !depositorsTreeManager || !currentUtxo) {
        console.log('Contract not deployed or loaded yet.');
        return;
    }

    try {
        const { amountStr } = await inquirer.prompt([
            {
                type: 'input',
                name: 'amountStr',
                message: 'Enter deposit amount in satoshis:',
                validate: (input) => {
                    if (!/^\d+$/.test(input)) return 'Must be a number.';
                    const amount = BigInt(input);
                    if (amount <= 0n) return 'Amount must be positive.';
                    return true;
                }
            }
        ]);
        const amount = BigInt(amountStr);
        const slot = await findEmptyDepositSlot();
        if (slot === null) {
            console.log('No empty deposit slots available.');
            return;
        }
        const emptySlotMerklePath = depositorsTreeManager.getMerkleProof(Number(slot)) as FixedArray<ByteString, 10>;
        const newDepositData = createDepositData(userPubKeyHash, amount);
        const newDepositLeaf = hash256(newDepositData);
        const expectedNewRoot = depositorsTreeManager.computeNewRoot(
            newDepositLeaf as Sha256,
            emptySlotMerklePath as unknown as FixedArray<Sha256, 10>,
            slot
        );

        console.log(`Attempting deposit of ${amount} satoshis to slot ${slot}...`);

      
        const latestInstance = await Scrypt.contractApi.getLatestInstance(
            BlockBetPoolMerkle,
            { txId: currentUtxo.txId, outputIndex: currentUtxo.outputIndex }
        );
        await latestInstance.connect(userWallet);
        // 1. Prepare the call options with exec: false
        const callOptions: CustomMethodCallOptions<BlockBetPoolMerkle> = {
            fromUTXO: currentUtxo,
            changeAddress: await ownerWallet.getDefaultAddress(),
            pubKeyOrAddrToSign: userPubKey,
            exec: false
        };

        console.log("Building deposit transaction...");
        const txContext = await latestInstance.methods.deposit(
            slot,
            userPubKeyHash,
            amount,
            emptySlotMerklePath,
            callOptions
        );
        console.log("Transaction built. Signing...");
        const signedTx = await userWallet.signTransaction(
            txContext.tx,
            {
                address: await userWallet.getDefaultAddress()
            }
        );

        console.log("Transaction signed. Broadcasting via ARC...");
        const broadcastResult = await broadcastViaARC(signedTx.toString());

        if (!broadcastResult.success || !broadcastResult.txid) {
            throw new Error(`ARC Broadcast failed for deposit: ${broadcastResult.error || 'Unknown error'}`);
        }
        const broadcastTxId = broadcastResult.txid;
        console.log(`Deposit Tx broadcasted: ${broadcastTxId}`);

        updateStateAfterManualBroadcast(txContext.nexts[0].instance as BlockBetPoolMerkle, broadcastTxId, txContext.nexts[0].atOutputIndex, txContext.nexts[0].balance);

        depositorsTreeManager.updateLeaf(Number(slot), newDepositLeaf as Sha256);
        activeDeposits.set(slot, newDepositData);

        if (instance.depositorsRoot !== expectedNewRoot) {
            throw new Error('Depositors root mismatch after deposit');
        }
            const managerRoot = depositorsTreeManager.computeMerkleRoot();
            if (managerRoot !== expectedNewRoot) {
            throw new Error('Off-chain depositors root mismatch after deposit');
            }

            console.log('Deposit successful!');
            await showState();
            await saveContractState();

    } catch (error) {
        console.error('Deposit failed:', error);
        if (error instanceof Error) { console.error("Details:", error.message, error.stack); }
        if(instance) await instance.connect(ownerWallet);
    }
}

// --- OTHER METHOD HANDLERS (handleAddBet, handleComputeBet, handleWithdraw, handleSetLastBlock) ---
// These need to be refactored similarly to handleDeposit:
// 1. Add `exec: false` to `callOptions`.
// 2. Call the method: `const txContext = await instance.methods.<method>(...);`
// 3. Connect the correct wallet to the instance (`ownerWallet` or `userWallet`).
// 4. Sign the transaction: `const signedTx = await wallet.signTransaction(txContext.tx, ...);`
// 5. Broadcast: `const broadcastResult = await broadcastViaARC(signedTx.toString());`
// 6. Check `broadcastResult.success` and throw error if failed.
// 7. Update state: `updateStateAfterManualBroadcast(txContext, broadcastResult.txid);`
// 8. Update off-chain state (Merkle trees, activeBets/Deposits).
// 9. Perform verification checks.
// 10. Save state.

async function handleAddBet() {
    if (!instance || !usersTreeManager || !currentUtxo) {
        console.log('Contract not deployed or loaded yet.');
        return;
    }

    try {
        const { amountStr, indexStr, targetBlockOffsetStr, multiplierIndexStr } = await inquirer.prompt([
            {
                type: 'input',
                name: 'amountStr',
                message: 'Enter bet amount in satoshis:',
                validate: (input) => {
                    if (!/^\d+$/.test(input)) return 'Must be a number.';
                    const amount = BigInt(input);
                    if (amount <= 0n) return 'Amount must be positive.';
                    return true;
                }
            },
            {
                type: 'input',
                name: 'indexStr',
                message: 'Enter user index:',
                validate: (input) => {
                    if (!/^\d+$/.test(input)) return 'Must be a number.';
                    return true;
                }
            },
            {
                type: 'input',
                name: 'targetBlockOffsetStr',
                message: 'Enter target block offset (1-9):',
                validate: (input) => {
                    if (!/^\d+$/.test(input)) return 'Must be a number.';
                    const offset = BigInt(input);
                    if (offset <= 0n || offset >= 10n) return 'Offset must be between 1 and 9.';
                    return true;
                }
            },
            {
                type: 'input',
                name: 'multiplierIndexStr',
                message: 'Enter multiplier index (0-15):',
                validate: (input) => {
                    if (!/^\d+$/.test(input)) return 'Must be a number.';
                    const index = BigInt(input);
                    if (index < 0n || index >= 16n) return 'Index must be between 0 and 15.';
                    return true;
                }
            }
        ]);

        const amount = BigInt(amountStr);
        const userIndex = BigInt(indexStr);
        const targetBlockOffset = BigInt(targetBlockOffsetStr);
        const targetBlock = instance.lastBlock + targetBlockOffset;
        const multiplierIndex = BigInt(multiplierIndexStr);

        if (targetBlockOffset >= 10n || targetBlockOffset <= 0n) {
            console.log('Invalid target block offset.');
            return;
        }
        
        const emptySlotMerklePath = usersTreeManager.getMerkleProof(Number(userIndex)) as FixedArray<ByteString, 10>;
        const newUserBetData = createUserData(userPubKeyHash, amount, targetBlock, multiplierIndex);
        const newUserLeaf = hash256(newUserBetData);
        const expectedNewRoot = usersTreeManager.computeNewRoot(
            newUserLeaf as Sha256,
            emptySlotMerklePath as unknown as FixedArray<Sha256, 10>,
            userIndex
        );

        console.log(`Attempting to add bet for index ${userIndex}...`);
        
        const callOptions: CustomMethodCallOptions<BlockBetPoolMerkle> = {
            fromUTXO: currentUtxo,
            changeAddress: await userWallet.getDefaultAddress(),
            exec: false
        };

        await instance.connect(userWallet);
        console.log("Building add_bet transaction...");
        const txContext = await instance.methods.add_bet(
            userIndex,
            newUserBetData,
            emptySlotMerklePath,
            callOptions
        );

        console.log("Transaction built. Signing...");
        const signedTx = await userWallet.signTransaction(
            txContext.tx,
            {
                address: await userWallet.getDefaultAddress()
            }
        );

        console.log("Transaction signed. Broadcasting via ARC...");
        const broadcastResult = await broadcastViaARC(signedTx.toString());

        if (!broadcastResult.success || !broadcastResult.txid) {
            throw new Error(`ARC Broadcast failed for add_bet: ${broadcastResult.error || 'Unknown error'}`);
        }
        const broadcastTxId = broadcastResult.txid;
        console.log(`Add Bet Tx broadcasted: ${broadcastTxId}`);

        updateStateAfterManualBroadcast(txContext.nexts[0].instance as BlockBetPoolMerkle, broadcastTxId, txContext.nexts[0].atOutputIndex, txContext.nexts[0].balance);

        usersTreeManager.updateLeaf(Number(userIndex), newUserLeaf as Sha256);
        activeBets.set(userIndex, newUserBetData);

        if (instance.usersRoot !== expectedNewRoot) {
            throw new Error('Users root mismatch after add bet');
        }
        const managerRoot = usersTreeManager.computeMerkleRoot();
        if (managerRoot !== expectedNewRoot) {
            throw new Error('Off-chain users root mismatch after add bet');
        }

        console.log('Add bet successful!');
        await showState();
        await saveContractState();

    } catch (error) {
        console.error('Add bet failed:', error);
        if (error instanceof Error) { console.error("Details:", error.message, error.stack); }
        if(instance) await instance.connect(ownerWallet);
    }
}

async function handleComputeBet() {
    if (!instance || !usersTreeManager || !currentUtxo) {
        console.log('Contract not deployed or loaded yet.');
        return;
    }
    try {
        const { indexStr } = await inquirer.prompt([
            {
                type: 'input',
                name: 'indexStr',
                message: 'Enter user index:',
                validate: (input) => {
                    if (!/^\d+$/.test(input)) return 'Must be a number.';
                    return true;
                }
            }
        ]);

        const userIndex = BigInt(indexStr);
        const userData = activeBets.get(userIndex);
        if (!userData) {
            console.log('User data not found.');
            return;
        }

        const userMerklePath = usersTreeManager.getMerkleProof(Number(userIndex)) as FixedArray<ByteString, 10>;
        const targetBlock = Utils.fromLEUnsigned(slice(userData, 28n, 32n));

        console.log(`Fetching block info for target block height ${targetBlock}...`);
        let blockInfo;
        try { blockInfo = await getBlockInfo(Number(targetBlock)); }
        catch (fetchError) {
            console.error('Error fetching block info:', fetchError);
            return;
        }
        const targetBlockHeader = blockInfo.header;
        const coinbaseTxId = Sha256(reverseByteString(toByteString(blockInfo.txId, false), 32n));
        const coinbaseTx = blockInfo.txbytes;
        const merkleProof_block = blockInfo.nodes;

        const expectedNewRoot = usersTreeManager.computeNewRoot(
            BlockBetPoolMerkle.EMPTY_USER_LEAF as Sha256,
            userMerklePath as unknown as FixedArray<Sha256, 10>,
            userIndex
        );

        console.log(`Attempting to compute bet for index ${userIndex}...`);
        
        const callOptions: CustomMethodCallOptions<BlockBetPoolMerkle> = {
            fromUTXO: currentUtxo,
            changeAddress: await ownerWallet.getDefaultAddress(),
            exec: false
        };

        await instance.connect(ownerWallet);
        console.log("Building compute_bet transaction...");
        const txContext = await instance.methods.compute_bet(
            userIndex, userData, userMerklePath,
            targetBlockHeader, coinbaseTxId, coinbaseTx, merkleProof_block,
                callOptions
            );
            
        console.log("Transaction built. Signing...");
        const signedTx = await ownerWallet.signTransaction(
            txContext.tx,
            {
                address: await ownerWallet.getDefaultAddress()
            }
        );

        console.log("Transaction signed. Broadcasting via ARC...");
        const broadcastResult = await broadcastViaARC(signedTx.toString());

        if (!broadcastResult.success || !broadcastResult.txid) {
            throw new Error(`ARC Broadcast failed for compute_bet: ${broadcastResult.error || 'Unknown error'}`);
        }
        const broadcastTxId = broadcastResult.txid;
        console.log(`Compute Bet Tx broadcasted: ${broadcastTxId}`);

        updateStateAfterManualBroadcast(txContext.nexts[0].instance as BlockBetPoolMerkle, broadcastTxId, txContext.nexts[0].atOutputIndex, txContext.nexts[0].balance);

            usersTreeManager.updateLeaf(Number(userIndex), BlockBetPoolMerkle.EMPTY_USER_LEAF as Sha256);
            activeBets.delete(userIndex);

            if (instance.usersRoot !== expectedNewRoot) {
            throw new Error('Users root mismatch after compute bet');
        }
            const managerRoot = usersTreeManager.computeMerkleRoot();
            if (managerRoot !== expectedNewRoot) {
            throw new Error('Off-chain users root mismatch after compute bet');
            }

            console.log('Compute bet successful!');
            await showState();
            await saveContractState();

    } catch (error) {
        console.error('Compute bet failed:', error);
        if (error instanceof Error) { console.error("Details:", error.message, error.stack); }
    }
}

async function handleWithdraw() {
    if (!instance || !depositorsTreeManager || !currentUtxo) {
        console.log('Contract not deployed or loaded yet.');
        return;
    }
    try {
        const { indexStr } = await inquirer.prompt([
            {
                type: 'input',
                name: 'indexStr',
                message: 'Enter deposit index:',
                validate: (input) => {
                    if (!/^\d+$/.test(input)) return 'Must be a number.';
                    return true;
                }
            }
        ]);

        const depositIndex = BigInt(indexStr);
        const depositorData = activeDeposits.get(depositIndex);
        if (!depositorData) {
            console.log('Depositor data not found.');
            return;
        }

        const depositorMerklePath = depositorsTreeManager.getMerkleProof(Number(depositIndex)) as FixedArray<ByteString, 10>;
        const expectedNewRoot = depositorsTreeManager.computeNewRoot(
            BlockBetPoolMerkle.EMPTY_DEPOSIT_LEAF as Sha256,
            depositorMerklePath as unknown as FixedArray<Sha256, 10>,
            depositIndex
        );

        console.log(`Attempting withdrawal for index ${depositIndex}...`);

        if (!(userPubKey instanceof bsv.PublicKey)) {
            console.error("User public key not initialized.");
            return;
        }
        const userPubKeyByteString = userPubKey.toByteString() as PubKey;
        
        const callOptions: CustomMethodCallOptions<BlockBetPoolMerkle> = {
            fromUTXO: currentUtxo,
            changeAddress: await userWallet.getDefaultAddress(),
            exec: false
        };
        
            await instance.connect(userWallet);
        console.log("Building withdraw transaction...");
        const txContext = await instance.methods.withdraw(
                depositIndex,
                depositorData,
                depositorMerklePath,
                userPubKeyByteString,
                callOptions
            );
            
        console.log("Transaction built. Signing...");
        const signedTx = await userWallet.signTransaction(
            txContext.tx,
            {
                address: await userWallet.getDefaultAddress()
            }
        );

        console.log("Transaction signed. Broadcasting via ARC...");
        const broadcastResult = await broadcastViaARC(signedTx.toString());

        if (!broadcastResult.success || !broadcastResult.txid) {
            throw new Error(`ARC Broadcast failed for withdraw: ${broadcastResult.error || 'Unknown error'}`);
        }
        const broadcastTxId = broadcastResult.txid;
        console.log(`Withdraw Tx broadcasted: ${broadcastTxId}`);

        updateStateAfterManualBroadcast(txContext.nexts[0].instance as BlockBetPoolMerkle, broadcastTxId, txContext.nexts[0].atOutputIndex, txContext.nexts[0].balance);

            depositorsTreeManager.updateLeaf(Number(depositIndex), BlockBetPoolMerkle.EMPTY_DEPOSIT_LEAF as Sha256);
            activeDeposits.delete(depositIndex);

            if (instance.depositorsRoot !== expectedNewRoot) {
            throw new Error('Depositors root mismatch after withdraw');
        }
            const managerRoot = depositorsTreeManager.computeMerkleRoot();
            if (managerRoot !== expectedNewRoot) {
            throw new Error('Off-chain depositors root mismatch after withdraw');
            }

            console.log('Withdrawal successful!');
            await showState();
            await saveContractState();

    } catch (error) {
        console.error('Withdraw failed:', error);
        if (error instanceof Error) {
             console.error("Details:", error.message, error.stack);
             if (error.message.includes('checkSig') || error.message.includes('Script failed')) {
                console.error("Withdraw signature verification might have failed. Check the sighash type used for signing against the contract's requirements (likely needs SigHash.SINGLE | SigHash.ANYONECANPAY).");
            }
        }
        if(instance) await instance.connect(ownerWallet);
    }
}

async function handleSetLastBlock() {
    if (!instance || !currentUtxo) {
        console.log('Contract not deployed or loaded yet.');
        return;
    }
    try {
        const { blockHeightStr } = await inquirer.prompt([
            {
                type: 'input',
                name: 'blockHeightStr',
                message: 'Enter new block height:',
                validate: (input) => {
                    if (!/^\d+$/.test(input)) return 'Must be a number.';
                    return true;
                }
            }
        ]);

        const newBlockHeight = parseInt(blockHeightStr, 10);
        console.log(`Fetching block info for height ${newBlockHeight}...`);
        const blockInfo = await getBlockInfo(newBlockHeight);
        const targetHeader = blockInfo.header;
        const coinbaseTxBytes = blockInfo.txbytes;
        const coinbaseTxId = Sha256(reverseByteString(toByteString(blockInfo.txId, false), 32n));
        const merkleProof = blockInfo.nodes;

        console.log(`Attempting to set last block to ${newBlockHeight}...`);
        
        const callOptions: CustomMethodCallOptions<BlockBetPoolMerkle> = {
            fromUTXO: currentUtxo,
            changeAddress: await ownerWallet.getDefaultAddress(),
            exec: false
        };

        await instance.connect(ownerWallet);
        console.log("Building set_lastblock transaction...");
        const txContext = await instance.methods.set_lastblock(
            targetHeader,
            coinbaseTxBytes,
            coinbaseTxId,
            merkleProof,
            callOptions
        );
        
        console.log("Transaction built. Signing...");
        const signedTx = await ownerWallet.signTransaction(
            txContext.tx,
            {
                address: await ownerWallet.getDefaultAddress()
            }
        );

        console.log("Transaction signed. Broadcasting via ARC...");
        const broadcastResult = await broadcastViaARC(signedTx.toString());

        if (!broadcastResult.success || !broadcastResult.txid) {
            throw new Error(`ARC Broadcast failed for set_lastblock: ${broadcastResult.error || 'Unknown error'}`);
        }
        const broadcastTxId = broadcastResult.txid;
        console.log(`Set LastBlock Tx broadcasted: ${broadcastTxId}`);

        updateStateAfterManualBroadcast(txContext.nexts[0].instance as BlockBetPoolMerkle, broadcastTxId, txContext.nexts[0].atOutputIndex, txContext.nexts[0].balance);

        if (instance.lastBlock !== BigInt(newBlockHeight)) {
            console.error(`CRITICAL: On-chain lastBlock (${instance.lastBlock}) != target height (${newBlockHeight}) after set_lastblock!`);
        } else { console.log("On-chain lastBlock updated successfully."); }
        
        console.log('Set last block successful!');
        await showState();
        await saveContractState();

    } catch (error) {
        console.error("Error in set_lastblock:", error);
        if (error instanceof Error) { console.error("Details:", error.message, error.stack); }
    }
}

// --- Main Menu and Execution ---

async function mainMenu() {
    while (true) {
        const { action } = await inquirer.prompt([
            {
                type: 'list',
                name: 'action',
                message: 'Select an action:',
                choices: [
                    'Deploy Contract',
                    'Show State',
                    'Deposit',
                    'Add Bet',
                    'Compute Bet',
                    'Withdraw',
                    'Set Last Block',
                    'Test ARC API',
                    'Exit'
                ]
            }
        ]);

        switch (action) {
            case 'Deploy Contract':
                await deployNewContract();
                break;
            case 'Show State':
                await showState();
                break;
            case 'Deposit':
                await handleDeposit();
                break;
            case 'Add Bet':
                await handleAddBet();
                break;
            case 'Compute Bet':
                await handleComputeBet();
                break;
            case 'Withdraw':
                await handleWithdraw();
                break;
            case 'Set Last Block':
                await handleSetLastBlock();
                break;
            case 'Test ARC API':
                await testARCEndpoints();
                break;
            case 'Exit':
                process.exit(0);
        }
    }
}

// --- Main Execution ---
async function main() {
    console.log('Starting Pool Control with Manual ARC Broadcast...');
    await setup(); // Initializes wallets, provider, Scrypt, and tries to load state
    await mainMenu();
}

main().catch((error) => {
    console.error('Unhandled error in main execution:', error);
    process.exit(1);
});

// Add missing utility function
async function getLatestBlockHeight(): Promise<number> {
    try {
        const response = await axios.get('https://api.whatsonchain.com/v1/bsv/main/chain/info');
            return response.data.blocks;
    } catch (error) {
        console.error('Error fetching latest block height:', error);
        throw error;
    }
}

// Fix the async function return type
async function findEmptyDepositSlot(): Promise<bigint | null> {
    if (!depositorsTreeManager) return null;
    for (let i = 0; i < Number(MAX_ENTRIES); i++) {
        const leaf = depositorsTreeManager.getLeaf(i);
        if (leaf === BlockBetPoolMerkle.EMPTY_DEPOSIT_LEAF) {
            return BigInt(i);
        }
    }
    return null;
}

// Update the testARCEndpoints function with correct API paths
async function testARCEndpoints() {
    console.log("Testing ARC API endpoints...");
    
    // Add option to update API key first
    const { updateKey } = await inquirer.prompt([
        {
            type: 'confirm',
            name: 'updateKey',
            message: 'Would you like to update the ARC API key before testing?',
            default: false
        }
    ]);
    
    if (updateKey) {
        const { newApiKey } = await inquirer.prompt([
            {
                type: 'input',
                name: 'newApiKey',
                message: 'Enter your TAAL ARC API key:',
                validate: (input) => input.trim() !== '' ? true : 'API key cannot be empty'
            }
        ]);
        
        // Update the API key
        TAAL_API_KEY = newApiKey.trim();
        console.log("API key updated.");
    }
    
    console.log(`Using ARC API key: ${TAAL_API_KEY.substring(0, 5)}...${TAAL_API_KEY.substring(TAAL_API_KEY.length - 4)}`);
    
    try {
        // Test the policy endpoint
        console.log("Testing ARC policy endpoint...");
        const policyResponse = await axios.get('https://arc.taal.com/v1/policy', {
            headers: {
                'Authorization': `Bearer ${TAAL_API_KEY}`
            }
        });
        
        console.log("ARC Policy Response:");
        console.log(JSON.stringify(policyResponse.data, null, 2));
        
        // Test chain info endpoint instead of fee quote
        console.log("\nTesting ARC chain info endpoint...");
        const chainInfoResponse = await axios.get('https://arc.taal.com/v1/chain/info', {
            headers: {
                'Authorization': `Bearer ${TAAL_API_KEY}`
            }
        });
        
        console.log("ARC Chain Info Response:");
        console.log(JSON.stringify(chainInfoResponse.data, null, 2));
        
        // Test a blocks endpoint
        console.log("\nTesting ARC blocks tip endpoint...");
        const blocksTipResponse = await axios.get('https://arc.taal.com/v1/blocks/tip', {
            headers: {
                'Authorization': `Bearer ${TAAL_API_KEY}`
            }
        });
        
        console.log("ARC Blocks Tip Response:");
        console.log(JSON.stringify(blocksTipResponse.data, null, 2));
        
        // Add option to test transaction broadcast
        const { testBroadcast } = await inquirer.prompt([
            {
                type: 'confirm',
                name: 'testBroadcast',
                message: 'Would you like to test the transaction broadcast endpoint?',
                default: false
            }
        ]);
        
        if (testBroadcast) {
            try {
                // Create a small transaction to test broadcasting
                // This requires having funds in the wallet
                console.log("\nCreating a small test transaction...");
                
                // We'll just check if the endpoint responds correctly
                console.log("Testing ARC transaction broadcast endpoint...");
                console.log("Note: This is just an API test, not actually broadcasting a transaction");
                
                // Just test the endpoint format without sending a real tx
                const dummyTx = "0100000001c6e6b141480df3a3f19260e347b1d71f1bc3c05e3bd40bc36aa8bc3e293f9a0d000000006a473044022030c1af3d99f79699c9ef54d61356917de9a9275e52f7afdc90e32ab0336cc1e5022009c52b87ed97dd0f76628afa1b2639c4d9c3b1c1b8c118d5efc5bf086eed1dc6412103705546f39e8f0cc1e219c24a9d8e9b3b51aacb2da2b3ea63efbc7eaf4af1bf98ffffffff0110270000000000001976a9148d4abdb8b2a3da15e7c2de1be0ed9d3a14c40c8988ac00000000";
                
                const broadcastResponse = await axios.post('https://arc.taal.com/v1/tx/broadcast',
                    { rawTx: dummyTx },
                    {
                        headers: {
                            'Content-Type': 'application/json',
                            'Authorization': `Bearer ${TAAL_API_KEY}`
                        },
                        validateStatus: (status) => true, // Accept any status to check format
                    }
                );
                
                console.log("ARC Transaction Broadcast Response:");
                console.log("Status:", broadcastResponse.status);
                console.log("Data:", JSON.stringify(broadcastResponse.data, null, 2));
                
                if (broadcastResponse.status === 400) {
                    console.log("\nGot expected 400 error (invalid transaction) but the endpoint is working correctly!");
                }
            } catch (txError) {
                console.error("Error testing transaction broadcast:", txError);
            }
        }
        
        console.log("\nARC API test completed successfully!");
    } catch (error) {
        console.error("Error testing ARC API:", error);
        
        if (axios.isAxiosError(error)) {
            console.error("Response status:", error.response?.status);
            console.error("Response data:", error.response?.data);
            
            if (error.response?.status === 401) {
                console.error("\nAuthentication error. Please check your TAAL_API_KEY.");
                
                // Offer to update the API key after failure
                const { tryUpdate } = await inquirer.prompt([
                    {
                            type: 'confirm',
                        name: 'tryUpdate',
                        message: 'Would you like to update the API key now?',
                        default: true
                    }
                ]);
                
                if (tryUpdate) {
                    const { newApiKey } = await inquirer.prompt([
                        {
                        type: 'input',
                            name: 'newApiKey',
                            message: 'Enter your TAAL ARC API key:',
                            validate: (input) => input.trim() !== '' ? true : 'API key cannot be empty'
                        }
                    ]);
                    
                    // Update the API key
                    TAAL_API_KEY = newApiKey.trim();
                    console.log("API key updated. Please run the test again to verify.");
                }
            } else if (error.response?.status === 404) {
                console.error("\nEndpoint not found. The ARC API structure may have changed.");
            }
        }
    }
}