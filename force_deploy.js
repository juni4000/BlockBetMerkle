const axios = require('axios');

async function forceDeployAndAddBet() {
    try {
        // First, check current state
        console.log('Checking current state...');
        const stateResponse = await axios.get('http://localhost:3000/api/state');
        console.log('Current state:', JSON.stringify(stateResponse.data, null, 2));
        
        // Try to make a deposit to trigger contract deployment
        console.log('\nMaking a deposit to trigger contract deployment...');
        try {
            const depositResponse = await axios.post('http://localhost:3000/api/deposit', {
                amount: 5
            });
            console.log('Deposit response:', JSON.stringify(depositResponse.data, null, 2));
        } catch (error) {
            console.error('Error making deposit:', error.response?.data || error.message);
        }
        
        // Check state again after deployment attempt
        console.log('\nChecking state after deployment...');
        const newStateResponse = await axios.get('http://localhost:3000/api/state');
        console.log('New state:', JSON.stringify(newStateResponse.data, null, 2));
        
        // Now try to add a bet
        if (newStateResponse.data.currentUtxo) {
            console.log('\nAdding a bet...');
            try {
                const betResponse = await axios.post('http://localhost:3000/api/add-bet', {
                    amount: 1,
                    targetBlockOffset: 3,
                    multiplierIndex: 0
                });
                console.log('Bet response:', JSON.stringify(betResponse.data, null, 2));
            } catch (error) {
                console.error('Error adding bet:', error.response?.data || error.message);
            }
        } else {
            console.log('\nSkipping add-bet since contract is not deployed yet');
        }
        
    } catch (error) {
        console.error('Error in force deploy script:', error.message);
    }
}

// Run the function
forceDeployAndAddBet(); 