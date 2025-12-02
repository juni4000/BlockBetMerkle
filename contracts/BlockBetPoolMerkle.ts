import {
    assert,
    SigHash,
    ByteString,
    method,
    prop,
    SmartContract,
    Ripemd160,
    FixedArray,
    hash256, // Use standard hash256
    sha256,  // Import if single sha needed
    Utils,
    len,
    slice,
    toByteString,
    PubKey,
    Sig,
    hash160,
    PubKeyHash,
    ContractTransaction,
    bsv,
    MethodCallOptions,
    Sha256,           // Type alias for 32-byte ByteString
    StatefulNext,
    and,              // Import for bitwise AND
    rshift,           // Import for bitwise right shift
    UTXO // Import UTXO type for buildContractInput
} from "scrypt-ts";
import { MerkleProof, Blockchain, BlockHeader } from 'scrypt-ts-lib'; // Keep for set_lastblock and BlockHeader type

// Constants
const MAX_ENTRIES = 1000n;
const MERKLE_TREE_DEPTH = 10n; // Define the depth based on MAX_ENTRIES: ceil(log2(1000)) = 10
const BET_EXPIRY = 10n;
const USER_DATA_SIZE = 35n;
const DEPOSIT_DATA_SIZE = 28n;

// Define the type for the Merkle path based on depth
type MerklePath = FixedArray<ByteString, 10>; // Use ByteString for proof elements

export class BlockBetPoolMerkle extends SmartContract {

    // --- State Properties ---
    @prop(true)
    usersRoot: ByteString; // Root hash is a ByteString

    @prop(true)
    depositorsRoot: ByteString; // Root hash is a ByteString

    @prop(true)
    lastBlock: bigint;

    @prop(true)
    bank: bigint; // Liquid funds available (can decrease with losses)

    @prop(true)
    lockedBank: bigint; // Funds allocated to active bets

    @prop(true)
    totalDeposits: bigint; // Sum of original deposit amounts (used for share calculation)

    @prop(true)
    activeUsers: bigint;

    @prop(true)
    owner: PubKeyHash;

    // --- Constants ---
    // Make MERKLE_TREE_DEPTH accessible within the class if needed, or use the constant directly
    static readonly MERKLE_PROOF_DEPTH: bigint = MERKLE_TREE_DEPTH;

    @prop()
    static readonly EMPTY_USER_LEAF: ByteString = hash256(toByteString('0000000000000000000000000000000000000000000000000000000000000000000000'));
    @prop()
    static readonly EMPTY_DEPOSIT_LEAF: ByteString = hash256(toByteString('00000000000000000000000000000000000000000000000000000000'));

    static readonly EMPTY_USER_SLOT_DATA: ByteString = toByteString('0000000000000000000000000000000000000000000000000000000000000000000000');
    static readonly EMPTY_DEPOSIT_SLOT_DATA: ByteString = toByteString('00000000000000000000000000000000000000000000000000000000');

    // Add OP_RETURN prefixes as static properties with @prop() decorator
    @prop()
    static readonly OP_RETURN_USER_ROOT_PREFIX: ByteString = toByteString("USER_ROOT", true);
    @prop()
    static readonly OP_RETURN_DEP_ROOT_PREFIX: ByteString = toByteString("DEP_ROOT", true);

    @prop()
    static readonly allowedMultipliers: FixedArray<bigint, 16> = [
        2n, 3n, 4n, 5n, 6n, 7n, 8n, 9n,
        10n, 20n, 30n, 50n, 100n, 150n, 200n, 500n
    ] as FixedArray<bigint, 16>;

    constructor(
        usersRoot: ByteString,
        depositorsRoot: ByteString,
        lastBlock: bigint,
        bank: bigint,
        lockedBank: bigint,
        totalDeposits: bigint,
        activeUsers: bigint,
        owner: PubKeyHash
    ) {
        super(...arguments);
        this.usersRoot = usersRoot;
        this.depositorsRoot = depositorsRoot;
        this.lastBlock = lastBlock;
        this.bank = bank;
        this.lockedBank = lockedBank;
        this.totalDeposits = totalDeposits;
        this.activeUsers = activeUsers;
        this.owner = owner;
        assert(len(usersRoot) === 32n, "Invalid usersRoot length");
        assert(len(depositorsRoot) === 32n, "Invalid depositorsRoot length");
        assert(bank >= 0n, "Initial bank cannot be negative");
        assert(lockedBank >= 0n, "Initial lockedBank cannot be negative");
        assert(totalDeposits >= 0n, "Initial totalDeposits cannot be negative");
        assert(activeUsers >= 0n, "Initial activeUsers cannot be negative");
    }

    // --- Custom Static Merkle Methods ---

    @method()
    static validateMerkleProof(
        leaf: ByteString, // Use ByteString for hashes
        root: ByteString, // Use ByteString for hashes
        proof: MerklePath, // Use the defined MerklePath type
        index: bigint
    ): boolean {
        let computedHash: ByteString = leaf;

        for (let i = 0; i < BlockBetPoolMerkle.MERKLE_PROOF_DEPTH; i++) {
            const proofElement = proof[i];

            // Check if current node is left or right child using bitwise AND
            if (and(index, 1n) === 0n) {
                // Current node is left child (index is even)
                computedHash = hash256(computedHash + proofElement); // Use hash256
            } else {
                // Current node is right child (index is odd)
                computedHash = hash256(proofElement + computedHash); // Use hash256
            }

            // Move up to parent index using bitwise right shift
            index = rshift(index, 1n);
        }

        return computedHash === root;
    }

