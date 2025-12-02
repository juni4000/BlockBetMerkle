// API endpoints
const API_BASE = 'http://localhost:3000/api';

// DOM elements - Demo Wallets
const ownerConfirmed = document.getElementById('ownerConfirmed');
const ownerUnconfirmed = document.getElementById('ownerUnconfirmed');
const userConfirmed = document.getElementById('userConfirmed');
const userUnconfirmed = document.getElementById('userUnconfirmed');

// DOM elements - Contract State
const contractState = document.getElementById('contractState');
const lastBlock = document.getElementById('lastBlock');
const bankBalance = document.getElementById('bankBalance');
const activeUsers = document.getElementById('activeUsers');
const totalDeposits = document.getElementById('totalDeposits');
const lockedBank = document.getElementById('lockedBank');
const lastBlockUpdates = document.getElementById('lastBlockUpdates');

// Transaction status elements
const transactionStatus = document.getElementById('transactionStatus');
const txStatusTitle = document.getElementById('txStatusTitle');
const txStatusMessage = document.getElementById('txStatusMessage');
const txId = document.getElementById('txId');

// Bet history grid elements
const betHistoryGrid = document.getElementById('betHistoryGrid');
const betHistoryBody = document.getElementById('betHistoryBody');
const emptyBetHistory = document.getElementById('emptyBetHistory');

// Depositor grid elements
const depositorGrid = document.getElementById('depositorGrid');
const emptyDepositorGrid = document.getElementById('emptyDepositorGrid');

// History tabs elements
const tabBetHistory = document.getElementById('tab-bet-history');
const tabDepositHistory = document.getElementById('tab-deposit-history');
const tabWithdrawalHistory = document.getElementById('tab-withdrawal-history');

const betHistoryTable = document.getElementById('bet-history-table');
const depositHistoryTable = document.getElementById('deposit-history-table');
const withdrawalHistoryTable = document.getElementById('withdrawal-history-table');

const betHistoryTableElement = document.getElementById('betHistoryTable');
const depositHistoryTableElement = document.getElementById('depositHistoryTable');
const withdrawalHistoryTableElement = document.getElementById('withdrawalHistoryTableElement');

const betHistoryTableBody = document.getElementById('betHistoryTableBody');
const depositHistoryTableBody = document.getElementById('depositHistoryTableBody');
const withdrawalHistoryTableBody = document.getElementById('withdrawalHistoryTableBody');

const emptyBetHistoryTab = document.getElementById('emptyBetHistoryTab');
const emptyDepositHistoryTab = document.getElementById('emptyDepositHistoryTab');
const emptyWithdrawalHistoryTab = document.getElementById('emptyWithdrawalHistoryTab');

// Buttons
const depositBtn = document.getElementById('depositBtn');
const addBetBtn = document.getElementById('addBetBtn');
const computeBetBtn = document.getElementById('computeBetBtn');
const withdrawBtn = document.getElementById('withdrawBtn');
const setLastBlockBtn = document.getElementById('setLastBlockBtn');

// Modal elements
const depositModal = document.getElementById('depositModal');
const addBetModal = document.getElementById('addBetModal');
const computeBetModal = document.getElementById('computeBetModal');
const withdrawModal = document.getElementById('withdrawModal');
const setLastBlockModal = document.getElementById('setLastBlockModal');

// Modal inputs
const depositAmount = document.getElementById('depositAmount');
const betAmount = document.getElementById('betAmount');
const targetBlockOffset = document.getElementById('targetBlockOffset');
const multiplierIndex = document.getElementById('multiplierIndex');
const userSlotSelect = document.getElementById('userSlotSelect');
const userIndex = document.getElementById('userIndex');
const depositIndex = document.getElementById('depositIndex');
const newBlockHeight = document.getElementById('newBlockHeight');

// Modal confirm buttons
const confirmDeposit = document.getElementById('confirmDeposit');
const confirmAddBet = document.getElementById('confirmAddBet');
const confirmComputeBet = document.getElementById('confirmComputeBet');
const confirmWithdraw = document.getElementById('confirmWithdraw');
const confirmSetLastBlock = document.getElementById('confirmSetLastBlock');

// State management
let currentState = null;
let activeBets = [];
let completedBets = [];
let activeDeposits = [];

// Multiplier table (maps multiplier index to actual multiplier value)
const multiplierTable = [
    2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0, 9.0,
    10.0, 20.0, 30.0, 50.0, 100.0, 150.0, 200.0, 500.0
];

// Win condition explanation
const winExplanation = "Win occurs when the random number (derived from block's Merkle root) is divisible by the multiplier.";

