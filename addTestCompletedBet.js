// Script to add a test completed bet to contract_state.json
const fs = require('fs');
const path = require('path');

// Path to the contract state file
const stateFilePath = path.join(__dirname, 'contract_state.json');

// Read the current contract state
fs.readFile(stateFilePath, 'utf8', (err, data) => {
  if (err) {
    console.error('Error reading contract state file:', err);
    return;
  }

  try {
    // Parse the contract state
    const state = JSON.parse(data);

    // Create a sample completed bet
    const sampleCompletedBet = [
      "e5f8a2d7c6b9a1e3d7c6b9a1e3d7c6b9a1e3d7c6b9a1e3d7c6b9a1e3d7c6b9a1",
      {
        "txId": "e5f8a2d7c6b9a1e3d7c6b9a1e3d7c6b9a1e3d7c6b9a1e3d7c6b9a1e3d7c6b9a1",
        "userIndex": 3,
        "amount": "5",
        "targetBlock": "892390",
        "multiplierIndex": 2,
        "outcome": "win",
        "randomNumber": "4281",
        "payout": "12.5",
        "timestamp": Date.now()
      }
    ];

    // Add the sample completed bet to the state
    state.completedBets = [sampleCompletedBet];

    // Write the updated state back to the file
    fs.writeFile(stateFilePath, JSON.stringify(state, null, 2), (writeErr) => {
      if (writeErr) {
        console.error('Error writing contract state file:', writeErr);
        return;
      }
      console.log('Successfully added sample completed bet to contract state');
    });
  } catch (parseErr) {
    console.error('Error parsing contract state JSON:', parseErr);
  }
}); 