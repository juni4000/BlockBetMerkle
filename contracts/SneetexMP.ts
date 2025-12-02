import {
    assert,
    ByteString,
    hash256,
    method,
    prop,
    PubKey,
    Sig,
    Utils,
    slice,
    min,
    SigHash,
    max,
    len, 
    hash160,
    toByteString, 
    byteString2Int,  
    PubKeyHash,
    int2ByteString,
    Sha256, 
    Ripemd160,
    MethodCallOptions,
    ContractTransaction,
    bsv,
    toHex,
    FixedArray,
    reverseByteString,
    and, 
    invert, 
    or, 
    lshift,
    rshift, 
    SmartContract 
} from 'scrypt-ts'

import { Blockchain, BlockHeader, MerkleProof, Node, MerklePath } from 'scrypt-ts-lib'
import { ActionType, Item, ItemId, Items, ValueChanges, GameState, item_cnt  } from './SneetexGameData';

export const MERKLE_PROOF_DEPTH = 10 // log2(1000) ≈ 10
export const PACKED_STATE_SIZE = 81n // Total size in bytes for packed game state

export class SneetexMP extends SmartContract {

    @prop() static readonly SECONDS_PER_DAY: bigint = 3600n; // 1 hour
    @prop() static readonly MAX_LOCATIONS: ByteString = int2ByteString(12n);
    @prop() static readonly MAX_EDUCATION_LEVEL: bigint = 99n;
    @prop() static readonly MAX_HAPPINESS_LIMIT: bigint = 200n;
  
    @prop() static readonly BANK_LOCATION: ByteString = toByteString('00', false);
    @prop() static readonly CLOTHES_SHOP_LOCATION: ByteString = int2ByteString(1n);
    @prop() static readonly INSURANCE_BROKERS_LOCATION: ByteString = int2ByteString(2n);
    @prop() static readonly HITECH_LOCATION: ByteString = int2ByteString(3n);
    @prop() static readonly HOSTEL_LOCATION: ByteString = int2ByteString(4n);
    @prop() static readonly FACTORY_LOCATION: ByteString = int2ByteString(5n);
    @prop() static readonly HEAD_HUNTERS_LOCATION: ByteString = int2ByteString(6n);
    @prop() static readonly HITECH_HOME_LOCATION: ByteString = int2ByteString(7n);
    @prop() static readonly UNIVERSITY_LOCATION: ByteString = int2ByteString(8n);
    @prop() static readonly FOOD_LOCATION: ByteString = int2ByteString(9n);
    @prop() static readonly CHINATOWN_LOCATION: ByteString = int2ByteString(10n);
    @prop() static readonly RENT_LOCATION: ByteString = int2ByteString(11n);
  
    @prop() static readonly has_dietwise_flag: bigint = lshift(1n, 0n);
    @prop() static readonly HAS_HOUSE_FLAG: bigint = lshift(1n, 1n);
    @prop() static readonly HAS_CAR_FLAG: bigint = lshift(1n, 2n);
    @prop() static readonly HAS_REFRIGERATOR_FLAG: bigint = lshift(1n, 3n);
    @prop() static readonly HAS_SNEAKERS_FLAG: bigint = lshift(1n, 4n);
    @prop() static readonly USE_MAGIC_CARD: bigint = lshift(1n, 5n);
    @prop() static readonly HAS_BICYCLE_FLAG: bigint = lshift(1n, 6n);
    @prop() static readonly HAS_BACKPACK_FLAG: bigint = lshift(1n, 7n);
    @prop() static readonly EFFECT_PRODUCTIVITY_BOOST: bigint = lshift(1n, 0n);
    @prop() static readonly EFFECT_LEARNING_VIBE: bigint = lshift(1n, 1n);
    @prop() static readonly EFFECT_MARKET_BOOM: bigint = lshift(1n, 2n);
    @prop() static readonly EFFECT_FOOD_DISCOUNT: bigint = lshift(1n, 3n);
    @prop() static readonly EFFECT_ECONOMIC_CRISIS: bigint = lshift(1n, 4n);
    @prop() static readonly EFFECT_SAVE_HOURS: bigint = lshift(1n, 5n);
    @prop() static readonly EFFECT_SOCIAL_NETWORK: bigint = lshift(1n, 6n);
    @prop() static readonly GAME_OVER_FLAG: bigint = lshift(1n, 7n);
  
    // ─────────────────────────────────────────────────────────────
    // Other constant "indices" as properties
    // ─────────────────────────────────────────────────────────────
  
    @prop() static readonly RENT_DAYS_LEFT: bigint = 0n;
    @prop() static readonly travel_card: bigint = 1n;
    @prop() static readonly PROPERTY_INSURANCE: bigint = 2n;
    @prop() static readonly NutriCore: bigint = 3n;
    @prop(true)
    merkleRoot: Sha256
    @prop(true)
    playerCount: bigint
    @prop(true)
    FACTORY_ADDRESS :PubKeyHash;
    @prop(true)
    packedGameState: ByteString;
    @prop(true)
    last_block: bigint  // New property to track the latest block height
    @prop() static readonly exchange_rate: bigint = 50n; // Exchange rate: USD per bitcoin

     
    @prop()
    items: Items;
    
   
    constructor(
        playerPubKeyHash: PubKeyHash,
        factoryAddress: PubKeyHash,
        initialRandomSeed: bigint,
        initialMerkleRoot: Sha256,
        lastBlock: bigint
    ) {
        
        super(...arguments)
        this.playerCount = 0n
        this.FACTORY_ADDRESS = factoryAddress
        this.last_block = lastBlock // Initialize last_block
        this.merkleRoot = initialMerkleRoot
        const initialState = this.getInitialState(factoryAddress,lastBlock,initialRandomSeed)
        this.packedGameState = this.packState(initialState)
        this.items = this.initializeItems()
    }

  @method(SigHash.ANYONECANPAY_ALL)
    public mint(
        playerSig: Sig,
        playerPubKey: PubKey,
        merkleProof: FixedArray<Sha256, typeof MERKLE_PROOF_DEPTH>,
        leafIndex: bigint,
        providedPackedState: ByteString
    ) {
        // Calculate mint price (0.01 USD worth of BSV)
        const mintPriceSats = (1n * 100000000n) / (SneetexMP.exchange_rate * 100n);
        const defaultLeaf: Sha256 = Sha256(toByteString(
            '0000000000000000000000000000000000000000000000000000000000000000',
            false
        ));
        
        // Check if this is a fresh mint or replacing an expired game
        const currentLeaf = Sha256(providedPackedState);
        const isValidProof = SneetexMP.validateMerkleProof(
            currentLeaf,
            this.merkleRoot,
            merkleProof,
            leafIndex
        );
        assert(isValidProof, 'Invalid Merkle proof for leaf');

        // If the merkle proof is valid with the provided state, check food expiry
        if (currentLeaf != defaultLeaf) {
            let cstate: GameState =  this.unpackState(providedPackedState);
            assert(
                this.last_block > cstate.food_expiry_block,
                'Game not expired yet'
            );
        } else {
            // If not replacing expired game, verify it's an empty slot
            assert(
                SneetexMP.validateMerkleProof(defaultLeaf, this.merkleRoot, merkleProof, leafIndex),
                'Invalid Merkle proof for leaf'
            );
        }

        // Verify signature
        assert(this.checkSig(playerSig, playerPubKey), 'Invalid signature for player');
        
        // Generate random seed - ensure it's positive
        const pubKeyHash = hash160(playerPubKey);
        let randomSeed = (byteString2Int(hash256(pubKeyHash)) + this.last_block) % 999999n;
        // Ensure randomSeed is positive
        if (randomSeed < 0n) {
            randomSeed = -randomSeed;
        }
        console.log("randomSeed from merkle",byteString2Int(this.merkleRoot)%999999n);
        
        // Create new player state
        const newState = this.getInitialState(hash160(playerPubKey), this.last_block + 288n, randomSeed);
        const newPackedState = this.packState(newState);
        const newLeaf = Sha256(newPackedState);
        
        // Update contract state
        this.packedGameState = newPackedState;
        this.merkleRoot = SneetexMP.updateMerkleRoot(newLeaf, merkleProof, leafIndex);
        this.playerCount = this.playerCount + 1n;
        
        // Build outputs
        let outputs = toByteString('');
        outputs += this.buildStateOutput(1n);
        outputs += Utils.buildPublicKeyHashOutput(this.FACTORY_ADDRESS, mintPriceSats);
        outputs += Utils.buildOutput(Utils.buildOpreturnScript(newPackedState), 1n);
        
        if (this.changeAmount > 0n) {
            outputs += this.buildChangeOutput();
        }

        assert(hash256(outputs) == this.ctx.hashOutputs, 'Invalid outputs');
}

    static async buildTxForContinueGame(
        current: SneetexMP,
        options: MethodCallOptions<SneetexMP>,
        playerSig: Sig,
        playerPubKey: PubKey,
        nextBlockHeader: BlockHeader,
        coinbaseTx: ByteString,
        bhMerkleProof: MerkleProof,
        coinbaseTxId: Sha256,
        merkleProof: FixedArray<Sha256, typeof MERKLE_PROOF_DEPTH>,
        leaf: Sha256,
        leafIndex: bigint,
        providedPackedState: ByteString
    ): Promise<ContractTransaction> {
        // Create next instance
        const nextInstance = current.next();
        
        // Verify the merkle proof for the current state
        assert(SneetexMP.validateMerkleProof(leaf, current.merkleRoot, merkleProof, leafIndex), 'Invalid merkle proof');
        
        // Verify the leaf hash matches the provided state
        const expectedLeaf: Sha256 = Sha256(providedPackedState);
        assert(expectedLeaf == leaf, 'Provided leaf data does not match leaf hash');
        
        // Unpack the state and verify it's paused
        let cstate = current.unpackState(providedPackedState);
        assert(cstate.pause_block > 0n, 'Game is not paused');
        
        // Get block height from coinbase
        const blockHeight = Blockchain.readBlockHeight(coinbaseTx);
        assert(blockHeight == cstate.pause_block, 'Block height does not match pause_block');
        
        // Update next instance state
        if (blockHeight > current.last_block) {
            nextInstance.last_block = blockHeight;
        }
        
        // Update random seed using block header hash
        const blockHeaderHash: Sha256 = Blockchain.blockHeaderHash(nextBlockHeader);
        const newSeed = byteString2Int(hash256(int2ByteString(cstate.lastRandomSeed, 3n) + blockHeaderHash)) % 999999n;
        cstate.lastRandomSeed = newSeed;
        
        // Reset pause_block and update state
        cstate.pause_block = 0n;
        cstate.hoursLeft = 24n;
        if (cstate.foodSupply > 0n){
            cstate.food_expiry_block = cstate.food_expiry_block + cstate.foodSupply*10n;
            cstate.foodSupply = 0n;
        }
        // Apply happiness penalty if needed
        if (cstate.happiness == 0n) {
            cstate.hoursLeft = max(0n, cstate.hoursLeft - 8n);
        } 


        // Update expirations
        const oldRentExpiration = cstate.Expirations[0];
        for (let i = 0; i < 4; i++) {
            cstate.Expirations[i] = max(0n, cstate.Expirations[i] - 1n);
        }
        
        // Apply rent expiration penalty if needed
        if (oldRentExpiration > 0n && cstate.Expirations[0] == 0n) {
            cstate.hoursLeft = max(0n, cstate.hoursLeft - 5n);
        }
        
        // Handle magic card effects
        if (nextInstance.hasFlag(cstate.flags, SneetexMP.USE_MAGIC_CARD)) {
            nextInstance.handleMagicCardEffects(cstate);
        }
        
        // Reset location based on house ownership
        if (nextInstance.hasFlag(cstate.flags, SneetexMP.HAS_HOUSE_FLAG)) {
            cstate.currentLocation = SneetexMP.HITECH_HOME_LOCATION;
        } else {
            cstate.currentLocation = SneetexMP.HOSTEL_LOCATION;
        }
        console.log("cstate_before",cstate)
        // Apply random event
        cstate = nextInstance.applyRandomEvent(cstate);
        console.log("cstate_after",cstate)
        // Pack the updated state and update merkle root
        const newPackedState = nextInstance.packState(cstate);

        nextInstance.packedGameState = newPackedState;
        const newLeaf = Sha256(newPackedState);
        nextInstance.merkleRoot = SneetexMP.updateMerkleRoot(newLeaf, merkleProof, leafIndex);

        // Build transaction
        const tx = new bsv.Transaction()
            .addInput(current.buildContractInput())
            .addOutput(new bsv.Transaction.Output({
                script: nextInstance.lockingScript,
                satoshis: 1
            }));

        // Add change output if needed
        if (options.changeAddress) {
            tx.change(options.changeAddress);
        }

        return Promise.resolve({
            tx: tx,
            atInputIndex: 0,
            nexts: [{
                instance: nextInstance,
                balance: 1,
                atOutputIndex: 0
            }]
        });
    }
    static async buildTxForMint(
        current: SneetexMP,
        options: MethodCallOptions<SneetexMP>,
        playerSig: Sig,
        playerPubKey: PubKey,
        merkleProof: FixedArray<Sha256, typeof MERKLE_PROOF_DEPTH>,
        leafIndex: bigint,
        providedPackedState: ByteString
    ): Promise<ContractTransaction> {
        // Create next instance
        const nextInstance = current.next();
        
        // Calculate mint price
        const mintPriceSats = (1n * 100000000n) / (SneetexMP.exchange_rate * 100n);
        
        // Generate random seed from transaction data - ensure it's positive
        const pubKeyHash = hash160(playerPubKey);
        let randomSeed = (byteString2Int(hash256(pubKeyHash)) + current.last_block) % 999999n;
        // Ensure randomSeed is positive
        if (randomSeed < 0n) {
            randomSeed = -randomSeed;
        }
        
        const newState = current.getInitialState(hash160(playerPubKey), current.last_block + 288n, randomSeed);
        const newPackedState = nextInstance.packState(newState);
        const newLeaf = Sha256(newPackedState);
        
        // Update next instance state
        nextInstance.packedGameState = newPackedState;
        nextInstance.merkleRoot = SneetexMP.updateMerkleRoot(newLeaf, merkleProof, leafIndex);
        nextInstance.playerCount = current.playerCount + 1n;

        // Build transaction
        const tx = new bsv.Transaction()
            .addInput(current.buildContractInput())
            .addOutput(new bsv.Transaction.Output({
                script: nextInstance.lockingScript,
                satoshis: 1
            }))
            .addOutput(new bsv.Transaction.Output({
                script: bsv.Script.fromHex(
                    Utils.buildPublicKeyHashScript(current.FACTORY_ADDRESS)
                ),
                satoshis: Number(mintPriceSats)
            }))
            .addOutput(new bsv.Transaction.Output({
                script: bsv.Script.fromHex(Utils.buildOpreturnScript(newPackedState)),
                satoshis: 1
            }));

        // Add change output if needed
        if (options.changeAddress) {
            tx.change(options.changeAddress);
        }

        return Promise.resolve({
            tx: tx,
            atInputIndex: 0,
            nexts: [{
                instance: nextInstance,
                balance: 1,
                atOutputIndex: 0
            }]
        });
    } 
 
