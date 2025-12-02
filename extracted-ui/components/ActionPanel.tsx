import React, { useState } from 'react';
import { ALLOWED_MULTIPLIERS } from '../constants';
import { apiService } from '../services/apiService';
import { Loader2, Zap, Download } from 'lucide-react';

interface ActionPanelProps {
  userAddress: string | null;
  userPubKey: string | null;
  walletProvider: any | null;
  onUpdate: () => void;
  onRequestConnect: () => void;
}

type Tab = 'bet' | 'deposit';

const ActionPanel: React.FC<ActionPanelProps> = ({ userAddress, userPubKey, walletProvider, onUpdate, onRequestConnect }) => {
  const [activeTab, setActiveTab] = useState<Tab>('bet');
  const [isLoading, setIsLoading] = useState(false);

  // Form States
  const [betAmount, setBetAmount] = useState(1000);
  const [targetBlockOffset, setTargetBlockOffset] = useState(2);
  const [multiplierIndex, setMultiplierIndex] = useState(0);
  const [depositAmount, setDepositAmount] = useState(10000);

  const handleBet = async (e: React.FormEvent) => {
    e.preventDefault();
    console.log('[ActionPanel] Place Bet clicked');

    if (!userAddress) {
      console.log('[ActionPanel] No wallet connected, requesting connection');
      return onRequestConnect();
    }

    console.log('[ActionPanel] Placing bet:', {
      amount: betAmount,
      targetBlockOffset,
      multiplierIndex,
      userAddress,
      userPubKey: userPubKey ? userPubKey.substring(0, 20) + '...' : 'none',
      hasWalletProvider: !!walletProvider
    });

    setIsLoading(true);
    try {
      let result;

      // Use client-side signing if wallet provider and pubKey are available
      if (walletProvider && userPubKey) {
        console.log('[ActionPanel] Using CLIENT-SIDE SIGNING (Yours Wallet)');
        result = await apiService.addBetClientSigned(
          betAmount,
          targetBlockOffset,
          multiplierIndex,
          userPubKey,
          walletProvider
        );
      } else {
        console.log('[ActionPanel] Using LEGACY SIGNING (TestWallet)');
        result = await apiService.addBet(
          betAmount,
          targetBlockOffset,
          multiplierIndex,
          userAddress,
          userPubKey
        );
      }

      console.log('[ActionPanel] Bet placed successfully:', result);
      alert(`✅ Bet placed successfully!\n\nTX: ${result.txId.substring(0, 20)}...\nSlot: ${result.userIndex}`);
      onUpdate();
      setBetAmount(1000); // Reset default
    } catch (err: any) {
      console.error('[ActionPanel] Bet placement failed:', err);
      alert(`❌ Failed to place bet:\n\n${err.message || 'Unknown error'}`);
    } finally {
      setIsLoading(false);
    }
  };

  const handleDeposit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userAddress) return onRequestConnect();

    setIsLoading(true);
    try {
      await apiService.deposit(depositAmount, userAddress, userPubKey);
      onUpdate();
      setDepositAmount(10000);
    } catch (err: any) {
      console.error(err);
      alert(err.message || 'Failed to deposit');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="bg-slate-800 rounded-xl border border-slate-700 shadow-xl overflow-hidden">
      {/* Tabs */}
      <div className="flex border-b border-slate-700">
        <button
          onClick={() => setActiveTab('bet')}
          className={`flex-1 py-4 text-sm font-medium transition-colors flex items-center justify-center space-x-2
            ${activeTab === 'bet' ? 'bg-slate-800 text-blue-400 border-b-2 border-blue-500' : 'bg-slate-900/40 text-slate-400 hover:text-slate-200'}`}
        >
          <Zap className="w-4 h-4" />
          <span>Place Bet</span>
        </button>
        <button
          onClick={() => setActiveTab('deposit')}
          className={`flex-1 py-4 text-sm font-medium transition-colors flex items-center justify-center space-x-2
            ${activeTab === 'deposit' ? 'bg-slate-800 text-emerald-400 border-b-2 border-emerald-500' : 'bg-slate-900/40 text-slate-400 hover:text-slate-200'}`}
        >
          <Download className="w-4 h-4" />
          <span>Deposit</span>
        </button>
      </div>

      <div className="p-6">
        {activeTab === 'bet' ? (
          <form onSubmit={handleBet} className="space-y-5">
            <div>
              <label className="block text-xs font-semibold text-slate-400 uppercase tracking-wide mb-1.5">
                Amount (Sats)
              </label>
              <input
                type="number"
                min="1"
                value={betAmount}
                onChange={(e) => setBetAmount(parseInt(e.target.value))}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-2.5 text-white focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all"
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-400 uppercase tracking-wide mb-1.5">
                  Block Offset
                </label>
                <input
                  type="number"
                  min="1"
                  max="100"
                  value={targetBlockOffset}
                  onChange={(e) => setTargetBlockOffset(parseInt(e.target.value))}
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-2.5 text-white focus:ring-2 focus:ring-blue-500 outline-none"
                />
                <p className="text-xs text-slate-500 mt-1">Wait ~{targetBlockOffset * 10} mins</p>
              </div>
              
              <div>
                <label className="block text-xs font-semibold text-slate-400 uppercase tracking-wide mb-1.5">
                  Multiplier
                </label>
                <select
                  value={multiplierIndex}
                  onChange={(e) => setMultiplierIndex(parseInt(e.target.value))}
                  className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-2.5 text-white focus:ring-2 focus:ring-blue-500 outline-none appearance-none"
                >
                  {ALLOWED_MULTIPLIERS.map((m, idx) => (
                    <option key={idx} value={idx}>{m}x</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="pt-2">
              <button
                type="submit"
                disabled={isLoading}
                className="w-full bg-blue-600 hover:bg-blue-500 text-white font-bold py-3 rounded-lg shadow-lg shadow-blue-600/20 transition-all disabled:opacity-50 disabled:cursor-not-allowed flex justify-center items-center space-x-2"
              >
                {isLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : <span>Place Bet</span>}
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleDeposit} className="space-y-5">
             <div className="bg-emerald-900/20 border border-emerald-900/50 rounded-lg p-4 mb-4">
               <p className="text-sm text-emerald-300">
                 Provide liquidity to the pool and earn a proportional share of profits from lost bets.
               </p>
             </div>

             <div>
              <label className="block text-xs font-semibold text-slate-400 uppercase tracking-wide mb-1.5">
                Deposit Amount (Sats)
              </label>
              <input
                type="number"
                min="1000"
                value={depositAmount}
                onChange={(e) => setDepositAmount(parseInt(e.target.value))}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-2.5 text-white focus:ring-2 focus:ring-emerald-500 focus:border-transparent outline-none transition-all"
              />
            </div>

            <div className="pt-2">
              <button
                type="submit"
                disabled={isLoading}
                className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-bold py-3 rounded-lg shadow-lg shadow-emerald-600/20 transition-all disabled:opacity-50 disabled:cursor-not-allowed flex justify-center items-center space-x-2"
              >
                {isLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : <span>Deposit Funds</span>}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};

export default ActionPanel;