// Multiplier and target block display update functions
function updateMultiplierDisplay() {
    const multiplierSlider = document.getElementById('multiplierIndex');
    const multiplierValue = document.getElementById('multiplierValue');
    const winChance = document.getElementById('winChance');
    
    const index = parseInt(multiplierSlider.value);
    const mult = multiplierTable[index];
    multiplierValue.textContent = `x${mult.toFixed(1)}`;
    
    // Calculate win chance (100/multiplier) - more accurate than the previous calculation
    const chance = 100 / mult;
    winChance.textContent = `${chance.toFixed(2)}%`;
    
    // Add win condition explanation if it doesn't exist
    if (!document.getElementById('winConditionExplanation')) {
        const explanationEl = document.createElement('div');
        explanationEl.id = 'winConditionExplanation';
        explanationEl.className = 'text-xs text-gray-500 mt-2';
        explanationEl.textContent = winExplanation;
        winChance.parentNode.appendChild(explanationEl);
    }
}

function updateTargetBlockDisplay() {
    const targetBlockSlider = document.getElementById('targetBlockOffset');
    const targetBlockDisplay = document.getElementById('targetBlockDisplay');
    const exactBlockNumberValue = document.getElementById('exactBlockNumberValue');
    
    const offset = parseInt(targetBlockSlider.value);
    targetBlockDisplay.textContent = `Current + ${offset}`;
    
    // Calculate exact block number if we have current state
    if (currentState && currentState.stateProps?.lastBlock) {
        const currentBlock = parseInt(currentState.stateProps.lastBlock);
        const targetBlock = currentBlock + offset;
        exactBlockNumberValue.textContent = targetBlock;
    } else {
        exactBlockNumberValue.textContent = '...';
    }
}

function updateBetFormDisplays() {
    updateMultiplierDisplay();
    updateTargetBlockDisplay();
}

// Initialize the application
async function init() {
    await fetchContractState();
    setupEventListeners();
    startPolling();
    setupHistoryTabs();
}

// Fetch contract state from the server
async function fetchContractState() {
    try {
        const response = await fetch(`${API_BASE}/state`);
        const data = await response.json();
        
        if (data.error) {
            showTransactionStatus('Error', 'Failed to fetch contract state', null, false);
            return;
        }

        currentState = data;
        
        // Set active bets and deposits from API response 
        // Try to get data from parsedActive* fields first, then fall back to active* fields
        activeBets = data.parsedActiveBets || data.activeBets || [];
        activeDeposits = data.parsedActiveDeposits || data.activeDeposits || [];
        completedBets = data.completedBets || [];
        
        updateUI();
    } catch (error) {
        showTransactionStatus('Error', 'Error fetching contract state', null, false);
        console.error(error);
    }
}

// Helper function to create a WhatsOnChain link for a transaction ID
function createTxLink(txId) {
    if (!txId) return 'N/A';
    const shortTxId = txId.substring(0, 6) + '...';
    return `<a href="https://whatsonchain.com/tx/${txId}" target="_blank" class="text-blue-500 hover:underline" title="${txId}">${shortTxId}</a>`;
}

// Update the UI with current state
function updateUI() {
    if (!currentState) return;

    // Update demo wallets information
    if (currentState.demo_wallets_info) {
        const { owner, user } = currentState.demo_wallets_info;
        
        if (owner) {
            ownerConfirmed.textContent = `${owner.confirmed} satoshis`;
            ownerUnconfirmed.textContent = `${owner.unconfirmed} satoshis`;
        }
        
        if (user) {
            userConfirmed.textContent = `${user.confirmed} satoshis`;
            userUnconfirmed.textContent = `${user.unconfirmed} satoshis`;
        }
    }

    // Update basic state information
    lastBlock.textContent = currentState.stateProps?.lastBlock || 'Unknown';
    bankBalance.textContent = `${currentState.stateProps?.bank || '0'} satoshis`;
    lockedBank.textContent = `${currentState.stateProps?.lockedBank || '0'} satoshis`;
    activeUsers.textContent = currentState.stateProps?.activeUsers || '0';
    totalDeposits.textContent = currentState.stateProps?.totalDeposits || '0';

    // Update last block set transactions
    if (lastBlockUpdates) {
        const history = currentState.lastBlockHistory || [];
        if (history.length === 0) {
            lastBlockUpdates.innerHTML = '<div class="text-xs text-gray-500">No recent last block updates</div>';
        } else {
            lastBlockUpdates.innerHTML =
                '<div class="text-xs text-gray-600 font-semibold mb-1">Last Block Updates:</div>' +
                history.map(item => {
                    const ageMin = Math.floor((Date.now() - item.timestamp) / 60000);
                    return `<div class="flex items-center text-xs text-gray-700 mb-1">
                        <span class="mr-2">Block <span class="font-mono">${item.blockHeight}</span></span>
                        <span class="mr-2">(<span class="font-mono">${ageMin} min ago</span>)</span>
                        <span>Tx: ${createTxLink(item.txId)}</span>
                    </div>`;
                }).join('');
        }
    }

    // Update active bets display
    updateBetHistoryGrid();
    
    // Update depositor grid
    updateDepositorGrid();
    
    // Update history tabs
    updateHistoryTabs();
}