    @method()
    static validateMerkleProof(
        leaf: Sha256,
        root: Sha256,
        proof: FixedArray<Sha256, typeof MERKLE_PROOF_DEPTH>,
        index: bigint
    ): boolean {
        let computedHash: Sha256 = leaf
        
        for (let i = 0; i < MERKLE_PROOF_DEPTH; i++) {
            const proofElement = proof[i]
            
            // Check if current node is left or right child
            if (and(index, 1n) == 0n) {
                // Current node is left child
                // Concatenate as bytes and hash once
                computedHash = Sha256(computedHash + proofElement)
            } else {
                // Current node is right child
                computedHash = Sha256(proofElement + computedHash)
            }
            
            // Move up to parent index
            index = rshift(index, 1n)
        }
        
        return computedHash == root
    }
  
    @method()
    static updateMerkleRoot(
        newLeaf: Sha256,
        proof: FixedArray<Sha256, typeof MERKLE_PROOF_DEPTH>,
        index: bigint
    ): Sha256 {
        let currentHash: Sha256 = newLeaf
        
        for (let i = 0; i < MERKLE_PROOF_DEPTH; i++) {
            const sibling = proof[i]
            if (and(index, 1n) == 0n) {
                currentHash = Sha256(currentHash + sibling)
            } else {
                currentHash = Sha256(sibling + currentHash)
            }
            // Added missing index update after processing each level
            index = rshift(index, 1n)
        }
        // console.log("currentHash",currentHash)
        return currentHash
    }
    @method()
    performActionState( 
        actionType: bigint,
        itemId: ItemId,
        amount: bigint,
        providedPackedState: ByteString,
        isfirst: boolean
    ): void{
        let cstate = this.unpackState(this.packedGameState) 
        if (isfirst){
        cstate = this.unpackState(providedPackedState);}
    
        const item: Item = this.getItemById(itemId);   
        let newState = this.processAction(cstate, actionType, item, amount);
        const packedNewState = this.packState(newState);
        this.packedGameState = packedNewState;
        console.log("newState",newState)
    }


    @method(SigHash.ANYONECANPAY_ALL)
    public buyContract(
      sig: Sig,
      buyerpubkey: PubKey,
      merkleProof: FixedArray<Sha256, typeof MERKLE_PROOF_DEPTH>,
      leaf: Sha256,
      leafIndex: bigint,
      providedPackedState: ByteString
    ) {
      // Verify the provided Merkle proof
      assert(
        SneetexMP.validateMerkleProof(leaf, this.merkleRoot, merkleProof, leafIndex),
        'Invalid Merkle proof'
      )
      // Verify that the provided leaf matches the hash of the supplied packed state.
      const expectedLeaf: Sha256 = Sha256(providedPackedState)
      assert(expectedLeaf == leaf, 'Provided leaf data does not match leaf hash')
  
      // Unpack the state from the provided packed state.
      let cstate: GameState = this.unpackState(providedPackedState)
  
      // Standard checks: ensure a contract price has been set and the buyer isn't the current owner.
      assert(cstate.contractPrice > 0n, 'Contract price has not been set')
      assert(hash160(buyerpubkey) != cstate.playerPubKeyHash, 'Current owner cannot buy the contract')
      assert(this.checkSig(sig, buyerpubkey), 'Invalid signature')
  
      // Calculate fee and update state:
      const factoryFee = cstate.contractPrice / 100n
      cstate.contractPrice = 0n
      cstate.playerPubKeyHash = hash160(buyerpubkey)
      // Repack the updated state
      const newPackedState = this.packState(cstate)
      this.packedGameState = newPackedState
  
      // Update the Merkle root by computing the new leaf hash and then updating the tree.
      const newLeaf: Sha256 = Sha256(newPackedState)
      this.merkleRoot = SneetexMP.updateMerkleRoot(newLeaf, merkleProof, leafIndex)
  
      // Build outputs (state output, payment outputs, etc.)
      let outputs: ByteString = this.buildStateOutput(1n)
      outputs += Utils.buildPublicKeyHashOutput(Ripemd160(cstate.playerPubKeyHash), cstate.contractPrice - factoryFee)
      outputs += Utils.buildPublicKeyHashOutput(Ripemd160(this.FACTORY_ADDRESS), factoryFee)
      const transferData = toByteString('sneetexTrasfer', true) +
        hash160(buyerpubkey) +
        int2ByteString(cstate.contractPrice, 4n)
      outputs += Utils.buildOutput(Utils.buildOpreturnScript(transferData), 0n)
      if (this.changeAmount > 0n) {
        outputs += this.buildChangeOutput()
      }
      assert(hash256(outputs) == this.ctx.hashOutputs, 'hashOutputs mismatch')
    }
  
    // ─────────────────────────────────────────────────────────────
    // REVISED setractPrice METHOD (WITH LEAF DATA)
    // ─────────────────────────────────────────────────────────────
    @method(SigHash.ANYONECANPAY_ALL)
    public setContractPrice(
      playerSig: Sig,
      playerPubKey: PubKey,
      newprice: bigint,
      merkleProof: FixedArray<Sha256, typeof MERKLE_PROOF_DEPTH>,
      leaf: Sha256,
      leafIndex: bigint,
      providedPackedState: ByteString
    ) {
      // Verify the Merkle proof
      const isValidProof = SneetexMP.validateMerkleProof(
        leaf,
        this.merkleRoot,
        merkleProof,
        leafIndex
    );
    assert(isValidProof, 'Invalid Merkle proof');

 
      const expectedLeaf: Sha256 = Sha256(providedPackedState)
      assert(expectedLeaf == leaf, 'Provided leaf data does not match leaf hash')
  
      // Unpack the state from the provided leaf
      let cstate: GameState = this.unpackState(providedPackedState)
      console.log("cstate",cstate)
      assert(this.checkSig(playerSig, playerPubKey), 'invalid sig for player')
      assert(hash160(playerPubKey) == cstate.playerPubKeyHash, 'public key hashes are not equal')
  
      // Update the contract price in the user's state.
      cstate.contractPrice = newprice
  
      // Repack and update state
      const newPackedState = this.packState(cstate)
      this.packedGameState = newPackedState
      // Update the overall Merkle root by replacing the leaf.
      const newLeaf: Sha256 = Sha256(newPackedState)
      this.merkleRoot = SneetexMP.updateMerkleRoot(newLeaf, merkleProof, leafIndex)
  
      // Build outputs.
      let outputs: ByteString = this.buildStateOutput(1n)
      outputs += Utils.buildPublicKeyHashOutput(Ripemd160(this.FACTORY_ADDRESS), 1n)
      const outputScript: ByteString = Utils.buildOpreturnScript(
        toByteString('736e657465780000', false) +
          int2ByteString(newprice, 4n) +
          this.packedGameState
      )
      outputs += Utils.buildOutput(outputScript, 1n)
      outputs += this.buildChangeOutput()
      assert(hash256(outputs) == this.ctx.hashOutputs, 'hashOutputs mismatch')
    }
  
 
    @method()
    public performActionPacked(
      playerSig: Sig,
      playerPubKey: PubKey,
      packedActions: ByteString,
      merkleProof: FixedArray<Sha256, typeof MERKLE_PROOF_DEPTH>,
      leaf: Sha256,
      leafIndex: bigint,
      providedPackedState: ByteString
    ) {
      // Verify Merkle proof and that the leaf matches the provided packed state.
      assert(
        SneetexMP.validateMerkleProof(leaf, this.merkleRoot, merkleProof, leafIndex),
        'Invalid Merkle proof'
      )
      const expectedLeaf: Sha256 = Sha256(providedPackedState)
      assert(expectedLeaf == leaf, 'Provided leaf data does not match leaf hash')
  
      // Unpack the state from the provided leaf.
      let cstate: GameState = this.unpackState(providedPackedState)
      console.log("cstate",cstate,"cstatehash",cstate.playerPubKeyHash,"playerPubKey",playerPubKey )
      assert(this.checkSig(playerSig, playerPubKey), 'invalid sig for player')
      assert(hash160(playerPubKey) == cstate.playerPubKeyHash, 'public key hashes are not equal') 
      console.log("cstate.pause_block",cstate.pause_block)
      assert(cstate.pause_block == 0n, 'Game is paused');
      const MAX_ACTIONS = 3n
      const ACTION_SIZE = 3n
      const totalSize = len(packedActions)
  
      for (let i = 0n; i < MAX_ACTIONS; i++) {
        const startIndex = i * ACTION_SIZE
        if (startIndex < totalSize) {
          const currentActionType = Utils.fromLEUnsigned(slice(packedActions, startIndex, startIndex + 1n))
          const currentItemId = Utils.fromLEUnsigned(slice(packedActions, startIndex + 1n, startIndex + 2n))
          const currentAmount = Utils.fromLEUnsigned(slice(packedActions, startIndex + 2n, startIndex + 3n))
          const curr_item = this.getItemById(this.getItemByInt(currentItemId))
          cstate = this.processAction(cstate, currentActionType, curr_item, currentAmount)
        }
      }
  
      // Repack and update state
      console.log("cstate",cstate)
      const newPackedState = this.packState(cstate)
      this.packedGameState = newPackedState
      // Update the Merkle tree leaf and the root.
      const newLeaf: Sha256 = Sha256(newPackedState)
      // Add OP_RETURN output with the new packed state
      // Note: We're assuming newPackedState is within 80 byte limit
      // If it's larger, we'd need to truncate or split it
      const opReturnOutput = Utils.buildOpreturnScript(newPackedState)
 
      this.merkleRoot = SneetexMP.updateMerkleRoot(newLeaf, merkleProof, leafIndex)
      console.log("newLeaf",toHex(newLeaf))
      const calculatedHashOutputs = hash256(this.buildStateOutput(1n)  + this.buildChangeOutput())
      assert(calculatedHashOutputs == this.ctx.hashOutputs, 'hashOutputs check failed')
    }


