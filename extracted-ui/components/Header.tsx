import React from 'react';
import { Wallet, Link, Loader2 } from 'lucide-react';

interface HeaderProps {
  address: string | null;
  onConnect: () => void;
  isConnecting: boolean;
}

const Header: React.FC<HeaderProps> = ({ address, onConnect, isConnecting }) => {
  const truncatedAddress = address 
    ? `${address.slice(0, 6)}...${address.slice(-6)}` 
    : '';

  return (
    <header className="w-full py-4 px-6 border-b border-slate-800 bg-slate-900/50 backdrop-blur-sm sticky top-0 z-50">
      <div className="max-w-7xl mx-auto flex justify-between items-center">
        <div className="flex items-center space-x-3">
          <div className="w-10 h-10 bg-blue-600 rounded-lg flex items-center justify-center shadow-lg shadow-blue-500/20">
            <span className="text-xl font-bold text-white">B</span>
          </div>
          <div>
            <h1 className="text-xl font-bold text-white leading-none">BlockBet Pool</h1>
            <span className="text-xs text-blue-400 font-medium tracking-wide">BSV SMART CONTRACT</span>
          </div>
        </div>

        <div>
          {address ? (
            <div className="flex items-center space-x-3 bg-slate-800 border border-slate-700 rounded-full px-4 py-2">
              <div className="w-2 h-2 bg-emerald-500 rounded-full animate-pulse"></div>
              <span className="text-sm font-mono text-slate-300">{truncatedAddress}</span>
              <button 
                className="text-xs text-slate-500 hover:text-white transition-colors"
                onClick={() => navigator.clipboard.writeText(address)}
              >
                Copy
              </button>
            </div>
          ) : (
            <button 
              onClick={onConnect}
              disabled={isConnecting}
              className="flex items-center space-x-2 bg-blue-600 hover:bg-blue-500 text-white px-5 py-2.5 rounded-lg font-medium transition-all shadow-lg shadow-blue-600/20 disabled:opacity-70 disabled:cursor-not-allowed"
            >
              {isConnecting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Wallet className="w-4 h-4" />
              )}
              <span>{isConnecting ? 'Detecting...' : 'Connect Wallet'}</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
};

export default Header;