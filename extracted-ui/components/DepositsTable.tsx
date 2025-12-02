import React, { useState } from 'react';
import { Deposit } from '../types';
import { ArrowDownLeft, Loader2 } from 'lucide-react';
import { apiService } from '../services/apiService';

interface DepositsTableProps {
  deposits: Deposit[];
  userAddress: string | null;
  onUpdate: () => void;
}

const DepositsTable: React.FC<DepositsTableProps> = ({ deposits, userAddress, onUpdate }) => {
  const [withdrawingIndex, setWithdrawingIndex] = useState<number | null>(null);

  const handleWithdraw = async (index: number) => {
    setWithdrawingIndex(index);
    try {
      const result = await apiService.withdraw(index);
      // @ts-ignore
      alert(`Withdrawal Successful! Payout: ${result.payout} sats`);
      onUpdate();
    } catch (e) {
      alert("Error processing withdrawal");
    } finally {
      setWithdrawingIndex(null);
    }
  };

  if (deposits.length === 0) {
    return (
      <div className="text-center py-8 text-slate-500 text-sm">
        No active deposits.
      </div>
    );
  }

  return (
    <div className="bg-slate-800 rounded-xl border border-slate-700 overflow-hidden shadow-sm mt-6">
      <div className="px-6 py-4 border-b border-slate-700 bg-slate-800/80">
        <h3 className="text-lg font-semibold text-white">Your Deposits</h3>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-slate-900/50 text-slate-400 text-xs uppercase tracking-wider">
              <th className="px-6 py-3 font-medium">Index</th>
              <th className="px-6 py-3 font-medium">Amount</th>
              <th className="px-6 py-3 font-medium text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-700">
            {deposits.map((deposit) => {
              const isOwner = !userAddress || userAddress === deposit.address;
              return (
                <tr key={deposit.index} className="hover:bg-slate-700/30 transition-colors">
                  <td className="px-6 py-4 text-slate-300 font-mono text-sm">#{deposit.index}</td>
                  <td className="px-6 py-4 text-emerald-400 font-medium">{deposit.amount.toLocaleString()} sats</td>
                  <td className="px-6 py-4 text-right">
                    {isOwner && (
                      <button 
                        onClick={() => handleWithdraw(deposit.index)}
                        disabled={!!withdrawingIndex}
                        className="inline-flex items-center space-x-1.5 px-3 py-1.5 bg-slate-700 hover:bg-slate-600 text-slate-200 text-xs font-medium rounded-md border border-slate-600 transition-all disabled:opacity-50"
                      >
                        {withdrawingIndex === deposit.index ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <ArrowDownLeft className="w-3 h-3" />
                        )}
                        <span>Withdraw</span>
                      </button>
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

export default DepositsTable;