    // static async buildTxForPerformActionPacked(
    //     current: SneetexMP,
    //     options: MethodCallOptions<SneetexMP>,
    //     playerSig: Sig,
    //     playerPubKey: PubKey,
    //     packedActions: ByteString,
    //     merkleProof: FixedArray<Sha256, typeof MERKLE_PROOF_DEPTH>,
    //     leaf: Sha256,
    //     leafIndex: bigint,
    //     providedPackedState: ByteString
    // ): Promise<ContractTransaction> {
    //     const nextInstance = current.next();
        
    //     // Verify the current state matches the provided state
    //     assert(current.packedGameState == providedPackedState, 'Invalid current state');
        
    //     // Verify the leaf hash matches the provided state
    //     assert(Sha256(providedPackedState) == leaf, 'Invalid leaf hash');
        
    //     // Verify the merkle proof for the current state
    //     assert(SneetexMP.validateMerkleProof(leaf, current.merkleRoot, merkleProof, leafIndex), 'Invalid merkle proof');
        
    //     // Apply the packed actions to get the next state
    //     const actions = [];
    //     for (let i = 0; i < packedActions.length; i += 6) {
    //         const actionType = BigInt(parseInt(toHex(packedActions.slice(i, i + 2)), 16));
    //         const itemId = parseInt(toHex(packedActions.slice(i + 2, i + 4)), 16);
    //         const amount = BigInt(parseInt(toHex(packedActions.slice(i + 4, i + 6)), 16));
    //         nextInstance.performActionState(actionType, itemId, amount);
    //     }
        
    //     // Calculate new leaf hash and update merkle root
    //     const newLeaf = Sha256(nextInstance.packedGameState);
    //     const newRoot = SneetexMP.updateMerkleRoot(newLeaf, merkleProof, leafIndex);
    //     nextInstance.merkleRoot = newRoot;

    //     // Build transaction with outputs
    //     const tx = new bsv.Transaction()
    //         .addInput(current.buildContractInput())
    //         .addOutput(new bsv.Transaction.Output({
    //             script: nextInstance.lockingScript,
    //             satoshis: 1
    //         }))
    //         .addOutput(new bsv.Transaction.Output({
    //             script: bsv.Script.fromHex(Utils.buildOpreturnScript(nextInstance.packedGameState)),
    //             satoshis: 1
    //         }));
    //         if (options.changeAddress) {
    //             tx.change(options.changeAddress);
    //         }
    //     return {
    //         tx: tx,
    //         atInputIndex: 0,
    //         nexts: [{
    //             instance: nextInstance,
    //             atOutputIndex: 0,
    //             balance: current.balance
    //         }]
    //     };
    // }
    @method()
    public set_lastblock( 
        targetBlockHeader: BlockHeader,
        coinbaseTx: ByteString,
        coinbaseTxId: Sha256,
        merkleProof_block: MerkleProof
      ) { 
        const target = Blockchain.bits2Target(targetBlockHeader.bits);
        assert(
            Blockchain.isValidBlockHeader(targetBlockHeader, target),
            "Invalid header"
        );

        // Calculate coinbase txid with explicit byte reversal for both hash operations
        const txHash = hash256(coinbaseTx);
     
        // Log the values for debugging
        console.log("coinbaseTxId (hex)", toHex(coinbaseTxId));
        console.log("merkleRoot (hex)", toHex(targetBlockHeader.merkleRoot));
        console.log("merkleProof length:", merkleProof_block.length);
        
        // Verify the coinbase transaction is in the block using merkle proof
        // The merkle root in the block header is already in the correct byte order
        // so we don't need to reverse it
        const txInBlock = Blockchain.txInBlock(
            coinbaseTxId,
            targetBlockHeader,
            merkleProof_block,
            32
        );
        console.log("txInBlock",txInBlock)
        assert(txInBlock, 'Coinbase transaction not in block');

        // Get block height from coinbase
        // const blockHeight = Blockchain.blockHeight(targetBlockHeader, coinbaseTx, merkleProof_block, 32);
        const blockHeight2 = Blockchain.readBlockHeight(coinbaseTx)
        console.log("blockHeight",blockHeight2)
        assert(
            blockHeight2 > this.last_block,
            "Block height must be greater than current last block"
        );

        this.last_block = blockHeight2;
        let outputs: ByteString = this.buildStateOutput(1n);

        // Only add change output if there is change to return
        if (this.changeAmount > 0n) {
            outputs += this.buildChangeOutput();
        }

        assert(hash256(outputs) == this.ctx.hashOutputs, 'hashOutputs mismatch');
    }

    static async buildTxForSetLastBlock(
        current: SneetexMP,
        options: MethodCallOptions<SneetexMP>,
        targetBlockHeader: BlockHeader,
        coinbaseTx: ByteString,
        coinbaseTxId: Sha256,
        merkleProof_block: MerkleProof
    ): Promise<ContractTransaction> {
        // Create next instance
        const nextInstance = current.next();
        
        // Update next instance state
        const blockHeight = Blockchain.readBlockHeight(coinbaseTx);
        nextInstance.last_block = blockHeight;

        // Build transaction
        const tx = new bsv.Transaction()
            .addInput(current.buildContractInput())
            .addOutput(new bsv.Transaction.Output({
                script: nextInstance.lockingScript,
                satoshis: 1
            }));

        // Add change output if needed
        if (options.changeAddress) {
            tx.change(options.changeAddress);
        }

        return Promise.resolve({
            tx: tx,
            atInputIndex: 0,
            nexts: [{
                instance: nextInstance,
                balance: 1,
                atOutputIndex: 0
            }]
        });
    }

    static async buildTxForBuyContract(
        current: SneetexMP,
        options: MethodCallOptions<SneetexMP>,
        sig: Sig,
        buyerpubkey: PubKey,
        merkleProof: FixedArray<Sha256, typeof MERKLE_PROOF_DEPTH>,
        leaf: Sha256,
        leafIndex: bigint,
        providedPackedState: ByteString
    ): Promise<ContractTransaction> {
        const nextInstance = current.next();
        
        // Verify the merkle proof for the current state
        assert(SneetexMP.validateMerkleProof(leaf, current.merkleRoot, merkleProof, leafIndex), 'Invalid merkle proof');
        
        // Verify the leaf hash matches the provided state
        const expectedLeaf: Sha256 = Sha256(providedPackedState);
        assert(expectedLeaf == leaf, 'Provided leaf data does not match leaf hash');
        
        // Unpack the state and verify it's for sale
        let cstate = current.unpackState(providedPackedState);
        assert(cstate.contractPrice > 0n, 'Contract not for sale');
        assert(hash160(buyerpubkey) != cstate.playerPubKeyHash, 'Current owner cannot buy the contract');
        
        // Calculate payments
        const factoryFee = cstate.contractPrice / 100n;
        const sellerPayment = cstate.contractPrice - factoryFee;
        
        // Update state with new owner
        cstate.playerPubKeyHash = hash160(buyerpubkey);
        cstate.contractPrice = 0n;
        
        // Pack the updated state and update merkle root
        const newPackedState = nextInstance.packState(cstate);
        nextInstance.packedGameState = newPackedState;
        const newLeaf = Sha256(newPackedState);
        nextInstance.merkleRoot = SneetexMP.updateMerkleRoot(newLeaf, merkleProof, leafIndex);

        const tx = new bsv.Transaction()
        .addInput(current.buildContractInput())
        .addOutput(new bsv.Transaction.Output({
            script: nextInstance.lockingScript,
            satoshis: 1
        }))
        .addOutput(new bsv.Transaction.Output({
            script: bsv.Script.fromHex(Utils.buildPublicKeyHashScript(Ripemd160(cstate.playerPubKeyHash))),
            satoshis: Number(sellerPayment)
        }))
        .addOutput(new bsv.Transaction.Output({
            script: bsv.Script.fromHex(Utils.buildPublicKeyHashScript(current.FACTORY_ADDRESS)),
            satoshis: Number(factoryFee)
        }))
        .addOutput(new bsv.Transaction.Output({
            script: bsv.Script.fromHex(Utils.buildOpreturnScript(
                toByteString('sneetexTrasfer', true) +
                hash160(buyerpubkey) +
                int2ByteString(cstate.contractPrice, 4n)
            )),
            satoshis: 0
        }));

    // Add change output if needed
    if (options.changeAddress) {
        tx.change(options.changeAddress);
    }

    return Promise.resolve({
        tx: tx,
        atInputIndex: 0,
        nexts: [{
            instance: nextInstance,
            balance: 1,
            atOutputIndex: 0
        }]
    }); 
    }
    static async buildTxForSetContractPrice(
        current: SneetexMP,
        options: MethodCallOptions<SneetexMP>,
        playerSig: Sig,
        playerPubKey: PubKey,
        newprice: bigint,
        merkleProof: FixedArray<Sha256, typeof MERKLE_PROOF_DEPTH>,
        leaf: Sha256,
        leafIndex: bigint,
        providedPackedState: ByteString,
        
    ): Promise<ContractTransaction> {
        // Create next instance
        const nextInstance = current.next();
        
        // Verify the merkle proof for the current state
        assert(SneetexMP.validateMerkleProof(leaf, current.merkleRoot, merkleProof, leafIndex), 'Invalid merkle proof');
        
        // Verify the leaf hash matches the provided state
        const expectedLeaf: Sha256 = Sha256(providedPackedState);
        assert(expectedLeaf == leaf, 'Provided leaf data does not match leaf hash');
        
        // Unpack the state and verify ownership
        let cstate = current.unpackState(providedPackedState);
        assert(hash160(playerPubKey) == cstate.playerPubKeyHash, 'Player public key does not match');
        
        // Update contract price
        cstate.contractPrice = newprice;
        
        // Pack the updated state and update merkle root
        const newPackedState = nextInstance.packState(cstate);
        nextInstance.packedGameState = newPackedState;
        const newLeaf = Sha256(newPackedState);
        nextInstance.merkleRoot = SneetexMP.updateMerkleRoot(newLeaf, merkleProof, leafIndex);
    
        // Build transaction
        const tx = new bsv.Transaction()
            .addInput(current.buildContractInput())
            .addOutput(new bsv.Transaction.Output({
                script: nextInstance.lockingScript,
                satoshis: 1
            }))
            .addOutput(new bsv.Transaction.Output({
                script: bsv.Script.fromHex(Utils.buildPublicKeyHashScript(current.FACTORY_ADDRESS)),
                satoshis: 1
            }))
            .addOutput(new bsv.Transaction.Output({
                script: bsv.Script.fromHex(Utils.buildOpreturnScript(
                    toByteString('736e657465780000', false) +
                    int2ByteString(newprice, 4n) +
                    newPackedState
                )),
                satoshis: 1
            }));
    
        // Add change output if needed
        if (options.changeAddress) {
            tx.change(options.changeAddress);
        }
    
        return Promise.resolve({
            tx: tx,
            atInputIndex: 0,
            nexts: [{
                instance: nextInstance,
                balance: 1,
                atOutputIndex: 0
            }]
        });}
    @method()
    public continueGame(
      playerSig: Sig,
      playerPubKey: PubKey,
      nextBlockHeader: BlockHeader,
      coinbaseTx: ByteString,            // Coinbase transaction for the block
      bhMerkleProof: MerkleProof,         // Merkle proof for the coinbase tx in the block
      coinbaseTxId: Sha256,
      merkleProof: FixedArray<Sha256, typeof MERKLE_PROOF_DEPTH>, // Proof for the player's leaf
      leaf: Sha256,                       // Hash of the player's leaf data (packed state)
      leafIndex: bigint,                  // Index of the player's leaf in the tree
      providedPackedState: ByteString     // The packed state from the leaf
    ) {
      // Verify that the provided leaf is in the stored Merkle tree.
      assert(
        SneetexMP.validateMerkleProof(leaf, this.merkleRoot, merkleProof, leafIndex),
        'Invalid Merkle proof'
      );
      // Check that the hash of the provided packed state matches the supplied leaf.
      const expectedLeaf: Sha256 = Sha256(providedPackedState);
      assert(expectedLeaf == leaf, 'Provided leaf data does not match leaf hash');
    
      // Unpack the player's state.
      let cstate: GameState = this.unpackState(providedPackedState);
      // Verify the player's signature.
      assert(this.checkSig(playerSig, playerPubKey), 'Invalid signature for player');
      // Also ensure that the public key hash in state matches the caller's.
      assert(hash160(playerPubKey) == cstate.playerPubKeyHash, 'Player public key does not match');
      // Verify that the game is currently paused.
      assert(cstate.pause_block > 0n, 'Game is not paused');
      // Extract the block height from the provided block header.
      // The depth (here, 32) should match the expected proof length for the coinbase tx.
      const target = Blockchain.bits2Target(nextBlockHeader.bits);
      assert(
          Blockchain.isValidBlockHeader(nextBlockHeader, target),
          "Invalid header"
      );
      console.log("coinbaseTxId",coinbaseTxId);
      console.log("nextBlockHeader",nextBlockHeader);
      console.log("bhMerkleProof",bhMerkleProof);
      const txInBlock = Blockchain.txInBlock(coinbaseTxId,
                        nextBlockHeader,
                        bhMerkleProof,
                        32
                    );
    console.log("txInBlock",txInBlock)
    assert(txInBlock, 'Coinbase transaction not in block');
      const blockHeight =  Blockchain.readBlockHeight(coinbaseTx);
      // Check that the block height equals the stored pause_block.
      assert(blockHeight == cstate.pause_block, 'Block height does not match pause_block');
    
      // Check if the verified pause block is greater than the global last_block.
      if (blockHeight > this.last_block) {
        this.last_block = blockHeight;
      }
    
      // Update the random seed using the block header hash.
      const blockHeaderHash: Sha256 = Blockchain.blockHeaderHash(nextBlockHeader);
      const newSeed = byteString2Int(hash256(int2ByteString(cstate.lastRandomSeed, 3n) + blockHeaderHash)) % 999999n;
      cstate.lastRandomSeed = newSeed;
    
      // Reset pause_block so that the game can continue.
      cstate.pause_block = 0n;
    
      // ──────────────────────────────────────────────
      // Update player state after resetting pause_block:
      // ──────────────────────────────────────────────
    
      // Reset hours and apply penalties.
      cstate.hoursLeft = 24n;
      if (cstate.foodSupply > 0n){
        cstate.food_expiry_block = cstate.food_expiry_block + cstate.foodSupply*10n;
        cstate.foodSupply = 0n;
        }
      // Apply an 8-hour penalty if happiness is 0.
      if (cstate.happiness == 0n) {
        cstate.hoursLeft = max(0n, cstate.hoursLeft - 8n);
      }
      
      // Update expirations.
      const oldRentExpiration = cstate.Expirations[0];
      for (let i = 0; i < 4; i++) {
        cstate.Expirations[i] = max(0n, cstate.Expirations[i] - 1n);
      }
      
      // Apply a 5-hour penalty if rent has expired (Expirations[0] becomes 0) when it was positive.
      if (oldRentExpiration > 0n && cstate.Expirations[0] == 0n) {
        cstate.hoursLeft = max(0n, cstate.hoursLeft - 5n);
      }
      
      // Handle magic card effects if the flag is set.
      if (this.hasFlag(cstate.flags, SneetexMP.USE_MAGIC_CARD)) {
        this.handleMagicCardEffects(cstate);
      }
      
      // Reset location based on house ownership.
      if (this.hasFlag(cstate.flags, SneetexMP.HAS_HOUSE_FLAG)) {
        cstate.currentLocation = SneetexMP.HITECH_HOME_LOCATION;
      } else {
        cstate.currentLocation = SneetexMP.HOSTEL_LOCATION;
      }
      
      // Apply a random event to update state further.
     console.log("cstate2_bb",cstate)
      cstate = this.applyRandomEvent(cstate);
      console.log("cstate2",cstate)
      // Repack the updated player state.
      const newPackedState: ByteString = this.packState(cstate);
      this.packedGameState = newPackedState;
      
      // Update the Merkle tree by recalculating the new leaf and updating the global Merkle root.
      const newLeaf: Sha256 = Sha256(newPackedState);
      this.merkleRoot = SneetexMP.updateMerkleRoot(newLeaf, merkleProof, leafIndex);
    
      // Build outputs and verify outputs hash.
      let outputs: ByteString = this.buildStateOutput(1n);

      // Only add change output if there is change to return
      if (this.changeAmount > 0n) {
          outputs += this.buildChangeOutput();
      }

      assert(hash256(outputs) == this.ctx.hashOutputs, 'hashOutputs mismatch');
    }
 
