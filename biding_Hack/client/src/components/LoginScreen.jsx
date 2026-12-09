import { useState } from 'react';
import { Lock, Terminal, ArrowRight, AlertCircle } from 'lucide-react';
import { apiRequest } from '../lib/api';

export default function LoginScreen({ onSuccess }) {
  const [teamId, setTeamId] = useState('');
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const data = await apiRequest('/api/auth/login', {
        method: 'POST',
        body: { teamId: teamId.trim(), passcode: passcode.trim() },
      });
      onSuccess(data.token, data.user);
    } catch (err) {
      setError(err.message || 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-950 px-4 py-12">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900/90 p-8 shadow-2xl">
        <div className="mb-8 flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-cyan-500/15 border border-cyan-400/30 text-cyan-300">
            <Terminal className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-white">HackBid Live</h1>
            <p className="text-xs font-medium uppercase tracking-wider text-slate-400">
              Problem Statement Auction
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          <div>
            <label htmlFor="teamId" className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-2">
              Team ID / Admin ID
            </label>
            <input
              id="teamId"
              type="text"
              required
              autoComplete="username"
              placeholder="TEAM_001 or MASTER"
              value={teamId}
              onChange={(e) => setTeamId(e.target.value.toUpperCase())}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-sm font-mono text-white placeholder-slate-500 focus:border-cyan-400 focus:outline-none focus:ring-2 focus:ring-cyan-400/20"
            />
          </div>

          <div>
            <label htmlFor="passcode" className="block text-xs font-semibold uppercase tracking-wider text-slate-300 mb-2">
              Access Passcode
            </label>
            <div className="relative">
              <input
                id="passcode"
                type="password"
                required
                autoComplete="current-password"
                placeholder="Enter issued passcode"
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 pr-10 text-sm font-mono text-white placeholder-slate-500 focus:border-cyan-400 focus:outline-none focus:ring-2 focus:ring-cyan-400/20"
              />
              <Lock className="absolute right-3.5 top-3.5 h-4 w-4 text-slate-500" />
            </div>
          </div>

          {error && (
            <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
              <AlertCircle className="h-4 w-4 mt-0.5 shrink-0 text-rose-400" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-cyan-500 px-4 py-3 text-sm font-bold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-50"
          >
            <span>{loading ? 'Authenticating...' : 'Enter Auction Room'}</span>
            <ArrowRight className="h-4 w-4" />
          </button>
        </form>

        <p className="mt-6 text-center text-xs text-slate-500">
          Pre-seeded credentials only. Contact organizers if your team passcode is missing.
        </p>
      </div>
    </div>
  );
}