    @method()
    static updateMerkleRoot(
        newLeaf: ByteString, // Use ByteString for hashes
        proof: MerklePath,   // Proof contains sibling hashes (ByteString)
        index: bigint
    ): ByteString { // Returns the new root hash (ByteString)
        let currentHash: ByteString = newLeaf;

        for (let i = 0; i < BlockBetPoolMerkle.MERKLE_PROOF_DEPTH; i++) {
            const sibling = proof[i];
            if (and(index, 1n) === 0n) {
                 // Current node is left child (index is even)
                currentHash = hash256(currentHash + sibling); // Use hash256
            } else {
                 // Current node is right child (index is odd)
                currentHash = hash256(sibling + currentHash); // Use hash256
            }
            // Move up to the parent index for the next level
            index = rshift(index, 1n); // IMPORTANT: Update index inside the loop
        }
        return currentHash;
    }

    // --- Public Methods ---

    @method()
    public set_lastblock(
        targetBlockHeader: BlockHeader,
        coinbaseTx: ByteString,
        coinbaseTxId: Sha256, // Txid type (32-byte hash)
        merkleProof_block: MerkleProof // Use library type for block proof
      ) {
        // Validate PoW (Optional - can be expensive on-chain)
        // const target = Blockchain.bits2Target(targetBlockHeader.bits);
        // assert(
        //     Blockchain.isValidBlockHeader(targetBlockHeader, target),
        //     "Invalid header PoW"
        // );

        // Verify coinbase inclusion USING LIBRARY FUNCTION specifically for blocks
        const txInBlock = Blockchain.txInBlock(
            coinbaseTxId,
            targetBlockHeader,
            merkleProof_block,
            32 // Assuming 32 byte txid length
        );
        assert(txInBlock, 'Coinbase transaction not in block');

        // Get block height from coinbase
        const blockHeight = Blockchain.readBlockHeight(coinbaseTx);
        assert(
            blockHeight > this.lastBlock,
            "Block height must be greater than current last block"
        );

        // Update state
        this.lastBlock = blockHeight;

        // Construct outputs
        const contractOutput = this.buildStateOutput(this.ctx.utxo.value);
        let outputs: ByteString = contractOutput;
        if (this.changeAmount > 0n) {
            outputs += this.buildChangeOutput();
        }
        assert(hash256(outputs) === this.ctx.hashOutputs, 'hashOutputs mismatch');
    }

