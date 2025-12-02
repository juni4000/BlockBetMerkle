import { expect, use } from 'chai'
import {
    bsv,
    TestWallet,
    WhatsonchainProvider,
    ByteString,
    MethodCallOptions,
    PubKey,
    PubKeyHash,
    Sig,
    Utils,
    hash160,
    hash256,
    sha256,
    toByteString,
    FixedArray,
    ContractTransaction,
    StatefulNext,
    findSig,
    Ripemd160,
    int2ByteString,
    ScryptProvider,
    Provider,
    TaalProvider, // Replaced PandaProvider with TaalProvider
    MockProvider,
    Scrypt,
    slice,
    len
} from 'scrypt-ts'
import { BlockBetPoolMerkle } from './BlockBetPoolMerkle' // Import from the same directory
import { MerkleProof, Blockchain, BlockHeader } from 'scrypt-ts-lib' // Keep for types
import { MerkleManager } from './MerkleManager' // Adjust path if needed
const ownerWIF = Buffer.from("S3ppMUpTYmVFZUtOUHJFZ3hxREppVmpmZnQ3dm90c2NDNWlIRGVmNmdrQmNiQWs1UnlDaQ==", 'base64').toString('utf-8')
const user1WIF = Buffer.from("TDExN1JFdFJZUlVkR0hzRFozekhmQkVVREtRRVhCS1hQVm1FZkZ0d2E0M0JoVTM5NmZ2cQ==", 'base64').toString('utf-8')
const user2WIF = Buffer.from("TDExN1JFdFJZUlVkR0hzRFozekhmQkVVREtRRVhCS1hQVm1FZkZ0d2E0M0JoVTM5NmZ2cQ==", 'base64').toString('utf-8')
const user3WIF = Buffer.from("TDExN1JFdFJZUlVkR0hzRFozekhmQkVVREtRRVhCS1hQVm1FZkZ0d2E0M0JoVTM5NmZ2cQ==", 'base64').toString('utf-8')

// Define constants matching the contract
const MERKLE_TREE_DEPTH = 10;
const MAX_ENTRIES = 1000n; // Should be <= 2**MERKLE_TREE_DEPTH
const USER_DATA_SIZE = 35n;
const DEPOSIT_DATA_SIZE = 28n;

// Use chai assertions
use(require('chai-as-promised'))

// Helper function to create mock BlockHeader
function mockBlockHeader(height: bigint, prevBlockHashHex?: string, merkleRootHex?: string, time?: bigint, bits?: string, nonce?: bigint): BlockHeader {
    return {
        version: toByteString('01000000', true),
        prevBlockHash: prevBlockHashHex ? sha256(toByteString(prevBlockHashHex)) : sha256(toByteString('00'.repeat(32))),
        merkleRoot: merkleRootHex ? sha256(toByteString(merkleRootHex)) : sha256(toByteString('00'.repeat(32))),
        time: time ?? BigInt(Math.floor(Date.now() / 1000)), // Use provided time or current time
        bits: bits ? toByteString(bits) : toByteString('1d00ffff'), // Example difficulty bits
        nonce: nonce ?? 0n,
    }
}

// Helper function to create mock MerkleProof for block header verification
function mockMerkleProofBlock(): MerkleProof {
     // For testing set_lastblock, the exact proof nodes aren't critical if we trust the library
     // We just need the type. A real test might require constructing a valid proof.
    return {
        txOrId: toByteString('00'.repeat(32)), // Dummy txid
        index: 0,
        nodes: [], // Empty or dummy nodes
        blockHeader: mockBlockHeader(0n) // Dummy header
    }
}

// Helper function to create user bet data
function createUserData(
    pubkeyHash: PubKeyHash,
    amount: bigint,
    targetBlock: bigint,
    multiplierIndex: bigint
): ByteString {
    if (len(pubkeyHash) !== 20n) throw new Error("Invalid PubKeyHash length");
    if (multiplierIndex >= 16n) throw new Error("Invalid multiplier index");

    const amountBytes = Utils.toLEUnsigned(amount, 8n); // 8 bytes for amount
    const targetBlockBytes = Utils.toLEUnsigned(targetBlock, 4n); // 4 bytes for target block
    const emptyByte = toByteString('00'); // 1 empty byte
    const multiplierIndexBytes = Utils.toLEUnsigned(multiplierIndex, 2n); // 2 bytes for multiplier index

    const userData = pubkeyHash + amountBytes + targetBlockBytes + emptyByte + multiplierIndexBytes;
    if (len(userData) !== USER_DATA_SIZE) {
        throw new Error(`Generated userData length ${len(userData)} does not match expected ${USER_DATA_SIZE}`);
    }
    return userData;
}

