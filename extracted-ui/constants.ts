// Allowed multipliers corresponding to index 0-15 as defined in BlockBetPoolMerkle.ts
export const ALLOWED_MULTIPLIERS = [
  2, 3, 4, 5, 6, 7, 8, 9,
  10, 20, 30, 50, 100, 150, 200, 500
];

export const MOCK_OWNER_ADDRESS = "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa"; // Genesis block address for demo

export const INITIAL_STATE = {
  stateProps: {
    lastBlock: 850000n,
    bank: 1000000n,
    lockedBank: 0n,
    totalDeposits: 1000000n,
    activeUsers: 0n,
    usersRoot: "0000000000000000000000000000000000000000000000000000000000000000",
    depositorsRoot: "0000000000000000000000000000000000000000000000000000000000000000",
    owner: MOCK_OWNER_ADDRESS,
  },
  activeBets: [],
  deposits: [
    {
      index: 0,
      amount: 1000000n,
      address: MOCK_OWNER_ADDRESS,
      status: 'active' as const
    }
  ]
};