    @method()
    public compute_bet(
        userIndex: bigint,
        userData: ByteString,
        userMerklePath: MerklePath,
        targetBlockHeader: BlockHeader,
        coinbaseTxId: Sha256,
        coinbaseTx: ByteString,
        merkleProof_block: MerkleProof
    ) {
        assert(userIndex < MAX_ENTRIES, "Invalid user index");
        assert(len(userData) === USER_DATA_SIZE, "Invalid user data length");

        // 1. Verify user data using custom static method
        const userLeaf = hash256(userData); // Calculate leaf hash
        assert(
            BlockBetPoolMerkle.validateMerkleProof(userLeaf, this.usersRoot, userMerklePath, userIndex),
            'Invalid user Merkle proof'
        );

        // Unpack bet data
        const pubkeyHash = slice(userData, 0n, 20n);
        console.log("pubkeyHash", pubkeyHash);
        const amount = Utils.fromLEUnsigned(slice(userData, 20n, 28n)); // Original bet amount
        console.log("amount", amount);
        const targetBlock = Utils.fromLEUnsigned(slice(userData, 28n, 32n));
        console.log("targetBlock", targetBlock);
        const multiplierIndex = Utils.fromLEUnsigned(slice(userData, 33n, 35n));
        console.log("multiplierIndex", multiplierIndex);
        assert(multiplierIndex < 16n, "Invalid multiplier index");
        const multiplier = BlockBetPoolMerkle.allowedMultipliers[Number(multiplierIndex)];
        console.log("multiplier", multiplier);
        
        // Verify coinbase inclusion in block
        const txInBlock = Blockchain.txInBlock(
            coinbaseTxId,
            targetBlockHeader,
            merkleProof_block,
            32 // Assuming 32 byte txid length
        );
        assert(txInBlock, 'Coinbase transaction not in block');

        // Get block height from coinbase
        const blockHeight = Blockchain.readBlockHeight(coinbaseTx);
        assert(blockHeight === targetBlock, "Block height mismatch");
        
        // Update lastBlock if the target block is more recent
        // Store original lastBlock to check if it changed
        const originalLastBlock = this.lastBlock;
        if (this.lastBlock < targetBlock) {
            this.lastBlock = targetBlock;
        }
        
        // Calculate win condition
        const blockHash = hash256(targetBlockHeader.merkleRoot); // Use merkle root for randomness source
        const isWin = this.checkWinCondition(blockHash, multiplier);

        // Calculate payouts and update bank
        let userOutput = toByteString('');
        let ownerOutput = toByteString('');
        let amountToDeductFromContract = 0n; // Tracks satoshis leaving the contract UTXO

        if (isWin) {
             // Calculate payout based on amount, deduct fees
             const fee = amount / 100n; // Example 1% fee on principal
             const payoutBase = amount - fee;
             const fullPayout = payoutBase * multiplier; // Payout based on multiplier
             let ownerFee = 0n; // Declare ownerFee here
             // Ensure minimum owner fee of 1 satoshi
             if (ownerFee < 1n) {
                 ownerFee = 1n;
             }
             const userPayout = fullPayout - ownerFee;

             // Calculate the net change to the bank (profit paid out beyond the initial bet)
             const profitPaidOut = userPayout - payoutBase; // How much more than the (fee-adjusted) principal is paid

             // Ensure bank can cover the PROFIT portion of the payout
             assert(this.bank >= profitPaidOut, "Insufficient bank funds for payout profit");

             // Update state for a win
             this.bank -= profitPaidOut; // Bank only covers the profit part
             this.lockedBank -= amount;   // Release the locked principal

             amountToDeductFromContract = userPayout + ownerFee; // Total sats leaving contract UTXO
             userOutput = Utils.buildPublicKeyHashOutput(Ripemd160(pubkeyHash), userPayout);
             ownerOutput = Utils.buildPublicKeyHashOutput(this.owner, ownerFee);
        } else {
             // Loss: Bet amount moves from lockedBank to bank
             this.bank += amount;
             this.lockedBank -= amount;
             amountToDeductFromContract = 0n; // No funds leave the contract UTXO
        }

        // Ensure state consistency
        assert(this.bank >= 0n, "Bank cannot be negative after bet computation");
        assert(this.lockedBank >= 0n, "Locked bank cannot be negative after bet computation");

        // 2. Update the user tree using custom static method
        const newUsersRoot = BlockBetPoolMerkle.updateMerkleRoot(
            BlockBetPoolMerkle.EMPTY_USER_LEAF, // New leaf (empty)
            userMerklePath,                     // Sibling path
            userIndex                           // Index of the leaf being updated
        );
        this.usersRoot = newUsersRoot; // Update state root
        this.activeUsers--;

        // 3. Build outputs including OP_RETURN
        const opReturnOutput = Utils.buildOpreturnScript(BlockBetPoolMerkle.OP_RETURN_USER_ROOT_PREFIX + newUsersRoot);
        const newBalance = this.ctx.utxo.value - amountToDeductFromContract;
        const contractOutput = this.buildStateOutput(newBalance);

        let outputs = contractOutput; // Start with contract state output
        if (isWin) {
            outputs += userOutput + ownerOutput; // Add payout outputs if win
        }
        outputs += Utils.buildOutput(opReturnOutput, 0n); // Add OP_RETURN output

        if (this.changeAmount > 0n) {
            outputs += this.buildChangeOutput();
        }
        assert(hash256(outputs) === this.ctx.hashOutputs, "Outputs mismatch");
    }

    @method()
    public add_bet(
        userIndex: bigint,
        newUserBetData: ByteString,
        emptySlotMerklePath: MerklePath // Use the defined MerklePath type
    ) {
        assert(len(newUserBetData) === USER_DATA_SIZE, "Invalid new user data length");
        assert(userIndex < MAX_ENTRIES, "Invalid user index");

        // 1. Verify the target slot is empty using custom static method
        assert(
            BlockBetPoolMerkle.validateMerkleProof(BlockBetPoolMerkle.EMPTY_USER_LEAF, this.usersRoot, emptySlotMerklePath, userIndex),
            'User slot merkle proof mismatch - slot not empty'
        );

        // Unpack bet details
        const amount = Utils.fromLEUnsigned(slice(newUserBetData, 20n, 28n));
        const targetBlock = Utils.fromLEUnsigned(slice(newUserBetData, 28n, 32n));
        const multiplierIndex = Utils.fromLEUnsigned(slice(newUserBetData, 33n, 35n));
        assert(multiplierIndex < 16n, "Invalid multiplier index");
        const multiplier = BlockBetPoolMerkle.allowedMultipliers[Number(multiplierIndex)];

        // Validate bet parameters
        assert(amount > 0n, "Invalid amount");
        assert(targetBlock > this.lastBlock, "Target block must be in the future");
        assert(targetBlock < this.lastBlock + BET_EXPIRY, "Expiry too long");

        // Check reserve requirement *before* updating state
        const requiredReserve = amount * (multiplier - 1n); // Potential profit to cover
        // Ensure the current liquid bank (before moving the bet amount) can cover the bet principal AND the potential profit
        assert(this.bank >= amount + requiredReserve, "Bank reserve insufficient for bet principal + multiplier profit");

        // Update state: Move bet amount from bank to lockedBank
        this.lockedBank += amount;
        this.bank -= amount; // Decrease liquid bank
        assert(this.bank >= 0n, "Bank cannot be negative after adding bet"); // Sanity check

        // 2. Update the user tree using custom static method
        const newUserLeaf = hash256(newUserBetData); // Calculate new leaf hash
        const newUsersRoot = BlockBetPoolMerkle.updateMerkleRoot(
            newUserLeaf,
            emptySlotMerklePath, // Sibling path corresponds to the empty slot
            userIndex
        );
        this.usersRoot = newUsersRoot; // Update state root
        this.activeUsers++;

        // 3. Build outputs including OP_RETURN (0 sats)
        const opReturnOutput = Utils.buildOpreturnScript(BlockBetPoolMerkle.OP_RETURN_USER_ROOT_PREFIX + newUsersRoot);
        // Contract UTXO balance increases by the bet amount deposited
        const newBalanceWithBet = this.ctx.utxo.value + amount;
        const contractOutput = this.buildStateOutput(newBalanceWithBet);

        // Outputs: Contract state first, then OP_RETURN
        let outputs = contractOutput + Utils.buildOutput(opReturnOutput, 0n);
        if (this.changeAmount > 0n) {
            outputs += this.buildChangeOutput();
        }
        assert(hash256(outputs) === this.ctx.hashOutputs, "Invalid outputs hash");
    }

