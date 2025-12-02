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
    rshift            // Import for bitwise right shift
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
    bank: bigint;

    @prop(true)
    lockedBank: bigint;

    @prop(true)
    totalDeposits: bigint;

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
        // Validate PoW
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
            32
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
        userMerklePath: MerklePath, // Use the defined MerklePath type
        targetBlockHeader: BlockHeader
    ) {
        assert(userIndex < MAX_ENTRIES, "Invalid user index");
        assert(len(userData) === USER_DATA_SIZE, "Invalid user data length");

        // 1. Verify user data using custom static method
        const userLeaf = hash256(userData); // Calculate leaf hash
        assert(
            BlockBetPoolMerkle.validateMerkleProof(userLeaf, this.usersRoot, userMerklePath, userIndex),
            'Invalid user Merkle proof'
        );

        // Unpack bet data... (rest of unpacking logic is the same)
        const pubkeyHash = slice(userData, 0n, 20n);
        const amount = Utils.fromLEUnsigned(slice(userData, 20n, 28n));
        const targetBlock = Utils.fromLEUnsigned(slice(userData, 28n, 32n));
        const multiplierIndex = Utils.fromLEUnsigned(slice(userData, 33n, 35n));
        assert(multiplierIndex < 16n, "Invalid multiplier index");
        const multiplier = BlockBetPoolMerkle.allowedMultipliers[Number(multiplierIndex)];

        // Validate block header... (same logic)
        const target = Blockchain.bits2Target(targetBlockHeader.bits);
        assert(Blockchain.isValidBlockHeader(targetBlockHeader, target), "Invalid header");
        assert(targetBlockHeader.time === targetBlock, "Block identifier mismatch");

        // Calculate win condition... (same logic)
        const blockHash = hash256(targetBlockHeader.merkleRoot);
        const isWin = this.checkWinCondition(blockHash, multiplier);

        // Calculate payouts and update bank... (same logic)
        const betAmount = amount - amount / 100n;
        let userOutput = toByteString('');
        let ownerOutput = toByteString('');
        let amountToDeductFromContract = 0n;
        if (isWin) {
            const fullPayout = betAmount * multiplier;
            const ownerFee = fullPayout / 100n;
            const userPayout = fullPayout - ownerFee;
            const requiredFromBank = userPayout - betAmount;
            assert(this.bank >= requiredFromBank, "Insufficient bank funds for payout");
            this.bank -= requiredFromBank;
            this.lockedBank -= betAmount;
            amountToDeductFromContract = userPayout + ownerFee;
            userOutput = Utils.buildPublicKeyHashOutput(Ripemd160(pubkeyHash), userPayout);
            ownerOutput = Utils.buildPublicKeyHashOutput(this.owner, ownerFee);
        } else {
            this.bank += betAmount;
            this.lockedBank -= betAmount;
            amountToDeductFromContract = 0n;
        }

        // 2. Update the user tree using custom static method
        const newUsersRoot = BlockBetPoolMerkle.updateMerkleRoot(
            BlockBetPoolMerkle.EMPTY_USER_LEAF, // New leaf (empty)
            userMerklePath,                     // Sibling path
            userIndex                           // Index of the leaf being updated
        );
        this.usersRoot = newUsersRoot; // Update state root
        this.activeUsers--;

        // 3. Build outputs including OP_RETURN... (same logic)
        const opReturnOutput = Utils.buildOpreturnScript(BlockBetPoolMerkle.OP_RETURN_USER_ROOT_PREFIX + newUsersRoot);
        const newBalance = this.ctx.utxo.value - amountToDeductFromContract;
        const contractOutput = this.buildStateOutput(newBalance);
        let outputs = toByteString('');
        if (isWin) {
            outputs = contractOutput + userOutput + ownerOutput + opReturnOutput ;
        } else {
            outputs =contractOutput + opReturnOutput ;
        }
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


        this.lockedBank += amount;
        // Move the bet amount from bank to lockedBank
        this.bank -= amount;

        const requiredReserve = amount * (multiplier - 1n);
        // Check if the *remaining* bank can cover the potential profit
        assert(this.bank >= requiredReserve, "Bank reserve insufficient for multiplier profit");

        // 2. Update the user tree using custom static method
        const newUserLeaf = hash256(newUserBetData); // Calculate new leaf hash
        const newUsersRoot = BlockBetPoolMerkle.updateMerkleRoot(
            newUserLeaf,
            emptySlotMerklePath, // Sibling path corresponds to the empty slot
            userIndex
        );
        this.usersRoot = newUsersRoot; // Update state root
        this.activeUsers++;

        // 3. Build outputs including OP_RETURN
        const opReturnOutput = Utils.buildOpreturnScript(BlockBetPoolMerkle.OP_RETURN_USER_ROOT_PREFIX + newUsersRoot);
        const newBalanceWithBet = this.ctx.utxo.value + amount;
        const contractOutput = this.buildStateOutput(newBalanceWithBet);
        // Outputs: Contract state first, then OP_RETURN
        let outputs = contractOutput + opReturnOutput;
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

        // Create new deposit data entry... (same logic)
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

        // Update totals... (same logic)
        this.bank += amount;
        this.totalDeposits += amount;

        // 3. Build outputs including OP_RETURN... (same logic)
        const opReturnOutput = Utils.buildOpreturnScript(BlockBetPoolMerkle.OP_RETURN_DEP_ROOT_PREFIX + newDepositorsRoot);
        const newBalance = this.ctx.utxo.value + amount;
        const contractOutput = this.buildStateOutput(newBalance);
        let outputs = contractOutput; 
        outputs += Utils.buildOutput(opReturnOutput, 1n);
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

        // Extract data and verify ownership... (same logic)
        const storedPubkeyHash = slice(depositorData, 0n, 20n);
        assert(hash160(pubkey) === storedPubkeyHash, "PubKey hash mismatch");
        assert(this.checkSig(sig, pubkey), "Invalid signature");

        // Calculate withdrawal amount... (same logic)
        const depositAmount = Utils.fromLEUnsigned(slice(depositorData, 20n, 28n));
        assert(this.totalDeposits > 0n, "Cannot withdraw when total deposits is zero");
        let profitShare = 0n;
        // Profit calculation based on free bank vs total deposits
        if (this.bank > this.totalDeposits - this.lockedBank) { // Check profit against non-locked bank
             const liquidBank = this.bank; // Bank already excludes locked funds
             const profit = liquidBank - (this.totalDeposits - depositAmount); // Profit available relative to *other* deposits
             if (profit > 0n) { // Ensure profit is positive
                 profitShare = (depositAmount * profit) / (this.totalDeposits - depositAmount); // Share based on proportion to *other* deposits
             }
        }

        const payout = depositAmount + profitShare;
        assert(this.bank >= payout, "Insufficient available bank funds for withdrawal"); // Check against current bank

        // Update state values... (same logic)
        this.bank -= payout;
        this.totalDeposits -= depositAmount;

        // 2. Update the depositors tree using custom static method
        const newDepositorsRoot = BlockBetPoolMerkle.updateMerkleRoot(
            BlockBetPoolMerkle.EMPTY_DEPOSIT_LEAF, // New leaf (empty)
            depositorMerklePath,                   // Sibling path
            depositIndex                           // Index of the leaf being updated
        );
        this.depositorsRoot = newDepositorsRoot; // Update state root

        // 3. Build outputs including OP_RETURN... (same logic)
        const userOutput = Utils.buildPublicKeyHashOutput(Ripemd160(storedPubkeyHash), payout);
        const opReturnOutput = Utils.buildOpreturnScript(BlockBetPoolMerkle.OP_RETURN_DEP_ROOT_PREFIX + newDepositorsRoot);
        const newContractBalance = this.ctx.utxo.value - payout;
        const contractOutput = this.buildStateOutput(newContractBalance);
        let outputs = contractOutput + userOutput + opReturnOutput;
        if (this.changeAmount > 0n) {
            outputs += this.buildChangeOutput();
        }
        assert(hash256(outputs) === this.ctx.hashOutputs, "Outputs mismatch");
    }

    // Helper function to check win condition (Internal - unchanged)
    @method()
    private checkWinCondition(blockHash: ByteString, multiplier: bigint): boolean {
        assert(len(blockHash) >= 8n, "Block hash too short");
        const hashSlice = slice(blockHash, len(blockHash) - 8n);
        const randomNumber = Utils.fromLEUnsigned(hashSlice);
        assert(multiplier > 0n, "Multiplier must be positive");
        return (randomNumber % multiplier) === 0n;
    }

    // Static buildTx methods (Unchanged from previous version)

    // Static buildTxForSetLastBlock (Unchanged)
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
        nextInstance.lastBlock = blockHeight;
        // Copy other state properties
    

        const tx = new bsv.Transaction()
            .addInput(current.buildContractInput())
            .addOutput(new bsv.Transaction.Output({
                script: nextInstance.lockingScript,
                satoshis: current.balance// Ensure it's a positive natural number
            }));
        if (options.changeAddress) {
            tx.change(options.changeAddress).feePerKb(100);
        }
        return {
            tx: tx,
            atInputIndex: 0,
            nexts: [{
                instance: nextInstance,
                balance: current.balance, // Ensure it's a positive natural number
                atOutputIndex: 0
            }]
        };
    }

    // Static buildTxForDeposit 
    static async buildTxForDeposit(
        current: BlockBetPoolMerkle,
        options: MethodCallOptions<BlockBetPoolMerkle>,
        depositIndex: bigint,
        pubkeyHash: PubKeyHash,
        amount: bigint,
        emptySlotMerklePath: MerklePath
    ): Promise<ContractTransaction> {
        // Create the next instance with updated state
        const nextInstance = current.next();
        
        // Create new deposit data entry
        const newDepositData = pubkeyHash + Utils.toLEUnsigned(amount, 8n);
        
        // Calculate new leaf hash
        const newDepositLeaf = hash256(newDepositData);
        
        // Calculate new merkle root
        const newDepositorsRoot = BlockBetPoolMerkle.updateMerkleRoot(
            newDepositLeaf,
            emptySlotMerklePath,
            depositIndex
        );
        
        // Update state in next instance
        nextInstance.depositorsRoot = newDepositorsRoot;
        nextInstance.bank += amount;
        nextInstance.totalDeposits += amount;
        
        // // Copy other state properties
        // nextInstance.usersRoot = current.usersRoot;
        // nextInstance.lastBlock = current.lastBlock;
        // nextInstance.lockedBank = current.lockedBank;
        // nextInstance.activeUsers = current.activeUsers;
        // nextInstance.owner = current.owner;
        
        // Create OP_RETURN output for the new root
        const opReturnOutput = Utils.buildOpreturnScript(BlockBetPoolMerkle.OP_RETURN_DEP_ROOT_PREFIX + newDepositorsRoot);
        
        // Build transaction
        const newBalance = current.balance + Number(amount);
        const tx = new bsv.Transaction()
            .addInput(current.buildContractInput())

            .addOutput(new bsv.Transaction.Output({
                script: nextInstance.lockingScript,
                satoshis:  newBalance// Ensure it's a positive natural number
            }))
            .addOutput(new bsv.Transaction.Output({
                script: bsv.Script.fromHex(opReturnOutput.toString()),
                satoshis: 1
            }));
        if (options.changeAddress) {
            tx.change(options.changeAddress).feePerKb(100);
        }
        console.log("tx:", tx);
        return {
            tx: tx,
            atInputIndex: 0,
            nexts: [{
                instance: nextInstance,
                balance: newBalance, // Ensure it's a positive natural number
                atOutputIndex: 0
            }]
        };
    }

    // Static buildTxForAddBet
    static async buildTxForAddBet(
        current: BlockBetPoolMerkle,
        options: MethodCallOptions<BlockBetPoolMerkle>,
        userIndex: bigint,
        newUserBetData: ByteString,
        emptySlotMerklePath: MerklePath
    ): Promise<ContractTransaction> {
        // Debug logs
        console.log(`Building transaction for add_bet...`);
        console.log(`Current balance: ${current.balance}`);
    
        // Create the next instance with updated state
        const nextInstance = current.next();
        
        // Extract bet details from the data
        const amount = Utils.fromLEUnsigned(slice(newUserBetData, 20n, 28n));
        console.log(`Bet amount: ${amount}`);
        const targetBlock = Utils.fromLEUnsigned(slice(newUserBetData, 28n, 32n));
        console.log(`Target block: ${targetBlock}`);
        const multiplierIndex = Utils.fromLEUnsigned(slice(newUserBetData, 33n, 35n));
        console.log(`Multiplier index: ${multiplierIndex}`);
        const multiplier = BlockBetPoolMerkle.allowedMultipliers[Number(multiplierIndex)];
        console.log(`Multiplier: ${multiplier}`);
  
        
        // Calculate new user leaf and update merkle root
        const newUserLeaf = hash256(newUserBetData);
        const newUsersRoot = BlockBetPoolMerkle.updateMerkleRoot(
            newUserLeaf,
            emptySlotMerklePath,
            userIndex
        );
        
        // Update state in next instance
        nextInstance.usersRoot = newUsersRoot;
        nextInstance.lockedBank += amount;
        nextInstance.activeUsers++;
        // Create OP_RETURN output for the new root
        const opReturnOutput = Utils.buildOpreturnScript(BlockBetPoolMerkle.OP_RETURN_USER_ROOT_PREFIX + newUsersRoot);
        
        // Build transaction
        const newBalance = current.balance + Number(amount);
        console.log(`New balance: ${newBalance}`);
        
        try {
            const tx = new bsv.Transaction()
                .addInput(current.buildContractInput())

                .addOutput(new bsv.Transaction.Output({
                    script: nextInstance.lockingScript,
                    satoshis: newBalance // Ensure it's a positive natural number
                }))
                .addOutput(new bsv.Transaction.Output({
                    script: bsv.Script.fromHex(opReturnOutput.toString()),
                    satoshis: 1
                }));
                
            if (options.changeAddress) {
                tx.change(options.changeAddress).feePerKb(100);
            }
            
            console.log(`Transaction built successfully`);
            
            return {
                tx: tx,
                atInputIndex: 0,
                nexts: [{
                    instance: nextInstance,
                    balance: newBalance, // Ensure it's a positive natural number
                    atOutputIndex: 0
                }]
            };
        } catch (error) {
            console.error(`Error building transaction: ${error}`);
            if (error instanceof Error) {
                console.error(`Stack: ${error.stack}`);
            }
            throw error;
        }
    }

    // Static buildTxForWithdraw
    static async buildTxForWithdraw(
        current: BlockBetPoolMerkle,
        options: MethodCallOptions<BlockBetPoolMerkle>,
        depositIndex: bigint,
        depositorData: ByteString,
        depositorMerklePath: MerklePath,
        pubkey: PubKey,
        sig: Sig
    ): Promise<ContractTransaction> {
        // Create the next instance with updated state
        const nextInstance = current.next();
        
        // Extract data from depositor data
        const storedPubkeyHash = slice(depositorData, 0n, 20n);
        const depositAmount = Utils.fromLEUnsigned(slice(depositorData, 20n, 28n));
        
        // Calculate profit share if applicable
        let profitShare = 0n;
        if (current.bank > current.totalDeposits) {
            const profit = current.bank - current.totalDeposits;
            profitShare = (depositAmount * profit) / current.totalDeposits;
        }
        const payout = depositAmount + profitShare;
        
        // Calculate new merkle root
        const newDepositorsRoot = BlockBetPoolMerkle.updateMerkleRoot(
            BlockBetPoolMerkle.EMPTY_DEPOSIT_LEAF,
            depositorMerklePath,
            depositIndex
        );
        
        // Update state in next instance
        nextInstance.depositorsRoot = newDepositorsRoot;
        nextInstance.bank -= payout;
        nextInstance.totalDeposits -= depositAmount;
        
        // Copy other state properties
        nextInstance.usersRoot = current.usersRoot;
        nextInstance.lastBlock = current.lastBlock;
        nextInstance.lockedBank = current.lockedBank;
        nextInstance.activeUsers = current.activeUsers;
        nextInstance.owner = current.owner;
        
        // Build the withdrawal payment output
        const userOutput = Utils.buildPublicKeyHashOutput(Ripemd160(storedPubkeyHash), payout);
        
        // Create OP_RETURN output for the new root
        const opReturnOutput = Utils.buildOpreturnScript(BlockBetPoolMerkle.OP_RETURN_DEP_ROOT_PREFIX + newDepositorsRoot);
        
        // Build transaction
        const newBalance = current.balance - Number(payout);
        const tx = new bsv.Transaction()
            .addInput(current.buildContractInput())
             // Output order: Contract, User Payout, OP_RETURN
            .addOutput(new bsv.Transaction.Output({
                script: nextInstance.lockingScript,
                satoshis: newBalance // Contract state output <<< MOVED to index 0
            }))
            .addOutput(new bsv.Transaction.Output({
                script: bsv.Script.fromHex(userOutput.toString()),
                satoshis: Number(payout) // Use Number(), ensure payout is integer <<< CHANGED, MOVED to index 1
            }))
            .addOutput(new bsv.Transaction.Output({
                script: bsv.Script.fromHex(opReturnOutput.toString()),
                satoshis: 0 // OP_RETURN has 0 value <<< CHANGED, MOVED to index 2
            }));
            
        if (options.changeAddress) {
            tx.change(options.changeAddress).feePerKb(100);
        }
        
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

    // Static buildTxForComputeBet
    static async buildTxForComputeBet(
        current: BlockBetPoolMerkle,
        options: MethodCallOptions<BlockBetPoolMerkle>,
        userIndex: bigint,
        userData: ByteString,
        userMerklePath: MerklePath,
        targetBlockHeader: BlockHeader
    ): Promise<ContractTransaction> {
        // Create the next instance with updated state
        const nextInstance = current.next();
        
        // Unpack bet data from user data
        const pubkeyHash = slice(userData, 0n, 20n);
        const amount = Utils.fromLEUnsigned(slice(userData, 20n, 28n));
        const targetBlock = Utils.fromLEUnsigned(slice(userData, 28n, 32n));
        const multiplierIndex = Utils.fromLEUnsigned(slice(userData, 33n, 35n));
        const multiplier = BlockBetPoolMerkle.allowedMultipliers[Number(multiplierIndex)];
        
        // Calculate win condition
        const blockHash = hash256(targetBlockHeader.merkleRoot);
        const hashSlice = slice(blockHash, len(blockHash) - 8n);
        const randomNumber = Utils.fromLEUnsigned(hashSlice);
        const isWin = (randomNumber % multiplier) === 0n;
        
        // Calculate payouts
        const betAmount = amount; // Use the full amount for locking/unlocking
        let userOutput = toByteString('');
        let ownerOutput = toByteString('');
        let amountToDeductFromContract = 0n;
        let userPayout = 0n; // Declare here
        let ownerFee = 0n; // Declare here

        if (isWin) {
             const fee = amount / 100n;
             const payoutBase = amount - fee;
             const fullPayout = payoutBase * multiplier;
             ownerFee = fullPayout / 100n; // Assign here
             userPayout = fullPayout - ownerFee; // Assign here

            // Update state in next instance for a win (reflecting contract logic)
            const profitPaidOut = userPayout - payoutBase;
            nextInstance.bank -= profitPaidOut;
            nextInstance.lockedBank -= betAmount;

            amountToDeductFromContract = userPayout + ownerFee;
            userOutput = Utils.buildPublicKeyHashOutput(Ripemd160(pubkeyHash), userPayout);
            ownerOutput = Utils.buildPublicKeyHashOutput(current.owner, ownerFee);
        } else {
            // Update state in next instance for a loss (reflecting contract logic)
            nextInstance.bank += betAmount;
            nextInstance.lockedBank -= betAmount;
            amountToDeductFromContract = 0n;
        }
        
        // Update users merkle tree
        const newUsersRoot = BlockBetPoolMerkle.updateMerkleRoot(
            BlockBetPoolMerkle.EMPTY_USER_LEAF,
            userMerklePath,
            userIndex
        );
        
        // Update state in next instance
        nextInstance.usersRoot = newUsersRoot;
        nextInstance.activeUsers--;
        

        // Create OP_RETURN output for the new root
        const opReturnOutput = Utils.buildOpreturnScript(BlockBetPoolMerkle.OP_RETURN_USER_ROOT_PREFIX + newUsersRoot);
        
        // Build transaction
        const newBalance = current.balance - Number(amountToDeductFromContract);
        const tx = new bsv.Transaction()
            .addInput(current.buildContractInput())
             // Output 0: Contract State
            .addOutput(new bsv.Transaction.Output({
                script: nextInstance.lockingScript,
                satoshis: newBalance
            }));

        // Add outputs based on win/loss condition (after contract state)
        if (isWin) {
            // Output 1: User Payout
            tx.addOutput(new bsv.Transaction.Output({
                script: bsv.Script.fromHex(userOutput.toString()),
                satoshis: Number(userPayout) // Use Number(), ensure integer <<< CHANGED
            }));
             // Output 2: Owner Fee
            tx.addOutput(new bsv.Transaction.Output({
                script: bsv.Script.fromHex(ownerOutput.toString()),
                satoshis: Number(ownerFee) // Use Number(), ensure integer <<< CHANGED
            }));
        }

        // Add OP_RETURN output (last among non-change outputs)
        tx.addOutput(new bsv.Transaction.Output({
            script: bsv.Script.fromHex(opReturnOutput.toString()),
            satoshis: 0 // OP_RETURN always 0 value
        }));
        
        if (options.changeAddress) {
            tx.change(options.changeAddress).feePerKb(100);
        }
        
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

    // Add other buildTx static helpers if needed (e.g., for add_bet, deposit)
    // They would follow a similar pattern: create next instance, update state
    // (including the new Merkle root calculated off-chain using the same logic
    // as the on-chain updateMerkleRoot), build the transaction with OP_RETURN, etc.

}