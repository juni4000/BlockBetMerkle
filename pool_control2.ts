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
    ContractTransaction, // Keep this
    UTXO,              // Keep this
    Signer,            // Keep this
    Sig,               // Keep this
    Tx,                // Keep this
    Ripemd160,         // Added for casting
    // MethodCallResult, // Removed - Not standard export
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
const user1_WIF = Buffer.from("TDExN1JFdFJZUlVkR0hzRFozekhmQkVVREtRRVhCS1hQVm1FZkZ0d2E0M0JoVTM5NmZ2cQ==", 'base64').toString('utf-8');
const API_KEY = '4T2vKkTNg7tfaOVsvmOeEh7E1rMUNk9dbYfjCejmLY6A6R2n' // Your Scrypt API Key

const TAAL_API_KEY = 'mainnet_bf0d115a342ef216d0445041cb405a37' // Replace with your TAAL API Key if needed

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

async function setup() {
    const privateKeyOwner = bsv.PrivateKey.fromWIF(owner_WIF);
    const privateKeyUser = bsv.PrivateKey.fromWIF(user1_WIF);
    const provider = new TaalProvider(TAAL_API_KEY);

    try {
        await Scrypt.init({
            apiKey: API_KEY,
            network: bsv.Networks.mainnet,
        });
        await BlockBetPoolMerkle.loadArtifact(artifact);
        ownerWallet = new TestWallet(privateKeyOwner, provider);
        userWallet = new TestWallet(privateKeyUser, provider);

        ownerPubKey = privateKeyOwner.publicKey;
        userPubKey = privateKeyUser.publicKey;
        ownerPubKeyHash = hash160(ownerPubKey.toByteString());
        console.log("Owner PubKeyHash:", toHex(ownerPubKeyHash));
        userPubKeyHash = hash160(userPubKey.toByteString());

        console.log("Wallets initialized.");
        console.log("Owner Addr:", await ownerWallet.getDefaultAddress());
        console.log("User Addr:", await userWallet.getDefaultAddress());

        await loadContractState();

    } catch (error) {
        console.error('Setup failed:', error);
    }
}

async function deployContract() {
    
    if (instance) {
        console.log(`Contract already loaded/deployed. UTXO: ${currentUtxo?.txId}:${currentUtxo?.outputIndex}`);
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
         }
         console.log('----------------------------\n');
    } catch (e) {
        console.error("Error retrieving contract state:", e)
        console.log("Instance might be in an invalid state or disconnected.");
    }
}

// --- Method Handlers ---

// Helper to update state after successful call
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

async function handleDeposit() {
    if (!instance || !depositorsTreeManager || !currentUtxo) {
        console.log('Contract not deployed or loaded yet.');
        return;
    }

    try {
        // Get user input for deposit amount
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

        // Create call options with proper signature handling
        const callOptions: MethodCallOptions<BlockBetPoolMerkle> = {
            fromUTXO: currentUtxo,
            changeAddress: await userWallet.getDefaultAddress(),
            pubKeyOrAddrToSign: userPubKey,
            exec: false
        };

        // Load contract artifact
        await BlockBetPoolMerkle.loadArtifact(artifact);

        // Get the latest instance
        const latestInstance = await Scrypt.contractApi.getLatestInstance(
            BlockBetPoolMerkle,
            { txId: currentUtxo.txId, outputIndex: currentUtxo.outputIndex }
        );
        
        // Connect with the user wallet for signing
        await latestInstance.connect(userWallet);
        
        // Bind the transaction builder
        latestInstance.bindTxBuilder('deposit', BlockBetPoolMerkle.buildTxForDeposit);

        try {
            const result = await latestInstance.methods.deposit(
                depositIndex,
                userPubKeyHash,
                amount,
                emptySlotMerklePath,
                callOptions
            );
            console.log(`Deposit Tx: ${result.tx.id}`);

            // Update state using helper
            updateStateAfterCall(result);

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
            throw error;
        }
    } catch (error) {
        console.error('Deposit failed:', error);
        if (error instanceof Error) { console.error("Details:", error.message, error.stack); }
    }
}

