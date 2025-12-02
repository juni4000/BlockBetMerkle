import { BlockBetPoolMerkle } from '../dist/BlockBetPoolMerkle';
import { ByteString, PubKeyHash, toByteString, hash160 } from 'scrypt-ts';
import * as fs from 'fs';
import * as path from 'path';

interface ContractState {
    usersRoot: string;
    depositorsRoot: string;
    lastBlock: string;
    bank: string;
    lockedBank: string;
    totalDeposits: string;
    activeUsers: string;
    owner: string;
}

export function saveContractState(contract: BlockBetPoolMerkle, filePath: string): void {
    const state: ContractState = {
        usersRoot: contract.usersRoot.toString(),
        depositorsRoot: contract.depositorsRoot.toString(),
        lastBlock: contract.lastBlock.toString(),
        bank: contract.bank.toString(),
        lockedBank: contract.lockedBank.toString(),
        totalDeposits: contract.totalDeposits.toString(),
        activeUsers: contract.activeUsers.toString(),
        owner: contract.owner.toString()
    };

    // Ensure directory exists
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }

    // Write state to file
    fs.writeFileSync(filePath, JSON.stringify(state, null, 2));
    console.log(`Contract state saved to ${filePath}`);
}

export function loadContractState(filePath: string): BlockBetPoolMerkle {
    if (!fs.existsSync(filePath)) {
        throw new Error(`State file not found at ${filePath}`);
    }

    const stateJson = fs.readFileSync(filePath, 'utf8');
    const state: ContractState = JSON.parse(stateJson);

    // Convert string values back to their proper types
    const contract = new BlockBetPoolMerkle(
        toByteString(state.usersRoot),
        toByteString(state.depositorsRoot),
        BigInt(state.lastBlock),
        BigInt(state.bank),
        BigInt(state.lockedBank),
        BigInt(state.totalDeposits),
        BigInt(state.activeUsers),
        hash160(toByteString(state.owner, true)) as PubKeyHash
    );

    console.log(`Contract state loaded from ${filePath}`);
    return contract;
}