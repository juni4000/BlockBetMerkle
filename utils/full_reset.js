const fs = require('fs');
const path = require('path');

// Paths
const STATE_FILE_PATH = path.join(__dirname, '../contract_state.json');
const BACKUP_FILE_PATH = path.join(__dirname, '../contract_state_backup_' + Date.now() + '.json');

// Create a completely fresh state
async function fullResetContractState() {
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
        // Hard-code these to avoid requiring the import
        const DEFAULT_EMPTY_USER_LEAF = "65994c0b3bf5df39d8fd148bfa143726895f65fc6def81443a4d866cadcc880c";
        const DEFAULT_EMPTY_DEPOSIT_LEAF = "fa8d7a91f191b71d0e4e17a14bc1ee88ddc603f7fefd613ac924bb7db6958e32";
        const MERKLE_TREE_DEPTH = 10;
        const MAX_ENTRIES = 1000;
        
        // Create a function to generate a fresh Merkle tree state
        function createFreshMerkleState(emptyLeafHash) {
            const nodeCount = Math.pow(2, MERKLE_TREE_DEPTH) - 1; // Total nodes in a complete tree
            const leaves = Math.pow(2, MERKLE_TREE_DEPTH - 1); // Bottom level of the tree
            
            // Initialize arrays for the tree nodes and the current tree (flat array representation)
            const nodes = [];
            const tree = new Array(nodeCount).fill(emptyLeafHash);
            
            // For each leaf, set the value to the empty leaf hash
            for (let i = 0; i < leaves; i++) {
                nodes.push({
                    index: i,
                    hash: emptyLeafHash
                });
            }
            
            return {
                treeDepth: MERKLE_TREE_DEPTH,
                emptyLeafHash: emptyLeafHash,
                nodes: nodes,
                tree: tree,
                rootIndex: 0 // Root is at index 0 in a top-down tree representation
            };
        }
        
        // Create a completely fresh state with empty trees
        const freshState = {
            stateProps: {
                usersRoot: DEFAULT_EMPTY_USER_LEAF,
                depositorsRoot: DEFAULT_EMPTY_DEPOSIT_LEAF,
                lastBlock: "892509",  // Start at a recent block
                bank: "0",
                lockedBank: "0",
                totalDeposits: "0",
                activeUsers: "0",
                owner: "9b551faea5c07b1c4ce7313790ca8c30dab81929" // Keep the original owner
            },
            // No UTXO information - will trigger deployment
            contractUtxo: null,
            // Fresh Merkle tree states
            usersTreeState: createFreshMerkleState(DEFAULT_EMPTY_USER_LEAF),
            depositorsTreeState: createFreshMerkleState(DEFAULT_EMPTY_DEPOSIT_LEAF),
            // Empty maps
            activeBets: [],
            activeDeposits: [],
            completedBets: [],
            depositHistory: [],
            withdrawalHistory: []
        };
        
        // Write the fresh state to the file
        fs.writeFileSync(STATE_FILE_PATH, JSON.stringify(freshState, null, 2));
        console.log('Contract state completely reset with fresh empty state.');
        console.log('On next server start, a new contract instance will need to be deployed.');
        
    } catch (error) {
        console.error('Error resetting contract state:', error);
    }
}

// Run the function
fullResetContractState(); 