    @method()
    getInitialState(playerPubKeyHash: ByteString,lastBlock: bigint,randomSeed: bigint): GameState {
        const initialState: GameState = {
            lastRandomSeed: randomSeed,
            money: 1500n,
            happiness: 30n,
            currentLesson: 0n,
            education: 0n,
            career: 0n,
            hoursLeft: 24n,
            maxHappiness: 50n,
            maxLessons: 20n,
            foodSupply: 3n, 
            currentClothes: 0n,
            flags: 0n, // 3 bytes, all flags off
            flags_magic: 0n, // 2 bytes, all magic flags off
            educationalCourseCnt: 0n,
            jobCount: 0n,
            currentLocation: SneetexMP.HOSTEL_LOCATION, // HOSTEL_LOCATION
            workLocation: toByteString('ff', false), // 1 byte, representing no work location (-1)
            investedMoney: 0n,
            dailySalary: 30n,
            Expirations: [8n, 0n, 0n, 0n] as [bigint, bigint, bigint, bigint],
            playerPubKeyHash: playerPubKeyHash,
            contractPrice: 0n,
            pause_block: 0n,
            food_expiry_block: lastBlock,
        };

        return initialState;
    }
        @method()
        packState(cstate: GameState): ByteString {
            console.log("cstate",cstate)
          // We assume cstate.lastRandomSeed is a new property (2 bytes) and cstate.pause_block is also present.
          let packed = int2ByteString(cstate.lastRandomSeed, 3n) +
            int2ByteString(cstate.money, 3n) +
            int2ByteString(cstate.happiness, 2n) +
            int2ByteString(cstate.currentLesson, 1n) +
            int2ByteString(cstate.education, 1n) +
            int2ByteString(cstate.career, 1n) +
            int2ByteString(cstate.hoursLeft, 1n) +
            int2ByteString(cstate.maxHappiness, 2n) +
            int2ByteString(cstate.maxLessons, 1n) +
            int2ByteString(cstate.foodSupply, 1n) +
            int2ByteString(cstate.currentClothes, 1n) +
            int2ByteString(cstate.flags, 3n) +
            int2ByteString(cstate.flags_magic, 2n) +
            int2ByteString(cstate.educationalCourseCnt, 1n) +
            int2ByteString(cstate.jobCount, 1n) +
            cstate.currentLocation +
            cstate.workLocation +
            int2ByteString(cstate.investedMoney, 4n) +
            int2ByteString(cstate.dailySalary, 3n)
      
          for (let i = 0; i < 4; i++) {
            packed += int2ByteString(cstate.Expirations[i], 4n)
          }
          packed += cstate.playerPubKeyHash +
            int2ByteString(cstate.contractPrice, 4n) +
            int2ByteString(cstate.pause_block, 4n) +
            int2ByteString(cstate.food_expiry_block, 4n)
          console.log("len_packed",len(packed))
          assert(len(packed) == PACKED_STATE_SIZE, 'Invalid packed state size')
          return packed
        }
      

        // @method() 
        // static unpackState1(packedState: ByteString): GameState {
        //     let pos = 0n
        //     const lastRandomSeed = byteString2Int(slice(packedState, pos, pos + 3n))
        //     pos += 3n
        //     const cstate: GameState = {
        //       lastRandomSeed, // new field (2 bytes)
        //       money: byteString2Int(slice(packedState, pos, pos + 3n)),
        //       happiness: byteString2Int(slice(packedState, pos + 3n, pos + 5n)),
        //       currentLesson: byteString2Int(slice(packedState, pos + 5n, pos + 6n)),
        //       education: byteString2Int(slice(packedState, pos + 6n, pos + 7n)),
        //       career: byteString2Int(slice(packedState, pos + 7n, pos + 8n)),
        //       hoursLeft: byteString2Int(slice(packedState, pos + 8n, pos + 9n)),
        //       maxHappiness: byteString2Int(slice(packedState, pos + 9n, pos + 11n)),
        //       maxLessons: byteString2Int(slice(packedState, pos + 11n, pos + 12n)),
        //       foodSupply: byteString2Int(slice(packedState, pos + 12n, pos + 13n)),
        //       currentClothes: byteString2Int(slice(packedState, pos + 13n, pos + 14n)),
        //       flags: byteString2Int(slice(packedState, pos + 14n, pos + 17n)),
        //       flags_magic: byteString2Int(slice(packedState, pos + 17n, pos + 19n)),
        //       educationalCourseCnt: byteString2Int(slice(packedState, pos + 19n, pos + 20n)),
        //       jobCount: byteString2Int(slice(packedState, pos + 20n, pos + 21n)),
        //       currentLocation: slice(packedState, pos + 21n, pos + 22n),
        //       workLocation: slice(packedState, pos + 22n, pos + 23n),
        //       investedMoney: byteString2Int(slice(packedState, pos + 23n, pos + 27n)),
        //       dailySalary: byteString2Int(slice(packedState, pos + 27n, pos + 30n)),
        //       Expirations: [0n, 0n, 0n, 0n],
        //       playerPubKeyHash: toByteString(''), // placeholder – will be provided from leaf
        //       contractPrice: 0n,
        //       pause_block: 0n,
        //       food_expiry_block: 0n
        //     }
        //     pos = 33n
        //     for (let i = 0; i < 4; i++) {
        //       cstate.Expirations[i] = byteString2Int(slice(packedState, pos, pos + 4n))
        //       pos += 4n
        //     }
        //     cstate.playerPubKeyHash = slice(packedState, pos, pos + 20n)
        //     pos += 20n
        //     cstate.contractPrice = byteString2Int(slice(packedState, pos, pos + 4n))
        //     pos += 4n
        //     cstate.pause_block = byteString2Int(slice(packedState, pos, pos + 4n))
        //     pos += 4n
        //     cstate.food_expiry_block = byteString2Int(slice(packedState, pos, pos + 4n))
        //     console.log("cstate",cstate)
        //     return cstate}
        @method()
        unpackState(packedState: ByteString): GameState {
          let pos = 0n
          const lastRandomSeed = byteString2Int(slice(packedState, pos, pos + 3n))
          pos += 3n
          const cstate: GameState = {
            lastRandomSeed, // new field (2 bytes)
            money: byteString2Int(slice(packedState, pos, pos + 3n)),
            happiness: byteString2Int(slice(packedState, pos + 3n, pos + 5n)),
            currentLesson: byteString2Int(slice(packedState, pos + 5n, pos + 6n)),
            education: byteString2Int(slice(packedState, pos + 6n, pos + 7n)),
            career: byteString2Int(slice(packedState, pos + 7n, pos + 8n)),
            hoursLeft: byteString2Int(slice(packedState, pos + 8n, pos + 9n)),
            maxHappiness: byteString2Int(slice(packedState, pos + 9n, pos + 11n)),
            maxLessons: byteString2Int(slice(packedState, pos + 11n, pos + 12n)),
            foodSupply: byteString2Int(slice(packedState, pos + 12n, pos + 13n)),
            currentClothes: byteString2Int(slice(packedState, pos + 13n, pos + 14n)),
            flags: byteString2Int(slice(packedState, pos + 14n, pos + 17n)),
            flags_magic: byteString2Int(slice(packedState, pos + 17n, pos + 19n)),
            educationalCourseCnt: byteString2Int(slice(packedState, pos + 19n, pos + 20n)),
            jobCount: byteString2Int(slice(packedState, pos + 20n, pos + 21n)),
            currentLocation: slice(packedState, pos + 21n, pos + 22n),
            workLocation: slice(packedState, pos + 22n, pos + 23n),
            investedMoney: byteString2Int(slice(packedState, pos + 23n, pos + 27n)),
            dailySalary: byteString2Int(slice(packedState, pos + 27n, pos + 30n)),
            Expirations: [0n, 0n, 0n, 0n],
            playerPubKeyHash: toByteString(''), // placeholder – will be provided from leaf
            contractPrice: 0n,
            pause_block: 0n,
            food_expiry_block: 0n
          }
          pos = 33n
          for (let i = 0; i < 4; i++) {
            cstate.Expirations[i] = byteString2Int(slice(packedState, pos, pos + 4n))
            pos += 4n
          }
          cstate.playerPubKeyHash = slice(packedState, pos, pos + 20n)
          pos += 20n
          cstate.contractPrice = byteString2Int(slice(packedState, pos, pos + 4n))
          pos += 4n
          cstate.pause_block = byteString2Int(slice(packedState, pos, pos + 4n))
          pos += 4n
          cstate.food_expiry_block = byteString2Int(slice(packedState, pos, pos + 4n))
          return cstate
        }
 
 
    @method()
    byteStringToInt(bs: ByteString): bigint {
        return byteString2Int(bs);
    }
 
 
    @method()
    getRandomWorkLocation(cstate: GameState): ByteString {
    const workLocations: FixedArray<ByteString, 9> = [
        SneetexMP.BANK_LOCATION,
        SneetexMP.CLOTHES_SHOP_LOCATION,
        SneetexMP.INSURANCE_BROKERS_LOCATION,
        SneetexMP.HITECH_LOCATION,
        SneetexMP.FACTORY_LOCATION,
        SneetexMP.HEAD_HUNTERS_LOCATION,
        SneetexMP.FOOD_LOCATION,
        SneetexMP.CHINATOWN_LOCATION,
        SneetexMP.RENT_LOCATION
    ] as FixedArray<ByteString, 9>;

    // Use the updated getRandomValue which now takes the state as parameter.
    const randomIndex = this.getRandomValue(cstate, 0n, 8n);
    const randomloc = workLocations[Number(randomIndex)];
    const randomlocval = byteString2Int(randomloc);
    const retval = this.itemIdToLocation(randomlocval);
    return retval;
    }
 