// Update the bet history grid
function updateBetHistoryGrid() {
    if (!currentState) {
        emptyBetHistory.style.display = 'block';
        betHistoryGrid.style.display = 'none';
        return;
    }

    // Ensure activeBets and completedBets are arrays
    const activeBetsArray = Array.isArray(activeBets) ? activeBets : [];
    const completedBetsArray = Array.isArray(completedBets) ? completedBets : [];

    if (activeBetsArray.length === 0 && completedBetsArray.length === 0) {
        emptyBetHistory.style.display = 'block';
        betHistoryGrid.style.display = 'none';
        return;
    }

    emptyBetHistory.style.display = 'none';
    betHistoryGrid.style.display = 'table';

    // Create header row with user slots
    const headerRow = betHistoryGrid.querySelector('thead tr');
    headerRow.innerHTML = '<th class="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Block</th>';
    
    // Add column headers for all 500 possible slots
    for (let i = 0; i < 500; i++) {
        headerRow.innerHTML += `<th class="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Slot ${i}</th>`;
    }

    // Clear previous rows
    betHistoryBody.innerHTML = '';

    // Determine the block range to display
    const currentBlockHeight = parseInt(currentState.stateProps?.lastBlock || '0');
    const startBlock = currentBlockHeight > 10 ? currentBlockHeight - 10 : 0; // Show past 10 blocks
    const endBlock = currentBlockHeight + 10;  // Show future 10 blocks
    
    // Create map to track rows with active bets (to disable future bets in the same row)
    const rowsWithActiveBets = {};
    
    // First, identify which rows have active bets
    activeBetsArray.forEach(bet => {
        rowsWithActiveBets[bet.userIndex] = true;
    });
    
    // Create rows for each block
    for (let blockHeight = startBlock; blockHeight <= endBlock; blockHeight++) {
        const row = document.createElement('tr');
        row.className = blockHeight === currentBlockHeight ? 'bg-yellow-50' : '';
        
        // Add block number cell
        const blockCell = document.createElement('td');
        blockCell.className = 'px-6 py-4 whitespace-nowrap';
        blockCell.innerHTML = `<div class="font-medium ${blockHeight === currentBlockHeight ? 'text-yellow-600' : 'text-gray-900'}">${blockHeight}</div>`;
        if (blockHeight === currentBlockHeight) {
            blockCell.innerHTML += '<div class="text-xs text-yellow-500">Current</div>';
        }
        row.appendChild(blockCell);
        
        // Add cell for each user
        for (let i = 0; i < 500; i++) {
            const cell = document.createElement('td');
            cell.className = 'px-6 py-4 whitespace-nowrap';
            
            // Find any bet for this user and block
            const activeBet = activeBetsArray.find(b => b.userIndex === i.toString() && parseInt(b.targetBlock) === blockHeight);
            const completedBet = completedBetsArray.find(b => b.userIndex === i.toString() && parseInt(b.targetBlock) === blockHeight);
            
            if (activeBet) {
                // Active bet not yet computed
                // Ensure we have valid multiplier index, default to 0 if undefined
                const multIndex = (activeBet.multiplierIndex !== undefined && !isNaN(activeBet.multiplierIndex)) 
                    ? parseInt(activeBet.multiplierIndex) 
                    : 0;
                
                // Get multiplier with fallback
                const mult = multiplierTable[multIndex] || 2.0;
                
                // Calculate win chance with error handling
                const winChance = (100 / mult).toFixed(2);
                
                cell.innerHTML = `
                    <div class="bg-blue-100 p-2 rounded text-sm">
                        <div class="font-medium">${activeBet.amount} sats</div>
                        <div class="text-xs text-blue-600">Pending (x${mult.toFixed(1)})</div>
                        <div class="text-xs text-gray-600">Win chance: ${winChance}%</div>
                        <button class="compute-bet-btn text-xs bg-yellow-500 text-white px-2 py-1 rounded mt-1" data-index="${i}">Compute</button>
                    </div>
                `;
            } else if (completedBet) {
                const isWin = completedBet.outcome === 'win';
                const bgColor = isWin ? 'bg-green-100' : 'bg-red-100';
                const textColor = isWin ? 'text-green-600' : 'text-red-600';
                
                // Get multiplier with fallback
                const mult = multiplierTable[completedBet.multiplierIndex] || 2.0;
                
                // Get random number with fallback and create short version
                const randomNum = completedBet.randomNumber ? BigInt(completedBet.randomNumber) : 0n;
                
                // Calculate formula result
                const formulaResult = Number(randomNum) / mult;
                
                // Determine if this is a legacy shortened random number
                const isShortRandomNumber = randomNum < 10000n;
                const displayText = isShortRandomNumber ? 
                    `${randomNum.toString()} (legacy format)` :
                    randomNum.toString();
                
                cell.innerHTML = `
                    <div class="${bgColor} p-2 rounded text-sm">
                        <div class="font-medium">${completedBet.amount} sats</div>
                        <div class="text-xs ${textColor} font-bold">${isWin ? 'WIN' : 'LOSS'} (x${mult.toFixed(1)})</div>
                        <div class="text-xs" title="Formula: ${randomNum} ÷ ${mult} = ${formulaResult.toFixed(2)}">
                            Random: ${displayText}
                        </div>
                        ${isWin ? `<div class="text-xs font-medium text-green-800">Payout: ${completedBet.payout} sats</div>` : ''}
                        <div class="text-xs text-gray-400">ID: ${createTxLink(completedBet.txId)}</div>
                    </div>
                `;
            } else if (blockHeight > currentBlockHeight) {
                // Empty future slot - can place bet if no active bet in this row
                const isRowDisabled = rowsWithActiveBets[i] === true;
                const disabledClass = isRowDisabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer hover:bg-gray-100 add-bet-btn';
                const tooltipText = isRowDisabled ? 'Cannot place bet until current bet is computed' : '+ Add Bet';
                
                cell.innerHTML = `
                    <div class="bg-gray-50 p-2 rounded text-sm text-center ${disabledClass}" 
                         ${!isRowDisabled ? `data-block="${blockHeight}" data-offset="${blockHeight - currentBlockHeight}" data-slot="${i}"` : ''}
                         title="${isRowDisabled ? 'Compute current bet first' : 'Add a new bet'}">
                        <div class="text-xs text-gray-500">${tooltipText}</div>
                    </div>
                `;
            } else {
                // Empty past slot - nothing to add
                cell.innerHTML = `
                    <div class="bg-gray-50 p-2 rounded text-sm text-center">
                        <div class="text-xs text-gray-300">Empty</div>
                    </div>
                `;
            }
            
            row.appendChild(cell);
        }
        
        betHistoryBody.appendChild(row);
    }
    
    // Add event listeners to the compute-bet-btn
    document.querySelectorAll('.compute-bet-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            const index = btn.getAttribute('data-index');
            userIndex.value = index;
            computeBetModal.classList.remove('hidden');
        });
    });
    
    // Add event listeners to the add-bet-btn
    document.querySelectorAll('.add-bet-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            const offset = btn.getAttribute('data-offset');
            const userSlot = btn.getAttribute('data-slot');
            targetBlockOffset.value = offset;
            userSlotSelect.value = userSlot;
            updateBetFormDisplays();
            addBetModal.classList.remove('hidden');
        });
    });
}