    @method()
    public deposit(
        depositIndex: bigint,
        pubkeyHash: PubKeyHash,
        amount: bigint,
        emptySlotMerklePath: MerklePath // Use the defined MerklePath type
    ) {
        assert(depositIndex < MAX_ENTRIES, "Invalid deposit index");
        assert(amount > 0n, "Deposit amount must be positive");

        // 1. Verify the target deposit slot is empty using custom static method
        assert(
            BlockBetPoolMerkle.validateMerkleProof(BlockBetPoolMerkle.EMPTY_DEPOSIT_LEAF, this.depositorsRoot, emptySlotMerklePath, depositIndex),
            'Deposit slot merkle proof mismatch - slot not empty'
        );

        // Create new deposit data entry
        const newDepositData = pubkeyHash + Utils.toLEUnsigned(amount, 8n);
        assert(len(newDepositData) === DEPOSIT_DATA_SIZE, "Internal error: invalid deposit data size");

        // 2. Update the depositors tree using custom static method
        const newDepositLeaf = hash256(newDepositData); // Calculate new leaf hash
        const newDepositorsRoot = BlockBetPoolMerkle.updateMerkleRoot(
            newDepositLeaf,
            emptySlotMerklePath, // Sibling path corresponds to the empty slot
            depositIndex
        );
        this.depositorsRoot = newDepositorsRoot; // Update state root

        // Update totals
        this.bank += amount; // Deposit increases liquid bank
        this.totalDeposits += amount; // Tracks original deposit amounts

        // 3. Build outputs including OP_RETURN (0 sats)
        const opReturnOutput = Utils.buildOpreturnScript(BlockBetPoolMerkle.OP_RETURN_DEP_ROOT_PREFIX + newDepositorsRoot); // Creates 0-sat output
        const newBalance = this.ctx.utxo.value + amount; // Contract UTXO increases by deposit
        const contractOutput = this.buildStateOutput(newBalance);

        // Order: Contract State, OP_RETURN
        let outputs = contractOutput + Utils.buildOutput(opReturnOutput, 0n);
        if (this.changeAmount > 0n) {
            outputs += this.buildChangeOutput();
        }
        assert(hash256(outputs) === this.ctx.hashOutputs, "Invalid outputs hash");
    }

    @method()
    public withdraw(
        depositIndex: bigint,
        depositorData: ByteString,
        depositorMerklePath: MerklePath, // Use the defined MerklePath type
        pubkey: PubKey,
        sig: Sig
    ) {
        assert(depositIndex < MAX_ENTRIES, "Invalid deposit index");
        assert(len(depositorData) === DEPOSIT_DATA_SIZE, "Invalid depositor data length");

        // 1. Verify the depositor data exists using custom static method
        const depositorLeaf = hash256(depositorData); // Calculate leaf hash
        assert(
            BlockBetPoolMerkle.validateMerkleProof(depositorLeaf, this.depositorsRoot, depositorMerklePath, depositIndex),
            'Invalid depositor Merkle proof'
        );

        // Extract data and verify ownership
        const storedPubkeyHash = slice(depositorData, 0n, 20n);
        assert(hash160(pubkey) === storedPubkeyHash, "PubKey hash mismatch");
        assert(this.checkSig(sig, pubkey), "Invalid signature");

        // --- Refactored Payout Calculation (Includes Loss Sharing) ---
        const depositAmount = Utils.fromLEUnsigned(slice(depositorData, 20n, 28n)); // Original amount deposited
        assert(this.totalDeposits >= depositAmount, "Internal error: deposit amount exceeds total deposits recorded"); // Sanity check

        // Calculate payout based on proportional share of the *current liquid bank*
        // Payout = (User's Original Deposit / Current Total Deposits) * Current Liquid Bank
        let payout = 0n;
        if (this.totalDeposits > 0n) { // Avoid division by zero
             // Use precise bigint arithmetic; result is floored
             payout = (depositAmount * this.bank) / this.totalDeposits;
        } else {
             // If totalDeposits is 0 (e.g., last depositor withdrawing), payout should be 0
             // unless bank somehow has funds, which indicates an inconsistency.
             // An assert(this.bank == 0n, 'Bank non-zero with zero total deposits') could be added if desired.
             payout = 0n;
        }

        // Ensure payout doesn't exceed the available liquid bank
        assert(this.bank >= payout, "Insufficient available bank funds for calculated withdrawal");
        // --- End Refactored Payout Calculation ---

        // Update state values
        this.bank -= payout;               // Decrease bank by the actual payout amount
        this.totalDeposits -= depositAmount; // Decrease total deposits by the original deposited amount

        // Ensure totals don't go negative
        assert(this.bank >= 0n, "Bank cannot be negative after withdrawal");
        assert(this.totalDeposits >= 0n, "Total deposits cannot be negative after withdrawal");


        // 2. Update the depositors tree using custom static method (remove depositor)
        const newDepositorsRoot = BlockBetPoolMerkle.updateMerkleRoot(
            BlockBetPoolMerkle.EMPTY_DEPOSIT_LEAF, // New leaf (empty)
            depositorMerklePath,                   // Sibling path
            depositIndex                           // Index of the leaf being updated
        );
        this.depositorsRoot = newDepositorsRoot; // Update state root

        // 3. Build outputs including OP_RETURN (0 sats)
        const userOutput = Utils.buildPublicKeyHashOutput(Ripemd160(storedPubkeyHash), payout); // Payout calculated above
        const opReturnOutput = Utils.buildOpreturnScript(BlockBetPoolMerkle.OP_RETURN_DEP_ROOT_PREFIX + newDepositorsRoot); // Creates 0-sat output
        const newContractBalance = this.ctx.utxo.value - payout; // Contract UTXO decreases by payout
        const contractOutput = this.buildStateOutput(newContractBalance);

        // Order: Contract State, User Payout, OP_RETURN
        let outputs = contractOutput + userOutput + Utils.buildOutput(opReturnOutput, 0n);
        if (this.changeAmount > 0n) {
            outputs += this.buildChangeOutput();
        }
        assert(hash256(outputs) === this.ctx.hashOutputs, "Outputs mismatch");
    }

