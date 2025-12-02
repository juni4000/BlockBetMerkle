import {
    bsv,
    ScryptProvider,
    TestWallet,
    ByteString,
    toByteString,
    hash256,
    hash160,
    PubKeyHash,
    PubKey,
    MethodCallOptions,
    Utils
} from 'scrypt-ts';
import { BlockBetPoolMerkle } from './contracts/BlockBetPoolMerkle';
import { MerkleManager } from './contracts/MerkleManager';

// Constants matching the contract
const MERKLE_TREE_DEPTH = 10;
const MAX_ENTRIES = 1000n;
const USER_DATA_SIZE = 35n;
const DEPOSIT_DATA_SIZE = 28n;

// Helper function to create deposit data (copied from test file)
function createDepositData(pubkeyHash: PubKeyHash, amount: bigint): ByteString {
    if (len(pubkeyHash) !== 20n) throw new Error("Invalid PubKeyHash length");
    const amountBytes = Utils.toLEUnsigned(amount, 8n); // 8 bytes for amount
    const depositData = pubkeyHash + amountBytes;
    if (len(depositData) !== DEPOSIT_DATA_SIZE) {
        throw new Error(`Generated depositData length ${len(depositData)} does not match expected ${DEPOSIT_DATA_SIZE}`);
    }
    return depositData;
}

// Length function for ByteString
function len(b: ByteString): bigint {
    return BigInt(b.length / 2);
}