    @method()
    getRandomValue(cstate: GameState, min: bigint, max: bigint): bigint {
      // Ensure that max is greater than or equal to min.
      assert(max >= min, 'Max must be greater than or equal to min');
      const range = max - min + 1n;
      // Use the absolute value of the current random seed
      const absRandomSeed = cstate.lastRandomSeed < 0n ? -cstate.lastRandomSeed : cstate.lastRandomSeed;
      const randomValue = absRandomSeed % range;
      return min + randomValue;
    }
    
    @method()
    getRandomPercentage(cstate: GameState, min: bigint, max: bigint): bigint {
      // This is essentially similar to getRandomValue.
      // For example, if min=1 and max=35, then a random percentage between 1% and 35% is returned.
      return this.getRandomValue(cstate, min, max);
    }
    
    @method()
    getRandomEventType(cstate: GameState): bigint {
      // For instance, return a random event type between 1 and 100.
      return (cstate.lastRandomSeed % 100n) + 1n;
    }
    @method()
    getRandomBool(cstate: GameState): boolean {
      return (cstate.lastRandomSeed % 2n) === 0n;
    }
    
    @method()
    setFlag(flags: bigint, flag: bigint): bigint {
        // Set the specific flag
        return or(flags, flag);
    }
    
    @method()
    hasFlag(flags: bigint, flag: bigint): boolean {
        // Check if the specific flag is set
        return and(flags, flag) != 0n;
    }
    
    // @method()
    // clearFlag(flags: bigint, flag: bigint): bigint {
    //     // Clear the specific flag
    //     return and(flags, invert(flag));
    // }
    @method()
    clearFlag(flags: bigint, flag: bigint): bigint {
    let val = flags;
    if (this.hasFlag(flags, flag)) {
        // Clear the specific flag using AND with inverted flag
       val = and(flags, invert(flag));
    }
    return val;
  }
  