async function handleAddBet() {
    if (!instance || !usersTreeManager || !currentUtxo) {
        console.log('Contract not deployed or loaded yet.');
        return;
    }
    try {
        const { amountStr, indexStr, targetBlockOffsetStr, multiplierIndexStr } = await inquirer.prompt([
            { type: 'input', name: 'amountStr', message: 'Bet amount (satoshis):', validate: (input) => /^\d+$/.test(input) && BigInt(input) > 1n || 'Please enter an integer > 1.' },
            { type: 'input', name: 'indexStr', message: `User index (0-${MAX_ENTRIES - 1n}):`, validate: (input) => /^\d+$/.test(input) && BigInt(input) >= 0n && BigInt(input) < MAX_ENTRIES || `Index must be between 0 and ${MAX_ENTRIES - 1n}.` },
            { type: 'input', name: 'targetBlockOffsetStr', message: `Target block offset (1-9 blocks ahead):`, validate: (input) => /^\d+$/.test(input) && BigInt(input) > 0n && BigInt(input) < 10n || 'Offset must be between 1 and 9.' },
            { type: 'input', name: 'multiplierIndexStr', message: `Multiplier index (0-15):`, validate: (input) => /^\d+$/.test(input) && BigInt(input) >= 0n && BigInt(input) < 16n || `Index must be between 0 and 15.` }
        ]);
        const amount = BigInt(amountStr);
        const userIndex = BigInt(indexStr);
        const targetBlockOffset = BigInt(targetBlockOffsetStr);
        const targetBlock = instance.lastBlock + targetBlockOffset;
        const multiplierIndex = BigInt(multiplierIndexStr);

        const BET_EXPIRY = 10n; // Match contract constant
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

        const newUserBetData = createUserData(userPubKeyHash, amount, targetBlock, multiplierIndex);
        const newUserLeaf = hash256(newUserBetData);
        const expectedNewRoot = usersTreeManager.computeNewRoot(
            newUserLeaf as Sha256,
            emptySlotMerklePath as unknown as FixedArray<Sha256, 10>,
            userIndex
        );
        console.log(`Expected new users root: ${toHex(expectedNewRoot)}`);

        const headerBlockHeight = Number(instance.lastBlock);
        console.log(`Fetching block header for validation (height ${headerBlockHeight})...`);
        const blockInfo = await getBlockInfo(headerBlockHeight);
        const currentBlockHeader = blockInfo.header;

        console.log(`Attempting to add bet for index ${userIndex}...`);
        
        // Bind the transaction builder
        instance.bindTxBuilder('add_bet', BlockBetPoolMerkle.buildTxForAddBet);
        
        // Call the method with proper options
        const callOptions: MethodCallOptions<BlockBetPoolMerkle> = {
            fromUTXO: currentUtxo,
            changeAddress: await ownerWallet.getDefaultAddress(),
        };

        const result = await instance.methods.add_bet(
            userIndex,
            newUserBetData,
            emptySlotMerklePath,
            // currentBlockHeader,
            callOptions
        );

        console.log(`Add Bet Tx: ${result.tx.id}`);

        // Update state using helper
        updateStateAfterCall(result);

        // Update off-chain state
        usersTreeManager.updateLeaf(Number(userIndex), newUserLeaf as Sha256);
        activeBets.set(userIndex, newUserBetData);

        // Verification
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
        console.error('Add bet failed:', error);
        if (error instanceof Error) { console.error("Details:", error.message, error.stack); }
    }
}

