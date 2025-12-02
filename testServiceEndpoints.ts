import axios from 'axios';

const API_BASE_URL = 'http://localhost:3000/api';

// Define types for our data
interface Bet {
  userIndex: string;
  pubKeyHash: string;
  amount: string;
  targetBlock: string;
  multiplierIndex: number;
}

interface Deposit {
  index: string;
  pubKeyHash: string;
  amount: string;
}

interface HistoryBet {
  result?: string;
  amount?: string;
  [key: string]: any;
}

interface HistoryDeposit {
  txId?: string;
  amount?: string;
  timestamp?: string;
  [key: string]: any;
}

interface HistoryWithdrawal {
  txId?: string;
  amount?: string;
  timestamp?: string;
  [key: string]: any;
}

async function testServiceEndpoints() {
  try {
    console.log('Testing service endpoints...');

    // 1. Get contract state (includes active bets and depositors)
    console.log('\n=== Testing /api/state endpoint ===');
    const stateResponse = await axios.get(`${API_BASE_URL}/state`);
    console.log('Contract state received:');
    
    // Log key information
    const state = stateResponse.data;
    console.log(`- Current block: ${state.stateProps?.lastBlock}`);
    console.log(`- Bank: ${state.stateProps?.bank}`);
    console.log(`- Total deposits: ${state.stateProps?.totalDeposits}`);
    console.log(`- Active users: ${state.stateProps?.activeUsers}`);
    
    // Check active bets
    if (Array.isArray(state.parsedActiveBets)) {
      console.log(`\nActive bets: ${state.parsedActiveBets.length}`);
      state.parsedActiveBets.forEach((bet: Bet, index: number) => {
        console.log(`  Bet #${index + 1}:`);
        console.log(`  - User index: ${bet.userIndex}`);
        console.log(`  - Amount: ${bet.amount}`);
        console.log(`  - Target block: ${bet.targetBlock}`);
        console.log(`  - Multiplier index: ${bet.multiplierIndex}`);
      });
    } else {
      console.log('No active bets data available');
    }
    
    // Check active depositors
    if (Array.isArray(state.parsedActiveDeposits)) {
      console.log(`\nActive deposits: ${state.parsedActiveDeposits.length}`);
      state.parsedActiveDeposits.forEach((deposit: Deposit, index: number) => {
        console.log(`  Deposit #${index + 1}:`);
        console.log(`  - Index: ${deposit.index}`);
        console.log(`  - Amount: ${deposit.amount}`);
      });
    } else {
      console.log('No active deposits data available');
    }
    
    // Check completed bets (history)
    if (state.completedBets && Array.isArray(Object.entries(state.completedBets))) {
      const completedBetsEntries = Object.entries(state.completedBets);
      console.log(`\nCompleted bets history: ${completedBetsEntries.length}`);
      completedBetsEntries.forEach((entry, index) => {
        const txId = entry[0];
        const betData = entry[1] as HistoryBet;
        console.log(`  History Bet #${index + 1}:`);
        console.log(`  - Transaction ID: ${txId}`);
        console.log(`  - Result: ${betData.result || 'N/A'}`);
        console.log(`  - Amount: ${betData.amount || 'N/A'}`);
      });
    } else {
      console.log('No completed bets history available');
    }
    
    // Check deposit history
    if (state.depositHistory && Array.isArray(state.depositHistory)) {
      console.log(`\nDeposit history: ${state.depositHistory.length}`);
      state.depositHistory.forEach((deposit: HistoryDeposit, index: number) => {
        console.log(`  History Deposit #${index + 1}:`);
        console.log(`  - Transaction ID: ${deposit.txId || 'N/A'}`);
        console.log(`  - Amount: ${deposit.amount || 'N/A'}`);
        console.log(`  - Timestamp: ${deposit.timestamp || 'N/A'}`);
      });
    } else {
      console.log('No deposit history available');
    }
    
    // Check withdrawal history
    if (state.withdrawalHistory && Array.isArray(state.withdrawalHistory)) {
      console.log(`\nWithdrawal history: ${state.withdrawalHistory.length}`);
      state.withdrawalHistory.forEach((withdrawal: HistoryWithdrawal, index: number) => {
        console.log(`  History Withdrawal #${index + 1}:`);
        console.log(`  - Transaction ID: ${withdrawal.txId || 'N/A'}`);
        console.log(`  - Amount: ${withdrawal.amount || 'N/A'}`);
        console.log(`  - Timestamp: ${withdrawal.timestamp || 'N/A'}`);
      });
    } else {
      console.log('No withdrawal history available');
    }

    console.log('\n=== Service endpoint testing completed ===');
  } catch (error) {
    console.error('Error testing service endpoints:', error);
    if (axios.isAxiosError(error)) {
      console.error('Response data:', error.response?.data);
    }
  }
}

// Run the tests
testServiceEndpoints().catch(console.error); 