// Update the depositor grid
function updateDepositorGrid() {
    // Clear existing content
    depositorGrid.innerHTML = '';
    
    if (activeDeposits.length === 0) {
        emptyDepositorGrid.style.display = 'block';
        return;
    }
    
    emptyDepositorGrid.style.display = 'none';
    
    // Sort deposits by index
    const sortedDeposits = [...activeDeposits].sort((a, b) => parseInt(a.index) - parseInt(b.index));
    
    // Calculate total bank and free amounts
    const totalBank = BigInt(currentState.stateProps?.bank || '0');
    const lockedBank = BigInt(currentState.stateProps?.lockedBank || '0');
    const freeBank = totalBank - lockedBank;
    
    sortedDeposits.forEach(deposit => {
        const depositAmount = BigInt(deposit.amount);
        // Calculate interest rates
        const totalBankRate = totalBank > 0n ? (depositAmount * 100n / totalBank) : 0n;
        const freeBankRate = freeBank > 0n ? (depositAmount * 100n / freeBank) : 0n;
        
        const row = document.createElement('tr');
        row.className = 'hover:bg-gray-50';
        row.innerHTML = `
            <td class="px-6 py-4 whitespace-nowrap">
                <div class="text-sm font-medium text-gray-900">${deposit.index}</div>
                <div class="text-xs text-gray-500">${deposit.pubKeyHash?.substring(0, 8) || 'N/A'}...</div>
            </td>
            <td class="px-6 py-4 whitespace-nowrap">
                <div class="text-sm font-medium text-gray-900">${deposit.amount} satoshis</div>
                <div class="text-xs text-gray-500">
                    ${totalBankRate.toString()}% of total bank
                    <br>
                    ${freeBankRate.toString()}% of free bank
                </div>
            </td>
            <td class="px-6 py-4 whitespace-nowrap">
                <span class="px-2 inline-flex text-xs leading-5 font-semibold rounded-full bg-green-100 text-green-800">
                    Active
                </span>
            </td>
            <td class="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                <button class="withdraw-btn text-indigo-600 hover:text-indigo-900" data-index="${deposit.index}">
                    Withdraw
                </button>
            </td>
        `;
        depositorGrid.appendChild(row);
    });
    
    // Add click event listeners to withdraw buttons
    document.querySelectorAll('.withdraw-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const index = btn.getAttribute('data-index');
            depositIndex.value = index;
            withdrawModal.classList.remove('hidden');
        });
    });
}

