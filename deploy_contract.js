const fs = require('fs/promises');
const path = require('path');
const { ContractService } = require('./dist/services/contractService');

async function deployContract() {
    console.log('Starting contract deployment...');
    
    try {
        // Create a new ContractService instance
        const contractService = new ContractService();
        
        // Wait for initialization to complete
        await new Promise(resolve => setTimeout(resolve, 5000));
        
        // Check the state
        const state = await contractService.getState();
        console.log('Current state:', JSON.stringify(state, null, 2));
        
        // Force a new deployment if needed
        if (!state.currentUtxo) {
            console.log('No current UTXO found. Forcing deployment...');
            // This should trigger deployment in the service
            await contractService.handleDeposit(10);
        }
        
        console.log('Contract deployment process completed.');
    } catch (error) {
        console.error('Error during contract deployment:', error);
    }
}

// Run the function
deployContract(); 