async function main() {
    try {
        console.log('Loading BlockBetPoolMerkle contract...');
        await BlockBetPoolMerkle.loadArtifact();
        
        // Read the WIFs from the encoded strings
        console.log('Loading wallet WIFs...');
        const ownerWIF = Buffer.from("S3ppMUpTYmVFZUtOUHJFZ3hxREppVmpmZnQ3dm90c2NDNWlIRGVmNmdrQmNiQWs1UnlDaQ==", 'base64').toString('utf-8');
        const user1WIF = Buffer.from("TDExN1JFdFJZUlVkR0hzRFozekhmQkVVREtRRVhCS1hQVm1FZkZ0d2E0M0JoVTM5NmZ2cQ==", 'base64').toString('utf-8');
        
        // Create private keys from WIFs
        const ownerPrivateKey = bsv.PrivateKey.fromWIF(ownerWIF);
        const userPrivateKey = bsv.PrivateKey.fromWIF(user1WIF);
        
        // Set up provider with network configuration
        console.log('Setting up ScryptProvider...');
        const provider = new ScryptProvider({
            network: bsv.Networks.testnet
        });
        
        // Create wallets
        const ownerWallet = new TestWallet(ownerPrivateKey, provider);
        const userWallet = new TestWallet(userPrivateKey, provider);
        
        // Get public keys and hashes
        const ownerPublicKey = ownerPrivateKey.publicKey;
        const userPublicKey = userPrivateKey.publicKey;
        const ownerPubKeyHash = hash160(toByteString(ownerPublicKey.toString('hex'), true)) as PubKeyHash;
        const userPubKeyHash = hash160(toByteString(userPublicKey.toString('hex'), true)) as PubKeyHash;
        
        console.log('Owner pubkey hash:', ownerPubKeyHash);
        console.log('User pubkey hash:', userPubKeyHash);
        
        // Set up MerkleManager instances
        console.log('Setting up MerkleManager instances...');
        // Cast to any to bypass type issues between ByteString and Sha256
        const usersTreeManager = new MerkleManager(MERKLE_TREE_DEPTH, BlockBetPoolMerkle.EMPTY_USER_LEAF as any);
        const depositorsTreeManager = new MerkleManager(MERKLE_TREE_DEPTH, BlockBetPoolMerkle.EMPTY_DEPOSIT_LEAF as any);
        
        // Get initial roots
        const initialUsersRoot = usersTreeManager.computeMerkleRoot();
        const initialDepositorsRoot = depositorsTreeManager.computeMerkleRoot();
        
        console.log('Initial users root:', initialUsersRoot);
        console.log('Initial depositors root:', initialDepositorsRoot);
        
        // Create contract instance
        console.log('Creating BlockBetPoolMerkle instance...');
        const initialLastBlock = 840000n;
        const initialBank = 100000n;
        const initialLockedBank = 0n;
        const initialTotalDeposits = 0n;
        const initialActiveUsers = 0n;
        
        const instance = new BlockBetPoolMerkle(
            initialUsersRoot,
            initialDepositorsRoot,
            initialLastBlock,
            initialBank,
            initialLockedBank,
            initialTotalDeposits,
            initialActiveUsers,
            ownerPubKeyHash
        );
        
        // Connect wallet
        await instance.connect(ownerWallet);
        
        // Deploy contract
        console.log('Deploying contract...');
        const deployTx = await instance.deploy(1);
        console.log('Contract deployed successfully!');
        console.log('Transaction ID:', deployTx.id);
        
        // Test deposit functionality
        console.log('\n------- TESTING DEPOSIT FUNCTIONALITY -------');
        
        const depositAmount = 5n;
        const depositIndex = 0n; // First deposit slot
        
        // 1. Get proof for the empty slot before update
        console.log('Getting Merkle proof for empty deposit slot...');
        const emptySlotMerklePath = depositorsTreeManager.getMerkleProof(Number(depositIndex));
        
        // 2. Prepare new deposit data and calculate expected new root
        console.log('Preparing deposit data...');
        const newDepositData = createDepositData(userPubKeyHash, depositAmount);
        const newDepositLeaf = hash256(newDepositData);
        
        // In the test they cast to a type, we'll just use 'as any' here
        const expectedNewRoot = depositorsTreeManager.computeNewRoot(newDepositLeaf, emptySlotMerklePath as any, depositIndex);
        
        console.log('Expected new deposit root after transaction:', expectedNewRoot);
        
        // 3. Call the deposit method
        console.log('Calling deposit method...');
        
        try {
            // Prepare the call
            const callRes = await instance.methods.deposit(
                depositIndex,
                userPubKeyHash,
                depositAmount,
                emptySlotMerklePath as any, // Cast to expected type
                {
                    changeAddress: await userWallet.getDefaultAddress(),
                    // Other options as needed
                }
            );
            
            // Using tx builder with direct method call
            const tx = await callRes.tx();
            
            console.log('Deposit transaction successful!');
            console.log('Transaction ID:', tx.id);
            
            // Get the updated instance state (next state)
            const nextInstance = await instance.next();
            
            // Verify the state changes
            console.log('\nVerifying contract state changes:');
            console.log('New depositors root:', nextInstance.depositorsRoot);
            console.log('Expected root:', expectedNewRoot);
            console.log('Root matches expected:', nextInstance.depositorsRoot === expectedNewRoot);
            
            console.log('New bank balance:', nextInstance.bank);
            console.log('Expected bank balance:', instance.bank + depositAmount);
            console.log('Bank balance matches expected:', nextInstance.bank === instance.bank + depositAmount);
            
            console.log('New total deposits:', nextInstance.totalDeposits);
            console.log('Expected total deposits:', instance.totalDeposits + depositAmount);
            console.log('Total deposits matches expected:', nextInstance.totalDeposits === instance.totalDeposits + depositAmount);
            
            // Update our MerkleManager to match the on-chain state
            depositorsTreeManager.updateLeaf(Number(depositIndex), newDepositLeaf as any);
            
            if (
                nextInstance.depositorsRoot === expectedNewRoot &&
                nextInstance.bank === instance.bank + depositAmount &&
                nextInstance.totalDeposits === instance.totalDeposits + depositAmount
            ) {
                console.log('\n✅ TEST PASSED: Deposit functionality works correctly');
                return true;
            } else {
                console.log('\n❌ TEST FAILED: Contract state after deposit doesn\'t match expectations');
                return false;
            }
            
        } catch (error) {
            console.error('Error performing deposit:', error);
            return false;
        }
    } catch (error) {
        console.error('Test failed:', error);
        return false;
    }
}

// Run the test
main()
    .then(success => {
        console.log(success ? 'All tests completed successfully!' : 'Tests failed!');
        process.exit(success ? 0 : 1);
    })
    .catch(error => {
        console.error('Unhandled error:', error);
        process.exit(1);
    }); 