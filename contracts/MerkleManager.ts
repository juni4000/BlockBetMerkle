// MerkleManager.ts (Helper file, or include directly in the test file)
import { Sha256, ByteString, hash256, FixedArray, len, and, rshift, toByteString, toHex } from 'scrypt-ts'; // Added toHex

// Interface for the state object used for saving/loading
export interface MerkleTreeState {
    depth: number;
    defaultLeafHex: string; // Store hex string of the default/empty leaf
    leavesHex: string[];    // Store hex strings of all current leaves
}


export class MerkleManager {
    readonly depth: number;
    readonly numLeaves: number;
    private leaves: Sha256[];
    private readonly defaultLeaf: Sha256; // Store the specific default leaf

    constructor(depth: number, defaultLeaf: Sha256) {
        this.depth = depth;
        this.numLeaves = 1 << depth; // 2^depth
        this.defaultLeaf = defaultLeaf;
        this.leaves = new Array(this.numLeaves).fill(this.defaultLeaf);
        if (len(defaultLeaf) !== 32n) {
            throw new Error(`Default leaf must be 32 bytes, got ${len(defaultLeaf)}`);
        }
    }

    // Calculates the Merkle root from the current leaves
    computeMerkleRoot(): Sha256 {
        let level: Sha256[] = this.leaves.slice(); // Work on a copy

        for (let d = 0; d < this.depth; d++) {
            const nextLevel: Sha256[] = [];
            for (let i = 0; i < level.length; i += 2) {
                const left = level[i];
                // If right sibling doesn't exist (odd number of nodes), duplicate the left node
                const right = (i + 1 < level.length) ? level[i + 1] : left;
                // Ensure concatenation order matches the contract's hash256(left + right)
                nextLevel.push(hash256(left + right));
            }
            level = nextLevel;
        }
        if (level.length !== 1) {
            throw new Error("Merkle root computation did not result in a single root hash.");
        }
        return level[0];
    }

    // Generates a Merkle proof (list of sibling hashes) for a given leaf index
    getMerkleProof(index: number): FixedArray<Sha256, number> {
        if (index < 0 || index >= this.numLeaves) {
            throw new Error(`Index ${index} is out of bounds for ${this.numLeaves} leaves.`);
        }

        const proof: Sha256[] = [];
        let level: Sha256[] = this.leaves.slice();
        let currentIndex = BigInt(index);

        for (let d = 0; d < this.depth; d++) {
            const isLeft = and(currentIndex, 1n) === 0n;
            const siblingIndex = Number(isLeft ? currentIndex + 1n : currentIndex - 1n);

            // Handle edge case where sibling index might be out of bounds in incomplete levels
            // (though with power-of-2 leaves, this shouldn't happen if logic is correct)
            if (siblingIndex < 0 || siblingIndex >= level.length) {
                 // If sibling doesn't exist, the node itself is used (as per computeMerkleRoot logic)
                 // This indicates an issue if the tree isn't perfectly balanced or logic error
                 console.warn(`Sibling index ${siblingIndex} out of bounds at level ${d} for index ${currentIndex}. Using node itself.`);
                 proof.push(level[Number(currentIndex)]);
            } else {
                 proof.push(level[siblingIndex]);
            }

            // Build the next level hashes for the next iteration
            const nextLevel: Sha256[] = [];
            for (let i = 0; i < level.length; i += 2) {
                const left = level[i];
                const right = (i + 1 < level.length) ? level[i + 1] : left;
                nextLevel.push(hash256(left + right));
            }
            level = nextLevel;
            currentIndex = rshift(currentIndex, 1n); // Move to parent index
        }

         if (proof.length !== this.depth) {
            throw new Error(`Generated proof length ${proof.length} does not match depth ${this.depth}`);
        }

        // Type assertion - *Careful*: Ensure proof length always matches depth
        return proof as FixedArray<Sha256, number>;
    }

