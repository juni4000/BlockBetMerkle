export interface ContractState {
    bank: string;
    lockedBank: string;
    lastBlock: string;
    usersRoot: string;
    depositorsRoot: string;
    totalDeposits: string;
    activeUsers: string;
    owner: string;
    ownerAddress: string;
    userAddress: string;
    ownerBalance: number;
    userBalance: number;
    contractUtxo?: {
        txId: string;
        outputIndex: number;
        satoshis: number;
    };
} 