async function handleComputeBet() {
    if (!instance || !usersTreeManager || !currentUtxo) { // Check currentUtxo
        console.log('Contract not deployed or loaded yet.');
        return;
    }

    try {
        const { indexStr } = await inquirer.prompt([
            { type: 'input', name: 'indexStr', message: `User index to compute bet for (0-${MAX_ENTRIES - 1n}):`, validate: (input) => /^\d+$/.test(input) && BigInt(input) >= 0n && BigInt(input) < MAX_ENTRIES || `Index must be between 0 and ${MAX_ENTRIES - 1n}.` }
        ]);
        const userIndex = BigInt(indexStr);

        const userData = activeBets.get(userIndex);
        if (!userData) {
            console.error(`Error: No active bet found locally for user index ${userIndex}.`);
            return;
        }
        const userDataLeafHash = hash256(userData);
        const currentLeaf = usersTreeManager.getLeaf(Number(userIndex));
        // Use === for ByteString comparison
        if (currentLeaf === BlockBetPoolMerkle.EMPTY_USER_LEAF || currentLeaf !== userDataLeafHash) {
            console.error(`Error: Off-chain tree index ${userIndex} empty or unexpected data! Expected ${toHex(userDataLeafHash)}, got ${toHex(currentLeaf)}`);
            return;
        }
        console.log("Verified user data exists in off-chain tree.");

        const userMerklePath = usersTreeManager.getMerkleProof(Number(userIndex)) as FixedArray<ByteString, 10>;
        const targetBlock = Utils.fromLEUnsigned(slice(userData, 28n, 32n));

        console.log(`Fetching block info for target block height ${targetBlock}...`);
        let blockInfo;
        try { blockInfo = await getBlockInfo(Number(targetBlock)); }
        catch (fetchError) {
            console.error(`Failed to fetch block info for target block ${targetBlock}. Cannot compute yet.`, fetchError);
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
        console.log(`Expected new users root (after compute): ${toHex(expectedNewRoot)}`);

        console.log(`Attempting to compute bet for index ${userIndex}...`);
        
        const callOptions: MethodCallOptions<BlockBetPoolMerkle> = {
            fromUTXO: currentUtxo,
            changeAddress: await ownerWallet.getDefaultAddress(),
        };
        await instance.connect(ownerWallet); 
        // Bind the transaction builder
        instance.bindTxBuilder('compute_bet', BlockBetPoolMerkle.buildTxForComputeBet);
        
        try {
            const result = await instance.methods.compute_bet(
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
            
            // Update state using helper
            updateStateAfterCall(result);
            
            // Update off-chain state
            usersTreeManager.updateLeaf(Number(userIndex), BlockBetPoolMerkle.EMPTY_USER_LEAF as Sha256);
            activeBets.delete(userIndex);

            // Verification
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
            console.error("Error in transaction building/broadcasting:", error);
            if (error instanceof Error) { console.error("Details:", error.message, error.stack); }
            throw error;
        }

    } catch (error) {
        console.error('Compute bet failed:', error);
        if (error instanceof Error) { console.error("Details:", error.message, error.stack); }
    }
}

async function handleWithdraw() {
    if (!instance || !depositorsTreeManager || !currentUtxo) { // Check currentUtxo
        console.log('Contract not deployed or loaded yet.');
        return;
    }

    try {
        const { indexStr } = await inquirer.prompt([
            { type: 'input', name: 'indexStr', message: `Deposit index to withdraw (0-${MAX_ENTRIES - 1n}):`, validate: (input) => /^\d+$/.test(input) && BigInt(input) >= 0n && BigInt(input) < MAX_ENTRIES || `Index must be between 0 and ${MAX_ENTRIES - 1n}.` }
        ]);
        const depositIndex = BigInt(indexStr);

        const depositorData = activeDeposits.get(depositIndex);
        if (!depositorData) {
            console.error(`Error: No active deposit found locally for index ${depositIndex}.`);
            return;
        }
        const depositorLeafHash = hash256(depositorData);
        const currentLeaf = depositorsTreeManager.getLeaf(Number(depositIndex));
        // Use === for ByteString comparison
        if (currentLeaf === BlockBetPoolMerkle.EMPTY_DEPOSIT_LEAF || currentLeaf !== depositorLeafHash) {
            console.error(`Error: Off-chain tree index ${depositIndex} empty or unexpected data! Expected ${toHex(depositorLeafHash)}, got ${toHex(currentLeaf)}`);
            return;
        }
        console.log("Verified deposit data exists in off-chain tree.");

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
        
        // Ensure instance has the currentUtxo context
        instance.from = currentUtxo;

        const callOptions: MethodCallOptions<BlockBetPoolMerkle> = {
            fromUTXO: currentUtxo,
            pubKeyOrAddrToSign: userPubKey,
            changeAddress: await userWallet.getDefaultAddress(),
        };
        
        try {
            // For withdraw, we'll use the standard method approach since it needs interactive signing
            console.log("Creating withdraw transaction using the contract method...");
            
            // Reconnect with the user wallet for signing
            await instance.connect(userWallet);
            const storedPKH = toHex(slice(depositorData, 0n, 20n));

            console.log(`Stored PubKeyHash for index ${depositIndex}: ${storedPKH}`);
            instance.bindTxBuilder('withdraw', BlockBetPoolMerkle.buildTxForWithdraw);
            const uw =hash160(userPubKey.toByteString());
            console.log(`User PubKeyHash: ${toHex(uw)}`);
            
            const result = await instance.methods.withdraw(
                depositIndex,
                depositorData,
                depositorMerklePath,
                userPubKeyByteString,
                // (sigResps) => findSig(sigResps, userPubKey),
                callOptions
            );
            
            console.log(`Withdraw Tx: ${result.tx.id}`);
            
            // Reconnect with the owner wallet
            await instance.connect(ownerWallet);
            
            // Update state using helper
            updateStateAfterCall(result);
            
            // Update off-chain state
            depositorsTreeManager.updateLeaf(Number(depositIndex), BlockBetPoolMerkle.EMPTY_DEPOSIT_LEAF as Sha256);
            activeDeposits.delete(depositIndex);

            // Verification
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
            console.error("Error in transaction building/broadcasting:", error);
            if (error instanceof Error && error.message && error.message.includes("failed to find signature")) {
                console.error("Potential cause: Signature mismatch or signer configuration issue.");
            }
            throw error;
        }

    } catch (error) {
        console.error('Withdraw failed:', error);
        if (error instanceof Error) { console.error("Details:", error.message, error.stack); }
    }
}

async function handleSetLastBlock() {
    if (!instance || !currentUtxo) {
        console.log('Contract not deployed or loaded yet.');
        return;
    }

    try {
        const currentLastBlock = instance.lastBlock;
        const latestHeight = await getLatestBlockHeight();
        const suggestedHeight = latestHeight > Number(currentLastBlock) ? latestHeight : Number(currentLastBlock) + 1;

        const { blockHeightStr } = await inquirer.prompt([
            {
                type: 'input', name: 'blockHeightStr', message: `Enter new block height (> ${currentLastBlock}):`,
                default: suggestedHeight.toString(),
                validate: (input) => {
                    if (!/^\d+$/.test(input)) return 'Must be a number.';
                    const height = BigInt(input);
                    if (height <= currentLastBlock) return `Height must be > ${currentLastBlock}.`;
                    return true;
                }
            }
        ]);
        const newBlockHeight = parseInt(blockHeightStr, 10);

        console.log(`Fetching block info for height ${newBlockHeight}...`);
        const blockInfo = await getBlockInfo(newBlockHeight);
        
        // Format block data for contract call
        const targetHeader = blockInfo.header;
        const coinbaseTxBytes = blockInfo.txbytes;
        const calculatedCoinbaseTxId = blockInfo.calculatedCoinbaseTxId;
        const merkleProof = blockInfo.nodes;

        console.log(`Attempting to set last block to ${newBlockHeight}...`);
        
        // Ensure we're connected with the owner wallet
        await instance.connect(ownerWallet);
        
        const callOptions: MethodCallOptions<BlockBetPoolMerkle> = {
            fromUTXO: currentUtxo,
            changeAddress: await ownerWallet.getDefaultAddress(),
            pubKeyOrAddrToSign: ownerPubKey
        };
        instance.bindTxBuilder('set_lastblock', BlockBetPoolMerkle.buildTxForSetLastBlock);

        const result = await instance.methods.set_lastblock(
            targetHeader,
            coinbaseTxBytes,
            Sha256(reverseByteString(toByteString(blockInfo.txId, false), 32n)),
            merkleProof,
            callOptions
        );
        
        console.log(`Set LastBlock Tx: ${result.tx.id}`);
        
        // Update state using helper
        updateStateAfterCall(result);
        
        // Verification
        if (instance.lastBlock !== BigInt(newBlockHeight)) {
            console.error(`CRITICAL: On-chain lastBlock (${instance.lastBlock}) != target height (${newBlockHeight}) after set_lastblock!`);
        } else { console.log("On-chain lastBlock updated successfully."); }
        
        console.log('Set last block successful!');
        await showState();
        await saveContractState();
    } catch (error) {
        console.error("Error in set_lastblock:", error);
        if (error instanceof Error) { console.error("Details:", error.message, error.stack); }
        throw error;
    }
}

async function getLatestBlockHeight(): Promise<number> {
    try {
        console.log("Fetching latest block height...");
        const response = await axios.get('https://api.whatsonchain.com/v1/bsv/main/chain/info');
        if (response.data && response.data.blocks) {
            console.log(`Latest block height: ${response.data.blocks}`);
            return response.data.blocks;
        } else {
            throw new Error("Invalid API response format for latest block height.");
        }
    } catch (error) {
        console.error("Error fetching latest block height:", error);
        // Fallback to a recent known height if API fails
        const fallbackHeight = 840000;
        console.warn(`Falling back to default height: ${fallbackHeight}`);
        return fallbackHeight;
    }
}

async function deployNewContract() {
    console.log('Deploying fresh contract with current block height...');
    try {
        usersTreeManager = new MerkleManager(MERKLE_TREE_DEPTH, BlockBetPoolMerkle.EMPTY_USER_LEAF as Sha256);
        depositorsTreeManager = new MerkleManager(MERKLE_TREE_DEPTH, BlockBetPoolMerkle.EMPTY_DEPOSIT_LEAF as Sha256);

        const initialUsersRoot = usersTreeManager.computeMerkleRoot();
        const initialDepositorsRoot = depositorsTreeManager.computeMerkleRoot();
        const initialBank = 10n;
        
        // Fetch latest block height for deployment
        console.log("Fetching latest block height for new contract...");
        let latestHeight = await getLatestBlockHeight();
        latestHeight = latestHeight - 1;
        console.log(`Using latest block height: ${latestHeight}`);
        
        const initialLastBlock = BigInt(latestHeight);

        console.log("Initial Owner PubKeyHash:", toHex(ownerPubKeyHash));
        console.log(`Setting initial lastBlock to: ${initialLastBlock}`);

        const contract = new BlockBetPoolMerkle(
            initialUsersRoot,
            initialDepositorsRoot,
            initialLastBlock,
            initialBank,
            0n, 0n, 0n,
            ownerPubKeyHash
        );

        await contract.connect(ownerWallet);
        
    
        // Deploy with a slightly higher amount to ensure adequate fees
        const deployAmount = Number(initialBank) + 100;
        console.log(`Deploying contract with amount: ${deployAmount} satoshis`);
        const deployTx = await contract.deploy(deployAmount);
        instance = contract;

        // Store the UTXO info from the deployment tx
        currentUtxo = {
             txId: deployTx.id,
             outputIndex: 0,
             script: instance.lockingScript.toHex(),
             satoshis: deployAmount
        };

        console.log(`New contract deployed successfully! TxID: ${deployTx.id}`);
        await showState();
        await saveContractState();
        
        return true;
    } catch (error) {
        console.error('Fresh deployment failed:', error);
        if (error instanceof Error && 'message' in error) console.error("Error Message:", error.message);
        if (error instanceof Error && 'stack' in error) console.error("Stack Trace:", error.stack);
        return false;
    }
}

async function mainMenu() {
    console.log('\nBlockBetPool Merkle Contract Controller');
    console.log('=======================================');

    while (true) {
        const status = instance ? `(Loaded/Deployed - UTXO: ${currentUtxo?.txId.substring(0,10)}...:${currentUtxo?.outputIndex})` : '(Not Loaded)';
        
        // Define the choices without complex objects
        const choices = [
            'Show Info / State',
            new inquirer.Separator(),
            'Deploy Regular Contract',
            'Deploy With Current Block',
            'Load Contract State',
            new inquirer.Separator(),
            'Deposit Funds (User)',
            'Add Bet (User)',
            'Compute Bet (Owner)',
            'Withdraw Funds (User)',
            'Set Last Block (Owner)',
            new inquirer.Separator(),
            'Test getBlockInfo',
            'Exit',
            new inquirer.Separator()
        ];
        
        const { action } = await inquirer.prompt({
            type: 'list',
            name: 'action',
            message: `Choose an action ${status}:`,
            choices: choices,
            filter: (val) => {
                const lowerVal = val.toLowerCase();
                if (lowerVal.startsWith('deploy regular')) return 'regular';
                if (lowerVal.startsWith('deploy with')) return 'current';
                return lowerVal.split(' ')[0]; // Default: first word
            }
        });

        try {
            switch (action) {
                case 'show':
                    console.log("\n--- Wallet/Network Info ---");
                    console.log(`Owner Addr:    ${await ownerWallet.getDefaultAddress()}`);
                    console.log(`Owner PubKeyHash: ${toHex(ownerPubKeyHash)}`);
                    console.log(`User Addr:     ${await userWallet.getDefaultAddress()}`);
                    console.log(`User PubKeyHash:  ${toHex(userPubKeyHash)}`);
                    console.log("--------------------------");
                    await showState();
                    break;
                case 'regular': 
                    console.log("Deploying regular contract...");
                    await deployContract(); 
                    break;
                case 'current':
                    console.log("Deploying contract with current block height...");
                    if (instance) {
                        const { confirmDeploy } = await inquirer.prompt({
                            type: 'confirm',
                            name: 'confirmDeploy',
                            message: 'A contract is already loaded. Deploy a new one with current block height?',
                            default: false
                        });
                        if (confirmDeploy) await deployNewContract();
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
                case 'test':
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
                        console.log("\n--- getBlockInfo Result ---");
                        console.log(`Req Height:  ${blockInfo.height}`);
                        console.log(`Block Hash:  ${blockInfo.hash}`);
                        console.log(`Merkle Root: ${toHex(blockInfo.header.merkleRoot)}`);
                        console.log(`CB TxID:     ${blockInfo.txId}`);
                        console.log(`Calc CB TxID:${toHex(blockInfo.calculatedCoinbaseTxId)}`);
                        console.log(`CB Bytes:    ${toHex(blockInfo.txbytes).substring(0, 60)}...`);
                        console.log(`Proof Nodes(1):`, blockInfo.nodes[0]);
                        console.log("--------------------------\n");
                    } catch (error) { console.error("Error during getBlockInfo test:", error); }
                    break;
                case 'exit': console.log('Exiting...'); return;
                default: console.log("Invalid action selected.");
            }
        } catch (error) {
            console.error("\n--- Unexpected error in main menu loop ---");
            console.error(error);
            if (error instanceof Error) console.error("Stack:", error.stack);
            console.error("-------------------------------------------\n");
        }
    }
}

// --- Main Execution ---
async function main() {
    console.log('Starting...');
    await setup(); // Initializes wallets, provider, Scrypt, and tries to load state
    await mainMenu();
}

main().catch((error) => {
    console.error('Unhandled error in main execution:', error);
    process.exit(1);
});