// Helper function to create deposit data
function createDepositData(pubkeyHash: PubKeyHash, amount: bigint): ByteString {
    if (len(pubkeyHash) !== 20n) throw new Error("Invalid PubKeyHash length");
    const amountBytes = Utils.toLEUnsigned(amount, 8n); // 8 bytes for amount
    const depositData = pubkeyHash + amountBytes;
     if (len(depositData) !== DEPOSIT_DATA_SIZE) {
        throw new Error(`Generated depositData length ${len(depositData)} does not match expected ${DEPOSIT_DATA_SIZE}`);
    }
    return depositData;
}


describe('BlockBetPoolMerkle Tests', () => {
    let ownerWallet: TestWallet
    let userWallet: TestWallet
    let ownerPubKey: PubKey
    let userPubKey: PubKey
    let ownerPubKeyHash: PubKeyHash
    let userPubKeyHash: PubKeyHash
    let instance: BlockBetPoolMerkle
    let usersTreeManager: MerkleManager
    let depositorsTreeManager: MerkleManager
    let initialUsersRoot: ByteString
    let initialDepositorsRoot: ByteString

    const initialBank = 100000n
    const initialLockedBank = 0n
    const initialTotalDeposits = 0n
    const initialActiveUsers = 0n
    const initialLastBlock = 840000n // Example starting block

    before(async () => {
        // Setup wallets and provider
        const privateKeyOwner = bsv.PrivateKey.fromRandom('testnet')
        const privateKeyUser = bsv.PrivateKey.fromRandom('testnet')
        ownerWallet = new TestWallet(privateKeyOwner, new MockProvider()) // Use MockProvider for speed
        userWallet = new TestWallet(privateKeyUser, new MockProvider())

        ownerPubKey = privateKeyOwner.publicKey
        userPubKey = privateKeyUser.publicKey
        ownerPubKeyHash = hash160(ownerPubKey.toByteString())
        userPubKeyHash = hash160(userPubKey.toByteString())

        // Load artifact
        await BlockBetPoolMerkle.loadArtifact()

        // Initialize off-chain Merkle trees
        usersTreeManager = new MerkleManager(MERKLE_TREE_DEPTH, BlockBetPoolMerkle.EMPTY_USER_LEAF);
        depositorsTreeManager = new MerkleManager(MERKLE_TREE_DEPTH, BlockBetPoolMerkle.EMPTY_DEPOSIT_LEAF);

        initialUsersRoot = usersTreeManager.computeMerkleRoot();
        initialDepositorsRoot = depositorsTreeManager.computeMerkleRoot();

         // Check initial root lengths
        if (len(initialUsersRoot) !== 32n || len(initialDepositorsRoot) !== 32n) {
            throw new Error("Initial Merkle roots are not 32 bytes long.");
        }

        // Deploy contract
        instance = new BlockBetPoolMerkle(
            initialUsersRoot,
            initialDepositorsRoot,
            initialLastBlock,
            initialBank,
            initialLockedBank,
            initialTotalDeposits,
            initialActiveUsers,
            ownerPubKeyHash
        )

        // Connect owner wallet and deploy
        await instance.connect(ownerWallet)
        const deployTx = await instance.deploy(1) // Deploy with 1 satoshi
        console.log(`BlockBetPoolMerkle deployed: ${deployTx.id}`)
        console.log(`Initial User Root: ${Utils.toHex(instance.usersRoot)}`)
        console.log(`Initial Depositor Root: ${Utils.toHex(instance.depositorsRoot)}`)
    })

    it('should deploy successfully', () => {
        expect(instance.usersRoot).to.equal(initialUsersRoot)
        expect(instance.depositorsRoot).to.equal(initialDepositorsRoot)
        expect(instance.bank).to.equal(initialBank)
        expect(instance.owner).to.equal(ownerPubKeyHash)
    })

    it('test deposit method', async () => {
        const depositAmount = 50000n
        const depositIndex = 0n // First deposit slot

        // 1. Get proof for the empty slot *before* update
        const emptySlotMerklePath = depositorsTreeManager.getMerkleProof(Number(depositIndex)) as FixedArray<ByteString, 10> // Cast needed

        // Verify the proof off-chain (optional sanity check)
         expect(MerkleManager.validateMerkleProof(
            BlockBetPoolMerkle.EMPTY_DEPOSIT_LEAF,
            instance.depositorsRoot,
            emptySlotMerklePath,
            depositIndex,
            MERKLE_TREE_DEPTH
        )).to.be.true;


        // 2. Prepare new deposit data and calculate expected new root
        const newDepositData = createDepositData(userPubKeyHash, depositAmount)
        const newDepositLeaf = hash256(newDepositData)
        const expectedNewRoot = depositorsTreeManager.computeNewRoot(newDepositLeaf, emptySlotMerklePath, depositIndex)

        // 3. Prepare method call options
        const callOptions = instance.methods.deposit(
            depositIndex,
            userPubKeyHash,
            depositAmount,
            emptySlotMerklePath,
            {
                 // No pubKey/sig needed for deposit itself, but tx needs funding/change
                 changeAddress: await ownerWallet.getDefaultAddress(), // Or user if they fund
            } as MethodCallOptions<BlockBetPoolMerkle>
        )

        // Bind the static buildTx helper
        callOptions.bindTxBuilder( 'deposit', BlockBetPoolMerkle.buildTxForDeposit)

        // 4. Execute the call
        const tx = await callOptions.send()
        console.log(`Deposit Tx: ${tx.id}`)

        // 5. Check the next instance state
        const nextInstance = callOptions.next()
        expect(nextInstance.instance.depositorsRoot).to.equal(expectedNewRoot)
        expect(nextInstance.instance.bank).to.equal(instance.bank + depositAmount)
        expect(nextInstance.instance.totalDeposits).to.equal(instance.totalDeposits + depositAmount)
         // Other states should remain unchanged
        expect(nextInstance.instance.usersRoot).to.equal(instance.usersRoot);
        expect(nextInstance.instance.lastBlock).to.equal(instance.lastBlock);
        expect(nextInstance.instance.lockedBank).to.equal(instance.lockedBank);
        expect(nextInstance.instance.activeUsers).to.equal(instance.activeUsers);

        // 6. Update off-chain manager and instance for next tests
        depositorsTreeManager.updateLeaf(Number(depositIndex), newDepositLeaf)
        instance = nextInstance.instance // Update instance for the next test
        expect(depositorsTreeManager.computeMerkleRoot()).to.equal(expectedNewRoot); // Verify off-chain root matches
    })

    it('test add_bet method', async () => {
        const betAmount = 1000n
        const userIndex = 0n // First user slot
        const targetBlockHeight = initialLastBlock + 5n
        const multiplierIndex = 0n // Corresponds to 2n multiplier
        const currentBlockHeight = initialLastBlock + 1n

        // 1. Get proof for the empty user slot
        const emptySlotMerklePath = usersTreeManager.getMerkleProof(Number(userIndex)) as FixedArray<ByteString, 10>;

        // Verify proof off-chain
         expect(MerkleManager.validateMerkleProof(
            BlockBetPoolMerkle.EMPTY_USER_LEAF,
            instance.usersRoot, // Use current instance root
            emptySlotMerklePath,
            userIndex,
            MERKLE_TREE_DEPTH
        )).to.be.true;

        // 2. Prepare bet data and calculate expected new root
        const newUserBetData = createUserData(userPubKeyHash, betAmount, targetBlockHeight, multiplierIndex)
        const newUserLeaf = hash256(newUserBetData)
        const expectedNewRoot = usersTreeManager.computeNewRoot(newUserLeaf, emptySlotMerklePath, userIndex)

        // 3. Mock current block header
        // Time must be > lastBlock and < targetBlock
        const currentBlockHeader = mockBlockHeader(currentBlockHeight, undefined, undefined, currentBlockHeight);


        // 4. Prepare call options
        const callOptions = instance.methods.add_bet(
            userIndex,
            newUserBetData,
            emptySlotMerklePath,
            currentBlockHeader,
             {
                 changeAddress: await ownerWallet.getDefaultAddress(),
             } as MethodCallOptions<BlockBetPoolMerkle>
        )
        callOptions.bindTxBuilder('add_bet', BlockBetPoolMerkle.buildTxForAddBet);


        // 5. Execute call
        const tx = await callOptions.send()
        console.log(`Add Bet Tx: ${tx.id}`)

        // 6. Check next instance state
        const nextInstance = callOptions.next()
        const fee = betAmount / 100n
        const betAmountNet = betAmount - fee

        expect(nextInstance.instance.usersRoot).to.equal(expectedNewRoot)
        expect(nextInstance.instance.bank).to.equal(instance.bank + fee) // Bank increases by fee
        expect(nextInstance.instance.lockedBank).to.equal(instance.lockedBank + betAmountNet) // Locked bank increases by net bet amount
        expect(nextInstance.instance.activeUsers).to.equal(instance.activeUsers + 1n)
        // Last block should update if targetBlock is higher
        expect(nextInstance.instance.lastBlock).to.equal(targetBlockHeight > instance.lastBlock ? targetBlockHeight : instance.lastBlock);

        // 7. Update off-chain manager and instance
        usersTreeManager.updateLeaf(Number(userIndex), newUserLeaf)
        instance = nextInstance.instance
        expect(usersTreeManager.computeMerkleRoot()).to.equal(expectedNewRoot);
    })

     it('test compute_bet method - WIN scenario', async () => {
        const userIndex = 0n // The user index used in add_bet
        const multiplierIndex = 0n // From add_bet, corresponds to 2n
        const multiplier = BlockBetPoolMerkle.allowedMultipliers[Number(multiplierIndex)]; // 2n

        // 1. Retrieve user data (we know what we added)
        const userDataLeafHash = usersTreeManager.getLeaf(Number(userIndex));
        // To get the raw data, you'd ideally store it alongside the hash when adding the bet
        // For this test, we reconstruct it:
        const betAmount = 1000n; // from add_bet
        const targetBlockHeight = instance.lastBlock; // target block from add_bet became the lastBlock
        const userData = createUserData(userPubKeyHash, betAmount, targetBlockHeight, multiplierIndex);
        expect(hash256(userData)).to.equal(userDataLeafHash); // Ensure reconstruction is correct


        // 2. Get the Merkle proof for the *existing* user data
        const userMerklePath = usersTreeManager.getMerkleProof(Number(userIndex)) as FixedArray<ByteString, 10>;

         // Verify proof off-chain
         expect(MerkleManager.validateMerkleProof(
            userDataLeafHash,
            instance.usersRoot, // Use current instance root
            userMerklePath,
            userIndex,
            MERKLE_TREE_DEPTH
        )).to.be.true;

        // 3. Craft a target block header that results in a WIN
        // We need hash(merkleRoot) % multiplier == 0. Let's use a predictable merkleRoot.
        const winMerkleRootHex = '0000000000000000000000000000000000000000000000000000000000000002'; // Last byte ensures hash%2 == 0
        const targetBlockHeaderWin = mockBlockHeader(targetBlockHeight, undefined, winMerkleRootHex, targetBlockHeight);

        // Verify win condition off-chain (using contract's logic structure)
        const blockHashWin = hash256(targetBlockHeaderWin.merkleRoot)
        const hashSliceWin = slice(blockHashWin, len(blockHashWin) - 8n);
        const randomNumberWin = Utils.fromLEUnsigned(hashSliceWin);
        expect(randomNumberWin % multiplier).to.equal(0n); // Should be a win

        // 4. Calculate expected new root (empty leaf)
        const expectedNewRoot = usersTreeManager.computeNewRoot(BlockBetPoolMerkle.EMPTY_USER_LEAF, userMerklePath, userIndex)

        // 5. Prepare call options
        const callOptionsWin = instance.methods.compute_bet(
            userIndex,
            userData,
            userMerklePath,
            targetBlockHeaderWin,
            {
                changeAddress: await ownerWallet.getDefaultAddress(),
                // Outputs will be added by buildTxForComputeBet
            } as MethodCallOptions<BlockBetPoolMerkle>
        )
        callOptionsWin.bindTxBuilder('compute_bet', BlockBetPoolMerkle.buildTxForComputeBet);


        // 6. Execute call
        const txWin = await callOptionsWin.send()
        console.log(`Compute Bet (Win) Tx: ${txWin.id}`)

        // 7. Check next instance state and outputs
        const nextInstanceWin = callOptionsWin.next()
        const fee = betAmount / 100n
        const betAmountNet = betAmount - fee
        const fullPayout = betAmountNet * multiplier
        const ownerFee = fullPayout / 100n
        const userPayout = fullPayout - ownerFee
        const requiredFromBank = userPayout - betAmountNet

        expect(nextInstanceWin.instance.usersRoot).to.equal(expectedNewRoot)
        expect(nextInstanceWin.instance.bank).to.equal(instance.bank - requiredFromBank) // Bank decreases by net profit paid
        expect(nextInstanceWin.instance.lockedBank).to.equal(instance.lockedBank - betAmountNet) // Locked amount is released/paid
        expect(nextInstanceWin.instance.activeUsers).to.equal(instance.activeUsers - 1n)

         // Verify outputs in the transaction (using bsv library)
        const bsvTxWin = new bsv.Transaction(txWin.hex)
        let userOutputFound = false;
        let ownerOutputFound = false;
        const expectedUserScript = Utils.buildPublicKeyHashScript(userPubKeyHash)
        const expectedOwnerScript = Utils.buildPublicKeyHashScript(ownerPubKeyHash)

        bsvTxWin.outputs.forEach(output => {
            if (output.script.toHex() === expectedUserScript && BigInt(output.satoshis) === userPayout) {
                userOutputFound = true;
            }
             if (output.script.toHex() === expectedOwnerScript && BigInt(output.satoshis) === ownerFee) {
                ownerOutputFound = true;
            }
        });
        expect(userOutputFound, "User payout output not found or incorrect").to.be.true;
        expect(ownerOutputFound, "Owner fee output not found or incorrect").to.be.true;


        // 8. Update off-chain manager and instance
        usersTreeManager.updateLeaf(Number(userIndex), BlockBetPoolMerkle.EMPTY_USER_LEAF)
        instance = nextInstanceWin.instance // Update instance for next test
        expect(usersTreeManager.computeMerkleRoot()).to.equal(expectedNewRoot);
    })

    it('test compute_bet method - LOSS scenario', async () => {
        // Need to add a bet first
        const betAmountLoss = 1500n
        const userIndexLoss = 1n // Use a different index
        const targetBlockHeightLoss = instance.lastBlock + 6n // New target block
        const multiplierIndexLoss = 1n // Corresponds to 3n multiplier
        const multiplierLoss = BlockBetPoolMerkle.allowedMultipliers[Number(multiplierIndexLoss)]; // 3n
        const currentBlockHeightLoss = instance.lastBlock + 1n

        // --- Add the bet (similar to the previous add_bet test) ---
        const emptySlotPathLoss = usersTreeManager.getMerkleProof(Number(userIndexLoss)) as FixedArray<ByteString, 10>;
        const userBetDataLoss = createUserData(userPubKeyHash, betAmountLoss, targetBlockHeightLoss, multiplierIndexLoss);
        const userLeafLoss = hash256(userBetDataLoss);
        const addBetRootLoss = usersTreeManager.computeNewRoot(userLeafLoss, emptySlotPathLoss, userIndexLoss);
        const currentHeaderLoss = mockBlockHeader(currentBlockHeightLoss, undefined, undefined, currentBlockHeightLoss);

        const addBetOptions = instance.methods.add_bet(userIndexLoss, userBetDataLoss, emptySlotPathLoss, currentHeaderLoss, { changeAddress: await ownerWallet.getDefaultAddress() } as MethodCallOptions<BlockBetPoolMerkle>);
        addBetOptions.bindTxBuilder('add_bet', BlockBetPoolMerkle.buildTxForAddBet);
        const addBetTx = await addBetOptions.send();
        console.log(`Add Bet Tx (for Loss): ${addBetTx.id}`);
        const addBetNext = addBetOptions.next();
        usersTreeManager.updateLeaf(Number(userIndexLoss), userLeafLoss);
        instance = addBetNext.instance;
        expect(instance.usersRoot).to.equal(addBetRootLoss);
        // --- End Add Bet ---


        // --- Now compute the loss ---
        const userMerklePathLoss = usersTreeManager.getMerkleProof(Number(userIndexLoss)) as FixedArray<ByteString, 10>;
         expect(MerkleManager.validateMerkleProof(userLeafLoss, instance.usersRoot, userMerklePathLoss, userIndexLoss, MERKLE_TREE_DEPTH)).to.be.true;

        // Craft target header for a LOSS
        const lossMerkleRootHex = '0000000000000000000000000000000000000000000000000000000000000001'; // Ensures hash%3 != 0
        const targetBlockHeaderLoss = mockBlockHeader(targetBlockHeightLoss, undefined, lossMerkleRootHex, targetBlockHeightLoss);

        // Verify loss condition off-chain
        const blockHashLoss = hash256(targetBlockHeaderLoss.merkleRoot);
        const hashSliceLoss = slice(blockHashLoss, len(blockHashLoss) - 8n);
        const randomNumberLoss = Utils.fromLEUnsigned(hashSliceLoss);
        expect(randomNumberLoss % multiplierLoss).to.not.equal(0n); // Should be a loss


        // Calculate expected new root (empty)
        const expectedNewRootLoss = usersTreeManager.computeNewRoot(BlockBetPoolMerkle.EMPTY_USER_LEAF, userMerklePathLoss, userIndexLoss);

        // Prepare call options
        const callOptionsLoss = instance.methods.compute_bet(
            userIndexLoss,
            userBetDataLoss,
            userMerklePathLoss,
            targetBlockHeaderLoss,
            {
                changeAddress: await ownerWallet.getDefaultAddress(),
            } as MethodCallOptions<BlockBetPoolMerkle>
        )
        callOptionsLoss.bindTxBuilder('compute_bet', BlockBetPoolMerkle.buildTxForComputeBet);


        // Execute call
        const txLoss = await callOptionsLoss.send()
        console.log(`Compute Bet (Loss) Tx: ${txLoss.id}`)

        // Check next instance state
        const nextInstanceLoss = callOptionsLoss.next()
        const feeLoss = betAmountLoss / 100n
        const betAmountNetLoss = betAmountLoss - feeLoss

        expect(nextInstanceLoss.instance.usersRoot).to.equal(expectedNewRootLoss)
        expect(nextInstanceLoss.instance.bank).to.equal(instance.bank + betAmountNetLoss) // Bank increases by net bet amount
        expect(nextInstanceLoss.instance.lockedBank).to.equal(instance.lockedBank - betAmountNetLoss) // Locked amount is released to bank
        expect(nextInstanceLoss.instance.activeUsers).to.equal(instance.activeUsers - 1n)

         // Verify NO payout outputs exist
         const bsvTxLoss = new bsv.Transaction(txLoss.hex)
         let userOutputFoundLoss = false;
         bsvTxLoss.outputs.forEach(output => {
            if (output.script.toHex() === Utils.buildPublicKeyHashScript(userPubKeyHash)) {
                 userOutputFoundLoss = true;
            }
         });
         expect(userOutputFoundLoss, "User payout output found unexpectedly on loss").to.be.false;

        // Update off-chain manager and instance
        usersTreeManager.updateLeaf(Number(userIndexLoss), BlockBetPoolMerkle.EMPTY_USER_LEAF)
        instance = nextInstanceLoss.instance
         expect(usersTreeManager.computeMerkleRoot()).to.equal(expectedNewRootLoss);
    })

     it('test withdraw method', async () => {
        const depositIndex = 0n // The index used in deposit test
        const depositAmount = 50000n // The amount deposited

        // 1. Retrieve depositor data
        const depositorLeafHash = depositorsTreeManager.getLeaf(Number(depositIndex));
        // Reconstruct data (ideally retrieve from storage)
        const depositorData = createDepositData(userPubKeyHash, depositAmount);
        expect(hash256(depositorData)).to.equal(depositorLeafHash);

        // 2. Get Merkle proof for the existing deposit
        const depositorMerklePath = depositorsTreeManager.getMerkleProof(Number(depositIndex)) as FixedArray<ByteString, 10>;
        expect(MerkleManager.validateMerkleProof(depositorLeafHash, instance.depositorsRoot, depositorMerklePath, depositIndex, MERKLE_TREE_DEPTH)).to.be.true;

        // 3. Calculate expected payout (profit share might be 0 if bank <= totalDeposits)
        let expectedPayout = depositAmount;
        if (instance.bank > instance.totalDeposits && instance.totalDeposits > 0n) {
            const profit = instance.bank - instance.totalDeposits;
            const profitShare = (depositAmount * profit) / instance.totalDeposits;
            expectedPayout += profitShare;
        }
         // Ensure payout doesn't exceed available bank
         expectedPayout = expectedPayout > instance.bank ? instance.bank : expectedPayout;


        // 4. Calculate expected new root (empty)
        const expectedNewRoot = depositorsTreeManager.computeNewRoot(BlockBetPoolMerkle.EMPTY_DEPOSIT_LEAF, depositorMerklePath, depositIndex)

        // 5. Prepare signature (user needs to sign)
        // We need to build the transaction context for signing
        // The static buildTx helper does this implicitly, but for clarity:
        const call = instance.methods.withdraw(
            depositIndex,
            depositorData,
            depositorMerklePath,
            userPubKey, // User's public key
            (sigResps) => findSig(sigResps, userPubKey), // Placeholder for signature resolution
            {
                // Use user's wallet to sign, specify SigHash type
                signer: userWallet, // IMPORTANT: User signs withdrawal
                pubKeyOrAddrToSign: userPubKey,
                 // Ensure ALL outputs are covered by signature
                sigHashType: bsv.crypto.Signature.SIGHASH_ALL | bsv.crypto.Signature.SIGHASH_FORKID,
                changeAddress: await userWallet.getDefaultAddress(), // Change goes back to user
            } as MethodCallOptions<BlockBetPoolMerkle>
        )
        call.bindTxBuilder('withdraw', BlockBetPoolMerkle.buildTxForWithdraw);

        // 6. Execute call
        const tx = await call.send()
        console.log(`Withdraw Tx: ${tx.id}`)

        // 7. Check next instance state and outputs
        const nextInstance = call.next()

        expect(nextInstance.instance.depositorsRoot).to.equal(expectedNewRoot)
        expect(nextInstance.instance.bank).to.equal(instance.bank - expectedPayout)
        expect(nextInstance.instance.totalDeposits).to.equal(instance.totalDeposits - depositAmount)

        // Verify withdrawal output
        const bsvTxWithdraw = new bsv.Transaction(tx.hex)
        let withdrawalOutputFound = false;
        const expectedWithdrawScript = Utils.buildPublicKeyHashScript(userPubKeyHash)
        bsvTxWithdraw.outputs.forEach(output => {
            if (output.script.toHex() === expectedWithdrawScript && BigInt(output.satoshis) === expectedPayout) {
                withdrawalOutputFound = true;
            }
        });
        expect(withdrawalOutputFound, "Withdrawal output not found or incorrect").to.be.true;

        // 8. Update off-chain manager and instance
        depositorsTreeManager.updateLeaf(Number(depositIndex), BlockBetPoolMerkle.EMPTY_DEPOSIT_LEAF)
        instance = nextInstance.instance
        expect(depositorsTreeManager.computeMerkleRoot()).to.equal(expectedNewRoot);
    })

     it('test set_lastblock method', async () => {
        const newBlockHeight = instance.lastBlock + 10n
        const targetHeader = mockBlockHeader(newBlockHeight, undefined, undefined, newBlockHeight); // Mock header for the new height
        // Mock coinbase tx - content isn't critical, just needs height parseable
        const coinbaseTxBytes = toByteString('01000000010000000000000000000000000000000000000000000000000000000000000000ffffffff') + Utils.encodeVarInt(Utils.toLEUnsigned(newBlockHeight, 3)) + toByteString('0000000000') // Minimal coinbase structure with height
        const coinbaseTxId = hash256(coinbaseTxBytes) // Tx ID is hash of the tx bytes
        const merkleProofBlock = mockMerkleProofBlock() // Use the mock helper

        // 1. Prepare call options
        const callOptions = instance.methods.set_lastblock(
            targetHeader,
            coinbaseTxBytes,
            coinbaseTxId,
            merkleProofBlock, // This is MerkleProof from scrypt-ts-lib, not our FixedArray path
            {
                 changeAddress: await ownerWallet.getDefaultAddress(),
                 // No signer needed beyond funding the tx
            } as MethodCallOptions<BlockBetPoolMerkle>
        )
        callOptions.bindTxBuilder('set_lastblock', BlockBetPoolMerkle.buildTxForSetLastBlock);

        // 2. Execute call
        const tx = await callOptions.send()
        console.log(`Set LastBlock Tx: ${tx.id}`)

        // 3. Check next instance state
        const nextInstance = callOptions.next()

        expect(nextInstance.instance.lastBlock).to.equal(newBlockHeight)
        // Other state properties should remain the same
        expect(nextInstance.instance.usersRoot).to.equal(instance.usersRoot)
        expect(nextInstance.instance.depositorsRoot).to.equal(instance.depositorsRoot)
        expect(nextInstance.instance.bank).to.equal(instance.bank)
        expect(nextInstance.instance.lockedBank).to.equal(instance.lockedBank)
        expect(nextInstance.instance.totalDeposits).to.equal(instance.totalDeposits)
        expect(nextInstance.instance.activeUsers).to.equal(instance.activeUsers)

        // 4. Update instance for any potential further tests
        instance = nextInstance.instance
    })

     // --- Add Tests for Failure Cases ---
    it('should fail deposit if slot is not empty', async () => {
        // Slot 0 was used and emptied, then reused for withdrawal. Let's try depositing there again.
        const depositAmount = 1000n;
        const depositIndex = 0n; // Slot 0 should be empty now
        const emptySlotMerklePath = depositorsTreeManager.getMerkleProof(Number(depositIndex)) as FixedArray<ByteString, 10>;
         expect(MerkleManager.validateMerkleProof(BlockBetPoolMerkle.EMPTY_DEPOSIT_LEAF, instance.depositorsRoot, emptySlotMerklePath, depositIndex, MERKLE_TREE_DEPTH)).to.be.true; // Slot should be empty

        // Now, let's imagine the proof provided was for a *filled* slot (using old data for test)
         const oldDepositData = createDepositData(userPubKeyHash, 50000n); // Data from the first deposit
         const oldDepositLeaf = hash256(oldDepositData);
         // To make this fail, we need an *incorrect* proof - one that *doesn't* prove the EMPTY_DEPOSIT_LEAF
         // Let's try providing a proof for index 1 (which is still empty) but claiming it's for index 0
         const wrongProof = depositorsTreeManager.getMerkleProof(1) as FixedArray<ByteString, 10>;


        const callOptions = instance.methods.deposit(
            depositIndex, // Claiming index 0
            userPubKeyHash,
            depositAmount,
            wrongProof, // Providing proof for index 1
             { changeAddress: await ownerWallet.getDefaultAddress() } as MethodCallOptions<BlockBetPoolMerkle>
        );
        callOptions.bindTxBuilder('deposit', BlockBetPoolMerkle.buildTxForDeposit);

        // Expect the call to fail because the proof doesn't validate EMPTY_LEAF at index 0
        await expect(callOptions.send()).to.be.rejectedWith(/Deposit slot merkle proof mismatch/);
    })

    it('should fail withdraw if signature is invalid', async () => {
        // First, deposit something again to withdraw
        const depositAmount = 2000n;
        const depositIndex = 1n; // Use a new slot
        const emptySlotPath = depositorsTreeManager.getMerkleProof(Number(depositIndex)) as FixedArray<ByteString, 10>;
        const depositData = createDepositData(userPubKeyHash, depositAmount);
        const depositLeaf = hash256(depositData);

        const depositCall = instance.methods.deposit(depositIndex, userPubKeyHash, depositAmount, emptySlotPath, { changeAddress: await ownerWallet.getDefaultAddress() } as MethodCallOptions<BlockBetPoolMerkle>);
        depositCall.bindTxBuilder('deposit', BlockBetPoolMerkle.buildTxForDeposit);
        const depositTx = await depositCall.send();
        console.log(`Deposit Tx (for fail test): ${depositTx.id}`);
        const depositNext = depositCall.next();
        depositorsTreeManager.updateLeaf(Number(depositIndex), depositLeaf);
        instance = depositNext.instance;
        // --- End Deposit ---

        // Now attempt withdrawal with wrong signature (e.g., owner signs for user)
        const depositorMerklePath = depositorsTreeManager.getMerkleProof(Number(depositIndex)) as FixedArray<ByteString, 10>;

        const callOptions = instance.methods.withdraw(
            depositIndex,
            depositData,
            depositorMerklePath,
            userPubKey, // User's pubkey is correct
            (sigResps) => findSig(sigResps, ownerPubKey), // BUT owner provides sig!
            {
                signer: ownerWallet, // Owner signs
                pubKeyOrAddrToSign: ownerPubKey, // Owner signs
                sigHashType: bsv.crypto.Signature.SIGHASH_ALL | bsv.crypto.Signature.SIGHASH_FORKID,
                changeAddress: await ownerWallet.getDefaultAddress(),
            } as MethodCallOptions<BlockBetPoolMerkle>
        );
        callOptions.bindTxBuilder('withdraw', BlockBetPoolMerkle.buildTxForWithdraw);

        await expect(callOptions.send()).to.be.rejectedWith(/Invalid signature/);

        // Cleanup: Need to withdraw correctly to reset state for potential future tests
        // Or better, reset the instance from a snapshot if framework supports it.
        // For now, let's withdraw correctly to clean up.
        const cleanupCall = instance.methods.withdraw(depositIndex, depositData, depositorMerklePath, userPubKey, (sigResps) => findSig(sigResps, userPubKey), { signer: userWallet, pubKeyOrAddrToSign: userPubKey, sigHashType: bsv.crypto.Signature.SIGHASH_ALL | bsv.crypto.Signature.SIGHASH_FORKID, changeAddress: await userWallet.getDefaultAddress() } as MethodCallOptions<BlockBetPoolMerkle>);
        cleanupCall.bindTxBuilder('withdraw', BlockBetPoolMerkle.buildTxForWithdraw);
        const cleanupTx = await cleanupCall.send();
        console.log(`Cleanup Withdraw Tx: ${cleanupTx.id}`);
        const cleanupNext = cleanupCall.next();
        depositorsTreeManager.updateLeaf(Number(depositIndex), BlockBetPoolMerkle.EMPTY_DEPOSIT_LEAF);
        instance = cleanupNext.instance;

    })

})