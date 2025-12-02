const fs = require('fs');
const path = require('path');

// Paths
const STATE_FILE_PATH = path.join(__dirname, '../contract_state.json');
const BACKUP_FILE_PATH = path.join(__dirname, '../contract_state_backup_' + Date.now() + '.json');

// Create a completely fresh state
async function fixedResetContractState() {
    console.log('Creating a backup of the current contract state...');
    
    try {
        // Read the current state file if it exists
        if (fs.existsSync(STATE_FILE_PATH)) {
            const stateData = fs.readFileSync(STATE_FILE_PATH, 'utf8');
            // Create a backup
            fs.writeFileSync(BACKUP_FILE_PATH, stateData);
            console.log(`Backup created at: ${BACKUP_FILE_PATH}`);
        }
        
        // Import the BlockBetPoolMerkle default constants
        const DEFAULT_EMPTY_USER_LEAF = "65994c0b3bf5df39d8fd148bfa143726895f65fc6def81443a4d866cadcc880c";
        const DEFAULT_EMPTY_DEPOSIT_LEAF = "fa8d7a91f191b71d0e4e17a14bc1ee88ddc603f7fefd613ac924bb7db6958e32";
        const MERKLE_TREE_DEPTH = 10;
        const MAX_ENTRIES = 1024; // 2^10
        
        // Create a proper formatted Merkle tree state
        function createMerkleState(emptyLeafHash) {
            // Initialize a tree with the correct format expected by MerkleManager.fromDumpedState()
            
            // Create array of node objects with proper structure
            const nodes = [];
            for (let i = 0; i < MAX_ENTRIES; i++) {
                nodes.push({
                    index: i,
                    hash: emptyLeafHash
                });
            }
            
            // Create an array representing the tree (length should be 2*MAX_ENTRIES - 1)
            const treeSize = 2 * MAX_ENTRIES - 1;
            const tree = new Array(treeSize).fill(emptyLeafHash);
            
            return {
                treeDepth: MERKLE_TREE_DEPTH,
                emptyLeafHash: emptyLeafHash,
                nodes: nodes,
                tree: tree,
                rootIndex: 0
            };
        }
        
        // Create a completely fresh state with empty trees
        const freshState = {
            stateProps: {
                usersRoot: DEFAULT_EMPTY_USER_LEAF,
                depositorsRoot: DEFAULT_EMPTY_DEPOSIT_LEAF,
                lastBlock: "892510",  // Current block
                bank: "0",
                lockedBank: "0",
                totalDeposits: "0",
                activeUsers: "0",
                owner: "9b551faea5c07b1c4ce7313790ca8c30dab81929" // Keep the original owner
            },
            // No UTXO information - will trigger deployment
            contractUtxo: null,
            // Fresh Merkle tree states with correct format
            usersTreeState: createMerkleState(DEFAULT_EMPTY_USER_LEAF),
            depositorsTreeState: createMerkleState(DEFAULT_EMPTY_DEPOSIT_LEAF),
            // Empty arrays (not maps)
            activeBets: [],
            activeDeposits: [],
            completedBets: [],
            depositHistory: [],
            withdrawalHistory: []
        };
        
        // Write the fresh state to the file
        fs.writeFileSync(STATE_FILE_PATH, JSON.stringify(freshState, null, 2));
        console.log('Contract state completely reset with correct Merkle tree format.');
        console.log('On next server start, a new contract instance will need to be deployed.');
        
    } catch (error) {
        console.error('Error resetting contract state:', error);
    }
}

// Run the function
fixedResetContractState(); 