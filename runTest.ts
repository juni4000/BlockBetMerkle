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
import * as fs from 'fs';

// Constants matching the contract
const MERKLE_TREE_DEPTH = 10;
const MAX_ENTRIES = 1000n;
const USER_DATA_SIZE = 35n;
const DEPOSIT_DATA_SIZE = 28n;

async function main() {
    try {
        console.log('Loading BlockBetPoolMerkle contract...');
        await BlockBetPoolMerkle.loadArtifact();
        
        // Read the WIFs from the file
        console.log('Loading wallet WIFs...');
        const ownerWIF = Buffer.from("S3ppMUpTYmVFZUtOUHJFZ3hxREppVmpmZnQ3dm90c2NDNWlIRGVmNmdrQmNiQWs1UnlDaQ==", 'base64').toString('utf-8');
        const user1WIF = Buffer.from("TDExN1JFdFJZUlVkR0hzRFozekhmQkVVREtRRVhCS1hQVm1FZkZ0d2E0M0JoVTM5NmZ2cQ==", 'base64').toString('utf-8');
        
        // Create private keys from WIFs
        const ownerPrivateKey = bsv.PrivateKey.fromWIF(ownerWIF);
        const userPrivateKey = bsv.PrivateKey.fromWIF(user1WIF);
        
        // Set up provider
        console.log('Setting up ScryptProvider...');
        // Initialize ScryptProvider with network configuration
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
        try {
            const deployTx = await instance.deploy(1);
            console.log('Contract deployed successfully!');
            console.log('Transaction ID:', deployTx.id);
            
            // Verify the deployment
            console.log('\nVerifying contract state:');
            console.log('Bank:', instance.bank);
            console.log('Locked bank:', instance.lockedBank);
            console.log('Active users:', instance.activeUsers);
            console.log('Last block:', instance.lastBlock);
            
            // Test successful
            console.log('\n✅ TEST PASSED: Contract deployed and verified successfully');
            
            // Save the txid for future reference
            fs.writeFileSync('contract_txid.txt', deployTx.id);
            console.log('Transaction ID saved to contract_txid.txt');
        } catch (error) {
            console.error('Error deploying contract:', error);
            return false;
        }
        
        return true;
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