import * as fs from 'fs/promises';
import * as path from 'path';
import { ContractService } from './services/contractService';

async function deployFreshContract() {
    console.log('=== BlockBetPoolMerkle Fresh Deployment ===\n');

    const stateFilePath = path.join(__dirname, 'contract_state.json');
    const backupFilePath = path.join(__dirname, `contract_state_backup_${Date.now()}.json`);

    try {
        // Step 1: Backup existing state file if it exists
        try {
            await fs.access(stateFilePath);
            console.log('📦 Backing up existing contract state...');
            await fs.copyFile(stateFilePath, backupFilePath);
            console.log(`✓ Backup saved to: ${backupFilePath}\n`);
        } catch (error) {
            console.log('ℹ No existing state file to backup\n');
        }

        // Step 2: Remove the existing state file to trigger fresh deployment
        try {
            await fs.unlink(stateFilePath);
            console.log('🗑️  Removed old state file\n');
        } catch (error) {
            console.log('ℹ No state file to remove\n');
        }

        // Step 3: Create ContractService instance (will auto-deploy)
        console.log('🚀 Starting fresh contract deployment...');
        console.log('This will:');
        console.log('  1. Initialize Merkle tree managers');
        console.log('  2. Deploy new BlockBetPoolMerkle contract');
        console.log('  3. Wait for transaction confirmation');
        console.log('  4. Save new contract state\n');

        const contractService = new ContractService();

        // Wait for initialization to complete (includes deployment)
        console.log('⏳ Waiting for deployment to complete...');
        await new Promise(resolve => setTimeout(resolve, 15000)); // 15 seconds

        // Step 4: Verify deployment
        console.log('\n📊 Checking deployment status...');
        const state = await contractService.getState();

        if (state.error) {
            throw new Error(`Deployment failed: ${state.error}`);
        }

        if (!state.currentUtxo) {
            throw new Error('Deployment failed: No UTXO created');
        }

        // Step 5: Display results
        console.log('\n✅ Contract deployed successfully!\n');
        console.log('=== Deployment Details ===');
        console.log(`Transaction ID: ${state.currentUtxo.txId}`);
        console.log(`Output Index: ${state.currentUtxo.outputIndex}`);
        console.log(`Satoshis: ${state.currentUtxo.satoshis}`);
        console.log('\n=== Contract State ===');
        console.log(`Last Block: ${state.stateProps.lastBlock}`);
        console.log(`Bank: ${state.stateProps.bank} satoshis`);
        console.log(`Locked Bank: ${state.stateProps.lockedBank} satoshis`);
        console.log(`Total Deposits: ${state.stateProps.totalDeposits}`);
        console.log(`Active Users: ${state.stateProps.activeUsers}`);
        console.log(`Owner: ${state.stateProps.owner}`);
        console.log('\n=== Merkle Roots ===');
        console.log(`Users Root: ${state.stateProps.usersRoot}`);
        console.log(`Depositors Root: ${state.stateProps.depositorsRoot}`);

        console.log('\n✅ Deployment complete! Contract is ready to use.');
        console.log(`State saved to: ${stateFilePath}`);
        console.log(`Backup available at: ${backupFilePath}`);

        process.exit(0);

    } catch (error) {
        console.error('\n❌ Deployment failed:', error);

        // Restore backup if deployment failed
        try {
            const backupExists = await fs.access(backupFilePath).then(() => true).catch(() => false);
            if (backupExists) {
                console.log('\n🔄 Restoring backup...');
                await fs.copyFile(backupFilePath, stateFilePath);
                console.log('✓ Backup restored');
            }
        } catch (restoreError) {
            console.error('❌ Failed to restore backup:', restoreError);
        }

        process.exit(1);
    }
}

// Run deployment
deployFreshContract();
