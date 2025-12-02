const fs = require('fs');
const path = require('path');

// Paths
const STATE_FILE_PATH = path.join(__dirname, '../contract_state.json');
const BACKUP_FILE_PATH = path.join(__dirname, '../contract_state_backup_' + Date.now() + '.json');

// Main function
async function resetContractState() {
    console.log('Creating a backup of the current contract state...');
    
    try {
        // Read the current state file
        const stateData = await fs.promises.readFile(STATE_FILE_PATH, 'utf8');
        const state = JSON.parse(stateData);
        
        // Create a backup
        await fs.promises.writeFile(BACKUP_FILE_PATH, stateData);
        console.log(`Backup created at: ${BACKUP_FILE_PATH}`);
        
        // Remove the UTXO information but keep the state properties
        console.log('Removing stale UTXO information...');
        delete state.contractUtxo;
        
        // Write the modified state back to the file
        await fs.promises.writeFile(STATE_FILE_PATH, JSON.stringify(state, null, 2));
        console.log('Contract state updated. The UTXO information has been removed.');
        console.log('On next server start, a new contract instance will need to be deployed.');
        
    } catch (error) {
        console.error('Error resetting contract state:', error);
    }
}

// Run the function
resetContractState(); 