    // Helper function to check win condition (Internal - unchanged)
    @method()
    private checkWinCondition(blockHash: ByteString, multiplier: bigint): boolean {
        // Ensure blockhash is long enough and multiplier is valid before slicing/modulo
        assert(len(blockHash) >= 8n, "Block hash too short for randomness");
        assert(multiplier > 0n, "Multiplier must be positive");

        // Use last 8 bytes for pseudo-random number
        const hashSlice = slice(blockHash, len(blockHash) - 8n);
        const randomNumber = Utils.fromLEUnsigned(hashSlice);
        console.log("randomNumber", randomNumber);
        // Win if the number is perfectly divisible by the multiplier
        return (randomNumber % multiplier) === 0n;
    }


    // --- Static buildTx methods (Updated for Consistency and Loss Sharing) ---

    // Static buildTxForSetLastBlock (Unchanged fundamentally, added )
    static async buildTxForSetLastBlock(
        current: BlockBetPoolMerkle,
        options: MethodCallOptions<BlockBetPoolMerkle>,
        targetBlockHeader: BlockHeader,
        coinbaseTx: ByteString,
        coinbaseTxId: Sha256, // Use Sha256 type
        merkleProof_block: MerkleProof // Use library type
    ): Promise<ContractTransaction> {
        const nextInstance = current.next();
        const blockHeight = Blockchain.readBlockHeight(coinbaseTx);

        // Update state in next instance
        nextInstance.lastBlock = blockHeight;
        // Copy other state properties (ensure all are copied)
        nextInstance.usersRoot = current.usersRoot;
        nextInstance.depositorsRoot = current.depositorsRoot;
        nextInstance.bank = current.bank;
        nextInstance.lockedBank = current.lockedBank;
        nextInstance.totalDeposits = current.totalDeposits;
        nextInstance.activeUsers = current.activeUsers;
        nextInstance.owner = current.owner;

        const tx = new bsv.Transaction()
            .addInput(current.buildContractInput()) // Pass UTXO if provided
            .addOutput(new bsv.Transaction.Output({
                script: nextInstance.lockingScript,
                satoshis: current.balance // Balance unchanged in this method
            }));

        if (options.changeAddress) {
            tx.change(options.changeAddress); 
        } else {
             tx.feePerKb(1); // Default fee rate if no change address
        }

        return {
            tx: tx,
            atInputIndex: 0,
            nexts: [{
                instance: nextInstance,
                balance: current.balance,
                atOutputIndex: 0
            }]
        };
    }

