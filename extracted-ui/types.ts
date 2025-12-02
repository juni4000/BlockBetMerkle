export interface StateProps {
  lastBlock: bigint;
  bank: bigint;
  lockedBank: bigint;
  totalDeposits: bigint;
  activeUsers: bigint;
  usersRoot: string;
  depositorsRoot: string;
  owner: string;
}

export interface Bet {
  slot: number;
  amount: bigint;
  targetBlock: bigint;
  multiplierIndex: number;
  multiplier: number;
  address: string;
  status: 'active' | 'computed';
  outcome?: 'win' | 'loss';
}

export interface Deposit {
  index: number;
  amount: bigint;
  address: string;
  status: 'active' | 'withdrawn';
}

export interface ContractState {
  stateProps: StateProps;
  activeBets: Bet[];
  deposits: Deposit[];
}

export interface WalletProvider {
  getAddresses: () => Promise<string[] | { identityAddress: string; bsvAddress: string }>;
  getPubKeys: () => Promise<string[]>;
  getBalance: () => Promise<{ confirmed: number; unconfirmed: number }>;
  getSignatures: (request: any) => Promise<any[]>;
}

// Extend window interface for wallet injection
declare global {
  interface Window {
    yours?: WalletProvider;
    panda?: WalletProvider;
  }
}