    // Simulates the contract's updateMerkleRoot function off-chain
    computeNewRoot(newLeaf: Sha256, proof: FixedArray<Sha256, number>, index: bigint): Sha256 {
         if (proof.length !== this.depth) {
            throw new Error(`Proof length ${proof.length} does not match tree depth ${this.depth}`);
        }
        if (len(newLeaf) !== 32n) {
            throw new Error(`New leaf must be 32 bytes, got ${len(newLeaf)}`);
        }

        let currentHash: Sha256 = newLeaf;
        let currentIndex = index;

        for (let i = 0; i < this.depth; i++) {
            const sibling = proof[i];
             if (len(sibling) !== 32n) {
                throw new Error(`Proof element at level ${i} must be 32 bytes, got ${len(sibling)}`);
            }
            if (and(currentIndex, 1n) === 0n) { // Index is even (left node)
                currentHash = hash256(currentHash + sibling);
            } else { // Index is odd (right node)
                currentHash = hash256(sibling + currentHash);
            }
            currentIndex = rshift(currentIndex, 1n); // Move to parent index
        }
        return currentHash;
    }

    // Updates a leaf in the local tree structure
    updateLeaf(index: number, newLeaf: Sha256): void {
        if (index < 0 || index >= this.numLeaves) {
            throw new Error(`Index ${index} is out of bounds.`);
        }
         if (len(newLeaf) !== 32n) {
            throw new Error(`New leaf must be 32 bytes, got ${len(newLeaf)}`);
        }
        this.leaves[index] = newLeaf;
        // Note: This implementation doesn't recalculate the whole tree on update
        // for performance. `computeMerkleRoot` and `getMerkleProof` work from
        // the current leaves array when called.
    }

    // Gets the current leaf hash at a specific index
    getLeaf(index: number): Sha256 {
         if (index < 0 || index >= this.numLeaves) {
            throw new Error(`Index ${index} is out of bounds.`);
        }
        return this.leaves[index];
    }

     // Static validation function mirroring the contract's method
    static validateMerkleProof(
        leaf: ByteString,
        root: ByteString,
        proof: FixedArray<ByteString, number>, // Use number for depth flexibility if needed, or specific type
        index: bigint,
        depth: number // Pass depth explicitly
    ): boolean {
        let computedHash: ByteString = leaf;

        for (let i = 0; i < depth; i++) {
            const proofElement = proof[i];

            if (and(index, 1n) === 0n) { // Left child
                computedHash = hash256(computedHash + proofElement);
            } else { // Right child
                computedHash = hash256(proofElement + computedHash);
            }
            index = rshift(index, 1n);
        }
        // Use strict equality for ByteString comparison
        return computedHash === root;
    }

    // --- NEW METHODS for Serialization/Deserialization ---

    /**
     * Dumps the current state of the Merkle tree for persistence.
     * @returns An object containing the serialized tree state.
     */
    dumpTreeState(): MerkleTreeState {
        return {
            depth: this.depth,
            defaultLeafHex: toHex(this.defaultLeaf),
            leavesHex: this.leaves.map(leaf => toHex(leaf))
        };
    }

    /**
     * Creates a MerkleManager instance from a previously dumped state.
     * @param state The state object obtained from dumpTreeState.
     * @returns A new MerkleManager instance initialized with the loaded state.
     */
    static fromDumpedState(state: MerkleTreeState): MerkleManager {
        if (!state || typeof state.depth !== 'number' || !state.defaultLeafHex || !Array.isArray(state.leavesHex)) {
            throw new Error("Invalid Merkle tree state object provided for loading.");
        }

        const depth = state.depth;
        const defaultLeaf = Sha256(toByteString(state.defaultLeafHex)); // Convert hex back to Sha256

        // Create a new manager instance with the loaded depth and default leaf
        const manager = new MerkleManager(depth, defaultLeaf);

        // Restore the leaves from the hex strings in the state object
        const numLeaves = 1 << depth;
        if (state.leavesHex.length !== numLeaves) {
             throw new Error(`Loaded state leaves count (${state.leavesHex.length}) does not match expected count (${numLeaves}) for depth ${depth}.`);
         }

        manager.leaves = state.leavesHex.map(hex => Sha256(toByteString(hex)));

        console.log(`MerkleManager restored from state: depth=${manager.depth}, leaves=${manager.leaves.length}`);
        // The tree itself isn't stored, it's implicitly defined by the leaves.
        // Methods like computeMerkleRoot and getMerkleProof will work correctly with the loaded leaves.
        return manager;
    }
}