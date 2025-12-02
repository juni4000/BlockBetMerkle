// Lightweight helper to request signatures from the Yours Wallet browser extension
// This relies on the extension exposing the global `window.yours` object.
// The helper exports a single async function that takes an unsigned transaction
// hex string and an array of signature requests describing which inputs need
// signing. It returns the fully‑signed raw transaction hex ready for broadcast.
//
// Example `sigRequests` item structure (mirrors Yours extension API):
// {
//   inputIndex: 1,
//   prevTxid: '...',
//   outputIndex: 0,
//   satoshis: 1234,
//   address: '1abc...',
//   script: '76a914....88ac',
//   sigHashType: 0x41
// }
//
// NOTE: In production you should perform proper validation / error handling.
// Here we keep things minimal for demo purposes.

export async function signWithYours(unsignedHex, sigRequests = []) {
  if (!window.yours || !window.yours.isReady) {
    throw new Error('Yours Wallet extension not detected');
  }

  // Request signatures (exec:false so wallet does not attempt to broadcast)
  const sigs = await window.yours.getSignatures({
    rawtx: unsignedHex,
    format: 'tx',
    exec: false,
    sigRequests
  });

  // Use bsv to insert the returned sigs into the TX
  const tx = new bsv.Transaction(unsignedHex);
  sigs.forEach((resp) => {
    const { inputIndex, sig, pubKey, sigHashType } = resp;
    const script = bsv.Script.buildPublicKeyHashIn(
      bsv.PublicKey.fromString(pubKey),
      new bsv.crypto.Signature({
        signature: Buffer.from(sig, 'hex'),
        sigtype: sigHashType
      })
    );
    tx.inputs[inputIndex].setScript(script);
  });

  return tx.serialize();
}

// Attach to window for non‑module scripts
if (typeof window !== 'undefined') {
  window.signWithYours = signWithYours;
} 