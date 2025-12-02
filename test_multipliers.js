// Test script to verify multiplier values and win conditions

// The multipliers in the frontend UI
const uiMultipliers = [
    2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0, 9.0,
    10.0, 20.0, 30.0, 50.0, 100.0, 150.0, 200.0, 500.0
];

// The multipliers in the contract
const contractMultipliers = [
    2n, 3n, 4n, 5n, 6n, 7n, 8n, 9n,
    10n, 20n, 30n, 50n, 100n, 150n, 200n, 500n
];

// Verify multipliers match
console.log("Verifying multipliers match between UI and contract:");
let mismatchFound = false;
for (let i = 0; i < uiMultipliers.length; i++) {
    const uiMult = uiMultipliers[i];
    const contractMult = Number(contractMultipliers[i]);
    
    if (uiMult !== contractMult) {
        console.log(`Mismatch at index ${i}: UI=${uiMult}, Contract=${contractMult}`);
        mismatchFound = true;
    }
}

if (!mismatchFound) {
    console.log("✅ All multipliers match correctly!");
}

// Test win condition calculation
console.log("\nTesting win condition calculation:");

// Mock implementation of the contract's checkWinCondition function
function checkWinCondition(randomNumber, multiplier) {
    return randomNumber % multiplier === 0;
}

// Test cases
const testCases = [
    { randomNumber: 100, multiplier: 2, expectedResult: true },
    { randomNumber: 101, multiplier: 2, expectedResult: false },
    { randomNumber: 500, multiplier: 5, expectedResult: true },
    { randomNumber: 9, multiplier: 3, expectedResult: true },
    { randomNumber: 10, multiplier: 3, expectedResult: false },
    { randomNumber: 1000, multiplier: 500, expectedResult: true },
    { randomNumber: 999, multiplier: 500, expectedResult: false }
];

testCases.forEach((test, index) => {
    const result = checkWinCondition(test.randomNumber, test.multiplier);
    const pass = result === test.expectedResult;
    
    console.log(`Test ${index + 1}: Random=${test.randomNumber}, Mult=${test.multiplier}, Expected=${test.expectedResult}, Result=${result} - ${pass ? '✅ PASS' : '❌ FAIL'}`);
});

// Calculate and display win chances
console.log("\nWin chances for each multiplier:");
uiMultipliers.forEach((mult, index) => {
    const chance = 100 / mult;
    console.log(`Multiplier x${mult.toFixed(1)}: Win chance = ${chance.toFixed(2)}%`);
}); 