    // Static buildTxForDeposit (Updated OP_RETURN sats, fees, state copy)
    static async buildTxForDeposit(
        current: BlockBetPoolMerkle,
        options: MethodCallOptions<BlockBetPoolMerkle>,
        depositIndex: bigint,
        pubkeyHash: PubKeyHash,
        amount: bigint,
        emptySlotMerklePath: MerklePath
    ): Promise<ContractTransaction> {
        const nextInstance = current.next();
        const newDepositData = pubkeyHash + Utils.toLEUnsigned(amount, 8n);
        const newDepositLeaf = hash256(newDepositData);
        // Calculate new root off-chain using the same static method
        const newDepositorsRoot = BlockBetPoolMerkle.updateMerkleRoot(
            newDepositLeaf,
            emptySlotMerklePath,
            depositIndex
        );

        // Update state in next instance mirroring on-chain logic
        nextInstance.depositorsRoot = newDepositorsRoot;
        nextInstance.bank = current.bank + amount; // Mirror on-chain update
        nextInstance.totalDeposits = current.totalDeposits + amount; // Mirror on-chain update
        // Copy other state properties
        nextInstance.usersRoot = current.usersRoot;
        nextInstance.lastBlock = current.lastBlock;
        nextInstance.lockedBank = current.lockedBank;
        nextInstance.activeUsers = current.activeUsers;
        nextInstance.owner = current.owner;

        const opReturnOutputHex = Utils.buildOpreturnScript(BlockBetPoolMerkle.OP_RETURN_DEP_ROOT_PREFIX + newDepositorsRoot);
        const newBalance = current.balance + Number(amount); // Contract UTXO value increases

        const tx = new bsv.Transaction()
            .addInput(current.buildContractInput())
             // Output order: Contract State, OP_RETURN
            .addOutput(new bsv.Transaction.Output({
                script: nextInstance.lockingScript,
                satoshis: newBalance
            }))
            .addOutput(new bsv.Transaction.Output({
                script: bsv.Script.fromHex(opReturnOutputHex),
                satoshis: 0 // <<< Standardized to 0 sats
            }));

        if (options.changeAddress) {
            tx.change(options.changeAddress); 
        } else {
            tx.feePerKb(1); // Default fee rate
        }

        console.log("Building deposit TX. Next state:", {
            depositorsRoot: nextInstance.depositorsRoot,
            bank: nextInstance.bank,
            totalDeposits: nextInstance.totalDeposits,
            balance: newBalance
        });

        return {
            tx: tx,
            atInputIndex: 0,
            nexts: [{
                instance: nextInstance,
                balance: newBalance,
                atOutputIndex: 0
            }]
        };
    }

    // Static buildTxForAddBet (Updated OP_RETURN sats, fees, state copy)
    static async buildTxForAddBet(
        current: BlockBetPoolMerkle,
        options: MethodCallOptions<BlockBetPoolMerkle>,
        userIndex: bigint,
        newUserBetData: ByteString,
        emptySlotMerklePath: MerklePath
    ): Promise<ContractTransaction> {
        const nextInstance = current.next();
        const amount = Utils.fromLEUnsigned(slice(newUserBetData, 20n, 28n));

        // Calculate new root off-chain
        const newUserLeaf = hash256(newUserBetData);
        const newUsersRoot = BlockBetPoolMerkle.updateMerkleRoot(
            newUserLeaf,
            emptySlotMerklePath,
            userIndex
        );

        // Update state in next instance mirroring on-chain logic
        nextInstance.usersRoot = newUsersRoot;
        nextInstance.lockedBank = current.lockedBank + amount; // Mirror on-chain update
        nextInstance.bank = current.bank - amount; // Mirror on-chain update
        nextInstance.activeUsers = current.activeUsers + 1n; // Mirror on-chain update
        // Copy other properties
        nextInstance.depositorsRoot = current.depositorsRoot;
        nextInstance.lastBlock = current.lastBlock;
        nextInstance.totalDeposits = current.totalDeposits;
        nextInstance.owner = current.owner;

        // Off-chain check for consistency (optional, but good practice)
        if (nextInstance.bank < 0n) {
             throw new Error("Off-chain check failed: Bank would become negative.");
        }

        // Create OP_RETURN output for the new root
        const opReturnOutputHex = Utils.buildOpreturnScript(BlockBetPoolMerkle.OP_RETURN_USER_ROOT_PREFIX + newUsersRoot);

        // Build transaction
        const newBalance = current.balance + Number(amount); // Bet amount is added to contract UTXO value initially

        const tx = new bsv.Transaction()
            .addInput(current.buildContractInput())
             // Output order: Contract State, OP_RETURN
            .addOutput(new bsv.Transaction.Output({
                script: nextInstance.lockingScript,
                satoshis: newBalance
            }))
            .addOutput(new bsv.Transaction.Output({
                script: bsv.Script.fromHex(opReturnOutputHex),
                satoshis: 0 // <<< Standardized to 0 sats
            }));

        if (options.changeAddress) {
             tx.change(options.changeAddress); 
        } else {
            tx.feePerKb(1); // Default fee rate
        }

        console.log("Building add_bet TX. Next state:", {
            usersRoot: nextInstance.usersRoot,
            bank: nextInstance.bank,
            lockedBank: nextInstance.lockedBank,
            activeUsers: nextInstance.activeUsers,
            balance: newBalance
        });

        return {
            tx: tx,
            atInputIndex: 0,
            nexts: [{
                instance: nextInstance,
                balance: newBalance,
                atOutputIndex: 0
            }]
        };
    }