// Show transaction status
function showTransactionStatus(title, message, txHash, isSuccess = true) {
    transactionStatus.classList.remove('hidden', 'border-red-200', 'bg-red-50', 'border-green-200', 'bg-green-50', 'border-yellow-200', 'bg-yellow-50');
    
    // Check for specific error messages and handle them specially
    if (message && 
        (message.includes('DOUBLE_SPEND_ATTEMPTED') || 
         title === 'Double Spend Detected' || 
         (typeof message === 'string' && message.toLowerCase().includes('double spend')))) {
        
        transactionStatus.classList.add('border-yellow-200', 'bg-yellow-50');
        txStatusTitle.textContent = 'Transaction Double Spend Detected';
        txStatusMessage.textContent = 'Please wait for transaction confirmation or try again with a different wallet';
    } else {
        // Standard handling
        if (isSuccess) {
            transactionStatus.classList.add('border-green-200', 'bg-green-50');
        } else {
            transactionStatus.classList.add('border-red-200', 'bg-red-50');
        }
        
        txStatusTitle.textContent = title;
        txStatusMessage.textContent = message;
    }
    
    if (txHash) {
        txId.innerHTML = `Transaction ID: ${createTxLink(txHash)}`;
        txId.classList.remove('hidden');
    } else {
        txId.classList.add('hidden');
    }
    
    // Auto-hide after 10 seconds
    setTimeout(() => {
        transactionStatus.classList.add('hidden');
    }, 10000);
}

