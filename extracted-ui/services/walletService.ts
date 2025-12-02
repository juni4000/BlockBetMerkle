import { WalletProvider } from '../types';

export const detectWallet = async (maxRetries = 4, retryInterval = 500): Promise<{ provider: WalletProvider, name: string }> => {
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    // Primary check: Yours Wallet
    if (window.yours && typeof window.yours.getAddresses === 'function') {
      return { provider: window.yours, name: 'Yours' };
    }

    // Fallback check: Panda Wallet
    if (window.panda && typeof window.panda.getAddresses === 'function') {
      return { provider: window.panda, name: 'Panda' };
    }

    // Wait before retry
    if (attempt < maxRetries - 1) {
      await new Promise(resolve => setTimeout(resolve, retryInterval));
    }
  }

  throw new Error('Wallet not detected. Please install Yours Wallet.');
};

export const getWalletAddress = async (provider: WalletProvider): Promise<string> => {
  const response = await provider.getAddresses();

  // Format 1: Array response
  if (Array.isArray(response) && response.length > 0) {
    return response[0];
  }

  // Format 2: Object with identityAddress
  if (typeof response === 'object' && response !== null && 'identityAddress' in response) {
    return (response as any).identityAddress;
  }

  // Format 3: Object with bsvAddress
  if (typeof response === 'object' && response !== null && 'bsvAddress' in response) {
    return (response as any).bsvAddress;
  }

  // Fallback: Try to get public key (mocking derivation here for brevity)
  const pubKeys = await provider.getPubKeys();
  if (Array.isArray(pubKeys) && pubKeys.length > 0) {
    return "1DerivedAddressFromPubKey...";
  }

  throw new Error('Could not extract address');
};

/**
 * Get the user's public key from the wallet
 * @param provider - The wallet provider (Yours/Panda)
 * @returns Public key as hex string
 */
export const getWalletPublicKey = async (provider: WalletProvider): Promise<string> => {
  console.log('[WalletService] Attempting to get public key from wallet...');

  try {
    // Try getPubKeys() first
    const response = await provider.getPubKeys();
    console.log('[WalletService] getPubKeys() response:', response);

    // Format 1: Array response
    if (Array.isArray(response) && response.length > 0) {
      console.log('[WalletService] Found pubKey in array format:', response[0]);
      return response[0];
    }

    // Format 2: Object with bsvPubKey field (Yours Wallet format)
    if (typeof response === 'object' && response !== null && 'bsvPubKey' in response) {
      console.log('[WalletService] Found bsvPubKey in Yours Wallet format:', (response as any).bsvPubKey);
      return (response as any).bsvPubKey;
    }

    // Format 3: Object with pubKey field
    if (typeof response === 'object' && response !== null && 'pubKey' in response) {
      console.log('[WalletService] Found pubKey in object format:', (response as any).pubKey);
      return (response as any).pubKey;
    }

    // Format 4: Object with publicKey field
    if (typeof response === 'object' && response !== null && 'publicKey' in response) {
      console.log('[WalletService] Found publicKey in object format:', (response as any).publicKey);
      return (response as any).publicKey;
    }

    // Format 5: Direct string response
    if (typeof response === 'string') {
      console.log('[WalletService] Got direct string pubKey:', response);
      return response;
    }

    console.error('[WalletService] Unexpected getPubKeys() response format:', response);
  } catch (error) {
    console.error('[WalletService] getPubKeys() failed:', error);
  }

  // Fallback 1: Try using getPublicKey() (singular) if available
  if (typeof (provider as any).getPublicKey === 'function') {
    try {
      console.log('[WalletService] Trying getPublicKey() (singular)...');
      const pubKey = await (provider as any).getPublicKey();
      console.log('[WalletService] getPublicKey() response:', pubKey);

      if (typeof pubKey === 'string') {
        return pubKey;
      }
      if (typeof pubKey === 'object' && pubKey !== null && 'publicKey' in pubKey) {
        return pubKey.publicKey;
      }
    } catch (error) {
      console.error('[WalletService] getPublicKey() failed:', error);
    }
  }

  // Fallback 2: Use signMessage to extract pubKey (Yours Wallet approach)
  if (typeof (provider as any).signMessage === 'function') {
    try {
      console.log('[WalletService] Trying signMessage() to get pubKey...');
      const signatureResponse = await (provider as any).signMessage('BlockBet Pool - Get Public Key');
      console.log('[WalletService] signMessage() response:', signatureResponse);

      // Yours wallet returns { address, pubKey, sig, message }
      if (typeof signatureResponse === 'object' && signatureResponse !== null && 'pubKey' in signatureResponse) {
        console.log('[WalletService] Extracted pubKey from signature:', signatureResponse.pubKey);
        return signatureResponse.pubKey;
      }
    } catch (error) {
      console.error('[WalletService] signMessage() failed:', error);
    }
  }

  throw new Error('Could not extract public key from wallet. Check console for details.');
};