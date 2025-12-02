import React, { useState } from 'react';
import { Bet } from '../types';
import { Clock, Play, Loader2 } from 'lucide-react';
import { apiService } from '../services/apiService';

interface ActiveBetsTableProps {
  bets: Bet[];
  currentBlock: bigint;
  onUpdate: () => void;
}

const ActiveBetsTable: React.FC<ActiveBetsTableProps> = ({ bets, currentBlock, onUpdate }) => {
  const [processingSlot, setProcessingSlot] = useState<number | null>(null);

  const handleCompute = async (slot: number) => {
    setProcessingSlot(slot);
    try {
      const result = await apiService.computeBet(slot);
      alert(`Bet Resolved: ${result.outcome!.toUpperCase()}! ${result.outcome === 'win' ? `Payout: ${result.amount} sats` : ''}`);
      onUpdate();
    } catch (e) {
      alert("Error computing bet");
    } finally {
      setProcessingSlot(null);
    }
  };

  if (bets.length === 0) {
    return (
      <div className="text-center py-12 text-slate-500 bg-slate-800/50 rounded-xl border border-slate-700 border-dashed">
        No active bets in the pool.
      </div>
    );
  }

  return (
    <div className="bg-slate-800 rounded-xl border border-slate-700 overflow-hidden shadow-sm">
      <div className="px-6 py-4 border-b border-slate-700 bg-slate-800/80">
        <h3 className="text-lg font-semibold text-white">Active Bets</h3>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-slate-900/50 text-slate-400 text-xs uppercase tracking-wider">
              <th className="px-6 py-3 font-medium">Slot</th>
              <th className="px-6 py-3 font-medium">Amount</th>
              <th className="px-6 py-3 font-medium">Target Block</th>
              <th className="px-6 py-3 font-medium">Multiplier</th>
              <th className="px-6 py-3 font-medium text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-700">
            {bets.map((bet) => {
              const isReady = bet.targetBlock <= currentBlock;
              
              return (
                <tr key={bet.slot} className="hover:bg-slate-700/30 transition-colors">
                  <td className="px-6 py-4 text-slate-300 font-mono text-sm">#{bet.slot}</td>
                  <td className="px-6 py-4 text-white font-medium">{bet.amount.toLocaleString()} sats</td>
                  <td className="px-6 py-4">
                    <div className="flex items-center space-x-2">
                      <span className={`text-sm ${isReady ? 'text-emerald-400 font-bold' : 'text-slate-400'}`}>
                        {bet.targetBlock.toString()}
                      </span>
                      {!isReady && (
                        <span className="text-xs px-2 py-0.5 rounded bg-slate-700 text-slate-400">
                          Wait {(bet.targetBlock - currentBlock).toString()} blks
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-6 py-4 text-blue-400 font-bold">{bet.multiplier}x</td>
                  <td className="px-6 py-4 text-right">
                    {isReady ? (
                      <button 
                        onClick={() => handleCompute(bet.slot)}
                        disabled={!!processingSlot}
                        className="inline-flex items-center space-x-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium rounded-md shadow-lg shadow-emerald-500/20 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
                      >
                        {processingSlot === bet.slot ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Play className="w-3 h-3 fill-current" />
                        )}
                        <span>Compute</span>
                      </button>
                    ) : (
                      <div className="flex items-center justify-end space-x-1 text-slate-500 text-xs">
                        <Clock className="w-3 h-3" />
                        <span>Pending</span>
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default ActiveBetsTable;