// Setup event listeners
function setupEventListeners() {
    // Modal close buttons
    document.querySelectorAll('.modal-close').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.modal').forEach(modal => {
                modal.classList.add('hidden');
            });
        });
    });

    // Deposit button
    depositBtn.addEventListener('click', () => {
        depositModal.classList.remove('hidden');
    });

    // Add Bet button
    addBetBtn.addEventListener('click', () => {
        populateUserSlots();
        updateBetFormDisplays();
        addBetModal.classList.remove('hidden');
    });

    // Multiplier slider
    const multiplierSlider = document.getElementById('multiplierIndex');
    multiplierSlider.addEventListener('input', updateMultiplierDisplay);
    
    // Target block slider
    const targetBlockSlider = document.getElementById('targetBlockOffset');
    targetBlockSlider.addEventListener('input', updateTargetBlockDisplay);

    // Compute Bet button
    computeBetBtn.addEventListener('click', () => {
        populateUserSlots();
        computeBetModal.classList.remove('hidden');
    });

    // Withdraw button
    withdrawBtn.addEventListener('click', () => {
        if (activeDeposits.length > 0) {
            withdrawModal.classList.remove('hidden');
        } else {
            showTransactionStatus('Error', 'No active deposits to withdraw', null, false);
        }
    });

    // Set Last Block button
    setLastBlockBtn.addEventListener('click', async () => {
        await updateLastBlockModal();
        setLastBlockModal.classList.remove('hidden');
    });

    // Form submissions
    confirmDeposit.addEventListener('click', async (e) => {
        e.preventDefault();
        const amount = parseInt(depositAmount.value);
        
        if (isNaN(amount) || amount <= 0) {
            showTransactionStatus('Error', 'Please enter a valid deposit amount', null, false);
            return;
        }
        
        showTransactionStatus('Processing', 'Submitting deposit...', null, true);
        
        try {
            const response = await fetch(`${API_BASE}/deposit`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ amount }),
            });
            
            const data = await response.json();
            
            if (data.error) {
                showTransactionStatus('Error', data.error, null, false);
                return;
            }
            
            showTransactionStatus('Success', 'Deposit successful!', data.txId, true);
            depositModal.classList.add('hidden');
            depositAmount.value = '';
            
            // Refresh the state
            await fetchContractState();
        } catch (error) {
            showTransactionStatus('Error', 'Failed to submit deposit', null, false);
            console.error(error);
        }
    });

    confirmAddBet.addEventListener('click', async (e) => {
        e.preventDefault();
        const amount = parseInt(betAmount.value);
        const offset = parseInt(targetBlockOffset.value);
        const multIndex = parseInt(multiplierIndex.value);
        const userSlot = userSlotSelect.value ? parseInt(userSlotSelect.value) : undefined;
        
        if (isNaN(amount) || amount <= 0) {
            showTransactionStatus('Error', 'Please enter a valid bet amount', null, false);
            return;
        }
        
        if (isNaN(offset) || offset <= 0) {
            showTransactionStatus('Error', 'Please enter a valid block offset', null, false);
            return;
        }
        
        if (isNaN(multIndex) || multIndex < 0 || multIndex >= multiplierTable.length) {
            showTransactionStatus('Error', 'Please select a valid multiplier', null, false);
            return;
        }
        
        showTransactionStatus('Processing', 'Submitting bet...', null, true);
        
        try {
            const response = await fetch(`${API_BASE}/add-bet`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ 
                    amount, 
                    targetBlockOffset: offset, 
                    multiplierIndex: multIndex,
                    userIndex: userSlot
                }),
            });
            
            const data = await response.json();
            
            if (data.error) {
                showTransactionStatus('Error', data.error, null, false);
                return;
            }
            
            showTransactionStatus('Success', 'Bet placed successfully!', data.txId, true);
            addBetModal.classList.add('hidden');
            betAmount.value = '';
            targetBlockOffset.value = '';
            multiplierIndex.value = '0';
            
            // Refresh the state
            await fetchContractState();
        } catch (error) {
            showTransactionStatus('Error', 'Failed to place bet', null, false);
            console.error(error);
        }
    });

    confirmComputeBet.addEventListener('click', async (e) => {
        e.preventDefault();
        const index = parseInt(userIndex.value);
        
        if (isNaN(index)) {
            showTransactionStatus('Error', 'Please select a valid user index', null, false);
            return;
        }
        
        showTransactionStatus('Processing', 'Computing bet outcome...', null, true);
        
        try {
            const response = await fetch(`${API_BASE}/compute-bet`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ userIndex: index }),
            });
            
            const data = await response.json();
            
            if (data.error) {
                // Check for specific error cases
                if (data.error.includes('Negative bank') || data.error.includes('lockedBank')) {
                    showTransactionStatus('Error', 'Error computing bet: Balance issue. Bet amount may be too high for contract balance.', null, false);
                } else if (data.error.includes('target block')) {
                    showTransactionStatus('Error', 'Target block has not been mined yet. Please wait for the target block to be mined.', null, false);
                } else {
                    showTransactionStatus('Error', data.error, null, false);
                }
                return;
            }
            
            showTransactionStatus('Success', 'Bet computed successfully!', data.txId, true);
            computeBetModal.classList.add('hidden');
            userIndex.value = '';
            
            // Refresh the state
            await fetchContractState();
        } catch (error) {
            showTransactionStatus('Error', 'Failed to compute bet', null, false);
            console.error(error);
        }
    });

    confirmWithdraw.addEventListener('click', async (e) => {
        e.preventDefault();
        const index = parseInt(depositIndex.value);
        
        if (isNaN(index)) {
            showTransactionStatus('Error', 'Please select a valid deposit index', null, false);
            return;
        }
        
        showTransactionStatus('Processing', 'Processing withdrawal...', null, true);
        
        try {
            const response = await fetch(`${API_BASE}/withdraw`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ depositIndex: index }),
            });
            
            const data = await response.json();
            
            if (data.error) {
                showTransactionStatus('Error', data.error, null, false);
                return;
            }
            
            showTransactionStatus('Success', 'Withdrawal successful!', data.txId, true);
            withdrawModal.classList.add('hidden');
            depositIndex.value = '';
            
            // Refresh the state
            await fetchContractState();
        } catch (error) {
            showTransactionStatus('Error', 'Failed to process withdrawal', null, false);
            console.error(error);
        }
    });

    confirmSetLastBlock.addEventListener('click', async (e) => {
        e.preventDefault();
        const height = parseInt(newBlockHeight.value);
        
        if (isNaN(height) || height <= 0) {
            showTransactionStatus('Error', 'Please enter a valid block height', null, false);
            return;
        }
        
        showTransactionStatus('Processing', 'Setting last block...', null, true);
        
        try {
            const response = await fetch(`${API_BASE}/set-lastblock`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ blockHeight: height }),
            });
            
            const data = await response.json();
            
            if (data.error) {
                showTransactionStatus('Error', data.error, null, false);
                return;
            }
            
            showTransactionStatus('Success', 'Last block updated successfully!', data.txId, true);
            setLastBlockModal.classList.add('hidden');
            newBlockHeight.value = '';
            
            // Refresh the state
            await fetchContractState();
        } catch (error) {
            showTransactionStatus('Error', 'Failed to set last block', null, false);
            console.error(error);
        }
    });
}

// Populate user slot selection dropdown
function populateUserSlots() {
    userSlotSelect.innerHTML = '<option value="">Select a slot (or leave empty for auto-select)</option>';
    
    // Create 10 slots for users to choose from (adjust based on your contract)
    for (let i = 0; i < 10; i++) {
        // Check if slot is already taken in active bets
        const isSlotTaken = activeBets.some(bet => bet.userIndex === i.toString());
        if (!isSlotTaken) {
            userSlotSelect.innerHTML += `<option value="${i}">Slot ${i}</option>`;
        }
    }
}

// Start polling for state updates
function startPolling() {
    setInterval(fetchContractState, 30000); // Poll every 30 seconds
}

