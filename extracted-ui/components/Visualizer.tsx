import React from 'react';
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip } from 'recharts';
import { StateProps } from '../types';

interface VisualizerProps {
  state: StateProps;
}

const Visualizer: React.FC<VisualizerProps> = ({ state }) => {
  const data = [
    { name: 'Liquid Bank', value: Number(state.bank), color: '#10b981' }, // emerald-500
    { name: 'Locked Bank', value: Number(state.lockedBank), color: '#3b82f6' }, // blue-500
  ];

  return (
    <div className="bg-slate-800 rounded-xl border border-slate-700 p-6 flex flex-col items-center justify-center shadow-lg h-full min-h-[300px]">
        <h3 className="text-slate-400 text-sm font-medium uppercase tracking-wider mb-4 w-full text-left">Pool Distribution</h3>
        <div className="w-full h-64">
            <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                    <Pie
                        data={data}
                        cx="50%"
                        cy="50%"
                        innerRadius={60}
                        outerRadius={80}
                        paddingAngle={5}
                        dataKey="value"
                    >
                        {data.map((entry, index) => (
                            <Cell key={`cell-${index}`} fill={entry.color} stroke="none" />
                        ))}
                    </Pie>
                    <Tooltip 
                        contentStyle={{ backgroundColor: '#1e293b', borderColor: '#334155', color: '#fff' }}
                        itemStyle={{ color: '#fff' }}
                        formatter={(value: number) => [`${value.toLocaleString()} sats`, '']}
                    />
                </PieChart>
            </ResponsiveContainer>
        </div>
        <div className="w-full space-y-2 mt-4">
            <div className="flex justify-between items-center text-sm">
                <div className="flex items-center space-x-2">
                    <div className="w-3 h-3 rounded-full bg-emerald-500"></div>
                    <span className="text-slate-300">Liquid Funds</span>
                </div>
                <span className="text-white font-mono">{Number(state.bank).toLocaleString()}</span>
            </div>
            <div className="flex justify-between items-center text-sm">
                <div className="flex items-center space-x-2">
                    <div className="w-3 h-3 rounded-full bg-blue-500"></div>
                    <span className="text-slate-300">Locked in Bets</span>
                </div>
                <span className="text-white font-mono">{Number(state.lockedBank).toLocaleString()}</span>
            </div>
        </div>
    </div>
  );
};

export default Visualizer;