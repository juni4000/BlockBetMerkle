const { expect } = require('chai');
const { BlockBetPoolMerkle } = require('./dist/BlockBetPoolMerkle');
const { MerkleManager } = require('./dist/MerkleManager');
const { 
  bsv,
  TestWallet,
  DefaultProvider,
  toByteString,
  hash160
} = require('scrypt-ts');

describe('BlockBetPoolMerkle Contract', () => {
  it('should compile successfully', async () => {
    // Verify the contract loaded properly by checking static properties
    console.log('Checking contract static properties...');
    expect(BlockBetPoolMerkle.EMPTY_USER_LEAF).to.not.be.undefined;
    expect(BlockBetPoolMerkle.EMPTY_DEPOSIT_LEAF).to.not.be.undefined;
    expect(BlockBetPoolMerkle.allowedMultipliers).to.not.be.undefined;
    
    console.log('EMPTY_USER_LEAF:', BlockBetPoolMerkle.EMPTY_USER_LEAF);
    console.log('EMPTY_DEPOSIT_LEAF:', BlockBetPoolMerkle.EMPTY_DEPOSIT_LEAF);
    console.log('Allowed multipliers:', BlockBetPoolMerkle.allowedMultipliers);
    
    console.log('Contract compiled successfully!');
  });
}); 