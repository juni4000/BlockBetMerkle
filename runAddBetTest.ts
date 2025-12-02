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
    Utils
} from 'scrypt-ts';
import { BlockBetPoolMerkle } from './contracts/BlockBetPoolMerkle';
import { MerkleManager } from './contracts/MerkleManager';
import { BlockHeader } from 'scrypt-ts-lib';

// Constants matching the contract
const MERKLE_TREE_DEPTH = 10;
const MAX_ENTRIES = 1000n;
const USER_DATA_SIZE = 35n;
const DEPOSIT_DATA_SIZE = 28n;

// Helper function to create user bet data (copied from test file)
function createUserData(
    pubkeyHash: PubKeyHash,
    amount: bigint,
    targetBlock: bigint,
    multiplierIndex: bigint
): ByteString {
    if (len(pubkeyHash) !== 20n) throw new Error("Invalid PubKeyHash length");
    if (multiplierIndex >= 16n) throw new Error("Invalid multiplier index");

    const amountBytes = Utils.toLEUnsigned(amount, 8n); // 8 bytes for amount
    const targetBlockBytes = Utils.toLEUnsigned(targetBlock, 4n); // 4 bytes for target block
    const emptyByte = toByteString('00'); // 1 empty byte
    const multiplierIndexBytes = Utils.toLEUnsigned(multiplierIndex, 2n); // 2 bytes for multiplier index

    const userData = pubkeyHash + amountBytes + targetBlockBytes + emptyByte + multiplierIndexBytes;
    if (len(userData) !== USER_DATA_SIZE) {
        throw new Error(`Generated userData length ${len(userData)} does not match expected ${USER_DATA_SIZE}`);
    }
    return userData;
}

// Helper function to create mock BlockHeader
function mockBlockHeader(height: bigint, prevBlockHashHex?: string, merkleRootHex?: string, time?: bigint, bits?: string, nonce?: bigint): BlockHeader {
    return {
        version: toByteString('01000000', true),
        prevBlockHash: prevBlockHashHex ? hash256(toByteString(prevBlockHashHex)) : hash256(toByteString('00'.repeat(32))),
        merkleRoot: merkleRootHex ? hash256(toByteString(merkleRootHex)) : hash256(toByteString('00'.repeat(32))),
        time: time ?? height, // Use height as time if not provided
        bits: bits ? toByteString(bits) : toByteString('1d00ffff'), // Example difficulty bits
        nonce: nonce ?? 0n,
    }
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
        
        // Test add_bet functionality
        console.log('\n------- TESTING ADD_BET FUNCTIONALITY -------');
        
        const betAmount = 1000n;
        const userIndex = 0n; // First user slot
        const targetBlockHeight = initialLastBlock + 5n;
        const multiplierIndex = 0n; // Corresponds to 2n multiplier
        const currentBlockHeight = initialLastBlock + 1n;
        
        // 1. Get proof for the empty user slot
        console.log('Getting Merkle proof for empty user slot...');
        const emptySlotMerklePath = usersTreeManager.getMerkleProof(Number(userIndex));
        
        // 2. Create current block header
        console.log('Creating current block header...');
        const currentBlockHeader = mockBlockHeader(currentBlockHeight, undefined, undefined, currentBlockHeight);
        
        // 3. Prepare the user bet data
        console.log('Preparing bet data...');
        const newUserBetData = createUserData(userPubKeyHash, betAmount, targetBlockHeight, multiplierIndex);
        const newUserLeaf = hash256(newUserBetData);
        
        // Calculate expected new root
        const expectedNewRoot = usersTreeManager.computeNewRoot(newUserLeaf, emptySlotMerklePath as any, userIndex);
        console.log('Expected new user root after transaction:', expectedNewRoot);
        
        // 4. Call the add_bet method
        console.log('Calling add_bet method...');
        
        try {
            // Prepare the call
            const callRes = await instance.methods.add_bet(
                userIndex,
                newUserBetData,
                emptySlotMerklePath as any,
                currentBlockHeader,
                {
                    changeAddress: await userWallet.getDefaultAddress(),
                }
            );
            
            // Execute the transaction
            const tx = await callRes.method.execute();
            console.log('Add bet transaction successful!');
            console.log('Transaction ID:', tx.id);
            
            // Get the updated instance state
            const nextInstance = await instance.latest();
            
            // Calculate expected contract state changes
            const fee = betAmount / 100n;
            const betAmountNet = betAmount - fee;
            
            // Verify the state changes
            console.log('\nVerifying contract state changes:');
            console.log('New users root:', nextInstance.usersRoot);
            console.log('Expected root:', expectedNewRoot);
            console.log('Root matches expected:', nextInstance.usersRoot === expectedNewRoot);
            
            console.log('New bank balance:', nextInstance.bank);
            console.log('Expected bank balance:', instance.bank + fee);
            console.log('Bank balance matches expected:', nextInstance.bank === instance.bank + fee);
            
            console.log('New locked bank:', nextInstance.lockedBank);
            console.log('Expected locked bank:', instance.lockedBank + betAmountNet);
            console.log('Locked bank matches expected:', nextInstance.lockedBank === instance.lockedBank + betAmountNet);
            
            console.log('New active users:', nextInstance.activeUsers);
            console.log('Expected active users:', instance.activeUsers + 1n);
            console.log('Active users matches expected:', nextInstance.activeUsers === instance.activeUsers + 1n);
            
            console.log('New last block:', nextInstance.lastBlock);
            console.log('Expected last block:', targetBlockHeight > instance.lastBlock ? targetBlockHeight : instance.lastBlock);
            console.log('Last block matches expected:', nextInstance.lastBlock === (targetBlockHeight > instance.lastBlock ? targetBlockHeight : instance.lastBlock));
            
            // Update our MerkleManager to match the on-chain state
            usersTreeManager.updateLeaf(Number(userIndex), newUserLeaf as any);
            
            if (
                nextInstance.usersRoot === expectedNewRoot &&
                nextInstance.bank === instance.bank + fee &&
                nextInstance.lockedBank === instance.lockedBank + betAmountNet &&
                nextInstance.activeUsers === instance.activeUsers + 1n &&
                nextInstance.lastBlock === (targetBlockHeight > instance.lastBlock ? targetBlockHeight : instance.lastBlock)
            ) {
                console.log('\n✅ TEST PASSED: Add bet functionality works correctly');
                return true;
            } else {
                console.log('\n❌ TEST FAILED: Contract state after add_bet doesn\'t match expectations');
                return false;
            }
            
        } catch (error) {
            console.error('Error performing add_bet:', error);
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