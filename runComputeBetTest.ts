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
    Utils,
    slice
} from 'scrypt-ts';
import { BlockBetPoolMerkle } from './contracts/BlockBetPoolMerkle';
import { MerkleManager } from './contracts/MerkleManager';
import { BlockHeader } from 'scrypt-ts-lib';

// Constants matching the contract
const MERKLE_TREE_DEPTH = 10;
const MAX_ENTRIES = 1000n;
const USER_DATA_SIZE = 35n;
const DEPOSIT_DATA_SIZE = 28n;

// Helper function to create user bet data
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
        
        // Add a bet first to be able to test compute_bet
        console.log('\n------- SETTING UP A BET -------');
        const betAmount = 1000n;
        const userIndex = 0n; // First user slot
        const targetBlockHeight = initialLastBlock + 5n;
        const multiplierIndex = 0n; // Corresponds to 2n multiplier
        const multiplier = BlockBetPoolMerkle.allowedMultipliers[Number(multiplierIndex)]; // 2n
        const currentBlockHeight = initialLastBlock + 1n;
        
        // Get proof for the empty user slot
        console.log('Getting Merkle proof for empty user slot...');
        const emptySlotMerklePath = usersTreeManager.getMerkleProof(Number(userIndex));
        
        // Create current block header
        console.log('Creating current block header...');
        const currentBlockHeader = mockBlockHeader(currentBlockHeight, undefined, undefined, currentBlockHeight);
        
        // Prepare the user bet data
        console.log('Preparing bet data...');
        const newUserBetData = createUserData(userPubKeyHash, betAmount, targetBlockHeight, multiplierIndex);
        const newUserLeaf = hash256(newUserBetData);
        
        // Add the bet to the contract
        console.log('Adding bet to contract...');
        try {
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
            const tx = await callRes.tx;
            console.log('Add bet transaction successful!');
            console.log('Transaction ID:', tx.id);
            
            // Update the instance and the MerkleManager
            const nextInstance = instance;
            usersTreeManager.updateLeaf(Number(userIndex), newUserLeaf as any);
            
            // Save the bet amount data for later use in compute_bet
            const fee = betAmount / 100n;
            const betAmountNet = betAmount - fee;
            
            console.log('Bet added successfully, preparing to test compute_bet...');
            
            // Get the Merkle proof for the existing bet
            const userMerklePath = usersTreeManager.getMerkleProof(Number(userIndex));
            
            // Test WIN scenario
            console.log('\n------- TESTING COMPUTE_BET FUNCTIONALITY - WIN SCENARIO -------');
            
            // Craft a win merkle root for the target block
            // We need hash(merkleRoot) % multiplier == 0 for a win
            const winMerkleRootHex = '0000000000000000000000000000000000000000000000000000000000000002'; // Last byte ensures hash%2 == 0
            const targetBlockHeaderWin = mockBlockHeader(targetBlockHeight, undefined, winMerkleRootHex, targetBlockHeight);
            
            // Verify the win condition off-chain
            const blockHashWin = hash256(targetBlockHeaderWin.merkleRoot);
            const hashSliceWin = slice(blockHashWin, len(blockHashWin) - 8n);
            const randomNumberWin = Utils.fromLEUnsigned(hashSliceWin);
            console.log('Random number for win:', randomNumberWin.toString());
            console.log('Modulo calculation:', `${randomNumberWin} % ${multiplier} = ${randomNumberWin % multiplier}`);
            console.log('Should be a win:', randomNumberWin % multiplier === 0n);
            
            // Calculate expected new root (empty leaf)
            const expectedNewRootWin = usersTreeManager.computeNewRoot(BlockBetPoolMerkle.EMPTY_USER_LEAF as any, userMerklePath as any, userIndex);
            
            try {
                // Call compute_bet for the WIN scenario
                const callResWin = await instance.methods.compute_bet(
                    userIndex,
                    newUserBetData,
                    userMerklePath as any,
                    targetBlockHeaderWin,
                    {
                        changeAddress: await ownerWallet.getDefaultAddress(),
                    }
                );
                
                // Execute the transaction
                const txWin = await callResWin.tx;
                console.log('Compute bet (WIN) transaction successful!');
                console.log('Transaction ID:', txWin.id);
                
                // Calculate expected payout details
                const fullPayout = betAmountNet * multiplier;
                const ownerFee = fullPayout / 100n;
                const userPayout = fullPayout - ownerFee;
                const requiredFromBank = userPayout - betAmountNet;
                
                // Get updated instance state
                const nextInstanceWin = instance;
                
                // Verify the state changes
                console.log('\nVerifying WIN scenario contract state changes:');
                console.log('New users root:', nextInstanceWin.usersRoot);
                console.log('Expected root:', expectedNewRootWin);
                console.log('Root matches expected:', nextInstanceWin.usersRoot === expectedNewRootWin);
                
                console.log('New bank balance:', nextInstanceWin.bank);
                console.log('Expected bank balance:', initialBank + fee - requiredFromBank); // Original bank + fee - required payout
                console.log('Bank balance matches expected:', nextInstanceWin.bank === initialBank + fee - requiredFromBank);
                
                console.log('New locked bank:', nextInstanceWin.lockedBank);
                console.log('Expected locked bank:', initialLockedBank); // Should be 0 again
                console.log('Locked bank matches expected:', nextInstanceWin.lockedBank === initialLockedBank);
                
                console.log('New active users:', nextInstanceWin.activeUsers);
                console.log('Expected active users:', initialActiveUsers); // Back to 0
                console.log('Active users matches expected:', nextInstanceWin.activeUsers === initialActiveUsers);
                
                // Check transaction outputs for user and owner payments (can't easily verify in this setup)
                
                if (
                    nextInstanceWin.usersRoot === expectedNewRootWin &&
                    nextInstanceWin.bank === initialBank + fee - requiredFromBank &&
                    nextInstanceWin.lockedBank === initialLockedBank &&
                    nextInstanceWin.activeUsers === initialActiveUsers
                ) {
                    console.log('\n✅ TEST PASSED: Compute bet WIN scenario works correctly');
                } else {
                    console.log('\n❌ TEST FAILED: Contract state after compute_bet WIN doesn\'t match expectations');
                    return false;
                }
                
                // Reset state for loss test
                console.log('\n------- RESETTING STATE FOR LOSS TEST -------');
                
                // We need to add another bet for testing the LOSS scenario
                const userIndexLoss = 1n; // Use a different index
                const emptySlotMerklePathLoss = usersTreeManager.getMerkleProof(Number(userIndexLoss));
                
                // Add another bet
                const betAmountLoss = 1500n;
                const targetBlockHeightLoss = initialLastBlock + 6n;
                const multiplierIndexLoss = 1n; // Corresponds to 3n multiplier
                const multiplierLoss = BlockBetPoolMerkle.allowedMultipliers[Number(multiplierIndexLoss)]; // 3n
                
                const userBetDataLoss = createUserData(userPubKeyHash, betAmountLoss, targetBlockHeightLoss, multiplierIndexLoss);
                const userLeafLoss = hash256(userBetDataLoss);
                
                // Add the bet
                const addBetResLoss = await instance.methods.add_bet(
                    userIndexLoss,
                    userBetDataLoss,
                    emptySlotMerklePathLoss as any,
                    currentBlockHeader,
                    {
                        changeAddress: await ownerWallet.getDefaultAddress(),
                    }
                );
                
                // Execute transaction
                const addBetTxLoss = await addBetResLoss.tx;
                console.log('Add bet for LOSS test successful!');
                
                // Update MerkleManager
                usersTreeManager.updateLeaf(Number(userIndexLoss), userLeafLoss as any);
                
                // Test LOSS scenario
                console.log('\n------- TESTING COMPUTE_BET FUNCTIONALITY - LOSS SCENARIO -------');
                
                // Get the Merkle proof for the existing bet
                const userMerklePathLoss = usersTreeManager.getMerkleProof(Number(userIndexLoss));
                
                // Craft a loss merkle root for the target block
                // We need hash(merkleRoot) % multiplier != 0 for a loss
                const lossMerkleRootHex = '0000000000000000000000000000000000000000000000000000000000000001'; // Last byte ensures hash%3 != 0
                const targetBlockHeaderLoss = mockBlockHeader(targetBlockHeightLoss, undefined, lossMerkleRootHex, targetBlockHeightLoss);
                
                // Verify the loss condition off-chain
                const blockHashLoss = hash256(targetBlockHeaderLoss.merkleRoot);
                const hashSliceLoss = slice(blockHashLoss, len(blockHashLoss) - 8n);
                const randomNumberLoss = Utils.fromLEUnsigned(hashSliceLoss);
                console.log('Random number for loss:', randomNumberLoss.toString());
                console.log('Modulo calculation:', `${randomNumberLoss} % ${multiplierLoss} = ${randomNumberLoss % multiplierLoss}`);
                console.log('Should be a loss:', randomNumberLoss % multiplierLoss !== 0n);
                
                // Calculate loss fee and net amount
                const feeLoss = betAmountLoss / 100n;
                const betAmountNetLoss = betAmountLoss - feeLoss;
                
                // Calculate expected new root (empty leaf)
                const expectedNewRootLoss = usersTreeManager.computeNewRoot(BlockBetPoolMerkle.EMPTY_USER_LEAF as any, userMerklePathLoss as any, userIndexLoss);
                
                // Call compute_bet for the LOSS scenario
                const callResLoss = await instance.methods.compute_bet(
                    userIndexLoss,
                    userBetDataLoss,
                    userMerklePathLoss as any,
                    targetBlockHeaderLoss,
                    {
                        changeAddress: await ownerWallet.getDefaultAddress(),
                    }
                );
                
                // Execute the transaction
                const txLoss = await callResLoss.tx;
                console.log('Compute bet (LOSS) transaction successful!');
                console.log('Transaction ID:', txLoss.id);
                
                // Get updated instance state
                const nextInstanceLoss = instance;
                
                // Current bank before loss computation - the bank after WIN scenario plus the new bet's fee
                const currentBank = nextInstanceWin.bank + feeLoss;
                // Current locked bank - betAmountNetLoss from the new bet
                const currentLockedBank = nextInstanceWin.lockedBank + betAmountNetLoss;
                
                // Verify the state changes
                console.log('\nVerifying LOSS scenario contract state changes:');
                console.log('New users root:', nextInstanceLoss.usersRoot);
                console.log('Expected root:', expectedNewRootLoss);
                console.log('Root matches expected:', nextInstanceLoss.usersRoot === expectedNewRootLoss);
                
                console.log('New bank balance:', nextInstanceLoss.bank);
                console.log('Expected bank balance:', currentBank + betAmountNetLoss); // Bank gains the bet amount
                console.log('Bank balance matches expected:', nextInstanceLoss.bank === currentBank + betAmountNetLoss);
                
                console.log('New locked bank:', nextInstanceLoss.lockedBank);
                console.log('Expected locked bank:', currentLockedBank - betAmountNetLoss); // Should release the locked amount
                console.log('Locked bank matches expected:', nextInstanceLoss.lockedBank === currentLockedBank - betAmountNetLoss);
                
                console.log('New active users:', nextInstanceLoss.activeUsers);
                console.log('Expected active users:', nextInstanceWin.activeUsers - 1n); // Decrease by 1
                console.log('Active users matches expected:', nextInstanceLoss.activeUsers === nextInstanceWin.activeUsers - 1n);
                
                if (
                    nextInstanceLoss.usersRoot === expectedNewRootLoss &&
                    nextInstanceLoss.bank === currentBank + betAmountNetLoss &&
                    nextInstanceLoss.lockedBank === currentLockedBank - betAmountNetLoss &&
                    nextInstanceLoss.activeUsers === nextInstanceWin.activeUsers - 1n
                ) {
                    console.log('\n✅ TEST PASSED: Compute bet LOSS scenario works correctly');
                    return true;
                } else {
                    console.log('\n❌ TEST FAILED: Contract state after compute_bet LOSS doesn\'t match expectations');
                    return false;
                }
                
            } catch (error) {
                console.error('Error in compute_bet WIN test:', error);
                return false;
            }
            
        } catch (error) {
            console.error('Error setting up bet for compute_bet test:', error);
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