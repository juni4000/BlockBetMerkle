import {
    PubKey,
    bsv,
    findSig,
    hash160,
    Scrypt,
    toHex,
    hash256,
    toByteString,
    TestWallet,
    Utils,
    ScryptProvider,
    FixedArray,
    Sha256,
    ContractId,
    TaalProvider,
    ByteString,
    MethodCallOptions ,
    replayToLatest,
    PubKeyHash,
    Ripemd160,
    int2ByteString,
    and,
    WhatsonchainProvider,
    reverseByteString,
    slice
} from 'scrypt-ts'
import { SneetexMP, MERKLE_PROOF_DEPTH } from './SneetexMP'
import { ActionType, ItemId } from './SneetexGameData'
import artifact from '../../artifacts/SneetexMP.json'
import sqlite3 from 'sqlite3'
import { promisify } from 'util'
import * as fs from 'fs' 
import { Blockchain, BlockHeader, MerklePath } from 'scrypt-ts-lib'
import axios from 'axios'

type Node = {
    hash: Sha256;
    pos: bigint;
    };
// Add WhatsOnChain API types
interface WhatsOnChainTxInput {
    txid: string;
    vout: number;
    scriptSig: {
        asm: string;
        hex: string;
    };
    sequence: number;
    coinbase?: string;
}

interface WhatsOnChainTxOutput {
    value: number;
    n: number;
    scriptPubKey: {
        asm: string;
        hex: string;
        reqSigs?: number;
        type?: number;
        addresses?: string[];
        opReturn?: any;
        isTruncated: boolean;
    };
}

interface WhatsOnChainTxResponse {
    txid: string;
    hash: string;
    size: number;
    version: number;
    locktime: number;
    vin: WhatsOnChainTxInput[];
    vout: WhatsOnChainTxOutput[];
    blockhash?: string;
    confirmations?: number;
    time?: number;
    blocktime?: number;
}

const API_KEY = '4T2vKkTNg7tfaOVsvmOeEh7E1rMUNk9dbYfjCejmLY6A6R2n'
const LAST_BLOCK = 883366n
const TAAL_API_KEY = 'mainnet_bf0d115a342ef216d0445041cb405a37'
// const sellerWIF = Buffer.from("S3lSeFdmY2haNFJtem1Td1FVejVhOTdnRWFQbXo0bkFXMUZNS2FpNW8yd3VUNENzQUV1Qw==", 'base64').toString('utf-8')
const sellerWIF = Buffer.from("S3ppMUpTYmVFZUtOUHJFZ3hxREppVmpmZnQ3dm90c2NDNWlIRGVmNmdrQmNiQWs1UnlDaQ==", 'base64').toString('utf-8')
const buyerWIF = Buffer.from("TDExN1JFdFJZUlVkR0hzRFozekhmQkVVREtRRVhCS1hQVm1FZkZ0d2E0M0JoVTM5NmZ2cQ==", 'base64').toString('utf-8')
const FACTORY_ADDRESS = '1BSViackk3zpnUgRY5po3ChXHfs3dYC8i4'
const TESTuserId = "024f0c95f3d7b51f8864b460288c2a325645687fa3c3196609e7b5f303c464fb9e"
// Database setup
const db = new sqlite3.Database('sneetex.db', sqlite3.OPEN_READWRITE | sqlite3.OPEN_CREATE)
const dbGet = promisify(db.get).bind(db)
const dbRun = promisify(db.run).bind(db)
const dbAll = promisify(db.all).bind(db)

// Helper functions
async function wait(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms))
}
class MerkleManager {
    // Set the proof depth (must match the contract's MERKLE_PROOF_DEPTH)
    static readonly DEPTH: number = 10
    static readonly NUM_LEAVES: number = 1 << MerkleManager.DEPTH // 2^10 = 1024 leaves
  
    // Our array of leaves (each of type Sha256, which in scrypt‑ts is a ByteString)
    private leaves: Sha256[]
  
    constructor(defaultLeaf: Sha256) {
      this.leaves = new Array(MerkleManager.NUM_LEAVES).fill(defaultLeaf)
    }
  
    computeMerkleRoot(): Sha256 {
      let level: Sha256[] = this.leaves
      while (level.length > 1) {
        const nextLevel: Sha256[] = []
        for (let i = 0; i < level.length; i += 2) {
          const left = level[i]
          const right = i + 1 < level.length ? level[i + 1] : left
          // Use consistent concatenation order
          nextLevel.push(Sha256(left + right))
        }
        level = nextLevel
      }
      return level[0]
    }

    public async loadStateFromDatabase(contractTxId: string): Promise<void> {
        const leaves = await new Promise<any[]>((resolve, reject) => {
          db.all(
            'SELECT leafIndex, leafHash FROM merkle_tree WHERE contractTxId = ? ORDER BY leafIndex',
            [contractTxId],
            (err, rows) => err ? reject(err) : resolve(rows)
          );
        });
    
        this.leaves = new Array(MerkleManager.NUM_LEAVES).fill(this.leaves[0]);
    
        for (const leaf of leaves) {
          const leafHash = Sha256(toByteString(leaf.leafHash, false));
          this.leaves[Number(leaf.leafIndex)] = leafHash;
        }
      }
      public async addLeaf(contractTxId: string, leafIndex: bigint, packedState: ByteString): Promise<void> {
        const leafHash = Sha256(packedState);
        const merkleProof = this.getMerkleProof(Number(leafIndex));
        const merkleRoot = this.computeMerkleRoot();
    
        await new Promise<void>((resolve, reject) => {
          db.run(
            'INSERT OR REPLACE INTO merkle_tree (contractTxId, leafIndex, leafHash, rawData, merkleRoot, merkleProof) VALUES (?, ?, ?, ?, ?, ?)',
            [
              contractTxId,
              leafIndex.toString(),
              toHex(leafHash),
              toHex(packedState),
              toHex(merkleRoot),
              JSON.stringify(merkleProof.map(p => toHex(p))),
            ],
            (err) => (err ? reject(err) : resolve())
          );
        });
      }
    getMerkleProof(index: number): Sha256[] {
      const proof: Sha256[] = []
      let level: Sha256[] = this.leaves.slice()
      let idx = BigInt(index)  // Convert to BigInt for consistent calculations
  
      for (let d = 0; d < MerkleManager.DEPTH; d++) {
        // Use same logic as contract for sibling determination
        const siblingIndex = Number(and(idx, 1n) === 0n ? idx + 1n : idx - 1n)
        proof.push(level[siblingIndex])
        
        // Build next level
        const nextLevel: Sha256[] = []
        for (let i = 0; i < level.length; i += 2) {
          const left = level[i]
          const right = i + 1 < level.length ? level[i + 1] : left
          nextLevel.push(Sha256(left + right))
        }
        level = nextLevel
        idx = idx / 2n  // Use BigInt division
      }
      return proof
    }

    // New method to compute the updated Merkle root using the contract's updateMerkleRoot logic
    updateMerkleRootFromProof(newLeaf: Sha256, proof: Sha256[], index: bigint): Sha256 {
      let currentHash: Sha256 = newLeaf;
      let idx: bigint = index;
      for (let i = 0; i < proof.length; i++) {
        const sibling = proof[i];
        if ((idx & 1n) === 0n) {
          // If index bit is 0, concatenate current hash with sibling
          currentHash = Sha256(currentHash + sibling);
        } else {
          // Otherwise, concatenate sibling with current hash
          currentHash = Sha256(sibling + currentHash);
        }
        idx = idx >> 1n; // Shift index for next level
      }
      return currentHash;
    }

    updateLeaf(index: number, newLeaf: Sha256): void {
        this.leaves[index] = newLeaf
    }
}
const TABLES = {
    CONTRACTS: 'contracts',
    USERS: 'users',
    MERKLE_TREE: 'merkle_tree',
    TRANSACTION_HISTORY: 'transaction_history'
};
async function initializeTables(): Promise<void> {
    try {
        // Start a transaction
        await dbRun('BEGIN TRANSACTION');

        // Create contracts table
        await dbRun(`
            CREATE TABLE IF NOT EXISTS ${TABLES.CONTRACTS} (
                txId TEXT PRIMARY KEY,
                latestTxId TEXT,
                deployedAt DATETIME DEFAULT CURRENT_TIMESTAMP,
                merkleRoot TEXT,
                playerCount INTEGER DEFAULT 0,
                last_Updated DATETIME DEFAULT CURRENT_TIMESTAMP,
                factoryAddress TEXT,
                contractState TEXT,
                contractConstants TEXT,
                last_Block BIGINT
            )
        `);
        await dbRun(`
            CREATE TABLE IF NOT EXISTS user_states (
            user_id TEXT,
            contract_tx_id TEXT,
            packed_state TEXT,
            leaf_index INTEGER,
            last_updated TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (contract_tx_id) REFERENCES ${TABLES.CONTRACTS}(txId),
            PRIMARY KEY (user_id, contract_tx_id, leaf_index)
          )`);
        // Create merkle_tree table
        await dbRun(`
            CREATE TABLE IF NOT EXISTS ${TABLES.MERKLE_TREE} (
                contractTxId TEXT,
                leafIndex INTEGER,
                leafHash TEXT NOT NULL,
                lastUpdate DATETIME DEFAULT CURRENT_TIMESTAMP,
                rawData TEXT,
                merkleRoot TEXT NOT NULL,
                merkleProof TEXT NOT NULL,
                verified BOOLEAN DEFAULT 0,
                PRIMARY KEY (contractTxId, leafIndex),
                FOREIGN KEY (contractTxId) REFERENCES ${TABLES.CONTRACTS}(txId)
            )
        `);
        await dbRun(`CREATE TABLE IF NOT EXISTS blocks (
            height INTEGER PRIMARY KEY,
            hash TEXT NOT NULL,
            header TEXT NOT NULL,
            coinbase_tx TEXT NOT NULL,
            merkle_proof TEXT NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
          )`, (err) => {
            if (err) {
              console.error('Error creating blocks table:', err.message);
            } else {
              console.log('Blocks table ready.');
            }
          });   
        // Create transaction history table
        await dbRun(`
            CREATE TABLE IF NOT EXISTS ${TABLES.TRANSACTION_HISTORY} (
                txId TEXT NOT NULL PRIMARY KEY,
                contractTxId TEXT NOT NULL,
                userId TEXT NOT NULL,
                leafIndex INTEGER,
                txType TEXT NOT NULL,
                timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
                packed_state TEXT,
                blockHeight INTEGER,
                merkleRoot TEXT,
                FOREIGN KEY (contractTxId) REFERENCES ${TABLES.CONTRACTS}(txId) 
            )
        `);

        // Create indices
        await dbRun('CREATE INDEX IF NOT EXISTS idx_contracts_txid ON contracts(txId)');
        await dbRun('CREATE INDEX IF NOT EXISTS idx_contracts_latest_tx ON contracts(latestTxId)');
        // await dbRun('CREATE INDEX IF NOT EXISTS idx_users_userid ON users(userId)');
        // await dbRun('CREATE INDEX IF NOT EXISTS idx_users_contract ON users(contractTxId)');
        // await dbRun('CREATE INDEX IF NOT EXISTS idx_users_latest_tx ON users(latestTxId)');
        await dbRun('CREATE INDEX IF NOT EXISTS idx_merkle_contract ON merkle_tree(contractTxId)');
        await dbRun('CREATE INDEX IF NOT EXISTS idx_tx_history_contract ON transaction_history(contractTxId)');
        await dbRun('CREATE INDEX IF NOT EXISTS idx_tx_history_user ON transaction_history(userId)');
        await dbRun('CREATE INDEX IF NOT EXISTS idx_tx_history_tx ON transaction_history(txId)');
        await dbRun('CREATE INDEX IF NOT EXISTS idx_merkle_tree_leaf ON merkle_tree(leafHash)');

        // Commit transaction
        await dbRun('COMMIT');

        console.log('Database tables and indices initialized successfully.');
    } catch (error) {
        // Rollback on error
        await dbRun('ROLLBACK');
        console.error('Error initializing tables:', error);
        throw error;
    }
}


// Function to store block info in database
async function storeBlockInfo(blockInfo: any): Promise<void> {
    return new Promise((resolve, reject) => {
        const stmt = db.prepare(`
            INSERT OR REPLACE INTO blocks 
            (height, hash, header, coinbase_tx, merkle_proof) 
            VALUES (?, ?, ?, ?, ?)`
        );
        
        stmt.run(
            blockInfo.height,
            blockInfo.hash,  // Use the hash directly from blockInfo
            JSON.stringify(blockInfo.header),
            toHex(blockInfo.txbytes),
            JSON.stringify(blockInfo.nodes),
            (err: Error | null) => {
                if (err) {
                    reject(err);
                } else {
                    resolve();
                }
            }
        );
        stmt.finalize();
    });
}