    @method()
    calculateMoveCost(cstate: GameState, fromLocation: ByteString, toLocation: ByteString): bigint {
     
        const fromLoc = Utils.fromLEUnsigned(fromLocation);
        const toLoc = Utils.fromLEUnsigned(toLocation);
        const maxLoc = Utils.fromLEUnsigned(SneetexMP.MAX_LOCATIONS);
        const clockwiseDistance = (toLoc - fromLoc + maxLoc) % maxLoc;
        const counterclockwiseDistance = (fromLoc - toLoc + maxLoc) % maxLoc;
        const shortestDistance = min(clockwiseDistance, counterclockwiseDistance);
        let maxCost = 5n;
        let flagCount = 0n;
        if (this.hasFlag(cstate.flags, SneetexMP.HAS_SNEAKERS_FLAG)) flagCount++;
        if (cstate.Expirations[Number(SneetexMP.travel_card)] > 0n) flagCount++;
        if (this.hasFlag(cstate.flags, SneetexMP.HAS_BICYCLE_FLAG)) flagCount++;
        if (this.hasFlag(cstate.flags, SneetexMP.HAS_CAR_FLAG)) flagCount++;
        
        maxCost = min(maxCost, shortestDistance);  // Ensure minimum cost is 1
        const  finalCost = max(1n, maxCost - flagCount);
    
        return finalCost;
    }
 
  
  
    
    @method()
    applyRandomEvent(cstate: GameState): GameState {
        const eventType = this.getRandomEventType(cstate);
        console.log("eventType",eventType)
        let happinessChange = 0n;
        let moneyChange = 0n;
    
        // @FOCUS@
        // Common events (70% probability)
        if (eventType <= 70n) {
            // Calculate percentage changes for both happiness and money
            happinessChange = (cstate.happiness * this.getRandomPercentage(cstate,1n, 35n)) / 100n;
            moneyChange = cstate.money * this.getRandomPercentage(cstate,1n, 35n) / 100n; // Always negative for money
            console.log("Money change:",moneyChange);
            if (this.getRandomBool(cstate)) {
                cstate.happiness = max(0n, min(cstate.maxHappiness, cstate.happiness + happinessChange));  
            }else {
                cstate.happiness = max(0n, min(cstate.maxHappiness, cstate.happiness - happinessChange));  
            }
        
            // Ensure the happiness and money values remain within valid limits
            
            cstate.money = max(0n, cstate.money - moneyChange);
        }
        // Increase maxHappiness (10% probability)
        else if (eventType <= 80n) {
            cstate.maxHappiness += 1n;
        }
        // Flag removal events (20% probability)
        else {
            const flagToRemove = lshift(1n, this.getRandomValue(cstate,0n, 7n)); 
            console.log("flagToRemove",flagToRemove)
            if (flagToRemove === SneetexMP.HAS_HOUSE_FLAG) {
                if (cstate.Expirations[Number(SneetexMP.PROPERTY_INSURANCE)] == 0n && this.hasFlag(cstate.flags, SneetexMP.HAS_HOUSE_FLAG)) {
                    cstate.flags = this.clearFlag(cstate.flags, SneetexMP.HAS_HOUSE_FLAG);
                }
            } else {
                cstate.flags = this.clearFlag(cstate.flags, flagToRemove);
            }
        }
        return cstate;
    }
    @method()
    handleMagicCardEffects(cstate: GameState): void {
        const randomEffect = this.getRandomValue(cstate,0n, 8n);
        
        if (randomEffect === 0n) {
            cstate.flags_magic = this.setFlag(cstate.flags_magic, SneetexMP.EFFECT_PRODUCTIVITY_BOOST);
        } else if (randomEffect === 1n) {
            cstate.flags_magic = this.setFlag(cstate.flags_magic, SneetexMP.EFFECT_LEARNING_VIBE);
        } else if (randomEffect === 2n) {
            cstate.flags_magic = this.setFlag(cstate.flags_magic, SneetexMP.EFFECT_MARKET_BOOM);
        } else if (randomEffect === 3n) {
            cstate.flags_magic = this.setFlag(cstate.flags_magic, SneetexMP.EFFECT_FOOD_DISCOUNT);
        } else if (randomEffect === 4n) {
            cstate.flags_magic = this.setFlag(cstate.flags_magic, SneetexMP.EFFECT_ECONOMIC_CRISIS);
        } else if (randomEffect === 5n) {
            cstate.flags_magic = this.setFlag(cstate.flags_magic, SneetexMP.EFFECT_SAVE_HOURS);
        } else if (randomEffect === 6n) {
            cstate.flags_magic = this.setFlag(cstate.flags_magic, SneetexMP.EFFECT_SOCIAL_NETWORK);
        } else if (randomEffect === 7n) {
            cstate.maxHappiness = min(SneetexMP.MAX_HAPPINESS_LIMIT, cstate.maxHappiness + 1n);
        }

        cstate.flags = this.clearFlag(cstate.flags, SneetexMP.USE_MAGIC_CARD);
    }
 
  
    @method()
    getRequiredClothesForLocation(location: ByteString): bigint {
        let result = 0n;
        if (location === SneetexMP.BANK_LOCATION) {
            result = 1n;
        } else if (location === SneetexMP.FACTORY_LOCATION) {
            result = 2n;
        } else if (location === SneetexMP.HEAD_HUNTERS_LOCATION) {
            result = 3n;
        } else if (location === SneetexMP.INSURANCE_BROKERS_LOCATION) {
            result = 4n;
        } else if (location === SneetexMP.HITECH_LOCATION) {
            result = 5n;
        } else if (location === SneetexMP.CLOTHES_SHOP_LOCATION) {
            result = 6n;
        } else if (location === SneetexMP.FOOD_LOCATION) {
            result = 7n;
        } else if (location === SneetexMP.CHINATOWN_LOCATION) {
            result = 8n;
        } else if (location === SneetexMP.RENT_LOCATION) {
            result = 9n;
        }
        return result;
    }

    
    @method()
    processAction(cstate: GameState, actionType: bigint, item: Item, amount: bigint): GameState {
        assert(cstate.hoursLeft > 0n, "No hours left in the day");
        // Check food expiry
        console.log("@last_block",this.last_block,"food_expiry_block",cstate.food_expiry_block)
        assert(this.last_block <= cstate.food_expiry_block, 'Game over - food expired')
        assert(!this.hasFlag(cstate.flags_magic, SneetexMP.GAME_OVER_FLAG), "Game over");
        const action = this.getActionById(actionType);
        console.log("action",action)    
        if (action === ActionType.MOVE) {
           
            const newLocation = this.itemIdToLocation(BigInt(item.id));
           assert( (BigInt(item.id)) < Utils.fromLEUnsigned(SneetexMP.MAX_LOCATIONS), "Invalid location");
            assert(!this.isSameLocation(newLocation, cstate.currentLocation), "Already at this location");
            const moveCost = this.calculateMoveCost(cstate, cstate.currentLocation, newLocation);
            assert(cstate.hoursLeft >= moveCost, "Not enough hours left to move");
            
            cstate.hoursLeft -= moveCost; 
            cstate.currentLocation = newLocation;
            console.log("currentLocation",cstate.currentLocation)

        } else if (action === ActionType.WORK) {
            // assert(this.hasFlag(cstate.flags, this.has_dietwise_flag), "No job to work at");
            assert(this.isSameLocation(cstate.currentLocation, cstate.workLocation), "Not at work location");
            assert(cstate.happiness > 0n, "Cannot work when happiness is zero");
            assert(cstate.hoursLeft >= amount, "Not enough hours left to work");
            assert(amount > 0n,"Choose amount of hours to work");
        
            // @FOCUS@
            cstate.hoursLeft -= amount;
            
            const careerProgressionThreshold = 99n;
            const totalJobCount = cstate.jobCount + amount;
            const careerProgression = totalJobCount / careerProgressionThreshold;
            cstate.career = min(31n, cstate.career + careerProgression);
            cstate.jobCount = totalJobCount % careerProgressionThreshold;
         
            let workHappinessChange = this.getHappiness(cstate, item) * amount;
            workHappinessChange = max(1n, workHappinessChange);
            const newHappiness = cstate.happiness > workHappinessChange ? cstate.happiness - workHappinessChange : 0n;
        
            // Calculate salary based on happiness
            const fullSalaryHours = cstate.happiness / workHappinessChange;
            const halfSalaryHours = amount > fullSalaryHours ? amount - fullSalaryHours : 0n;
            const earnedSalary = (cstate.dailySalary * fullSalaryHours) + ((cstate.dailySalary / 2n) * halfSalaryHours);
        
            cstate.money += earnedSalary;
            cstate.happiness = newHappiness;
        
        }else if (action === ActionType.STUDY) {
            assert(cstate.happiness > 0n, "Cannot study when happiness is zero");
            assert(this.isSameLocation(cstate.currentLocation, SneetexMP.UNIVERSITY_LOCATION), "Must be at University to study");
            assert(cstate.hoursLeft >= amount, "Not enough hours left to study");
            assert(amount > 0n,"Choose amount of hours to study");
            // @FOCUS@
            const studyItem = this.getItemById(ItemId.STUDY);
            assert(studyItem.id == ItemId.STUDY, "Study item not found");
        
            // Check for available courses only if starting a new course
            if (cstate.currentLesson == 0n) {
                assert(cstate.educationalCourseCnt > 0n, "No educational courses available");
                cstate.educationalCourseCnt--; // Consume one course when starting
            }
        
            const totalLessons = cstate.currentLesson + amount;
            const completedCourses = totalLessons / cstate.maxLessons;
            const remainingLessons = totalLessons % cstate.maxLessons;
        
            // Update education
            const newEducation = min(SneetexMP.MAX_EDUCATION_LEVEL, cstate.education + completedCourses);
            
            // Calculate additional courses needed
            const additionalCoursesNeeded = newEducation - cstate.education;
            assert(cstate.educationalCourseCnt >= additionalCoursesNeeded, "Not enough educational courses available");
            
            // Update education and course count
            cstate.education = newEducation;
            cstate.educationalCourseCnt -= additionalCoursesNeeded;
        
            // Update current lesson
            cstate.currentLesson = remainingLessons;
        
            // Update max lessons based on new education level
            cstate.maxLessons = 99n;
        
            // Update happiness
            const happinessFromCompletedCourses = completedCourses * cstate.maxHappiness;
            const happinessFromStudy = this.getHappiness(cstate, studyItem) * amount;
            cstate.happiness = min(cstate.maxHappiness, cstate.happiness + happinessFromCompletedCourses + happinessFromStudy);
        
            // Update hours left
            cstate.hoursLeft -= amount;
        
         } else if (action === ActionType.CHANGE_CLOTHES) {
            if (this.hasFlag(cstate.flags, SneetexMP.HAS_HOUSE_FLAG)) {
                assert(this.isSameLocation(cstate.currentLocation, SneetexMP.HITECH_HOME_LOCATION), "Must be at Hi-Tech Home");
            } else {
                assert(this.isSameLocation(cstate.currentLocation, SneetexMP.HOSTEL_LOCATION), "Must be at Hostel");
            }
            assert(item.id >= ItemId.BANK_WORKER_CLOTHES && item.id <= ItemId.RENT_WORKER_CLOTHES, "Invalid clothes item");
            
            // New check to prevent changing into already worn clothes
            const newClothes = BigInt(item.id- ItemId.BANK_WORKER_CLOTHES) + 1n;
            assert(cstate.currentClothes !== newClothes, "You are already wearing these clothes");
        
            const CLOTHES_FLAG_START = 8n; // Assuming the clothes flags start at bit 8
            const clothFlagBit = BigInt(item.id) - BigInt(ItemId.BANK_WORKER_CLOTHES) + CLOTHES_FLAG_START;
            const clothFlag = lshift(1n, clothFlagBit);
            assert(this.hasFlag(cstate.flags, clothFlag), "You don't own these clothes");
        
            cstate.currentClothes = newClothes;
            cstate.hoursLeft--;
        }
        else if (action === ActionType.FIND_JOB) {
           assert(cstate.workLocation === toByteString('ff', false), "Already have a job");
           assert(this.isSameLocation(cstate.currentLocation, SneetexMP.HEAD_HUNTERS_LOCATION), "Must be at Head Hunters to find a job");
           assert(cstate.hoursLeft >= 1n, "Not enough hours left to find a job");
            
            const happinessContribution = cstate.happiness < 30n ? 30n : cstate.happiness;

            // Calculate base salary
            const baseSalary = cstate.education + cstate.career + happinessContribution + cstate.educationalCourseCnt;
            const workLocation =this.getRandomWorkLocation(cstate);
            cstate.hoursLeft -= 1n;
            cstate.workLocation = workLocation;
            cstate.dailySalary = baseSalary;
        
            // Simplified happiness change
            cstate.happiness = min(cstate.maxHappiness, cstate.happiness + 5n);
        
        } else if (action=== ActionType.QUIT_JOB) { 
            assert(cstate.workLocation !== toByteString('ff', false), "No job to quit");
    
            assert(this.isSameLocation(cstate.currentLocation, SneetexMP.HEAD_HUNTERS_LOCATION), "Must be at Head Hunters to quit job");
 
            cstate.workLocation = toByteString('ff', false);
            cstate.hoursLeft--;
        } else if (action === ActionType.PAY_RENT) {
            if (item.id === ItemId.RENT || item.id === ItemId.TRAVEL_CARD || item.id === ItemId.PROPERTY_INSURANCE || item.id === ItemId.NutriCore) {
                let   expirationIndex = 0n;
                let   locationCheck = 0n;
                let  maxDays =15n;

                if (item.id === ItemId.RENT) {
                    expirationIndex = SneetexMP.RENT_DAYS_LEFT;
                } else if (item.id === ItemId.TRAVEL_CARD) {
                    expirationIndex = SneetexMP.travel_card; 
                } else if (item.id === ItemId.PROPERTY_INSURANCE) {
                    expirationIndex = SneetexMP.PROPERTY_INSURANCE;
                } else if (item.id=== ItemId.NutriCore) {
                    expirationIndex = SneetexMP.NutriCore;
                }
                
             
                const currentDays = cstate.Expirations[Number(expirationIndex)];
                const maxAdditionalDays = min(maxDays - currentDays, amount);
                
                const costPerDay = this.getPrice(cstate, item);
                const totalCost = costPerDay * maxAdditionalDays;
                
                assert(cstate.money >= totalCost, "Insufficient funds for this action");
                
                cstate.money -= totalCost;
                cstate.hoursLeft--;
                cstate.Expirations[Number(expirationIndex)] += maxAdditionalDays;
        
             }
        } else if (action === ActionType.INVEST) {
            assert(this.isSameLocation(cstate.currentLocation, SneetexMP.BANK_LOCATION), "Must be at Bank to invest");
            assert(amount >= 1n && amount <= 10n, "Investment amount must be between 1 and 10");
            
            const percentage = amount * 10n; // Convert to percentage (10% to 100%)
            let investAmount = (cstate.money * percentage) / 100n;
            
            // Ensure a minimum investment of 1, if there's any money available
            if (investAmount == 0n && cstate.money > 0n) {
                investAmount = 1n;
            }
            
            assert(investAmount > 0n, "Investment amount must be positive");
            assert(cstate.money >= investAmount, "Insufficient funds to invest");
           
            cstate.money -= investAmount;
            cstate.investedMoney += investAmount;
            cstate.hoursLeft--;
        } else if (action === ActionType.WITHDRAW) {
            assert(this.isSameLocation(cstate.currentLocation, SneetexMP.BANK_LOCATION), "Must be at Bank to withdraw");
            assert(amount >= 1n && amount <= 10n, "Withdrawal amount must be between 1 and 10");
            
            const percentage = amount * 10n; // Convert to percentage (10% to 100%)
            let withdrawAmount = (cstate.investedMoney * percentage) / 100n;
            
            // Ensure a minimum withdrawal of 1, if there's any invested money available
            if (withdrawAmount == 0n && cstate.investedMoney > 0n) {
                withdrawAmount = 1n;
            }
            
            assert(withdrawAmount > 0n, "Withdrawal amount must be positive");
            assert(cstate.investedMoney >= withdrawAmount, "Insufficient invested funds to withdraw");
            cstate.investedMoney -= withdrawAmount;
            cstate.money += withdrawAmount;
            cstate.hoursLeft--;
            
        } else if (action === ActionType.REST) {
            // Check location based on house ownership
            if (this.hasFlag(cstate.flags, SneetexMP.HAS_HOUSE_FLAG)) {
                assert(this.isSameLocation(cstate.currentLocation, SneetexMP.HITECH_HOME_LOCATION), "Must be at Hi-Tech Home to rest when you own a house");
            } else {
                assert(this.isSameLocation(cstate.currentLocation, SneetexMP.HOSTEL_LOCATION), "Must be at Hostel to rest when you don't own a house");
            }
    
            // Verify resting is possible in the current location
            assert(this.isLocationInPossibleLocations(cstate.currentLocation, item.possibleLocations), "Cannot rest at current location");
    
            // Ensure player has enough hours left to rest
            assert(cstate.hoursLeft >= amount, "Not enough hours left to rest for the specified amount");
    
            // Calculate happiness increase (15% of maxHappiness per unit of amount)
            const happinessIncrease = (cstate.maxHappiness * 15n * amount) / 100n;
            cstate.happiness = min(cstate.maxHappiness, cstate.happiness + happinessIncrease);
    
            // Reduce hours left
            cstate.hoursLeft -= amount;
             
        } else if (action === ActionType.BUY_ITEM) {    
            assert(this.isLocationInPossibleLocations(cstate.currentLocation, item.possibleLocations), "Cannot buy this item at current location");
            const itemPrice = this.getPrice(cstate, item);
            assert(cstate.money >= itemPrice, "Insufficient funds to buy item");
            
            cstate = this.updateStateByItem(cstate, item.valuesToChange);
 
            cstate.money -= itemPrice;
 
            cstate.hoursLeft--;
        } else {
            assert(false, "Invalid action type");
        }

        if (cstate.hoursLeft == 0n){
            cstate.pause_block = this.last_block + 3n; 
        }
        return cstate;
    }

    @method()
    calculateMaxFoodSupply(flags: bigint): bigint {
        let maxSupply = 10n;
        
        if (this.hasFlag(flags, SneetexMP.HAS_BACKPACK_FLAG)) {
            maxSupply += 10n;
        }
        
        if (this.hasFlag(flags, SneetexMP.HAS_REFRIGERATOR_FLAG)) {
            maxSupply += 10n;
        }
        
        return maxSupply;
    }


    @method()
    updateStateByItem(cstate: GameState, valuesToChange: ByteString): GameState {
        let pos = 0n;
        let length = len(valuesToChange);
        const MAX_ITERATIONS = 3n;
    
        for (let i = 0n; i < MAX_ITERATIONS; i++) {
            if (pos >= length) {
            }else{
            let index = byteString2Int(slice(valuesToChange, pos, pos + 1n));
            pos  = pos + 1n;
    
            let valueSize = 2n;
            if (index >= BigInt(ValueChanges.flag_has_dietwise_flag)) {
                valueSize = 1n;
            }
            let value = byteString2Int(slice(valuesToChange, pos, pos + valueSize));
            pos = pos + valueSize;
            if (index >= BigInt(ValueChanges.flag_has_dietwise_flag)) {
                // Handle flags
                if (value === 1n) {
                    cstate.flags = this.setFlag(cstate.flags, lshift(1n, index - BigInt(ValueChanges.flag_has_dietwise_flag)));
                }
                if (value === 0n) {
                    cstate.flags = this.clearFlag(cstate.flags, lshift(1n, index - BigInt(ValueChanges.flag_has_dietwise_flag)));
                }
            } else {
                // Handle numeric values
                if (index === BigInt(ValueChanges.money)) {
                    cstate.money += value;
                }
                if (index === BigInt(ValueChanges.happiness)) {
                    cstate.happiness = min(cstate.maxHappiness, cstate.happiness + value);
                }
 
                if (index === BigInt(ValueChanges.foodSupply)) {
                    const maxFoodSupply = this.calculateMaxFoodSupply(cstate.flags);
                    cstate.foodSupply = min(maxFoodSupply, cstate.foodSupply + value);
 
                }
                if (index === BigInt(ValueChanges.educationalCourseCnt)) {
                    cstate.educationalCourseCnt += value;
                }
                if (index === BigInt(ValueChanges.exp1)) {
                    cstate.Expirations[0] += value;
                }
                if (index === BigInt(ValueChanges.exp2)) {
                    cstate.Expirations[1] += value;
                }
                if (index === BigInt(ValueChanges.exp3)) {
                    cstate.Expirations[2] += value;
                }
                if (index === BigInt(ValueChanges.exp4)) {
                    cstate.Expirations[3] += value;
                }
            }
        }
            }
    
 
        return cstate;
    }
     