// Fetch the latest block height from WhatsOnChain API
async function getLatestBlockHeight() {
    try {
        const response = await fetch('https://api.whatsonchain.com/v1/bsv/main/chain/info');
        const data = await response.json();
        return data.blocks;
    } catch (error) {
        console.error('Error fetching latest block height:', error);
        return null;
    }
}

// Update the Set Last Block modal with the latest block height
async function updateLastBlockModal() {
    const latestBlockHeight = await getLatestBlockHeight();
    if (latestBlockHeight) {
        newBlockHeight.value = latestBlockHeight;
        newBlockHeight.placeholder = `Latest block: ${latestBlockHeight}`;
    }
}

// Initialize the application
document.addEventListener('DOMContentLoaded', () => {
    init();
});

// Update history tabs function
function updateHistoryTabs() {
    // Initialize completed bets tab
    const completedBetsBody = document.getElementById('completedBetsBody');
    if (!completedBetsBody) {
        console.error('Completed bets body element not found');
        return;
    }
    
    // Clear and update completed bets
    completedBetsBody.innerHTML = '';
    const emptyCompletedBets = document.getElementById('emptyCompletedBets');
    
    // Ensure completedBets is an array
    const completedBetsArray = Array.isArray(completedBets) ? completedBets : [];
    
    if (completedBetsArray.length === 0) {
        if (emptyCompletedBets) {
            emptyCompletedBets.style.display = 'block';
        }
    } else {
        if (emptyCompletedBets) {
            emptyCompletedBets.style.display = 'none';
        }
        completedBetsArray.forEach(bet => {
            const row = document.createElement('tr');
            const isWin = bet.outcome === 'win';
            const randomNum = bet.randomNumber ? BigInt(bet.randomNumber) : 0n;
            const mult = multiplierTable[bet.multiplierIndex] || 2.0;
            const formulaResult = Number(randomNum) / mult;
            
            // Determine if this is a legacy shortened random number
            const isShortRandomNumber = randomNum < 10000n;
            const displayText = isShortRandomNumber ? 
                `${randomNum.toString()} (legacy format)` :
                randomNum.toString();
            
            row.innerHTML = `
                <td class="px-6 py-4 whitespace-nowrap">
                    <div class="text-sm text-gray-900">${bet.pubKeyHash?.substring(0, 8) || 'N/A'}...</div>
                </td>
                <td class="px-6 py-4 whitespace-nowrap">
                    <div class="text-sm text-gray-900">${bet.amount}</div>
                </td>
                <td class="px-6 py-4 whitespace-nowrap">
                    <div class="text-sm text-gray-900">${bet.targetBlock}</div>
                </td>
                <td class="px-6 py-4 whitespace-nowrap">
                    <div class="text-sm text-gray-900" title="Formula: ${randomNum} ÷ ${mult} = ${formulaResult.toFixed(2)}">
                        ${displayText}
                    </div>
                </td>
                <td class="px-6 py-4 whitespace-nowrap">
                    <span class="px-2 inline-flex text-xs leading-5 font-semibold rounded-full ${isWin ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'}">
                        ${isWin ? 'Won' : 'Lost'}
                    </span>
                </td>
                <td class="px-6 py-4 whitespace-nowrap">
                    <div class="text-sm text-gray-900">${bet.payout || '0'}</div>
                </td>
                <td class="px-6 py-4 whitespace-nowrap">
                    <div class="text-sm text-gray-900">${bet.timestamp ? new Date(bet.timestamp).toLocaleString() : 'N/A'}</div>
                    <div class="text-xs text-gray-500">${createTxLink(bet.txId)}</div>
                </td>
            `;
            completedBetsBody.appendChild(row);
        });
    }
    
    // Initialize deposit history tab
    const depositHistoryBody = document.getElementById('depositHistoryBody');
    if (!depositHistoryBody) {
        console.error('Deposit history body element not found');
        return;
    }
    
    // Clear and update deposit history
    depositHistoryBody.innerHTML = '';
    const emptyDepositHistory = document.getElementById('emptyDepositHistory');
    
    if (!currentState.depositHistory || !Array.isArray(currentState.depositHistory) || currentState.depositHistory.length === 0) {
        if (emptyDepositHistory) {
            emptyDepositHistory.style.display = 'block';
        }
    } else {
        if (emptyDepositHistory) {
            emptyDepositHistory.style.display = 'none';
        }
        currentState.depositHistory.forEach(deposit => {
            const row = document.createElement('tr');
            row.innerHTML = `
                <td class="px-6 py-4 whitespace-nowrap">${deposit.pubKeyHash || 'N/A'}</td>
                <td class="px-6 py-4 whitespace-nowrap">${deposit.amount || '0'}</td>
                <td class="px-6 py-4 whitespace-nowrap">${deposit.blockNumber || 'N/A'}</td>
                <td class="px-6 py-4 whitespace-nowrap">
                    <div>${deposit.timestamp ? new Date(parseInt(deposit.timestamp)).toLocaleString() : 'N/A'}</div>
                    <div class="text-xs text-gray-500">${createTxLink(deposit.txId)}</div>
                </td>
            `;
            depositHistoryBody.appendChild(row);
        });
    }
    
    // Initialize withdrawal history tab
    const withdrawalHistoryBody = document.getElementById('withdrawalHistoryBody');
    if (!withdrawalHistoryBody) {
        console.error('Withdrawal history body element not found');
        return;
    }
    
    // Clear and update withdrawal history
    withdrawalHistoryBody.innerHTML = '';
    const emptyWithdrawalHistory = document.getElementById('emptyWithdrawalHistory');
    
    if (!currentState.withdrawalHistory || !Array.isArray(currentState.withdrawalHistory) || currentState.withdrawalHistory.length === 0) {
        if (emptyWithdrawalHistory) {
            emptyWithdrawalHistory.style.display = 'block';
        }
    } else {
        if (emptyWithdrawalHistory) {
            emptyWithdrawalHistory.style.display = 'none';
        }
        currentState.withdrawalHistory.forEach(withdrawal => {
            const row = document.createElement('tr');
            row.innerHTML = `
                <td class="px-6 py-4 whitespace-nowrap">${withdrawal.pubKeyHash || 'N/A'}</td>
                <td class="px-6 py-4 whitespace-nowrap">${withdrawal.amount || '0'}</td>
                <td class="px-6 py-4 whitespace-nowrap">${withdrawal.blockNumber || 'N/A'}</td>
                <td class="px-6 py-4 whitespace-nowrap">
                    <div>${withdrawal.timestamp ? new Date(parseInt(withdrawal.timestamp)).toLocaleString() : 'N/A'}</div>
                    <div class="text-xs text-gray-500">${createTxLink(withdrawal.txId)}</div>
                </td>
            `;
            withdrawalHistoryBody.appendChild(row);
        });
    }
}