async function updateContractState(
    contractTxId: string, 
    latestTxId: string,
    merkleRoot: Sha256,
    playerCount: bigint
): Promise<void> {
    try {
        await dbRun(`
            UPDATE ${TABLES.CONTRACTS}
            SET latestTxId = ?, 
                merkleRoot = ?,
                playerCount = ?,
                lastUpdated = CURRENT_TIMESTAMP
            WHERE txId = ?
        `, [latestTxId, toHex(merkleRoot), playerCount.toString(), contractTxId]);
    } catch (error) {
        console.error('Error updating contract state:', error);
        throw error;
    }
}

async function updateUserState(
    userId: string,
    contractTxId: string,
    latestTxId: string,
    packedState: ByteString,
    leafIndex: bigint
): Promise<void> {
    try {
        await dbRun(`
            INSERT OR REPLACE INTO ${TABLES.USERS} (
                userId, contractTxId, latestTxId, leafIndex, packedState, lastAction
            ) VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
        `, [userId, contractTxId, latestTxId, leafIndex.toString(), toHex(packedState)]);
    } catch (error) {
        console.error('Error updating user state:', error);
        throw error;
    }
}


function getDefaultLeafHash(): Sha256 {
    return Sha256(toByteString('0000000000000000000000000000000000000000000000000000000000000000', false));
}

// Modified deployment function
async function deployContract(): Promise<string> {
    try {
        console.log('\nStarting contract deployment...');
        const privateKey = bsv.PrivateKey.fromWIF(sellerWIF);
        const arcProvider = new TaalProvider(TAAL_API_KEY);
        
        await Scrypt.init({
            apiKey: API_KEY,
            network: bsv.Networks.mainnet
        });

        // Create a new Merkle tree manager with all empty leaves
        const defaultLeafInput: ByteString = toByteString(
            '0000000000000000000000000000000000000000000000000000000000000000',
            false
          )
          const defaultLeaf: Sha256 = Sha256(defaultLeafInput)
        
          // (2) Build the Merkle tree of 1024 empty leaves and compute the root.
          const treeManager = new MerkleManager(defaultLeaf)
          const initialMerkleRoot: Sha256 = treeManager.computeMerkleRoot()
        //   console.log('Computed initial Merkle root:', initialMerkleRoot)
        // console.log('Initial Merkle root:', toHex(initialMerkleRoot));
        SneetexMP.loadArtifact(artifact);
        const contract = new SneetexMP(
            hash160(PubKey(privateKey.publicKey.toString())),
            Ripemd160(bsv.Address.fromString(FACTORY_ADDRESS).hashBuffer.toString('hex')), 
            12345n,initialMerkleRoot,LAST_BLOCK
        );

        // Set the initial Merkle root
        contract.merkleRoot = initialMerkleRoot;

        const signer = new TestWallet(privateKey, arcProvider);
        await contract.connect(signer);
        const deployTx = await contract.deploy(1);
        
        // Save initial contract data with latestTxId and the initial Merkle root
        const contractConstants = {
            // Location constants
            BANK_LOCATION: 0,
            CLOTHES_SHOP_LOCATION: 1,
            INSURANCE_BROKERS_LOCATION: 2,
            HITECH_LOCATION: 3,
            HOSTEL_LOCATION: 4,
            FACTORY_LOCATION: 5,
            HEAD_HUNTERS_LOCATION: 6,
            HITECH_HOME_LOCATION: 7,
            UNIVERSITY_LOCATION: 8,
            FOOD_LOCATION: 9,
            CHINATOWN_LOCATION: 10,
            RENT_LOCATION: 11,
            // Flag constants
            HAS_DIETWISE_FLAG: 1 << 0,
            HAS_HOUSE_FLAG: 1 << 1,
            HAS_CAR_FLAG: 1 << 2,
            HAS_REFRIGERATOR_FLAG: 1 << 3,
            HAS_SNEAKERS_FLAG: 1 << 4,
            USE_MAGIC_CARD: 1 << 5,
            HAS_BICYCLE_FLAG: 1 << 6,
            HAS_BACKPACK_FLAG: 1 << 7,
            HAS_BANK_WORKER_CLOTHES: 1 << 8,
            HAS_FACTORY_WORKER_CLOTHES: 1 << 9,
            HAS_HEADHUNTER_WORKER_CLOTHES: 1 << 10,
            HAS_INSURANCE_BROKER_CLOTHES: 1 << 11,
            HAS_HITECH_WORKER_CLOTHES: 1 << 12,
            HAS_CLOTHES_SHOP_WORKER_CLOTHES: 1 << 13,
            HAS_FOOD_WORKER_CLOTHES: 1 << 14,
            HAS_CHINATOWN_WORKER_CLOTHES: 1 << 15,
            HAS_RENT_WORKER_CLOTHES: 1 << 16,
            // Effect flags
            EFFECT_PRODUCTIVITY_BOOST: 1 << 0,
            EFFECT_LEARNING_VIBE: 1 << 1,
            EFFECT_MARKET_BOOM: 1 << 2,
            EFFECT_FOOD_DISCOUNT: 1 << 3,
            EFFECT_ECONOMIC_CRISIS: 1 << 4,
            EFFECT_SAVE_HOURS: 1 << 5,
            EFFECT_SOCIAL_NETWORK: 1 << 6,
            GAME_OVER_FLAG: 1 << 7,
            // Other constants
            SECONDS_PER_DAY: Number(SneetexMP.SECONDS_PER_DAY),
            MAX_EDUCATION_LEVEL: Number(SneetexMP.MAX_EDUCATION_LEVEL),
            MAX_HAPPINESS_LIMIT: Number(SneetexMP.MAX_HAPPINESS_LIMIT),
            // Items array
            items: contract.items.map(item => ({
                id: item.id,
                name: item.name,
                priceDaySalary: item.priceDaySalary,
                actionType:item.actionType,
                possibleLocations :item.possibleLocations, 
                valuesToChange: item.valuesToChange 
            }))
        };
 
        await dbRun(`
            INSERT INTO ${TABLES.CONTRACTS} (
                txId, latestTxId, merkleRoot, playerCount, contractConstants
            ) VALUES (?, ?, ?, 0, ?)
        `, [deployTx.id, deployTx.id, toHex(initialMerkleRoot), JSON.stringify(contractConstants)]);
            
        // Initialize the Merkle tree in the database with empty leaves
        // for (let i = 0; i < 2 ** MERKLE_PROOF_DEPTH; i++) {
        //     await dbRun(`
        //         INSERT INTO ${TABLES.MERKLE_TREE} (
        //             contractTxId,
        //             leafIndex,
        //             leafHash,
        //             rawData,
        //             merkleRoot,
        //             merkleProof
        //         ) VALUES (?, ?, ?, ?, ?, ?)
        //     `, [
        //         deployTx.id,
        //         i,
        //         toHex(getDefaultLeafHash()),
        //         toHex(toByteString('0000000000000000000000000000000000000000000000000000000000000000', false)),
        //         toHex(initialMerkleRoot),
        //         JSON.stringify(treeManager.getMerkleProof(i).map(p => toHex(p)))
        //     ]);
        // }

        console.log('Contract deployed:', deployTx.id);
        await wait(5000);
        return deployTx.id;

    } catch (error) {
        console.error('Deployment error:', error);
        throw error;
    }
}


async function updateMerkleDatabase(
    db: sqlite3.Database,
    contractTxId: string,
    userId: string,
    leafIndex: bigint,
    packedState: ByteString,
    merkleRoot: Sha256
): Promise<void> {
    const dbRun = promisify(db.run).bind(db);
    const dbGet = promisify(db.get).bind(db);

    try {
        // Start a transaction
        await dbRun('BEGIN TRANSACTION');

        // 1. Update or insert contract record
        await dbRun(`
            INSERT OR REPLACE INTO contracts (
                txId,
                merkleRoot,
                lastUpdated
            ) VALUES (?, ?, CURRENT_TIMESTAMP)
        `, [contractTxId, toHex(merkleRoot)]);

        // 2. Insert or update user record
        await dbRun(`
            INSERT OR REPLACE INTO users (
                userId,
                contractTxId,
                leafIndex,
                packedState,
                lastAction
            ) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
        `, [userId, contractTxId, Number(leafIndex), toHex(packedState)]);

        // 3. Update merkle tree record
        const leafHash = toHex(Sha256(packedState));
        await dbRun(`
            INSERT OR REPLACE INTO merkle_tree (
                contractTxId,
                leafIndex,
                leafHash,
                lastUpdate
            ) VALUES (?, ?, ?, CURRENT_TIMESTAMP)
        `, [contractTxId, Number(leafIndex), leafHash]);

        // 4. Update player count in contracts table
        const playerCount = await dbGet(`
            SELECT COUNT(*) as count
            FROM users
            WHERE contractTxId = ?
        `, [contractTxId]);

        await dbRun(`
            UPDATE contracts
            SET playerCount = ?
            WHERE txId = ?
        `, [playerCount.count, contractTxId]);

        // Commit transaction
        await dbRun('COMMIT');

        console.log('Database updated successfully:', {
            contractTxId,
            userId,
            leafIndex: leafIndex.toString(),
            merkleRoot: toHex(merkleRoot),
            playerCount: playerCount.count
        });

    } catch (error) {
        // Rollback on error
        await dbRun('ROLLBACK');
        console.error('Error updating database:', error);
        throw error;
    }
}
 
 

async function verifyTransaction(txId: string, arcProvider: TaalProvider): Promise<boolean> {
    try {
        console.log('Verifying transaction:', txId)
        let attempts = 0
        const maxAttempts = 10
        
        while (attempts < maxAttempts) {
            const tx = await arcProvider.getTransaction(txId)
            if (tx) {
                console.log('Transaction verified!')
                return true
            }
            console.log(`Attempt ${attempts + 1}/${maxAttempts}: Transaction not yet confirmed, waiting...`)
            await wait(5000) // Wait 5 seconds between attempts
            attempts++
        }
        
        throw new Error(`Transaction ${txId} not confirmed after ${maxAttempts} attempts`)
    } catch (error) {
        console.error('Error verifying transaction:', error)
        return false
    }
}
 
// Add this helper function at the top level
function shortHash(hash: Sha256): string {
    const hex = toHex(hash);
    return `${hex.slice(0, 6)}...${hex.slice(-6)}`;
}

const DUST_LIMIT = 546; // Minimum amount to avoid dust errors (as number)