    @method()
    isLocationInPossibleLocations(location: ByteString, possibleLocations: ByteString): boolean {
 
        const LocationLength = 1n; // Each location is now represented by 1 byte
        const MAX_LOCATIONS = 3n; // Maximum number of possible locations
        const totalLength = len(possibleLocations);
        let found = false;
    
        for (let i = 0n; i < MAX_LOCATIONS; i++) {
            if (i * LocationLength < totalLength) {
                const currentLocationChars = slice(possibleLocations, i * LocationLength, (i + 1n) * LocationLength);
                const currentLocation = byteString2Int(currentLocationChars);
                if (currentLocationChars === location) {
                    found = true; }
            } 
        }
     
        return found;
    }
    @method()
    getPrice(cstate: GameState, item: Item): bigint {  
        let price = max(item.priceDaySalary * cstate.dailySalary / 10n, 20n);

        if (this.hasFlag(cstate.flags_magic, SneetexMP.EFFECT_LEARNING_VIBE) && this.isLocationInPossibleLocations(SneetexMP.UNIVERSITY_LOCATION, item.possibleLocations)) {
            price = price * 75n / 100n; // 25% discount for University items
        }

        if (this.hasFlag(cstate.flags_magic, SneetexMP.EFFECT_MARKET_BOOM)) {
            price = price * 120n / 100n; // 20% price increase
        }

        if (this.hasFlag(cstate.flags_magic, SneetexMP.EFFECT_FOOD_DISCOUNT) && this.isLocationInPossibleLocations(SneetexMP.FOOD_LOCATION, item.possibleLocations)) {
            price = price * 70n / 100n; // 30% discount for food items
        }

        if (this.hasFlag(cstate.flags_magic, SneetexMP.EFFECT_ECONOMIC_CRISIS)) {
            price = price * 125n / 100n; // 25% price increase
        }

        return price;
    }
    @method()
    itemIdToLocation(itemId: bigint): ByteString {
        const locid =  itemId ;
        assert(locid >= 0n && locid <= 11n, 'Invalid location ID');
        
        // Convert the itemId to a two-digit ByteString
        let result: ByteString = int2ByteString(locid, 1n);
        
        return result;
    }

    @method()
    getItemById(itemId: ItemId): Item {
        const index = BigInt(itemId);
        assert(index >= 0 && index <= 34, `Invalid item id: ${itemId}`);
        return this.items[Number(index)];
    }
    @method()
    getItemByInt(itemId: bigint): ItemId { 
        assert(itemId >= 0 && itemId <= 34, `Invalid item id: ${itemId}`);
        return this.items[Number(itemId)].id;
    }
    

