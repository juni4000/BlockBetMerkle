import React, { useEffect, useState } from 'react';
import { ContractState, StateProps, WalletProvider } from './types';
import { apiService } from './services/apiService';
import { detectWallet, getWalletAddress, getWalletPublicKey } from './services/walletService';
import Header from './components/Header';
import StatCard from './components/StatCard';
import ActionPanel from './components/ActionPanel';
import ActiveBetsTable from './components/ActiveBetsTable';
import DepositsTable from './components/DepositsTable';
import Visualizer from './components/Visualizer';
import { Database, Lock, Coins, Users } from 'lucide-react';

const App: React.FC = () => {
  const [loading, setLoading] = useState(true);
  const [contractState, setContractState] = useState<ContractState | null>(null);
  const [walletAddress, setWalletAddress] = useState<string | null>(null);
  const [walletPubKey, setWalletPubKey] = useState<string | null>(null);
  const [walletProvider, setWalletProvider] = useState<WalletProvider | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);

  const fetchData = async () => {
    try {
      const data = await apiService.getState();
      setContractState(data);
    } catch (err) {
      console.error("Failed to fetch state", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
    const interval = setInterval(fetchData, 5000); // Poll every 5s
    return () => clearInterval(interval);
  }, []);

  const handleConnectWallet = async () => {
    setIsConnecting(true);
    try {
      const { provider } = await detectWallet();
      const address = await getWalletAddress(provider);
      const pubKey = await getWalletPublicKey(provider);

      console.log('Wallet connected:', { address, pubKey: pubKey.substring(0, 20) + '...' });

      setWalletAddress(address);
      setWalletPubKey(pubKey);
      setWalletProvider(provider);
    } catch (err: any) {
      alert(err.message || "Failed to connect wallet");
    } finally {
      setIsConnecting(false);
    }
  };

  if (loading || !contractState) {
    return (
      <div className="min-h-screen bg-slate-900 flex items-center justify-center">
        <div className="text-center">
          <div className="w-16 h-16 border-4 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
          <p className="text-slate-400 font-medium">Loading Contract State...</p>
        </div>
      </div>
    );
  }

  const { stateProps, activeBets, deposits } = contractState;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 pb-20">
      <Header 
        address={walletAddress} 
        onConnect={handleConnectWallet} 
        isConnecting={isConnecting} 
      />

      <main className="max-w-7xl mx-auto px-6 pt-8 space-y-8">
        {/* Top Stats Row */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
          <StatCard 
            title="Liquid Bank" 
            value={Number(stateProps.bank).toLocaleString()} 
            subValue="Satoshis Available"
            icon={Coins} 
            colorClass="text-emerald-400" 
          />
          <StatCard 
            title="Locked Funds" 
            value={Number(stateProps.lockedBank).toLocaleString()} 
            subValue="Satoshis in Active Bets"
            icon={Lock} 
            colorClass="text-blue-400" 
          />
          <StatCard 
            title="Active Users" 
            value={Number(stateProps.activeUsers)} 
            icon={Users} 
            colorClass="text-purple-400" 
          />
          <StatCard 
            title="Last Block" 
            value={`#${stateProps.lastBlock}`} 
            icon={Database} 
            colorClass="text-amber-400" 
          />
        </div>

        {/* Main Content Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          
          {/* Left Column: Actions & Visualization */}
          <div className="lg:col-span-4 space-y-8">
            <ActionPanel
              userAddress={walletAddress}
              userPubKey={walletPubKey}
              walletProvider={walletProvider}
              onUpdate={fetchData}
              onRequestConnect={handleConnectWallet}
            />
            
            <Visualizer state={stateProps} />

            {/* Contract Info / Merkle Roots */}
            <div className="bg-slate-900 rounded-xl border border-slate-800 p-6 text-xs text-slate-500 space-y-2 break-all">
                <h4 className="uppercase font-bold text-slate-600 mb-2">Merkle Roots (On-Chain)</h4>
                <div>
                    <span className="block text-slate-600">Users Root:</span>
                    <span className="font-mono">{stateProps.usersRoot}</span>
                </div>
                <div>
                    <span className="block text-slate-600">Depositors Root:</span>
                    <span className="font-mono">{stateProps.depositorsRoot}</span>
                </div>
            </div>
          </div>

          {/* Right Column: Tables */}
          <div className="lg:col-span-8 space-y-8">
            <ActiveBetsTable 
                bets={activeBets} 
                currentBlock={stateProps.lastBlock}
                onUpdate={fetchData} 
            />
            
            <DepositsTable 
                deposits={deposits}
                userAddress={walletAddress}
                onUpdate={fetchData}
            />
          </div>
        </div>
      </main>
    </div>
  );
};

export default App;