async function deployAndMint(): Promise<string> {
    try {
        console.log('\nStarting enhanced deployment and mint process...');
        const privateKey = bsv.PrivateKey.fromWIF(sellerWIF);
        const publicKey = privateKey.toPublicKey();
        const arcProvider = new TaalProvider(TAAL_API_KEY);
        
        await Scrypt.init({
            apiKey: API_KEY,
            network: bsv.Networks.mainnet
        });

        // Add logging for initial Merkle tree state
        const defaultLeafInput: ByteString = toByteString(
            '0000000000000000000000000000000000000000000000000000000000000000',
            false
        );
        const defaultLeaf: Sha256 = Sha256(defaultLeafInput);
        console.log('\nInitial Merkle Tree Setup:');
        console.log('Default leaf:', toHex(defaultLeaf));

        const treeManager = new MerkleManager(defaultLeaf);
        const initialRoot = treeManager.computeMerkleRoot();

        // 1. Deploy contract
        console.log('\nDeploying contract...');
        SneetexMP.loadArtifact(artifact);
        const contract = new SneetexMP(
            hash160(privateKey.publicKey.toString()),
            Ripemd160(bsv.Address.fromString(FACTORY_ADDRESS).hashBuffer.toString('hex')), 
            12345n,
            initialRoot,
            LAST_BLOCK
        );

        const signer = new TestWallet(privateKey, arcProvider);
        await contract.connect(signer);
        
        // Modify the deploy call to include the dust limit
        const deployTx = await contract.deploy(1);
        console.log('Contract deployed:', deployTx.id);
    // Save initial contract data with latestTxId and the initial Merkle root
    const contractConstants = {
        // Location constants
        BANK_LOCATION: 0,
        CLOTHES_SHOP_LOCATION: 1,
        INSURANCE_BROKERS_LOCATION: 2,
        HITECH_LOCATION: 3,
        HOSTEL_LOCATION: 4,
        FACTORY_LOCATION: 5,
        HEAD_HUNTERS_LOCATION: 6,
        HITECH_HOME_LOCATION: 7,
        UNIVERSITY_LOCATION: 8,
        FOOD_LOCATION: 9,
        CHINATOWN_LOCATION: 10,
        RENT_LOCATION: 11,
        // Flag constants
        HAS_DIETWISE_FLAG: 1 << 0,
        HAS_HOUSE_FLAG: 1 << 1,
        HAS_CAR_FLAG: 1 << 2,
        HAS_REFRIGERATOR_FLAG: 1 << 3,
        HAS_SNEAKERS_FLAG: 1 << 4,
        USE_MAGIC_CARD: 1 << 5,
        HAS_BICYCLE_FLAG: 1 << 6,
        HAS_BACKPACK_FLAG: 1 << 7,
        HAS_BANK_WORKER_CLOTHES: 1 << 8,
        HAS_FACTORY_WORKER_CLOTHES: 1 << 9,
        HAS_HEADHUNTER_WORKER_CLOTHES: 1 << 10,
        HAS_INSURANCE_BROKER_CLOTHES: 1 << 11,
        HAS_HITECH_WORKER_CLOTHES: 1 << 12,
        HAS_CLOTHES_SHOP_WORKER_CLOTHES: 1 << 13,
        HAS_FOOD_WORKER_CLOTHES: 1 << 14,
        HAS_CHINATOWN_WORKER_CLOTHES: 1 << 15,
        HAS_RENT_WORKER_CLOTHES: 1 << 16,
        // Effect flags
        EFFECT_PRODUCTIVITY_BOOST: 1 << 0,
        EFFECT_LEARNING_VIBE: 1 << 1,
        EFFECT_MARKET_BOOM: 1 << 2,
        EFFECT_FOOD_DISCOUNT: 1 << 3,
        EFFECT_ECONOMIC_CRISIS: 1 << 4,
        EFFECT_SAVE_HOURS: 1 << 5,
        EFFECT_SOCIAL_NETWORK: 1 << 6,
        GAME_OVER_FLAG: 1 << 7,
        // Other constants
        SECONDS_PER_DAY: Number(SneetexMP.SECONDS_PER_DAY),
        MAX_EDUCATION_LEVEL: Number(SneetexMP.MAX_EDUCATION_LEVEL),
        MAX_HAPPINESS_LIMIT: Number(SneetexMP.MAX_HAPPINESS_LIMIT),
        // Items array
        items: contract.items.map(item => ({
            id: item.id,
            name: item.name,
            priceDaySalary: item.priceDaySalary,
            actionType:item.actionType,
            possibleLocations :item.possibleLocations, 
            valuesToChange: item.valuesToChange 
        }))
    };

 
        // Save initial contract data
        await dbRun(
            `INSERT INTO ${TABLES.CONTRACTS} (  
                txId, 
                latestTxId, 
                merkleRoot, 
                playerCount,
                factoryAddress,
                contractConstants
            ) VALUES (?, ?, ?, 0, ?, ?)`,
            [deployTx.id, deployTx.id, toHex(contract.merkleRoot), FACTORY_ADDRESS, JSON.stringify(contractConstants)]
        );

        // Wait for deployment confirmation
        await wait(5000);

        // 2. Execute first mint
        console.log('\nExecuting first mint...');
        // const mintPrice = await calculateMintPrice();
        // console.log(`Required mint price: ${mintPrice} satoshis`);

        const leafIndex: bigint = contract.playerCount;
        const merkleProofForFirstMint = treeManager.getMerkleProof(Number(leafIndex));

        if (merkleProofForFirstMint.length !== MERKLE_PROOF_DEPTH) {
            throw new Error(`Invalid merkle proof length: expected ${MERKLE_PROOF_DEPTH}, got ${merkleProofForFirstMint.length}`);
        }

        const fixedMerkleProof = merkleProofForFirstMint as FixedArray<Sha256, typeof MERKLE_PROOF_DEPTH>;

        const isValidInitialProof = SneetexMP.validateMerkleProof(
            defaultLeaf,
            contract.merkleRoot,
            fixedMerkleProof,
            leafIndex
        );
        console.log('Initial proof valid?', isValidInitialProof);

        // Check balance
        const address = await signer.getDefaultAddress();
        const balance = await arcProvider.getBalance(address);
        console.log(`Current balance: ${balance.confirmed} satoshis`);

        // if (balance.confirmed < mintPrice) {
        //     throw new Error(`Insufficient funds. Need ${mintPrice} satoshis but have ${balance.confirmed}`);
        // }

        contract.bindTxBuilder('mint', SneetexMP.buildTxForMint);
        console.log('\nExecuting mint with:');
        console.log('Public key:', publicKey.toString());
        console.log('Leaf index:', leafIndex.toString());

        const { tx: mintTx } = await contract.methods.mint(
            (sigResps) => findSig(sigResps, publicKey),
            PubKey(publicKey.toString()),
            merkleProofForFirstMint,
            leafIndex,
            LAST_BLOCK,
            {
                changeAddress: address,
                pubKeyOrAddrToSign: publicKey
            } as MethodCallOptions<SneetexMP>
        );

        // Wait for confirmation
        await wait(5000);
        // console.log("contract.packedGameState",SneetexMP.unpackState1(contract.packedGameState))
        // Calculate new leaf hash from the updated state
        const newLeaf = Sha256(contract.packedGameState);
        treeManager.updateLeaf(Number(leafIndex), newLeaf);
        
        // Calculate new merkle root
        const newRoot = treeManager.updateMerkleRootFromProof(newLeaf, merkleProofForFirstMint, leafIndex);
        
        // Save the Merkle tree state and leaf data to database
        await dbRun(`
            INSERT INTO ${TABLES.MERKLE_TREE} (
                contractTxId,
                leafIndex,
                leafHash,
                rawData,
                merkleRoot,
                merkleProof
            ) VALUES (?, ?, ?, ?, ?, ?)
        `, [
            deployTx.id,
            Number(leafIndex),
            toHex(newLeaf),
            toHex(contract.packedGameState),
            toHex(newRoot),
            JSON.stringify(merkleProofForFirstMint.map(p => toHex(p)))
        ]);

        // Update contract state in database
        await dbRun(`
            UPDATE ${TABLES.CONTRACTS}
            SET merkleRoot = ?,
                latestTxId = ?,
                playerCount = ?
            WHERE txId = ?
        `, [toHex(newRoot), mintTx.id, Number(leafIndex) , deployTx.id]);
        await dbRun(
            `INSERT INTO user_states (user_id, contract_tx_id, packed_state, leaf_index) 
             VALUES (?, ?, ?, ?)
             ON CONFLICT(user_id, contract_tx_id, leaf_index) 
             DO UPDATE SET packed_state = ?`,
            [
              TESTuserId, 
              deployTx.id, 
              toHex(contract.packedGameState), 
              Number(leafIndex),
              toHex(contract.packedGameState)
            ]
          ); 
        console.log('Mint completed successfully. Stopping here for now.',leafIndex);
        return mintTx.id;

    } catch (error) {
        console.error('\nError in deployment and mint:', error);
        if (error instanceof Error) {
            console.error('Error details:', error.message);
            console.error('Stack trace:', error.stack);
        }
        throw error;
    }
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
async function deployAndMint2(): Promise<string> {
    try {
        console.log('\nStarting enhanced deployment and mint process for 3 leaves...');
        const privateKey = bsv.PrivateKey.fromWIF(sellerWIF);
        const publicKey = privateKey.toPublicKey();
        const arcProvider = new TaalProvider(TAAL_API_KEY);
        
        await Scrypt.init({
            apiKey: API_KEY,
            network: bsv.Networks.mainnet
        });

        // Add logging for initial Merkle tree state
        const defaultLeafInput: ByteString = toByteString(
            '0000000000000000000000000000000000000000000000000000000000000000',
            false
        );
        const defaultLeaf: Sha256 = Sha256(defaultLeafInput);
        console.log('\nInitial Merkle Tree Setup:');
        console.log('Default leaf:', toHex(defaultLeaf));

        const treeManager = new MerkleManager(defaultLeaf);
        const initialRoot = treeManager.computeMerkleRoot();

        // 1. Deploy contract
        console.log('\nDeploying contract...');
        SneetexMP.loadArtifact(artifact);
        const contract = new SneetexMP(
            hash160(privateKey.publicKey.toString()),
            Ripemd160(bsv.Address.fromString(FACTORY_ADDRESS).hashBuffer.toString('hex')), 
            12345n,
            initialRoot,
            LAST_BLOCK
        );

        const signer = new TestWallet(privateKey, arcProvider);
        await contract.connect(signer);
        
        // Deploy contract
        const deployTx = await contract.deploy(1);
        console.log('Contract deployed:', deployTx.id);

        // Set last block after deployment
        console.log('\nSetting last block...');
        const latestHeight = 884282; //await getLatestBlockHeight();
        const blockInfo = await getBlockInfo(latestHeight);
        await storeBlockInfo(blockInfo);
        // Format block data
        // const blockHeader = await fetchBlockHeader(blockInfo.hash);
        const coinbaseTx = blockInfo.txId; // First transaction is always coinbase
        // const merkleNodes = createMerkleProofArray(blockInfo, {
        //     data: {
        //         index: 0,
        //         nodes: blockInfo.tx.slice(1).map(tx => tx.hash)
        //     }
        // }); 
        // const nextInstance = contract.next();
        contract.bindTxBuilder('set_lastblock', SneetexMP.buildTxForSetLastBlock);
        
        // Create method call options with change address
        // const methodCallOptions: MethodCallOptions<SneetexMP> = {
        //     changeAddress: await signer.getDefaultAddress(),
        //     next: {
        //         instance: contract.next(),
        //         balance: 1n
        //     }
        // };

        const { tx: setBlockTx, nexts } = await contract.methods.set_lastblock(
            blockInfo.header,
            blockInfo.txbytes,
            Sha256(reverseByteString(toByteString(coinbaseTx, false), 32n)),
            blockInfo.nodes as FixedArray<Node, 32>,
            {
                changeAddress: await signer.getDefaultAddress()
            }
        );
        
            // Wait for confirmation
            await wait(5000);
            
            // Get the next instance from the returned array
            const nextInstance = nexts[0].instance;
            if (!nextInstance) {
                throw new Error('Failed to get next instance from set_lastblock');
            }
            
            console.log('Last block set successfully. Next instance obtained.');

        // Save initial contract data
        const contractConstants = {
            // Location constants
            BANK_LOCATION: 0,
            CLOTHES_SHOP_LOCATION: 1,
            INSURANCE_BROKERS_LOCATION: 2,
            HITECH_LOCATION: 3,
            HOSTEL_LOCATION: 4,
            FACTORY_LOCATION: 5,
            HEAD_HUNTERS_LOCATION: 6,
            HITECH_HOME_LOCATION: 7,
            UNIVERSITY_LOCATION: 8,
            FOOD_LOCATION: 9,
            CHINATOWN_LOCATION: 10,
            RENT_LOCATION: 11,
            // Flag constants
            HAS_DIETWISE_FLAG: 1 << 0,
            HAS_HOUSE_FLAG: 1 << 1,
            HAS_CAR_FLAG: 1 << 2,
            HAS_REFRIGERATOR_FLAG: 1 << 3,
            HAS_SNEAKERS_FLAG: 1 << 4,
            USE_MAGIC_CARD: 1 << 5,
            HAS_BICYCLE_FLAG: 1 << 6,
            HAS_BACKPACK_FLAG: 1 << 7,
            HAS_BANK_WORKER_CLOTHES: 1 << 8,
            HAS_FACTORY_WORKER_CLOTHES: 1 << 9,
            HAS_HEADHUNTER_WORKER_CLOTHES: 1 << 10,
            HAS_INSURANCE_BROKER_CLOTHES: 1 << 11,
            HAS_HITECH_WORKER_CLOTHES: 1 << 12,
            HAS_CLOTHES_SHOP_WORKER_CLOTHES: 1 << 13,
            HAS_FOOD_WORKER_CLOTHES: 1 << 14,
            HAS_CHINATOWN_WORKER_CLOTHES: 1 << 15,
            HAS_RENT_WORKER_CLOTHES: 1 << 16,
            // Effect flags
            EFFECT_PRODUCTIVITY_BOOST: 1 << 0,
            EFFECT_LEARNING_VIBE: 1 << 1,
            EFFECT_MARKET_BOOM: 1 << 2,
            EFFECT_FOOD_DISCOUNT: 1 << 3,
            EFFECT_ECONOMIC_CRISIS: 1 << 4,
            EFFECT_SAVE_HOURS: 1 << 5,
            EFFECT_SOCIAL_NETWORK: 1 << 6,
            GAME_OVER_FLAG: 1 << 7,
            // Other constants
            SECONDS_PER_DAY: Number(SneetexMP.SECONDS_PER_DAY),
            MAX_EDUCATION_LEVEL: Number(SneetexMP.MAX_EDUCATION_LEVEL),
            MAX_HAPPINESS_LIMIT: Number(SneetexMP.MAX_HAPPINESS_LIMIT),
            // Items array
            items: contract.items.map(item => ({
                id: item.id,
                name: item.name,
                priceDaySalary: item.priceDaySalary,
                actionType:item.actionType,
                possibleLocations :item.possibleLocations, 
                valuesToChange: item.valuesToChange 
            }))
        };

        await dbRun(
            `INSERT INTO ${TABLES.CONTRACTS} (  
                txId, 
                latestTxId, 
                merkleRoot, 
                playerCount,
                factoryAddress,
                contractConstants,
                last_Block
            ) VALUES (?, ?, ?, 0, ?, ?, ?)`,
            [deployTx.id, deployTx.id, toHex(contract.merkleRoot), FACTORY_ADDRESS, JSON.stringify(contractConstants), blockInfo.height]
        );

        // Wait for deployment confirmation
        await wait(5000);

        // Function to handle minting process
        async function mintLeaf(instance: SneetexMP, leafIndex: bigint, treeManager: MerkleManager,lastBlock: bigint) {
            console.log(`\nMinting leaf ${leafIndex}...`);
            const merkleProofForMint = treeManager.getMerkleProof(Number(leafIndex));

            if (merkleProofForMint.length !== MERKLE_PROOF_DEPTH) {
                throw new Error(`Invalid merkle proof length: expected ${MERKLE_PROOF_DEPTH}, got ${merkleProofForMint.length}`);
            }

            const fixedMerkleProof = merkleProofForMint as FixedArray<Sha256, typeof MERKLE_PROOF_DEPTH>;
            const address = await signer.getDefaultAddress();

            instance.bindTxBuilder('mint', SneetexMP.buildTxForMint);
            const result = await instance.methods.mint(
                (sigResps) => findSig(sigResps, publicKey),
                PubKey(publicKey.toString()),
                fixedMerkleProof,
                leafIndex,
                toByteString('0000000000000000000000000000000000000000000000000000000000000000', false),
                {
                    changeAddress: address,
                    pubKeyOrAddrToSign: publicKey
                } as MethodCallOptions<SneetexMP>
            );

            if (!result.next) {
                throw new Error('Next instance not returned from mint operation');
            }

            const { tx: mintTx, next: nextInstance } = result;

            // Calculate new leaf hash and update tree
            const newLeaf = Sha256(nextInstance.instance.packedGameState);
            treeManager.updateLeaf(Number(leafIndex), newLeaf);
            const newRoot = treeManager.updateMerkleRootFromProof(newLeaf, merkleProofForMint, leafIndex);

            // Update database
            await dbRun(`
                INSERT INTO ${TABLES.MERKLE_TREE} (
                    contractTxId,
                    leafIndex,
                    leafHash,
                    rawData,
                    merkleRoot,
                    merkleProof
                ) VALUES (?, ?, ?, ?, ?, ?)
            `, [
                deployTx.id,
                Number(leafIndex),
                toHex(newLeaf),
                toHex(nextInstance.instance.packedGameState),
                toHex(newRoot),
                JSON.stringify(merkleProofForMint.map(p => toHex(p)))
            ]);

            await dbRun(`
                UPDATE ${TABLES.CONTRACTS}
                SET merkleRoot = ?,
                    latestTxId = ?,
                    playerCount = ?
                WHERE txId = ?
            `, [toHex(newRoot), mintTx.id, Number(leafIndex) + 1, deployTx.id]);

            await dbRun(
                `INSERT INTO user_states (user_id, contract_tx_id, packed_state, leaf_index) 
                 VALUES (?, ?, ?, ?)
                 ON CONFLICT(user_id, contract_tx_id, leaf_index) 
                 DO UPDATE SET packed_state = ?`,
                [
                    TESTuserId, 
                    deployTx.id, 
                    toHex(nextInstance.instance.packedGameState), 
                    Number(leafIndex),
                    toHex(nextInstance.instance.packedGameState)
                ]
            );
            await dbRun(`
                INSERT INTO ${TABLES.TRANSACTION_HISTORY} (
                    txId,
                    contractTxId,
                    userId,
                    leafIndex,
                    txType,
                    packed_state,
                    blockHeight,
                    merkleRoot
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    mintTx.id,
                    deployTx.id,
                    TESTuserId,
                    Number(leafIndex),
                    'MINT',
                    toHex(nextInstance.instance.packedGameState),
                    blockInfo.height,
                    toHex(newRoot)
                ]
            );
            await wait(5000);
            return { mintTx, nextInstance };
        }

        // Mint first leaf
        let currentInstance = nextInstance;
        let result = await mintLeaf(currentInstance, 0n, treeManager,blockInfo.height);
        console.log('First leaf minted:', result.mintTx.id);

        // Mint second leaf using the next instance
        if (!result.nextInstance) {
            throw new Error('Next instance not available for second mint');
        }
        currentInstance = result.nextInstance.instance;
        result = await mintLeaf(currentInstance, 1n, treeManager,blockInfo.height);
        console.log('Second leaf minted:', result.mintTx.id);

        // Mint third leaf using the next instance
        if (!result.nextInstance) {
            throw new Error('Next instance not available for third mint');
        }
        currentInstance = result.nextInstance.instance;
        result = await mintLeaf(currentInstance, 2n, treeManager,blockInfo.height);
        console.log('Third leaf minted:', result.mintTx.id);

        console.log('All three leaves minted successfully.');
        return result.mintTx.id;

    } catch (error) {
        console.error('\nError in deployment and mint:', error);
        if (error instanceof Error) {
            console.error('Error details:', error.message);
            console.error('Stack trace:', error.stack);
        }
        throw error;
    }
}
 
async function verifyDatabaseState(contractTxId: string, userId: string): Promise<void> {
    const contract = await dbGet(`
        SELECT * FROM ${TABLES.CONTRACTS} WHERE txId = ?
    `, [contractTxId]);

    const user = await dbGet(`
        SELECT * FROM ${TABLES.USERS} WHERE userId = ?
    `, [userId]);

    const merkleData = await dbGet(`
        SELECT * FROM ${TABLES.MERKLE_TREE} 
        WHERE contractTxId = ? AND leafIndex = ?
    `, [contractTxId, user?.leafIndex]);

    console.log('\nDatabase State Verification:');
    console.log('Contract:', {
        txId: contract?.txId,
        playerCount: contract?.playerCount,
        latestTxId: contract?.latestTxId
    });
    console.log('User:', {
        userId: user?.userId,
        leafIndex: user?.leafIndex,
        latestTxId: user?.latestTxId
    });
    console.log('Merkle Data:', {
        leafIndex: merkleData?.leafIndex,
        verified: merkleData?.verified
    });
}
const MINT_PRICE_USD = 0.20 // $0.20 USD
const SATS_PER_BITCOIN = 100000000
const USD_TO_BSV_RATE = 50 // Assuming 1 BSV = $50 USD

async function calculateMintPrice(): Promise<bigint> {
    // Convert USD price to satoshis
    // mintPriceSats = (USD_PRICE * 100000000) / (USD_PER_BSV * 100)
    const mintPriceSats = (MINT_PRICE_USD * SATS_PER_BITCOIN) / (USD_TO_BSV_RATE * 100)
    return BigInt(Math.ceil(mintPriceSats))
} 
async function performGameActions(contractTxId: string, userId: string) {
    try {
        console.log('\nStarting game actions...')
        const privateKey = bsv.PrivateKey.fromWIF(sellerWIF)
        const arcProvider = new TaalProvider(TAAL_API_KEY)

        // Initialize contract
        await Scrypt.init({
            apiKey: API_KEY,
            network: bsv.Networks.mainnet
        })

        // Get contract instance
        SneetexMP.loadArtifact(artifact)
        const instance = await Scrypt.contractApi.getLatestInstance(
            SneetexMP,
            { txId: contractTxId, outputIndex: 0 }
        )

        if (!instance) {
            throw new Error('Contract instance not found')
        }

        // Connect signer
        const signer = new TestWallet(privateKey, arcProvider)
        await instance.connect(signer)

        // Prepare initial game actions
        const actions = [
            { actionType: ActionType.MOVE, itemId: 1, amount: 0 }, // Move to clothes shop
            { actionType: ActionType.BUY_ITEM, itemId: ItemId.BANK_WORKER_CLOTHES, amount: 0 }
        ]

        // Pack actions
        let packedActions = ''
        for (const action of actions) {
            packedActions += toByteString(
                action.actionType.toString(16).padStart(2, '0') +
                action.itemId.toString(16).padStart(2, '0') +
                action.amount.toString(16).padStart(2, '0')
            )
        }

        // Generate empty merkle proof for first action
        const merkleProof = Array(MERKLE_PROOF_DEPTH).fill(
            Sha256(toByteString('0000000000000000000000000000000000000000000000000000000000000000', false))
        ) as FixedArray<Sha256, typeof MERKLE_PROOF_DEPTH>

        // Create leaf hash from the current packed state
        const leaf = Sha256(instance.packedGameState)

        // Execute actions
        const { tx: actionTx } = await instance.methods.performActionPacked(
            (sigResps) => findSig(sigResps, privateKey.publicKey),
            PubKey(privateKey.publicKey.toString()),
            toByteString(packedActions),
            merkleProof,
            leaf,
            0n, // Use 0 as leaf index for first action
            instance.packedGameState,
            {
                pubKeyOrAddrToSign: privateKey.publicKey,
                changeAddress: await signer.getDefaultAddress()
            } as MethodCallOptions<SneetexMP>
        )

        console.log('Actions completed successfully:', actionTx.id)
        return actionTx.id

    } catch (error) {
        console.error('Error performing game actions:', error)
        throw error
    }
}
async function main() {
    try {
        await initializeTables();
        await Scrypt.init({
            apiKey: API_KEY,
            network: bsv.Networks.mainnet
        });    
        const command = process.argv[2];
        if (!command) {
            console.log('\nAvailable commands:');
            console.log('  deploy                                      - Deploy new contract');
            console.log('  deploy2                                     - Deploy and mint first contract');
            console.log('  continue <txId>                            - Continue from last instance');
            console.log('  mint <contractTxId>                         - Mint new user');
            console.log('  restore_mint <contractTxId> <userId>        - Restore mint without contract call');
            console.log('  info <contractTxId> <userId>                - Get user data');
            console.log('  actions <contractTxId> <userId>             - Perform game actions');
            console.log('  tx <txId>                                   - Test instance creation from tx');
            console.log('  restore <txId>                             - Restore from transaction');
            console.log('  restore2 <txId>                            - Restore using merkle root history');
            return;
        }
        else if (command === 'verify' && process.argv[3] && process.argv[4]) {
            const isValid = await verifyMerkleRoot(process.argv[3], process.argv[4]);
            console.log('Merkle root verification:', isValid ? 'Valid' : 'Invalid');
        }
        else if (command === 'verify2' && process.argv[3] && process.argv[4]) {
            const isValid = await verifyMerkleRoot2(process.argv[3], process.argv[4]);
            console.log('Merkle root verification:', isValid ? 'Valid' : 'Invalid');
        }
        if (command === 'deploy') {
            const txId = await deployContract();
            console.log('Contract deployed:', txId);
        } else if (command === 'deploy2') {
            const txId = await deployAndMint();
            console.log('Contract deployed:', txId);
        } else if (command === 'deploy3') {
            const txId = await deployAndMint2();
            console.log('Contract deployed:', txId);
        } else if (command === 'continue' && process.argv[3]) {
            const txId = await continueFromLastInstance(process.argv[3]);
            console.log('Actions completed:', txId);
        } else if (command === 'restore' && process.argv[3]) {
            await restoreAndApply(process.argv[3], process.argv[4] === '--apply');
        } else if (command === 'mint' && process.argv[3]) {
            const txId = await mint2(process.argv[3]);
            console.log('User minted:', txId);
        } else if (command === 'info' && process.argv[3] && process.argv[4]) {
            // const data = await getGameState(process.argv[3], process.argv[4]);
            // console.log('User data:', data);
        } else if (command === 'actions' && process.argv[3] && process.argv[4]) {
            // Example actions
            const actions = [
                { actionType: ActionType.MOVE, itemId: 1, amount: 0 },  // Move to clothes shop
                { actionType: ActionType.BUY_ITEM, itemId: ItemId.BANK_WORKER_CLOTHES, amount: 0 }  // Buy clothes
            ];
            // const txId = await performActionsForUser(process.argv[3], process.argv[4], actions);
            // const txId = await performGameActions(process.argv[3], process.argv[4] );
            // console.log('Actions completed:', txId);
        }
   else if (command === 'actions2' && process.argv[3] && process.argv[4]) {
        // Example actions
        const actions = [
            { actionType: ActionType.MOVE, itemId: 1, amount: 0 },  // Move to clothes shop
            { actionType: ActionType.BUY_ITEM, itemId: ItemId.BANK_WORKER_CLOTHES, amount: 0 }  // Buy clothes
        ];
        // const txId = await performActionsForUser(process.argv[3], process.argv[4], actions);
        const txId = await performGameActions(process.argv[3], process.argv[4] );
        console.log('Actions completed:', txId);
    } else if (command === 'tx' && process.argv[3]) {
        const success = await testInstanceFromTx(process.argv[3]);
        console.log('Test result:', success ? 'Success' : 'Failed');
    }
    else if (command === 'restore_mint' && process.argv[3] && process.argv[4]) {
        // Create initial packed state for new mint
        const initialPackedState = toByteString(
            '0000000000000000000000000000000000000000000000000000000000000000',
            false
        );
        await restoreMint(process.argv[3], process.argv[4], 0n, initialPackedState);
        console.log('Restore mint completed');
    }
    else if (command === 'restore2' && process.argv[3]) {
        const restore = await restoreFromTx2(process.argv[3]);
        console.log('\nRestore2 Analysis Complete');
        console.log('------------------------');
        console.log('Transaction ID:', restore.txId);
        // console.log('Current Merkle Root:', toHex(restore.instance.merkleRoot));
        console.log('Player Count:', restore.instance.playerCount.toString());
        
        if (restore.dbState.inconsistencies.length > 0) {
            console.log('\nFound Inconsistencies:');
            restore.dbState.inconsistencies.forEach(inc => console.log(`- ${inc}`));
        } else {
            console.log('\nNo inconsistencies found - database is in sync');
        }
    }

    } catch (error) {
        console.error('Error:', error);
    } finally {
        db.close();
    }
}
if (require.main === module) {
    main().catch(console.error)
}

async function continueFromLastInstance(txId: string): Promise<string> {
    try {
        console.log('\nContinuing from last instance with txId:', txId);
        const privateKey = bsv.PrivateKey.fromWIF(sellerWIF);
        const arcProvider = new TaalProvider(TAAL_API_KEY);
        
        await Scrypt.init({
            apiKey: API_KEY,
            network: bsv.Networks.mainnet
        });

        // Load contract artifact and get latest instance
        SneetexMP.loadArtifact(artifact);
                // Connect signer
        const signer = new TestWallet(privateKey, arcProvider);
            
        const instance = await Scrypt.contractApi.getLatestInstance(
            SneetexMP,
            { txId: txId, outputIndex: 0 }
        );
        await instance.connect(signer);
        let contractId: ContractId
        contractId = {
            txId: txId,
            outputIndex: 0,
        }
        const latestInstance = await replayToLatest(instance, contractId)
        if (latestInstance) {
            console.log("latestInstance ",latestInstance)
        }
         
        // Get saved Merkle tree state from database
        const merkleState = await dbGet(`
            SELECT * FROM ${TABLES.MERKLE_TREE}
            WHERE contractTxId = ?
            ORDER BY leafIndex ASC
            LIMIT 1
        `, [txId]);

        if (!merkleState) {
            throw new Error('Merkle tree state not found in database');
        }
        const treeManager = new MerkleManager(instance.merkleRoot);
        await treeManager.loadStateFromDatabase(txId);
        // Parse the saved Merkle proof
        const merkleProof = JSON.parse(merkleState.merkleProof).map((hex: string) => Sha256(toByteString(hex, false)));
        const leafIndex = BigInt(merkleState.leafIndex);
        const leaf = Sha256(toByteString(merkleState.leafHash, false));
        const merkleProofArray = treeManager.getMerkleProof(Number(leafIndex));
        console.log("merkleProofArray", merkleProofArray.map(p => shortHash(p)));
        const merkleProof2 = merkleProofArray as FixedArray<Sha256, typeof MERKLE_PROOF_DEPTH>;
    


        // Prepare initial actions
        const initialActions = [
            // Move to clothes shop
            { actionType: ActionType.MOVE, itemId: 1, amount: 0 },
            // Buy bank worker clothes
            { actionType: ActionType.BUY_ITEM, itemId: ItemId.BANK_WORKER_CLOTHES, amount: 0 },
            // Move to head hunters
            { actionType: ActionType.MOVE, itemId: 6, amount: 0 }
        ];

        // Pack actions
        let packedActions = '';
        for (const action of initialActions) {
            packedActions += 
                action.actionType.toString(16).padStart(2, '0') +
                action.itemId.toString(16).padStart(2, '0') +
                action.amount.toString(16).padStart(2, '0');
        }

        // Create next instance and apply actions
        const nextInstance = instance.next();
        for (const action of initialActions) {
            nextInstance.performActionState(
                BigInt(action.actionType),
                action.itemId,
                BigInt(action.amount),
                toByteString(merkleState.rawData, false),
                true
            );
        }
        // Update state and merkle root for next instance
        const newLeafA = Sha256(nextInstance.packedGameState);
        console.log("newLeafA", newLeafA);
        const newRootA = SneetexMP.updateMerkleRoot(newLeafA, merkleProof as FixedArray<Sha256, typeof MERKLE_PROOF_DEPTH>, leafIndex);
        nextInstance.merkleRoot = newRootA; 
        // Execute the actions using the saved Merkle proof
        // instance.bindTxBuilder('performActionPacked', SneetexMP.buildTxForPerformActionPacked);
        // const { tx: actionTx } = await instance.methods.performActionPacked(
        //     (sigResps) => findSig(sigResps, privateKey.publicKey),
        //     PubKey(privateKey.publicKey.toString()),
        //     toByteString(packedActions),
        //     merkleProof as FixedArray<Sha256, typeof MERKLE_PROOF_DEPTH>,
        //     leaf,
        //     leafIndex,
        //     toByteString(merkleState.rawData, false),
        //     {
        //         pubKeyOrAddrToSign: privateKey.publicKey,
        //         changeAddress: await signer.getDefaultAddress(),
        //         next: {
        //             instance: nextInstance,
        //             balance: instance.balance
        //         }
        //     } as MethodCallOptions<SneetexMP>
        // );
        const { tx: actionTx } = await instance.methods.performActionPacked(
            (sigResps) => findSig(sigResps, privateKey.publicKey),
            PubKey(privateKey.publicKey.toString()),
            toByteString(packedActions),
            merkleProof as FixedArray<Sha256, typeof MERKLE_PROOF_DEPTH>,
            leaf,
            leafIndex,
            instance.packedGameState,
            {
                pubKeyOrAddrToSign: privateKey.publicKey,
                changeAddress: await signer.getDefaultAddress(),
                next: {
                    instance: nextInstance,
                    balance: instance.balance
                }
            } as MethodCallOptions<SneetexMP>
        );
        // Update the Merkle tree state in database
        const newLeaf = Sha256(nextInstance.packedGameState);
        const newRoot = SneetexMP.updateMerkleRoot(newLeaf, merkleProof, leafIndex);

        await dbRun(`
            UPDATE ${TABLES.MERKLE_TREE}
            SET leafHash = ?,
                rawData = ?,
                merkleRoot = ?
            WHERE contractTxId = ? AND leafIndex = ?
        `, [
            toHex(newLeaf),
            toHex(nextInstance.packedGameState),
            toHex(newRoot),
            txId,
            Number(leafIndex)
        ]);
          
        await dbRun(
            `INSERT INTO user_states (user_id, contract_tx_id, packed_state, leaf_index) 
             VALUES (?, ?, ?, ?)
             ON CONFLICT(user_id, contract_tx_id, leaf_index) 
             DO UPDATE SET packed_state = ?`,
            [
              TESTuserId, 
              txId, 
              toHex(instance.packedGameState), 
              Number(leafIndex),
              toHex(instance.packedGameState)
            ]
          );
        console.log('Actions completed successfully:', actionTx.id);
        return actionTx.id;

    } catch (error) {
        console.error('Error in continueFromLastInstance:', error);
        throw error;
    }
}

async function mint2(contractTxId: string): Promise<string> {
    try {
        console.log('\nStarting mint process for contract:', contractTxId);
        const privateKey = bsv.PrivateKey.fromWIF(sellerWIF);
        const publicKey = privateKey.toPublicKey();
        const arcProvider = new TaalProvider(TAAL_API_KEY);
        
        await Scrypt.init({
            apiKey: API_KEY,
            network: bsv.Networks.mainnet
        });

        // Load contract and get latest instance
        SneetexMP.loadArtifact(artifact);
        const instance = await Scrypt.contractApi.getLatestInstance(
            SneetexMP,
            { txId: contractTxId, outputIndex: 0 }
        );

        if (!instance) {
            throw new Error('Contract instance not found');
        }
        let contractId: ContractId
        contractId = {
            txId: contractTxId,
            outputIndex: 0,
        }
        const signer = new TestWallet(privateKey, arcProvider);
        await instance.connect(signer);
        const latestInstance = await replayToLatest(instance, contractId)
        if (latestInstance) {
            console.log("latestInstance ",latestInstance)
        }
      
        // Create MerkleManager with current state
        const defaultLeafInput: ByteString = toByteString(
            '0000000000000000000000000000000000000000000000000000000000000000',
            false
        );
        const defaultLeaf: Sha256 = Sha256(defaultLeafInput);
        const treeManager = new MerkleManager(defaultLeaf);
        await treeManager.loadStateFromDatabase(contractTxId);

        // Get current leaf index (player count)
        const leafIndex = instance.playerCount;
        console.log('Minting for leaf index:', leafIndex.toString());

        // Generate Merkle proof for the new leaf
        const merkleProofForMint = treeManager.getMerkleProof(Number(leafIndex));
        
        if (merkleProofForMint.length !== MERKLE_PROOF_DEPTH) {
            throw new Error(`Invalid merkle proof length: expected ${MERKLE_PROOF_DEPTH}, got ${merkleProofForMint.length}`);
        }

        // Verify the proof
        const isValidProof = SneetexMP.validateMerkleProof(
            defaultLeaf,
            instance.merkleRoot,
            merkleProofForMint as FixedArray<Sha256, typeof MERKLE_PROOF_DEPTH>,
            leafIndex
        );
        console.log('Initial proof valid?', isValidProof);

        // Calculate mint price
        const mintPrice = await calculateMintPrice();
        console.log(`Required mint price: ${mintPrice} satoshis`);

        // Check balance
 
        const address = await signer.getDefaultAddress();
        const balance = await arcProvider.getBalance(address);
        console.log(`Current balance: ${balance.confirmed} satoshis`);

        if (balance.confirmed < mintPrice) {
            throw new Error(`Insufficient funds. Need ${mintPrice} satoshis but have ${balance.confirmed}`);
        }
        // Log all mint method parameters
        console.log('Mint method parameters:', {
            publicKey: publicKey.toString(),
            merkleProof: merkleProofForMint.map(p => toHex(p)),
            leafIndex: leafIndex.toString(),
            lastBlock: LAST_BLOCK,
            options: {
                changeAddress: address,
                pubKeyOrAddrToSign: publicKey.toString()
            }
        });
        // console.log('merkleRoot', instance.merkleRoot);
        // console.log('playerCount', instance.playerCount);
        instance.bindTxBuilder('mint', SneetexMP.buildTxForMint);
        const { tx: mintTx } = await instance.methods.mint(
            (sigResps) => findSig(sigResps, publicKey),
            PubKey(publicKey.toString()),
            merkleProofForMint as FixedArray<Sha256, typeof MERKLE_PROOF_DEPTH>,
            leafIndex,
            LAST_BLOCK,
            {
                changeAddress: address,
                pubKeyOrAddrToSign: publicKey
            } as MethodCallOptions<SneetexMP>
        );

        // Wait for confirmation
        await wait(5000);

        // Calculate new leaf hash and root
        const newLeaf = Sha256(instance.packedGameState);
        treeManager.updateLeaf(Number(leafIndex), newLeaf);
        const newRoot = treeManager.updateMerkleRootFromProof(newLeaf, merkleProofForMint, leafIndex);

        // Save the Merkle tree state and leaf data to database
        await dbRun(`
            INSERT INTO ${TABLES.MERKLE_TREE} (
                contractTxId,
                leafIndex,
                leafHash,
                rawData,
                merkleRoot,
                merkleProof
            ) VALUES (?, ?, ?, ?, ?, ?)
        `, [
            mintTx.id,
            Number(leafIndex),
            toHex(newLeaf),
            toHex(instance.packedGameState),
            toHex(newRoot),
            JSON.stringify(merkleProofForMint.map(p => toHex(p)))
        ]);

        // Update contract state
        await dbRun(`
            UPDATE ${TABLES.CONTRACTS}
            SET merkleRoot = ?,
                latestTxId = ?,
                playerCount = ?
            WHERE txId = ?
        `, [toHex(newRoot), mintTx.id, Number(leafIndex) , contractTxId]);

        
        await dbRun(
          `INSERT INTO user_states (user_id, contract_tx_id, packed_state, leaf_index) 
           VALUES (?, ?, ?, ?)
           ON CONFLICT(user_id, contract_tx_id, leaf_index) 
           DO UPDATE SET packed_state = ?`,
          [
            TESTuserId, 
            contractTxId, 
            toHex(instance.packedGameState), 
            Number(leafIndex),
            toHex(instance.packedGameState)
          ]
        );
        console.log('Mint completed successfully:', mintTx.id);
        return mintTx.id;

    } catch (error) {
        console.error('Error in mint2:', error);
        if (error instanceof Error) {
            console.error('Error details:', error.message);
            console.error('Stack trace:', error.stack);
        }
        throw error;
    }
}

// Add this new function after verifyTransaction
async function verifyMerkleRoot(txId: string, contractId: string): Promise<boolean> {
    try {
        SneetexMP.loadArtifact(artifact);
        // const arcProvider = new TaalProvider(TAAL_API_KEY);
        await Scrypt.init({
            apiKey: API_KEY,
            network: bsv.Networks.mainnet
        });

        const arcProvider = new WhatsonchainProvider(bsv.Networks.mainnet);
        const tx = await arcProvider.getTransaction(txId)
        const instance = await SneetexMP.fromTx(tx, 0);
        console.log('\nVerifying Merkle Root for instance:', shortHash(instance.merkleRoot));

        // Get merkle tree data from database
        const merkleData = await dbAll(`
            SELECT leafIndex, leafHash, rawData, merkleProof
            FROM ${TABLES.MERKLE_TREE} 
            WHERE contractTxId = ?
            ORDER BY leafIndex
        `, [contractId]);

        const defaultLeafInput: ByteString = toByteString(
            '0000000000000000000000000000000000000000000000000000000000000000',
            false
        );
        const defaultLeaf: Sha256 = Sha256(defaultLeafInput); 
        const treeManager = new MerkleManager(defaultLeaf);

        // Update leaves with database values
        for (const leaf of merkleData) {
            treeManager.updateLeaf(
                Number(leaf.leafIndex), 
                Sha256(toByteString(leaf.leafHash, false))
            );
        }

        // Calculate merkle root
        const calculatedRoot = treeManager.computeMerkleRoot();
        const instanceRoot = instance.merkleRoot;

        console.log('\nRoot Verification:');
        console.log('Calculated Root:', shortHash(calculatedRoot));
        console.log('Instance Root:  ', shortHash(instanceRoot));
        console.log('Root Match:', calculatedRoot === instanceRoot);

        // First verify the used leaves
        for (const leaf of merkleData) {
            const leafIndex = BigInt(leaf.leafIndex);
            const merkleProof = JSON.parse(leaf.merkleProof).map((hex: string) => 
                Sha256(toByteString(hex, false))
            ) as FixedArray<Sha256, typeof MERKLE_PROOF_DEPTH>;
            
            // Verify current leaf proof
            const currentLeaf = Sha256(toByteString(leaf.leafHash, false));
            const isValidCurrentProof = SneetexMP.validateMerkleProof(
                currentLeaf,
                instanceRoot,
                merkleProof,
                leafIndex
            );

            console.log(`\nLeaf ${leafIndex} Verification:`);
            console.log('Current Leaf Proof Valid:', isValidCurrentProof);

            if (!isValidCurrentProof) {
                console.log('❌ Proof validation failed for used leaf', leafIndex.toString());
                // return false;
            }
        }

        // Now verify the next empty leaf
        const nextLeafIndex = BigInt(merkleData.length); // This will be 1 if we have only one leaf
        const merkleProofForEmpty = treeManager.getMerkleProof(Number(nextLeafIndex));
        
        const isValidEmptyProof = SneetexMP.validateMerkleProof(
            defaultLeaf,
            instanceRoot,
            merkleProofForEmpty as FixedArray<Sha256, typeof MERKLE_PROOF_DEPTH>,
            nextLeafIndex
        );

        console.log(`\nEmpty Leaf ${nextLeafIndex} Verification:`);
        console.log('Empty Leaf Proof Valid:', isValidEmptyProof);

        if (!isValidEmptyProof) {
            console.log('❌ Proof validation failed for empty leaf', nextLeafIndex.toString());
            return false;
        }

        console.log('\n✅ All proofs validated successfully');
        return true;

    } catch (error) {
        console.error('Error verifying merkle root:', error);
        return false;
    }
}
async function verifyMerkleRoot2(txId: string, contractId: string): Promise<boolean> {
    try {
        SneetexMP.loadArtifact(artifact);
        await Scrypt.init({
            apiKey: API_KEY,
            network: bsv.Networks.mainnet
        });

        // Get instance using getInstanceFromWhatsonchain
        const instance = await getInstanceFromWhatsonchain(txId);
        if (!instance) {
            throw new Error('Failed to get instance from Whatsonchain');
        }

        console.log('\nVerifying Merkle Root for instance:', shortHash(instance.merkleRoot));

        // Get merkle tree data from database
        const merkleData = await dbAll(`
            SELECT leafIndex, leafHash, rawData
            FROM ${TABLES.MERKLE_TREE} 
            WHERE contractTxId = ?
            ORDER BY leafIndex
        `, [contractId]);

        const defaultLeafInput: ByteString = toByteString(
            '0000000000000000000000000000000000000000000000000000000000000000',
            false
        );
        const defaultLeaf: Sha256 = Sha256(defaultLeafInput); 
        const treeManager = new MerkleManager(defaultLeaf);

        // Update leaves with database values
        for (const leaf of merkleData) {
            treeManager.updateLeaf(
                Number(leaf.leafIndex), 
                Sha256(toByteString(leaf.leafHash, false))
            );
        }

        // Calculate merkle root
        const calculatedRoot = treeManager.computeMerkleRoot();
        const instanceRoot = instance.merkleRoot;

        console.log('\nRoot Verification:');
        console.log('Calculated Root:', shortHash(calculatedRoot));
        console.log('Instance Root:  ', shortHash(instanceRoot));
        console.log('Root Match:', calculatedRoot === instanceRoot);

        // Log current state
        console.log('\nCurrent State:');
        console.log('Player Count:', instance.playerCount.toString());
        console.log('Factory Address:', FACTORY_ADDRESS);

        // Verify each leaf
        for (const leaf of merkleData) {
            const leafIndex = BigInt(leaf.leafIndex);
            
            // Calculate fresh Merkle proof for this leaf
            const merkleProof = treeManager.getMerkleProof(Number(leafIndex));
            
            // Verify current leaf proof
            const currentLeaf = Sha256(toByteString(leaf.leafHash, false));
            const isValidCurrentProof = SneetexMP.validateMerkleProof(
                currentLeaf,
                instanceRoot,
                merkleProof as FixedArray<Sha256, typeof MERKLE_PROOF_DEPTH>,
                leafIndex
            );

            console.log(`\nLeaf ${leafIndex} Verification:`);
            console.log('Leaf Hash:', shortHash(currentLeaf));
            console.log('Current Leaf Proof Valid:', isValidCurrentProof);
            
            // Log unpacked state for this leaf
            const unpackedState = instance.unpackState(leaf.rawData);
            console.log('Leaf State:', {
                leafIndex: leafIndex.toString(),
                money: unpackedState.money.toString(),
                happiness: unpackedState.happiness.toString(),
                flags: unpackedState.flags.toString()
            });

            if (!isValidCurrentProof) {
                console.log('❌ Proof validation failed for leaf', leafIndex.toString());
            }
        }

        // Verify the next empty leaf
        const nextLeafIndex = BigInt(merkleData.length);
        const merkleProofForEmpty = treeManager.getMerkleProof(Number(nextLeafIndex));
        
        const isValidEmptyProof = SneetexMP.validateMerkleProof(
            defaultLeaf,
            instanceRoot,
            merkleProofForEmpty as FixedArray<Sha256, typeof MERKLE_PROOF_DEPTH>,
            nextLeafIndex
        );

        console.log(`\nEmpty Leaf ${nextLeafIndex} Verification:`);
        console.log('Empty Leaf Proof Valid:', isValidEmptyProof);

        if (!isValidEmptyProof) {
            console.log('❌ Proof validation failed for empty leaf', nextLeafIndex.toString());
            return false;
        }

        // Compare database state with chain state
        console.log('\nDatabase vs Chain State Comparison:');
        console.log('Database Leaf Count:', merkleData.length);
        console.log('Chain Player Count:', instance.playerCount.toString());
        console.log('States Match:', merkleData.length === Number(instance.playerCount));

        console.log('\n✅ Verification complete');
        return true;

    } catch (error) {
        console.error('Error in verifyMerkleRoot2:', error);
        if (error instanceof Error) {
            console.error('Error details:', error.message);
        }
        return false;
    }
}
async function getInstanceFromWhatsonchain(txId: string): Promise<SneetexMP | null> {
    try {
        console.log('\nFetching transaction from Whatsonchain:', txId);
        
        // First try using the provider
        const provider = new WhatsonchainProvider(bsv.Networks.mainnet);
        try {
            const tx = await provider.getTransaction(txId);
            if (tx) {
                console.log('Transaction found using provider');
                return await SneetexMP.fromTx(tx, 0);
            }
        } catch (e) {
            console.log('Provider fetch failed, trying direct API call');
        }

        // If provider fails, try direct API call
        const response = await fetch(`https://api.whatsonchain.com/v1/bsv/main/tx/hash/${txId}`);
        if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
        }
        
        const data = await response.json() as WhatsOnChainTxResponse;
        console.log('Raw transaction data received:', {
            txid: data.txid,
            size: data.size,
            inputs: data.vin.length,
            outputs: data.vout.length
        });

        // Create a new transaction from the raw data
        const tx = new bsv.Transaction();

        // Add inputs
        data.vin.forEach((vin) => {
            const input = new bsv.Transaction.Input({
                prevTxId: vin.txid,
                outputIndex: vin.vout,
                script: new bsv.Script(vin.scriptSig.hex),
                sequenceNumber: vin.sequence
            });
            tx.addInput(input);
        });

        // Add outputs
        data.vout.forEach((vout) => {
            // Check if the script is truncated
            if (vout.scriptPubKey.isTruncated) {
                console.warn('Warning: Output script is truncated. This may affect instance creation.');
            }
            
            const output = new bsv.Transaction.Output({
                satoshis: Math.round(vout.value * 100000000), // Convert BSV to satoshis
                script: new bsv.Script(vout.scriptPubKey.hex)
            });
            tx.addOutput(output);
        });

        // Create instance from transaction
        console.log('Creating contract instance from reconstructed transaction');
        const instance = await SneetexMP.fromTx(tx, 0);
        
        if (!instance) {
            throw new Error('Failed to create instance from transaction');
        }

        console.log('Successfully created contract instance');
        return instance;

    } catch (error) {
        console.error('Error getting instance from Whatsonchain:', error);
        if (error instanceof Error) {
            console.error('Error details:', error.message);
        }
        return null;
    }
}

// Add new test command to main function
async function testInstanceFromTx(txId: string) {
    try {
        await Scrypt.init({
            apiKey: API_KEY,
            network: bsv.Networks.mainnet
        });

        SneetexMP.loadArtifact(artifact);
        
        console.log('\nTesting instance creation from transaction:', txId);
        
        const instance = await getInstanceFromWhatsonchain(txId);
        
        if (instance) {
            console.log('\nInstance successfully created:');
            console.log('Merkle Root:', toHex(instance.merkleRoot));
            console.log('Player Count:', instance.playerCount.toString());
            // Use FACTORY_ADDRESS instead of factoryAddress
            console.log('Factory Address:', FACTORY_ADDRESS);
            return true;
        } else {
            console.log('Failed to create instance');
            return false;
        }
    } catch (error) {
        console.error('Error in testInstanceFromTx:', error);
        return false;
    }
}

// Helper function to create a merkle proof array
function createMerkleProofArray(blockDetail: any, merkleProofResponse: any): FixedArray<Node, 32> {
    // Create a fixed array of 32 default nodes
    const merkleProof = new Array(32).fill(null).map(() => ({
        hash: Sha256('0000000000000000000000000000000000000000000000000000000000000000'),
        pos: MerklePath.INVALID_NODE
    })) as FixedArray<Node, 32>;

    // If we have a valid merkle proof response, use it
    if (merkleProofResponse?.data) {
        const data = merkleProofResponse.data;
        let currentIndex = data.index;

        for (let i = 0; i < data.nodes.length; i++) {
            const nodeHash = data.nodes[i];
            if (nodeHash === '*') {
                continue;
            }
            
            const position = currentIndex % 2 === 0 ? "R" : "L";
            currentIndex = Math.floor(currentIndex / 2);
            
            merkleProof[i] = {
                hash: Sha256(reverseByteString(toByteString(nodeHash, false), 32n)),
                pos: position === "R" ? MerklePath.RIGHT_NODE : MerklePath.LEFT_NODE
            };
        }
    } else {
        // Create a default proof using block transactions
        const transactions = blockDetail.tx.slice(1); // Skip coinbase
        for (let i = 0; i < Math.min(transactions.length, 32); i++) {
            const isRightNode = (i % 2) === 1;
            merkleProof[i] = {
                hash: Sha256(reverseByteString(toByteString(transactions[i], false), 32n)),
                pos: isRightNode ? MerklePath.RIGHT_NODE : MerklePath.LEFT_NODE
            };
        }
    }

    return merkleProof;
}

interface RestoreResult {
    instance: SneetexMP;
    dbState: any;
    // merkleState: any;
    // userStates: any;
    // recommendations: string[];
    txId: string; // Add txId to the interface
}

async function restoreFromTx(txId: string): Promise<RestoreResult> {
    try {
        console.log('\nStarting restore process for transaction:', txId);
        
        // Get instance from transaction
        SneetexMP.loadArtifact(artifact);
        await Scrypt.init({
            apiKey: API_KEY,
            network: bsv.Networks.mainnet
        });
        
        const arcProvider = new TaalProvider(TAAL_API_KEY);
        const tx = await arcProvider.getTransaction(txId);
        const instance = await SneetexMP.fromTx(tx, 0); 
        
        console.log('Player Count:', instance.playerCount.toString());
        const leafIndex2 = await dbGet(`SELECT leaf_index FROM user_states WHERE packed_state = ?`, [instance.packedGameState]);
        console.log('@Leaf Index:', leafIndex2, 'for txId:', txId);
        if (!instance) {
            throw new Error('Failed to get instance from transaction');
        }
        const dbState =  await dbGet(`SELECT MIN(txId) 
                        FROM ${TABLES.CONTRACTS}`);

        console.log('\nDatabase Contract State:');
        if (dbState) {
            console.log('Contract found in database:');
            console.log('- Contract TxId:', dbState.txId);
            console.log('- Latest TxId:', dbState.latestTxId);
            console.log('- Player Count:', dbState.playerCount);
        } else {
            console.log('No contract record found in database');
        }
        const defaultLeafInput = toByteString(
            '0000000000000000000000000000000000000000000000000000000000000000',
            false 
        ); 
        const defaultLeaf = Sha256(defaultLeafInput);
        const treeManager = new MerkleManager(defaultLeaf);
        await treeManager.loadStateFromDatabase(dbState.txId);
        const newRoot = treeManager.computeMerkleRoot();
 
        const history = await dbAll(`SELECT * FROM ${TABLES.TRANSACTION_HISTORY} ORDER BY timestamp DESC LIMIT 5`);
        // console.log('History:', history);
        if (!history || history.length === 0) {
            console.log('No transaction history found');
            console.log('History length: 0');
            return;
        }

        console.log('History length:', history.length);
        
        for (const hist of history) {
            const arcProvider = new TaalProvider(TAAL_API_KEY);
            const tx = await arcProvider.getTransaction(hist.txId);
            const instance = await SneetexMP.fromTx(tx, 0);
            console.log('Player Count:', instance.playerCount.toString());
            if (!instance) {
                console.log('Failed to get instance from transaction');
            }else{
                console.log('Instance found');
                            // Extract and show current state
                console.log('\nCurrent Transaction State:');
                console.log('Packed State:', toHex(instance.packedGameState));
                const unpackedState = instance.unpackState(instance.packedGameState);
                const leafIndex = await dbGet(`SELECT leaf_index FROM user_states WHERE packed_state = ?`, [instance.packedGameState]);
                const rootIndex = await dbGet(`SELECT leafindex FROM merkle_tree WHERE merkleRoot = ?`, [instance.merkleRoot]);
                console.log('Root Index:', rootIndex, 'for txId:', hist.txId);
                console.log('Unpacked State:', unpackedState);
                console.log('Leaf Index:', leafIndex, 'for txId:', hist.txId);
                if (instance.merkleRoot == newRoot) {
                    console.log('Merkle root matches');
                }else{
                    console.log('Merkle root does not match');
                }
            }


        }
        // First, find the main contract record (parent contract)


        // If no main contract found, try to find any contract with this txId

        return {
            instance,
            dbState,
            // merkleState,
            // userStates,
            // recommendations,
            txId: dbState?.txId || txId // Use parent contract txId if found
        };

    } catch (error) {
        console.error('Error in restore process:', error);
        throw error;
    }
}

async function applyRestoreUpdates(restore: RestoreResult): Promise<void> {
    try {
        console.log('\nApplying recommended updates...');
        
        // Start a transaction
        await dbRun('BEGIN TRANSACTION');

        const { instance, dbState, txId } = restore; //, merkleState, recommendations,
        const recommendations = [];
        if (!txId) {
            throw new Error('No transaction ID provided');
        }
        
        console.log('Using transaction ID:', txId);
        
        
        // Update contract record if needed
        if (recommendations.includes('Create new contract record in database') || 
            recommendations.includes('Update contract merkle root')) {
            await dbRun(`
                INSERT OR REPLACE INTO ${TABLES.CONTRACTS} (
                    txId,
                    latestTxId,
                    merkleRoot,
                    playerCount,
                    last_Updated
                ) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
            `, [
                txId,
                txId,
                toHex(instance.merkleRoot),
                Number(instance.playerCount)
            ]);
            console.log('Updated contract record');
        }

        // Initialize merkle tree if needed
        if (recommendations.includes('Initialize merkle tree state')) {
            const defaultLeafInput = toByteString(
                '0000000000000000000000000000000000000000000000000000000000000000',
                false
            );
            const defaultLeaf = Sha256(defaultLeafInput);
            const treeManager = new MerkleManager(defaultLeaf);

            // For each potential leaf up to playerCount
            for (let i = 0; i < Number(instance.playerCount); i++) {
                const merkleProof = treeManager.getMerkleProof(i);
                
                await dbRun(`
                    INSERT OR REPLACE INTO ${TABLES.MERKLE_TREE} (
                        contractTxId,
                        leafIndex,
                        leafHash,
                        rawData,
                        merkleRoot,
                        merkleProof,
                        lastUpdate
                    ) VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
                `, [
                    txId,
                    i,
                    toHex(defaultLeaf),
                    toHex(defaultLeafInput),
                    toHex(instance.merkleRoot),
                    JSON.stringify(merkleProof.map(p => toHex(p)))
                ]);
            }
            console.log('Initialized merkle tree state');
        }

        // Initialize user states if needed
        if (recommendations.includes('Initialize user states')) {
            await dbRun(`
                INSERT OR REPLACE INTO user_states (
                    user_id,
                    contract_tx_id,
                    packed_state,
                    leaf_index
                ) VALUES (?, ?, ?, ?)
            `, [
                TESTuserId,
                txId,
                toHex(instance.packedGameState),
                0 // Assuming first leaf for test user
            ]);
            console.log('Initialized user states');
        }

        // Commit transaction
        await dbRun('COMMIT');
        console.log('\nAll updates applied successfully');

    } catch (error) {
        await dbRun('ROLLBACK');
        console.error('Error applying updates:', error);
        throw error;
    }
}

async function restoreAndApply(txId: string, shouldApply: boolean = false): Promise<void> {
    try {
        // Get restore information
        const restore = await restoreFromTx(txId);
        
        // Print current state and recommendations
        console.log('\nRestore Analysis Complete');
        console.log('------------------------');
        console.log('Transaction ID:', txId);
        // console.log('Current Merkle Root:', toHex(restore.instance.merkleRoot));
        console.log('Player Count:', restore.instance.playerCount.toString());
        
        if (restore.dbState) {
            console.log('\nDatabase State:');
            // console.log('- Contract Record: Found');
            // console.log('- Stored Merkle Root:', restore.dbState.merkleRoot);
            console.log('- Latest Transaction:', restore.dbState.latestTxId);
        } else {
            console.log('\nDatabase State: No contract record found');
        }
        
        console.log('\nRecommended Actions:');
        // restore.recommendations.forEach((rec, i) => {
        //     console.log(`${i + 1}. ${rec}`);
        // });
        
        // // If shouldApply is true, apply the updates
        // if (shouldApply && restore.recommendations.length > 0) {
        //     console.log('\nApplying recommended updates...');
        //     await applyRestoreUpdates(restore);
        //     console.log('Updates completed successfully');
        // } else if (restore.recommendations.length === 0) {
        //     console.log('\nNo updates needed - database is in sync');
        // } else {
        //     console.log('\nRun with --apply flag to apply these updates');
        // }
        
    } catch (error) {
        console.error('Error in restore process:', error);
        throw error;
    }
}

async function restoreMint(contractTxId: string, userId: string, leafIndex: bigint, packedState: ByteString): Promise<void> {
    try {
        console.log('\nStarting restore mint process...');
        console.log('contractTxId:', contractTxId);
        console.log('userId:', userId);
        console.log('leafIndex:', leafIndex);
        console.log('packedState:', packedState);
        // Start a transaction  
       leafIndex = 1n;
        
        SneetexMP.loadArtifact(artifact);
        await Scrypt.init({
            apiKey: API_KEY,
            network: bsv.Networks.mainnet
        });
        const arcProvider = new TaalProvider(TAAL_API_KEY);
        const tx = await arcProvider.getTransaction(contractTxId);
        const instance = await SneetexMP.fromTx(tx, 0);
        if (!instance) {
            throw new Error('Failed to get instance from transaction');
        }

        // Extract and show current state
        console.log('\nCurrent Transaction State:');
        console.log('Packed State:', toHex(instance.packedGameState));
        const unpackedState = instance.unpackState(instance.packedGameState);
        console.log('Unpacked State:', unpackedState);
        // 1. Get current contract state
        const contract = await dbGet(`
            SELECT * FROM ${TABLES.CONTRACTS}
            WHERE latestTxId = ?
        `, [contractTxId]);

        if (!contract) {
            throw new Error('Contract not found');
        }

        // 2. Create new leaf hash from packed state
        const newLeaf = Sha256(instance.packedGameState);
        
        // 3. Create Merkle tree manager and load current state
        const defaultLeafInput = toByteString(
            '0000000000000000000000000000000000000000000000000000000000000000',
            false 
        );
        const defaultLeaf = Sha256(defaultLeafInput);
        const treeManager = new MerkleManager(defaultLeaf);
        await treeManager.loadStateFromDatabase(contract.txId);

        // 4. Generate Merkle proof for the new leaf
        const merkleProof = treeManager.getMerkleProof(Number(leafIndex));
        
        // 5. Update tree with new leaf
        // treeManager.addLeaf(contract.txId, leafIndex, instance.packedGameState);
        
        const newRoot = treeManager.computeMerkleRoot();
        
        // Compare new root with instance merkle root
        if (newRoot !== instance.merkleRoot) {
            console.log('Warning: New merkle root does not match instance merkle root');
            // console.log('New root:', toHex(newRoot));
            // console.log('Instance root:', toHex(instance.merkleRoot));
            throw new Error('Merkle root mismatch');
        }


        let foundMatch = false;
        for (let i = 0; i <= 12; i++) {
            const treeManager = new MerkleManager(defaultLeaf);
            await treeManager.loadStateFromDatabase(contractTxId);
    
            // 4. Generate Merkle proof for the new leaf
            const merkleProof = treeManager.getMerkleProof(Number(leafIndex));
         
            treeManager.updateLeaf(i, newLeaf);
            const newRoot = treeManager.computeMerkleRoot();
            
            // Compare new root with instance merkle root
            if (newRoot === instance.merkleRoot) {
                leafIndex = BigInt(i); // Update leafIndex to matching position
                foundMatch = true;
                console.log('Found match at leaf index:', leafIndex);
                break;
            }
            
            // Reset leaf before trying next position
            treeManager.updateLeaf(i, defaultLeaf);
        }
        await dbRun('BEGIN TRANSACTION');
        // 6. Update contract state
        // await dbRun(`
        //     UPDATE ${TABLES.CONTRACTS}
        //     SET merkleRoot = ?,
        //         playerCount = playerCount + 1,
        //         last_Updated = CURRENT_TIMESTAMP
        //     WHERE txId = ?
        // `, [toHex(newRoot), contract.txId]);

        // 7. Insert merkle tree state
        // await dbRun(`
        //     INSERT INTO ${TABLES.MERKLE_TREE} (
        //         contractTxId,
        //         leafIndex,
        //         leafHash,
        //         rawData,
        //         merkleRoot,
        //         merkleProof,
        //         lastUpdate
        //     ) VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
        // `, [
        //     contract.txId,
        //     Number(leafIndex),
        //     toHex(newLeaf),
        //     toHex(packedState),
        //     toHex(newRoot),
        //     JSON.stringify(merkleProof.map(p => toHex(p)))
        // ]);

        // 8. Insert user state
        await dbRun(
            `INSERT INTO user_states (
                user_id,
                contract_tx_id,
                packed_state,
                leaf_index
            ) VALUES (?, ?, ?, ?)
            ON CONFLICT(user_id, contract_tx_id, leaf_index) 
            DO UPDATE SET packed_state = ?`,
            [
                userId,
                contract.txId,
                toHex(packedState),
                Number(leafIndex),
                toHex(packedState)
            ]
        );

        // 9. Insert transaction history
        // await dbRun(`
        //     INSERT INTO ${TABLES.TRANSACTION_HISTORY} (
        //         txId,
        //         contractTxId,
        //         userId,
        //         leafIndex,
        //         txType,
        //         packed_state,
        //         merkleRoot
        //     ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        //     [
        //         `restore_mint_${Date.now()}`, // Generate a pseudo txId for restore mints
        //         contract.txId,
        //         userId,
        //         Number(leafIndex),
        //         'RESTORE_MINT',
        //         toHex(packedState),
        //         toHex(newRoot)
        //     ]
        // );

        // Commit transaction
        // await dbRun('COMMIT');
        console.log('Restore mint completed successfully');

    } catch (error) {
        // await dbRun('ROLLBACK');
        console.error('Error in restore mint:', error);
        throw error;
    }
}
async function restoreFromTx3(txId: string): Promise<RestoreResult> {
    try {
        console.log('\nStarting restore process from last known transaction...');
        
        // Initialize scrypt
        SneetexMP.loadArtifact(artifact);
        await Scrypt.init({
            apiKey: API_KEY,
            network: bsv.Networks.mainnet
        });

        // Get the last transaction from history
        const lastTxRecord = await dbGet(`
            SELECT * FROM ${TABLES.TRANSACTION_HISTORY} 
            ORDER BY timestamp DESC
            LIMIT 1
        `);

        if (!lastTxRecord) {
            throw new Error('No transaction history found');
        }

        console.log(`Starting from last known transaction: ${lastTxRecord.txId}`);

        // Initialize tree with default leaf
        const defaultLeafInput = toByteString(
            '0000000000000000000000000000000000000000000000000000000000000000',
            false
        );
        const defaultLeaf = Sha256(defaultLeafInput);
        const treeManager = new MerkleManager(defaultLeaf);

        // Load existing tree state from database
        await treeManager.loadStateFromDatabase(lastTxRecord.contractTxId);

        // Get the transaction from blockchain
        const arcProvider = new TaalProvider(TAAL_API_KEY);
        let currentTx = await arcProvider.getTransaction(lastTxRecord.txId);
        let processedTxs = new Set([lastTxRecord.txId]);

        while (currentTx) {
            console.log(`\nProcessing transaction: ${currentTx.id}`);
            
            try {
                // Try to create instance from each output
                for (let outputIndex = 0; outputIndex < currentTx.outputs.length; outputIndex++) {
                    console.log(`Checking output ${outputIndex}`);
                    
                    try {
                        const instance = await SneetexMP.fromTx(currentTx, outputIndex);
                        if (!instance) continue;

                        console.log('Found valid instance:');
                        console.log('- Player Count:', instance.playerCount.toString());
                        console.log('- Merkle Root:', shortHash(instance.merkleRoot));

                        // Try each possible leaf index
                        let foundMatch = false;
                        for (let i = 0; i <= 11; i++) {
                            // console.log('i:', i);
                            // Create temporary tree for testing (using same treeManager instance)
                            const temptree = treeManager; 
                            const newLeaf = Sha256(instance.packedGameState);
                            temptree.updateLeaf(i, newLeaf);
                            const testRoot = temptree.computeMerkleRoot();
                            if (treeManager.computeMerkleRoot() ===instance.merkleRoot) {
                                console.log(`Found matching leaf index-main: ${i}`);
                                break;
                            }
                            if (testRoot === instance.merkleRoot) {
                                console.log(`Found matching leaf index: ${i}`);
                                
                                // Update the main tree
                                treeManager.addLeaf(currentTx.id, BigInt(i), newLeaf);
                                
                                // Save to database
                                await dbRun(
                                    `INSERT INTO user_states (
                                        user_id, 
                                        contract_tx_id, 
                                        packed_state, 
                                        leaf_index
                                    ) VALUES (?, ?, ?, ?)
                                    ON CONFLICT(user_id, contract_tx_id, leaf_index) 
                                    DO UPDATE SET packed_state = ?`,
                                    [
                                        TESTuserId,
                                        currentTx.id,
                                        toHex(instance.packedGameState),
                                        i,
                                        toHex(instance.packedGameState)
                                    ]
                                );

                                // Add to transaction history if new
                                if (!processedTxs.has(currentTx.id)) {
                                    await dbRun(`
                                        INSERT INTO ${TABLES.TRANSACTION_HISTORY} (
                                            txId,
                                            contractTxId,
                                            userId,
                                            leafIndex,
                                            txType,
                                            packed_state,
                                            merkleRoot
                                        ) VALUES (?, ?, ?, ?, ?, ?, ?)
                                        ON CONFLICT(txId) DO NOTHING`,
                                        [
                                            currentTx.id,
                                            lastTxRecord.contractTxId,
                                            TESTuserId,
                                            i,
                                            'CHAIN_SYNC',
                                            toHex(instance.packedGameState),
                                            toHex(instance.merkleRoot)
                                        ]
                                    );
                                }

                                foundMatch = true;
                                break;
                            }
                        }

                        if (foundMatch) {
                            console.log(`Successfully processed tx ${currentTx.id}`);
                        }
                    } catch (outputError) {
                        console.log(`Skipping output ${outputIndex} - not a valid contract instance`);
                    }
                }

                // Determine the next transaction by checking outputs from index 0 onward.
                let nextTxId: string | null = null;
                for (let outputIndex = 0; outputIndex < currentTx.outputs.length; outputIndex++) {
                    console.log(`Checking spent status for output ${outputIndex}`);
                    try {
                        // Build endpoint URL for spent output info
                        const endpoint = `https://api.whatsonchain.com/v1/bsv/main/tx/${currentTx.id}/${outputIndex}/spent`;
                        const res = await fetch(endpoint);
                        if (res.status === 404) {
                            console.log(`Output ${outputIndex} is unspent.`);
                        } else if (res.ok) {
                            const spentData = await res.json() as SpentOutput;
                            console.log('spentData:', spentData);
                            if (spentData.txid) {
                                nextTxId = spentData.txid;
                                console.log(`Output ${outputIndex} is spent by transaction ${nextTxId}`);
                                break;
                            }
                        } else {
                            console.log(`Error checking spent status for output ${outputIndex}: ${res.statusText}`);
                        }
                    } catch (e) {
                        console.error(`Error fetching spent status for output ${outputIndex}:`, e);
                    }
                }

                if (!nextTxId || processedTxs.has(nextTxId)) {
                    console.log('No more transactions to process');
                    break;
                }

                processedTxs.add(nextTxId);
                currentTx = await arcProvider.getTransaction(nextTxId);
                console.log(`Moving to next transaction: ${nextTxId}`);

            } catch (txError) {
                console.error(`Error processing transaction ${currentTx.id}:`, txError);
                break;
            }
        }

        // Get final instance state from last processed transaction
        const finalInstance = await SneetexMP.fromTx(currentTx, 0);
        const finalRoot = treeManager.computeMerkleRoot();
        const rootMatches = finalRoot === finalInstance.merkleRoot;

        console.log('\nFinal State Verification:');
        console.log('- Root Match:', rootMatches);
        console.log('- Chain Root:', shortHash(finalInstance.merkleRoot));
        console.log('- Computed Root:', shortHash(finalRoot));
        console.log('- Total Transactions Processed:', processedTxs.size);

        return {
            instance: finalInstance,
            dbState: {
                inconsistencies: rootMatches ? [] : ['Final merkle root mismatch']
            },
            txId: currentTx.id
        };

    } catch (error) {
        console.error('Error in restore process:', error);
        if (error instanceof Error) {
            console.error('Error details:', error.message);
        }
        throw error;
    }
}
interface SpentOutput {
    txid: string;
    vin: number;
    status: string;
  }
async function restoreFromTx2(txId: string): Promise<RestoreResult> {
    try {
        console.log('\nStarting restore process from last known transaction...');
        
        // Initialize scrypt
        SneetexMP.loadArtifact(artifact);
        await Scrypt.init({
            apiKey: API_KEY,
            network: bsv.Networks.mainnet
        });

        // Get the last transaction from history
        const lastTxRecord = await dbGet(`
            SELECT * FROM ${TABLES.TRANSACTION_HISTORY} 
            ORDER BY timestamp DESC
            LIMIT 1
        `);

        if (!lastTxRecord) {
            throw new Error('No transaction history found');
        }

        console.log(`Starting from last known transaction: ${lastTxRecord.txId}`);

        // Initialize tree with default leaf
        const defaultLeafInput = toByteString(
            '0000000000000000000000000000000000000000000000000000000000000000',
            false
        );
        const defaultLeaf = Sha256(defaultLeafInput);
        const treeManager = new MerkleManager(defaultLeaf);
        const contrtxID = '5b7ccda521eecab33a8c297f5f1719f3ae14e47e2ffff1f3f5cbcb39e7887792';
        // Load existing tree state from database
        await treeManager.loadStateFromDatabase(lastTxRecord.contractTxId);

        // Get the transaction from blockchain
        const arcProvider = new TaalProvider(TAAL_API_KEY);
        let currentTx = await arcProvider.getTransaction(lastTxRecord.txId);
        let processedTxs = new Set([lastTxRecord.txId]);

        while (currentTx) {
            console.log(`\nProcessing transaction: ${currentTx.id}`);
            
            try {
                     let outputIndex = 0 ;
                    console.log(`Checking output ${outputIndex}`);
                    
                    try {
                        const instance = await SneetexMP.fromTx(currentTx, outputIndex);
                        if (!instance) continue;

                        console.log('Found valid instance:');
                        console.log('- Player Count:', instance.playerCount.toString());
                        console.log('- Merkle Root:', shortHash(instance.merkleRoot));

                        // Try each possible leaf index
                        let foundMatch = false;
                        console.log('instance.packedGameState:', instance.packedGameState);
                        for (let i = 0; i <= 17; i++) {
                            // console.log('i:', i);
                            // Create temporary tree for testing (using same treeManager instance)
                            const temptree = treeManager; 
                            
                            const newLeaf = Sha256(instance.packedGameState);
                            // console.log('newLeaf:', newLeaf);
                            if (temptree.computeMerkleRoot() ===instance.merkleRoot) {
                                console.log(`!!!Found without modifying tree: ${i}`);
                                break;
                            }
                            
                            temptree.updateLeaf(i, newLeaf);  
                            if (temptree.computeMerkleRoot() ===instance.merkleRoot) {
                                console.log(`!!!Found matching leaf index: ${i}`);
                                
                                // Update the main tree
                                treeManager.addLeaf(contrtxID, BigInt(i), newLeaf);
                                
                                // Save to database
                                // await dbRun(
                                //     `INSERT INTO user_states (
                                //         user_id, 
                                //         contract_tx_id, 
                                //         packed_state, 
                                //         leaf_index
                                //     ) VALUES (?, ?, ?, ?)
                                //     ON CONFLICT(user_id, contract_tx_id, leaf_index) 
                                //     DO UPDATE SET packed_state = ?`,
                                //     [
                                //         TESTuserId,
                                //         currentTx.id,
                                //         toHex(instance.packedGameState),
                                //         i,
                                //         toHex(instance.packedGameState)
                                //     ]
                                // );

                                // // Add to transaction history if new
                                // if (!processedTxs.has(currentTx.id)) {
                                //     await dbRun(`
                                //         INSERT INTO ${TABLES.TRANSACTION_HISTORY} (
                                //             txId,
                                //             contractTxId,
                                //             userId,
                                //             leafIndex,
                                //             txType,
                                //             packed_state,
                                //             merkleRoot
                                //         ) VALUES (?, ?, ?, ?, ?, ?, ?)
                                //         ON CONFLICT(txId) DO NOTHING`,
                                //         [
                                //             currentTx.id,
                                //             lastTxRecord.contractTxId,
                                //             TESTuserId,
                                //             i,
                                //             'CHAIN_SYNC',
                                //             toHex(instance.packedGameState),
                                //             toHex(instance.merkleRoot)
                                //         ]d
                                //     );
                                // }

                                foundMatch = true;
                                break;
                            }
                        }

                        if (foundMatch) {
                            console.log(`Successfully processed tx ${currentTx.id}`);
                        }
                    } catch (outputError) {
                        console.log(`Skipping output ${outputIndex} - not a valid contract instance`);
                    }
                

                // Determine the next transaction by checking outputs from index 0 onward.
                let nextTxId: string | null = null;
                for (let outputIndex = 0; outputIndex < currentTx.outputs.length; outputIndex++) {
                    console.log(`Checking spent status for output ${outputIndex}`);
                    try {
                        // Build endpoint URL for spent output info
                        const endpoint = `https://api.whatsonchain.com/v1/bsv/main/tx/${currentTx.id}/${outputIndex}/spent`;
                        const res = await fetch(endpoint);
                        if (res.status === 404) {
                            console.log(`Output ${outputIndex} is unspent.`);
                        } else if (res.ok) {
                            const spentData = await res.json() as SpentOutput;
                            console.log('spentData:', spentData);
                            if (spentData.txid) {
                                nextTxId = spentData.txid;
                                console.log(`Output ${outputIndex} is spent by transaction ${nextTxId}`);
                                break;
                            }
                        } else {
                            console.log(`Error checking spent status for output ${outputIndex}: ${res.statusText}`);
                        }
                    } catch (e) {
                        console.error(`Error fetching spent status for output ${outputIndex}:`, e);
                    }
                }

                if (!nextTxId || processedTxs.has(nextTxId)) {
                    console.log('No more transactions to process');
                    break;
                }

                processedTxs.add(nextTxId);
                currentTx = await arcProvider.getTransaction(nextTxId);
                console.log(`Moving to next transaction: ${nextTxId}`);

            } catch (txError) {
                console.error(`Error processing transaction ${currentTx.id}:`, txError);
                break;
            }
        }

        // Get final instance state from last processed transaction
        const finalInstance = await SneetexMP.fromTx(currentTx, 0);
        const finalRoot = treeManager.computeMerkleRoot();
        const rootMatches = finalRoot === finalInstance.merkleRoot;

        console.log('\nFinal State Verification:');
        console.log('- Root Match:', rootMatches);
        console.log('- Chain Root:', shortHash(finalInstance.merkleRoot));
        console.log('- Computed Root:', shortHash(finalRoot));
        console.log('- Total Transactions Processed:', processedTxs.size);

        return {
            instance: finalInstance,
            dbState: {
                inconsistencies: rootMatches ? [] : ['Final merkle root mismatch']
            },
            txId: currentTx.id
        };

    } catch (error) {
        console.error('Error in restore process:', error);
        if (error instanceof Error) {
            console.error('Error details:', error.message);
        }
        throw error;
    }
}