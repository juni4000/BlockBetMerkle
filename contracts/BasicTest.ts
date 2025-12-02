import { expect } from 'chai';
import { 
    bsv, 
    TestWallet, 
    DefaultProvider,
    ByteString, 
    toByteString, 
    hash256,
    hash160,
    PubKeyHash
} from 'scrypt-ts';
import { BlockBetPoolMerkle } from './BlockBetPoolMerkle';
import { MerkleManager } from './MerkleManager';

// Constants
const MERKLE_TREE_DEPTH = 10;

describe('BlockBetPoolMerkle Basic Test', () => {
    let instance: BlockBetPoolMerkle;
    let wallet: TestWallet;
    let usersTreeManager: MerkleManager;
    let depositorsTreeManager: MerkleManager;

    before(async () => {
        // Load the contract
        await BlockBetPoolMerkle.loadArtifact();

        // Create wallet with provider
        const privateKey = bsv.PrivateKey.fromRandom('testnet');
        const provider = new DefaultProvider();
        wallet = new TestWallet(privateKey, provider);
        
        try {
            // We need to cast ByteString to any to work around the type incompatibility
            const emptyUserLeaf = BlockBetPoolMerkle.EMPTY_USER_LEAF as any;
            const emptyDepositLeaf = BlockBetPoolMerkle.EMPTY_DEPOSIT_LEAF as any;
            
            // Initialize Merkle managers
            usersTreeManager = new MerkleManager(MERKLE_TREE_DEPTH, emptyUserLeaf);
            depositorsTreeManager = new MerkleManager(MERKLE_TREE_DEPTH, emptyDepositLeaf);
            
            // Get initial empty roots
            const initialUsersRoot = usersTreeManager.computeMerkleRoot();
            const initialDepositorsRoot = depositorsTreeManager.computeMerkleRoot();
            
            // Get the owner's public key hash
            const pubKeyHex = privateKey.publicKey.toString();
            const ownerPubKeyHash = hash160(toByteString(pubKeyHex, true)) as PubKeyHash;
            
            // Create instance
            instance = new BlockBetPoolMerkle(
                initialUsersRoot,
                initialDepositorsRoot,
                840000n, // Initial lastBlock
                100000n, // Initial bank
                0n,      // Initial lockedBank
                0n,      // Initial totalDeposits
                0n,      // Initial activeUsers
                ownerPubKeyHash // Owner
            );
            
            // Connect wallet
            await instance.connect(wallet);
            
            console.log('Contract instance created successfully');
        } catch (error) {
            console.error('Setup error:', error);
            throw error;
        }
    });

    it('should have correct initial state', () => {
        expect(instance).to.not.be.undefined;
        expect(instance.bank).to.equal(100000n);
        expect(instance.lockedBank).to.equal(0n);
        expect(instance.activeUsers).to.equal(0n);
    });
}); 