    // Static buildTxForWithdraw (Updated with Loss Sharing Logic, OP_RETURN sats, fees, state copy)
    static async buildTxForWithdraw(
        current: BlockBetPoolMerkle,
        options: MethodCallOptions<BlockBetPoolMerkle>,
        depositIndex: bigint,
        depositorData: ByteString,
        depositorMerklePath: MerklePath,
        pubkey: PubKey, // Context needed for hash comparison maybe, but not directly used in tx build
        sig: Sig // Not used in TX build
    ): Promise<ContractTransaction> {
        const nextInstance = current.next();

        // Extract data needed for calculations
        const storedPubkeyHash = slice(depositorData, 0n, 20n);
        const depositAmount = Utils.fromLEUnsigned(slice(depositorData, 20n, 28n));

        // --- Mirror the NEW Payout Calculation (Includes Loss Sharing) ---
        let payout = 0n;
        const currentBank = current.bank;
        const currentTotalDeposits = current.totalDeposits;

        if (currentTotalDeposits > 0n) {
            payout = (depositAmount * currentBank) / currentTotalDeposits; // BigInt division (floor)
        } else {
            payout = 0n; // Match on-chain logic for edge case
        }
        // Off-chain check mirroring the on-chain assert
        if (currentBank < payout) {
             throw new Error(`Off-chain calculation error or insufficient funds: bank (${currentBank}) < payout (${payout})`);
        }
        // --- End Mirrored Payout Calculation ---

        // Calculate new merkle root off-chain
        const newDepositorsRoot = BlockBetPoolMerkle.updateMerkleRoot(
            BlockBetPoolMerkle.EMPTY_DEPOSIT_LEAF,
            depositorMerklePath,
            depositIndex
        );

        // --- Update state in next instance mirroring on-chain logic ---
        nextInstance.depositorsRoot = newDepositorsRoot;
        nextInstance.bank = currentBank - payout;               // Use calculated payout
        nextInstance.totalDeposits = currentTotalDeposits - depositAmount; // Use original deposit amount
        // Copy other state properties
        nextInstance.usersRoot = current.usersRoot;
        nextInstance.lastBlock = current.lastBlock;
        nextInstance.lockedBank = current.lockedBank; // lockedBank is unchanged by withdrawal
        nextInstance.activeUsers = current.activeUsers;
        nextInstance.owner = current.owner;

        // Sanity check state update off-chain
        if (nextInstance.bank < 0n || nextInstance.totalDeposits < 0n) {
             throw new Error(`Off-chain state update error: Negative bank (${nextInstance.bank}) or totalDeposits (${nextInstance.totalDeposits})`);
        }
        // --- End State Update ---


        // Build the withdrawal payment output
        const userOutput = Utils.buildPublicKeyHashOutput(Ripemd160(storedPubkeyHash), payout);

        // Create OP_RETURN output for the new root (0 sats)
        const opReturnOutputHex = Utils.buildOpreturnScript(BlockBetPoolMerkle.OP_RETURN_DEP_ROOT_PREFIX + newDepositorsRoot);

        // Build transaction
        const newBalance = current.balance - Number(payout); // Contract balance reduced by payout
        if (newBalance < 0) {
            throw new Error(`Calculated new contract balance is negative (${newBalance}). Payout: ${payout}, Current Balance: ${current.balance}`);
        }

        const tx = new bsv.Transaction()
            .addInput(current.buildContractInput()) // Pass utxo if available
             // Output order: Contract, User Payout, OP_RETURN
            .addOutput(new bsv.Transaction.Output({
                script: nextInstance.lockingScript,
                satoshis: newBalance // Contract state output
            }))
            // .addOutput(new bsv.Transaction.Output({
            //     script: bsv.Script.fromHex(userOutput.toString()),
            //     satoshis: Number(payout) // User payout
            // }))
            .addOutput(new bsv.Transaction.Output({
                script: bsv.Script.fromHex(
                    Utils.buildPublicKeyHashScript(Ripemd160(storedPubkeyHash))
                ),
                satoshis: Number(payout)
            }))
            .addOutput(new bsv.Transaction.Output({
                script: bsv.Script.fromHex(opReturnOutputHex), // Use the hex string
                satoshis: 0 // OP_RETURN has 0 value <<< Standardized
            }));

        if (options.changeAddress) {
             tx.change(options.changeAddress); 
        } else {
            tx.feePerKb(1); // Default fee rate
        }

        console.log("Building withdraw TX. Payout:", payout, "Next state:", {
            depositorsRoot: nextInstance.depositorsRoot,
            bank: nextInstance.bank,
            totalDeposits: nextInstance.totalDeposits,
            balance: newBalance
        });

        return {
            tx: tx,
            atInputIndex: 0,
            nexts: [{
                instance: nextInstance,
                balance: newBalance,
                atOutputIndex: 0 // Contract state is at output index 0
            }]
        };
    }