// Add this function to handle tab switching
function setupHistoryTabs() {
    // Set up event listeners for tab switching
    tabBetHistory.addEventListener('click', () => {
        // Update tab styles
        tabBetHistory.classList.add('border-indigo-500', 'text-indigo-600');
        tabBetHistory.classList.remove('border-transparent', 'text-gray-500');
        
        tabDepositHistory.classList.remove('border-indigo-500', 'text-indigo-600');
        tabDepositHistory.classList.add('border-transparent', 'text-gray-500');
        
        tabWithdrawalHistory.classList.remove('border-indigo-500', 'text-indigo-600');
        tabWithdrawalHistory.classList.add('border-transparent', 'text-gray-500');
        
        // Show/hide tables
        betHistoryTable.style.display = 'block';
        depositHistoryTable.style.display = 'none';
        withdrawalHistoryTable.style.display = 'none';
    });

    tabDepositHistory.addEventListener('click', () => {
        // Update tab styles
        tabBetHistory.classList.remove('border-indigo-500', 'text-indigo-600');
        tabBetHistory.classList.add('border-transparent', 'text-gray-500');
        
        tabDepositHistory.classList.add('border-indigo-500', 'text-indigo-600');
        tabDepositHistory.classList.remove('border-transparent', 'text-gray-500');
        
        tabWithdrawalHistory.classList.remove('border-indigo-500', 'text-indigo-600');
        tabWithdrawalHistory.classList.add('border-transparent', 'text-gray-500');
        
        // Show/hide tables
        betHistoryTable.style.display = 'none';
        depositHistoryTable.style.display = 'block';
        withdrawalHistoryTable.style.display = 'none';
    });

    tabWithdrawalHistory.addEventListener('click', () => {
        // Update tab styles
        tabBetHistory.classList.remove('border-indigo-500', 'text-indigo-600');
        tabBetHistory.classList.add('border-transparent', 'text-gray-500');
        
        tabDepositHistory.classList.remove('border-indigo-500', 'text-indigo-600');
        tabDepositHistory.classList.add('border-transparent', 'text-gray-500');
        
        tabWithdrawalHistory.classList.add('border-indigo-500', 'text-indigo-600');
        tabWithdrawalHistory.classList.remove('border-transparent', 'text-gray-500');
        
        // Show/hide tables
        betHistoryTable.style.display = 'none';
        depositHistoryTable.style.display = 'none';
        withdrawalHistoryTable.style.display = 'block';
    });
}

// Wallet Selector
const walletSelector = document.getElementById('walletSelector');
let selectedWallet = 'user1'; // default demo wallet

if (walletSelector) {
    walletSelector.addEventListener('change', (e) => {
        selectedWallet = walletSelector.value;
        // If Yours wallet selected and extension available, you could display status etc.
        console.log('Active wallet set to', selectedWallet);
    });
} 