    @method()
    getActionById(actionId: bigint): ActionType {
        let result: ActionType = ActionType.BUY_ITEM; // Default value

        if (actionId == 0n) {
            result = ActionType.BUY_ITEM;
        } else if (actionId == 1n) {
            result = ActionType.CHANGE_CLOTHES;
        } else if (actionId == 2n) {
            result = ActionType.MOVE;
        } else if (actionId == 3n) {
            result = ActionType.WORK;
        } else if (actionId == 4n) {
            result = ActionType.REST;
        } else if (actionId == 5n) {
            result = ActionType.STUDY;
        } else if (actionId == 6n) {
            result = ActionType.INVEST;
        } else if (actionId == 7n) {
            result = ActionType.WITHDRAW;
        } else if (actionId == 8n) {
            result = ActionType.PAY_RENT;
        } else if (actionId == 9n) {
            result = ActionType.FIND_JOB;
        } else if (actionId == 10n) {
            result = ActionType.QUIT_JOB;
        }

        return result;
    }
    @method()
    isSameLocation(loc1: ByteString, loc2: ByteString): boolean {
        return loc1 === loc2;
    }
    @method()
    getHappiness(cstate: GameState, item: Item): bigint {
        let happinessChange = 10n; // Base happiness change (positive)
    
        if (item.actionType === ActionType.WORK) {
            if (this.hasFlag(cstate.flags_magic, SneetexMP.EFFECT_PRODUCTIVITY_BOOST)) {
                happinessChange -= 3n;
            }
            if (cstate.currentClothes === this.getRequiredClothesForLocation(cstate.workLocation)) {
                happinessChange -= 3n;
            }
        } else if (item.actionType === ActionType.STUDY) {
            if (this.hasFlag(cstate.flags_magic, SneetexMP.EFFECT_LEARNING_VIBE)) {
                happinessChange -= 3n;
            }
            if (cstate.currentClothes === this.getRequiredClothesForLocation(SneetexMP.UNIVERSITY_LOCATION)) {
                happinessChange -= 3n;
            }
        }
    
        // If both conditions are true for either WORK or STUDY, apply an extra -1n
        if (happinessChange === 4n) {
            happinessChange -= 1n;
        } 
        return happinessChange;
    }
 
@method()
initializeItems(): FixedArray<Item, typeof item_cnt> {
    const items: FixedArray<Item, typeof item_cnt> = [
        {
            id: ItemId.REFRIGERATOR,
            name: toByteString('Refrigerator', true),
            actionType: ActionType.BUY_ITEM,
            priceDaySalary: 50n, 
            possibleLocations: int2ByteString(3n, 1n),
            valuesToChange: int2ByteString(BigInt(ValueChanges.happiness), 1n) + int2ByteString(10n, 2n) +
                            int2ByteString(BigInt(ValueChanges.flag_HAS_REFRIGERATOR_FLAG), 1n) + int2ByteString(1n, 1n)
        },
        {
            id: ItemId.CAR,
            name: toByteString('Car', true),
            actionType: ActionType.BUY_ITEM,
            priceDaySalary: 300n, 
            possibleLocations: int2ByteString(5n, 1n),
            valuesToChange: int2ByteString(BigInt(ValueChanges.happiness), 1n) + int2ByteString(26n, 2n) +
                            int2ByteString(BigInt(ValueChanges.flag_HAS_CAR_FLAG), 1n) + int2ByteString(1n, 1n)
        },
        {
            id: ItemId.HOUSE,
            name: toByteString('House', true),
            actionType: ActionType.BUY_ITEM,
            priceDaySalary: 300n, 
            possibleLocations: int2ByteString(3n, 1n),
            valuesToChange: int2ByteString(BigInt(ValueChanges.happiness), 1n) + int2ByteString(65n, 2n) +
                            int2ByteString(BigInt(ValueChanges.flag_HAS_HOUSE_FLAG), 1n) + int2ByteString(1n, 1n)
        },
        {
            id: ItemId.BALANCED_MEAL,
            name: toByteString('Food package', true),
            actionType: ActionType.BUY_ITEM,
            priceDaySalary: 150n, 
            possibleLocations: int2ByteString(9n, 1n),
            valuesToChange: int2ByteString(BigInt(ValueChanges.foodSupply), 1n) + int2ByteString(11n, 2n)
        },
        {
            id: ItemId.FAST_FOOD,
            name: toByteString('Fast Food', true),
            actionType: ActionType.BUY_ITEM,
            priceDaySalary: 21n, 
            possibleLocations: int2ByteString(9n, 1n),
            valuesToChange: int2ByteString(BigInt(ValueChanges.happiness), 1n) + int2ByteString(20n, 2n) +
                            int2ByteString(BigInt(ValueChanges.foodSupply), 1n) + int2ByteString(1n, 2n)
        },
        {
            id: ItemId.BOOK,
            name: toByteString('Book', true),
            actionType: ActionType.BUY_ITEM,
            priceDaySalary: 2n, 
            possibleLocations: int2ByteString(10n, 1n),
            valuesToChange: int2ByteString(BigInt(ValueChanges.happiness), 1n) + int2ByteString(15n, 2n)
        },
        {
            id: ItemId.SNEAKERS,
            name: toByteString('Sneakers', true),
            actionType: ActionType.BUY_ITEM,
            priceDaySalary: 35n, 
            possibleLocations: int2ByteString(1n, 1n),
            valuesToChange:  int2ByteString(BigInt(ValueChanges.happiness), 1n) + int2ByteString(5n, 2n)+
            int2ByteString(BigInt(ValueChanges.flag_HAS_SNEAKERS_FLAG), 1n) + int2ByteString(1n, 1n)
        },
        {
            id: ItemId.BACKPACK,
            name: toByteString('Backpack', true),
            actionType: ActionType.BUY_ITEM,
            priceDaySalary: 17n, 
            possibleLocations: int2ByteString(9n, 1n),
            valuesToChange: int2ByteString(BigInt(ValueChanges.flag_HAS_BACKPACK_FLAG), 1n) + int2ByteString(1n,1n)
        },
        {
            id: ItemId.USB_MINER,
            name: toByteString('USB MINER', true),
            actionType: ActionType.BUY_ITEM,
            priceDaySalary: 60n, 
            possibleLocations: int2ByteString(10n, 1n),
            valuesToChange: int2ByteString(BigInt(ValueChanges.happiness), 1n) + int2ByteString(75n, 2n)+
            int2ByteString(BigInt(ValueChanges.flag_has_dietwise_flag), 1n) + int2ByteString(1n, 1n)
        },
        {
            id: ItemId.MUSICAL_INSTRUMENT,
            name: toByteString('Musical Instrument', true),
            actionType: ActionType.BUY_ITEM,
            priceDaySalary: 15n,
            possibleLocations: int2ByteString(10n, 1n),
            valuesToChange: int2ByteString(BigInt(ValueChanges.happiness), 1n) + int2ByteString(20n, 2n) 
        },
        {
            id: ItemId.BICYCLE,
            name: toByteString('Bicycle', true),
            actionType: ActionType.BUY_ITEM,
            priceDaySalary: 30n,
            possibleLocations: int2ByteString(10n, 1n),
            valuesToChange: int2ByteString(BigInt(ValueChanges.happiness), 1n) + int2ByteString(5n, 2n) +
                            int2ByteString(BigInt(ValueChanges.flag_HAS_BICYCLE_FLAG), 1n) + int2ByteString(1n, 1n)
        },
        {
            id: ItemId.EDUCATIONAL_COURSE,
            name: toByteString('Educational Course', true),
            actionType: ActionType.BUY_ITEM,
            priceDaySalary: 155n, 
            possibleLocations: int2ByteString(8n, 1n),
            valuesToChange: int2ByteString(BigInt(ValueChanges.happiness), 1n) + int2ByteString(30n, 2n) +
                            int2ByteString(BigInt(ValueChanges.educationalCourseCnt), 1n) + int2ByteString(1n, 2n)
        },
        {
            id: ItemId.MAGIC_CARD,
            name: toByteString('Magic Card', true),
            actionType: ActionType.BUY_ITEM,
            priceDaySalary: 20n, 
            possibleLocations: int2ByteString(2n, 1n),
            valuesToChange: int2ByteString(BigInt(ValueChanges.happiness), 1n) + int2ByteString(5n, 2n) +
                            int2ByteString(BigInt(ValueChanges.flag_USE_MAGIC_CARD), 1n) + int2ByteString(1n, 1n)
        },
        {
            id: ItemId.RENT,
            name: toByteString('Rent', true),
            actionType: ActionType.PAY_RENT,
            priceDaySalary: 8n, 
            possibleLocations: int2ByteString(11n, 1n),
            valuesToChange: int2ByteString(BigInt(ValueChanges.happiness), 1n) + int2ByteString(5n, 2n) +
                            int2ByteString(BigInt(ValueChanges.exp1), 1n) + int2ByteString(5n, 2n)
        },
        {
            id: ItemId.TRAVEL_CARD,
            name: toByteString('Travel Card', true),
            actionType: ActionType.PAY_RENT,
            priceDaySalary: 5n, 
            possibleLocations: int2ByteString(2n, 1n),
            valuesToChange: int2ByteString(BigInt(ValueChanges.happiness), 1n) + int2ByteString(5n, 2n) +
                            int2ByteString(BigInt(ValueChanges.exp2), 1n) + int2ByteString(5n, 2n)
        },
        {
            id: ItemId.NutriCore,
            name: toByteString('Miner Activation', true),
            actionType: ActionType.PAY_RENT,
            priceDaySalary: 15n, 
            possibleLocations: int2ByteString(5n, 1n),
            valuesToChange: int2ByteString(BigInt(ValueChanges.happiness), 1n) + int2ByteString(5n, 2n) +
                            int2ByteString(BigInt(ValueChanges.exp4), 1n) + int2ByteString(5n, 2n)
        },
        {
            id: ItemId.PROPERTY_INSURANCE,
            name: toByteString('Property Insurance', true),
            actionType: ActionType.PAY_RENT,
            priceDaySalary: 3n, 
            possibleLocations: int2ByteString(2n, 1n),
            valuesToChange: int2ByteString(BigInt(ValueChanges.happiness), 1n) + int2ByteString(5n, 2n) +
                            int2ByteString(BigInt(ValueChanges.exp3), 1n) + int2ByteString(5n, 2n)
        },
        {
            id: ItemId.WORK,
            name: toByteString('Work', true),
            actionType: ActionType.WORK,
            priceDaySalary: 0n, 
            possibleLocations: int2ByteString(0n, 1n) ,
            valuesToChange: int2ByteString(BigInt(ValueChanges.happiness), 1n) + int2ByteString(15n, 2n) // -1 in 2-byte signed int
        },
        {
            id: ItemId.REST,
            name: toByteString('Rest', true),
            actionType: ActionType.REST,
            priceDaySalary: 0n, 
            possibleLocations: int2ByteString(4n, 1n) + int2ByteString(7n, 1n),
            valuesToChange: int2ByteString(BigInt(ValueChanges.happiness), 1n) + int2ByteString(20n, 2n)
        },
        {
            id: ItemId.STUDY,
            name: toByteString('Study', true),
            actionType: ActionType.STUDY,
            priceDaySalary: 0n, 
            possibleLocations: int2ByteString(8n, 1n),
            valuesToChange: int2ByteString(BigInt(ValueChanges.happiness), 1n) + int2ByteString(15n, 2n)  
        },
        {
            id: ItemId.INVEST,
            name: toByteString('Invest', true),
            actionType: ActionType.INVEST,
            priceDaySalary: 0n, 
            possibleLocations: int2ByteString(0n, 1n),
            valuesToChange: toByteString('', true) // No direct state changes
        },
        {
            id: ItemId.WITHDRAW,
            name: toByteString('Withdraw', true),
            actionType: ActionType.WITHDRAW,
            priceDaySalary: 0n, 
            possibleLocations: int2ByteString(0n, 1n),
            valuesToChange: int2ByteString(BigInt(ValueChanges.happiness), 1n) + int2ByteString(5n, 2n)
        },
        {
            id: ItemId.SODA_WATER,
            name: toByteString('Soda Water', true),
            actionType: ActionType.BUY_ITEM,
            priceDaySalary: 2n, 
            possibleLocations: int2ByteString(11n, 1n),
            valuesToChange: int2ByteString(BigInt(ValueChanges.happiness), 1n) + int2ByteString(5n, 2n)
        },
        {
            id: ItemId.FIND_JOB,
            name: toByteString('Find Job', true),
            actionType: ActionType.FIND_JOB,
            priceDaySalary: 0n, 
            possibleLocations: int2ByteString(6n, 1n),
            valuesToChange: int2ByteString(BigInt(ValueChanges.happiness), 1n) + int2ByteString(10n, 2n)
        },
        {
            id: ItemId.QUIT_JOB,
            name: toByteString('Quit Job', true),
            actionType: ActionType.QUIT_JOB,
            priceDaySalary: 0n, 
            possibleLocations: int2ByteString(6n, 1n),
            valuesToChange: int2ByteString(BigInt(ValueChanges.happiness), 1n) + int2ByteString(10n, 2n)
        },
        {
            id: ItemId.BANK_WORKER_CLOTHES,
            name: toByteString('Bank Worker Clothes', true),
            actionType: ActionType.BUY_ITEM,
            priceDaySalary: 160n, 
            possibleLocations: int2ByteString(1n, 1n),
            valuesToChange: int2ByteString(BigInt(ValueChanges.happiness), 1n) + int2ByteString(5n, 2n) +
                            int2ByteString(BigInt(ValueChanges.flag_HAS_BANK_WORKER_CLOTHES_FLAG), 1n) + int2ByteString(1n, 1n)
        },
        {
            id: ItemId.FACTORY_WORKER_CLOTHES,
            name: toByteString('Factory Worker Clothes', true),
            actionType: ActionType.BUY_ITEM,
            priceDaySalary: 90n, 
            possibleLocations: int2ByteString(1n, 1n),
            valuesToChange: int2ByteString(BigInt(ValueChanges.happiness), 1n) + int2ByteString(5n, 2n) +
                            int2ByteString(BigInt(ValueChanges.flag_HAS_FACTORY_WORKER_CLOTHES_FLAG), 1n) + int2ByteString(1n, 1n)
        },
        {
            id: ItemId.HEADHUNTER_WORKER_CLOTHES,
            name: toByteString('Headhunter Worker Clothes', true),
            actionType: ActionType.BUY_ITEM,
            priceDaySalary: 80n, 
            possibleLocations: int2ByteString(1n, 1n),
            valuesToChange: int2ByteString(BigInt(ValueChanges.happiness), 1n) + int2ByteString(5n, 2n) +
                            int2ByteString(BigInt(ValueChanges.flag_HAS_HEADHUNTER_WORKER_CLOTHES_FLAG), 1n) + int2ByteString(1n, 1n)
        },
        {
            id: ItemId.INSURANCE_BROKER_CLOTHES,
            name: toByteString('Insurance Broker Clothes', true),
            actionType: ActionType.BUY_ITEM,
            priceDaySalary: 7n, 
            possibleLocations: int2ByteString(1n, 1n),
            valuesToChange: int2ByteString(BigInt(ValueChanges.happiness), 1n) + int2ByteString(5n, 2n) +
                            int2ByteString(BigInt(ValueChanges.flag_HAS_INSURANCE_BROKER_CLOTHES_FLAG), 1n) + int2ByteString(1n, 1n)
        },
        {
            id: ItemId.HITECH_WORKER_CLOTHES,
            name: toByteString('Hi-Tech Worker Clothes', true),
            actionType: ActionType.BUY_ITEM,
            priceDaySalary: 64n, 
            possibleLocations: int2ByteString(1n, 1n),
            valuesToChange: int2ByteString(BigInt(ValueChanges.happiness), 1n) + int2ByteString(5n, 2n) +
                            int2ByteString(BigInt(ValueChanges.flag_HAS_HITECH_WORKER_CLOTHES_FLAG), 1n) + int2ByteString(1n, 1n)
        },
        {
            id: ItemId.CLOTHES_SHOP_WORKER_CLOTHES,
            name: toByteString('Clothes Shop Worker Clothes', true),
            actionType: ActionType.BUY_ITEM,
            priceDaySalary: 60n, 
            possibleLocations: int2ByteString(1n, 1n),
            valuesToChange: int2ByteString(BigInt(ValueChanges.happiness), 1n) + int2ByteString(5n, 2n) +
                            int2ByteString(BigInt(ValueChanges.flag_HAS_CLOTHES_SHOP_WORKER_CLOTHES_FLAG), 1n) + int2ByteString(1n, 1n)
        },
        {
            id: ItemId.FOOD_WORKER_CLOTHES,
            name: toByteString('Food Worker Clothes', true),
            actionType: ActionType.BUY_ITEM,
            priceDaySalary: 50n, 
            possibleLocations: int2ByteString(1n, 1n),
            valuesToChange: int2ByteString(BigInt(ValueChanges.happiness), 1n) + int2ByteString(5n, 2n) +
                            int2ByteString(BigInt(ValueChanges.flag_HAS_FOOD_WORKER_CLOTHES_FLAG), 1n) + int2ByteString(1n, 1n)
        },
        {
            id: ItemId.CHINATOWN_WORKER_CLOTHES,
            name: toByteString('Chinatown Worker Clothes', true),
            actionType: ActionType.BUY_ITEM,
            priceDaySalary: 20n, 
            possibleLocations: int2ByteString(1n, 1n),
            valuesToChange: int2ByteString(BigInt(ValueChanges.happiness), 1n) + int2ByteString(5n, 2n) +
                            int2ByteString(BigInt(ValueChanges.flag_HAS_CHINATOWN_WORKER_CLOTHES_FLAG), 1n) + int2ByteString(1n, 1n)
        },
        {
            id: ItemId.RENT_WORKER_CLOTHES,
            name: toByteString('Rent Office Worker Clothes', true),
            actionType: ActionType.BUY_ITEM,
            priceDaySalary: 82n, 
            possibleLocations: int2ByteString(1n, 1n),
            valuesToChange: int2ByteString(BigInt(ValueChanges.happiness), 1n) + int2ByteString(5n, 2n) +
                            int2ByteString(BigInt(ValueChanges.flag_HAS_RENT_WORKER_CLOTHES_FLAG), 1n) + int2ByteString(1n, 1n)
        },
        {
            id: ItemId.CHANGE_CLOTHES,
            name: toByteString('Change Clothes', true),
            actionType: ActionType.CHANGE_CLOTHES,
            priceDaySalary: 0n, 
            possibleLocations: int2ByteString(4n, 1n) + int2ByteString(7n, 1n),
            valuesToChange: int2ByteString(BigInt(ValueChanges.happiness), 1n) + int2ByteString(20n, 2n)
        }
    ] as FixedArray<Item, typeof item_cnt>;

    return items;
}

// Add this static method to the SneetexMP class
@method()
static getDefaultLeafHash(): Sha256 {
    return Sha256(toByteString('0000000000000000000000000000000000000000000000000000000000000000', false));
}

    
@method() 
static unpackState1(packedState: ByteString): GameState {
    let pos = 0n
    const lastRandomSeed = byteString2Int(slice(packedState, pos, pos + 3n))
    pos += 3n
    const cstate: GameState = {
      lastRandomSeed, // new field (2 bytes)
      money: byteString2Int(slice(packedState, pos, pos + 3n)),
      happiness: byteString2Int(slice(packedState, pos + 3n, pos + 5n)),
      currentLesson: byteString2Int(slice(packedState, pos + 5n, pos + 6n)),
      education: byteString2Int(slice(packedState, pos + 6n, pos + 7n)),
      career: byteString2Int(slice(packedState, pos + 7n, pos + 8n)),
      hoursLeft: byteString2Int(slice(packedState, pos + 8n, pos + 9n)),
      maxHappiness: byteString2Int(slice(packedState, pos + 9n, pos + 11n)),
      maxLessons: byteString2Int(slice(packedState, pos + 11n, pos + 12n)),
      foodSupply: byteString2Int(slice(packedState, pos + 12n, pos + 13n)),
      currentClothes: byteString2Int(slice(packedState, pos + 13n, pos + 14n)),
      flags: byteString2Int(slice(packedState, pos + 14n, pos + 17n)),
      flags_magic: byteString2Int(slice(packedState, pos + 17n, pos + 19n)),
      educationalCourseCnt: byteString2Int(slice(packedState, pos + 19n, pos + 20n)),
      jobCount: byteString2Int(slice(packedState, pos + 20n, pos + 21n)),
      currentLocation: slice(packedState, pos + 21n, pos + 22n),
      workLocation: slice(packedState, pos + 22n, pos + 23n),
      investedMoney: byteString2Int(slice(packedState, pos + 23n, pos + 27n)),
      dailySalary: byteString2Int(slice(packedState, pos + 27n, pos + 30n)),
      Expirations: [0n, 0n, 0n, 0n],
      playerPubKeyHash: toByteString(''), // placeholder – will be provided from leaf
      contractPrice: 0n,
      pause_block: 0n,
      food_expiry_block: 0n
    }
    pos = 33n
    for (let i = 0; i < 4; i++) {
      cstate.Expirations[i] = byteString2Int(slice(packedState, pos, pos + 4n))
      pos += 4n
    }
    cstate.playerPubKeyHash = slice(packedState, pos, pos + 20n)
    pos += 20n
    cstate.contractPrice = byteString2Int(slice(packedState, pos, pos + 4n))
    pos += 4n
    cstate.pause_block = byteString2Int(slice(packedState, pos, pos + 4n))
    pos += 4n
    cstate.food_expiry_block = byteString2Int(slice(packedState, pos, pos + 4n))
    return cstate}
}
