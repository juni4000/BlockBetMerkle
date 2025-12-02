// Simple verification script to check if the contract exports correctly
try {
  console.log('Importing BlockBetPoolMerkle...');
  const blockBetPoolMerkle = require('./dist/BlockBetPoolMerkle');
  console.log('Import successful!');
  
  console.log('Checking if BlockBetPoolMerkle was exported:');
  if (blockBetPoolMerkle.BlockBetPoolMerkle) {
    console.log('✅ BlockBetPoolMerkle exported successfully');
    
    // Check static properties
    const { BlockBetPoolMerkle } = blockBetPoolMerkle;
    console.log('\nChecking static properties:');
    
    if (BlockBetPoolMerkle.EMPTY_USER_LEAF) {
      console.log('✅ EMPTY_USER_LEAF exists');
    } else {
      console.log('❌ EMPTY_USER_LEAF missing');
    }
    
    if (BlockBetPoolMerkle.EMPTY_DEPOSIT_LEAF) {
      console.log('✅ EMPTY_DEPOSIT_LEAF exists');
    } else {
      console.log('❌ EMPTY_DEPOSIT_LEAF missing');
    }
    
    if (BlockBetPoolMerkle.allowedMultipliers) {
      console.log('✅ allowedMultipliers exists');
      console.log('Values:', BlockBetPoolMerkle.allowedMultipliers);
    } else {
      console.log('❌ allowedMultipliers missing');
    }
    
    console.log('\nChecking import of MerkleManager...');
    const merkleManager = require('./dist/MerkleManager');
    if (merkleManager.MerkleManager) {
      console.log('✅ MerkleManager exported successfully');
    } else {
      console.log('❌ MerkleManager export failed');
    }
    
  } else {
    console.log('❌ BlockBetPoolMerkle export failed');
  }
} catch (error) {
  console.error('Error during verification:', error);
} 