    // Static buildTxForComputeBet (OP_RETURN already 0, ensure state mirroring is correct)
    static async buildTxForComputeBet(
        current: BlockBetPoolMerkle,
        options: MethodCallOptions<BlockBetPoolMerkle>,
        userIndex: bigint,
        userData: ByteString,
        userMerklePath: MerklePath,
        targetBlockHeader: BlockHeader,
        coinbaseTxId: Sha256,
        coinbaseTx: ByteString,
        merkleProof_block: MerkleProof
    ): Promise<ContractTransaction> {
        const nextInstance = current.next();

        // Unpack bet data needed for logic
        const pubkeyHash = slice(userData, 0n, 20n);
        const amount = Utils.fromLEUnsigned(slice(userData, 20n, 28n));
        const targetBlock = Utils.fromLEUnsigned(slice(userData, 28n, 32n));
        const multiplierIndex = Utils.fromLEUnsigned(slice(userData, 33n, 35n));
        const multiplier = BlockBetPoolMerkle.allowedMultipliers[Number(multiplierIndex)];

        console.log("Detailed bet data:", {
            amount: amount.toString(),
            multiplier: multiplier.toString(),
            currentBank: current.bank.toString(),
            currentLockedBank: current.lockedBank.toString(),
            currentBalance: current.balance.toString()
        });

        // --- Determine Win/Loss Off-chain ---
        const blockHash = hash256(targetBlockHeader.merkleRoot);
        let isWin = false;
        // if (len(blockHash) >= 8n && multiplier > 0n) {
        //     const hashSlice = slice(blockHash, len(blockHash) - 8n);
        //     const randomNumber = Utils.fromLEUnsigned(hashSlice);
        //     isWin = (randomNumber % multiplier) === 0n;
        //     console.log("Win condition check:", { isWin, randomNumber: randomNumber.toString() });
        // } else {
        //     console.warn("Warning: Could not reliably determine win condition off-chain due to short blockhash or invalid multiplier.");
        // }
        isWin = current.checkWinCondition(blockHash, multiplier);
        // Calculate new merkle root off-chain (same for win/loss)
        const newUsersRoot = BlockBetPoolMerkle.updateMerkleRoot(
            BlockBetPoolMerkle.EMPTY_USER_LEAF,
            userMerklePath,
            userIndex
        );

        // Build the base transaction
        const tx = new bsv.Transaction().addInput(current.buildContractInput());

        // Variables to hold final state values and payout outputs
        let finalBank: bigint;
        let finalLockedBank: bigint;
        const finalActiveUsers = current.activeUsers - 1n; // Always decreases
        let finalContractBalance: number;
        const payoutOutputs: bsv.Transaction.Output[] = []; // Array for user/owner payouts

        if (isWin) {
            // Calculations specific to win
            const fee = amount / 100n;
            const payoutBase = amount - fee;
            const fullPayout = payoutBase * multiplier;
            let ownerFee = fullPayout / 100n; // Calculate locally
            if (ownerFee < 1n) { ownerFee = 1n; } // Apply minimum fee
            const userPayout = fullPayout - ownerFee;
            const profitPaidOut = userPayout - payoutBase;

            console.log("Win payout details (buildTx):", {
                fee: fee.toString(), payoutBase: payoutBase.toString(), fullPayout: fullPayout.toString(),
                ownerFee: ownerFee.toString(), userPayout: userPayout.toString(), profitPaidOut: profitPaidOut.toString()
            });

            // Calculate final state values for win
            finalBank = current.bank - profitPaidOut;
            finalLockedBank = current.lockedBank - amount;
            const amountToDeduct = userPayout + ownerFee;
            finalContractBalance = current.balance - Number(amountToDeduct);

            // Create payout outputs directly
            payoutOutputs.push(new bsv.Transaction.Output({
                script: bsv.Script.fromHex(Utils.buildPublicKeyHashScript(Ripemd160(pubkeyHash))),
                satoshis: Number(userPayout)
            }));
            payoutOutputs.push(new bsv.Transaction.Output({
                script: bsv.Script.fromHex(Utils.buildPublicKeyHashScript(current.owner)),
                satoshis: Number(ownerFee) // Use the locally calculated ownerFee
            }));

        } else {
            // Calculations/State for loss
            finalBank = current.bank + amount;
            finalLockedBank = current.lockedBank - amount;
            finalContractBalance = current.balance; // No sats leave contract

            // No payoutOutputs needed for loss
        }

        // Off-chain sanity checks
        if (finalBank < 0n || finalLockedBank < 0n || finalContractBalance < 0) {
             throw new Error(`Off-chain state update error: Negative bank (${finalBank}), lockedBank (${finalLockedBank}), or balance (${finalContractBalance})`);
        }

        // Set final state in nextInstance
        nextInstance.usersRoot = newUsersRoot;
        nextInstance.activeUsers = finalActiveUsers;
        nextInstance.bank = finalBank;
        nextInstance.lockedBank = finalLockedBank;
        // Copy other state properties...
        nextInstance.depositorsRoot = current.depositorsRoot;
        // Copy lastBlock and apply the update if needed
        nextInstance.lastBlock = current.lastBlock;
        if (nextInstance.lastBlock < targetBlock) {
            nextInstance.lastBlock = targetBlock;
        }
        nextInstance.totalDeposits = current.totalDeposits;
        nextInstance.owner = current.owner;
        // Create OP_RETURN output
        const opReturnOutputHex = Utils.buildOpreturnScript(BlockBetPoolMerkle.OP_RETURN_USER_ROOT_PREFIX + newUsersRoot);
        const opReturnOutput = new bsv.Transaction.Output({
            script: bsv.Script.fromHex(opReturnOutputHex),
            satoshis: 0
        });

        // Add outputs to transaction in correct order: Contract State, Payouts (if win), OP_RETURN
        tx.addOutput(new bsv.Transaction.Output({
            script: nextInstance.lockingScript,
            satoshis: finalContractBalance
        }));

        payoutOutputs.forEach(output => tx.addOutput(output)); // Add user/owner payouts if they exist

        tx.addOutput(opReturnOutput); // Add OP_RETURN

        // Add change output
        if (options.changeAddress) {
             tx.change(options.changeAddress);
        } else {
            tx.feePerKb(1);
        }

        console.log("Final transaction details (refactored):", {
            outputs: tx.outputs.map(out => ({ script: out.script.toHex().substring(0, 20) + "...", satoshis: out.satoshis })),
            totalOutput: tx.outputs.reduce((sum, out) => sum + out.satoshis, 0)
        });

        return {
            tx: tx,
            atInputIndex: 0,
            nexts: [{
                instance: nextInstance,
                balance: finalContractBalance,
                atOutputIndex: 0
            }]
        };
    }
}